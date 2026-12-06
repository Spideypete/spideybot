const express=require('express');
const {requireFeatureAuth}=require('../../routes/feature-auth.cjs');
const svc=require('./spidey-suite.service.cjs');
const customSlashRuntime=require('../custom-commands/custom-slash-runtime.cjs');
const subscriptionManager=require('../../../services/subscription.manager.js');
const {getGuildConfig}=require('../../config/config-manager.cjs');
const router=express.Router();

router.use(requireFeatureAuth);

function getGuild(req){
  return String(req.params.guildId||req.query.guildId||req.featureGuildId||req.session.selectedGuildId||'').trim();
}
function sendConfig(res,id){
  if(!id)return res.status(400).json({success:false,error:'Missing guildId'});
  const config=svc.get(id);
  const guildMeta=getGuildConfig(id)||{};
  const policy=subscriptionManager.getGuildPlanPolicy(id);
  // Always send the server's authoritative subscription alongside its dashboard settings.
  // The plan lives on the guild record, not inside the spideySuite settings blob.
  config.tier=policy.tier;
  // AI usage is tracked on the root guild record by the /ask handler.
  // Expose it to the existing AI Assistant tab without moving or duplicating stored data.
  config.aiDailyUsage=guildMeta.aiDailyUsage||config.aiDailyUsage||null;
  config.tierEndDate=guildMeta.tierEndDate||null;
  config.tierDurationMonths=guildMeta.tierDurationMonths||0;
  config.planPolicy=Object.fromEntries(Object.entries(policy).map(([key,value])=>[key,value===Infinity?null:value]));
  return res.json({success:true,config,xp:svc.topXp(id),money:svc.topMoney(id)});
}

router.get('/',(req,res)=>sendConfig(res,getGuild(req)));
router.get('/:guildId',(req,res)=>sendConfig(res,getGuild(req)));

async function saveGuildSettings(req,res){
  const id=getGuild(req);
  if(!id)return res.status(400).json({success:false,error:'Missing guildId'});
  const patch={...(req.body||{})};
  const policy=subscriptionManager.getGuildPlanPolicy(id);
  const current=svc.get(id);
  const rejectLimit=(label,limit)=>res.status(403).json({success:false,error:'This server has reached its '+limit+' '+label+' limit for the '+policy.tier.toUpperCase()+' plan.',upgradeRequired:true,limit,currentTier:policy.tier});
  if(patch.economy&&typeof patch.economy==='object'&&!Array.isArray(patch.economy)){
    patch.economy={...patch.economy};
    const symbolLimit=Number(policy.economyCurrencySymbols)||0;
    if(policy.tier==='free'){
      // Keep any previously saved paid settings for a future upgrade, but never
      // allow the Free plan to change or apply a custom symbol or cooldown.
      delete patch.economy.currencySymbol;
      delete patch.economy.currencySymbols;
      delete patch.economy.workCooldownHours;
    }else{
      if(Object.prototype.hasOwnProperty.call(patch.economy,'currencySymbols')){
        const raw=Array.isArray(patch.economy.currencySymbols)?patch.economy.currencySymbols:[];
        const symbols=[...new Set(raw.map(value=>String(value||'').trim()).filter(value=>value&&value.length<=8&&!value.includes(' ')))];
        if(symbols.length>symbolLimit)return rejectLimit('custom currency symbols',symbolLimit);
        patch.economy.currencySymbols=symbols;
        const selected=String(patch.economy.currencySymbol||'').trim();
        patch.economy.currencySymbol=selected==='₵'||symbols.includes(selected)?selected:(symbols[0]||'₵');
      }else if(Object.prototype.hasOwnProperty.call(patch.economy,'currencySymbol')){
        const selected=String(patch.economy.currencySymbol||'').trim();
        const existing=Array.isArray(current.economy?.currencySymbols)?current.economy.currencySymbols:[];
        if(selected!=='₵'&&!existing.includes(selected)){
          return res.status(400).json({success:false,error:'Choose an active symbol from your saved custom currency symbols.'});
        }
        patch.economy.currencySymbol=selected||'₵';
      }
      if(policy.tier==='pro'&&Object.prototype.hasOwnProperty.call(patch.economy,'workCooldownHours')){
        const hours=Number(patch.economy.workCooldownHours);
        if(!Number.isFinite(hours)||hours<1||hours>168)return res.status(400).json({success:false,error:'Pro work cooldown must be between 1 and 168 hours.'});
        patch.economy.workCooldownHours=hours;
      }else{
        // Premium has a fixed 12-hour cooldown; Free has a fixed 24-hour cooldown.
        delete patch.economy.workCooldownHours;
      }
    }
  }
  // Subscription fields are owned by the Owner Console / payment verification only.
  delete patch.tier;delete patch.tierEndDate;delete patch.tierDurationMonths;delete patch.planPolicy;
  if(patch.plugins&&typeof patch.plugins==='object'&&!Array.isArray(patch.plugins)){
    for(const feature of ['music','polls','emojis']) if(!subscriptionManager.isPlanFeatureAllowed(id,feature)) patch.plugins[feature]=false;
  }
  if(Object.prototype.hasOwnProperty.call(patch,'polls')&&!policy.polls&&JSON.stringify(patch.polls)!==JSON.stringify(current.polls)){
    return res.status(403).json({success:false,error:'Polls require Premium or Pro for this server.',upgradeRequired:true,currentTier:policy.tier});
  }
  if(Object.prototype.hasOwnProperty.call(patch,'commandToggles')&&policy.tier==='free'&&JSON.stringify(patch.commandToggles)!==JSON.stringify(current.commandToggles||{})){
    return res.status(403).json({success:false,error:'The Free plan can view command status but only Premium or Pro can change command on/off settings.',upgradeRequired:true,currentTier:policy.tier});
  }
  if(Object.prototype.hasOwnProperty.call(patch,'xp-levels')){
    const currentRewards=current['xp-levels']?.levelRoles||{};
    const submittedRewards=patch['xp-levels']?.levelRoles||{};
    const rewardLevel=key=>Number(String(key).replace(/^level_/,''));
    const orderedCurrent=Object.entries(currentRewards).sort((a,b)=>rewardLevel(a[0])-rewardLevel(b[0]));
    const visibleCurrentKeys=new Set(orderedCurrent.slice(0,policy.levelRoleRewards).map(([key])=>key));
    const retainedPaidRewards=orderedCurrent.slice(policy.levelRoleRewards);
    const accessibleRewards=Object.fromEntries(Object.entries(submittedRewards).filter(([key])=>
      visibleCurrentKeys.has(key)||!Object.prototype.hasOwnProperty.call(currentRewards,key)
    ));
    if(Object.keys(accessibleRewards).length>policy.levelRoleRewards){
      return rejectLimit('level role rewards',policy.levelRoleRewards);
    }
    // A downgrade changes access, not ownership of saved settings. Preserve reward
    // rules above the active plan limit and ignore edits to those hidden rules.
    patch['xp-levels']={...(patch['xp-levels']||{}),levelRoles:{
      ...accessibleRewards,
      ...Object.fromEntries(retainedPaidRewards)
    }};
  }
  if(Object.prototype.hasOwnProperty.call(patch,'customCommands')){
    const currentItems=Array.isArray(current.customCommands?.items)?current.customCommands.items:[];
    const nextItems=Array.isArray(patch.customCommands?.items)?patch.customCommands.items:[];
    if(nextItems.length>policy.customCommands&&nextItems.length>currentItems.length)return rejectLimit('custom commands',policy.customCommands);
  }
  if(Object.prototype.hasOwnProperty.call(patch,'embedTemplates')){
    const currentTemplates=Array.isArray(current.embedTemplates)?current.embedTemplates:[];
    const nextTemplates=Array.isArray(patch.embedTemplates)?patch.embedTemplates:[];
    if(nextTemplates.length>policy.embedMessages&&nextTemplates.length>currentTemplates.length)return rejectLimit('saved embed messages',policy.embedMessages);
    if(!policy.embedStyling){
      patch.embedTemplates=nextTemplates.map(template=>({...template,color:'#5865f2',image:'',thumbnail:'',footer:''}));
    }
  }
  if(Object.prototype.hasOwnProperty.call(patch,'customCommands')){
    const current=svc.get(id).customCommands||{};
    const previousItems=Array.isArray(current.items)?current.items:[];
    const nextItems=Array.isArray(patch.customCommands?.items)?patch.customCommands.items:[];
    try{
      await customSlashRuntime.syncGuildCustomSlashCommands(req.botClient,id,previousItems,nextItems);
    }catch(err){
      return res.status(400).json({success:false,error:'Could not register custom slash commands: '+(err.message||String(err))});
    }
  }
  return res.json({success:true,config:svc.save(id,patch)});
}
router.put('/',saveGuildSettings);
router.put('/:guildId',saveGuildSettings);

router.post('/:guildId/toggle',(req,res)=>{
  const id=getGuild(req);
  if(!id)return res.status(400).json({success:false,error:'Missing guildId'});
  if(!req.body?.command)return res.status(400).json({success:false,error:'command is required'});
  return res.json({success:true,toggles:svc.toggle(id,req.body.command,req.body.enabled!==false)});
});


router.post('/:guildId/ticket-panel', async (req,res)=>{
  const id=getGuild(req);
  if(!id)return res.status(400).json({success:false,error:'Missing guildId'});
  const selected=(req.session.guilds||[]).find(g=>g.id===id);
  if(!selected)return res.status(403).json({success:false,error:'No access to this server'});
  let permissions=0n;
  try{permissions=BigInt(selected.permissions||0);}catch(_){}
  if((permissions & 8n)===0n)return res.status(403).json({success:false,error:'Administrator permission is required to publish a ticket panel'});
  const client=req.botClient;
  const guild=client?.guilds?.cache?.get(id);
  if(!guild)return res.status(404).json({success:false,error:'Bot is not connected to this server'});
  try{
    const tickets=require('../tickets/ticketing.runtime.cjs');
    const channel=await tickets.publish(guild);
    return res.json({success:true,message:'Ticket panel published in #'+channel.name+'.',channelId:channel.id});
  }catch(err){
    return res.status(400).json({success:false,error:err.message||'Could not publish ticket panel'});
  }
});
module.exports=router;
