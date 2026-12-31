'use strict';

const RATE_CENTS = 10;
function ensure(config) {
  config.global_configs = config.global_configs || {};
  const state = config.global_configs.referrals || (config.global_configs.referrals = {});
  state.partners = Array.isArray(state.partners) ? state.partners : [];
  state.attributions = Array.isArray(state.attributions) ? state.attributions : [];
  state.ledger = Array.isArray(state.ledger) ? state.ledger : [];
  state.redemptions = Array.isArray(state.redemptions) ? state.redemptions : [];
  return state;
}
function normaliseCode(value) {
  return String(value || '').trim().normalize('NFKC').replace(/\s+/g, '-').toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 32);
}
function balance(state, partner) {
  const earned = state.ledger.filter(x => x.partnerGuildId === partner.guildId && x.type === 'earned').reduce((n,x)=>n+Number(x.cents||0),0);
  const redeemed = state.ledger.filter(x => x.partnerGuildId === partner.guildId && x.type === 'redeemed').reduce((n,x)=>n+Number(x.cents||0),0);
  return { earnedCents: earned, redeemedCents: redeemed, availableCents: earned-redeemed };
}
function publicPartner(state, partner) {
  const b=balance(state,partner);
  return {...partner,...b,balance:(b.availableCents/100).toFixed(2)};
}
function apply(config, input) {
  const state=ensure(config), guildId=String(input.guildId||''), userId=String(input.userId||''), code=normaliseCode(input.name);
  if(!guildId||!userId) throw new Error('Choose a server and sign in first.');
  if(code.length<3) throw new Error('Referral name must be at least 3 characters.');
  if(state.partners.some(p=>p.guildId===guildId)) throw new Error('This server already has a referral partner application or code.');
  if(state.partners.some(p=>p.code===code)) throw new Error('That referral name is already in use. Choose a unique name.');
  const manualGuildId='manual:'+userId;
  for(const entry of state.ledger){if(entry.partnerGuildId===manualGuildId){entry.partnerGuildId=guildId;entry.partnerUserId=userId;}}
  for(const redemption of state.redemptions){if(redemption.partnerGuildId===manualGuildId){redemption.partnerGuildId=guildId;}}
  const partner={partnerId:'ref_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,8),guildId,userId,serverName:String(input.serverName||'Discord server').slice(0,100),ownerName:String(input.ownerName||'').slice(0,100),code,status:'pending',appliedAt:new Date().toISOString(),approvedAt:null};
  state.partners.push(partner); return publicPartner(state,partner);
}
function keyIn(config,input) {
  const state=ensure(config), code=normaliseCode(input.code), guildId=String(input.guildId||''), userId=String(input.userId||'');
  const partner=state.partners.find(p=>p.code===code&&p.status==='approved');
  if(!partner) throw new Error('That referral name is not an approved referral code.');
  if(partner.guildId===guildId) throw new Error('A server cannot use its own referral code.');
  if(state.attributions.some(a=>a.referredGuildId===guildId)) throw new Error('This server has already used a referral code. A server can only be referred once.');
  const attribution={attributionId:'attr_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,8),partnerGuildId:partner.guildId,partnerUserId:partner.userId,partnerCode:partner.code,referredGuildId:guildId,referredUserId:userId,referredServerName:String(input.serverName||'Discord server').slice(0,100),referredAt:new Date().toISOString(),rewardCents:RATE_CENTS};
  state.attributions.push(attribution);
  state.ledger.push({entryId:attribution.attributionId,partnerGuildId:partner.guildId,partnerUserId:partner.userId,type:'earned',cents:RATE_CENTS,attributionId:attribution.attributionId,createdAt:attribution.referredAt});
  return {attribution,partner:publicPartner(state,partner)};
}
function userSummary(config,userId,guildIds=[]) {
  const state=ensure(config), ids=new Set(guildIds.map(String));
  const partners=state.partners.filter(p=>p.userId===String(userId)).map(p=>publicPartner(state,p));
  for(const guildId of ids){if(state.ledger.some(x=>x.partnerGuildId===guildId&&x.source==='manual')&&!partners.some(p=>p.guildId===guildId)){const partner=state.partners.find(p=>p.guildId===guildId);partners.push(publicPartner(state,partner||{partnerId:'manual:'+guildId,guildId,userId:String(userId),serverName:'Manually funded server',ownerName:'',code:'',status:'approved',appliedAt:null}));}}
  const manualGuildId='manual:'+String(userId);
  if(!partners.length&&state.ledger.some(x=>x.partnerGuildId===manualGuildId)) partners.push(publicPartner(state,{partnerId:manualGuildId,guildId:manualGuildId,userId:String(userId),serverName:'Referral account',ownerName:'',code:'',status:'approved',appliedAt:null}));
  const partnerGuilds=new Set(partners.map(p=>p.guildId));
  return {partners,attributions:state.attributions.filter(a=>partnerGuilds.has(a.partnerGuildId)||a.referredUserId===String(userId)),redemptions:state.redemptions.filter(r=>r.userId===String(userId)),rate:'0.10'};
}
function ownerData(config) {
  const state=ensure(config);
  const partners=state.partners.map(p=>publicPartner(state,p));
  const manualIds=[...new Set(state.ledger.filter(x=>x.source==='manual').map(x=>x.partnerGuildId))];
  for(const guildId of manualIds){if(!partners.some(p=>p.guildId===guildId))partners.push(publicPartner(state,{partnerId:'manual:'+guildId,guildId,userId:'',serverName:'Manually funded server',ownerName:'',code:'',status:'manual',appliedAt:null}));}
  return {partners,attributions:state.attributions,redemptions:state.redemptions};
}
function setPartnerStatus(config,partnerId,status) {
  const state=ensure(config),p=state.partners.find(x=>x.partnerId===String(partnerId));
  if(!p) return null;
  if(!['approved','rejected','suspended'].includes(status)) throw new Error('Invalid referral partner status.');
  p.status=status;p.reviewedAt=new Date().toISOString();
  if(status==='approved'&&!p.approvedAt)p.approvedAt=p.reviewedAt;
  return publicPartner(state,p);
}
function requestRedemption(config,input) {
  const state=ensure(config),userId=String(input.userId),guildId=String(input.guildId);
  let p=state.partners.find(x=>x.guildId===guildId&&x.userId===userId&&x.status==='approved');
  if(!p&&state.ledger.some(x=>x.partnerGuildId===guildId&&x.source==='manual'))p={partnerId:'manual:'+guildId,guildId,userId,serverName:'Manually funded server',code:'',status:'approved'};
  if(!p) throw new Error('An approved referral partner or manually funded referral account is required to redeem rewards.');
  const cents=Math.floor(Number(input.amount)*100);
  if(!Number.isInteger(cents)||cents<10) throw new Error('Enter a redemption amount of at least $0.10.');
  const b=balance(state,p);
  const pending=state.redemptions.filter(r=>r.partnerGuildId===p.guildId&&r.status==='pending').reduce((n,r)=>n+Number(r.cents||0),0);
  if(cents>b.availableCents-pending) throw new Error('That amount exceeds your available referral balance.');
  const request={redemptionId:'red_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,8),partnerGuildId:p.guildId,userId:p.userId,code:p.code,cents,type:String(input.type||'marketplace'),details:String(input.details||'').slice(0,500),status:'pending',createdAt:new Date().toISOString()};
  if(!['marketplace','premium','pro'].includes(request.type))throw new Error('Choose Marketplace, Premium or Pro.');
  state.redemptions.unshift(request);return request;
}
function reviewRedemption(config,id,status,notes='') {
  const state=ensure(config),r=state.redemptions.find(x=>x.redemptionId===String(id));
  if(!r)return null;
  if(!['approved','rejected','fulfilled'].includes(status))throw new Error('Invalid redemption status.');
  if(r.status==='approved'||r.status==='fulfilled')throw new Error('This redemption has already been approved.');
  if(status==='approved'||status==='fulfilled'){
    const p=state.partners.find(x=>x.guildId===r.partnerGuildId)||((String(r.partnerGuildId).startsWith('manual:'))?{guildId:r.partnerGuildId}:null);
    if(!p||balance(state,p).availableCents<r.cents)throw new Error('Insufficient referral balance to approve this redemption.');
    state.ledger.push({entryId:'redeem_'+r.redemptionId,partnerGuildId:r.partnerGuildId,partnerUserId:r.userId,type:'redeemed',cents:r.cents,redemptionId:r.redemptionId,createdAt:new Date().toISOString()});
  }
  r.status=status;r.notes=String(notes||'').slice(0,500);r.reviewedAt=new Date().toISOString();return r;
}
function addManualCredit(config,input) {
  const state=ensure(config), guildId=String(input.guildId||'').trim(), amount=Number(input.amount), cents=Math.round(amount*100), reason=String(input.reason||'').trim().slice(0,500);
  if(!/^\\d{5,25}$/.test(guildId)) throw new Error('Enter a valid Discord server ID.');
  if(!Number.isFinite(amount)||cents<1||Math.abs(amount-cents/100)>0.000001) throw new Error('Enter a positive amount with up to two decimal places.');
  if(!reason) throw new Error('Enter a reason for this manual credit.');
  const partner=state.partners.find(p=>p.guildId===guildId);
  state.ledger.push({entryId:'manual_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,8),partnerGuildId:guildId,partnerUserId:partner?.userId||'',type:'earned',source:'manual',cents,reason,createdAt:new Date().toISOString()});
  return {guildId,partnerGuildId:guildId,cents,reason};
}
module.exports={ensure,normaliseCode,apply,keyIn,userSummary,ownerData,setPartnerStatus,requestRedemption,reviewRedemption,addManualCredit};
