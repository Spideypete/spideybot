const fs = require("fs");
const path = require("path");
const statisticsCategory = require("./statistics-category.cjs");

const filePath = process.env.SPIDEY_STAT_CHANNELS_FILE ||
  (fs.existsSync("/data") ? "/data/spidey-stat-channels.json" : path.join(__dirname, "..", "data", "spidey-stat-channels.json"));
let state = { guilds: {}, peaks: {} };
try {
  if (fs.existsSync(filePath)) {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (parsed && parsed.guilds) state = { guilds: parsed.guilds, peaks: parsed.peaks && typeof parsed.peaks === "object" ? parsed.peaks : {} };
  }
} catch (error) {
  console.error("[stat-channels] Could not load saved counter configuration:", error.message);
}
let writeQueue = Promise.resolve();
function persist() {
  const snapshot = JSON.stringify(state, null, 2);
  writeQueue = writeQueue.then(async () => {
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    const temp = filePath + ".tmp";
    await fs.promises.writeFile(temp, snapshot, "utf8");
    await fs.promises.rename(temp, filePath);
  }).catch(error => console.error("[stat-channels] Could not save counters:", error.message));
}
function getGuildCounters(guildId) {
  if (!state.guilds[guildId]) state.guilds[guildId] = [];
  if (!Array.isArray(state.guilds[guildId])) state.guilds[guildId] = [];
  return state.guilds[guildId];
}
function list(guildId) {
  return getGuildCounters(String(guildId)).map(item => ({ ...item }));
}
function add(guildId, counter) {
  const items = getGuildCounters(String(guildId));
  if (items.some(item => item.channelId === counter.channelId)) throw new Error("That channel already has a statistics counter.");
  if (items.length >= 20) throw new Error("A server can have up to 20 statistics counters.");
  const item = {
    id: String(counter.channelId),
    channelId: String(counter.channelId),
    metric: String(counter.metric),
    label: String(counter.label || "").trim().slice(0, 45),
    roleId: counter.roleId ? String(counter.roleId) : null,
    createdAt: new Date().toISOString()
  };
  items.push(item);
  persist();
  return { ...item };
}
function remove(guildId, counterId) {
  const items = getGuildCounters(String(guildId));
  const next = items.filter(item => item.id !== String(counterId) && item.channelId !== String(counterId));
  if (next.length === items.length) return false;
  state.guilds[String(guildId)] = next;
  persist();
  return true;
}
function metricValue(guild, counter) {
  const members = guild.members.cache;
  const approximateOnline = Number(guild.approximatePresenceCount);
  switch (counter.metric) {
    case "members": return guild.memberCount ?? members.size;
    case "humans": return members.filter(member => !member.user.bot).size;
    case "bots": return members.filter(member => member.user.bot).size;
    case "channels": return guild.channels.cache.filter(channel => channel.type !== 4).size;
    case "online": return Number.isFinite(approximateOnline) && approximateOnline >= 0 ? approximateOnline : members.filter(member => !member.user.bot && member.presence && member.presence.status !== "offline").size;
    case "boosters": return Number(guild.premiumSubscriptionCount) || 0;
    case "peakOnline": return Number(state.peaks[guild.id]) || 0;
    case "roleMembers": {
      if (!counter.roleId) return 0;
      const role = guild.roles.cache.get(counter.roleId);
      return role ? role.members.size : 0;
    }
    default: return null;
  }
}
async function refreshGuild(client, guildId) {
  const guild = client.guilds.cache.get(String(guildId));
  if (!guild) return;
  const counters = list(guild.id);
  if (!counters.length) return;
  await statisticsCategory.ensure(guild);
  // Fetch Discord's approximate presence count without requesting privileged
  // member/presence intents or downloading every member in the guild.
  try {
    const freshGuild = await client.guilds.fetch({ guild: guild.id, withCounts: true, force: true });
    if (freshGuild) {
      guild.approximatePresenceCount = freshGuild.approximatePresenceCount;
      guild.premiumSubscriptionCount = freshGuild.premiumSubscriptionCount ?? guild.premiumSubscriptionCount;
      guild.memberCount = freshGuild.memberCount ?? guild.memberCount;
    }
  } catch (error) {
    console.warn("[stat-channels] Could not refresh approximate guild counts for", guild.id, error.message);
  }
  const currentOnline = Number(guild.approximatePresenceCount);
  if (Number.isFinite(currentOnline) && currentOnline >= 0 && currentOnline > (Number(state.peaks[guild.id]) || 0)) {
    state.peaks[guild.id] = currentOnline;
    persist();
  }
  // Member-based counters use cached data; no full member-list requests are made.
  for (const counter of counters) {
    try {
      const channel = guild.channels.cache.get(counter.channelId) || await guild.channels.fetch(counter.channelId).catch(() => null);
      if (!channel || typeof channel.setName !== "function") {
        // A deleted/inaccessible channel can never be updated. Remove its stale
        // configuration so this warning does not repeat every five minutes.
        const current = getGuildCounters(guild.id);
        state.guilds[guild.id] = current.filter(item => item.id !== counter.id && item.channelId !== counter.channelId);
        persist();
        console.info("[stat-channels] Cleaned up unavailable counter configuration for channel", counter.channelId, "in guild", guild.id, ". Recreate it in the dashboard if needed.");
        continue;
      }
      await statisticsCategory.syncChannel(guild, channel);
      const value = metricValue(guild, counter);
      if (value === null) continue;
      const prefix = counter.label || ({
        members: "Members", humans: "People", bots: "Bots", channels: "Channels",
        online: "Online", boosters: "Nitro Boosters", peakOnline: "Peak Online", roleMembers: "Role members"
      }[counter.metric] || "Stats");
      const name = (prefix + ": " + Number(value).toLocaleString("en-US")).slice(0, 100);
      if (channel.name !== name) await channel.setName(name, "SPIDEY BOT live server statistics counter");
    } catch (error) {
      console.error("[stat-channels] Could not update counter", counter.channelId, error.message);
    }
  }
}
async function refreshAll(client) {
  for (const guildId of Object.keys(state.guilds)) {
    try { await refreshGuild(client, guildId); } catch (error) {
      console.error("[stat-channels] Guild refresh failed", guildId, error.message);
    }
  }
}
module.exports = { list, add, remove, refreshGuild, refreshAll };
