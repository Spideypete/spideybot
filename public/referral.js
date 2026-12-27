export async function renderReferral({mode,api,esc,body,overview,workspace,title,description}){
 overview.hidden=true;workspace.hidden=false;
 title.textContent=mode==='key-in'?'Key in':'Referral Partner';
 description.textContent='Earn $0.10 for every server successfully referred to SpideyBot.';
 const money=v=>'$'+(Number(v||0)/100).toFixed(2);
 const panel=(heading,sub,inside)=>'<section class="card" style="margin-bottom:16px"><div class="card-header"><h3>'+esc(heading)+'</h3><p>'+esc(sub)+'</p></div><div class="card-body">'+inside+'</div></section>';
 const field=(label,id,placeholder,type='text')=>'<label style="display:block;margin:12px 0 6px;font-weight:650">'+esc(label)+'</label><input id="'+id+'" type="'+type+'" placeholder="'+esc(placeholder)+'" style="width:100%;max-width:520px;padding:12px;border-radius:10px;border:1px solid var(--border,#39364d);background:var(--surface,#171725);color:inherit">';
 body.innerHTML='<div class="card"><div class="card-body">Loading referral programme…</div></div>';
 try{
  const data=await api('/api/referrals'),guilds=data.guilds||[],summary=data.summary||{},partners=summary.partners||[],mine=partners.filter(p=>p.userId===undefined||true),selected=partners.find(p=>p.status==='approved')||partners[0];
  const serverOptions=guilds.map(g=>'<option value="'+esc(g.id)+'">'+esc(g.name)+'</option>').join('');
  const approved=partners.filter(p=>p.status==='approved');
  const available=partners.reduce((n,p)=>n+Number(p.availableCents||0),0);
  const earned=partners.reduce((n,p)=>n+Number(p.earnedCents||0),0);
  const header='<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin-bottom:16px"><div class="card"><div class="card-body"><div class="muted">Available to redeem</div><div style="font-size:28px;font-weight:800">'+money(available)+'</div></div></div><div class="card"><div class="card-body"><div class="muted">Total earned</div><div style="font-size:28px;font-weight:800">'+money(earned)+'</div></div></div><div class="card"><div class="card-body"><div class="muted">Reward per referral</div><div style="font-size:28px;font-weight:800">$0.10</div></div></div></div><p class="muted">Your referral dollars can be requested for Marketplace rewards or Premium / Pro. Redemptions are reviewed by the SpideyBot owner.</p>';
  const statusRows=partners.length?partners.map(p=>'<div class="activity-row" style="margin:10px 0"><strong>'+esc(p.serverName)+' · '+esc(p.code)+'</strong><div class="muted">Status: '+esc(p.status)+' · Earned '+money(p.earnedCents)+' · Available '+money(p.availableCents)+'</div></div>').join(''):'<p class="muted">No referral partner applications yet.</p>';
  let content='';
  if(mode==='key-in'){
   content=panel('Key in a referral name','Enter the unique referral name shared by the partner server. Each server can only be referred once.',
    '<label>Server receiving the referral</label><select id="refGuild" style="width:100%;max-width:520px;padding:12px;border-radius:10px;background:var(--surface,#171725);color:inherit;border:1px solid var(--border,#39364d)"><option value="">Choose your server…</option>'+serverOptions+'</select>'+
    field('Referral name','refCode','e.g. SPIDEY')+'<button class="primary" id="refKeySubmit" style="margin-top:14px">Apply referral name</button><div id="refMessage" class="muted" style="margin-top:12px"></div>');
   content+=panel('Your referral history','Servers that have been attributed to a referral partner.',(summary.attributions||[]).map(a=>'<div class="activity-row" style="margin:8px 0"><strong>'+esc(a.referredServerName)+'</strong><div class="muted">Code '+esc(a.partnerCode)+' · '+new Date(a.referredAt).toLocaleString()+'</div></div>').join('')||'<p class="muted">No referral attribution recorded yet.</p>');
  }else{
   content=header+panel('Apply for a referral partnership','Choose the server that will own the code. Your application must be approved before the code can be used.',
    '<label>Server to register</label><select id="refGuild" style="width:100%;max-width:520px;padding:12px;border-radius:10px;background:var(--surface,#171725);color:inherit;border:1px solid var(--border,#39364d)"><option value="">Choose your server…</option>'+serverOptions+'</select>'+
    field('Referral name / code','refName','Choose a unique name (3–32 characters)')+'<p class="muted">Spaces become hyphens. Codes are unique across all servers and cannot be changed after application.</p><button class="primary" id="refApplySubmit">Submit application</button><div id="refMessage" class="muted" style="margin-top:12px"></div>');
   content+=panel('Your referral partner servers','Each server can own one unique referral code.',statusRows);
   if(approved.length){
    content+=panel('Request a redemption','Use your available balance towards Marketplace items or Premium / Pro.',
     '<label>Partner server</label><select id="refRedeemGuild">'+approved.map(p=>'<option value="'+esc(p.guildId)+'">'+esc(p.serverName)+' · '+money(p.availableCents)+' available</option>').join('')+'</select>'+
     field('Amount (USD)','refAmount','e.g. 1.00','number')+
     '<label>Redeem for</label><select id="refRedeemType"><option value="marketplace">Marketplace item</option><option value="premium">Premium</option><option value="pro">Pro</option></select>'+
     field('Item / server details (optional)','refRedeemDetails','What would you like to redeem?')+
     '<button class="primary" id="refRedeemSubmit" style="margin-top:14px">Request redemption</button><div id="refRedeemMessage" class="muted" style="margin-top:12px"></div>');
   }
   content+=panel('Referral earnings','Each successfully attributed server earns the partner server $0.10. One referred server can only be attributed once.',(summary.attributions||[]).map(a=>'<div class="activity-row" style="margin:8px 0"><strong>'+esc(a.referredServerName)+'</strong><div class="muted">Code '+esc(a.partnerCode)+' · +$0.10 · '+new Date(a.referredAt).toLocaleString()+'</div></div>').join('')||'<p class="muted">No referrals have been recorded yet.</p>');
  }
  body.innerHTML=content;
  const apply=document.getElementById('refApplySubmit');
  if(apply)apply.onclick=async()=>{const guildId=document.getElementById('refGuild').value,name=document.getElementById('refName').value.trim(),msg=document.getElementById('refMessage');apply.disabled=true;try{await api('/api/referrals/apply',{method:'POST',body:JSON.stringify({guildId,name})});msg.textContent='Application submitted. Your code will become active after owner approval.';msg.style.color='var(--success,#65d6a3)';}catch(e){msg.textContent=e.message;}finally{apply.disabled=false;}};
  const key=document.getElementById('refKeySubmit');
  if(key)key.onclick=async()=>{const guildId=document.getElementById('refGuild').value,code=document.getElementById('refCode').value.trim(),msg=document.getElementById('refMessage');key.disabled=true;try{await api('/api/referrals/key-in',{method:'POST',body:JSON.stringify({guildId,code})});msg.textContent='Referral applied. This server is now attributed to the partner.';msg.style.color='var(--success,#65d6a3)';}catch(e){msg.textContent=e.message;}finally{key.disabled=false;}};
  const redeem=document.getElementById('refRedeemSubmit');
  if(redeem)redeem.onclick=async()=>{const msg=document.getElementById('refRedeemMessage');redeem.disabled=true;try{await api('/api/referrals/redeem',{method:'POST',body:JSON.stringify({guildId:document.getElementById('refRedeemGuild').value,amount:document.getElementById('refAmount').value,type:document.getElementById('refRedeemType').value,details:document.getElementById('refRedeemDetails').value})});msg.textContent='Redemption request submitted for owner review.';msg.style.color='var(--success,#65d6a3)';}catch(e){msg.textContent=e.message;}finally{redeem.disabled=false;}};
 }catch(error){body.innerHTML='<div class="card"><div class="card-body"><strong>Referral unavailable</strong><p>'+esc(error.message||'Could not load referral details.')+'</p></div></div>';}
}
