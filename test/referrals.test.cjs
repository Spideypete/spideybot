'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const referrals=require('../services/referrals.cjs');

test('referral codes are unique and one partner code is allowed per server',()=>{
 const config={};
 referrals.apply(config,{guildId:'111',userId:'owner-a',name:'Spidey',serverName:'Server A'});
 assert.throws(()=>referrals.apply(config,{guildId:'222',userId:'owner-b',name:'spidey',serverName:'Server B'}),/already in use/);
 assert.throws(()=>referrals.apply(config,{guildId:'111',userId:'owner-a',name:'Another',serverName:'Server A'}),/already has/);
});
test('only approved codes attribute a server and each referred server earns once',()=>{
 const config={};
 const partner=referrals.apply(config,{guildId:'111',userId:'owner-a',name:'Spidey',serverName:'Server A'});
 assert.throws(()=>referrals.keyIn(config,{guildId:'222',userId:'owner-b',code:'spidey'}),/not an approved/);
 referrals.setPartnerStatus(config,partner.partnerId,'approved');
 const result=referrals.keyIn(config,{guildId:'222',userId:'owner-b',code:'SPIDEY',serverName:'Server B'});
 assert.equal(result.partner.availableCents,10);
 assert.throws(()=>referrals.keyIn(config,{guildId:'222',userId:'owner-b',code:'SPIDEY'}),/already used/);
 assert.equal(referrals.ownerData(config).attributions.length,1);
});
test('redemption requests cannot exceed the available balance and approval debits it',()=>{
 const config={};
 const partner=referrals.apply(config,{guildId:'111',userId:'owner-a',name:'Spidey',serverName:'Server A'});
 referrals.setPartnerStatus(config,partner.partnerId,'approved');
 referrals.keyIn(config,{guildId:'222',userId:'owner-b',code:'SPIDEY',serverName:'Server B'});
 assert.throws(()=>referrals.requestRedemption(config,{guildId:'111',userId:'owner-a',amount:'0.20',type:'premium'}),/exceeds/);
 const request=referrals.requestRedemption(config,{guildId:'111',userId:'owner-a',amount:'0.10',type:'premium'});
 referrals.reviewRedemption(config,request.redemptionId,'approved');
 const updated=referrals.userSummary(config,'owner-a');
 assert.equal(updated.partners[0].availableCents,0);
});
