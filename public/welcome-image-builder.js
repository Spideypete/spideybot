(function(){
'use strict';
const MAX_LAYERS=30;
const defaults=()=>({
 enabled:true,width:960,height:540,background:'#171923',backgroundImageUrl:'',
 layers:[
  {id:'accent-a',type:'rect',x:257,y:257,width:430,height:430,radius:48,fill:'#168acb',opacity:.9},
  {id:'accent-b',type:'rect',x:703,y:297,width:430,height:430,radius:48,fill:'#10b9bd',opacity:.9},
  {id:'card',type:'rect',x:480,y:270,width:736,height:400,radius:42,fill:'#22252c',opacity:1},
  {id:'avatar',type:'avatar',x:480,y:202,width:140,height:140,radius:70,opacity:1},
  {id:'heading',type:'text',x:480,y:340,width:700,height:64,text:'Welcome, {username}!',fontSize:42,fontFamily:'Arial',fontWeight:'700',color:'#ffffff',align:'center',opacity:1},
  {id:'subheading',type:'text',x:480,y:398,width:700,height:38,text:'to {server}',fontSize:25,fontFamily:'Arial',fontWeight:'500',color:'#e2e6f0',align:'center',opacity:1},
  {id:'count',type:'text',x:480,y:438,width:700,height:24,text:'MEMBER #{membercount}',fontSize:16,fontFamily:'Arial',fontWeight:'600',color:'#aeb7ca',align:'center',opacity:1}
 ]
});
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function mount(options){
 const root=document.querySelector('.welcome-panel');
 if(!root||root.querySelector('#spideyImageBuilder'))return;
 const settings=options.settings||{};
 let kind='welcome', selected=0, dirty=false, backgroundPreviewUrl='', backgroundPreviewImage=null;
 const templates={
  welcome:structuredCloneSafe(settings.welcomeImageTemplate||defaults()),
  goodbye:structuredCloneSafe(settings.goodbyeImageTemplate||defaults())
 };
 function structuredCloneSafe(x){return JSON.parse(JSON.stringify(x));}
 const wrap=document.createElement('section');
 wrap.id='spideyImageBuilder';wrap.className='welcome-message-section spidey-image-builder';
 wrap.innerHTML=`
 <style>
 .spidey-image-builder{border:1px solid rgba(218,165,32,.4);border-radius:15px;padding:16px;background:linear-gradient(145deg,rgba(218,165,32,.06),rgba(21,149,163,.05));margin:16px 0}
 .spidey-image-builder *{box-sizing:border-box}.sib-head{display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap}.sib-head h3{margin:0}.sib-pro{font-size:9px;font-weight:900;letter-spacing:.12em;color:#e2bd59;border:1px solid rgba(218,165,32,.35);padding:5px 8px;border-radius:30px}
 .sib-tabs,.sib-toolbar{display:flex;gap:7px;flex-wrap:wrap;margin:12px 0}.sib-tabs button,.sib-toolbar button,.sib-save{border:1px solid var(--border);background:var(--surface2);color:var(--text);padding:8px 11px;border-radius:8px;font-size:11px;font-weight:750;cursor:pointer}.sib-tabs button.active{border-color:#d9ae43;color:#d9ae43}.sib-grid{display:grid;grid-template-columns:190px minmax(0,1fr) 210px;gap:12px;align-items:start}.sib-panel{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:10px;min-width:0}.sib-panel h4{font-size:10px;letter-spacing:.1em;margin:0 0 9px;color:var(--muted)}.sib-layers{display:grid;gap:6px;max-height:350px;overflow:auto}.sib-layer{display:flex;align-items:center;justify-content:space-between;gap:5px;padding:8px;border:1px solid var(--border);border-radius:7px;background:var(--surface2);font-size:10px;cursor:pointer}.sib-layer.active{border-color:#d9ae43}.sib-layer button{border:0;background:transparent;color:var(--muted);cursor:pointer}.sib-canvas-shell{padding:10px;border:1px dashed var(--border);border-radius:10px;background:rgba(0,0,0,.12);min-width:0}.sib-canvas-shell canvas{display:block;width:100%;height:auto;aspect-ratio:16/9;touch-action:none;border-radius:5px}.sib-fields{display:grid;gap:8px}.sib-fields label{display:grid;gap:4px;font-size:10px;color:var(--muted)}.sib-fields input,.sib-fields select{width:100%;min-width:0;padding:7px;border:1px solid var(--border);border-radius:7px;background:var(--surface2);color:var(--text);font-size:11px}.sib-fields input[type=color]{height:32px;padding:2px}.sib-fields .sib-pair{display:grid;grid-template-columns:1fr 1fr;gap:6px}.sib-status{font-size:10px;color:var(--muted);min-height:16px;margin-top:8px}.sib-actions{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:12px}.sib-save{background:#d7ad42;color:#211a08;border-color:#d7ad42}.sib-locked{padding:14px;border:1px solid rgba(218,165,32,.3);border-radius:10px;color:var(--muted);font-size:12px;line-height:1.6}
 @media(max-width:850px){.sib-grid{grid-template-columns:150px minmax(0,1fr)}.sib-grid>.sib-panel:last-child{grid-column:1/-1}.sib-fields{grid-template-columns:repeat(3,minmax(0,1fr))}}
 @media(max-width:560px){.sib-grid{grid-template-columns:1fr}.sib-layers{grid-template-columns:repeat(2,minmax(0,1fr));max-height:190px}.sib-grid>.sib-panel:last-child{grid-column:auto}.sib-fields{grid-template-columns:repeat(2,minmax(0,1fr))}}
 </style>
 <div class="sib-head"><div><h3>Dynamic Image Builder</h3><p class="muted">Design personalised PNG cards for members joining and leaving your server.</p></div><span class="sib-pro">PRO FEATURE</span></div>
 <div class="sib-tabs"><button type="button" data-kind="welcome" class="active">Welcome card</button><button type="button" data-kind="goodbye">Goodbye card</button></div>
 <div class="sib-grid">
  <div class="sib-panel"><h4>LAYERS</h4><div class="sib-layers"></div><div class="sib-toolbar"><button type="button" data-add="text">+ Text</button><button type="button" data-add="avatar">+ Avatar</button><button type="button" data-add="rect">+ Shape</button><button type="button" data-add="image">+ Image</button></div></div>
  <div class="sib-panel"><h4>LIVE CANVAS</h4><div class="sib-fields sib-canvas-settings"><label>Width<input data-canvas-field="width" type="number" min="320" max="1920" value="960"></label><label>Height<input data-canvas-field="height" type="number" min="180" max="1920" value="540"></label><label>Fallback colour<input data-canvas-field="background" type="color" value="#171923"></label><label style="grid-column:1/-1">Background image URL<input data-canvas-field="backgroundImageUrl" type="url" placeholder="https://example.com/background.jpg" value=""></label></div><div class="sib-canvas-shell"><canvas width="960" height="540"></canvas></div><div class="sib-status" aria-live="polite">Drag a layer on the canvas to reposition it.</div></div>
  <div class="sib-panel"><h4>SELECTED LAYER</h4><div class="sib-fields"></div><div class="sib-toolbar"><button type="button" data-delete>Delete layer</button></div></div>
 </div>
 <div class="sib-actions"><button type="button" data-reset>Reset this card</button><button type="button" class="sib-save" data-save>Save both image templates</button></div>
 <p class="mention-help">Available placeholders: {username}, {displayname}, {server}, {membercount}, {userId}. Images must use public HTTPS URLs. Templates are saved separately from your existing welcome messages and embeds.</p>
 `;
 const panel=root.querySelector('.panel-actions'); if(panel)root.insertBefore(wrap,panel);else root.appendChild(wrap);
 const canvas=wrap.querySelector('canvas'),ctx=canvas.getContext('2d'),layersEl=wrap.querySelector('.sib-layers'),fieldsEl=wrap.querySelector('.sib-grid > .sib-panel:last-child .sib-fields'),status=wrap.querySelector('.sib-status');
 const current=()=>templates[kind], layer=()=>current().layers[selected];
 const say=t=>status.textContent=t;
 function draw(){
  const t=current();canvas.width=t.width;canvas.height=t.height;wrap.querySelector('[data-canvas-field=width]').value=t.width;wrap.querySelector('[data-canvas-field=height]').value=t.height;wrap.querySelector('[data-canvas-field=background]').value=t.background;wrap.querySelector('[data-canvas-field=backgroundImageUrl]').value=t.backgroundImageUrl||'';ctx.clearRect(0,0,t.width,t.height);ctx.fillStyle=t.background;ctx.fillRect(0,0,t.width,t.height);
  if(t.backgroundImageUrl){if(backgroundPreviewUrl!==t.backgroundImageUrl){backgroundPreviewUrl=t.backgroundImageUrl;backgroundPreviewImage=new Image();backgroundPreviewImage.onload=()=>draw();backgroundPreviewImage.onerror=()=>{backgroundPreviewImage=null;say('Could not load background image. Check that the URL is a public HTTPS image.');};backgroundPreviewImage.src=t.backgroundImageUrl;}if(backgroundPreviewImage?.complete&&backgroundPreviewImage.naturalWidth){const scale=Math.max(t.width/backgroundPreviewImage.naturalWidth,t.height/backgroundPreviewImage.naturalHeight),dw=backgroundPreviewImage.naturalWidth*scale,dh=backgroundPreviewImage.naturalHeight*scale;ctx.drawImage(backgroundPreviewImage,(t.width-dw)/2,(t.height-dh)/2,dw,dh);}}
  else{backgroundPreviewUrl='';backgroundPreviewImage=null;}
  t.layers.forEach((l,i)=>{ctx.save();ctx.globalAlpha=Number(l.opacity??1);const x=l.x-l.width/2,y=l.y-l.height/2;
   if(l.type==='rect'){ctx.fillStyle=l.fill||'#ffffff';const r=Math.min(Number(l.radius)||0,l.width/2,l.height/2);ctx.beginPath();ctx.roundRect(x,y,l.width,l.height,r);ctx.fill();}
   if(l.type==='avatar'){ctx.beginPath();ctx.arc(l.x,l.y,Math.min(l.width,l.height)/2,0,Math.PI*2);ctx.fillStyle='#5865f2';ctx.fill();ctx.fillStyle='#fff';ctx.font='bold 48px Arial';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText('●',l.x,l.y);}
   if(l.type==='image'&&(l.imageUrl||l.imageFileId)){const im=new Image();im.onload=()=>{ctx.save();ctx.globalAlpha=Number(l.opacity??1);ctx.drawImage(im,x,y,l.width,l.height);ctx.restore();};im.src=l.imageFileId?('/api/welcome-image-builder/uploads/'+encodeURIComponent(options.guildId)+'/'+encodeURIComponent(l.imageFileId)):l.imageUrl;}
   if(l.type==='text'){ctx.fillStyle=l.color||'#fff';ctx.font=(l.fontWeight||'700')+' '+(l.fontSize||28)+'px '+(l.fontFamily||'Arial');ctx.textAlign=l.align||'center';ctx.textBaseline='middle';const text=String(l.text||'').replace('{username}','YourName').replace('{displayname}','Display Name').replace('{server}','Your Server').replace('{membercount}','125').replace('{userId}','123456789');ctx.fillText(text,l.x,l.y,Number(l.width)||700);}
   if(i===selected){ctx.globalAlpha=1;ctx.strokeStyle='#4bb9ed';ctx.lineWidth=3;ctx.setLineDash([8,5]);ctx.strokeRect(x,y,l.width,l.height);ctx.setLineDash([]);ctx.fillStyle='#4bb9ed';ctx.fillRect(x-5,y-5,10,10);ctx.fillRect(x+l.width-5,y+l.height-5,10,10);}
   ctx.restore();
  });
  layersEl.innerHTML='';t.layers.forEach((l,i)=>{const row=document.createElement('div');row.className='sib-layer'+(i===selected?' active':'');row.innerHTML='<span>'+esc(l.type.toUpperCase())+' · '+esc(l.id)+'</span><span><button type="button" data-up aria-label="Move layer up">↑</button><button type="button" data-down aria-label="Move layer down">↓</button></span>';row.addEventListener('click',()=>{selected=i;draw();renderFields();});row.querySelector('[data-up]').addEventListener('click',e=>{e.stopPropagation();if(i>0){const a=t.layers.splice(i,1)[0];t.layers.splice(i-1,0,a);selected=i-1;draw();renderFields();}});row.querySelector('[data-down]').addEventListener('click',e=>{e.stopPropagation();if(i<t.layers.length-1){const a=t.layers.splice(i,1)[0];t.layers.splice(i+1,0,a);selected=i+1;draw();renderFields();}});layersEl.appendChild(row);});
 }
 function field(label,key,value,type='text',attrs=''){return '<label>'+label+'<input data-field="'+key+'" type="'+type+'" value="'+esc(value)+'" '+attrs+'></label>';}
 function renderFields(){
  const l=layer();if(!l){fieldsEl.innerHTML='<p class="muted">Select a layer to edit it.</p>';return;}
  let html=field('Layer name','id',l.id)+
   '<div class="sib-pair">'+field('X position','x',Math.round(l.x),'number','min="0" max="'+current().width+'"')+field('Y position','y',Math.round(l.y),'number','min="0" max="'+current().height+'"')+'</div>'+
   '<div class="sib-pair">'+field('Width','width',Math.round(l.width),'number','min="1" max="'+current().width+'"')+field('Height','height',Math.round(l.height),'number','min="1" max="'+current().height+'"')+'</div>'+
   field('Opacity','opacity',l.opacity,'number','min="0" max="1" step=".05"');
  if(l.type==='text')html+=field('Text / placeholders','text',l.text)+field('Font size','fontSize',l.fontSize,'number','min="8" max="160"')+field('Text colour','color',l.color||'#ffffff','color')+'<label>Font family<select data-field="fontFamily"><option '+(l.fontFamily==='Arial'?'selected':'')+' value="Arial">Arial</option><option '+(l.fontFamily==='Verdana'?'selected':'')+' value="Verdana">Verdana</option><option '+(l.fontFamily==='Georgia'?'selected':'')+' value="Georgia">Georgia</option><option '+(l.fontFamily==='Trebuchet MS'?'selected':'')+' value="Trebuchet MS">Trebuchet MS</option></select></label><label>Font weight<select data-field="fontWeight"><option '+(l.fontWeight==='400'?'selected':'')+' value="400">Regular</option><option '+(l.fontWeight==='500'?'selected':'')+' value="500">Medium</option><option '+(l.fontWeight==='600'?'selected':'')+' value="600">Semi-bold</option><option '+(l.fontWeight==='700'?'selected':'')+' value="700">Bold</option><option '+(l.fontWeight==='800'?'selected':'')+' value="800">Extra bold</option><option '+(l.fontWeight==='900'?'selected':'')+' value="900">Black</option></select></label><label>Alignment<select data-field="align"><option '+(l.align==='left'?'selected':'')+' value="left">Left</option><option '+(l.align==='center'?'selected':'')+' value="center">Centre</option><option '+(l.align==='right'?'selected':'')+' value="right">Right</option></select></label>';
  if(l.type==='rect')html+=field('Fill colour','fill',l.fill||'#ffffff','color')+field('Corner radius','radius',l.radius||0,'number','min="0" max="500"');
  if(l.type==='avatar')html+=field('Corner radius','radius',l.radius||0,'number','min="0" max="500"');
  if(l.type==='image')html+=field('Public HTTPS image URL','imageUrl',l.imageUrl||'','url')+'<label>Upload image (PNG, JPG or WEBP · max 500 KB)<input data-upload-image type="file" accept="image/png,image/jpeg,image/webp"></label>'+(l.imageFileId?'<p class="mention-help">Uploaded image saved.</p>':'');
  fieldsEl.innerHTML=html;
  fieldsEl.querySelectorAll('[data-field]').forEach(input=>input.addEventListener('input',()=>{const key=input.dataset.field;let v=input.type==='number'?Number(input.value):input.value;if(input.type==='number'&&!Number.isFinite(v))return;if(key==='imageUrl'&&v&&!String(v).toLowerCase().startsWith('https://')){say('Image URLs must use HTTPS.');return;}l[key]=v;if(key==='imageUrl')l.imageFileId='';draw();}));
  fieldsEl.querySelector('[data-upload-image]')?.addEventListener('change',async event=>{
   const file=event.target.files?.[0];if(!file)return;
   if(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>500*1024){say('Choose a PNG, JPG or WEBP image up to 500 KB.');event.target.value='';return;}
   say('Uploading image…');
   try{
    const dataUrl=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result||''));reader.onerror=()=>reject(new Error('Could not read image file.'));reader.readAsDataURL(file);});
    const response=await fetch('/api/welcome-image-builder/upload?guildId='+encodeURIComponent(options.guildId),{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({dataUrl})});
    const data=await response.json().catch(()=>({}));if(!response.ok||!data.success)throw new Error(data.error||'Image upload failed.');
    l.imageFileId=data.fileId;l.imageUrl='';say('Image uploaded and saved to this server.');draw();renderFields();
   }catch(error){say(error.message||'Image upload failed.');}
  });
 }
 wrap.querySelectorAll('[data-canvas-field]').forEach(input=>input.addEventListener('input',()=>{const key=input.dataset.canvasField;if(key==='background')current().background=input.value;else if(key==='backgroundImageUrl'){const value=input.value.trim();if(value&&!/^https:\/\//i.test(value)){say('Background image URLs must use HTTPS.');return;}current().backgroundImageUrl=value.slice(0,2048);backgroundPreviewUrl='';backgroundPreviewImage=null;}else{const n=Number(input.value);if(!Number.isFinite(n))return;current()[key]=Math.max(key==='width'?320:180,Math.min(1920,n));}draw();}));
 wrap.querySelectorAll('[data-kind]').forEach(btn=>btn.addEventListener('click',()=>{kind=btn.dataset.kind;selected=0;backgroundPreviewUrl='';backgroundPreviewImage=null;wrap.querySelectorAll('[data-kind]').forEach(x=>x.classList.toggle('active',x===btn));draw();renderFields();}));
 wrap.querySelectorAll('[data-add]').forEach(btn=>btn.addEventListener('click',()=>{const type=btn.dataset.add;if(current().layers.length>=MAX_LAYERS){say('Maximum of 30 layers per card.');return;}const n=current().layers.length;const item={id:type+'-'+(n+1),type,x:480,y:270,width:type==='avatar'?120:300,height:type==='avatar'?120:70,opacity:1,radius:type==='avatar'?60:12,fill:'#168acb',color:'#ffffff',text:'Your text here',fontSize:30,fontWeight:'700',align:'center',imageUrl:''};current().layers.push(item);selected=n;draw();renderFields();}));
 wrap.querySelector('[data-delete]').addEventListener('click',()=>{if(current().layers.length<=1){say('Keep at least one layer on the card.');return;}current().layers.splice(selected,1);selected=Math.max(0,selected-1);draw();renderFields();});
 wrap.querySelector('[data-reset]').addEventListener('click',()=>{templates[kind]=defaults();selected=0;draw();renderFields();say('Card reset. Save to keep the default template.');});
 wrap.querySelector('[data-save]').addEventListener('click',async()=>{
  if(options.tier!=='pro'){say('This image builder requires Pro.');return;}
  const button=wrap.querySelector('[data-save]');button.disabled=true;say('Saving image templates…');
  try{const response=await fetch('/api/config/server-messages?guildId='+encodeURIComponent(options.guildId),{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({welcomeImageTemplate:templates.welcome,goodbyeImageTemplate:templates.goodbye})});const data=await response.json().catch(()=>({}));if(!response.ok||data.success===false)throw new Error(data.error||data.message||'Save failed.');say('Both Pro image templates saved. New joins and leaves will use the saved card.');}
  catch(error){say('Could not save templates: '+(error.message||String(error)));}
  finally{button.disabled=false;}
 });
 let drag=null;
 const canvasPoint=e=>{const rect=canvas.getBoundingClientRect();return{x:(e.clientX-rect.left)*canvas.width/rect.width,y:(e.clientY-rect.top)*canvas.height/rect.height};};
 canvas.addEventListener('pointerdown',e=>{const p=canvasPoint(e),items=current().layers;for(let i=items.length-1;i>=0;i--){const item=items[i],left=item.x-item.width/2,top=item.y-item.height/2,right=item.x+item.width/2,bottom=item.y+item.height/2;if(p.x>=left&&p.x<=right&&p.y>=top&&p.y<=bottom){selected=i;if(p.x>=right-16&&p.y>=bottom-16){drag={mode:'resize',startX:p.x,startY:p.y,startWidth:item.width,startHeight:item.height};}else{drag={mode:'move',dx:p.x-item.x,dy:p.y-item.y};}canvas.setPointerCapture(e.pointerId);draw();renderFields();break;}}});
 canvas.addEventListener('pointermove',e=>{if(!drag)return;const p=canvasPoint(e),item=layer();if(!item)return;if(drag.mode==='resize'){item.width=Math.max(12,Math.min(canvas.width,drag.startWidth+(p.x-drag.startX)));item.height=Math.max(12,Math.min(canvas.height,drag.startHeight+(p.y-drag.startY)));}else{item.x=Math.max(0,Math.min(canvas.width,p.x-drag.dx));item.y=Math.max(0,Math.min(canvas.height,p.y-drag.dy));}draw();});
 const stopDrag=()=>{if(drag){drag=null;renderFields();}};
 ['pointerup','pointercancel','lostpointercapture'].forEach(ev=>canvas.addEventListener(ev,stopDrag));
 if(options.tier!=='pro'){wrap.querySelector('.sib-grid').innerHTML='<div class="sib-locked" style="grid-column:1/-1">🔒 **Pro feature** — upgrade this server to Pro to create dynamic welcome and goodbye image cards. Your existing messages and embeds will continue working.</div>';wrap.querySelector('[data-save]').disabled=true;}
 draw();renderFields();
}
window.mountSpideyWelcomeImageBuilder=mount;
})();