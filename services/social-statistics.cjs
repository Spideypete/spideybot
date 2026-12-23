// Official-platform social statistics for the dashboard.
// Credentials are read only from the hosting environment; never from browser input.
const fs = require("fs");
const path = require("path");
const { ChannelType, PermissionFlagsBits } = require("discord.js");
const statisticsCategory = require("./statistics-category.cjs");

const filePath = process.env.SPIDEY_SOCIAL_STATS_FILE ||
  (fs.existsSync("/data") ? "/data/spidey-social-statistics.json" : path.join(__dirname, "..", "data", "spidey-social-statistics.json"));
let state = { guilds: {} };
try {
  if (fs.existsSync(filePath)) {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (parsed && parsed.guilds && typeof parsed.guilds === "object") state = parsed;
  }
} catch (error) {
  console.error("[social-statistics] Could not load saved profiles:", error.message);
}
let writeQueue = Promise.resolve();
function persist() {
  const snapshot = JSON.stringify(state, null, 2);
  writeQueue = writeQueue.then(async () => {
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    const temp = filePath + ".tmp";
    await fs.promises.writeFile(temp, snapshot, "utf8");
    await fs.promises.rename(temp, filePath);
  }).catch(error => console.error("[social-statistics] Could not persist profiles:", error.message));
}

const crypto = require("crypto");
function encryptionKey() {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET must be configured before Twitch authorisation can be stored securely.");
  return crypto.scryptSync(secret, "spideybot-twitch-oauth-v1", 32);
}
function encryptAuth(value) {
  const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return { iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: encrypted.toString("base64") };
}
function decryptAuth(value) {
  if (!value) return null;
  const decipher = crypto.createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(value.iv, "base64"));
  decipher.setAuthTag(Buffer.from(value.tag, "base64"));
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(value.data, "base64")), decipher.final()]).toString("utf8"));
}
function getProfile(guildId, profileId) {
  return getProfiles(String(guildId)).find(item => item.id === String(profileId)) || null;
}
function saveTwitchAuth(guildId, profileId, auth) {
  const profile = getProfile(guildId, profileId);
  if (!profile || profile.platform !== "twitch") throw new Error("Twitch counter not found.");
  profile.twitchAuth = encryptAuth(auth);
  persist();
  return true;
}
function getTwitchAuth(guildId, profileId) {
  const profile = getProfile(guildId, profileId);
  return profile?.twitchAuth ? decryptAuth(profile.twitchAuth) : null;
}
function isTwitchAuthorised(profile) { return Boolean(profile?.twitchAuth); }

const PLATFORMS = ["twitch", "youtube", "kick"];
const PLATFORM_LABELS = { twitch: "Twitch", youtube: "YouTube", kick: "Kick" };
const METRIC_OPTIONS = {
 twitch: [{id:"followers",label:"Followers"},{id:"live",label:"Live status"},{id:"viewers",label:"Live viewers"}],
 youtube: [{id:"followers",label:"Subscribers"},{id:"views",label:"Total views"},{id:"videos",label:"Video count"}],
 kick: [{id:"followers",label:"Followers"},{id:"subscribers",label:"Active subscribers"},{id:"live",label:"Live status"},{id:"viewers",label:"Live viewers"}]
};
const COUNTER_LIMITS = {free:0,premium:5,pro:10};
function getCounterLimit(tier){return COUNTER_LIMITS[String(tier||"free").toLowerCase()]||0;}
function getProfiles(guildId) {
  if (!Array.isArray(state.guilds[guildId])) state.guilds[guildId] = [];
  return state.guilds[guildId];
}
function list(guildId) {
  return getProfiles(String(guildId)).map(item => { const { twitchAuth, ...safe } = item; return { ...safe, twitchAuthorised: Boolean(twitchAuth), metrics: item.metrics ? { ...item.metrics } : null }; });
}
function add(guildId, platform, handle, metric, label, tier) {
 platform=String(platform||"").toLowerCase(); handle=String(handle||"").trim().replace(/^@/,""); metric=String(metric||"").toLowerCase(); label=String(label||"").trim();
 if(!PLATFORMS.includes(platform)) throw new Error("Choose a supported social platform.");
 if(!handle||handle.length>200) throw new Error("Enter a valid account or channel name.");
 if(!METRIC_OPTIONS[platform].some(x=>x.id===metric)) throw new Error("Choose a statistic available for this platform.");
 const items=getProfiles(String(guildId)), limit=getCounterLimit(tier);
 if(!limit) throw new Error("Social platform counters require Premium or Pro.");
 if(items.length>=limit) throw new Error("Your "+tier+" plan allows up to "+limit+" social counters per server.");
 if(items.some(x=>x.platform===platform&&x.handle.toLowerCase()===handle.toLowerCase()&&x.metric===metric)) throw new Error("That statistic is already configured for this account.");
 const item={id:require("crypto").randomUUID(),platform,handle,metric,label:label.slice(0,60)||(handle+" "+(METRIC_OPTIONS[platform].find(x=>x.id===metric)?.label||metric)),channelId:null,createdAt:new Date().toISOString(),lastChecked:null,status:"pending",metrics:null,error:null};
 items.push(item);persist();return {...item};
}
function setChannelId(guildId, profileId, channelId) { const profile=getProfile(guildId,profileId); if(!profile) throw new Error("Social counter not found."); profile.channelId=channelId?String(channelId):null; persist(); return {...profile}; }
function remove(guildId, profileId) {
  const items = getProfiles(String(guildId));
  const next = items.filter(item => item.id !== String(profileId));
  if (next.length === items.length) return false;
  state.guilds[String(guildId)] = next; persist(); return true;
}
async function requestJson(url, options = {}) {
  const response = await fetch(url, { ...options, headers: { "Accept": "application/json", ...(options.headers || {}) }, signal: AbortSignal.timeout(12000) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body?.message || body?.error?.message || body?.error_description || ("Provider returned HTTP " + response.status));
    error.status = response.status; throw error;
  }
  return body;
}
async function twitchToken() {
  if (process.env.TWITCH_USER_ACCESS_TOKEN) return process.env.TWITCH_USER_ACCESS_TOKEN;
  if (!process.env.TWITCH_CLIENT_ID || !process.env.TWITCH_CLIENT_SECRET) return null;
  const body = new URLSearchParams({ client_id: process.env.TWITCH_CLIENT_ID, client_secret: process.env.TWITCH_CLIENT_SECRET, grant_type: "client_credentials" });
  const result = await requestJson("https://id.twitch.tv/oauth2/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
  return result.access_token || null;
}
async function youtube(profile) {
  if (!process.env.YOUTUBE_API_KEY) throw new Error("YouTube API is not connected. Add YOUTUBE_API_KEY in Railway Variables.");
  const handle = profile.handle;
  const params = new URLSearchParams({ part: "snippet,statistics", key: process.env.YOUTUBE_API_KEY, maxResults: "1" });
  if (/^UC[a-zA-Z0-9_-]{20,}$/.test(handle)) params.set("id", handle);
  else params.set("forHandle", handle.startsWith("@") ? handle : "@" + handle);
  const data = await requestJson("https://www.googleapis.com/youtube/v3/channels?" + params);
  const channel = data.items?.[0];
  if (!channel) throw new Error("YouTube channel was not found. Use its @handle or channel ID.");
  if (profile.metric === "followers" && channel.statistics?.hiddenSubscriberCount) throw new Error("This YouTube channel hides its subscriber count, so that counter is unavailable.");
  return { displayName: channel.snippet?.title || handle, followers: Number(channel.statistics?.subscriberCount || 0), views: Number(channel.statistics?.viewCount || 0), videos: Number(channel.statistics?.videoCount || 0), url: "https://www.youtube.com/channel/" + channel.id };
}
async function reddit(profile) {
  const name = profile.handle.replace(/^r\//i, "");
  let token = null;
  if (process.env.REDDIT_CLIENT_ID && process.env.REDDIT_CLIENT_SECRET) {
    const auth = Buffer.from(process.env.REDDIT_CLIENT_ID + ":" + process.env.REDDIT_CLIENT_SECRET).toString("base64");
    const result = await requestJson("https://www.reddit.com/api/v1/access_token", { method: "POST", headers: { Authorization: "Basic " + auth, "Content-Type": "application/x-www-form-urlencoded", "User-Agent": process.env.REDDIT_USER_AGENT || "SpideyBot/1.0" }, body: new URLSearchParams({ grant_type: "client_credentials" }) });
    token = result.access_token;
  }
  const headers = { "User-Agent": process.env.REDDIT_USER_AGENT || "SpideyBot/1.0 (social statistics)" };
  if (token) headers.Authorization = "Bearer " + token;
  const redditUrl = (token ? "https://oauth.reddit.com/r/" : "https://www.reddit.com/r/") + encodeURIComponent(name) + (token ? "/about" : "/about.json");
  const data = await requestJson(redditUrl, { headers });
  const sub = data.data;
  if (!sub) throw new Error("Reddit community was not found or is not accessible.");
  return { displayName: "r/" + (sub.display_name || name), followers: Number(sub.subscribers || 0), active: Number(sub.accounts_active || 0), url: "https://www.reddit.com/r/" + encodeURIComponent(name) };
}
async function twitch(profile) {
  if (!process.env.TWITCH_CLIENT_ID) throw new Error("Twitch API is not connected. Add TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET in Railway Variables.");
  const token = await twitchToken();
  if (!token) throw new Error("Twitch OAuth could not be authorised.");
  const headers = { "Client-Id": process.env.TWITCH_CLIENT_ID, Authorization: "Bearer " + token };
  const userData = await requestJson("https://api.twitch.tv/helix/users?login=" + encodeURIComponent(profile.handle), { headers });
  const user = userData.data?.[0];
  if (!user) throw new Error("Twitch channel was not found.");
  const streamData = await requestJson("https://api.twitch.tv/helix/streams?user_id=" + encodeURIComponent(user.id), { headers });
  const stream = streamData.data?.[0] || null;
  const metrics = { displayName: user.display_name || profile.handle, live: Boolean(stream), viewers: stream ? Number(stream.viewer_count || 0) : 0, url: "https://twitch.tv/" + user.login };
  // Twitch follower totals require a broadcaster/moderator user token with moderator:read:followers.
  // App tokens continue to serve public live status and viewer counters.
  if (profile.twitchAuth) {
    try {
      let auth = decryptAuth(profile.twitchAuth);
      if (!auth.accessToken || Number(auth.expiresAt || 0) <= Date.now() + 60000) {
        const refreshed = await requestJson("https://id.twitch.tv/oauth2/token", {
          method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ client_id: process.env.TWITCH_CLIENT_ID, client_secret: process.env.TWITCH_CLIENT_SECRET, grant_type: "refresh_token", refresh_token: auth.refreshToken })
        });
        auth = { ...auth, accessToken: refreshed.access_token, refreshToken: refreshed.refresh_token || auth.refreshToken, expiresAt: Date.now() + Number(refreshed.expires_in || 0) * 1000 };
        profile.twitchAuth = encryptAuth(auth);
      }
      const followerData = await requestJson("https://api.twitch.tv/helix/channels/followers?broadcaster_id=" + encodeURIComponent(user.id) + "&first=1", {
        headers: { "Client-Id": process.env.TWITCH_CLIENT_ID, Authorization: "Bearer " + auth.accessToken }
      });
      metrics.followers = Number(followerData.total || 0);
      metrics.authorisedAs = auth.authorisedLogin || "Twitch account";
    } catch (error) {
      metrics.followersUnavailable = "Twitch authorisation expired or lacks access. Reconnect the broadcaster or an authorised moderator.";
    }
  } else {
    metrics.followersUnavailable = "Connect the broadcaster's Twitch account (or an authorised moderator account) with moderator:read:followers to retrieve followers.";
  }
  return metrics;
}
async function instagram(profile) {
  if (!process.env.INSTAGRAM_ACCESS_TOKEN || !process.env.INSTAGRAM_BUSINESS_ACCOUNT_ID) throw new Error("Instagram requires an authorised Professional account. Add INSTAGRAM_ACCESS_TOKEN and INSTAGRAM_BUSINESS_ACCOUNT_ID in Railway Variables.");
  const fields = "username,followers_count,media_count";
  const data = await requestJson("https://graph.facebook.com/v22.0/" + encodeURIComponent(process.env.INSTAGRAM_BUSINESS_ACCOUNT_ID) + "?" + new URLSearchParams({ fields, access_token: process.env.INSTAGRAM_ACCESS_TOKEN }));
  if (profile.handle && data.username && data.username.toLowerCase() !== profile.handle.toLowerCase()) throw new Error("The connected Instagram account does not match @" + profile.handle + ".");
  return { displayName: "@" + (data.username || profile.handle), followers: Number(data.followers_count || 0), posts: Number(data.media_count || 0), url: "https://www.instagram.com/" + (data.username || profile.handle) + "/" };
}
async function tiktok(profile) {
  if (!process.env.TIKTOK_ACCESS_TOKEN) throw new Error("TikTok requires an authorised account and user.info.stats permission. Add TIKTOK_ACCESS_TOKEN in Railway Variables.");
  const data = await requestJson("https://open.tiktokapis.com/v2/user/info/?fields=display_name,follower_count,following_count,likes_count,video_count", { headers: { Authorization: "Bearer " + process.env.TIKTOK_ACCESS_TOKEN } });
  const user = data.data?.user;
  if (!user) throw new Error("TikTok did not return an authorised profile.");
  return { displayName: user.display_name || profile.handle, followers: Number(user.follower_count || 0), likes: Number(user.likes_count || 0), videos: Number(user.video_count || 0), url: "https://www.tiktok.com/@" + profile.handle };
}
async function xStats(profile) {
  if (!process.env.X_BEARER_TOKEN) throw new Error("X API is not connected. Add X_BEARER_TOKEN in Railway Variables.");
  const data = await requestJson("https://api.x.com/2/users/by/username/" + encodeURIComponent(profile.handle) + "?user.fields=public_metrics", { headers: { Authorization: "Bearer " + process.env.X_BEARER_TOKEN } });
  const user = data.data;
  if (!user) throw new Error("X account was not found.");
  return { displayName: user.name || profile.handle, followers: Number(user.public_metrics?.followers_count || 0), posts: Number(user.public_metrics?.tweet_count || 0), url: "https://x.com/" + user.username };
}
async function kick(profile) {
  if (!process.env.KICK_CLIENT_ID || !process.env.KICK_CLIENT_SECRET) throw new Error("Kick API is not connected. Add KICK_CLIENT_ID and KICK_CLIENT_SECRET in Railway Variables.");
  const body = new URLSearchParams({ grant_type: "client_credentials", client_id: process.env.KICK_CLIENT_ID, client_secret: process.env.KICK_CLIENT_SECRET });
  const tokenData = await requestJson("https://id.kick.com/oauth/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
  const data = await requestJson("https://api.kick.com/public/v1/channels?slug=" + encodeURIComponent(profile.handle), { headers: { Authorization: "Bearer " + tokenData.access_token } });
  const channel = data.data?.[0];
  if (!channel) throw new Error("Kick channel was not found.");
  if (channel.active_subscribers_count == null || !Number.isFinite(Number(channel.active_subscribers_count))) throw new Error("Kick did not return an active subscriber total for this channel. Check that the Kick developer app has access to the official channel API.");
  const metrics = { displayName: channel.slug || profile.handle, subscribers: Number(channel.active_subscribers_count), live: Boolean(channel.stream?.is_live), viewers: Number(channel.stream?.viewer_count || 0), url: "https://kick.com/" + (channel.slug || profile.handle) };
  if (profile.metric === "followers") {
    // Kick's documented public API does not expose follower totals. This public
    // website endpoint currently does; it is undocumented and may change.
    const publicProfile = await requestJson("https://kick.com/api/v2/channels/" + encodeURIComponent(profile.handle));
    const followerCount = publicProfile.followers_count ?? publicProfile.user?.followers_count ?? publicProfile.data?.followers_count;
    if (followerCount == null || !Number.isFinite(Number(followerCount))) {
      throw new Error("Kick did not return a public follower total for this channel. Its follower-count endpoint may be unavailable.");
    }
    metrics.followers = Number(followerCount);
  }
  return metrics;
}
async function fetchMetrics(profile) {
  switch (profile.platform) {
    case "twitch": return twitch(profile);
    case "youtube": return youtube(profile);
    case "reddit": return reddit(profile);
    case "instagram": return instagram(profile);
    case "tiktok": return tiktok(profile);
    case "x": return xStats(profile);
    case "kick": return kick(profile);
    default: throw new Error("No official API adapter is available for this platform.");
  }
}
function socialCounterValue(profile) {
  const metrics=profile.metrics||{};
  const value=metrics[profile.metric];
  if (typeof value === "boolean") return value ? "LIVE" : "OFFLINE";
  if (typeof value === "number") return value.toLocaleString("en-US");
  return value == null ? "Unavailable" : String(value);
}
async function refreshProfile(guildId, profileId, client) {
  const profile=getProfile(String(guildId),String(profileId));
  if(!profile) throw new Error("Social counter not found.");
  try {
    profile.metrics=await fetchMetrics(profile);
    profile.status="connected"; profile.error=null; profile.lastChecked=new Date().toISOString();
  } catch(error) {
    profile.status="error"; profile.error=error.message||"Provider request failed"; profile.lastChecked=new Date().toISOString();
    persist();
    return {...profile,metrics:profile.metrics?{...profile.metrics}:null};
  }
  if(client && profile.metrics?.[profile.metric] == null) {
    profile.channelError=profile.metrics?.followersUnavailable || "The provider did not return the selected statistic yet. Check its authorisation and API access.";
    try {
      const guild=client.guilds.cache.get(String(guildId));
      const channel=guild&&profile.channelId?(guild.channels.cache.get(profile.channelId)||await guild.channels.fetch(profile.channelId).catch(()=>null)):null;
      if(guild&&channel) await statisticsCategory.syncChannel(guild,channel);
    } catch(error) {
      profile.channelError += " Category sync: " + (error.message||"failed");
    }
  } else if(client) {
    try {
      const guild=client.guilds.cache.get(String(guildId));
      if(guild) {
        const botMember=guild.members.me || await guild.members.fetchMe().catch(()=>null);
        if(!botMember?.permissions?.has(PermissionFlagsBits.ManageChannels)) throw new Error("SPIDEY BOT needs Manage Channels permission to create and update social counter channels.");
        const name=(profile.label+": "+socialCounterValue(profile)).slice(0,100);
        const { category } = await statisticsCategory.ensure(guild);
        let channel=profile.channelId?await guild.channels.fetch(profile.channelId).catch(()=>null):null;
        if(!channel) {
          channel=await guild.channels.create({name,type:ChannelType.GuildVoice,parent:category.id,reason:"SPIDEY BOT social platform statistics counter"});
          profile.channelId=channel.id;
        } else if(typeof channel.setName==="function" && channel.name!==name) {
          await channel.setName(name,"SPIDEY BOT social platform statistics counter");
        }
        await statisticsCategory.syncChannel(guild,channel);
        profile.channelError=null;
      }
    } catch(error) {
      profile.channelError=error.message||"Could not create or update the Discord counter channel.";
      console.error("[social-statistics] Could not sync Discord counter for",profile.id,profile.channelError);
    }
  }
  persist();
  return {...profile,metrics:profile.metrics?{...profile.metrics}:null};
}
async function refresh(guildId, client) {
  const profiles=getProfiles(String(guildId)),results=[];
  for(const profile of profiles) results.push(await refreshProfile(guildId,profile.id,client));
  return results;
}
async function refreshAll(client) {
  for(const guildId of Object.keys(state.guilds)) {
    try { await refresh(guildId,client); }
    catch(error) { console.error("[social-statistics] Guild refresh failed",guildId,error.message); }
  }
}
module.exports = { PLATFORMS, PLATFORM_LABELS, METRIC_OPTIONS, getCounterLimit, list, add, remove, refresh, refreshProfile, refreshAll, setChannelId, getProfile, saveTwitchAuth, getTwitchAuth, isTwitchAuthorised };
