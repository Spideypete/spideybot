'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'spidey-automation-'));
process.env.SPIDEYBOT_CONFIG_PATH=path.join(temp,'config.json');
const subscriptions=require('../services/subscription.manager.js');
const automation=require('../src/features/automation/automation.service.cjs');
const guildId='123456789012345678';
const channelId='234567890123456789';
const roleId='345678901234567890';
test('Pro automation workflows validate, persist, update and delete',()=>{
  subscriptions.setGuildTier(guildId,'pro');
  const created=automation.save(guildId,{name:'Welcome flow',enabled:true,trigger:{type:'member_join'},conditions:{minimumAccountAgeDays:2},actions:[{type:'send_message',channelId,message:'Welcome {user}'}]});
  assert.ok(created.id);
  assert.equal(automation.list(guildId).length,1);
  assert.equal(automation.list(guildId)[0].actions[0].message,'Welcome {user}');
  const updated=automation.save(guildId,{...created,name:'Updated flow'},created.id);
  assert.equal(updated.name,'Updated flow');
  assert.equal(automation.remove(guildId,created.id),true);
  assert.equal(automation.list(guildId).length,0);
});
test('automation is rejected for non-Pro guilds',()=>{
  subscriptions.setGuildTier(guildId,'premium');
  assert.throws(()=>automation.save(guildId,{name:'Locked',trigger:{type:'member_join'},actions:[{type:'add_role',roleId}]}),/requires the Pro plan/i);
});
test('legacy global toggles cannot unlock automation outside Pro',()=>{
  subscriptions.setFeatureToggles({automation:{free:true,premium:true,pro:true}});
  assert.equal(subscriptions.getTierFeatures('free').automation,false);
  assert.equal(subscriptions.getTierFeatures('premium').automation,false);
  assert.equal(subscriptions.getTierFeatures('pro').automation,true);
});
test('conditions fail closed when member context is unavailable',()=>{
  const workflow={enabled:true,trigger:{type:'message_keyword',keyword:'hello'},conditions:{requiredRoleId:roleId,minimumAccountAgeDays:1},actions:[]};
  assert.equal(automation.matches(workflow,{type:'message_keyword',message:{content:'hello'}}),false);
  const member={id:'456789012345678901',user:{createdTimestamp:Date.now()-3*86400000},roles:{cache:{has:id=>id===roleId}}};
  assert.equal(automation.matches(workflow,{type:'message_keyword',message:{content:'hello'},member}),true);
});
test('validation rejects unsupported triggers and empty actions',()=>{
  assert.throws(()=>automation.preview({name:'Bad trigger',trigger:{type:'unknown'},actions:[{type:'add_role',roleId}]}),/supported trigger/i);
  assert.throws(()=>automation.preview({name:'No actions',trigger:{type:'member_join'},actions:[]}),/between 1 and 5 actions/i);
});
test('preview validates multi-step workflows without executing them',()=>{
  subscriptions.setGuildTier(guildId,'pro');
  const result=automation.preview({name:'Onboard',trigger:{type:'message_keyword',keyword:'hello'},actions:[{type:'send_message',channelId,message:'Hi'},{type:'add_role',roleId}]});
  assert.equal(result.valid,true);
  assert.equal(result.actionCount,2);
});
test.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
