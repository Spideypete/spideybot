const express = require('express');
const router = express.Router();
const socialNotificationsService = require('./social-notifications.service.cjs');
const socialNotificationsHandler = require('./social-notifications.handler.cjs');
const subscriptionManager = require('../../../services/subscription.manager.js');

function auth(req, res, next) {
  if (!req.session?.authenticated) {
    return res.status(401).json({ error: 'Not authenticated' });
  }
  next();
}

function requireGuildAccess(req, res, next) {
  const guildId = req.params.guildId;
  const allowed = Array.isArray(req.session?.guilds) && req.session.guilds.some(g => String(g.id) === String(guildId));
  if (!allowed) return res.status(403).json({ error: "You don't have admin permissions in this server" });
  next();
}

async function removeLiveRoles(client, guildId, notification) {
  const guild = client?.guilds?.cache?.get(guildId);
  if (!guild || !notification?.memberId) return;
  const member = await guild.members.fetch(String(notification.memberId)).catch(() => null);
  if (!member) return;
  for (const roleId of (Array.isArray(notification.assignedLiveRoleIds) ? notification.assignedLiveRoleIds : [])) {
    if (member.roles.cache.has(String(roleId))) await member.roles.remove(String(roleId), 'Social stream ended or monitoring was stopped').catch(error => console.warn('[Social Live Roles] Could not remove role:', error.message));
  }
}

router.get('/:guildId/members', auth, requireGuildAccess, async (req, res) => {
  const guild = req.app.locals.discordClient?.guilds?.cache?.get(req.params.guildId);
  if (!guild) return res.status(404).json({ success: false, error: 'Discord server not found.' });
  const query = String(req.query.query || '').trim();
  if (query.length < 2) return res.status(400).json({ success: false, error: 'Enter at least two characters to search members.' });
  try {
    const matches = await guild.members.search({ query, limit: 25 });
    return res.json({ success: true, members: matches.map(member => ({ id: member.id, username: member.user.username, displayName: member.displayName, tag: member.user.tag })) });
  } catch (error) {
    return res.status(503).json({ success: false, error: 'Could not search server members. Check the bot has Server Members intent and try again.' });
  }
});

router.get('/:guildId', auth, requireGuildAccess, (req, res) => {
  const notifications = socialNotificationsService.getNotifications(req.params.guildId);
  const config = socialNotificationsService.getConfig(req.params.guildId);

  res.json({
    config,
    notifications
  });
});

router.post('/:guildId', auth, requireGuildAccess, express.json(), async (req, res) => {
  const { guildId } = req.params;
  const { platform, username, channelId, memberId, liveRoleIds } = req.body;

  // A body containing only configuration keys updates the server-wide notification switch/channels.
  if (!platform && !username && !channelId) {
    if (typeof req.body?.enabled !== 'boolean' && !req.body?.twitchChannelId && !req.body?.youtubeChannelId && !req.body?.kickChannelId && !req.body?.tiktokChannelId && !req.body?.rumbleChannelId) {
      return res.status(400).json({ success: false, error: 'Provide a notification or configuration update' });
    }
    socialNotificationsService.setConfig(guildId, req.body);
    if (req.body?.enabled === false) {
      const active = socialNotificationsService.getNotifications(guildId).filter(n => n.isLive);
      for (const notification of active) {
        await removeLiveRoles(req.app.locals.discordClient, guildId, notification);
        socialNotificationsService.setAssignedLiveRoles(guildId, notification.platform, notification.username, []);
        socialNotificationsService.updateStreamStatus(guildId, notification.platform, notification.username, false, notification.streamTitle);
      }
    }
    return res.json({ success: true, config: socialNotificationsService.getConfig(guildId) });
  }

  if (!platform || !username || !channelId) {
    return res.status(400).json({ success: false, error: 'Missing required fields: platform, username, channelId' });
  }

  const validPlatforms = ['twitch', 'tiktok', 'kick', 'youtube', 'rumble'];
  if (!validPlatforms.includes(platform.toLowerCase())) {
    return res.status(400).json({ success: false, error: `Invalid platform. Must be one of: ${validPlatforms.join(', ')}` });
  }

  const guild = req.app.locals.discordClient?.guilds?.cache?.get(guildId);
  if (!guild) return res.status(404).json({ success: false, error: 'Discord server not found.' });
  if (!memberId || !Array.isArray(liveRoleIds) || liveRoleIds.length === 0) return res.status(400).json({ success: false, error: 'Choose the Discord member and at least one Live role.' });
  try {
    const member = await guild.members.fetch(String(memberId));
    const botMember = guild.members.me || await guild.members.fetch(req.app.locals.discordClient.user.id);
    if (!botMember?.permissions.has('ManageRoles')) return res.status(403).json({ success: false, error: 'SpideyBot needs Manage Roles permission to manage Live roles.' });
    const uniqueRoleIds = [...new Set(liveRoleIds.map(String))];
    if (uniqueRoleIds.length > 10) return res.status(400).json({ success: false, error: 'Choose up to 10 Live roles per account.' });
    for (const roleId of uniqueRoleIds) {
      const role = await guild.roles.fetch(roleId);
      if (!role || role.id === guild.id || !role.editable) return res.status(400).json({ success: false, error: 'One or more selected roles cannot be managed by SpideyBot. Move the bot role above those roles and try again.' });
    }
    // Discord role hierarchy is enforced against the roles being assigned. Do not reject a member merely because their current highest role is above the bot; a lower, editable Live role may still be assignable.
  } catch (error) {
    return res.status(400).json({ success: false, error: error.message || 'Could not validate the selected member and roles.' });
  }

  try {
    const policy = subscriptionManager.getGuildPlanPolicy(guildId);
    const existingForPlatform = socialNotificationsService.getNotifications(guildId).filter(n => String(n.platform || '').toLowerCase() === platform.toLowerCase());
    const alreadyExists = existingForPlatform.some(n => String(n.username || '').toLowerCase() === String(username).toLowerCase());
    if (!alreadyExists && existingForPlatform.length >= policy.socialAccountsPerSection) {
      return res.status(403).json({ success: false, error: 'This server has reached its '+policy.socialAccountsPerSection+' account limit for '+platform.toUpperCase()+' on the '+policy.tier.toUpperCase()+' plan.', upgradeRequired: true, currentTier: policy.tier, limit: policy.socialAccountsPerSection, currentCount: existingForPlatform.length });
    }
    const result = socialNotificationsService.addNotification(guildId, {
      platform: platform.toLowerCase(),
      username,
      channelId,
      memberId: String(memberId),
      liveRoleIds: [...new Set(liveRoleIds.map(String))]
    });

    if (!result.success) {
      return res.status(400).json({ success: false, error: result.error });
    }

    res.json({ success: true, notification: result.notification });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.delete('/:guildId/:platform/:username', auth, requireGuildAccess, express.json(), async (req, res) => {
  const { guildId, platform, username } = req.params;

  try {
    const result = socialNotificationsService.removeNotification(guildId, platform, decodeURIComponent(username));
    if (result.success && result.notification?.isLive) await removeLiveRoles(req.app.locals.discordClient, guildId, result.notification);
    if (!result.success) {
      return res.status(400).json({ success: false, error: result.error });
    }
    res.json({ success: true, notification: result.notification });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/:guildId/:platform/:username/toggle', auth, requireGuildAccess, express.json(), async (req, res) => {
  const { guildId, platform, username } = req.params;

  try {
    const result = socialNotificationsService.toggleNotification(guildId, platform, decodeURIComponent(username));
    if (result.success && !result.notification.enabled && result.notification.isLive) {
      await removeLiveRoles(req.app.locals.discordClient, guildId, result.notification);
      socialNotificationsService.setAssignedLiveRoles(guildId, platform, decodeURIComponent(username), []);
      socialNotificationsService.updateStreamStatus(guildId, platform, decodeURIComponent(username), false, result.notification.streamTitle);
    }
    if (!result.success) {
      return res.status(400).json({ success: false, error: result.error });
    }
    res.json({ success: true, notification: result.notification });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/:guildId/check', auth, requireGuildAccess, express.json(), async (req, res) => {
  const { guildId } = req.params;

  try {
    const results = await socialNotificationsHandler.checkNow(guildId, req.app.locals.discordClient);
    res.json({ success: true, results });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
