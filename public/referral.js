export async function renderReferral({mode,api,esc,body,overview,workspace,title,description}){
 overview.hidden=true;workspace.hidden=false;
 title.textContent=mode==='key-in'?'Key in a referral':'Referral Partner';
 description.textContent='Earn $0.10 for every server successfully referred to SpideyBot.';
 const money=v=>'$'+(Number(v||0)/100).toFixed(2);
 const panel=(heading,sub,inside)=>'<section class="referral-section"><header class="referral-section-heading"><h3>'+esc(heading)+'</h3><p>'+esc(sub)+'</p></header><div class="referral-section-content">'+inside+'</div></section>';
 const field=(label,id,placeholder,type='text')=>'<label class="referral-field"><span>'+esc(label)+'</span><input id="'+id+'" type="'+type+'" placeholder="'+esc(placeholder)+'"></label>';
 const styles=`<style>
 .referral-shell{display:grid;gap:22px;max-width:1100px;margin:0 auto;padding:4px 2px 28px;color:var(--text,#f4f0ff)}
 .referral-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
 .referral-metric{background:linear-gradient(145deg,rgba(112,66,190,.25),rgba(33,27,55,.92));border:1px solid rgba(164,116,255,.48);border-radius:16px;padding:22px 24px;min-height:120px;display:flex;flex-direction:column;justify-content:space-between;gap:12px;box-shadow:0 8px 28px rgba(0,0,0,.16)}
 .referral-metric.primary-balance{border-color:rgba(174,126,255,.85);background:linear-gradient(140deg,rgba(111,62,190,.42),rgba(39,29,66,.96));box-shadow:0 0 0 1px rgba(157,111,255,.12),0 12px 34px rgba(74,42,130,.22)}
 .referral-metric span{font-size:13px;color:#c7b9e5;font-weight:650;letter-spacing:.02em}
 .referral-metric strong{font-size:clamp(28px,4vw,38px);line-height:1.05;font-weight:800;letter-spacing:-.035em;color:#fff;font-variant-numeric:tabular-nums}
 .referral-metric.primary-balance strong{font-size:clamp(38px,5vw,50px);color:#e7d7ff}
 .referral-note{margin:0;padding:14px 17px;border:1px solid rgba(145,111,202,.25);border-radius:12px;background:rgba(83,59,126,.12);color:var(--muted,#aaa2bd);line-height:1.65}
 .referral-section{border:1px solid rgba(145,111,202,.38);border-radius:16px;background:linear-gradient(145deg,rgba(36,29,55,.88),rgba(19,19,31,.96));overflow:hidden;box-shadow:0 8px 24px rgba(0,0,0,.12)}
 .referral-section-heading{padding:20px 22px 15px;border-bottom:1px solid rgba(145,111,202,.22);background:rgba(105,70,160,.10)}
 .referral-section-heading h3{margin:0 0 7px;font-size:17px;font-weight:750;color:#f4edff}
 .referral-section-heading p{margin:0;color:#aaa1bf;font-size:13px;line-height:1.6}
 .referral-section-content{padding:20px 22px;display:grid;gap:15px}
 .referral-field{display:grid;gap:8px;max-width:620px;font-size:13px;font-weight:700;color:#ded3f4}
 .referral-field input,.referral-section select{width:100%;max-width:620px;min-height:44px;padding:11px 13px;border-radius:10px;border:1px solid rgba(160,130,205,.38);background:#171523;color:#f7f2ff;outline:none}
 .referral-field input:focus,.referral-section select:focus{border-color:#a77aff;box-shadow:0 0 0 3px rgba(153,105,245,.15)}
 .referral-section select{display:block}
 .referral-section button.primary{justify-self:start;min-height:43px;padding:10px 18px;border:1px solid rgba(194,160,255,.38);border-radius:10px;background:linear-gradient(135deg,#8650d7,#6535b3);color:white;font-weight:750;cursor:pointer}
 .referral-section button.primary:disabled{opacity:.55;cursor:wait}
 .referral-help,.referral-message{margin:0;color:#aaa1bf;font-size:13px;line-height:1.6}
 .referral-record{display:grid;gap:7px;padding:15px 16px;border:1px solid rgba(145,111,202,.28);border-radius:12px;background:rgba(105,70,160,.10)}
 .referral-record strong{font-size:14px;color:#f1eaff}
 .referral-record .muted,.referral-shell .muted{color:#aaa1bf;font-size:13px;line-height:1.6}
 .referral-empty{margin:0;padding:16px;border:1px dashed rgba(145,111,202,.28);border-radius:12px;color:#aaa1bf}
 .referral-grid-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
 @media(max-width:720px){.referral-metrics{grid-template-columns:1fr}.referral-metric{min-height:96px}.referral-grid-fields{grid-template-columns:1fr}.referral-section-heading,.referral-section-content{padding-left:16px;padding-right:16px}}
 </style>`;
 body.innerHTML='<div class="referral-shell">Loading referral programme…</div>';
 try{
  const data=await api('/api/referrals'),guilds=data.guilds||[],summary=data.summary||{},partners=summary.partners||[],attributions=summary.attributions||[];
  const serverOptions=guilds.map(g=>'<option value="'+esc(g.id)+'">'+esc(g.name)+'</option>').join('');
  const approved=partners.filter(p=>p.status==='approved');
  const available=partners.reduce((n,p)=>n+Number(p.availableCents||0),0);
  const earned=partners.reduce((n,p)=>n+Number(p.earnedCents||0),0);
  const header='<div class="referral-metrics"><div class="referral-metric primary-balance"><span>Available to redeem</span><strong>'+money(available)+'</strong></div><div class="referral-metric"><span>Total earned</span><strong>'+money(earned)+'</strong></div><div class="referral-metric"><span>Reward per referral</span><strong>$0.10</strong></div></div><p class="referral-note">Your referral dollars can be requested for Marketplace rewards or Premium / Pro. Redemptions are reviewed by the SpideyBot owner.</p>';
  const statusRows=partners.length?partners.map(p=>'<article class="referral-record"><strong>'+esc(p.serverName)+' · '+esc(p.code||'Manual balance')+'</strong><div class="muted">Status: '+esc(p.status)+' &nbsp; · &nbsp; Earned '+money(p.earnedCents)+' &nbsp; · &nbsp; Available '+money(p.availableCents)+'</div></article>').join(''):'<p class="referral-empty">No referral partner applications yet.</p>';
  let content=header;
  if(mode==='key-in'){
   content+=panel('Key in a referral name','Enter the unique referral name shared by the partner server. Each server can only be referred once.',
    '<label class="referral-field"><span>Server receiving the referral</span><select id="refGuild"><option value="">Choose your server…</option>'+serverOptions+'</select></label>'+
    field('Referral name','refCode','e.g. SPIDEY')+'<button class="primary" id="refKeySubmit">Apply referral name</button><div id="refMessage" class="referral-message" aria-live="polite"></div>');
   content+=panel('Your referral history','Servers that have been attributed to a referral partner.',attributions.map(a=>'<article class="referral-record"><strong>'+esc(a.referredServerName)+'</strong><div class="muted">Code '+esc(a.partnerCode)+' · '+new Date(a.referredAt).toLocaleString()+'</div></article>').join('')||'<p class="referral-empty">No referral attribution recorded yet.</p>');
  }else{
   content+=panel('Apply for a referral partnership','Choose the server that will own the code. Your application must be approved before the code can be used.',
    '<label class="referral-field"><span>Server to register</span><select id="refGuild"><option value="">Choose your server…</option>'+serverOptions+'</select></label>'+
    field('Referral name / code','refName','Choose a unique name (3–32 characters)')+'<p class="referral-help">Spaces become hyphens. Codes are unique across all servers and cannot be changed after application.</p><button class="primary" id="refApplySubmit">Submit application</button><div id="refMessage" class="referral-message" aria-live="polite"></div>');
   content+=panel('Your referral partner servers','Each server can own one unique referral code.',statusRows);
   if(approved.length){
    content+=panel('Request a redemption','Use your available balance towards Marketplace items or Premium / Pro.',
     '<label class="referral-field"><span>Partner server</span><select id="refRedeemGuild">'+approved.map(p=>'<option value="'+esc(p.guildId)+'">'+esc(p.serverName)+' · '+money(p.availableCents)+' available</option>').join('')+'</select></label>'+
     '<div class="referral-grid-fields">'+field('Amount (USD)','refAmount','e.g. 1.00','number')+'<label class="referral-field"><span>Redeem for</span><select id="refRedeemType"><option value="marketplace">Marketplace item</option><option value="premium">Premium</option><option value="pro">Pro</option></select></label></div>'+
     field('Item / server details (optional)','refRedeemDetails','What would you like to redeem?')+
     '<button class="primary" id="refRedeemSubmit">Request redemption</button><div id="refRedeemMessage" class="referral-message" aria-live="polite"></div>');
   }
   content+=panel('Referral earnings','Each successfully attributed server earns the partner server $0.10. One referred server can only be attributed once.',attributions.map(a=>'<article class="referral-record"><strong>'+esc(a.referredServerName)+'</strong><div class="muted">Code '+esc(a.partnerCode)+' · +$0.10 · '+new Date(a.referredAt).toLocaleString()+'</div></article>').join('')||'<p class="referral-empty">No referrals have been recorded yet.</p>');
  }
  body.innerHTML=styles+'<div class="referral-shell">'+content+'</div>';
  const apply=document.getElementById('refApplySubmit');
  if(apply)apply.onclick=async()=>{const guildId=document.getElementById('refGuild').value,name=document.getElementById('refName').value.trim(),msg=document.getElementById('refMessage');apply.disabled=true;try{await api('/api/referrals/apply',{method:'POST',body:JSON.stringify({guildId,name})});msg.textContent='Application submitted. Your code will become active after owner approval.';msg.style.color='#78ddb0';}catch(e){msg.textContent=e.message;msg.style.color='#ff9caa';}finally{apply.disabled=false;}};
  const key=document.getElementById('refKeySubmit');
  if(key)key.onclick=async()=>{const guildId=document.getElementById('refGuild').value,code=document.getElementById('refCode').value.trim(),msg=document.getElementById('refMessage');key.disabled=true;try{await api('/api/referrals/key-in',{method:'POST',body:JSON.stringify({guildId,code})});msg.textContent='Referral applied. This server is now attributed to the partner.';msg.style.color='#78ddb0';}catch(e){msg.textContent=e.message;msg.style.color='#ff9caa';}finally{key.disabled=false;}};
  const redeem=document.getElementById('refRedeemSubmit');
  if(redeem)redeem.onclick=async()=>{const msg=document.getElementById('refRedeemMessage');redeem.disabled=true;try{await api('/api/referrals/redeem',{method:'POST',body:JSON.stringify({guildId:document.getElementById('refRedeemGuild').value,amount:document.getElementById('refAmount').value,type:document.getElementById('refRedeemType').value,details:document.getElementById('refRedeemDetails').value})});msg.textContent='Redemption request submitted for owner review.';msg.style.color='#78ddb0';}catch(e){msg.textContent=e.message;msg.style.color='#ff9caa';}finally{redeem.disabled=false;}};
 }catch(error){body.innerHTML='<div class="referral-shell"><strong>Referral unavailable</strong><p>'+esc(error.message||'Could not load referral details.')+'</p></div>';}
}
