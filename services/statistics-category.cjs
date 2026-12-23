const fs = require("fs");
const path = require("path");
const { ChannelType, PermissionFlagsBits } = require("discord.js");

const filePath = process.env.SPIDEY_STATISTICS_CATEGORY_FILE ||
  (fs.existsSync("/data") ? "/data/spidey-statistics-category.json" : path.join(__dirname, "..", "data", "spidey-statistics-category.json"));
let state = { guilds: {} };
try {
  if (fs.existsSync(filePath)) {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (parsed && parsed.guilds && typeof parsed.guilds === "object") state = parsed;
  }
} catch (error) {
  console.error("[statistics-category] Could not load settings:", error.message);
}
let writeQueue = Promise.resolve();
function persist() {
  const snapshot = JSON.stringify(state, null, 2);
  writeQueue = writeQueue.then(async () => {
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    const temp = filePath + ".tmp";
    await fs.promises.writeFile(temp, snapshot, "utf8");
    await fs.promises.rename(temp, filePath);
  }).catch(error => console.error("[statistics-category] Could not save settings:", error.message));
}
function getSettings(guildId) {
  if (!state.guilds[String(guildId)]) state.guilds[String(guildId)] = { categoryId: null, defaultRoleId: null, selectedRoleId: null };
  return state.guilds[String(guildId)];
}
async function ensure(guild) {
  if (!guild) throw new Error("Discord server is unavailable.");
  const settings = getSettings(guild.id);
  const botMember = guild.members.me || await guild.members.fetchMe().catch(() => null);
  if (!botMember?.permissions?.has(PermissionFlagsBits.ManageChannels)) {
    throw new Error("SPIDEY BOT needs Manage Channels permission to configure the Statistics category.");
  }
  let category = settings.categoryId ? await guild.channels.fetch(settings.categoryId).catch(() => null) : null;
  if (!category || category.type !== ChannelType.GuildCategory) {
    category = guild.channels.cache.find(channel => channel.type === ChannelType.GuildCategory && channel.name.toLowerCase() === "statistics") || null;
    if (!category) category = await guild.channels.create({ name: "📊 Statistics", type: ChannelType.GuildCategory, reason: "SPIDEY BOT statistics counter category" });
    settings.categoryId = category.id;
  }
  let defaultRole = settings.defaultRoleId ? guild.roles.cache.get(settings.defaultRoleId) : null;
  if (!defaultRole) {
    defaultRole = guild.roles.cache.find(role => role.name === "Statistics Viewer" && !role.managed) || null;
    if (!defaultRole) {
      if (!botMember.permissions.has(PermissionFlagsBits.ManageRoles)) {
        throw new Error("SPIDEY BOT needs Manage Roles permission once to create the default Statistics Viewer role.");
      }
      defaultRole = await guild.roles.create({ name: "Statistics Viewer", permissions: [], reason: "Default role for viewing SPIDEY BOT statistics counters" });
    }
    settings.defaultRoleId = defaultRole.id;
  }
  if (!settings.selectedRoleId || !guild.roles.cache.has(settings.selectedRoleId)) settings.selectedRoleId = defaultRole.id;
  const selectedRole = guild.roles.cache.get(settings.selectedRoleId);
  const overwrites = [
    { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
    { id: selectedRole.id, allow: [PermissionFlagsBits.ViewChannel], deny: [PermissionFlagsBits.Connect, PermissionFlagsBits.MoveMembers, PermissionFlagsBits.ManageChannels] },
    { id: botMember.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageChannels] }
  ];
  await category.permissionOverwrites.set(overwrites, "SPIDEY BOT Statistics category access");
  persist();
  return { category, selectedRole, settings };
}
async function syncChannel(guild, channel) {
  if (!channel || !guild) return null;
  const { category } = await ensure(guild);
  if (channel.parentId !== category.id) await channel.setParent(category.id, { lockPermissions: true, reason: "Move statistics counter into the Statistics category" });
  else await channel.lockPermissions().catch(() => {});
  return channel;
}
async function configure(guild, roleId) {
  const role = guild.roles.cache.get(String(roleId || ""));
  if (!role || role.id === guild.id) throw new Error("Choose a valid server role for Statistics access.");
  const settings = getSettings(guild.id);
  settings.selectedRoleId = role.id;
  persist();
  const { category } = await ensure(guild);
  for (const channel of guild.channels.cache.filter(item => item.parentId === category.id).values()) {
    await channel.lockPermissions().catch(() => {});
  }
  return getSettings(guild.id);
}
function describe(guild) {
  const settings = getSettings(guild.id);
  return {
    categoryId: settings.categoryId,
    selectedRoleId: settings.selectedRoleId || settings.defaultRoleId,
    defaultRoleId: settings.defaultRoleId,
    roles: guild.roles.cache.filter(role => role.id !== guild.id && !role.managed).map(role => ({ id: role.id, name: role.name }))
  };
}
module.exports = { ensure, syncChannel, configure, describe };
