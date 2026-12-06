'use strict';
const crypto=require('crypto');
const {getGuildConfig,updateGuildConfig}=require('../../config/config-manager.cjs');
const subscriptionManager=require('../../../services/subscription.manager.js');

const TRIGGERS=new Set(['member_join','member_leave','message_keyword','message_link','message_attachment','member_boost','member_role_added','member_role_removed','voice_join']);
const ACTIONS=new Set(['send_message','add_role','remove_role','send_dm','timeout_member']);
const MAX_WORKFLOWS=5,MAX_ACTIONS=5,MAX_MESSAGE=1000;
const recentRuns=new Map();

function cleanText(value,max=MAX_MESSAGE){return String(value??'').trim().slice(0,max);}
function normalizeWorkflow(input,existing={}){
  if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('Workflow must be an object.');
  const name=cleanText(input.name,60);
  if(!name)throw new Error('Give this automation a name.');
  const trigger=input.trigger||{};
  if(!TRIGGERS.has(trigger.type))throw new Error('Choose a supported trigger.');
  const conditions=input.conditions&&typeof input.conditions==='object'?input.conditions:{};
  const minAge=conditions.minimumAccountAgeDays==null?null:Number(conditions.minimumAccountAgeDays);
  if(minAge!==null&&(!Number.isInteger(minAge)||minAge<0||minAge>3650))throw new Error('Minimum account age must be between 0 and 3650 days.');
  const keyword=cleanText(trigger.keyword,80);
  if(trigger.type==='message_keyword'&&!keyword)throw new Error('Enter a keyword for the message trigger.');
  const triggerRoleId=cleanText(trigger.roleId,24);
  if(['member_role_added','member_role_removed'].includes(trigger.type)&&!/^\d{15,22}$/.test(triggerRoleId))throw new Error('Choose a role for this role-change trigger.');
  const actions=Array.isArray(input.actions)?input.actions:[];
  if(!actions.length||actions.length>MAX_ACTIONS)throw new Error('Add between 1 and '+MAX_ACTIONS+' actions.');
  const normalizedActions=actions.map(action=>{
    if(!action||!ACTIONS.has(action.type))throw new Error('An action type is not supported.');
    if(action.type==='send_message'){
      const channelId=cleanText(action.channelId,24),message=cleanText(action.message,MAX_MESSAGE);
      if(!/^\d{15,22}$/.test(channelId))throw new Error('Choose a valid channel for the message action.');
      if(!message)throw new Error('Message actions cannot be empty.');
      return {type:action.type,channelId,message};
    }
    if(action.type==='send_dm'){
      const message=cleanText(action.message,MAX_MESSAGE);
      if(!message)throw new Error('DM actions cannot be empty.');
      return {type:action.type,message};
    }
    if(action.type==='timeout_member'){
      const durationMinutes=Number(action.durationMinutes);
      if(!Number.isInteger(durationMinutes)||durationMinutes<1||durationMinutes>40320)throw new Error('Timeout duration must be between 1 minute and 28 days.');
      return {type:action.type,durationMinutes,reason:cleanText(action.reason,300)||'SpideyBot Pro automation'};
    }
    const roleId=cleanText(action.roleId,24);
    if(!/^\d{15,22}$/.test(roleId))throw new Error('Choose a valid role for the role action.');
    return {type:action.type,roleId};
  });
  return {
    id:existing.id||crypto.randomUUID(),name,
    enabled:input.enabled===undefined?(existing.enabled!==false):input.enabled===true,
    trigger:{type:trigger.type,...(trigger.type==='message_keyword'?{keyword}:{}),...(['member_role_added','member_role_removed'].includes(trigger.type)?{roleId:triggerRoleId}:{}),...(trigger.channelId&&/^\d{15,22}$/.test(String(trigger.channelId))?{channelId:String(trigger.channelId)}:{})},
    conditions:{...(minAge!==null?{minimumAccountAgeDays:minAge}:{}),...(conditions.requiredRoleId&&/^\d{15,22}$/.test(String(conditions.requiredRoleId))?{requiredRoleId:String(conditions.requiredRoleId)}:{})},
    actions:normalizedActions,createdAt:existing.createdAt||new Date().toISOString(),updatedAt:new Date().toISOString()
  };
}
function list(guildId){
  const config=getGuildConfig(guildId),items=Array.isArray(config.automationWorkflows)?config.automationWorkflows:[];
  return items.map(item=>({...item,actions:Array.isArray(item.actions)?item.actions:[]}));
}
function save(guildId,input,id){
  if(subscriptionManager.getGuildTier(guildId)!=='pro')throw Object.assign(new Error('Automation Builder requires the Pro plan.'),{status:403,upgradeRequired:true});
  const items=list(guildId),index=id?items.findIndex(x=>x.id===id):-1;
  if(id&&index<0)throw Object.assign(new Error('Automation not found.'),{status:404});
  if(index<0&&items.length>=MAX_WORKFLOWS)throw Object.assign(new Error('Pro allows up to '+MAX_WORKFLOWS+' automation workflows per server.'),{status:403});
  const normalized=normalizeWorkflow(input,index>=0?items[index]:{});
  if(index>=0)items[index]=normalized;else items.unshift(normalized);
  updateGuildConfig(guildId,{automationWorkflows:items});return normalized;
}
function remove(guildId,id){
  if(subscriptionManager.getGuildTier(guildId)!=='pro')throw Object.assign(new Error('Automation Builder requires the Pro plan.'),{status:403});
  const items=list(guildId),next=items.filter(x=>x.id!==id);
  if(next.length===items.length)throw Object.assign(new Error('Automation not found.'),{status:404});
  updateGuildConfig(guildId,{automationWorkflows:next});return true;
}
function matches(workflow,context){
  const t=workflow.trigger||{},c=workflow.conditions||{};
  if(!workflow.enabled||t.type!==context.type)return false;
  if(t.channelId&&String(t.channelId)!==String(context.channelId||''))return false;
  if(t.type==='message_keyword'&&!String(context.message?.content||'').toLowerCase().includes(String(t.keyword||'').toLowerCase()))return false;
  if(t.type==='member_role_added'&&!context.roleAdded?.has(String(t.roleId)))return false;
  if(t.type==='member_role_removed'&&!context.roleRemoved?.has(String(t.roleId)))return false;
  if(c.minimumAccountAgeDays!=null){
    if(!context.member)return false;
    const age=(Date.now()-Number(context.member.user?.createdTimestamp||Date.now()))/86400000;
    if(age<Number(c.minimumAccountAgeDays))return false;
  }
  if(c.requiredRoleId&&(!context.member||!context.member.roles?.cache?.has(String(c.requiredRoleId))))return false;
  return true;
}
function renderMessage(template,context){
  const member=context.member,user=member?.user||context.user;
  const values={user:user?'<@'+user.id+'>':'',username:user?.username||'member',server:context.guild?.name||'',serverName:context.guild?.name||''};
  return String(template||'').replace(/\{(user|username|server|serverName)\}/g,(_,key)=>values[key]||'').slice(0,MAX_MESSAGE);
}
async function runWorkflow(guild,workflow,context){
  const key=workflow.id+':'+(context.member?.id||context.user?.id||context.message?.author?.id||'server');
  const now=Date.now(),last=recentRuns.get(key)||0;
  if(now-last<10000)return;
  if(recentRuns.size>10000){for(const [entry,stamp] of recentRuns){if(now-stamp>600000)recentRuns.delete(entry);}if(recentRuns.size>12000){const excess=recentRuns.size-10000;let removed=0;for(const entry of recentRuns.keys()){recentRuns.delete(entry);if(++removed>=excess)break;}}}
  recentRuns.set(key,now);
  for(const action of workflow.actions||[]){
    try{
      if(action.type==='send_message'){
        const channel=await guild.channels.fetch(action.channelId).catch(()=>null);
        if(channel?.isTextBased()&&channel.send)await channel.send({content:renderMessage(action.message,context),allowedMentions:{parse:[],users:context.member?[context.member.id]:[]}});
      }else if(action.type==='send_dm'){
        const user=context.member?.user||context.user||context.message?.author;
        if(user)await user.send({content:renderMessage(action.message,context),allowedMentions:{parse:[]}});
      }else if(action.type==='timeout_member'){
        const member=context.member;
        const botMember=guild.members.me||await guild.members.fetchMe().catch(()=>null);
        if(member?.moderatable&&botMember?.permissions.has('ModerateMembers'))await member.timeout(action.durationMinutes*60000,action.reason).catch(()=>{});
      }else if(action.type==='add_role'||action.type==='remove_role'){
        const member=context.member;if(!member)continue;
        const role=await guild.roles.fetch(action.roleId).catch(()=>null);
        const botMember=guild.members.me||await guild.members.fetchMe().catch(()=>null);
        if(!role||role.managed||role.id===guild.id||!botMember?.permissions.has('ManageRoles')||botMember.roles.highest.comparePositionTo(role)<=0)continue;
        if(action.type==='add_role')await member.roles.add(role,'SpideyBot Pro automation').catch(()=>{});
        else await member.roles.remove(role,'SpideyBot Pro automation').catch(()=>{});
      }
    }catch(error){console.error('[AUTOMATION] Action failed:',workflow.id,action.type,error.message);}
  }
}
async function dispatch(guild,context){
  if(!guild||subscriptionManager.getGuildTier(guild.id)!=='pro')return;
  for(const workflow of list(guild.id)){if(matches(workflow,context))await runWorkflow(guild,workflow,context);}
}
function register(client){
  client.on('guildMemberAdd',member=>dispatch(member.guild,{type:'member_join',guild:member.guild,member}).catch(e=>console.error('[AUTOMATION]',e.message)));
  client.on('guildMemberRemove',member=>dispatch(member.guild,{type:'member_leave',guild:member.guild,member}).catch(e=>console.error('[AUTOMATION]',e.message)));
  client.on('guildMemberUpdate',(oldMember,newMember)=>{
    const added=new Set(newMember.roles.cache.filter(r=>!oldMember.roles.cache.has(r.id)).map(r=>r.id));
    const removed=new Set(oldMember.roles.cache.filter(r=>!newMember.roles.cache.has(r.id)).map(r=>r.id));
    if(added.size)dispatch(newMember.guild,{type:'member_role_added',guild:newMember.guild,member:newMember,roleAdded:added}).catch(e=>console.error('[AUTOMATION]',e.message));
    if(removed.size)dispatch(newMember.guild,{type:'member_role_removed',guild:newMember.guild,member:newMember,roleRemoved:removed}).catch(e=>console.error('[AUTOMATION]',e.message));
    if(!oldMember.premiumSince&&newMember.premiumSince)dispatch(newMember.guild,{type:'member_boost',guild:newMember.guild,member:newMember}).catch(e=>console.error('[AUTOMATION]',e.message));
  });
  client.on('voiceStateUpdate',(oldState,newState)=>{
    if(!oldState.channelId&&newState.channelId&&newState.member)dispatch(newState.guild,{type:'voice_join',guild:newState.guild,member:newState.member,channelId:newState.channelId}).catch(e=>console.error('[AUTOMATION]',e.message));
  });
  client.on('messageCreate',message=>{
    if(!message.guild||message.author?.bot)return;
    const base={guild:message.guild,message,member:message.member,channelId:message.channelId,user:message.author};
    if(message.attachments?.size)dispatch(message.guild,{...base,type:'message_attachment'}).catch(e=>console.error('[AUTOMATION]',e.message));
    if(/https?:\/\//i.test(message.content||''))dispatch(message.guild,{...base,type:'message_link'}).catch(e=>console.error('[AUTOMATION]',e.message));
    dispatch(message.guild,{...base,type:'message_keyword'}).catch(e=>console.error('[AUTOMATION]',e.message));
  });
}
function preview(input){
  const workflow=normalizeWorkflow(input);
  return {valid:true,name:workflow.name,trigger:workflow.trigger.type,actionCount:workflow.actions.length,summary:'This workflow passes validation. Save it to activate it for matching events.'};
}
module.exports={list,save,remove,preview,matches,register,MAX_WORKFLOWS};
