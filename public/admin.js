const showOnly=id=>{['live','images','chats','bans','out'].forEach(x=>{const el=$(x);if(el)el.style.display=x===id?'':'none';});};
const genderName=g=>g==='F'?'Female':g==='M'?'Male':(g||'?');
const $=id=>document.getElementById(id);
const savedToken=localStorage.getItem('juAlapAdminToken');if(savedToken)$('token').value=savedToken;
$('token').addEventListener('change',()=>localStorage.setItem('juAlapAdminToken',$('token').value));
$('forget').onclick=()=>{localStorage.removeItem('juAlapAdminToken');$('token').value='';};
async function api(path,opts={}){const r=await fetch(path,{...opts,headers:{'x-admin-token':$('token').value,'content-type':'application/json'}});if(!r.ok)throw new Error(r.status);return r.json();}
$('load').onclick=async()=>{showOnly('out');try{const d=await api('/api/admin/reports');$('out').innerHTML='';
 if(!d.reports.length)$('out').textContent='No reports.';
 d.reports.forEach(rep=>{const div=document.createElement('div');div.style.cssText='border:1px solid #24513a;border-radius:12px;padding:14px;margin:12px 0';
  const head=document.createElement('strong');head.textContent=rep.reason+' ['+(rep.status||'open')+'] — '+new Date(rep.at).toLocaleString();div.appendChild(head);
  const meta=document.createElement('p');meta.className='fine';meta.textContent='Reported: '+genderName(rep.reportedProfile.gender)+' · '+(rep.reportedProfile.hall||'?')+' · '+(rep.reportedProfile.dept||'?')+' '+(rep.reportedProfile.batch||'')+' · Reporter: '+genderName(rep.reporterProfile.gender)+' · '+(rep.reporterProfile.hall||'?')+' · '+(rep.reporterProfile.dept||'?')+' '+(rep.reporterProfile.batch||'');div.appendChild(meta);
  rep.snapshot.forEach(m=>{const p=document.createElement('p');p.textContent=m.who+': '+m.text;div.appendChild(p);});
  const ban=document.createElement('button');ban.className='ghost danger';ban.textContent='Ban reported user';
  ban.onclick=async()=>{await api('/api/admin/ban',{method:'POST',body:JSON.stringify({reportId:rep.id,reason:rep.reason})});ban.textContent='Banned';};
  const sel=document.createElement('select');
  ['open','reviewed','resolved'].forEach(st=>{const o=document.createElement('option');o.value=st;o.textContent=st;if(st===(rep.status||'open'))o.selected=true;sel.appendChild(o);});
  sel.onchange=async()=>{await api('/api/admin/reports/'+rep.id+'/status',{method:'PATCH',body:JSON.stringify({status:sel.value})});};
  const del=document.createElement('button');del.className='ghost';del.textContent='Delete report';
  del.onclick=async()=>{await api('/api/admin/reports/'+rep.id,{method:'DELETE'});div.remove();};
  div.append(ban,sel,del);$('out').appendChild(div);});
}catch(e){$('out').textContent='Failed: wrong token or server error.';}};

$('loadLive').onclick=async()=>{showOnly('live');try{const d=await api('/api/admin/live');$('live').innerHTML='';
 const head=document.createElement('h3');const waiting=d.live.filter(u=>u.state==='waiting');head.textContent='Live users: '+d.online+' · Waiting: '+waiting.length+' · Chatting: '+d.live.filter(u=>u.state==='chatting').length;$('live').appendChild(head);
 d.live.sort((a,b)=>(a.state==='waiting'?0:1)-(b.state==='waiting'?0:1)).forEach(u=>{const p=document.createElement('p');p.className='fine';
  p.textContent=(u.state==='waiting'?'⏳ WAITING '+u.waitingSeconds+'s · ':u.state==='chatting'?'💬 CHATTING · ':'')+genderName(u.gender)+' · '+(u.hall||'?')+' · '+(u.dept||'?')+' · Batch '+(u.batch||'?')+' · '+u.mood+' · '+(u.interests||[]).join(', ')+' ';
  const ban=document.createElement('button');ban.className='ghost danger';ban.textContent='Ban device';
  ban.onclick=async()=>{if(!confirm('Ban this device?'))return;await api('/api/admin/ban-live',{method:'POST',body:JSON.stringify({socketId:u.socketId,reason:'false information / admin ban'})});ban.textContent='Banned';ban.disabled=true;};
  p.appendChild(ban);$('live').appendChild(p);});
}catch(e){$('live').textContent='Failed: wrong token or server error.';}};

$('loadImages').onclick=async()=>{showOnly('images');try{const d=await api('/api/admin/images');$('images').innerHTML='';
 const head=document.createElement('h3');head.textContent='All sent images: '+d.images.length;$('images').appendChild(head);
 for(const im of d.images){const box=document.createElement('div');box.style.cssText='border:1px solid #24513a;border-radius:12px;padding:10px;margin:10px 0';
  const img=document.createElement('img');img.style.cssText='max-width:100%;max-height:300px;border-radius:10px;display:block;cursor:pointer';img.title='Click to view sender';
  const r=await fetch('/api/image/'+im.id); if(r.ok){img.src=URL.createObjectURL(await r.blob());}
  const meta=document.createElement('p');meta.className='fine';meta.textContent=genderName(im.gender)+' · '+(im.hall||'?')+' · '+(im.dept||'?')+' · Batch '+(im.batch||'?')+' · '+(im.mood||'')+' · '+new Date(im.at).toLocaleString();
  const del=document.createElement('button');del.className='ghost';del.textContent='Delete image';
  del.onclick=async()=>{await api('/api/admin/images/'+im.id,{method:'DELETE'});box.remove();};
  const ban=document.createElement('button');ban.className='ghost danger';ban.textContent='Ban sender';
  ban.onclick=async()=>{if(!confirm('Ban this sender?'))return;await api('/api/admin/ban-image-sender',{method:'POST',body:JSON.stringify({imageId:im.id})});ban.textContent='Banned';ban.disabled=true;};
  img.onclick=()=>{const ov=document.createElement('div');
   ov.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.92);z-index:99;overflow:auto;padding:20px;color:#fff';
   ov.innerHTML='<button style="float:right;font-size:20px">✕ Close</button><h2>Image sender</h2>';
   const big=document.createElement('img');big.src=img.src;big.style.cssText='max-width:100%;border-radius:12px;display:block';
   const info=document.createElement('div');
   info.innerHTML='<p><b>'+genderName(im.gender)+'</b></p><p>Hall: '+(im.hall||'?')+'</p><p>Department: '+(im.dept||'?')+'</p><p>Batch: '+(im.batch||'?')+'</p><p>Mood: '+(im.mood||'')+'</p><p>Sent: '+new Date(im.at).toLocaleString()+'</p>';
   ov.append(big,info);ov.querySelector('button').onclick=()=>ov.remove();document.body.appendChild(ov);};
  const view=document.createElement('button');view.className='primary';view.textContent='View sender';view.onclick=()=>img.click();box.append(img,meta,view,del,ban);$('images').appendChild(box);}
}catch(e){$('images').textContent='Failed: wrong token or server error.';}};

$('loadChats').onclick=async()=>{showOnly('chats');try{const d=await api('/api/admin/chats');$('chats').innerHTML='';
 const head=document.createElement('h3');head.textContent='Live chats: '+d.chats.length;$('chats').appendChild(head);
 d.chats.forEach(c=>{const box=document.createElement('div');box.style.cssText='border:1px solid #24513a;border-radius:12px;padding:12px;margin:12px 0';
  const title=document.createElement('strong');
  title.textContent='A: '+genderName(c.a.gender)+' · '+c.a.hall+' · '+c.a.dept+' · Batch '+c.a.batch+'  |  B: '+genderName(c.b.gender)+' · '+c.b.hall+' · '+c.b.dept+' · Batch '+c.b.batch;
  box.appendChild(title);
  c.messages.forEach(m=>{const p=document.createElement('p');p.textContent=m.who+': '+m.text;box.appendChild(p);});
  [['Ban A',c.a.socketId],['Ban B',c.b.socketId]].forEach(([label,sid])=>{
    const ban=document.createElement('button');ban.className='ghost danger';ban.textContent=label;
    ban.onclick=async()=>{if(!confirm('Ban this user?'))return;await api('/api/admin/ban-live',{method:'POST',body:JSON.stringify({socketId:sid,reason:'wrong information / admin ban'})});ban.textContent='Banned';ban.disabled=true;};
    box.appendChild(ban);});
  $('chats').appendChild(box);});
}catch(e){$('chats').textContent='Failed: wrong token or server error.';}};

$('loadBans').onclick=async()=>{showOnly('bans');try{const d=await api('/api/admin/bans');$('bans').innerHTML='';
 const head=document.createElement('h3');head.textContent='Banned users: '+d.bans.length;$('bans').appendChild(head);
 d.bans.forEach(b=>{const p=document.createElement('p');p.className='fine';
  p.textContent=new Date(b.at).toLocaleString()+' — '+(b.reason||'banned')+' ';
  const un=document.createElement('button');un.className='ghost';un.textContent='Unban';
  un.onclick=async()=>{if(!confirm('Unban this user?'))return;await api('/api/admin/bans/'+b.id,{method:'DELETE'});p.remove();};
  p.appendChild(un);$('bans').appendChild(p);});
}catch(e){$('bans').textContent='Failed: wrong token or server error.';}};
