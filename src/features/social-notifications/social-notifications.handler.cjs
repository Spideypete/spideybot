const axios = require('axios');
const { EmbedBuilder } = require('discord.js');
const socialNotificationsService = require('./social-notifications.service.cjs');

const PLATFORM_POLL_INTERVAL = 5 * 60 * 1000;
const POLL_ERROR_DELAY = 30 * 1000;

const pollIntervals = new Map();

function getTwitchStatus(username) {
  const clientId = process.env.TWITCH_CLIENT_ID;
  const clientSecret = process.env.TWITCH_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    return Promise.resolve({ isLive: false, error: 'Twitch credentials not configured' });
  }

  return axios.post(`https://id.twitch.tv/oauth2/token?client_id=${clientId}&client_secret=${clientSecret}&grant_type=client_credentials`)
    .then(response => {
      const token = response.data.access_token;
      return axios.get(`https://api.twitch.tv/helix/streams?user_login=${username}`, {
        headers: {
          'Client-ID': clientId,
          'Authorization': `Bearer ${token}`
        }
      });
    })
    .then(response => {
      const stream = response.data.data?.[0];
      if (stream) {
        return {
          isLive: true,
          title: stream.title || 'Live',
          game: stream.game_name || '',
          viewers: stream.viewer_count || 0,
          thumbnail: stream.thumbnail_url || '',
          startedAt: stream.started_at || ''
        };
      }
      return { isLive: false };
    })
    .catch(err => {
      console.error(`Twitch API error for ${username}:`, err.message);
      return { isLive: false, error: err.message };
    });
}

function getTikTokStatus(username) {
  return Promise.resolve({ isLive: false, error: 'TikTok API not yet implemented' });
}

function getKickStatus(username) {
  return axios.get(`https://kick.com/api/v2/channels/${username}`)
    .then(response => {
      const data = response.data;
      if (data?.data?.livestream) {
        return {
          isLive: true,
          title: data.data.livestream.session_title || 'Live',
          viewers: data.data.livestream.viewer_count || 0,
          thumbnail: data.data.livestream.thumbnail?.url || '',
          startedAt: data.data.livestream.created_at || ''
        };
      }
      return { isLive: false };
    })
    .catch(err => {
      console.error(`Kick API error for ${username}:`, err.message);
      return { isLive: false, error: err.message };
    });
}

function getYouTubeStatus(username) {
  const apiKey = process.env.YOUTUBE_API_KEY;
  if (!apiKey) {
    return Promise.resolve({ isLive: false, error: 'YouTube API key not configured' });
  }

  return axios.get(`https://www.googleapis.com/youtube/v3/search?part=snippet&channelId=${username}&type=video&eventType=live&key=${apiKey}`)
    .then(response => {
      const video = response.data.items?.[0];
      if (video) {
        return {
          isLive: true,
          title: video.snippet?.title || 'Live',
          thumbnail: video.snippet?.thumbnails?.high?.url || '',
          startedAt: video.snippet?.publishedAt || ''
        };
      }
      return { isLive: false };
    })
    .catch(err => {
      console.error(`YouTube API error for ${username}:`, err.message);
      return { isLive: false, error: err.message };
    });
}

async function getFeedLatest(platform, value) {
  let url=String(value||'').trim();
  if(platform==='reddit'&&!/^https?:\/\//i.test(url)){
    const raw=String(value||'').trim();
    const isUser=/^u\//i.test(raw);
    const handle=raw.replace(/^r\//i,'').replace(/^u\//i,'');
    url=isUser?'https://www.reddit.com/user/'+handle+'/new.json?limit=1':'https://www.reddit.com/r/'+handle+'/new.json?limit=1';
  } else if(platform==='reddit' && /^https?:\/\//i.test(url) && !/\.json(?:\?|$)/i.test(url)) {
    url=url.replace(/\/?$/,'')+'.json?limit=1';
  }
  if(!/^https?:\/\//i.test(url))throw new Error('Provide a valid HTTPS feed URL or Reddit community/user.');
  const response=await axios.get(url,{timeout:15000,headers:{'User-Agent':'SPIDEY-BOT/1.0 (feed notifications)'}});
  if(platform==='reddit'){
    const post=response.data?.data?.children?.[0]?.data;
    if(!post)return null;
    return {id:String(post.id),title:String(post.title||'New Reddit post'),url:'https://www.reddit.com'+String(post.permalink||'')};
  }
  const xml=String(response.data||'');
  const items=[...xml.matchAll(/<(item|entry)\b[^>]*>([\s\S]*?)<\/\1>/gi)];
  const item=items[0]?.[2];
  if(!item)return null;
  const readTag=(tag)=>{const m=item.match(new RegExp('<'+tag+'(?:\\s+[^>]*)?>([\\s\\S]*?)<\\/'+tag+'>','i'));return m?m[1].replace(/<!\[CDATA\[|\]\]>/g,'').replace(/<[^>]+>/g,'').trim():'';};
  const linkTag=item.match(/<link[^>]+href=["']([^"']+)["'][^>]*\/?\s*>/i);
  const urlValue=linkTag?.[1]||readTag('link')||readTag('guid')||readTag('id');
  const title=readTag('title')||'New feed item';
  return {id:readTag('guid')||readTag('id')||urlValue||title,title,url:urlValue};
}
async function sendFeedNotification(guild, notification, item) {
  const channel=guild.channels.cache.get(notification.channelId)||await guild.channels.fetch(notification.channelId).catch(()=>null);
  if(!channel?.isTextBased())return;
  const embed=new EmbedBuilder().setColor(0x6d3df5).setTitle('🆕 New '+String(notification.platform).toUpperCase()+' update').setDescription(String(item.title||'New item').slice(0,3500)).addFields({name:'Feed',value:String(notification.username).slice(0,1024)}).setTimestamp();
  if(String(item.url||'').startsWith('https://')||String(item.url||'').startsWith('http://'))embed.setURL(item.url);
  const content=notification.pingRoleId?'<@&'+notification.pingRoleId+'>':undefined;
  await channel.send({content,embeds:[embed],allowedMentions:{parse:[],roles:notification.pingRoleId?[notification.pingRoleId]:[]}});
}

const PLATFORM_API = {
  twitch: getTwitchStatus,
  tiktok: getTikTokStatus,
  kick: getKickStatus,
  youtube: getYouTubeStatus,
  reddit: (username)=>getFeedLatest('reddit',username),
  rss: (url)=>getFeedLatest('rss',url),
  podcast: (url)=>getFeedLatest('podcast',url),
  instagram: ()=>Promise.resolve({isLive:false,error:'Instagram monitoring requires an API integration; live checks are not configured'}),
  x: ()=>Promise.resolve({isLive:false,error:'X monitoring requires an API integration; live checks are not configured'})
};

async function checkPlatform(platform, username) {
  const checker = PLATFORM_API[platform];
  if (!checker) {
    return { isLive: false, error: `Unsupported platform: ${platform}` };
  }
  return checker(username);
}

async function sendLiveNotification(guild, notification, streamData) {
  const channel = guild.channels.cache.get(notification.channelId);
  if (!channel || channel.type !== 0) return;

  const embed = new EmbedBuilder()
    .setColor('#9146FF')
    .setTitle(`🔴 ${notification.username} is now live on ${notification.platform.charAt(0).toUpperCase() + notification.platform.slice(1)}`)
    .setDescription(streamData.title || 'Stream started')
    .addFields(
      { name: 'Platform', value: notification.platform.charAt(0).toUpperCase() + notification.platform.slice(1), inline: true },
      { name: 'Streamer', value: notification.username, inline: true }
    )
    .setURL(`https://${notification.platform}.com/${notification.username}`)
    .setFooter({ text: 'SPIDEY BOT Social Notifications' })
    .setTimestamp();

  if (streamData.thumbnail) {
    embed.setImage(streamData.thumbnail);
  }

  if (streamData.viewers) {
    embed.addFields({ name: 'Viewers', value: String(streamData.viewers), inline: true });
  }

  try {
    await channel.send({ content: notification.pingRoleId ? '<@&'+notification.pingRoleId+'>' : undefined, embeds: [embed], allowedMentions: { parse: [], roles: notification.pingRoleId ? [notification.pingRoleId] : [] } });
  } catch (err) {
    console.error(`Failed to send notification for ${notification.platform}/${notification.username}:`, err.message);
  }
}

async function syncLiveRoles(guild, notification, isLive) {
  if (!notification?.memberId) return [];
  const member = await guild.members.fetch(String(notification.memberId)).catch(() => null);
  if (!member) {
    console.warn('[Social Live Roles] Selected Discord member is no longer in the server:', notification.memberId);
    return [];
  }
  const changed = [];
  const roleIds = isLive
    ? (Array.isArray(notification.liveRoleIds) ? notification.liveRoleIds : [])
    : (Array.isArray(notification.assignedLiveRoleIds) ? notification.assignedLiveRoleIds : []);
  for (const roleId of roleIds) {
    const role = guild.roles.cache.get(String(roleId)) || await guild.roles.fetch(String(roleId)).catch(() => null);
    if (!role || !role.editable) {
      console.warn('[Social Live Roles] Role is missing or above the bot role:', roleId);
      continue;
    }
    try {
      if (isLive && !member.roles.cache.has(role.id)) {
        await member.roles.add(role, 'Creator went live on ' + notification.platform);
        changed.push(role.id);
      }
      if (!isLive && member.roles.cache.has(role.id)) {
        await member.roles.remove(role, 'Creator ended their ' + notification.platform + ' stream');
        changed.push(role.id);
      }
    } catch (error) {
      console.error('[Social Live Roles] Could not ' + (isLive ? 'add' : 'remove') + ' role ' + role.name + ':', error.message);
    }
  }
  return isLive ? changed : [];
}

async function pollGuild(guildId, client) {
  const guild = client?.guilds?.cache?.get(guildId);
  if (!guild) return;

  const serverSettings = socialNotificationsService.getConfig(guildId);
  if (!serverSettings.enabled) return [];
  const notifications = socialNotificationsService.getEnabledNotifications(guildId);
  const results = [];

  for (const notification of notifications) {
    try {
      if(['reddit','rss','podcast'].includes(notification.platform)){
        const item=await getFeedLatest(notification.platform,notification.username);
        if(!item)continue;
        const state=socialNotificationsService.updateFeedStatus(guildId,notification.platform,notification.username,item.id,item.title,item.url);
        if(state.isNew){await sendFeedNotification(guild,state.notification,item);results.push({notification:state.notification.username,platform:notification.platform,newItem:true});}
        continue;
      }
      const streamData = await checkPlatform(notification.platform, notification.username);
      if(streamData.error){console.warn('[SOCIAL ALERT]',notification.platform,notification.username,streamData.error);continue;}
      const status = socialNotificationsService.updateStreamStatus(guildId, notification.platform, notification.username, streamData.isLive, streamData.title);
      if (streamData.isLive) {
        // Reconcile roles on every successful live check, not only the first transition.
        // This retries temporary Discord/API failures for every streaming provider.
        const newlyAssignedRoleIds = await syncLiveRoles(guild, status.notification, true);
        const previouslyAssignedRoleIds = Array.isArray(status.notification.assignedLiveRoleIds) ? status.notification.assignedLiveRoleIds : [];
        const assignedRoleIds = [...new Set([...previouslyAssignedRoleIds, ...newlyAssignedRoleIds])];
        socialNotificationsService.setAssignedLiveRoles(guildId, notification.platform, notification.username, assignedRoleIds);
        if (status.wentLive) {
          await sendLiveNotification(guild, status.notification, streamData);
          results.push({ notification: status.notification.username, platform: notification.platform, wentLive: true, liveRolesAssigned: assignedRoleIds.length });
        }
      } else if (status.wentOffline) {
        await syncLiveRoles(guild, status.notification, false);
        socialNotificationsService.setAssignedLiveRoles(guildId, notification.platform, notification.username, []);
        results.push({ notification: status.notification.username, platform: notification.platform, wentOffline: true, liveRolesRemoved: status.notification.liveRoleIds?.length || 0 });
      }
    } catch (err) {
      console.error(`Poll error for ${notification.platform}/${notification.username}:`, err.message);
      results.push({ notification: notification.username, platform: notification.platform, error: err.message });
    }
  }

  return results;
}

async function pollAllGuilds(client) {
  const config = require('../../../config.json');
  const guildIds = Object.keys(config.guilds || {});

  const results = await Promise.allSettled(guildIds.map(guildId => pollGuild(guildId, client)));
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      console.error(`Polling failed for guild ${guildIds[index]}:`, result.reason);
    }
  });
}

function startPolling(client) {
  if (pollIntervals.has('global')) return;

  console.log('Starting social notification polling (every 5 minutes)');
  pollAllGuilds(client);

  const interval = setInterval(async () => {
    try {
      await pollAllGuilds(client);
    } catch (err) {
      console.error('Polling cycle error:', err);
    }
  }, PLATFORM_POLL_INTERVAL);

  pollIntervals.set('global', interval);
}

function stopPolling() {
  const interval = pollIntervals.get('global');
  if (interval) {
    clearInterval(interval);
    pollIntervals.delete('global');
    console.log('Social notification polling stopped');
  }
}

async function checkNow(guildId, client) {
  return await pollGuild(guildId, client);
}

module.exports = {
  startPolling,
  stopPolling,
  pollAllGuilds,
  checkNow,
  checkPlatform,
  syncLiveRoles,
  PLATFORM_API,
  PLATFORM_POLL_INTERVAL
};
