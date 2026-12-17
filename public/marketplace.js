export async function renderMarketplace({api,esc,body,overview,workspace,title,description}){
  overview.hidden=true;workspace.hidden=false;
  title.textContent='Marketplace';
  description.textContent='One-time purchases for your Discord community. Existing Premium and Pro subscriptions are unchanged.';
  body.innerHTML='<div class="card panel"><div class="panel-title">Loading marketplace…</div></div>';
  const [catalogData,orderData]=await Promise.all([api('/api/marketplace/catalog'),api('/api/marketplace/orders')]);
  const products=Array.isArray(catalogData.products)?catalogData.products:[];
  const servers=Array.isArray(catalogData.servers)?catalogData.servers:[];
  const money=(value,currency)=>new Intl.NumberFormat(undefined,{style:'currency',currency:currency||'USD'}).format(Number(value||0));
  const styles=document.createElement('style');
  styles.id='spidey-marketplace-styles';
  styles.textContent=`
  .market-hero{padding:24px;border:1px solid var(--border);border-radius:17px;background:radial-gradient(circle at 90% 0%,rgba(63,150,157,.18),transparent 38%),linear-gradient(135deg,rgba(88,53,121,.22),rgba(24,102,111,.12));margin-bottom:18px}
  .market-hero h2{font-size:24px;margin:0 0 7px}.market-hero p{color:var(--muted);max-width:720px;font-size:13px;line-height:1.6}
  .market-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(225px,1fr));gap:14px}
  .market-product{display:flex;flex-direction:column;gap:12px;padding:14px;border:1px solid var(--border);border-radius:16px;background:linear-gradient(160deg,var(--surface),var(--surface2));min-height:340px;box-shadow:var(--shadow);overflow:hidden;transition:transform .18s ease,border-color .18s ease}.market-product:hover{transform:translateY(-3px);border-color:rgba(77,153,160,.55)}
  .market-art{height:104px;border-radius:11px;display:flex;align-items:flex-end;padding:12px;background:radial-gradient(circle at 80% 10%,rgba(93,190,195,.34),transparent 38%),linear-gradient(135deg,rgba(92,57,129,.9),rgba(22,91,101,.88));position:relative;overflow:hidden}.market-art:after{content:'';position:absolute;width:130px;height:130px;border:1px solid rgba(255,255,255,.13);border-radius:32px;right:-25px;top:-48px;transform:rotate(35deg);box-shadow:0 0 0 16px rgba(255,255,255,.035),0 0 0 34px rgba(255,255,255,.025)}.market-art span{position:relative;z-index:1;color:#fff;font-size:11px;font-weight:850;letter-spacing:.1em;text-transform:uppercase;text-shadow:0 2px 12px #0008}
  .market-product.featured{border-color:rgba(77,153,160,.65);box-shadow:0 0 0 1px rgba(77,153,160,.12)}
  .market-product-top{display:flex;align-items:center;justify-content:space-between;gap:8px}
  .market-category,.market-featured{font-size:10px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
  .market-featured{color:var(--petrol)}
  .market-product h3{font-size:16px;margin:0}.market-product p{font-size:12px;line-height:1.55;color:var(--muted);margin:0}
  .market-includes{display:grid;gap:6px;margin:0;padding:0;list-style:none}.market-includes li{font-size:11px;color:var(--text)}.market-includes li:before{content:'✓';color:var(--petrol);font-weight:900;margin-right:7px}
  .market-product-bottom{margin-top:auto;display:flex;align-items:center;justify-content:space-between;gap:10px;padding-top:12px;border-top:1px solid var(--border)}
  .market-price{font-size:21px;font-weight:850}.market-delivery{font-size:10px;color:var(--muted);margin-top:2px}
  .market-buy{border:0;border-radius:10px;padding:10px 14px;background:linear-gradient(135deg,#68458e,#247b83);color:#fff;font-weight:800}
  .market-buy:disabled{opacity:.55;cursor:wait}
  .market-checkout{display:grid;grid-template-columns:minmax(0,1fr) minmax(260px,.8fr);gap:14px;margin-top:18px}
  .market-form{padding:18px;border:1px solid var(--border);border-radius:14px;background:var(--surface);display:grid;gap:12px}
  .market-form label{display:grid;gap:6px;font-size:12px;font-weight:750}
  .market-form select,.market-form textarea{width:100%;border:1px solid var(--border);border-radius:9px;background:var(--surface2);color:var(--text);padding:10px}
  .market-form textarea{min-height:88px;resize:vertical}
  .market-orders{display:grid;gap:9px}.market-order{border:1px solid var(--border);border-radius:11px;padding:12px;background:var(--surface2)}
  .market-order strong{display:block;font-size:12px}.market-order small{display:block;color:var(--muted);font-size:10px;margin-top:5px;line-height:1.5}
  .market-status{display:inline-block;border-radius:6px;padding:3px 7px;background:var(--accent-soft);font-size:10px;font-weight:800;text-transform:uppercase}
  @media(max-width:700px){.market-checkout{grid-template-columns:1fr}.market-hero{padding:18px}.market-hero h2{font-size:21px}}
  `;
  if(!document.getElementById(styles.id))document.head.appendChild(styles);
  const serverOptions=servers.map(server=>'<option value="'+esc(server.id)+'">'+esc(server.name)+'</option>').join('');
  const cards=products.map(product=>'<article class="market-product '+(product.featured?'featured':'')+'"><div class="market-art"><span>'+esc(product.category)+'</span></div><div class="market-product-top"><span class="market-category">'+esc(product.category)+'</span>'+(product.featured?'<span class="market-featured">Popular</span>':'')+'</div><h3>'+esc(product.name)+'</h3><p>'+esc(product.description)+'</p><ul class="market-includes">'+(product.includes||[]).map(item=>'<li>'+esc(item)+'</li>').join('')+'</ul><div class="market-product-bottom"><div><div class="market-price">'+money(product.price,product.currency)+'</div><div class="market-delivery">'+esc(product.delivery)+'</div></div><button class="market-buy" type="button" data-market-buy="'+esc(product.id)+'">Buy now</button></div></article>').join('');
  const orders=Array.isArray(orderData.orders)?orderData.orders:[];
  const renderOrders=()=>orders.length?orders.map(order=>'<article class="market-order"><strong>'+esc(order.productName)+'</strong><small>Order '+esc(order.orderId)+'<br>'+(order.paymentStatus==='complimentary'?'Complimentary gift':esc(money(order.amount,order.currency)))+' · '+esc(order.orderType==='gift'?'Gifted to you':'Purchased')+'<br>'+esc(new Date(order.paidAt).toLocaleDateString())+'<br>Server: '+esc(order.targetGuildId||'Not specified')+'</small><span class="market-status">'+esc(String(order.fulfillmentStatus||'new').replace('_',' '))+'</span>'+(order.fulfillmentNote?'<small>'+esc(order.fulfillmentNote)+'</small>':'')+'</article>').join(''):'<p class="muted">Your purchases and complimentary gifts will appear here.</p>';
  body.innerHTML='<section class="market-hero"><h2>Give your community a little upgrade.</h2><p>Explore twenty curated server services, branding kits and design packs made for Discord communities. These purchases are separate from Premium and Pro subscriptions. Payments are processed securely by PayPal and every purchase is linked to your Discord account.</p></section>'+
    '<div class="market-grid">'+cards+'</div>'+
    '<section class="market-checkout"><div class="market-form"><h3 style="margin:0">Purchase details</h3><p class="muted" style="font-size:11px;margin:0">Choose the server this order is for and leave any instructions our team should know.</p><label>Discord server<select id="marketServer"><option value="">Choose your server…</option>'+serverOptions+'</select></label><label>Order notes (optional)<textarea id="marketDetails" maxlength="1500" placeholder="Tell us about your server, preferred colours, or anything we should know…"></textarea></label><div id="marketCheckoutStatus" class="muted" role="status" style="font-size:11px"></div><p class="muted" style="font-size:10px;margin:0">Digital design packs and setup services are manually prepared after payment. Your order status will appear below.</p></div><div class="market-form"><h3 style="margin:0">My orders</h3><div class="market-orders">'+renderOrders()+'</div></div></section>';
  body.querySelectorAll('[data-market-buy]').forEach(button=>button.addEventListener('click',async()=>{
    const targetGuildId=document.getElementById('marketServer')?.value||'';
    const status=document.getElementById('marketCheckoutStatus');
    if(!targetGuildId){status.textContent='Choose the Discord server this purchase is for first.';return;}
    button.disabled=true;button.textContent='Starting…';status.textContent='Creating secure PayPal checkout…';
    try{
      const result=await api('/api/marketplace/create-order',{method:'POST',body:JSON.stringify({productId:button.dataset.marketBuy,targetGuildId,details:document.getElementById('marketDetails')?.value||''})});
      if(!result.approvalUrl)throw new Error('PayPal did not return a checkout link.');
      window.location.assign(result.approvalUrl);
    }catch(error){status.textContent=error.message||'Could not start checkout.';button.disabled=false;button.textContent='Buy now';}
  }));
}
