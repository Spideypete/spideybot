const { EmbedBuilder, PermissionFlagsBits, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const fs = require('fs');
const path = require('path');
const svc=require('./spidey-suite.service.cjs');
const { ServerMessagesService } = require('../server-messages/server-messages.service.cjs');
const { renderWelcomeImage, normalizeTemplate } = require('../../../services/welcome-image-renderer.cjs');
const serverMessages = new ServerMessagesService();
const advice=['Be curious before being certain.','Small consistent actions compound.','Ask clear questions and verify assumptions.','Leave systems easier to understand than you found them.'];
const jokes=['Why did the scarecrow win an award? Because he was outstanding in his field.','I only know 25 letters of the alphabet. I do not know y.','Why do programmers prefer dark mode? Because light attracts bugs.'];
const wyr=['Unlimited money or unlimited time?','Always early or always prepared?','Explore space or the deep ocean?'];
const levelXpCooldown=new Map();
const ticTacToeGames=new Map();
const achievements=require('../achievements/achievements.service.cjs');
const inviteTracker=require('../invite-tracker/invite-tracker.service.cjs');
const socialNotifications=require('../social-notifications/social-notifications.service.cjs');
const giveaways=require('../giveaways/giveaways.service.cjs');
const subscriptionManager=require('../../../services/subscription.manager.js');
const ticketRuntime=require('../tickets/ticketing.runtime.cjs');
const customSlashRuntime=require('../custom-commands/custom-slash-runtime.cjs');
const reactionRolesService=require('../reaction-roles/reaction-roles.service.cjs');
const fmt=n=>new Intl.NumberFormat().format(Math.max(0,n||0));
const currencyText=(guildId,economy,amount)=>{const tier=subscriptionManager.getGuildPlanPolicy(guildId).tier;const symbol=tier==='free'?'₵':String(economy?.currencySymbol||'₵').slice(0,8);const configuredName=String(economy?.currencyName||economy?.currency||'Web Fluid').trim();const cleanedName=configuredName.startsWith(symbol+' ')?configuredName.slice(symbol.length).trim():configuredName;const name=['coins','coin','credits','credit'].includes(cleanedName.toLowerCase())?'Web Fluid':(cleanedName||'Web Fluid');return symbol+fmt(amount)+' '+name;};
const workCooldownMs=(tier,economy)=>subscriptionManager.getEconomyWorkCooldownMs(tier,economy?.workCooldownHours);
const workCooldownReply=(last,cooldown)=>'⏳ You have already worked. You can work again <t:'+Math.ceil((last+cooldown)/1000)+':R>.';
const isAdmin=i=>!!i.member?.permissions?.has(PermissionFlagsBits.Administrator);
const who=i=>i.options.getUser('user')||i.user;
const COMMAND_FEATURE={
  goodbye:'welcome',avatar:'members',userinfo:'members',serverinfo:'members',roleinfo:'members',botinfo:'system',membercount:'members',permissions:'members',profile:'members',rank:'levels',
  daily:'economy',work:'economy',beg:'economy',deposit:'economy',withdraw:'economy',inventory:'economy',shop:'economy',buy:'economy',give:'economy',rob:'economy',crime:'economy',pet:'economy',
  poll:'polls',deletepoll:'polls',calculator:'community',ascii:'community',advice:'community',dadjoke:'community',wouldyourrather:'community',hack:'community',relationship:'community',
  warn:'moderator',warnings:'moderator',kick:'moderator',ban:'moderator',mute:'moderator',unmute:'moderator',purge:'moderator',softban:'moderator',unban:'moderator',clearwarnings:'moderator',slowmode:'moderator',lock:'moderator',unlock:'moderator',nickname:'moderator',role:'moderator',announce:'moderator',say:'moderator',thread:'ticketing',ticket:'ticketing',
  automod:'automod',automodwords:'automod',automodlinks:'automod',automodspam:'automod',auditlog:'audit',setprefix:'welcome',sticky:'commands',unsticky:'commands',counting:'community',welcome:'welcome',autorole:'welcome',verify:'moderator',commandtoggle:'commands',
  levelrewards:'levels',setlevelreward:'levels',resetxp:'levels',addxp:'levels',setxp:'levels',removexp:'levels',
  blacklist:'moderator',unblacklist:'moderator'
};
const featureForCommand=n=>COMMAND_FEATURE[n]||null;
const featureIsOn=(c,key)=>!key||c.plugins?.[key]!==false;
async function sendModerationLog(i,action,target,reason){
  try{
    const configPath=path.join(__dirname,'../../../config.json');
    const rootConfig=JSON.parse(fs.readFileSync(configPath,'utf8'));
    const guildConfig=rootConfig.guilds?.[i.guild.id]||{};
    const modLogging=guildConfig.logging?.moderationLogging||{};
    const toggleMap={WARN:'logWarns',KICK:'logKicks',BAN:'logBans',MUTE:'logMutes',UNMUTE:'logMutes'};
    if(modLogging[toggleMap[action]]===false)return;
    const channelId=modLogging.modLogChannel||guildConfig.modLogChannelId||modLogging.logChannel;
    if(!channelId)return;
    const channel=i.guild.channels.cache.get(String(channelId))||await i.guild.channels.fetch(String(channelId)).catch(()=>null);
    if(!channel?.isTextBased())return;
    const color=action==='WARN'?0xffbd39:action==='KICK'?0xff6b6b:action==='BAN'?0xed4245:0x5865f2;
    const embed=new EmbedBuilder().setColor(color).setTitle('🛡️ '+action).addFields(
      {name:'Moderator',value:String(i.user.tag||i.user.username),inline:true},
      {name:'Target',value:String(target.tag||target.username||target.id),inline:true},
      {name:'Reason',value:String(reason||'No reason provided').slice(0,1024)}
    ).setTimestamp();
    await channel.send({embeds:[embed]});
  }catch(error){console.error('[MODERATION LOG]',error.message||error);}
}
function profile(i,u,c){const l=c.levels.users?.[u.id]||{level:0,xp:0},e=c.economy.users?.[u.id]||{cash:0,bank:0},p=c.profiles?.[u.id]||{};return new EmbedBuilder().setColor(0x6d3df5).setTitle(p.displayName||u.username).setThumbnail(u.displayAvatarURL({size:256})).addFields({name:'Level',value:String(l.level),inline:true},{name:'XP',value:String(l.xp),inline:true},{name:'Cash',value:fmt(e.cash),inline:true},{name:'Bank',value:fmt(e.bank),inline:true},{name:'Bio',value:p.bio||'No bio set.'});}

async function execute(i,ctx){
  if(!i.isChatInputCommand()||!i.guild)return false;
  // /ask belongs exclusively to the dedicated Gemini listener in index.cjs.
  // Never let the modular suite acknowledge the same interaction a second time.
  if(i.commandName==='ask')return false;
  const commandRoot=i.commandName, commandSub=i.options.getSubcommand(false);
  const plan=subscriptionManager.getGuildPlanPolicy(i.guild.id);
  const premiumOnlyRoots=new Set(['poll','deletepoll','emoji']);
  const musicCommands=new Set(['play','pause','resume','skip','queue','shuffle','loop','volume','stop']);
  if((premiumOnlyRoots.has(commandRoot) && !subscriptionManager.isPlanFeatureAllowed(i.guild.id,commandRoot==='emoji'?'emojis':commandRoot)) || (musicCommands.has(commandRoot) && !plan.music)){
    const featureLabel=musicCommands.has(commandRoot)?'Music':(commandRoot==='poll'||commandRoot==='deletepoll')?'Polls':'Emojis';
    await i.reply({content:'🔒 '+featureLabel+' requires **Premium or Pro** for this server. Upgrade this server in the SPIDEY BOT dashboard to unlock it.',ephemeral:true});return true;
  }
  if(commandRoot==='embed' && commandSub==='builder' && !plan.embedStyling){
    await i.reply({content:'🔒 Custom embed styling (colour, image URL and footer) requires **Premium or Pro** for this server.',ephemeral:true});return true;
  }
  if(commandRoot==='music' && !plan.music){
    await i.reply({content:'🔒 Music is a Premium feature. Upgrade this server to Premium or Pro to use music commands.',ephemeral:true});return true;
  }
  // New mapping commands that have dedicated behavior not covered by the legacy aliases.
  if(commandRoot==='welcome' && commandSub==='test' || commandRoot==='goodbye' && commandSub==='test'){
    const config=await serverMessages.getConfig(i.guild.id);
    const isWelcome=commandRoot==='welcome';
    const enabled=isWelcome?config.enableWelcome:config.enableGoodbye;
    const channelId=isWelcome?config.welcomeChannel:config.goodbyeChannel;
    const template=isWelcome?config.welcomeMessage:config.goodbyeMessage;
    const embedConfig=isWelcome?config.welcomeEmbed:config.goodbyeEmbed;
    if(!enabled || !channelId){
      await i.reply({content:'This message is not fully configured yet. Enable it and choose its channel in the dashboard first.',ephemeral:true});
      return true;
    }
    const target=i.guild.channels.cache.get(channelId)||await i.guild.channels.fetch(channelId).catch(()=>null);
    if(!target?.isTextBased()){
      await i.reply({content:'The configured message channel is missing or is not a text channel.',ephemeral:true});
      return true;
    }
    const mockMember=await i.guild.members.fetch(i.user.id).catch(()=>null);
    const payload={};
    const message=serverMessages.replaceVariables(template,mockMember||i.user,i.guild);
    const embed=serverMessages.buildEmbed(embedConfig,mockMember||i.user,i.guild);
    if(message)payload.content=message;
    if(embed)payload.embeds=[embed];
    if(subscriptionManager.getGuildTier(i.guild.id)==='pro'){
      const imageTemplate=config[commandRoot==='welcome'?'welcomeImageTemplate':'goodbyeImageTemplate'];
      if(imageTemplate&&imageTemplate.enabled!==false){
        try{
          const png=await renderWelcomeImage(normalizeTemplate(imageTemplate),mockMember||i.member,i.guild,isWelcome?'welcome':'goodbye');
          payload.files=[{attachment:png,name:'spidey-'+(isWelcome?'welcome':'goodbye')+'.png'}];
          payload.embeds=[...(payload.embeds||[]),{color:0x1596a6,image:{url:'attachment://spidey-'+(isWelcome?'welcome':'goodbye')+'.png'}}];
        }catch(renderError){console.error('[WELCOME IMAGE PREVIEW]',renderError.message);}
      }
    }
    if(!Object.keys(payload).length)payload.content=isWelcome?'Welcome message preview':'Goodbye message preview';
    const preview=await target.send({...payload,allowedMentions:{parse:[]}});
    await i.reply({content:'Preview sent to '+target.toString()+': '+preview.url,ephemeral:true});
    return true;
  }
  if(commandRoot==='levels' && commandSub==='leaderboard'){
    const rows=svc.topXp(i.guild.id);
    await i.reply({embeds:[new EmbedBuilder().setColor(0x6d3df5).setTitle('🏆 XP Leaderboard').setDescription(rows.length?rows.slice(0,10).map((x,index)=>'**'+(index+1)+'.** <@'+x.id+'> — Level '+(x.level||0)+' · '+fmt(x.xp||0)+' XP').join('\\n'):'No XP has been earned yet.') ]});
    return true;
  }
  if(commandRoot==='levels' && commandSub==='xp'){
    if(!isAdmin(i)){await i.reply({content:'Only administrators can adjust XP.',ephemeral:true});return true;}
    const action=i.options.getString('action',true),target=i.options.getUser('user',true),amount=i.options.getInteger('amount',true);
    const cfg=svc.get(i.guild.id),levels=cfg.levels;levels.users=levels.users||{};
    const current=levels.users[target.id]||{xp:0,level:0};
    const next=action==='give'?(Number(current.xp)||0)+amount:action==='take'?Math.max(0,(Number(current.xp)||0)-amount):amount;
    levels.users[target.id]={xp:next,level:Math.floor(next/Math.max(1,Number(levels.xpPerLevel)||500))};
    svc.save(i.guild.id,{levels});
    await i.reply({content:'Updated XP for '+target.toString()+': '+fmt(next)+' XP (Level '+levels.users[target.id].level+').',ephemeral:true});
    return true;
  }
  if(commandRoot==='invite' && commandSub==='leaderboard'){
    const rows=inviteTracker.leaderboard(i.guild.id,10);
    await i.reply({embeds:[new EmbedBuilder().setColor(0x1595a3).setTitle('🏆 Invite leaderboard').setDescription(rows.length?rows.map((x,index)=>'**'+(index+1)+'.** <@'+x.userId+'> — **'+fmt(x.active)+'** active invites').join('\\n'):'No invite data has been recorded yet.')]});
    return true;
  }
  if(commandRoot==='cc'){
    if(!isAdmin(i)){await i.reply({content:'Only server administrators can manage custom commands.',ephemeral:true});return true;}
    const cfg=svc.get(i.guild.id),custom=cfg.customCommands||{},items=Array.isArray(custom.items)?custom.items.slice():[];
    const maxCustomCommands=subscriptionManager.getPlanLimit(i.guild.id,'customCommands');
    if(commandSub!=='list' && commandSub!=='delete' && items.length>=maxCustomCommands && !items.some(x=>String(x.name).toLowerCase()===String(i.options.getString('name')||'').toLowerCase())){
      await i.reply({content:'🔒 This server has reached its '+maxCustomCommands+' custom-command limit for the '+plan.tier.toUpperCase()+' plan. Upgrade for a higher limit.',ephemeral:true});return true;
    }
    if(commandSub==='list'){
      await i.reply({content:items.length?items.map(x=>'• /'+x.name+(x.enabled===false?' (disabled)':'')).join('\\n'):'No custom commands configured.',ephemeral:true});
      return true;
    }
    const name=String(i.options.getString('name',true)).trim().toLowerCase();
    if(!/^[a-z0-9-]{1,32}$/.test(name)){await i.reply({content:'Use 1–32 lowercase letters, numbers, or hyphens for the command name.',ephemeral:true});return true;}
    if(commandSub==='delete'){
      const next=items.filter(x=>String(x.name).toLowerCase()!==name);
      if(next.length===items.length){await i.reply({content:'No custom command named /'+name+' was found.',ephemeral:true});return true;}
      svc.save(i.guild.id,{customCommands:{...custom,items:next}});
      try{await customSlashRuntime.syncGuildCustomSlashCommands(ctx.client,i.guild.id,items,next);}
      catch(error){svc.save(i.guild.id,{customCommands:custom});await i.reply({content:'Could not unregister that command: '+String(error.message||error).slice(0,800),ephemeral:true});return true;}
      await i.reply({content:'Deleted /'+name+'.',ephemeral:true});return true;
    }
    const response=i.options.getString('response',true);
    if(items.some(x=>String(x.name).toLowerCase()===name)){await i.reply({content:'/'+name+' already exists. Delete it first if you want to replace it.',ephemeral:true});return true;}
    const next=[...items,{name,messageTemplate:response,enabled:true,counterEnabled:false,count:0}];
    if(next.length>25){await i.reply({content:'This server already has the maximum of 25 custom commands.',ephemeral:true});return true;}
    try{
      await customSlashRuntime.syncGuildCustomSlashCommands(ctx.client,i.guild.id,items,next);
      svc.save(i.guild.id,{customCommands:{...custom,items:next}});
      await i.reply({content:'Created /'+name+'. It is now registered for this server.',ephemeral:true});
    }catch(error){await i.reply({content:'Could not create /'+name+': '+String(error.message||error).slice(0,800),ephemeral:true});}
    return true;
  }
  if(commandRoot==='premium'){
    if(commandSub==='status'){
      const info=subscriptionManager.getTierInfo(i.guild.id),entitlements=subscriptionManager.getGuildEntitlements(i.guild.id);
      const active=info.tier!=='free'&&(!info.tierEndDate||info.tierEndDate>Date.now());
      const expiry=info.tierEndDate?'<t:'+Math.floor(info.tierEndDate/1000)+':F>':'No expiry recorded';
      await i.reply({embeds:[new EmbedBuilder().setColor(active?0x6d3df5:0x747f8d).setTitle('SPIDEY BOT Premium').setDescription(active?'Premium is active for this server.':'This server is currently on the Free tier.').addFields({name:'Tier',value:String(info.tier||'free').toUpperCase(),inline:true},{name:'Expires',value:expiry,inline:true},{name:'Active giveaways',value:String(entitlements.entitlements.currentGiveaways),inline:true},{name:'Max active giveaways',value:String(entitlements.entitlements.maxGiveaways),inline:true},{name:'Custom commands',value:String(entitlements.entitlements.hasCustomCommands),inline:true},{name:'XP leaderboard',value:String(entitlements.entitlements.hasXP),inline:true})],ephemeral:true});
      return true;
    }
    if(!isAdmin(i)){await i.reply({content:'Only server administrators can activate Premium for this server.',ephemeral:true});return true;}
    const result=subscriptionManager.redeemActivationKey(i.guild.id,i.options.getString('key',true));
    if(!result.success){await i.reply({content:result.error,ephemeral:true});return true;}
    await i.reply({content:'Premium activated for this server: **'+result.tier.toUpperCase()+'** for '+result.months+' month(s).',ephemeral:true});
    return true;
  }
  if(commandRoot==='reactionrole'){
    if(!isAdmin(i)){await i.reply({content:'Only server administrators can manage reaction roles.',ephemeral:true});return true;}
    const rrLimit=subscriptionManager.getPlanLimit(i.guild.id,'reactionRoles');
    const messageId=i.options.getString('message_id',true),emoji=i.options.getString('emoji',true);
    if(commandSub==='delete'){
      const removed=reactionRolesService.removeEntry(i.guild.id,messageId,emoji);
      await i.reply({content:removed?'Removed the reaction-role mapping.':'No matching reaction-role mapping was found.',ephemeral:true});
      return true;
    }
    const currentEntries=reactionRolesService.getEntries(i.guild.id);
    const alreadyMapped=currentEntries.some(entry=>String(entry.messageId)===String(messageId)&&String(entry.emoji)===String(emoji));
    if(!alreadyMapped && currentEntries.length>=rrLimit){await i.reply({content:'This server has reached its '+(Number.isFinite(rrLimit)?rrLimit:'unlimited')+' reaction-role mapping limit for the '+plan.tier.toUpperCase()+' plan.',ephemeral:true});return true;}
    const perMessageLimit=subscriptionManager.getPlanLimit(i.guild.id,'reactionsPerMessage');
    if(!alreadyMapped && reactionRolesService.getEntriesForMessage(i.guild.id,messageId).length>=perMessageLimit){await i.reply({content:'This message has reached its '+perMessageLimit+' reaction limit for the '+plan.tier.toUpperCase()+' plan.',ephemeral:true});return true;}
    const role=i.options.getRole('role',true),botMember=i.guild.members.me||await i.guild.members.fetchMe().catch(()=>null);
    if(!botMember?.permissions.has(PermissionFlagsBits.ManageRoles)){await i.reply({content:'SPIDEY BOT needs Manage Roles to create reaction roles.',ephemeral:true});return true;}
    if(role.managed||role.position>=botMember.roles.highest.position){await i.reply({content:'Move the SPIDEY BOT role above '+role.toString()+' before assigning it.',ephemeral:true});return true;}
    let foundChannel=null,foundMessage=null;
    for(const candidate of i.guild.channels.cache.values()){
      if(!candidate.isTextBased?.()||!candidate.messages?.fetch)continue;
      const message=await candidate.messages.fetch(messageId).catch(()=>null);
      if(message){foundChannel=candidate;foundMessage=message;break;}
    }
    if(!foundMessage){await i.reply({content:'Could not find that message in a channel the bot can access.',ephemeral:true});return true;}
    let saved=false;
    try{
      await reactionRolesService.addEntry(i.guild.id,{channelId:foundChannel.id,messageId,emoji,roleId:role.id});
      saved=true;
      await foundMessage.react(emoji);
      await i.reply({content:'Reaction role created on '+foundMessage.url+' for '+role.toString()+'.',ephemeral:true});
    }catch(error){
      if(saved)reactionRolesService.removeEntry(i.guild.id,messageId,emoji);
      await i.reply({content:'Could not create the reaction role: '+String(error.message||error).slice(0,800),ephemeral:true});
    }
    return true;
  }
  if(commandRoot==='automod'){
    if(!isAdmin(i)){await i.reply({content:'Only administrators can configure AutoMod.',ephemeral:true});return true;}
    const cfg=svc.get(i.guild.id),a={...(cfg.automod||{})};
    if(commandSub==='status'){
      await i.reply({embeds:[new EmbedBuilder().setColor(a.enabled?0x2ecc71:0x747f8d).setTitle('AutoMod status').addFields({name:'Enabled',value:String(Boolean(a.enabled)),inline:true},{name:'Links',value:String(Boolean(a.antiLink)),inline:true},{name:'Invites',value:String(a.antiInvite!==false),inline:true},{name:'Spam',value:String(a.antiSpam!==false),inline:true},{name:'Blocked words',value:String((a.words||[]).length),inline:true})],ephemeral:true});
      return true;
    }
    if(commandSub==='whitelist'){
      const kind=i.options.getString('target_type',true),id=i.options.getString('target_id',true);
      const entries=Array.isArray(a.whitelist)?a.whitelist.slice():[];
      const key=kind+':'+id;
      if(!entries.includes(key))entries.push(key);
      a.whitelist=entries;svc.save(i.guild.id,{automod:a});
      await i.reply({content:'Saved AutoMod whitelist entry '+key+'. Note: enforcement bypass requires the whitelist-aware filter to be enabled.',ephemeral:true});
      return true;
    }
    const group=i.options.getSubcommandGroup(false);
    if(group==='rule'&&commandSub==='add'){
      const type=i.options.getString('type',true);
      a.enabled=true;
      if(type==='links')a.antiLink=true;
      if(type==='invites')a.antiInvite=true;
      if(type==='spam')a.antiSpam=true;
      if(type==='swears')a.presetProfanity=true;
      const rules=Array.isArray(a.rules)?a.rules.slice():[];
      if(!rules.includes(type))rules.push(type);
      a.rules=rules;svc.save(i.guild.id,{automod:a});
      await i.reply({content:'Enabled the '+type+' AutoMod rule and saved the server settings.',ephemeral:true});
      return true;
    }
  }
  if(commandRoot==='auditlog'){
    if(!isAdmin(i)){await i.reply({content:'Only administrators can configure or view audit logs.',ephemeral:true});return true;}
    const cfg=svc.get(i.guild.id),audit={...(cfg.audit||{})};
    if(commandSub==='channel'){
      const target=i.options.getChannel('channel',true);
      audit.enabled=true;audit.channelId=target.id;svc.save(i.guild.id,{audit});
      await i.reply({content:'Audit log channel saved as '+target.toString()+'.',ephemeral:true});return true;
    }
    const filter=String(i.options.getString('user_action')||'').toLowerCase();
    const limit=i.options.getInteger('limit')||10;
    const entries=(Array.isArray(audit.entries)?audit.entries:[]).filter(entry=>!filter||JSON.stringify(entry).toLowerCase().includes(filter)).slice(-limit).reverse();
    await i.reply({content:entries.length?entries.map(e=>'• '+String(e.time||e.timestamp||'Unknown time')+' — '+String(e.title||e.type||'Event')+' — '+String(e.description||'').slice(0,180)).join('\\n'):'No matching audit events are stored.',ephemeral:true});
    return true;
  }
  if(commandRoot==='invites'){
    const target=i.options.getUser('user')||i.user,stats=inviteTracker.getStats(i.guild.id,target.id);
    await i.reply({embeds:[new EmbedBuilder().setColor(0x1595a3).setTitle('📨 Invite statistics — '+target.username).addFields({name:'Successful joins',value:fmt(stats.joins),inline:true},{name:'Members left',value:fmt(stats.leaves),inline:true},{name:'Active invites',value:fmt(stats.active),inline:true})]});
    return true;
  }
  if(commandRoot==='timeout'){
    const target=i.options.getUser('user',true),member=await i.guild.members.fetch(target.id).catch(()=>null),minutes=i.options.getInteger('duration',true),reasonText=i.options.getString('reason')||'No reason provided';
    if(!i.memberPermissions?.has(PermissionFlagsBits.ModerateMembers)){await i.reply({content:'You need Moderate Members permission to timeout users.',ephemeral:true});return true;}
    if(!member){await i.reply({content:'That user is not a member of this server.',ephemeral:true});return true;}
    const bot=i.guild.members.me||await i.guild.members.fetchMe().catch(()=>null);
    if(!bot?.permissions.has(PermissionFlagsBits.ModerateMembers)||!member.moderatable){await i.reply({content:'SPIDEY BOT cannot timeout this member. Check permissions and role hierarchy.',ephemeral:true});return true;}
    if(member.id===i.guild.ownerId||member.roles.highest.position>=i.member.roles.highest.position&&!isAdmin(i)){await i.reply({content:'You cannot timeout a member with an equal or higher role.',ephemeral:true});return true;}
    await member.timeout(minutes*60000,reasonText);
    await sendModerationLog(i,'MUTE',target,reasonText);
    await i.reply({content:'⏱️ Timed out '+target.toString()+' for '+minutes+' minute(s). Reason: '+reasonText,allowedMentions:{parse:[]}});
    return true;
  }
  if(commandRoot==='cases'){
    const target=i.options.getUser('user',true),warnings=svc.getWarnings(i.guild.id,target.id);
    const cfg=svc.get(i.guild.id),events=(cfg.audit?.entries||[]).filter(e=>String(e.targetId||e.userId||'')===target.id||String(e.target||'').includes(target.id)).slice(-15).reverse();
    const rows=warnings.slice(-15).reverse().map((w,index)=>'**Warn '+(warnings.length-index)+'** — '+String(w.reason||'No reason').slice(0,250)+' · <@'+String(w.by||'0')+'>').concat(events.map(e=>'**'+String(e.type||e.title||'Case')+'** — '+String(e.description||'').slice(0,200)));
    await i.reply({embeds:[new EmbedBuilder().setColor(0x6d3df5).setTitle('Moderation cases — '+target.username).setDescription(rows.length?rows.join('\\n'):'No stored warnings or matching audit cases were found.').setFooter({text:warnings.length+' warning(s) recorded'})],ephemeral:true});
    return true;
  }
  if(commandRoot==='command'){
    if(!isAdmin(i)){await i.reply({content:'Only administrators can change command policies.',ephemeral:true});return true;}
    const cfg=svc.get(i.guild.id);
    if(commandSub==='logging'){
      svc.save(i.guild.id,{commandLogging:i.options.getBoolean('enabled',true)});
      await i.reply({content:'Command logging '+(i.options.getBoolean('enabled',true)?'enabled':'disabled')+'.',ephemeral:true});return true;
    }
    const name=i.options.getString('command_name',true).toLowerCase(),decision=i.options.getString('decision',true),type=i.options.getString('target_type',true),id=i.options.getString('target_id',true);
    const overrides={...(cfg.commandOverrides||{}),[name]:{...(cfg.commandOverrides?.[name]||{}),[type+':'+id]:decision}};
    svc.save(i.guild.id,{commandOverrides:overrides});
    await i.reply({content:'Saved /'+name+' override: '+decision+' for '+type+' '+id+'.',ephemeral:true});return true;
  }
  if(commandRoot==='system'){
    if(!isAdmin(i)){await i.reply({content:'Only administrators can use system controls.',ephemeral:true});return true;}
    const cfg=svc.get(i.guild.id),sub=commandSub;
    if(sub==='diagnostic'){
      const me=i.guild.members.me,perms=me?.permissions?.toArray()||[];
      await i.reply({embeds:[new EmbedBuilder().setColor(0x6d3df5).setTitle('SPIDEY BOT diagnostics').addFields({name:'Bot user',value:ctx.client.user?.tag||'Not ready',inline:true},{name:'Guild',value:i.guild.name,inline:true},{name:'Gateway ping',value:String(ctx.client.ws.ping)+' ms',inline:true},{name:'Node.js',value:process.version,inline:true},{name:'Memory RSS',value:Math.round(process.memoryUsage().rss/1048576)+' MB',inline:true},{name:'Maintenance',value:String(Boolean(cfg.maintenanceMode)),inline:true},{name:'Bot permissions',value:perms.slice(0,20).join(', ')||'Unavailable'})],ephemeral:true});return true;
    }
    const mode=i.options.getString('mode',true),enabled=mode==='on';
    svc.save(i.guild.id,{maintenanceMode:enabled});
    await i.reply({content:'Maintenance mode '+(enabled?'enabled':'disabled')+' for this server.',ephemeral:true});return true;
  }
  if(commandRoot==='emoji'){
    if(!isAdmin(i)){await i.reply({content:'Only administrators can manage server emojis.',ephemeral:true});return true;}
    if(!i.guild.members.me?.permissions.has(PermissionFlagsBits.ManageGuildExpressions)){await i.reply({content:'SPIDEY BOT needs Manage Expressions permission.',ephemeral:true});return true;}
    if(commandSub==='delete'){
      const name=i.options.getString('name',true).toLowerCase(),target=i.guild.emojis.cache.find(e=>e.name?.toLowerCase()===name||e.id===name);
      if(!target){await i.reply({content:'No server emoji named '+name+' was found.',ephemeral:true});return true;}
      await target.delete('Deleted by '+i.user.tag);
      await i.reply({content:'Deleted emoji :'+target.name+':.',ephemeral:true});return true;
    }
    const raw=i.options.getString('url_emoji',true),name=i.options.getString('name',true).replace(/[^a-zA-Z0-9_]/g,'').slice(0,32);
    if(!/^[a-zA-Z0-9_]{2,32}$/.test(name)){await i.reply({content:'Emoji names must be 2–32 letters, numbers, or underscores.',ephemeral:true});return true;}
    let source=raw,match=raw.match(/^<a?:[A-Za-z0-9_]{2,32}:(\\d{17,20})>$/);
    if(match){const animated=raw.startsWith('<a:');source='https://cdn.discordapp.com/emojis/'+match[1]+'.'+(animated?'gif':'png')+'?size=128&quality=lossless';}
    if(!/^https:\/\//i.test(source)){await i.reply({content:'Provide a valid HTTPS image URL or a Discord custom emoji.',ephemeral:true});return true;}
    await i.deferReply({ephemeral:true});
    try{const response=await fetch(source);if(!response.ok)throw new Error('Image download returned HTTP '+response.status);const type=response.headers.get('content-type')||'';if(!type.startsWith('image/'))throw new Error('The URL did not return an image.');const bytes=Buffer.from(await response.arrayBuffer());if(bytes.length>256*1024)throw new Error('Emoji image must be 256 KB or smaller.');const created=await i.guild.emojis.create({attachment:bytes,name,reason:'Added by '+i.user.tag});await i.editReply('Added '+created.toString()+'.');}
    catch(error){await i.editReply('Could not add emoji: '+String(error.message||error).slice(0,600));}
    return true;
  }
  if(commandRoot==='embed'){
    if(!isAdmin(i)){await i.reply({content:'Only administrators can create or edit embeds.',ephemeral:true});return true;}
    if(commandSub==='builder'){
      const title=i.options.getString('title',true),description=i.options.getString('description',true),target=i.options.getChannel('channel')||i.channel;
      if(!target?.isTextBased()){await i.reply({content:'Choose a text channel.',ephemeral:true});return true;}
      const message=await target.send({embeds:[new EmbedBuilder().setColor(0x6d3df5).setTitle(title).setDescription(description).setFooter({text:'SPIDEY BOT'}).setTimestamp()]});
      await i.reply({content:'Embed sent: '+message.url,ephemeral:true});return true;
    }
    const messageId=i.options.getString('message_id',true),target=i.channel;
    const message=await target.messages.fetch(messageId).catch(()=>null);
    if(!message||message.author.id!==ctx.client.user.id||!message.embeds.length){await i.reply({content:'I could not find a SPIDEY BOT embed with that message ID in this channel.',ephemeral:true});return true;}
    const title=i.options.getString('title'),description=i.options.getString('description');
    if(!title&&!description){await i.reply({content:'Provide a new title, description, or both.',ephemeral:true});return true;}
    const embed=EmbedBuilder.from(message.embeds[0]);
    if(title!==null)embed.setTitle(title);
    if(description!==null)embed.setDescription(description);
    await message.edit({embeds:[embed]});await i.reply({content:'Embed updated.',ephemeral:true});return true;
  }
  if(commandRoot==='poll'&&commandSub==='results'){
    const messageId=i.options.getString('message_id',true),cfg=svc.get(i.guild.id),active=cfg.polls?.active||{};
    const poll=Object.values(active).find(x=>String(x.messageId)===messageId||String(x.id)===messageId);
    if(!poll){await i.reply({content:'No saved poll matches that message ID.',ephemeral:true});return true;}
    const counts=poll.options.map((_,index)=>Object.values(poll.votes||{}).reduce((sum,v)=>sum+(Array.isArray(v)?v.includes(index):v===index?1:0),0));
    await i.reply({embeds:[new EmbedBuilder().setColor(0x5865f2).setTitle('Poll results: '+poll.question).setDescription(poll.options.map((option,index)=>'**'+option+'** — '+counts[index]+' vote(s)').join('\\n'))],ephemeral:true});
    return true;
  }
  if(['play','pause','resume','skip','queue','shuffle','loop','volume','stop'].includes(commandRoot)){
    const player=ctx.player;
    if(!player){await i.reply({content:'The music player is not available in this runtime.',ephemeral:true});return true;}
    const settings=svc.get(i.guild.id).musicSettings||{};
    if(settings.enabled===false){await i.reply({content:'Music controls are disabled for this server. Ask a server administrator to enable them in the dashboard.',ephemeral:true});return true;}
    if(settings.musicChannelId && settings.musicChannelId!==i.channelId){await i.reply({content:'Use the configured music channel for music commands.',ephemeral:true});return true;}
    const queue=player.nodes.get(i.guild.id);
    if(commandRoot==='play'){
      const member=await i.guild.members.fetch(i.user.id).catch(()=>null),voice=member?.voice?.channel;
      if(!voice){await i.reply({content:'Join a voice channel before using /play.',ephemeral:true});return true;}
      if(settings.djRoleId && !isAdmin(i) && !i.member?.roles?.cache?.has(settings.djRoleId)){await i.reply({content:'You need the configured DJ role to control music.',ephemeral:true});return true;}
      const botMember=i.guild.members.me;
      if(botMember&&!voice.permissionsFor(botMember)?.has(PermissionFlagsBits.Connect)){await i.reply({content:'SPIDEY BOT needs Connect permission in your voice channel.',ephemeral:true});return true;}
      if(queue && Number.isFinite(Number(settings.maxQueueSize)) && queue.tracks.size>=Math.max(1,Number(settings.maxQueueSize))){await i.reply({content:'The music queue is full. Wait for a song to finish or ask an administrator to increase the queue limit.',ephemeral:true});return true;}
      const query=i.options.getString('query',true);
      const queryLower=query.toLowerCase();
      if(settings.allowSoundCloud===false && /soundcloud\.com/.test(queryLower)){await i.reply({content:'SoundCloud links are disabled in this server’s Music settings.',ephemeral:true});return true;}
      if(settings.allowSpotify===false && /spotify\.com/.test(queryLower)){await i.reply({content:'Spotify links are disabled in this server’s Music settings.',ephemeral:true});return true;}
      if(settings.allowPlaylists===false && (/youtube\.com\/(playlist|.*[?&]list=)|youtu\.be\/.*[?&]list=|open\.spotify\.com\/(playlist|album)|soundcloud\.com\/[^/]+\/sets\//.test(queryLower))){await i.reply({content:'Playlist links are disabled in this server’s Music settings. Try a single track instead.',ephemeral:true});return true;}
      await i.deferReply();
      try{
        const result=await player.play(voice,query,{nodeOptions:{metadata:i.channel,volume:Math.max(0,Math.min(200,Number(settings.defaultVolume??100)))}});
        await i.editReply('🎵 Added **'+String(result.track?.title||query).slice(0,180)+'** to the queue.');
      }catch(error){await i.editReply('Could not play that query: '+String(error.message||error).slice(0,700));}
      return true;
    }
    if(!queue){await i.reply({content:'There is no active music queue for this server.',ephemeral:true});return true;}
    if(settings.djRoleId && !isAdmin(i) && !i.member?.roles?.cache?.has(settings.djRoleId)){await i.reply({content:'You need the configured DJ role to control music.',ephemeral:true});return true;}
    if(commandRoot!=='queue' && settings.allowSkip===false && ['pause','resume','skip','shuffle','loop','volume','stop'].includes(commandRoot)){await i.reply({content:'Music controls are restricted by this server’s dashboard settings.',ephemeral:true});return true;}
    if(commandRoot==='skip'){
      const skipped=await queue.node.skip().catch(()=>false);
      await i.reply(skipped?'⏭️ Skipped the current track.':'Could not skip the current track.');
      return true;
    }
    if(commandRoot==='pause'){
      const paused=await queue.node.pause().catch(()=>false);
      await i.reply(paused?'⏸️ Playback paused.':'Playback could not be paused.');
      return true;
    }
    if(commandRoot==='resume'){
      const resumed=await queue.node.resume().catch(()=>false);
      await i.reply(resumed?'▶️ Playback resumed.':'Playback could not be resumed.');
      return true;
    }
    if(commandRoot==='shuffle'){
      if(queue.tracks.size<2){await i.reply({content:'Add at least two upcoming tracks before shuffling.',ephemeral:true});return true;}
      queue.tracks.shuffle();
      await i.reply('🔀 Shuffled the upcoming queue.');
      return true;
    }
    if(commandRoot==='loop'){
      const mode=i.options.getString('mode',true);
      const repeatMode=mode==='track'?1:mode==='queue'?2:0;
      queue.setRepeatMode(repeatMode);
      await i.reply('🔁 Repeat mode set to **'+mode+'**.');
      return true;
    }
    if(commandRoot==='volume'){
      const level=i.options.getInteger('level',true);
      await queue.node.setVolume(level);
      await i.reply('🔊 Playback volume set to **'+level+'%**.');
      return true;
    }
    if(commandRoot==='stop'){
      await queue.delete();
      await i.reply('⏹️ Music stopped and the queue was cleared.');
      return true;
    }
    const tracks=queue.tracks.toArray().slice(0,10);
    const current=queue.currentTrack;
    const description=(current?'**Now playing:** '+String(current.title||'Unknown track').slice(0,180)+' · '+String(current.duration||'Unknown')+'\\n\\n':'')+(tracks.length?tracks.map((track,index)=>'**'+(index+1)+'.** '+String(track.title||'Unknown track').slice(0,180)+' · '+String(track.duration||'Unknown')).join('\\n'):'No upcoming tracks.');
    await i.reply({embeds:[new EmbedBuilder().setColor(0x6d3df5).setTitle('🎶 Music queue').setDescription(description)]});
    return true;
  }
  if(commandRoot==='tictactoe'){
    const target=i.options.getUser('user',true);
    if(target.bot||target.id===i.user.id){await i.reply({content:'Choose another human member to challenge.',ephemeral:true});return true;}
    const gameId=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,6);
    const game={id:gameId,guildId:i.guild.id,channelId:i.channelId,challengerId:i.user.id,opponentId:target.id,board:Array(9).fill(null),turn:i.user.id,ended:false};
    ticTacToeGames.set(gameId,game);
    const rows=[];
    for(let r=0;r<3;r++){const row=new ActionRowBuilder();for(let col=0;col<3;col++){const index=r*3+col;row.addComponents(new ButtonBuilder().setCustomId('spidey_ttt:'+gameId+':'+index).setLabel('·').setStyle(ButtonStyle.Secondary));}rows.push(row);}
    const message=await i.channel.send({content:'🎮 Tic-tac-toe challenge: '+i.user+' (❌) vs '+target+' (⭕). '+i.user+' goes first.',components:rows,allowedMentions:{users:[i.user.id,target.id]}});
    game.messageId=message.id;
    await i.reply({content:'Challenge posted for '+target.toString()+'.',ephemeral:true});return true;
  }
  if(commandRoot==='blackjack'||commandRoot==='slots'){
    const bet=i.options.getInteger('bet',true),cfg=svc.get(i.guild.id),economy=cfg.economy;economy.users=economy.users||{};const account=economy.users[i.user.id]||(economy.users[i.user.id]={cash:0,bank:0,daily:0,work:0,inventory:[],pet:null});
    if(account.cash<bet){await i.reply({content:'You do not have enough cash for that bet.',ephemeral:true});return true;}
    account.cash-=bet;
    if(commandRoot==='slots'){
      const symbols=['🍒','🍋','🍇','🔔','⭐','💎'],spin=[0,1,2].map(()=>symbols[Math.floor(Math.random()*symbols.length)]);
      const counts=spin.reduce((m,s)=>(m[s]=(m[s]||0)+1,m),{}),max=Math.max(...Object.values(counts));
      const payout=max===3?bet*5:max===2?bet*2:0;account.cash+=payout;svc.save(i.guild.id,{economy});
      await i.reply({embeds:[new EmbedBuilder().setColor(payout>bet?0x2ecc71:0x6d3df5).setTitle('🎰 Slots').setDescription(spin.join('  ')).addFields({name:'Bet',value:fmt(bet),inline:true},{name:'Payout',value:fmt(payout),inline:true},{name:'Net',value:(payout-bet>=0?'+':'')+fmt(payout-bet),inline:true},{name:'Cash balance',value:fmt(account.cash),inline:true})]});return true;
    }
    const card=()=>{const n=1+Math.floor(Math.random()*13);return {value:n===1?11:Math.min(n,10),label:n===1?'A':n===11?'J':n===12?'Q':n===13?'K':String(n)};};
    const hand=()=>[card(),card()];
    const score=cards=>{let total=cards.reduce((n,x)=>n+x.value,0),aces=cards.filter(x=>x.label==='A').length;while(total>21&&aces-->0)total-=10;return total;};
    const player=hand(),dealer=hand();let dealerScore=score(dealer);while(dealerScore<17){dealer.push(card());dealerScore=score(dealer);}
    const playerScore=score(player),won=playerScore<=21&&(dealerScore>21||playerScore>dealerScore),push=playerScore===dealerScore&&playerScore<=21,payout=won?bet*2:push?bet:0;
    account.cash+=payout;svc.save(i.guild.id,{economy});
    const label=won?'You win!':push?'Push — bet returned.':'Dealer wins.';
    await i.reply({embeds:[new EmbedBuilder().setColor(won?0x2ecc71:push?0x747f8d:0xed4245).setTitle('🃏 Blackjack').setDescription('**Your hand:** '+player.map(x=>x.label).join(', ')+' (**'+playerScore+'**)\\n**Dealer:** '+dealer.map(x=>x.label).join(', ')+' (**'+dealerScore+'**)\\n\\n'+label).addFields({name:'Bet',value:fmt(bet),inline:true},{name:'Payout',value:fmt(payout),inline:true},{name:'Cash balance',value:fmt(account.cash),inline:true})]});return true;
  }
  if(commandRoot==='lottery'){
    const cfg=svc.get(i.guild.id),economy=cfg.economy,lottery={...(cfg.lottery||{}),tickets:{...((cfg.lottery||{}).tickets||{})}};
    if(commandSub==='info'){
      const count=Object.values(lottery.tickets).reduce((sum,n)=>sum+Number(n||0),0);
      await i.reply({embeds:[new EmbedBuilder().setColor(0x6d3df5).setTitle('🎟️ Server lottery').setDescription('Tickets cost **100 coins** each.').addFields({name:'Tickets sold',value:fmt(count),inline:true},{name:'Ticket holders',value:String(Object.keys(lottery.tickets).length),inline:true},{name:'Prize pool',value:fmt(count*100)+' coins',inline:true},{name:'Next draw',value:lottery.drawAt?'<t:'+Math.floor(lottery.drawAt/1000)+':R>':'Draw starts with the first ticket purchase',inline:false})]});return true;
    }
    const amount=i.options.getInteger('tickets_amount',true),cost=amount*100;economy.users=economy.users||{};const account=economy.users[i.user.id]||(economy.users[i.user.id]={cash:0,bank:0,daily:0,work:0,inventory:[],pet:null});
    if(account.cash<cost){await i.reply({content:'You need '+fmt(cost)+' coins to buy '+amount+' ticket(s).',ephemeral:true});return true;}
    account.cash-=cost;lottery.tickets[i.user.id]=(Number(lottery.tickets[i.user.id])||0)+amount;lottery.channelId=i.channelId;lottery.updatedAt=Date.now();if(!Number(lottery.drawAt)||lottery.drawAt<=Date.now())lottery.drawAt=Date.now()+86400000;svc.save(i.guild.id,{economy,lottery});
    await i.reply({content:'🎟️ Bought '+amount+' lottery ticket(s) for '+fmt(cost)+' coins. Your total: '+lottery.tickets[i.user.id]+'.',ephemeral:true});return true;
  }
  if(commandRoot==='alerts'){
    if(!isAdmin(i)){await i.reply({content:'Only administrators can manage social alerts.',ephemeral:true});return true;}
    const platform=i.options.getString('platform',commandSub!=='list'),handle=i.options.getString('handle');
    if(commandSub==='add'){
      const target=i.options.getChannel('channel',true),pingRole=i.options.getRole('ping_role');
      const alertPolicy=subscriptionManager.getGuildPlanPolicy(i.guild.id);
      const existingAlerts=socialNotifications.getNotifications(i.guild.id).filter(x=>String(x.platform||'').toLowerCase()===String(platform||'').toLowerCase());
      if(!existingAlerts.some(x=>String(x.username||'').toLowerCase()===String(handle||'').toLowerCase())&&existingAlerts.length>=alertPolicy.socialAccountsPerSection){await i.reply({content:'This server has reached its '+alertPolicy.socialAccountsPerSection+' account limit for '+String(platform).toUpperCase()+' on the '+alertPolicy.tier.toUpperCase()+' plan.',ephemeral:true});return true;}
      const result=socialNotifications.addNotification(i.guild.id,{platform,username:handle,channelId:target.id,pingRoleId:pingRole?.id||null,enabled:true});
      if(!result.success){await i.reply({content:result.error,ephemeral:true});return true;}
      socialNotifications.setConfig(i.guild.id,{enabled:true});
      await i.reply({content:'Saved the '+platform.toUpperCase()+' alert for **'+handle+'** in '+target.toString()+'. Alert configuration is stored; live delivery still depends on a configured monitor for that provider.',ephemeral:true});
      return true;
    }
    if(commandSub==='remove'){
      const result=socialNotifications.removeNotification(i.guild.id,platform,handle);
      await i.reply({content:result.success?'Removed the '+platform.toUpperCase()+' alert for '+handle+'.':result.error,ephemeral:true});return true;
    }
    const entries=socialNotifications.getNotifications(i.guild.id).filter(x=>!platform||x.platform===platform);
    await i.reply({content:entries.length?entries.slice(0,25).map(x=>'• **'+String(x.platform).toUpperCase()+'** '+x.username+' → <#'+x.channelId+'>'+(x.enabled?'':' (disabled)')).join('\\n'):'No social alerts are configured.',ephemeral:true});
    return true;
  }
  if(commandRoot==='giveaway'){
    if(!isAdmin(i)){await i.reply({content:'Only administrators can manage giveaways.',ephemeral:true});return true;}
    if(commandSub==='start'){
      const giveawayLimit=subscriptionManager.getPlanLimit(i.guild.id,'giveawayInviteMessages');
      const activeGiveaways=giveaways.getActive(i.guild.id);
      if(activeGiveaways.length>=giveawayLimit){await i.reply({content:'This server has reached its '+giveawayLimit+' active giveaway limit for the '+plan.tier.toUpperCase()+' plan.',ephemeral:true});return true;}
      const raw=String(i.options.getString('duration',true)).trim().toLowerCase(),match=raw.match(/^(\\d{1,5})(m|h|d)$/);
      if(!match){await i.reply({content:'Use a duration like 10m, 2h, or 1d.',ephemeral:true});return true;}
      const minutes=Number(match[1])*({m:1,h:60,d:1440}[match[2]]);
      if(!Number.isFinite(minutes)||minutes<1||minutes>10080){await i.reply({content:'Giveaway duration must be from 1 minute to 7 days.',ephemeral:true});return true;}
      const prize=i.options.getString('prize',true),winners=i.options.getInteger('winners',true);
      const giveaway=giveaways.create(i.guild.id,{prize,duration:minutes,winners,channelId:i.channelId});
      const embed=new EmbedBuilder().setColor(0x6d3df5).setTitle('🎉 Giveaway: '+prize).setDescription('Click **Enter giveaway** to join.\nWinners: **'+winners+'**\nEnds: <t:'+Math.floor((Date.now()+minutes*60000)/1000)+':R>').setFooter({text:'Giveaway ID: '+giveaway.id}).setTimestamp();
      const row=new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('spidey_giveaway_enter:'+giveaway.id).setLabel('Enter giveaway').setEmoji('🎉').setStyle(ButtonStyle.Primary));
      const message=await i.channel.send({embeds:[embed],components:[row]});
      giveaways.updateMessage(i.guild.id,giveaway.id,message.id,i.channelId);
      await i.reply({content:'Giveaway started. Message: '+message.url,ephemeral:true});return true;
    }
    const messageId=i.options.getString('message_id',true);
    const all=[...giveaways.getActive(i.guild.id),...giveaways.getEnded(i.guild.id)];
    const target=all.find(g=>String(g.messageId)===messageId);
    if(!target){await i.reply({content:'No giveaway is linked to that message ID.',ephemeral:true});return true;}
    const rerolled=giveaways.reroll(i.guild.id,target.id);
    if(!rerolled){await i.reply({content:'Could not reroll this giveaway.',ephemeral:true});return true;}
    const winnerText=rerolled.winnerIds?.length?rerolled.winnerIds.map(id=>'<@'+id+'>').join(', '):'No eligible entries.';
    const ch=i.guild.channels.cache.get(rerolled.channelId);
    if(ch?.isTextBased())await ch.send('🎉 Giveaway reroll for **'+rerolled.prize+'**: '+winnerText);
    await i.reply({content:'Giveaway rerolled. Winners: '+winnerText,ephemeral:true});return true;
  }
  if(commandRoot==='pay'){
    const target=i.options.getUser('user',true),amount=i.options.getInteger('amount',true);
    if(target.bot||target.id===i.user.id){await i.reply({content:'Choose another human member as the payment recipient.',ephemeral:true});return true;}
    const cfg=svc.get(i.guild.id),economy=cfg.economy;economy.users=economy.users||{};const defaults={cash:0,bank:0,daily:0,work:0,inventory:[],pet:null},from=economy.users[i.user.id]||(economy.users[i.user.id]={...defaults}),to=economy.users[target.id]||(economy.users[target.id]={...defaults});
    if(from.cash<amount){await i.reply({content:'You do not have enough cash for that payment.',ephemeral:true});return true;}
    from.cash-=amount;to.cash+=amount;svc.save(i.guild.id,{economy});
    await i.reply('💸 '+i.user.toString()+' paid '+target.toString()+' **'+currencyText(i.guild.id,economy,amount)+'**.');
    return true;
  }
  if(commandRoot==='remind'){
    const raw=String(i.options.getString('time',true)).trim().toLowerCase(),task=i.options.getString('task',true);
    const match=raw.match(/^(\\d{1,5})(s|m|h|d)$/);
    if(!match){await i.reply({content:'Use a duration like 10m, 2h, or 1d.',ephemeral:true});return true;}
    const amount=Number(match[1]),unit={s:1000,m:60000,h:3600000,d:86400000}[match[2]],delay=amount*unit;
    if(!Number.isFinite(delay)||delay<10000||delay>30*86400000){await i.reply({content:'Reminders must be at least 10 seconds and no more than 30 days away.',ephemeral:true});return true;}
    const cfg=svc.get(i.guild.id),items=Array.isArray(cfg.reminders)?cfg.reminders.slice():[];
    const item={id:Date.now().toString(36)+'-'+i.user.id,userId:i.user.id,task,dueAt:Date.now()+delay,createdAt:Date.now()};
    items.push(item);svc.save(i.guild.id,{reminders:items});
    await i.reply({content:'⏰ Reminder saved for <t:'+Math.floor(item.dueAt/1000)+':R>. I’ll send it to your DMs when it is due.',ephemeral:true});
    return true;
  }
  if(commandRoot==='reminders'){
    const cfg=svc.get(i.guild.id),items=(Array.isArray(cfg.reminders)?cfg.reminders:[]).filter(x=>x.userId===i.user.id).sort((a,b)=>a.dueAt-b.dueAt);
    await i.reply({content:items.length?items.slice(0,15).map((x,n)=>(n+1)+'. <t:'+Math.floor(x.dueAt/1000)+':R> — '+String(x.task).slice(0,180)).join('\\n'):'You have no pending reminders in this server.',ephemeral:true});
    return true;
  }
  if(commandRoot==='birthday'){
    const month=i.options.getInteger('month',true),day=i.options.getInteger('day',true);
    const maxDay=new Date(Date.UTC(2024,month,0)).getUTCDate();
    if(day>maxDay){await i.reply({content:'That month does not have '+day+' days.',ephemeral:true});return true;}
    const cfg=svc.get(i.guild.id),birthdays={...(cfg.birthdays||{})};birthdays[i.user.id]={month,day,updatedAt:Date.now()};
    svc.save(i.guild.id,{birthdays});
    await i.reply({content:'🎂 Your birthday is saved as '+String(month).padStart(2,'0')+'/'+String(day).padStart(2,'0')+'.',ephemeral:true});
    return true;
  }
  if(commandRoot==='birthdays'){
    const cfg=svc.get(i.guild.id),now=new Date(),today=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate());
    const upcoming=Object.entries(cfg.birthdays||{}).map(([userId,b])=>{let date=Date.UTC(now.getUTCFullYear(),Number(b.month)-1,Number(b.day));if(date<today)date=Date.UTC(now.getUTCFullYear()+1,Number(b.month)-1,Number(b.day));return {userId,date,month:b.month,day:b.day};}).sort((a,b)=>a.date-b.date).slice(0,10);
    await i.reply({embeds:[new EmbedBuilder().setColor(0x6d3df5).setTitle('🎂 Upcoming birthdays').setDescription(upcoming.length?upcoming.map(b=>'<@'+b.userId+'> — <t:'+Math.floor(b.date/1000)+':D>').join('\\n'):'No birthdays have been saved yet.')]});
    return true;
  }
  if(commandRoot==='achievements'){
    const target=i.options.getUser('user')||i.user,stats=achievements.getStats(i.guild.id,target.id),cfg=svc.get(i.guild.id).achievements||{};
    const milestones=[...(cfg.messages||[]).map(x=>({metric:'messages',...x})),...(cfg.emojis||[]).map(x=>({metric:'emojis',...x}))];
    const desc=milestones.length?milestones.map(x=>'<@&'+x.roleId+'> — '+x.threshold+' '+x.metric).join('\\n'):'No achievement milestones are configured in the dashboard.';
    if(commandSub==='user'){
      await i.reply({embeds:[new EmbedBuilder().setColor(0x1595a3).setTitle('🏅 Achievements — '+target.username).addFields({name:'Messages',value:fmt(stats.message_count),inline:true},{name:'Emojis used',value:fmt(stats.emoji_count),inline:true}).setDescription(desc)]});
    }else{
      await i.reply({embeds:[new EmbedBuilder().setColor(0x1595a3).setTitle('🏅 Server achievements').setDescription(desc)]});
    }
    return true;
  }
  const root=i.commandName,sub=i.options.getSubcommand(false),alias={'info:avatar':'avatar','info:userinfo':'userinfo','info:serverinfo':'serverinfo','info:roleinfo':'roleinfo','info:botinfo':'botinfo','info:membercount':'membercount','info:permissions':'permissions','info:profile':'profile','info:rank':'rank','economy:daily':'daily','economy:beg':'beg','economy:deposit':'deposit','economy:withdraw':'withdraw','economy:inventory':'inventory','economy:shop':'shop','economy:buy':'buy','economy:give':'give','economy:rob':'rob','economy:crime':'crime','economy:pet':'pet','fun:poll':'poll','fun:deletepoll':'deletepoll','fun:calculator':'calculator','fun:ascii':'ascii','fun:advice':'advice','fun:dadjoke':'dadjoke','fun:wouldyourrather':'wouldyourrather','fun:hack':'hack','fun:relationship':'relationship','mod:warn':'warn','mod:warnings':'warnings','mod:kick':'kick','mod:ban':'ban','mod:mute':'mute','mod:unmute':'unmute','mod:purge':'purge','mod:softban':'softban','mod:unban':'unban','mod:clearwarnings':'clearwarnings','mod:slowmode':'slowmode','mod:lock':'lock','mod:unlock':'unlock','mod:nickname':'nickname','mod:role':'role','mod:announce':'announce','mod:say':'say','mod:thread':'thread','automod:toggle':'automod','automod:words':'automodwords','automod:links':'automodlinks','automod:spam':'automodspam','config:auditlog':'auditlog','config:prefix':'setprefix','config:sticky':'sticky','config:unsticky':'unsticky','config:counting':'counting','config:welcome':'welcome','config:goodbye':'goodbye','config:autorole':'autorole','config:verify':'verify','config:toggle':'commandtoggle','levels:rewards':'levelrewards','levels:setreward':'setlevelreward','levels:reset':'resetxp','levels:addxp':'addxp','levels:setxp':'setxp','levels:removexp':'removexp','system:stats':'botstats','system:guilds':'guildlist','system:blacklist':'blacklist','system:unblacklist':'unblacklist','system:reload':'reloadconfig','system:debug':'debug','invites:stats':'invitesstats','invites:leaderboard':'invitesleaderboard','invites:add':'invitesadd','invites:remove':'invitesremove','invites:reset':'invitesreset','reactionrole:add':'reactionroleadd','reactionrole:remove':'reactionroleremove','reactionrole:list':'reactionrolelist','reactionrole:toggle':'reactionroletoggle'},n=alias[(root+':'+sub)]||root;
  const deferredModerationCommands=['warn','warnings','kick','ban','mute','unmute','unban','purge','softban','clearwarnings','slowmode','lock','unlock','nickname','role','announce','say','thread','reactionroleadd','reactionroleremove','reactionrolelist','reactionroletoggle'];
  // Acknowledge these interactions immediately, before config checks or Discord API requests.
  if(deferredModerationCommands.includes(n)&&!i.deferred&&!i.replied) await i.deferReply({ephemeral:true});
  const respondEarly=payload=>i.deferred||i.replied?i.editReply(payload):i.reply(payload);
  const c=svc.get(i.guild.id),u=who(i);
  if(c.maintenanceMode===true&&!isAdmin(i)&&!['system'].includes(root)){
    await i.reply({content:'SPIDEY BOT is in maintenance mode for this server. Please try again later.',ephemeral:true});return true;
  }

  const custom=(Array.isArray(c.customCommands?.items)?c.customCommands.items:[]).find(x=>x.name===root&&x.enabled!==false);
  if(custom){
    if(c.blacklist?.includes(i.user.id)){await respondEarly({content:'You are blocked from using SPIDEY BOT features in this server.',ephemeral:true});return true;}
    try{
      if(custom.counterEnabled!==false){custom.count=Math.max(0,Number(custom.count)||0)+1;svc.save(i.guild.id,{customCommands:c.customCommands});}
      const count=Number(custom.count)||0,replace=(text)=>String(text||'').replace(/\{count\}/gi,String(count)).replace(/\{user\}/gi,i.user.toString()).replace(/\{username\}/gi,i.user.username).replace(/\{server\}/gi,i.guild.name).replace(/\{counterLabel\}/gi,String(custom.counterLabel||'Count'));
      const content=replace(custom.messageTemplate).slice(0,2000);
      await i.reply({content:content||'Command executed.',allowedMentions:{parse:[]}});
    }catch(err){console.error('[CUSTOM COMMAND]',err);if(!i.replied&&!i.deferred)await i.reply({content:'Could not run this custom command. Please try again.',ephemeral:true}).catch(()=>{});}
    return true;
  }
  if(c.blacklist?.includes(i.user.id)){await i.reply({content:'You are blocked from using SPIDEY BOT features in this server.',ephemeral:true});return true;}
  const featureKey=featureForCommand(n);
  if(!featureIsOn(c,featureKey)){await respondEarly({content:'That feature is currently disabled by this server.',ephemeral:true});return true;}
  if(c.commandToggles?.[n]===false&&!isAdmin(i)){await respondEarly({content:'That command is disabled by this server.',ephemeral:true});return true;}
  const commandPolicy=c.commandOverrides?.[n]||{};
  const channelPolicy=commandPolicy['channel:'+i.channelId];
  const rolePolicies=Object.entries(commandPolicy).filter(([key])=>key.startsWith('role:'));
  const matchingRolePolicy=rolePolicies.find(([key])=>i.member?.roles?.cache?.has(key.slice(5)));
  const decision=matchingRolePolicy?.[1]||channelPolicy;
  if(decision==='deny'&&!isAdmin(i)){await respondEarly({content:'This command is denied for your role or this channel.',ephemeral:true});return true;}
  if(decision==='allow'&&channelPolicy!=='allow'&&!matchingRolePolicy&&!isAdmin(i)){await respondEarly({content:'This command is only allowed for configured roles or channels.',ephemeral:true});return true;}
  const respond=payload=>{
    if(i.deferred||i.replied){
      if(payload&&typeof payload==='object'&&!Array.isArray(payload)){
        const {ephemeral,...editPayload}=payload;
        return i.editReply(editPayload);
      }
      return i.editReply(payload);
    }
    return i.reply(payload);
  };
  try{
    if(['reactionroleadd','reactionroleremove','reactionrolelist','reactionroletoggle'].includes(n)){
      if(!isAdmin(i)){await respond({content:'Only server administrators can manage reaction roles.',ephemeral:true});return true;}
      const config=reactionRolesService.getConfig(i.guild.id);
      if(n==='reactionroletoggle'){
        const enabled=i.options.getBoolean('enabled',true);
        reactionRolesService.setConfig(i.guild.id,{...config,enabled});
        await respond({content:'Reaction roles are now **'+(enabled?'enabled':'disabled')+'** for this server.',ephemeral:true});
        return true;
      }
      if(n==='reactionrolelist'){
        const entries=config.entries||[];
        const lines=entries.slice(0,25).map((entry,index)=>'**'+(index+1)+'.** '+entry.emoji+' → <@&'+entry.roleId+'> · <#'+entry.channelId+'> · message `'+entry.messageId+'`'+(entry.description?' — '+entry.description:''));
        await respond({content:entries.length?'**Reaction-role mappings ('+entries.length+')**\n'+lines.join('\n')+(entries.length>25?'\n…and '+(entries.length-25)+' more.':''):'No reaction-role mappings configured yet.',ephemeral:true});
        return true;
      }
      if(n==='reactionroleremove'){
        const messageId=i.options.getString('message_id',true),emoji=i.options.getString('emoji',true);
        const removed=reactionRolesService.removeEntry(i.guild.id,messageId,emoji);
        await respond({content:removed?'Removed the reaction-role mapping for '+emoji+' on message `'+messageId+'`.':'No matching mapping was found. Use the same emoji text that was used when adding it.',ephemeral:true});
        return true;
      }
      const channel=i.options.getChannel('channel',true),messageId=i.options.getString('message_id',true),emoji=i.options.getString('emoji',true),role=i.options.getRole('role',true),description=i.options.getString('description')||'';
      const botMember=i.guild.members.me||await i.guild.members.fetchMe().catch(()=>null);
      if(!botMember||!botMember.permissions.has(PermissionFlagsBits.ManageRoles)){
        await respond({content:'SPIDEY BOT needs the **Manage Roles** permission before reaction roles can assign roles.',ephemeral:true});return true;
      }
      if(role.managed||role.position>=botMember.roles.highest.position){
        await respond({content:'Move the SPIDEY BOT role above '+role.toString()+' in Server Settings → Roles before mapping this role.',ephemeral:true});return true;
      }
      const channelPermissions=channel.permissionsFor(botMember);
      if(!channelPermissions?.has(PermissionFlagsBits.ViewChannel)||!channelPermissions.has(PermissionFlagsBits.ReadMessageHistory)||!channelPermissions.has(PermissionFlagsBits.AddReactions)){
        await respond({content:'SPIDEY BOT needs **View Channel**, **Read Message History**, and **Add Reactions** in '+channel.toString()+'.',ephemeral:true});return true;
      }
      let message;
      try{message=await channel.messages.fetch(messageId);}
      catch(error){await respond({content:'Could not find that message in '+channel.toString()+'. Check the message ID and bot channel permissions.',ephemeral:true});return true;}
      let savedEntry=null;
      try{
        savedEntry=await reactionRolesService.addEntry(i.guild.id,{channelId:channel.id,messageId,emoji,roleId:role.id,description});
        await message.react(emoji);
        await respond({content:'Reaction role created: react with '+emoji+' on '+message.url+' to receive '+role.toString()+'.',ephemeral:true});
      }catch(error){
        if(savedEntry)reactionRolesService.removeEntry(i.guild.id,messageId,emoji);
        await respond({content:'Could not create this reaction role: '+String(error.message||error).slice(0,1200),ephemeral:true});
      }
      return true;
    }
    if(n==='avatar'){await i.reply(u.displayAvatarURL({size:1024,dynamic:true}));return true;}
    if(n==='userinfo'){const m=await i.guild.members.fetch(u.id).catch(()=>null);await i.reply({embeds:[new EmbedBuilder().setColor(0x1595a3).setTitle(u.tag).setThumbnail(u.displayAvatarURL()).addFields({name:'ID',value:u.id,inline:true},{name:'Joined',value:m?.joinedAt?.toISOString()||'Unknown',inline:true},{name:'Created',value:u.createdAt.toISOString(),inline:true},{name:'Roles',value:m?.roles.cache.filter(r=>r.id!==i.guild.id).map(r=>r.toString()).slice(0,20).join(', ')||'None'})]});return true;}
    if(n==='ticket'){
      if(i.options.getSubcommand(false)==='panel'){
        const selected=i.options.getChannel('channel');
        if(selected){const current=svc.get(i.guild.id);svc.save(i.guild.id,{tickets:{...(current.tickets||{}),ticketChannelId:selected.id}});}
      }
      return ticketRuntime.execute(i);
    }
    if(n==='serverinfo'){await i.reply({embeds:[new EmbedBuilder().setColor(0x1595a3).setTitle(i.guild.name).setThumbnail(i.guild.iconURL()).addFields({name:'Members',value:String(i.guild.memberCount),inline:true},{name:'Channels',value:String(i.guild.channels.cache.size),inline:true},{name:'Roles',value:String(i.guild.roles.cache.size),inline:true},{name:'Owner',value:'<@'+i.guild.ownerId+'>',inline:true},{name:'Created',value:i.guild.createdAt.toISOString(),inline:true})]});return true;}
    if(n==='roleinfo'){const r=i.options.getRole('role');await i.reply({embeds:[new EmbedBuilder().setColor(r.color||0x6d3df5).setTitle('@'+r.name).addFields({name:'ID',value:r.id,inline:true},{name:'Members',value:String(r.members.size),inline:true},{name:'Position',value:String(r.position),inline:true},{name:'Mentionable',value:String(r.mentionable),inline:true})]});return true;}
    if(n==='botinfo'||n==='botstats'){await i.reply('SPIDEY BOT | Servers: '+ctx.client.guilds.cache.size+' | Uptime: '+Math.floor(process.uptime())+'s | RSS: '+Math.round(process.memoryUsage().rss/1048576)+' MB | WS: '+ctx.client.ws.ping+'ms');return true;}
    if(n==='membercount'){await i.reply('Members: '+i.guild.memberCount+' | Humans: '+i.guild.members.cache.filter(m=>!m.user.bot).size+' | Bots: '+i.guild.members.cache.filter(m=>m.user.bot).size);return true;}
    if(n==='permissions'){await i.reply('Your permissions: '+i.member.permissions.toArray().join(', '));return true;}
    if(n==='profile'){await i.reply({embeds:[profile(i,u,c)]});return true;}
    if(n==='rank'){const l=c.levels.users?.[u.id]||{level:0,xp:0},top=svc.topXp(i.guild.id),pos=Math.max(1,top.findIndex(x=>x.id===u.id)+1);await i.reply('🏆 '+u.username+' — Level '+l.level+' | '+l.xp+' XP | Rank #'+pos);return true;}
    if(n==='invitesstats'){
      const target=i.options.getUser('user')||i.user,stats=inviteTracker.getStats(i.guild.id,target.id);
      await i.reply({embeds:[new EmbedBuilder().setColor(0x1595a3).setTitle('📨 Invite statistics — '+target.username).setThumbnail(target.displayAvatarURL({size:128})).addFields({name:'Successful joins',value:fmt(stats.joins),inline:true},{name:'Members left',value:fmt(stats.leaves),inline:true},{name:'Active invites',value:fmt(stats.active),inline:true})]});return true;
    }
    if(n==='invitesleaderboard'){
      const rows=inviteTracker.leaderboard(i.guild.id,10);
      await i.reply({embeds:[new EmbedBuilder().setColor(0x1595a3).setTitle('🏆 Invite leaderboard').setDescription(rows.length?rows.map((x,index)=>'**'+(index+1)+'.** <@'+x.userId+'> — **'+fmt(x.active)+'** active invites ('+fmt(x.joins)+' joins, '+fmt(x.leaves)+' left)').join('\n'):'No invite data has been recorded yet.').setFooter({text:'Counts are per server'})]});return true;
    }
    if(['invitesadd','invitesremove','invitesreset'].includes(n)){
      if(!isAdmin(i)){await i.reply({content:'Only server administrators can adjust invite counts.',ephemeral:true});return true;}
      const target=i.options.getUser('user'),amount=i.options.getInteger('amount')||0;
      if(n==='invitesreset')inviteTracker.adjust(i.guild.id,target.id,'reset',0);
      else inviteTracker.adjust(i.guild.id,target.id,n==='invitesadd'?'add':'remove',amount);
      await i.reply({content:'Updated invite totals for '+target.username+'.',ephemeral:true});return true;
    }
    if(n==='stats'){const totals=achievements.getStats(i.guild.id,u.id);await i.reply({embeds:[new EmbedBuilder().setColor(0x1595a3).setTitle('📊 '+u.username+' — Server Statistics').setThumbnail(u.displayAvatarURL({size:256})).addFields({name:'Text messages',value:fmt(totals.message_count),inline:true},{name:'Emojis used',value:fmt(totals.emoji_count),inline:true})]});return true;}
    if(n==='guildlist'){await i.reply(ctx.client.guilds.cache.map(g=>g.name+' ('+g.id+')').slice(0,30).join('\n')||'No guilds.');return true;}
    if(n==='debug'){await i.reply(JSON.stringify({guild:i.guild.id,automod:c.automod.enabled,levels:c.levels.enabled,commands:Object.keys(c.commandToggles).length},null,2));return true;}
    if(n==='reloadconfig'){svc.get(i.guild.id);await i.reply('♻️ Guild configuration normalized and reloaded.');return true;}

    if(n==='work'){
      // Reload the persisted suite settings and subscription immediately before
      // enforcing the cooldown. Do not rely on the command's earlier config snapshot.
      const latestConfig=svc.get(i.guild.id);
      const e=latestConfig.economy||{};
      const me=svc.balance(i.guild.id,i.user.id);
      const currentTier=subscriptionManager.getGuildPlanPolicy(i.guild.id).tier;
      const now=Date.now(),cooldown=workCooldownMs(currentTier,e),last=Number(me.work)||0;
      if(e.enabled===false)return i.reply({content:'The economy is disabled for this server.',ephemeral:true});
      if(last>0&&now-last<cooldown)return i.reply({content:workCooldownReply(last,cooldown),ephemeral:true});
      const min=Math.max(0,Number(e.workMin)||20),max=Math.max(min,Number(e.workMax)||60),earned=min+Math.floor(Math.random()*(max-min+1));
      me.cash=(Number(me.cash)||0)+earned;me.work=now;e.users=e.users||{};e.users[i.user.id]=me;svc.save(i.guild.id,{economy:e});
      return i.reply('💼 You worked and earned **'+currencyText(i.guild.id,e,earned)+'**. Next work available <t:'+Math.ceil((now+cooldown)/1000)+':R>.');
    }
    if(['daily','beg','deposit','withdraw','inventory','shop','buy','give','rob','crime','pet'].includes(n)){
      const e=c.economy,me=svc.balance(i.guild.id,i.user.id),amount=i.options.getInteger('amount');
      if(n==='daily'){if(Date.now()-me.daily<86400000)return i.reply('⏳ Daily reward is still on cooldown.');me.cash+=e.daily||100;me.daily=Date.now();svc.save(i.guild.id,{economy:e});return i.reply('💰 Claimed '+currencyText(i.guild.id,e,e.daily||100)+'.');}
      if(n==='beg'){const x=5+Math.floor(Math.random()*26);me.cash+=x;svc.save(i.guild.id,{economy:e});return i.reply('🙏 You received '+currencyText(i.guild.id,e,x)+'.');}
      if(n==='deposit'){if(me.cash<amount)return i.reply('❌ Not enough cash.');me.cash-=amount;me.bank+=amount;svc.save(i.guild.id,{economy:e});return i.reply('🏦 Deposited '+fmt(amount)+'.');}
      if(n==='withdraw'){if(me.bank<amount)return i.reply('❌ Not enough in bank.');me.bank-=amount;me.cash+=amount;svc.save(i.guild.id,{economy:e});return i.reply('🏦 Withdrew '+fmt(amount)+'.');}
      if(n==='inventory'){const x=svc.balance(i.guild.id,u.id);return i.reply('🎒 '+((x.inventory||[]).join(', ')||'Empty'));}
      if(n==='shop'){return i.reply((e.shop||[]).map(x=>'• '+x.name+' — '+fmt(x.price)).join('\n')||'Shop is empty.');}
      if(n==='buy'){const item=(e.shop||[]).find(x=>x.name.toLowerCase()===i.options.getString('item').toLowerCase());if(!item)return i.reply('❌ Item not found.');if(me.cash<item.price)return i.reply('❌ Not enough cash.');me.cash-=item.price;me.inventory.push(item.name);svc.save(i.guild.id,{economy:e});return i.reply('🛒 Bought '+item.name+'.');}
      if(n==='give'){const to=i.options.getUser('user');if(to.id===i.user.id||me.cash<amount)return i.reply('❌ Invalid target or insufficient cash.');const t=svc.balance(i.guild.id,to.id);me.cash-=amount;t.cash+=amount;svc.save(i.guild.id,{economy:e});return i.reply('💸 Sent '+currencyText(i.guild.id,e,amount)+' to '+to+'.');}
      if(n==='rob'||n==='crime'){const x=10+Math.floor(Math.random()*91);if(Math.random()<0.55){me.cash+=x;svc.save(i.guild.id,{economy:e});return i.reply('💰 Success: +'+currencyText(i.guild.id,e,x)+'.');}me.cash=Math.max(0,me.cash-Math.ceil(x/2));svc.save(i.guild.id,{economy:e});return i.reply('🚨 Failed and lost some cash.');}
      if(n==='pet'){const name=i.options.getString('name');if(name){me.pet=name;svc.save(i.guild.id,{economy:e});return i.reply('🐾 Pet set to '+name+'.');}return i.reply('🐾 Pet: '+(me.pet||'None'));}
    }

    if(n==='poll'){
      const pollConfig=c.polls||{};
      if(pollConfig.enabled===false){await i.reply({content:'Polls are disabled in this server dashboard settings.',ephemeral:true});return true;}
      const question=String(i.options.getString('question')||'').trim().slice(0,250);
      const options=String(i.options.getString('options')||'Yes|No').split(/[|,]/).map(x=>x.trim()).filter(Boolean).slice(0,20);
      const maxOptions=Math.min(20,Math.max(2,Number(pollConfig.maxOptions)||20));
      if(options.length<2){await i.reply({content:'Add at least two comma-separated options, for example: Red, Blue, Green.',ephemeral:true});return true;}
      if(options.length>maxOptions){await i.reply({content:'This server allows up to '+maxOptions+' options per poll.',ephemeral:true});return true;}
      if(options.some(x=>x.length>80)){await i.reply({content:'Each poll option must be 80 characters or fewer.',ephemeral:true});return true;}
      const pollId=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,7);
      const requestedDuration=i.options.getInteger('duration');const expiresMinutes=Math.max(0,Number(requestedDuration??pollConfig.defaultDurationMinutes)||0);
      const poll={id:pollId,question,options,votes:{},guildId:i.guild.id,channelId:null,messageId:null,createdAt:Date.now(),expiresAt:expiresMinutes?Date.now()+expiresMinutes*60000:null,anonymous:pollConfig.anonymous!==false,allowMultipleVotes:pollConfig.allowMultipleVotes===true,closed:false};
      const renderPoll=()=>{const counts=options.map((_,index)=>Object.values(poll.votes).reduce((sum,v)=>sum+(Array.isArray(v)?v.includes(index):v===index?1:0),0));const embed=new EmbedBuilder().setColor(0x5865f2).setTitle('📊 '+question).setDescription(options.map((option,index)=>'**'+(index+1)+'. '+option+'**\n'+counts[index]+' vote'+(counts[index]===1?'':'s')).join('\n\n')).setFooter({text:'Poll ID: '+pollId+(poll.allowMultipleVotes?' · Multiple choices allowed':' · One choice per member')+(poll.anonymous?' · Anonymous results':'')}).setTimestamp(new Date(poll.createdAt));if(poll.expiresAt)embed.addFields({name:'Closes',value:'<t:'+Math.floor(poll.expiresAt/1000)+':R>'});return embed;};
      const rows=[];for(let start=0;start<options.length;start+=5){const row=new ActionRowBuilder();options.slice(start,start+5).forEach((option,offset)=>row.addComponents(new ButtonBuilder().setCustomId('pollvote:'+pollId+':'+(start+offset)).setLabel(option).setStyle(ButtonStyle.Primary).setDisabled(!!poll.closed)));rows.push(row);}
      let target=i.channel;if(pollConfig.defaultChannelId){const configured=i.guild.channels.cache.get(pollConfig.defaultChannelId)||await i.guild.channels.fetch(pollConfig.defaultChannelId).catch(()=>null);if(configured?.isTextBased?.())target=configured;}
      try{await i.deferReply({ephemeral:true});const message=await target.send({embeds:[renderPoll()],components:rows});poll.channelId=target.id;poll.messageId=message.id;const active={...(pollConfig.active||{}),[pollId]:poll};svc.save(i.guild.id,{polls:{...pollConfig,active}});await i.editReply({content:'Poll created: '+message.url+' · Poll ID: '+pollId});}
      catch(err){console.error('[POLL CREATE]',err.message);const payload={content:'Could not create the poll. Check the bot has View Channel, Send Messages and Embed Links permissions.'};if(i.deferred||i.replied)await i.editReply(payload).catch(()=>{});else await i.reply({...payload,ephemeral:true}).catch(()=>{});}
      return true;
    }
    if(n==='deletepoll'){
      const pollConfig=c.polls||{},pollId=String(i.options.getString('poll_id')||'').trim(),poll=pollConfig.active?.[pollId];
      if(!poll){await i.reply({content:'No active poll was found with that ID.',ephemeral:true});return true;}
      if(pollConfig.adminDelete!==false&&!isAdmin(i)){await i.reply({content:'Only server admins can delete polls.',ephemeral:true});return true;}
      try{await i.deferReply({ephemeral:true});const channel=i.guild.channels.cache.get(poll.channelId)||await i.guild.channels.fetch(poll.channelId).catch(()=>null);const message=channel?.messages?await channel.messages.fetch(poll.messageId).catch(()=>null):null;if(message)await message.delete();const active={...(pollConfig.active||{})};delete active[pollId];svc.save(i.guild.id,{polls:{...pollConfig,active}});await i.editReply({content:'Poll '+pollId+' deleted.'});}
      catch(err){console.error('[POLL DELETE]',err.message);const payload={content:'Could not delete that poll. Check the bot has Manage Messages permission.'};if(i.deferred||i.replied)await i.editReply(payload).catch(()=>{});else await i.reply({...payload,ephemeral:true}).catch(()=>{});}
      return true;
    }
    if(n==='calculator'){const ex=i.options.getString('expression');if(!/^[0-9+\-*/().%\s]+$/.test(ex))return i.reply('❌ Only basic arithmetic is allowed.');let result;try{result=Function('"use strict";return ('+ex+')')();}catch{return i.reply('❌ Invalid expression.');}if(!Number.isFinite(result))return i.reply('❌ Result is not finite.');await i.reply('🧮 '+ex+' = '+result);return true;}
    if(n==='ascii'){await i.reply('ASCII: '+i.options.getString('text').slice(0,80).toUpperCase().split('').join(' '));return true;}
    if(n==='advice'){await i.reply('💡 '+advice[Math.floor(Math.random()*advice.length)]);return true;}
    if(n==='dadjoke'){await i.reply('😂 '+jokes[Math.floor(Math.random()*jokes.length)]);return true;}
    if(n==='wouldyourrather'){await i.reply('🤔 '+wyr[Math.floor(Math.random()*wyr.length)]);return true;}
    if(n==='hack'){await i.reply('💻 Connecting...');setTimeout(()=>i.editReply('💻 Scanning... | 📦 Downloading memes... | 😂 Fake hack complete.').catch(()=>{}),900);return true;}
    if(n==='relationship'){await i.reply('💜 Compatibility: '+(50+Math.floor(Math.random()*51))+'%');return true;}

    if(['warn','warnings','kick','ban','mute','unmute','unban','purge','softban','clearwarnings','slowmode','lock','unlock','nickname','role','announce','say','thread'].includes(n)){
      const hasPerm = perm => isAdmin(i) || !!i.memberPermissions?.has(perm);
      const deny = message => respond({content:message,ephemeral:true});
      const reason = String(i.options.getString('reason',false)||'No reason provided').trim().slice(0,450) || 'No reason provided';
      const getTargetMember = async user => i.guild.members.fetch(user.id).catch(()=>null);
      const moderatorMember = await i.guild.members.fetch(i.user.id).catch(()=>null);
      const canModerateTarget = member => isAdmin(i) || !!(moderatorMember && member && member.roles.highest.comparePositionTo(moderatorMember.roles.highest) < 0);
      const targetUser = i.options.getUser('user',false);

      if(n==='unban'){
        if(!hasPerm(PermissionFlagsBits.BanMembers)) return deny('❌ You need Ban Members permission.');
        const userId=String(i.options.getString('user_id')||'').trim();
        if(!/^\d{17,20}$/.test(userId)) return deny('❌ Enter a valid Discord user ID (17–20 digits).');
        const existingBan=await i.guild.bans.fetch(userId).catch(()=>null);
        if(!existingBan) return deny('ℹ️ That user is not currently banned from this server.');
        await i.guild.bans.remove(userId,'Unbanned by '+i.user.tag);
        await respond({content:'✅ Unbanned <@'+userId+'>.'});
        return true;
      }

      if(n==='warn'||n==='warnings'){
        if(!hasPerm(PermissionFlagsBits.ModerateMembers)&&!hasPerm(PermissionFlagsBits.KickMembers)) return deny('❌ You need Moderate Members or Kick Members permission.');
        if(!targetUser) return deny('❌ Select a member using the user option.');
        if(n==='warnings'){
          const list=svc.getWarnings(i.guild.id,targetUser.id);
          const description=list.length
            ? list.map((w,index)=>(index+1)+'. '+String(w.reason||'No reason').slice(0,300)+' — <t:'+Math.floor((w.at||Date.now())/1000)+':R>').join('\n')
            : 'No warnings recorded for this member.';
          return respond({content:description.slice(0,1900),ephemeral:true});
        }
        if(targetUser.id===i.user.id||targetUser.id===i.client.user.id) return deny('❌ You cannot warn yourself or the bot.');
        const member=await getTargetMember(targetUser);
        if(!member) return deny('❌ That member is not currently in this server.');
        if(!canModerateTarget(member)) return deny('❌ You cannot warn a member whose highest role is equal to or above yours.');
        const list=svc.addWarning(i.guild.id,targetUser.id,{reason,by:i.user.id,at:Date.now()});
        await respond({content:'⚠️ Warned '+targetUser.tag+'. Total warnings: '+list.length+'. Reason: '+reason});
        await sendModerationLog(i,'WARN',targetUser,reason);
        return true;
      }

      if(n==='kick'||n==='ban'||n==='mute'||n==='unmute'||n==='softban'){
        if(!targetUser) return deny('❌ Select a member using the user option.');
        if(targetUser.id===i.user.id||targetUser.id===i.client.user.id) return deny('❌ You cannot apply this action to yourself or the bot.');
        const member=await getTargetMember(targetUser);

        if(n==='kick'){
          if(!hasPerm(PermissionFlagsBits.KickMembers)) return deny('❌ You need Kick Members permission.');
          if(!member) return deny('❌ That member is not currently in this server.');
          if(!canModerateTarget(member)) return deny('❌ You cannot kick a member whose highest role is equal to or above yours.');
          if(!member.kickable) return deny('❌ I cannot kick that member. Check the bot’s Kick Members permission and role hierarchy.');
          await member.kick(reason);
          await respond({content:'👢 Kicked '+targetUser.tag+'. Reason: '+reason});
          await sendModerationLog(i,'KICK',targetUser,reason);
          return true;
        }

        if(n==='ban'){
          if(!hasPerm(PermissionFlagsBits.BanMembers)) return deny('❌ You need Ban Members permission.');
          if(member&&!canModerateTarget(member)) return deny('❌ You cannot ban a member whose highest role is equal to or above yours.');
          if(member&&!member.bannable) return deny('❌ I cannot ban that member. Check the bot’s Ban Members permission and role hierarchy.');
          await i.guild.members.ban(targetUser.id,{reason,deleteMessageSeconds:Math.max(0,Math.min(7,Number(i.options.getInteger('delete_messages_duration'))||0))*86400});
          await respond({content:'🔨 Banned '+targetUser.tag+'. Reason: '+reason});
          await sendModerationLog(i,'BAN',targetUser,reason);
          return true;
        }

        if(n==='softban'){
          if(!hasPerm(PermissionFlagsBits.BanMembers)) return deny('❌ You need Ban Members permission.');
          if(!member) return deny('❌ Softban requires a member who is currently in this server.');
          if(!canModerateTarget(member)) return deny('❌ You cannot softban a member whose highest role is equal to or above yours.');
          if(!member.bannable) return deny('❌ I cannot softban that member. Check the bot’s Ban Members permission and role hierarchy.');
          await i.guild.members.ban(targetUser.id,{reason,deleteMessageSeconds:0});
          await i.guild.bans.remove(targetUser.id,'Softbanned by '+i.user.tag+': '+reason);
          await respond({content:'✅ Softbanned '+targetUser.tag+'. Reason: '+reason});
          await sendModerationLog(i,'BAN',targetUser,'Softban: '+reason);
          return true;
        }

        if(n==='mute'||n==='unmute'){
          if(!hasPerm(PermissionFlagsBits.ModerateMembers)) return deny('❌ You need Moderate Members permission.');
          if(!member) return deny('❌ That member is not currently in this server.');
          if(!canModerateTarget(member)) return deny('❌ You cannot timeout a member whose highest role is equal to or above yours.');
          if(!member.moderatable) return deny('❌ I cannot manage this member’s timeout. Check the bot’s Moderate Members permission and role hierarchy.');
          if(n==='mute'){
            const minutes=i.options.getInteger('minutes');
            if(!Number.isInteger(minutes)||minutes<1||minutes>40320) return deny('❌ Timeout duration must be between 1 minute and 28 days.');
            await member.timeout(minutes*60*1000,reason);
            await respond({content:'🔇 Timed out '+targetUser.tag+' for '+minutes+' minute(s). Reason: '+reason});
            await sendModerationLog(i,'MUTE',targetUser,reason+' (Duration: '+minutes+' minute(s))');
            return true;
          }
          if(!member.communicationDisabledUntilTimestamp) return deny('ℹ️ That member is not currently timed out.');
          await member.timeout(null,reason);
          await respond({content:'🔊 Timeout removed for '+targetUser.tag+'.'});
          await sendModerationLog(i,'UNMUTE',targetUser,reason);
          return true;
        }
      }

      if(n==='clearwarnings'){
        if(!hasPerm(PermissionFlagsBits.ModerateMembers)&&!hasPerm(PermissionFlagsBits.KickMembers)) return deny('❌ You need Moderate Members or Kick Members permission.');
        if(!targetUser) return deny('❌ Select a member using the user option.');
        const warnings={...(c.warnings||{}),[targetUser.id]:[]};
        svc.save(i.guild.id,{warnings});
        await respond({content:'✅ Warning history cleared for '+targetUser.tag+'.',ephemeral:true});
        return true;
      }

      if(n==='purge'){
        if(!hasPerm(PermissionFlagsBits.ManageMessages)) return deny('❌ You need Manage Messages permission.');
        if(!i.channel?.isTextBased?.()||!i.channel.messages?.bulkDelete) return deny('❌ This command only works in a text channel.');
        const amount=i.options.getInteger('amount');
        if(!Number.isInteger(amount)||amount<1||amount>100) return deny('❌ Choose between 1 and 100 messages.');
        const filterUser=i.options.getUser('user');
        let deleted;
        if(filterUser){
          const fetched=await i.channel.messages.fetch({limit:100});
          const matches=fetched.filter(message=>message.author.id===filterUser.id).first(amount);
          const results=await Promise.all(matches.map(message=>message.delete().catch(()=>null)));
          deleted={size:results.filter(Boolean).length};
        }else{
          deleted=await i.channel.bulkDelete(amount,true);
        }
        await respond({content:'🧹 Deleted '+deleted.size+' recent message(s)'+(filterUser?' from '+filterUser.toString():'')+'. Messages older than 14 days are skipped.',ephemeral:true});
        return true;
      }

      if(n==='slowmode'){
        if(!hasPerm(PermissionFlagsBits.ManageChannels)) return deny('❌ You need Manage Channels permission.');
        if(!i.channel?.setRateLimitPerUser) return deny('❌ Slowmode can only be changed in a text channel.');
        await i.channel.setRateLimitPerUser(i.options.getInteger('seconds'),'Updated by '+i.user.tag);
        await respond({content:'🐢 Slowmode updated.',ephemeral:true});
        return true;
      }

      if(n==='lock'||n==='unlock'){
        if(!hasPerm(PermissionFlagsBits.ManageChannels)) return deny('❌ You need Manage Channels permission.');
        if(!i.channel?.permissionOverwrites) return deny('❌ This command only works in a guild channel.');
        await i.channel.permissionOverwrites.edit(i.guild.roles.everyone,{SendMessages:n==='unlock'?null:false},'Updated by '+i.user.tag);
        await respond({content:n==='lock'?'🔒 Channel locked.':'🔓 Channel unlocked.',ephemeral:true});
        return true;
      }

      if(n==='nickname'){
        if(!hasPerm(PermissionFlagsBits.ManageNicknames)) return deny('❌ You need Manage Nicknames permission.');
        if(!targetUser) return deny('❌ Select a member using the user option.');
        const member=await getTargetMember(targetUser);
        if(!member) return deny('❌ That member is not currently in this server.');
        if(!canModerateTarget(member)) return deny('❌ You cannot change the nickname of a member whose highest role is equal to or above yours.');
        if(!member.manageable) return deny('❌ I cannot change that member’s nickname because of role hierarchy or missing permissions.');
        await member.setNickname(i.options.getString('nickname'),'Changed by '+i.user.tag);
        await respond({content:'✏️ Nickname updated for '+targetUser.tag+'.',ephemeral:true});
        return true;
      }

      if(n==='role'){
        if(!hasPerm(PermissionFlagsBits.ManageRoles)) return deny('❌ You need Manage Roles permission.');
        if(!targetUser) return deny('❌ Select a member using the user option.');
        const member=await getTargetMember(targetUser),role=i.options.getRole('role');
        if(!member) return deny('❌ That member is not currently in this server.');
        if(!role) return deny('❌ Select a role.');
        if(role.managed||!role.editable) return deny('❌ I cannot assign that role because it is managed or above the bot’s highest role.');
        if(!canModerateTarget(member)) return deny('❌ You cannot change roles for a member whose highest role is equal to or above yours.');
        if(!isAdmin(i)&&role.position>=moderatorMember?.roles.highest.position) return deny('❌ You cannot assign or remove a role equal to or above your highest role.');
        const action=i.options.getString('action');
        if(action==='add') await member.roles.add(role,'Updated by '+i.user.tag);
        else if(action==='remove') await member.roles.remove(role,'Updated by '+i.user.tag);
        else return deny('❌ Choose add or remove.');
        await respond({content:'✅ Role '+(action==='add'?'added to ':'removed from ')+targetUser.tag+'.',ephemeral:true});
        return true;
      }

      if(n==='announce'){
        if(!hasPerm(PermissionFlagsBits.ManageMessages)) return deny('❌ You need Manage Messages permission.');
        const channel=i.options.getChannel('channel');
        if(!channel?.isTextBased?.()) return deny('❌ Choose a text channel.');
        await channel.send({embeds:[new EmbedBuilder().setColor(0x6d3df5).setTitle('Announcement').setDescription(i.options.getString('message').slice(0,4000)).setTimestamp()]});
        await respond({content:'📣 Announcement sent to '+channel.toString()+'.',ephemeral:true});
        return true;
      }

      if(n==='say'){
        if(!hasPerm(PermissionFlagsBits.ManageMessages)) return deny('❌ You need Manage Messages permission.');
        await i.channel.send({content:i.options.getString('message').slice(0,2000),allowedMentions:{parse:[]}});
        await respond({content:'✅ Message sent.',ephemeral:true});
        return true;
      }

      if(n==='thread'){
        if(!hasPerm(PermissionFlagsBits.CreatePublicThreads)&&!hasPerm(PermissionFlagsBits.CreatePrivateThreads)&&!hasPerm(PermissionFlagsBits.ManageThreads)) return deny('❌ You need permission to create or manage threads.');
        if(!i.channel?.threads?.create) return deny('❌ Threads cannot be created in this channel.');
        const thread=await i.channel.threads.create({name:i.options.getString('name').slice(0,100),reason:'Created by '+i.user.tag});
        await respond({content:'🧵 Created '+thread.toString()+'.',ephemeral:true});
        return true;
      }
      return false;
    }

    if(['automod','automodwords','automodlinks','automodspam','auditlog','setprefix','sticky','unsticky','counting','welcome','goodbye','autorole','verify','commandtoggle'].includes(n)){
      if(!isAdmin(i))return i.reply({content:'❌ Administrator permission required.',ephemeral:true});
      if(n==='automod'){c.automod.enabled=i.options.getBoolean('enabled')??c.automod.enabled;svc.save(i.guild.id,{automod:c.automod});return i.reply('🛡️ AutoMod '+(c.automod.enabled?'enabled':'disabled')+'.');}
      if(n==='automodwords'){c.automod.words=i.options.getString('words').split(',').map(x=>x.trim()).filter(Boolean).slice(0,100);svc.save(i.guild.id,{automod:c.automod});return i.reply('🛡️ Blocked words updated.');}
      if(n==='automodlinks'){c.automod.antiLink=i.options.getBoolean('enabled');svc.save(i.guild.id,{automod:c.automod});return i.reply('🔗 Link filtering updated.');}
      if(n==='automodspam'){c.automod.maxMessages=i.options.getInteger('messages');svc.save(i.guild.id,{automod:c.automod});return i.reply('🚦 Spam threshold updated.');}
      if(n==='auditlog'){c.audit={enabled:true,channelId:i.options.getChannel('channel').id};svc.save(i.guild.id,{audit:c.audit});return i.reply('📋 Audit logging enabled.');}
      if(n==='setprefix'){c.prefix=i.options.getString('prefix');svc.save(i.guild.id,{prefix:c.prefix});return i.reply('⌨️ Prefix set to '+c.prefix+'.');}
      if(n==='sticky'){c.sticky[i.channel.id]=i.options.getString('message');svc.save(i.guild.id,{sticky:c.sticky});return i.reply('📌 Sticky saved.');}
      if(n==='unsticky'){delete c.sticky[i.channel.id];svc.save(i.guild.id,{sticky:c.sticky});return i.reply('📌 Sticky removed.');}
      if(n==='counting'){c.counting[i.channel.id]={enabled:i.options.getBoolean('enabled'),current:c.counting[i.channel.id]?.current||0,lastUser:null};svc.save(i.guild.id,{counting:c.counting});return i.reply('🔢 Counting configured.');}
      if(n==='welcome'||n==='goodbye'){
        if(!isAdmin(i))return i.reply({content:'Only server administrators can change welcome/goodbye settings.',ephemeral:true});
        const kind=n,cap=kind[0].toUpperCase()+kind.slice(1),direct=root===kind;
        const current=await serverMessages.getConfig(i.guild.id);
        const enabled=direct?true:i.options.getBoolean('enabled')!==false;
        const channel=i.options.getChannel('channel',false);
        const type=i.options.getString('type',false)||current[kind+'Type']||'text';
        const message=i.options.getString('message',false);
        const previous=type==='embed'?(current[kind+'Embed']?.description||current[kind+'Message']||''):(current[kind+'Message']||current[kind+'Embed']?.description||'');
        const text=message!==null&&message!==undefined?message:previous;
        const next={...current,['enable'+cap]:enabled,[kind+'Type']:type};
        if(channel)next[kind+'Channel']=channel.id;
        if(type==='embed'){next[kind+'Message']='';next[kind+'Embed']={...(current[kind+'Embed']||{}),description:text,color:current[kind+'Embed']?.color||'#56306f'};}
        else{next[kind+'Message']=text;next[kind+'Embed']=null;}
        await serverMessages.setConfig(i.guild.id,next);
        return i.reply({content:(kind==='welcome'?'👋 Welcome':'👋 Goodbye')+' settings saved.',ephemeral:true});
      }
      if(n==='autorole'){c.autorole.enabled=i.options.getBoolean('enabled');if(i.options.getRole('role'))c.autorole.roleId=i.options.getRole('role').id;svc.save(i.guild.id,{autorole:c.autorole});return i.reply('🎭 Autorole settings saved.');}
      if(n==='verify'){c.verification={roleId:i.options.getRole('role').id};svc.save(i.guild.id,{verification:c.verification});return i.reply('✅ Verification role saved.');}
      if(n==='commandtoggle'){svc.toggle(i.guild.id,i.options.getString('command').toLowerCase(),i.options.getBoolean('enabled'));return i.reply('⚙️ Command toggle saved.');}
    }

    if(n==='levelrewards')return i.reply(Object.entries(c.levels.rewards||{}).map(([l,r])=>'Level '+l+': <@&'+r+'>').join('\n')||'No level rewards configured.');
    if(['setlevelreward','resetxp','addxp','setxp','removexp'].includes(n)&&!isAdmin(i))return i.reply({content:'❌ Administrator permission required to edit XP or level rewards.',ephemeral:true});
    if(n==='setlevelreward'){c.levels.rewards[i.options.getInteger('level')]=i.options.getRole('role').id;svc.save(i.guild.id,{levels:c.levels});return i.reply('🏅 Level reward saved.');}
    if(n==='resetxp'){const id=i.options.getUser('user').id;c.levels.users[id]={xp:0,level:0};svc.save(i.guild.id,{levels:c.levels});return i.reply('📉 XP reset to 0.');}
    if(['addxp','setxp','removexp'].includes(n)){
      const target=i.options.getUser('user'),amount=i.options.getInteger('amount');c.levels.users=c.levels.users||{};const current=c.levels.users[target.id]||{xp:0,level:0};
      const nextXp=n==='addxp'?Math.max(0,Number(current.xp)||0)+amount:n==='removexp'?Math.max(0,(Number(current.xp)||0)-amount):amount;
      const perLevel=Math.max(1,Number(c.levels.xpPerLevel)||500);c.levels.users[target.id]={xp:nextXp,level:Math.floor(nextXp/perLevel)};svc.save(i.guild.id,{levels:c.levels});
      return i.reply('✅ Updated '+target.username+': **'+fmt(nextXp)+' XP**, Level **'+Math.floor(nextXp/perLevel)+'**.');
    }
    if(n==='blacklist'){const id=i.options.getUser('user').id;if(!c.blacklist.includes(id))c.blacklist.push(id);svc.save(i.guild.id,{blacklist:c.blacklist});return i.reply('🚫 User blacklisted.');}
    if(n==='unblacklist'){const id=i.options.getUser('user').id;c.blacklist=c.blacklist.filter(x=>x!==id);svc.save(i.guild.id,{blacklist:c.blacklist});return i.reply('✅ User removed from blacklist.');}
    return false;
  }catch(e){console.error('[spidey SUITE]',n,e);if(i.replied||i.deferred)await i.editReply('❌ '+e.message).catch(()=>{});else await i.reply({content:'❌ '+e.message,ephemeral:true}).catch(()=>{});return true;}
}

async function handlePrefix(msg,ctx){
  if(!msg.guild||msg.author.bot)return false; const c=svc.get(msg.guild.id),p=c.prefix||'!';
  if(!msg.content.startsWith(p))return false; const a=msg.content.slice(p.length).trim().split(/\s+/),n=(a.shift()||'').toLowerCase(); if(!n)return false;
  if(c.blacklist?.includes(msg.author.id))return true;
  const reply=x=>msg.reply(x);
  const featureKey=featureForCommand(n);
  if(!featureIsOn(c,featureKey))return reply('That feature is currently disabled by this server.');
  try{
    if(n==='poll'){
      const cfg=c.polls||{};if(cfg.enabled===false)return reply('Polls are disabled in this server dashboard settings.');
      const raw=msg.content.slice(p.length+n.length).trim(),parts=raw.split('|'),question=String(parts.shift()||'').trim().slice(0,250),options=(parts.join('|')||'Yes,No').split(',').map(x=>x.trim()).filter(Boolean);
      const max=Math.min(20,Math.max(2,Number(cfg.maxOptions)||20));
      if(!question)return reply('Usage: '+p+'poll Question | Option 1, Option 2, Option 3');
      if(options.length<2||options.length>max||options.some(x=>x.length>80))return reply('Provide 2–'+max+' options, comma-separated, each 80 characters or fewer.');
      const pollId=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,7),duration=Math.max(0,Number(cfg.defaultDurationMinutes)||0);
      const poll={id:pollId,question,options,votes:{},guildId:msg.guild.id,channelId:null,messageId:null,createdAt:Date.now(),expiresAt:duration?Date.now()+duration*60000:null,anonymous:cfg.anonymous!==false,allowMultipleVotes:cfg.allowMultipleVotes===true,closed:false};
      const counts=()=>options.map((_,index)=>Object.values(poll.votes).reduce((sum,v)=>sum+(Array.isArray(v)?v.includes(index):v===index?1:0),0));
      const embed=()=>{const e=new EmbedBuilder().setColor(0x5865f2).setTitle('📊 '+question).setDescription(options.map((option,index)=>'**'+(index+1)+'. '+option+'**\n'+counts()[index]+' vote'+(counts()[index]===1?'':'s')).join('\n\n')).setFooter({text:'Poll ID: '+pollId+(poll.allowMultipleVotes?' · Multiple choices allowed':' · One choice per member')+(poll.anonymous?' · Anonymous results':'')}).setTimestamp(new Date(poll.createdAt));if(poll.expiresAt)e.addFields({name:'Closes',value:'<t:'+Math.floor(poll.expiresAt/1000)+':R>'});return e;};
      const rows=[];for(let start=0;start<options.length;start+=5){const row=new ActionRowBuilder();options.slice(start,start+5).forEach((option,offset)=>row.addComponents(new ButtonBuilder().setCustomId('pollvote:'+pollId+':'+(start+offset)).setLabel(option).setStyle(ButtonStyle.Primary)));rows.push(row);}
      try{let target=msg.channel;if(cfg.defaultChannelId){const ch=msg.guild.channels.cache.get(cfg.defaultChannelId)||await msg.guild.channels.fetch(cfg.defaultChannelId).catch(()=>null);if(ch?.isTextBased?.())target=ch;}const sent=await target.send({embeds:[embed()],components:rows});poll.channelId=target.id;poll.messageId=sent.id;svc.save(msg.guild.id,{polls:{...cfg,active:{...(cfg.active||{}),[pollId]:poll}}});return reply('Poll created: '+sent.url+' · Poll ID: '+pollId);}
      catch(err){console.error('[PREFIX POLL CREATE]',err.message);return reply('Could not create poll. Check bot channel permissions.');}
    }
    if(n==='deletepoll'){
      const cfg=c.polls||{},pollId=String(a.shift()||'').trim(),poll=cfg.active?.[pollId];if(!poll)return reply('No active poll found with that ID.');
      if(cfg.adminDelete!==false&&!msg.member?.permissions?.has(PermissionFlagsBits.Administrator))return reply('Administrator permission required to delete polls.');
      try{const ch=msg.guild.channels.cache.get(poll.channelId)||await msg.guild.channels.fetch(poll.channelId).catch(()=>null);const sent=ch?.messages?await ch.messages.fetch(poll.messageId).catch(()=>null):null;if(sent)await sent.delete();const active={...(cfg.active||{})};delete active[pollId];svc.save(msg.guild.id,{polls:{...cfg,active}});return reply('Poll '+pollId+' deleted.');}
      catch(err){console.error('[PREFIX POLL DELETE]',err.message);return reply('Could not delete poll. Check bot Manage Messages permission.');}
    }
    if(n==='ping')return reply('🏓 Pong! '+ctx.client.ws.ping+'ms');
    if(n==='help')return reply('📚 Prefix: '+['ping','profile','rank','balance','daily','work','beg','inventory','shop','buy','give','rob','crime','serverinfo','userinfo','avatar','8ball','rps','dice','coin','trivia','purge','slowmode','lock','unlock','warn','warnings','kick','ban','unban','softban','announce','say','poll','deletepoll','sticky','setprefix','automod','auditlog','welcome','autorole','verify','addxp','setxp','removexp','resetxp','stats','invites'].map(x=>p+x).join(', '));
    if(n==='profile')return reply({embeds:[profile({user:msg.author},msg.author,c)]});
    if(n==='rank'){const u=c.levels.users?.[msg.author.id]||{level:0,xp:0},per=Math.max(1,Number(c.levels.xpPerLevel)||500),progress=(Number(u.xp)||0)%per;return reply('🏆 Level '+u.level+' | Total XP '+fmt(u.xp)+' | Progress '+fmt(progress)+'/'+fmt(per)+' XP | '+fmt(per-progress)+' XP to next level.');}
    if(n==='stats'){const s=achievements.getStats(msg.guild.id,msg.author.id);return reply('📊 **Your server stats**\nMessages: **'+fmt(s.message_count)+'**\nEmojis used: **'+fmt(s.emoji_count)+'**');}
    if(n==='invites'){
      const sub=(a.shift()||'stats').toLowerCase(),target=msg.mentions.users.first()||msg.author;
      if(sub==='leaderboard'){
        const rows=inviteTracker.leaderboard(msg.guild.id,10);
        return reply('🏆 **Invite leaderboard**\n'+(rows.length?rows.map((x,index)=>(index+1)+'. <@'+x.userId+'> — **'+fmt(x.active)+'** active invites').join('\n'):'No invite data has been recorded yet.'));
      }
      if(['add','remove','reset'].includes(sub)){
        if(!msg.member?.permissions?.has(PermissionFlagsBits.Administrator))return reply('❌ Administrator permission required to edit invite totals.');
        if(!msg.mentions.users.first())return reply('Usage: '+p+'invites '+sub+' @member'+(sub==='reset'?'':' amount'));
        const amount=Number(a[a.length-1]||0);
        if(sub!=='reset'&&(!Number.isInteger(amount)||amount<1))return reply('Enter a positive whole-number invite amount.');
        inviteTracker.adjust(msg.guild.id,target.id,sub==='reset'?'reset':sub,amount);
        return reply('✅ Updated invite totals for '+target.username+'.');
      }
      const stats=inviteTracker.getStats(msg.guild.id,target.id);
      return reply('📨 **'+target.username+' invite stats**\nSuccessful joins: **'+fmt(stats.joins)+'**\nMembers left: **'+fmt(stats.leaves)+'**\nActive invites: **'+fmt(stats.active)+'**');
    }
    if(['addxp','setxp','removexp','resetxp'].includes(n)){
      if(!msg.member?.permissions?.has(PermissionFlagsBits.Administrator))return reply('❌ Administrator permission required to edit XP.');
      const target=msg.mentions.users.first();if(!target)return reply('Usage: '+p+n+' @member'+(n==='resetxp'?'':' amount'));
      c.levels.users=c.levels.users||{};const current=c.levels.users[target.id]||{xp:0,level:0};let nextXp=0;
      if(n==='resetxp')nextXp=0;else{const amount=Number(a[1]);if(!Number.isInteger(amount)||amount<0||(n!=='setxp'&&amount===0))return reply('❌ Enter a valid whole-number XP amount.');nextXp=n==='addxp'?Math.max(0,Number(current.xp)||0)+amount:n==='removexp'?Math.max(0,(Number(current.xp)||0)-amount):amount;}
      const per=Math.max(1,Number(c.levels.xpPerLevel)||500);c.levels.users[target.id]={xp:nextXp,level:Math.floor(nextXp/per)};svc.save(msg.guild.id,{levels:c.levels});return reply('✅ Updated '+target.username+': '+fmt(nextXp)+' total XP, Level '+Math.floor(nextXp/per)+'.');
    }
    if(n==='balance'){const m=svc.balance(msg.guild.id,msg.author.id);return reply('💰 Cash: '+currencyText(msg.guild.id,c.economy,m.cash)+' | Bank: '+currencyText(msg.guild.id,c.economy,m.bank));}
    if(n==='daily'){const e=c.economy,m=svc.balance(msg.guild.id,msg.author.id);if(Date.now()-m.daily<86400000)return reply('⏳ Daily cooldown active.');m.cash+=e.daily||100;m.daily=Date.now();svc.save(msg.guild.id,{economy:e});return reply('💰 Daily claimed: '+currencyText(msg.guild.id,e,e.daily||100)+'.');}
    if(n==='work'||n==='beg'){let e=c.economy,m=svc.balance(msg.guild.id,msg.author.id),now=Date.now();if(n==='work'){const latestConfig=svc.get(msg.guild.id);e=latestConfig.economy||{};m=e.users?.[msg.author.id]||m;if(e.enabled===false)return reply('The economy is disabled for this server.');const tier=subscriptionManager.getGuildPlanPolicy(msg.guild.id).tier,cooldown=workCooldownMs(tier,e),last=Number(m.work)||0;if(last>0&&now-last<cooldown)return reply(workCooldownReply(last,cooldown));const min=Math.max(0,Number(e.workMin)||20),max=Math.max(min,Number(e.workMax)||60),x=min+Math.floor(Math.random()*(max-min+1));m.cash+=x;m.work=now;e.users=e.users||{};e.users[msg.author.id]=m;svc.save(msg.guild.id,{economy:e});return reply('💼 You worked and earned **'+currencyText(msg.guild.id,e,x)+'**. Next work available <t:'+Math.ceil((now+cooldown)/1000)+':R>.');}const x=5+Math.floor(Math.random()*26);m.cash+=x;svc.save(msg.guild.id,{economy:e});return reply('🙏 You received '+currencyText(msg.guild.id,e,x)+'.');}
    if(n==='inventory')return reply('🎒 '+((svc.balance(msg.guild.id,msg.author.id).inventory||[]).join(', ')||'Empty'));
    if(n==='shop')return reply((c.economy.shop||[]).map(x=>x.name+': '+x.price).join('\n')||'Shop is empty.');
    if(n==='buy'){const e=c.economy,m=svc.balance(msg.guild.id,msg.author.id),it=(e.shop||[]).find(x=>x.name.toLowerCase()===a.join(' ').toLowerCase());if(!it)return reply('❌ Item not found.');if(m.cash<it.price)return reply('❌ Not enough cash.');m.cash-=it.price;m.inventory.push(it.name);svc.save(msg.guild.id,{economy:e});return reply('🛒 Bought '+it.name+'.');}
    if(n==='give'){const to=msg.mentions.users.first(),x=Number(a[1]),m=svc.balance(msg.guild.id,msg.author.id);if(!to||!x||m.cash<x)return reply('Usage: '+p+'give @user amount');const t=svc.balance(msg.guild.id,to.id);m.cash-=x;t.cash+=x;svc.save(msg.guild.id,{economy:c.economy});return reply('💸 Sent '+x+' coins.');}
    if(n==='rob'||n==='crime'){const m=svc.balance(msg.guild.id,msg.author.id),x=10+Math.floor(Math.random()*91);if(Math.random()<.55)m.cash+=x;else m.cash=Math.max(0,m.cash-Math.ceil(x/2));svc.save(msg.guild.id,{economy:c.economy});return reply('🎲 Economy action complete.');}
    if(n==='serverinfo')return reply('🏠 '+msg.guild.name+' | Members '+msg.guild.memberCount+' | Channels '+msg.guild.channels.cache.size+' | Roles '+msg.guild.roles.cache.size);
    if(n==='userinfo'){const m=msg.mentions.members.first()||msg.member;return reply('👤 '+m.user.tag+' | '+m.id+' | Joined '+(m.joinedAt?.toISOString()||'unknown'));}
    if(n==='avatar'){const u=msg.mentions.users.first()||msg.author;return reply(u.displayAvatarURL({size:1024,dynamic:true}));}
    if(n==='8ball')return reply(['Yes.','No.','Maybe.','Definitely.','Ask again later.'][Math.floor(Math.random()*5)]);
    if(n==='rps'){const c2=['rock','paper','scissors'],x=a[0]?.toLowerCase(),b=c2[Math.floor(Math.random()*3)];if(!c2.includes(x))return reply('Usage: '+p+'rps rock|paper|scissors');return reply('You '+x+' | Me '+b);}
    if(n==='dice')return reply('🎲 '+(1+Math.floor(Math.random()*6)));
    if(n==='coin')return reply('🪙 '+(Math.random()<.5?'Heads':'Tails'));
    if(n==='trivia')return reply('🧠 Trivia: What is the capital of France? Answer: Paris.');
    if(n==='purge'){if(!msg.member.permissions.has(PermissionFlagsBits.ManageMessages))return reply('❌ Permission denied.');const d=await msg.channel.bulkDelete(Math.min(100,Math.max(1,Number(a[0])||1)),true);return reply('🧹 Deleted '+d.size+' messages.');}
    if(n==='slowmode'){if(!msg.member.permissions.has(PermissionFlagsBits.ManageChannels))return reply('❌ Permission denied.');await msg.channel.setRateLimitPerUser(Math.min(21600,Math.max(0,Number(a[0])||0)));return reply('🐢 Slowmode updated.');}
    if(n==='lock'||n==='unlock'){if(!msg.member.permissions.has(PermissionFlagsBits.ManageChannels))return reply('❌ Permission denied.');await msg.channel.permissionOverwrites.edit(msg.guild.roles.everyone,{SendMessages:n==='unlock'?null:false});return reply(n==='lock'?'🔒 Locked.':'🔓 Unlocked.');}
    if(n==='say'){if(!msg.member.permissions.has(PermissionFlagsBits.ManageMessages))return reply('❌ Permission denied.');await msg.channel.send(a.join(' '));return reply('Sent.');}
    if(n==='announce'){if(!msg.member.permissions.has(PermissionFlagsBits.Administrator))return reply('❌ Permission denied.');await msg.channel.send({embeds:[new EmbedBuilder().setColor(0x6d3df5).setTitle('Announcement').setDescription(a.join(' ')).setTimestamp()]});return reply('📣 Sent.');}
    if(n==='setprefix'){if(!msg.member.permissions.has(PermissionFlagsBits.Administrator))return reply('❌ Permission denied.');c.prefix=a[0]||'!';svc.save(msg.guild.id,{prefix:c.prefix});return reply('Prefix set to '+c.prefix);}
    if(n==='automod'){if(!msg.member.permissions.has(PermissionFlagsBits.Administrator))return reply('❌ Permission denied.');c.automod.enabled=a[0]!=='off';svc.save(msg.guild.id,{automod:c.automod});return reply('AutoMod '+(c.automod.enabled?'on':'off'));}
    if(n==='auditlog'){if(!msg.member.permissions.has(PermissionFlagsBits.Administrator))return reply('❌ Permission denied.');const ch=msg.mentions.channels.first();if(!ch)return reply('Mention a channel.');c.audit={enabled:true,channelId:ch.id};svc.save(msg.guild.id,{audit:c.audit});return reply('Audit logging enabled.');}
    if(n==='welcome'||n==='goodbye'){if(!msg.member.permissions.has(PermissionFlagsBits.Administrator))return reply('❌ Permission denied.');const kind=n,cap=kind[0].toUpperCase()+kind.slice(1),current=await serverMessages.getConfig(msg.guild.id);if(a[0]?.toLowerCase()==='off'){current['enable'+cap]=false;await serverMessages.setConfig(msg.guild.id,current);return reply(kind+' messages disabled.');}const channel=msg.mentions.channels.first();if(channel)current[kind+'Channel']=channel.id;const message=msg.content.slice((c.prefix||'!').length+kind.length).replace(channel?.toString()||'','').trim();if(message){current[kind+'Message']=message;current[kind+'Embed']=null;current[kind+'Type']='text';}current['enable'+cap]=true;await serverMessages.setConfig(msg.guild.id,current);return reply(kind+' settings saved.');}if(n==='autorole'){if(!msg.member.permissions.has(PermissionFlagsBits.Administrator))return reply('❌ Permission denied.');const r=msg.mentions.roles.first();c.autorole.enabled=true;c.autorole.roleId=r?.id||null;svc.save(msg.guild.id,{autorole:c.autorole});return reply('Autorole saved.');}
    if(n==='verify'){if(!msg.member.permissions.has(PermissionFlagsBits.Administrator))return reply('❌ Permission denied.');const r=msg.mentions.roles.first();if(!r)return reply('Mention a role.');c.verification={roleId:r.id};svc.save(msg.guild.id,{verification:c.verification});return reply('Verification role saved.');}
    if(n==='sticky'){if(!msg.member.permissions.has(PermissionFlagsBits.Administrator))return reply('❌ Permission denied.');c.sticky[msg.channel.id]=a.join(' ');svc.save(msg.guild.id,{sticky:c.sticky});return reply('Sticky saved.');}
    if(n==='warn'||n==='warnings'||n==='clearwarnings'||n==='kick'||n==='ban'||n==='unban'||n==='softban'){
      if(!msg.member.permissions.has(PermissionFlagsBits.ModerateMembers)&&!msg.member.permissions.has(PermissionFlagsBits.KickMembers)&&!msg.member.permissions.has(PermissionFlagsBits.BanMembers))return reply('❌ Permission denied.');
      const m=msg.mentions.members.first();
      if(n==='warn'){if(!m)return reply('Mention a member.');return reply('⚠️ Warning added. Total: '+svc.addWarning(msg.guild.id,m.id,{reason:a.slice(1).join(' ')||'No reason',by:msg.author.id,at:Date.now()}).length);}
      if(n==='warnings'){if(!m)return reply('Mention a member.');return reply(svc.getWarnings(msg.guild.id,m.id).map((x,i)=>(i+1)+'. '+x.reason).join('\n')||'No warnings.');}
      if(n==='clearwarnings'){if(!m)return reply('Mention a member.');const z=svc.get(msg.guild.id);z.warnings[m.id]=[];svc.save(msg.guild.id,{warnings:z.warnings});return reply('Warnings cleared.');}
      if(n==='kick'){if(!m?.kickable)return reply('Cannot kick.');await m.kick(a.slice(1).join(' ')||'SPIDEY BOT');return reply('👢 Kicked.');}
      if(n==='ban'){if(!m?.bannable)return reply('Cannot ban.');await m.ban({reason:a.slice(1).join(' ')||'SPIDEY BOT'});return reply('🔨 Banned.');}
      if(n==='unban'){await msg.guild.bans.remove(a[0]);return reply('✅ Unbanned.');}
      if(n==='softban'){if(!m?.bannable)return reply('Cannot softban.');await m.ban({reason:'Softban'});await msg.guild.bans.remove(m.id);return reply('✅ Softbanned.');}
    }
    return false;
  }catch(e){console.error('[spidey PREFIX]',n,e);return reply('❌ '+e.message);}
}

const autoModRate=new Map(),autoModRepeat=new Map();
const BUILTIN_TERMS={
 profanity:['fuck','shit','bitch','asshole','bastard','motherfucker'],
 slurs:['nigger','faggot','kike','chink','spic'],
 sexual:['porn','hentai','blowjob','onlyfans','dickpic','cumshot']
};
const normalizeText=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
function automodTerms(c){
 const a=c.automod||{},terms=[...(Array.isArray(a.words)?a.words:[])];
 if(a.presetProfanity!==false)terms.push(...BUILTIN_TERMS.profanity);
 if(a.presetSlurs)terms.push(...BUILTIN_TERMS.slurs);
 if(a.presetSexual)terms.push(...BUILTIN_TERMS.sexual);
 for(const rule of (Array.isArray(a.customRules)?a.customRules:[]))if(Array.isArray(rule.terms))terms.push(...rule.terms);
 return [...new Set(terms.map(normalizeText).filter(Boolean))];
}
function findAutoModTerm(text,c){
 const hay=' '+normalizeText(text)+' ';
 return automodTerms(c).find(term=>hay.includes(' '+term+' '))||null;
}
async function sendAutoModAlert(guild,c,details){
 const a=c.automod||{};if(a.alertStaff===false||!a.logChannelId)return;
 try{const channel=guild.channels.cache.get(a.logChannelId)||await guild.channels.fetch(a.logChannelId).catch(()=>null);if(!channel?.send)return;
 await channel.send({embeds:[new EmbedBuilder().setColor(0xd94f70).setTitle('🛡️ AutoMod alert').setDescription(details.slice(0,3900)).setTimestamp()]});
 }catch(e){console.error('[AUTOMOD ALERT]',e.message);}
}
async function handleAutoModViolation(msg,c,reason){
 const a=c.automod||{},action=a.action||'delete';
 if(action!=='alert')await msg.delete().catch(()=>{});
 if(action==='timeout'&&msg.member?.moderatable){
  const minutes=Math.max(1,Math.min(40320,Number(a.timeoutMinutes)||10));
  await msg.member.timeout(minutes*60000,'SPIDEY BOT AutoMod: '+reason).catch(e=>console.error('[AUTOMOD TIMEOUT]',e.message));
 }
 if(a.notifyUser!==false&&action!=='alert')await msg.author.send('Your message in **'+msg.guild.name+'** was removed by AutoMod. Reason: '+reason+'.').catch(()=>{});
 await sendAutoModAlert(msg.guild,c,'**Member:** '+msg.author.tag+' ('+msg.author.id+')\\n**Channel:** <#'+msg.channel.id+'>\\n**Reason:** '+reason+'\\n**Action:** '+action+'\\n**Message:** '+String(msg.content||'[no text]').slice(0,900));
}
async function screenAutoModMember(member,c,source){
 const a=c.automod||{};if(!featureIsOn(c,'automod')||a.enabled===false)return;
 const checks=[];
 if(a.screenUsername!==false)checks.push(['username',member.user.username]);
 if(a.screenNickname!==false&&member.nickname)checks.push(['server nickname',member.nickname]);
 const match=checks.map(([label,value])=>({label,term:findAutoModTerm(value,c)})).find(x=>x.term);
 if(!match)return;
 if(a.screenActionTimeout&&member.moderatable)await member.timeout(Math.max(1,Math.min(40320,Number(a.timeoutMinutes)||10))*60000,'SPIDEY BOT AutoMod: prohibited profile term').catch(()=>{});
 await sendAutoModAlert(member.guild,c,'**Member:** '+member.user.tag+' ('+member.id+')\\n**Profile field:** '+match.label+'\\n**Detected term:** '+match.term+'\\n**Event:** '+source+'\\n**Action:** '+(a.screenActionTimeout?'timeout attempted':'alert only'));
}


async function writeAuditEvent(guild,entry,eventKey){
 try{
  const c=svc.get(guild.id),a=c.audit||{},settings=a.events||{};
  if(a.enabled!==true||settings[eventKey]===false)return;
  const ignored=Array.isArray(a.ignoreChannelIds)?a.ignoreChannelIds:[];
  if(entry.channelId&&ignored.includes(entry.channelId))return;
  const enriched={id:Date.now().toString(36)+Math.random().toString(36).slice(2,7),time:new Date().toISOString(),...entry};
  const entries=[enriched,...(Array.isArray(a.entries)?a.entries:[])].slice(0,100);
  svc.save(guild.id,{audit:{...a,entries}});
  if(!a.channelId)return;
  const channel=guild.channels.cache.get(a.channelId)||await guild.channels.fetch(a.channelId).catch(()=>null);
  if(!channel?.send)return;
  const embed=new EmbedBuilder().setColor(enriched.color||0x5865f2).setTitle(('Audit · '+(enriched.title||'Server event')).slice(0,256)).setDescription(String(enriched.description||'No additional details').slice(0,3900)).addFields(
   {name:'When',value:enriched.time,inline:true},
   {name:'Actor',value:String(enriched.actor||'Unknown / unavailable').slice(0,1024),inline:true},
   {name:'Target',value:String(enriched.target||'Not applicable').slice(0,1024),inline:true}
  ).setTimestamp(new Date(enriched.time));
  if(enriched.channel)embed.addFields({name:'Channel',value:String(enriched.channel).slice(0,1024),inline:true});
  await channel.send({embeds:[embed]});
 }catch(e){console.error('[AUDIT LOG]',e.message);}
}
const auditActor=async(guild,type,targetId)=>{
 try{const logs=await guild.fetchAuditLogs({type,limit:5});const now=Date.now();const entry=logs.entries.find(x=>(!targetId||x.target?.id===targetId)&&now-x.createdTimestamp<15000);return entry?.executor?.tag||entry?.executor?.username||null;}catch{return null;}
};

function registerSpideyHandlers(client){
  if(!registerSpideyHandlers.ticTacToeListener){
    registerSpideyHandlers.ticTacToeListener=true;
    client.on('interactionCreate',async interaction=>{
      if(!interaction.isButton?.()||!interaction.customId?.startsWith('spidey_ttt:'))return;
      const [,gameId,rawIndex]=interaction.customId.split(':'),game=ticTacToeGames.get(gameId),index=Number(rawIndex);
      if(!game||game.ended){await interaction.reply({content:'This game has ended or expired.',ephemeral:true}).catch(()=>{});return;}
      if(interaction.user.id!==game.challengerId&&interaction.user.id!==game.opponentId){await interaction.reply({content:'You are not a player in this game.',ephemeral:true}).catch(()=>{});return;}
      if(interaction.user.id!==game.turn){await interaction.reply({content:'It is not your turn.',ephemeral:true}).catch(()=>{});return;}
      if(!Number.isInteger(index)||index<0||index>8||game.board[index]){await interaction.reply({content:'That square is unavailable.',ephemeral:true}).catch(()=>{});return;}
      game.board[index]=interaction.user.id===game.challengerId?'X':'O';
      const wins=[[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
      const winner=wins.find(line=>line.every(pos=>game.board[pos]===game.board[line[0]]));
      if(winner||game.board.every(Boolean))game.ended=true;
      else game.turn=game.turn===game.challengerId?game.opponentId:game.challengerId;
      const rows=[];
      for(let r=0;r<3;r++){const row=new ActionRowBuilder();for(let col=0;col<3;col++){const pos=r*3+col,mark=game.board[pos];row.addComponents(new ButtonBuilder().setCustomId('spidey_ttt:'+gameId+':'+pos).setLabel(mark==='X'?'❌':mark==='O'?'⭕':'·').setStyle(mark==='X'?ButtonStyle.Danger:mark==='O'?ButtonStyle.Primary:ButtonStyle.Secondary).setDisabled(Boolean(mark)||game.ended));}rows.push(row);}
      const outcome=winner?'🏆 Winner: <@'+interaction.user.id+'>':game.ended?'🤝 Draw!':'Turn: <@'+game.turn+'>';
      await interaction.update({content:'🎮 Tic-tac-toe: <@'+game.challengerId+'> (❌) vs <@'+game.opponentId+'> (⭕)\\n'+outcome,components:rows,allowedMentions:{users:[game.challengerId,game.opponentId]}});
      if(game.ended)setTimeout(()=>ticTacToeGames.delete(gameId),10*60*1000).unref?.();
    });
  }
  if(!registerSpideyHandlers.commandLoggingListener){
    registerSpideyHandlers.commandLoggingListener=true;
    client.on('interactionCreate',async interaction=>{
      if(!interaction.isChatInputCommand?.()||!interaction.guild)return;
      try{
        const cfg=svc.get(interaction.guild.id);
        if(cfg.commandLogging!==true)return;
        const channelId=cfg.audit?.channelId||cfg.commandLogChannelId;
        if(!channelId)return;
        const target=interaction.guild.channels.cache.get(String(channelId))||await interaction.guild.channels.fetch(String(channelId)).catch(()=>null);
        if(!target?.isTextBased())return;
        const pathName=[interaction.commandName,interaction.options.getSubcommandGroup(false),interaction.options.getSubcommand(false)].filter(Boolean).join(' ');
        await target.send({embeds:[new EmbedBuilder().setColor(0x5865f2).setTitle('Slash command used').addFields({name:'Command',value:'/'+pathName,inline:true},{name:'User',value:interaction.user.toString(),inline:true},{name:'Channel',value:interaction.channel?.toString()||'Unknown',inline:true}).setTimestamp()],allowedMentions:{parse:[]}});
      }catch(error){console.warn('[COMMAND LOGGING]',error.message);}
    });
  }
  if(!registerSpideyHandlers.lotterySweep){
    registerSpideyHandlers.lotterySweep=setInterval(async()=>{
      for(const guild of client.guilds.cache.values()){
        try{
          const cfg=svc.get(guild.id),lottery={...(cfg.lottery||{}),tickets:{...((cfg.lottery||{}).tickets||{})}};
          if(!Number(lottery.drawAt)||Date.now()<Number(lottery.drawAt))continue;
          const entries=Object.entries(lottery.tickets).filter(([,count])=>Number(count)>0);
          const total=entries.reduce((sum,[,count])=>sum+Number(count),0);
          let winnerId=null;
          if(total>0){
            let pick=Math.floor(Math.random()*total);
            for(const [userId,count] of entries){pick-=Number(count);if(pick<0){winnerId=userId;break;}}
            const economy=cfg.economy;economy.users=economy.users||{};
            const winner=economy.users[winnerId]||(economy.users[winnerId]={cash:0,bank:0,daily:0,work:0,inventory:[],pet:null});
            winner.cash=(Number(winner.cash)||0)+total*100;
          }
          lottery.lastDrawAt=Date.now();lottery.lastWinnerId=winnerId;lottery.lastPrize=total*100;
          lottery.tickets={};lottery.drawAt=Date.now()+86400000;
          svc.save(guild.id,{economy:cfg.economy,lottery});
          const channel=lottery.channelId?(guild.channels.cache.get(lottery.channelId)||await guild.channels.fetch(lottery.channelId).catch(()=>null)):null;
          if(channel?.isTextBased())await channel.send(winnerId?'🎟️ Lottery draw complete! Winner: <@'+winnerId+'> — **'+fmt(total*100)+' coins**. Next draw <t:'+Math.floor(lottery.drawAt/1000)+':R>.':'🎟️ Lottery draw complete with no tickets sold. The next draw is <t:'+Math.floor(lottery.drawAt/1000)+':R>.');
        }catch(error){console.error('[LOTTERY SWEEP]',error.message);}
      }
    },15000);
    registerSpideyHandlers.lotterySweep.unref?.();
  }
  if(!registerSpideyHandlers.giveawaySweep){
    registerSpideyHandlers.giveawaySweep=setInterval(async()=>{
      for(const guild of client.guilds.cache.values()){
        try{
          for(const giveaway of giveaways.getActive(guild.id)){
            const created=Date.parse(giveaway.createdAt),duration=Math.max(1,Number(giveaway.duration)||60)*60000;
            if(!Number.isFinite(created)||Date.now()<created+duration)continue;
            const ended=giveaways.endGiveaway(guild.id,giveaway.id);
            if(!ended)continue;
            const channel=guild.channels.cache.get(ended.channelId);
            if(channel?.isTextBased()){
              const winners=ended.winnerIds?.length?ended.winnerIds.map(id=>'<@'+id+'>').join(', '):'No eligible entries.';
              await channel.send({content:'🎉 Giveaway ended: **'+ended.prize+'**. Winner(s): '+winners,allowedMentions:{parse:[]}});
              const msg=ended.messageId?await channel.messages.fetch(ended.messageId).catch(()=>null):null;
              if(msg)await msg.edit({components:[]}).catch(()=>{});
            }
          }
        }catch(error){console.error('[GIVEAWAY SWEEP]',error.message);}
      }
    },15000);
    registerSpideyHandlers.giveawaySweep.unref?.();
  }
  client.on('interactionCreate',async interaction=>{
    if(!interaction.isButton?.()||!interaction.customId?.startsWith('spidey_giveaway_enter:')||!interaction.guild)return;
    const id=interaction.customId.slice('spidey_giveaway_enter:'.length);
    const giveaway=giveaways.addEntry(interaction.guild.id,id,interaction.user.id);
    if(!giveaway){await interaction.reply({content:'This giveaway is no longer active.',ephemeral:true}).catch(()=>{});return;}
    await interaction.reply({content:'You are entered in **'+giveaway.prize+'**. Good luck!',ephemeral:true}).catch(()=>{});
  });
  if(!registerSpideyHandlers.reminderSweep){
    registerSpideyHandlers.reminderSweep=setInterval(async()=>{
      for(const guild of client.guilds.cache.values()){
        try{
          const cfg=svc.get(guild.id),items=Array.isArray(cfg.reminders)?cfg.reminders:[];
          const due=items.filter(item=>Number(item.dueAt)<=Date.now()),remaining=items.filter(item=>Number(item.dueAt)>Date.now());
          if(!due.length)continue;
          svc.save(guild.id,{reminders:remaining});
          for(const item of due){
            try{const user=await client.users.fetch(String(item.userId));await user.send('⏰ **Reminder:** '+String(item.task||'').slice(0,1800));}
            catch(error){console.warn('[REMINDER DELIVERY] Could not DM reminder owner:',error.message);}
          }
        }catch(error){console.error('[REMINDER SWEEP]',error.message);}
      }
    },15000);
    registerSpideyHandlers.reminderSweep.unref?.();
  }
  ticketRuntime.register(client);
  client.on('interactionCreate',async interaction=>{
    if(!interaction.isButton?.()||!interaction.customId?.startsWith('pollvote:')||!interaction.guild)return;
    const [,pollId,rawIndex]=interaction.customId.split(':'),optionIndex=Number(rawIndex);
    try{
      const cfg=svc.get(interaction.guild.id),pollCfg=cfg.polls||{},poll=pollCfg.active?.[pollId];
      if(!poll||poll.closed){await interaction.reply({content:'This poll is no longer active.',ephemeral:true});return;}
      if(poll.expiresAt&&Date.now()>=poll.expiresAt){await interaction.reply({content:'This poll has expired.',ephemeral:true});return;}
      if(!Number.isInteger(optionIndex)||optionIndex<0||optionIndex>=poll.options.length){await interaction.reply({content:'That poll option is invalid.',ephemeral:true});return;}
      const voter=interaction.user.id,old=poll.votes?.[voter];
      if(poll.allowMultipleVotes){const selected=Array.isArray(old)?old.slice():old===undefined?[]:[old];const next=selected.includes(optionIndex)?selected.filter(x=>x!==optionIndex):[...selected,optionIndex];if(next.length)poll.votes[voter]=next;else delete poll.votes[voter];}
      else {if(old===optionIndex)delete poll.votes[voter];else poll.votes[voter]=optionIndex;}
      const counts=poll.options.map((_,index)=>Object.values(poll.votes||{}).reduce((sum,v)=>sum+(Array.isArray(v)?v.includes(index):v===index?1:0),0));
      const embed=new EmbedBuilder().setColor(0x5865f2).setTitle('📊 '+poll.question).setDescription(poll.options.map((option,index)=>'**'+(index+1)+'. '+option+'**\n'+counts[index]+' vote'+(counts[index]===1?'':'s')).join('\n\n')).setFooter({text:'Poll ID: '+pollId+(poll.allowMultipleVotes?' · Multiple choices allowed':' · One choice per member')+(poll.anonymous?' · Anonymous results':'')}).setTimestamp(new Date(poll.createdAt||Date.now()));
      if(poll.expiresAt)embed.addFields({name:'Closes',value:'<t:'+Math.floor(poll.expiresAt/1000)+':R>'});
      const rows=[];for(let start=0;start<poll.options.length;start+=5){const row=new ActionRowBuilder();poll.options.slice(start,start+5).forEach((option,offset)=>row.addComponents(new ButtonBuilder().setCustomId('pollvote:'+pollId+':'+(start+offset)).setLabel(option).setStyle(ButtonStyle.Primary).setDisabled(!!poll.closed)));rows.push(row);}
      svc.save(interaction.guild.id,{polls:{...pollCfg,active:{...(pollCfg.active||{}),[pollId]:poll}}});
      await interaction.update({embeds:[embed],components:rows});
    }catch(err){console.error('[POLL VOTE]',err.message);if(!interaction.replied&&!interaction.deferred)await interaction.reply({content:'Could not record your vote. Please try again.',ephemeral:true}).catch(()=>{});}
  });
  inviteTracker.initialize(client,svc);
  client.on('messageDelete',async msg=>{
   try{if(!msg.guild)return;const content=msg.content||msg.embeds?.map(e=>e.description||'').join(' ')||'[Content unavailable — message was not cached]';await writeAuditEvent(msg.guild,{type:'messageDelete',title:'Message deleted',description:content.slice(0,1800),actor:await auditActor(msg.guild, 'MessageDelete',msg.author?.id),target:msg.author?.tag||'Unknown',channel:'#'+(msg.channel?.name||'unknown'),channelId:msg.channel?.id,color:0xe74c3c},'messageDelete');}catch(e){console.error('[AUDIT MESSAGE DELETE]',e.message);}
  });
  client.on('messageUpdate',async(oldMsg,newMsg)=>{
   try{if(!newMsg.guild)return;const before=oldMsg.content,after=newMsg.content;if(before===after)return;await writeAuditEvent(newMsg.guild,{type:'messageUpdate',title:'Message edited',description:'**Before:** '+String(before||'[Unavailable]').slice(0,850)+'\n**After:** '+String(after||'[Empty]').slice(0,850),actor:newMsg.author?.tag||'Author',target:newMsg.author?.tag||'Unknown',channel:'#'+(newMsg.channel?.name||'unknown'),channelId:newMsg.channel?.id,color:0xe67e22},'messageUpdate');}catch(e){console.error('[AUDIT MESSAGE UPDATE]',e.message);}
  });
  client.on('messageDeleteBulk',async(messages,channel)=>{
   try{const guild=channel.guild;if(!guild)return;await writeAuditEvent(guild,{type:'messageDeleteBulk',title:'Bulk messages deleted',description:messages.size+' messages deleted in #'+channel.name,actor:await auditActor(guild,'MessageBulkDelete'),target:messages.size+' messages',channel:'#'+channel.name,channelId:channel.id,color:0xe74c3c},'messageDeleteBulk');}catch(e){console.error('[AUDIT BULK DELETE]',e.message);}
  });
  client.on('guildMemberAdd',member=>writeAuditEvent(member.guild,{type:'memberJoin',title:'Member joined',description:member.user.tag+' joined the server.',target:member.user.tag,color:0x2ecc71},'memberJoin'));
  client.on('guildMemberRemove',member=>writeAuditEvent(member.guild,{type:'memberLeave',title:'Member left',description:(member.user?.tag||member.id)+' left the server.',target:member.user?.tag||member.id,color:0xe67e22},'memberLeave'));
  client.on('guildMemberUpdate',async(oldMember,newMember)=>{
   try{const changes=[];if(oldMember.nickname!==newMember.nickname)changes.push('Nickname: '+(oldMember.nickname||oldMember.user.username)+' → '+(newMember.nickname||newMember.user.username));const before=oldMember.roles.cache.map(r=>r.id).filter(id=>id!==newMember.guild.id),after=newMember.roles.cache.map(r=>r.id).filter(id=>id!==newMember.guild.id);if(JSON.stringify(before.sort())!==JSON.stringify(after.sort()))changes.push('Roles updated');if(oldMember.user.username!==newMember.user.username)changes.push('Username: '+oldMember.user.username+' → '+newMember.user.username);if(changes.length)await writeAuditEvent(newMember.guild,{type:'memberUpdate',title:'Member profile or roles changed',description:changes.join('\n'),actor:await auditActor(newMember.guild,'MemberUpdate',newMember.id),target:newMember.user.tag,color:0xe67e22},'memberUpdate');}catch(e){console.error('[AUDIT MEMBER UPDATE]',e.message);}
  });
  client.on('guildBanAdd',async ban=>writeAuditEvent(ban.guild,{type:'ban',title:'Member banned',description:'A member was banned from the server.',actor:await auditActor(ban.guild,'MemberBanAdd',ban.user.id),target:ban.user.tag,color:0xe74c3c},'bans'));
  client.on('guildBanRemove',async ban=>writeAuditEvent(ban.guild,{type:'unban',title:'Member unbanned',description:'A member was unbanned from the server.',actor:await auditActor(ban.guild,'MemberBanRemove',ban.user.id),target:ban.user.tag,color:0x2ecc71},'bans'));
  client.on('voiceStateUpdate',async(oldState,newState)=>{
   try{const oldId=oldState.channelId,newId=newState.channelId;if(oldId===newId&&oldState.serverMute===newState.serverMute&&oldState.serverDeaf===newState.serverDeaf)return;const action=!oldId&&newId?'joined voice':oldId&&!newId?'left voice':'voice state changed';await writeAuditEvent(newState.guild,{type:'voice',title:'Voice activity',description:(newState.member?.user?.tag||newState.id)+' '+action+'.'+(oldId!==newId?' '+(oldState.channel?.name||'No channel')+' → '+(newState.channel?.name||'No channel'):''),target:newState.member?.user?.tag||newState.id,channel:newState.channel?.name||oldState.channel?.name||'Voice',color:0x5865f2},'voice');}catch(e){console.error('[AUDIT VOICE]',e.message);}
  });
  for(const [event,action] of [['channelCreate','created'],['channelDelete','deleted']])client.on(event,channel=>{if(channel.guild)writeAuditEvent(channel.guild,{type:'channels',title:'Channel '+action,description:'#'+channel.name+' ('+channel.id+') was '+action+'.',target:channel.name,color:0x5865f2},'channels');});
  client.on('channelUpdate',(oldChannel,newChannel)=>{if(newChannel.guild)writeAuditEvent(newChannel.guild,{type:'channels',title:'Channel updated',description:oldChannel.name+' → '+newChannel.name+' ('+newChannel.id+')',target:newChannel.name,color:0xe67e22},'channels');});
  for(const [event,action] of [['roleCreate','created'],['roleDelete','deleted']])client.on(event,role=>writeAuditEvent(role.guild,{type:'roles',title:'Role '+action,description:'@'+role.name+' ('+role.id+') was '+action+'.',target:role.name,color:0x5865f2},'roles'));
  client.on('roleUpdate',(oldRole,newRole)=>writeAuditEvent(newRole.guild,{type:'roles',title:'Role updated',description:'@'+oldRole.name+' → @'+newRole.name+' ('+newRole.id+')',target:newRole.name,color:0xe67e22},'roles'));
  client.on('guildUpdate',(oldGuild,newGuild)=>{if(oldGuild.name!==newGuild.name||oldGuild.icon!==newGuild.icon)writeAuditEvent(newGuild,{type:'guild',title:'Server updated',description:'Server settings or identity changed: '+oldGuild.name+' → '+newGuild.name+'.',target:newGuild.name,color:0xe67e22},'guild');});

  client.on('guildMemberAdd',async member=>{
    // Welcome delivery is owned by server-messages.handler.cjs. Keep autorole
    // here, but do not send a second welcome from the command-suite listener.
    const c=svc.get(member.guild.id);
    if(!featureIsOn(c,'welcome'))return;
    if(c.autorole.enabled&&c.autorole.roleId){
      try{const role=member.guild.roles.cache.get(c.autorole.roleId)||await member.guild.roles.fetch(c.autorole.roleId).catch(()=>null);if(role&&!member.roles.cache.has(role.id))await member.roles.add(role,'Configured automatic welcome role');}
      catch(e){console.error('[spidey AUTOROLE]',e.message);}
    }
  });
  client.on('messageCreate',async msg=>{
    try{
      if(!msg.guild||msg.author.bot)return;
      const c=svc.get(msg.guild.id),a=c.automod||{};
      try{await achievements.trackMessage(msg,{...(c.achievements||{}),enabled:c.plugins?.achievements!==false&&(c.achievements?.enabled!==false)});}catch(err){console.error('[ACHIEVEMENTS TRACKER]',err.message);}
      if(featureIsOn(c,'automod')&&a.enabled===true){
        const content=String(msg.content||''),now=Date.now(),key=msg.guild.id+':'+msg.author.id;
        const whitelist=Array.isArray(a.whitelist)?a.whitelist:[];
        const isWhitelisted=whitelist.includes('channel:'+msg.channelId)||whitelist.includes('user:'+msg.author.id)||msg.member?.roles?.cache?.some(role=>whitelist.includes('role:'+role.id));
        let reason=null;
        if(!isWhitelisted&&a.antiInvite!==false&&/(?:discord\.gg\/|discord(?:app)?\.com\/invite\/)/i.test(content))reason='Discord invite link';
        if(!isWhitelisted&&!reason&&a.antiLink&&/https?:\/\//i.test(content)){
          const urls=content.match(/https?:\/\/[^\s<>]+/gi)||[],blockedDomains=Array.isArray(a.blockedDomains)?a.blockedDomains.map(x=>String(x).toLowerCase().replace(/^https?:\/\//,'').split('/')[0]).filter(Boolean):[];
          const suspicious=['free-nitro','nitro-free','gift-discord','steamcommunity','robux-free','discordapp.com/invite','bit.ly/discord'];
          if(urls.some(raw=>{let host='';try{host=new URL(raw).hostname.toLowerCase();}catch{}return suspicious.some(x=>raw.toLowerCase().includes(x))||blockedDomains.some(x=>host===x||host.endsWith('.'+x));}))reason='Suspicious or blocked link';
        }
        const term=!isWhitelisted&&!reason&&content.length?findAutoModTerm(content,c):null;
        if(!reason&&term)reason='Blocked keyword matched';
        if(!isWhitelisted&&!reason&&a.massMention!==false){
          const count=(msg.mentions.users.size||0)+(msg.mentions.roles.size||0)+(msg.mentions.everyone?1:0);
          if(count>Math.max(1,Math.min(50,Number(a.maxMentions)||5)))reason='Mass mention limit exceeded';
        }
        if(!isWhitelisted&&!reason&&a.caps&&content.length>=12){
          const letters=content.match(/[A-Za-z]/g)||[],upper=content.match(/[A-Z]/g)||[];
          if(letters.length>=12&&upper.length/letters.length>=0.8)reason='Excessive capitalisation';
        }
        if(!isWhitelisted&&!reason&&content.length&&a.antiDuplicate){
          const repeated=autoModRepeat.get(key);
          if(repeated&&repeated.content===normalizeText(content)&&now-repeated.at<30000)reason='Repeated identical message';
          autoModRepeat.set(key,{content:normalizeText(content),at:now});
        }
        if(!isWhitelisted&&!reason&&a.antiSpam!==false){
          const windowMs=Math.max(1000,Math.min(60000,Number(a.windowMs)||8000)),threshold=Math.max(2,Math.min(30,Number(a.maxMessages)||6));
          const hits=(autoModRate.get(key)||[]).filter(t=>now-t<windowMs);hits.push(now);autoModRate.set(key,hits);
          if(hits.length>=threshold)reason='Rapid-message spam';
        }
        if(reason){await handleAutoModViolation(msg,c,reason);return;}
      }
      if(featureIsOn(c,'levels')&&c.levels.enabled){
        const cooldownMs=Math.max(0,Math.min(3600000,Number(c.levels.xpCooldownSeconds??60)||0))*1000;
        const cooldownKey=msg.guild.id+':'+msg.author.id,now=Date.now(),last=levelXpCooldown.get(cooldownKey)||0;
        if(now-last>=cooldownMs){
          levelXpCooldown.set(cooldownKey,now);
          if(levelXpCooldown.size>10000){for(const [key,time] of levelXpCooldown){if(now-time>3600000)levelXpCooldown.delete(key);}}
          const r=svc.addXp(msg.guild.id,msg.author.id,Math.max(0,Math.min(10000,Number(c.levels.xpPerMessage)||15)));
          if(r.levelled&&c.levels.announce&&c.levels.announceChannel){
            const ch=msg.guild.channels.cache.get(c.levels.announceChannel)||await msg.guild.channels.fetch(c.levels.announceChannel).catch(()=>null);
            if(ch?.send){const perLevel=Math.max(1,Number(c.levels.xpPerLevel)||500),progress=r.user.xp%perLevel;const embed=new EmbedBuilder().setColor(0x6d3df5).setTitle('🎉 Level Up!').setThumbnail(msg.author.displayAvatarURL({size:128})).setDescription(msg.author+' reached **Level '+r.user.level+'**!').addFields({name:'Current XP',value:fmt(r.user.xp),inline:true},{name:'Level',value:String(r.user.level),inline:true},{name:'XP to next level',value:fmt(perLevel-progress),inline:true}).setTimestamp();ch.send({embeds:[embed]}).catch(()=>{});}
          }
        }
      }
      if(featureIsOn(c,'automations')&&c.sticky?.[msg.channel.id]){
        if(!registerSpideyHandlers.sticky)registerSpideyHandlers.sticky=new Map();
        const stickyKey=msg.guild.id+':'+msg.channel.id,oldSticky=registerSpideyHandlers.sticky.get(stickyKey);
        if(oldSticky)oldSticky.delete().catch(()=>{});
        const sent=await msg.channel.send('📌 '+c.sticky[msg.channel.id]).catch(()=>null);
        if(sent)registerSpideyHandlers.sticky.set(stickyKey,sent);
      }
    }catch(e){console.error('[spidey MESSAGE]',e.message);}
  });
  const syncCustomCommands=async()=>{
    try{
      if(!client.application?.commands)return;
      for(const guild of client.guilds.cache.values()){
        const cfg=svc.get(guild.id),items=Array.isArray(cfg.customCommands?.items)?cfg.customCommands.items:[];
        const desired=new Map(items.filter(x=>x.enabled!==false&&/^[a-z0-9-]{1,32}$/.test(String(x.name||''))).map(x=>[x.name,x]));
        const existing=await guild.commands.fetch();
        for(const command of existing.values()){
          if(command.description==='SPIDEY BOT custom counter command'&&!desired.has(command.name)){
            await guild.commands.delete(command.id).catch(err=>console.error('[CUSTOM COMMAND DELETE]',err.message));
          }
        }
        for(const [name] of desired){
          const current=existing.find(x=>x.name===name);
          if(current){if(current.description!=='SPIDEY BOT custom counter command')console.warn('[CUSTOM COMMAND] Name conflicts with an existing slash command:',name);continue;}
          try{await guild.commands.create({name,description:'SPIDEY BOT custom counter command',type:1});}
          catch(err){console.error('[CUSTOM COMMAND REGISTER]',guild.id,name,err.message);}
        }
      }
    }catch(err){console.error('[CUSTOM COMMAND SYNC]',err.message);}
  };
  setTimeout(()=>syncCustomCommands(),5000);
  const customCommandSyncTimer=setInterval(syncCustomCommands,45000);
  customCommandSyncTimer.unref?.();
  client.on('guildMemberUpdate',async(_oldMember,newMember)=>{
    try{const c=svc.get(newMember.guild.id);await screenAutoModMember(newMember,c,'profile updated');}
    catch(e){console.error('[AUTOMOD PROFILE UPDATE]',e.message);}
  });
}
module.exports={execute,handlePrefix,registerSpideyHandlers};
