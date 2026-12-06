'use strict';
const express=require('express');
const svc=require('./automation.service.cjs');
const subscriptionManager=require('../../../services/subscription.manager.js');
const router=express.Router();
function guildId(req){return String(req.featureGuildId||req.query.guildId||req.body?.guildId||'').trim();}
function requirePro(req,res,next){
  const id=guildId(req);
  if(!id)return res.status(400).json({success:false,error:'Missing guildId.'});
  if(subscriptionManager.getGuildTier(id)!=='pro')return res.status(403).json({success:false,error:'Automation Builder is exclusive to SpideyBot Pro.',upgradeRequired:true,currentTier:subscriptionManager.getGuildTier(id)});
  next();
}
function fail(res,error){
  const status=Number(error.status)||400;
  return res.status(status).json({success:false,error:error.message||'Automation request failed.',upgradeRequired:!!error.upgradeRequired});
}
router.use(requirePro);
router.get('/',(req,res)=>res.json({success:true,workflows:svc.list(guildId(req)),limit:svc.MAX_WORKFLOWS}));
router.post('/',(req,res)=>{try{return res.json({success:true,workflow:svc.save(guildId(req),req.body)});}catch(e){return fail(res,e);}});
router.put('/:id',(req,res)=>{try{return res.json({success:true,workflow:svc.save(guildId(req),req.body,req.params.id)});}catch(e){return fail(res,e);}});
router.delete('/:id',(req,res)=>{try{svc.remove(guildId(req),req.params.id);return res.json({success:true});}catch(e){return fail(res,e);}});
router.post('/test',(req,res)=>{try{return res.json({success:true,preview:svc.preview(req.body||{})});}catch(e){return fail(res,e);}});
module.exports=router;
