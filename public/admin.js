const showOnly=id=>{if(typeof currentView!=='undefined'&&id!==currentView){currentView=null;clearInterval(pollTimer);}['live','images','chats','bans','out'].forEach(x=>{const el=$(x);if(el)el.style.display=x===id?'':'none';});};
const genderName=g=>g==='F'?'Female':g==='M'?'Male':(g||'?');
const $=id=>document.getElementById(id);
// Whole chat as bubbles: `mine` side on the right, images shown inline, time on each message.
function chatView(msgs,mine,names){const box=document.createElement('div');box.className='transcript';
  const n=document.createElement('p');n.className='fine';n.textContent=msgs.length?('Full chat · '+msgs.length+(msgs.length===1?' message':' messages')):'No messages in this chat.';box.appendChild(n);
  msgs.forEach(m=>{const row=document.createElement('div');row.className='tmsg '+(m.who===mine?'tr':'tl')+(m.who==='reported'?' flag':'');
    const who=document.createElement('span');who.className='twho';who.textContent=(names[m.who]||m.who)+(m.at?' · '+new Date(m.at).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',second:'2-digit'}):'');
    const body=document.createElement('div');body.className='tbody';const im=/^\[image ([\w-]+)\]$/.exec(m.text||'');
    if(im){const i=document.createElement('img');i.src='/api/image/'+im[1];i.alt='Shared image';i.loading='lazy';i.onerror=()=>{body.textContent='[image expired or deleted]';};i.onclick=()=>window.open(i.src,'_blank');body.appendChild(i);}else body.textContent=m.text;
    if(m.reply){const q=document.createElement('span');q.className='tquote';const t=/^\[image [\w-]+\]$/.test(m.reply.text||'')?'📷 Photo':m.reply.text;q.textContent='↩ '+(names[m.reply.who]||m.reply.who)+': '+t;body.prepend(q);}
    row.append(who,body);
    if(m.reactions&&m.reactions.length){const r=document.createElement('span');r.className='treacts';r.textContent=m.reactions.map(x=>x.emoji+' by '+(names[x.who]||x.who)).join('  ');row.appendChild(r);}
    box.appendChild(row);});
  return box;}
const savedToken=localStorage.getItem('juAlapAdminToken');if(savedToken)$('token').value=savedToken;
$('token').addEventListener('change',()=>localStorage.setItem('juAlapAdminToken',$('token').value));
$('forget').onclick=()=>{localStorage.removeItem('juAlapAdminToken');$('token').value='';};
async function api(path,opts={}){const r=await fetch(path,{...opts,headers:{'x-admin-token':$('token').value,'content-type':'application/json'}});if(!r.ok)throw new Error(r.status);return r.json();}
$('load').onclick=async()=>{showOnly('out');try{const d=await api('/api/admin/reports');$('out').innerHTML='';
 if(!d.reports.length)$('out').textContent='No reports.';
 d.reports.forEach(rep=>{const div=document.createElement('div');div.className='chatbox';
  const head=document.createElement('strong');head.textContent=rep.reason+' ['+(rep.status||'open')+'] — '+new Date(rep.at).toLocaleString();div.appendChild(head);
  const meta=document.createElement('p');meta.className='fine';meta.textContent='Reported: '+genderName(rep.reportedProfile.gender)+' · '+(rep.reportedProfile.hall||'?')+' · '+(rep.reportedProfile.dept||'?')+' '+(rep.reportedProfile.batch||'')+' · Reporter: '+genderName(rep.reporterProfile.gender)+' · '+(rep.reporterProfile.hall||'?')+' · '+(rep.reporterProfile.dept||'?')+' '+(rep.reporterProfile.batch||'');div.appendChild(meta);
  if(rep.reportedProfile.mood)div.classList.add('mood-'+rep.reportedProfile.mood);
  div.appendChild(chatView(rep.snapshot,'reporter',{reporter:'Reporter',reported:'Reported user'}));
  const ban=document.createElement('button');ban.className='ghost danger';ban.textContent='Ban reported user';
  ban.onclick=async()=>{await api('/api/admin/ban',{method:'POST',body:JSON.stringify({reportId:rep.id,reason:rep.reason})});ban.textContent='Banned';};
  const sel=document.createElement('select');
  ['open','reviewed','resolved'].forEach(st=>{const o=document.createElement('option');o.value=st;o.textContent=st;if(st===(rep.status||'open'))o.selected=true;sel.appendChild(o);});
  sel.onchange=async()=>{await api('/api/admin/reports/'+rep.id+'/status',{method:'PATCH',body:JSON.stringify({status:sel.value})});};
  const del=document.createElement('button');del.className='ghost';del.textContent='Delete report';
  del.onclick=async()=>{await api('/api/admin/reports/'+rep.id,{method:'DELETE'});div.remove();};
  div.append(ban,sel,del);$('out').appendChild(div);});
}catch(e){$('out').textContent='Failed: wrong token or server error.';}};

// ---------- live data: auto-refresh + ticking timers ----------
let clockOffset=0, pollTimer=null, currentView=null, lastSig={};
const fmtDur=ms=>{if(ms==null||ms<0)ms=0;const s=Math.floor(ms/1000),h=Math.floor(s/3600),m=Math.floor(s%3600/60),r=s%60;return h?h+'h '+String(m).padStart(2,'0')+'m':m?m+'m '+String(r).padStart(2,'0')+'s':r+'s';};
const timer=since=>{const t=document.createElement('span');t.className='tick';if(since){t.dataset.since=since;t.textContent=fmtDur(Date.now()+clockOffset-since);}else t.textContent='–';return t;};
setInterval(()=>{const now=Date.now()+clockOffset;document.querySelectorAll('[data-since]').forEach(el=>{el.textContent=fmtDur(now-Number(el.dataset.since));});
  const u=$('updated');if(u&&u.dataset.at)u.textContent='Updated '+fmtDur(Date.now()-Number(u.dataset.at))+' ago';},1000);
const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e;};
function liveBar(container){const bar=el('div','livebar');const dot=el('span','livedot');const up=el('span','fine',' ');up.id='updated';up.dataset.at=Date.now();
  const lab=el('label','check');const cb=el('input');cb.type='checkbox';cb.id='autoRefresh';cb.checked=localStorage.getItem('juAlapAdminAuto')!=='off';
  cb.onchange=()=>{localStorage.setItem('juAlapAdminAuto',cb.checked?'on':'off');dot.classList.toggle('paused',!cb.checked);};dot.classList.toggle('paused',!cb.checked);
  lab.append(cb,' Auto-refresh');bar.append(dot,el('strong',null,'Live'),up,lab);container.appendChild(bar);}
function startPolling(view,fn,ms){['live','chats'].forEach(v=>{if(v!==view)$(v).innerHTML='';});currentView=view;clearInterval(pollTimer);lastSig[view]=null;fn();
  pollTimer=setInterval(()=>{if(currentView!==view||document.hidden)return;if($('autoRefresh')&&!$('autoRefresh').checked)return;fn();},ms);}
const STATE={waiting:['⏳','Waiting'],chatting:['💬','Chatting'],online:['•','Idle'],reconnecting:['⚡','Reconnecting']};
const MOOD={casual:'☕ Casual',date:'💙 Date',deep:'🌙 Deep'};
async function renderLive(){try{const d=await api('/api/admin/live');clockOffset=d.now-Date.now();
  const sig=JSON.stringify(d.live)+d.online;if($('updated'))$('updated').dataset.at=Date.now();if(sig===lastSig.live)return;lastSig.live=sig;
  const box=$('live');box.innerHTML='';liveBar(box);
  const count=s=>d.live.filter(u=>u.state===s).length;
  const stats=el('div','stats');[['Online now',d.online],['Waiting',count('waiting')],['Chatting',count('chatting')],['Reconnecting',count('reconnecting')]].forEach(([k,v])=>{const t=el('div','stat');t.append(el('span','statv',String(v)),el('span','statk',k));stats.appendChild(t);});box.appendChild(stats);
  if(!d.live.length){box.appendChild(el('p','fine','Nobody has joined yet.'));return;}
  const order={waiting:0,reconnecting:1,chatting:2,online:3};
  const list=[...d.live].sort((a,b)=>(order[a.state]-order[b.state])||((a.onlineSince||0)-(b.onlineSince||0)));
  const wrap=el('div','tablewrap');const tbl=el('table','livetable');const hr=el('tr');
  ['Status','On site','In state','Mood','Gender','Hall','Dept','Batch','Msgs',''].forEach(h=>hr.appendChild(el('th',null,h)));tbl.appendChild(el('thead')).appendChild(hr);
  const tb=el('tbody');list.forEach(u=>{const tr=el('tr','st-'+u.state);const [ic,name]=STATE[u.state]||['?',u.state];
    const st=el('td');st.appendChild(el('span','badge b-'+u.state,ic+' '+name));if(u.premium)st.appendChild(el('span','badge b-prem','⭐'));if(u.private)st.appendChild(el('span','badge','🔒'));
    const on=el('td');on.appendChild(timer(u.onlineSince));
    const ins=el('td');ins.appendChild(timer(u.state==='waiting'?u.waitingSince:u.chatSince));
    const md=el('td');md.appendChild(el('span','badge mb-'+u.mood,MOOD[u.mood]||u.mood));
    const tds=[genderName(u.gender),u.hall||'?',u.dept||'?',u.batch||'?',u.partnerId?String(u.messages):'–'];
    tr.append(st,on,ins,md,...tds.map(t=>el('td',null,t)));
    if(u.interests&&u.interests.length)tr.title='Interests: '+u.interests.join(', ');
    const act=el('td');const ban=el('button','ghost danger','Ban');
    ban.onclick=async()=>{if(!confirm('Ban this device?'))return;await api('/api/admin/ban-live',{method:'POST',body:JSON.stringify({socketId:u.socketId,reason:'false information / admin ban'})});ban.textContent='Banned';ban.disabled=true;};
    act.appendChild(ban);tr.appendChild(act);tb.appendChild(tr);});
  tbl.appendChild(tb);wrap.appendChild(tbl);box.appendChild(wrap);
}catch(e){$('live').textContent='Failed: wrong token or server error.';clearInterval(pollTimer);}}
$('loadLive').onclick=()=>{showOnly('live');startPolling('live',renderLive,3000);};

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

async function renderChats(){try{const d=await api('/api/admin/chats');clockOffset=d.now-Date.now();
 const sig=JSON.stringify(d.chats);if($('updated'))$('updated').dataset.at=Date.now();if(sig===lastSig.chats)return;lastSig.chats=sig;$('chats').innerHTML='';liveBar($('chats'));
 const head=document.createElement('h3');head.textContent='Live chats: '+d.chats.length;$('chats').appendChild(head);
 d.chats.forEach(c=>{const box=document.createElement('div');box.className='chatbox';const dur=el('div','fine');dur.append('Chatting for ',timer(c.since),' · '+c.messages.length+(c.messages.length===1?' message':' messages'));box.appendChild(dur);
  const title=document.createElement('strong');
  title.textContent='A: '+genderName(c.a.gender)+' · '+c.a.hall+' · '+c.a.dept+' · Batch '+c.a.batch+'  |  B: '+genderName(c.b.gender)+' · '+c.b.hall+' · '+c.b.dept+' · Batch '+c.b.batch;
  box.appendChild(title);
  box.classList.add('mood-'+(c.a.mood||'casual'));box.appendChild(chatView(c.messages,'A',{A:'A',B:'B'}));
  [['Ban A',c.a.socketId],['Ban B',c.b.socketId]].forEach(([label,sid])=>{
    const ban=document.createElement('button');ban.className='ghost danger';ban.textContent=label;
    ban.onclick=async()=>{if(!confirm('Ban this user?'))return;await api('/api/admin/ban-live',{method:'POST',body:JSON.stringify({socketId:sid,reason:'wrong information / admin ban'})});ban.textContent='Banned';ban.disabled=true;};
    box.appendChild(ban);});
  $('chats').appendChild(box);});
}catch(e){$('chats').textContent='Failed: wrong token or server error.';clearInterval(pollTimer);}}
$('loadChats').onclick=()=>{showOnly('chats');startPolling('chats',renderChats,4000);};

$('loadBans').onclick=async()=>{showOnly('bans');try{const d=await api('/api/admin/bans');$('bans').innerHTML='';
 const head=document.createElement('h3');head.textContent='Banned users: '+d.bans.length;$('bans').appendChild(head);
 d.bans.forEach(b=>{const p=document.createElement('p');p.className='fine';
  p.textContent=new Date(b.at).toLocaleString()+' — '+(b.reason||'banned')+' ';
  const un=document.createElement('button');un.className='ghost';un.textContent='Unban';
  un.onclick=async()=>{if(!confirm('Unban this user?'))return;await api('/api/admin/bans/'+b.id,{method:'DELETE'});p.remove();};
  p.appendChild(un);$('bans').appendChild(p);});
}catch(e){$('bans').textContent='Failed: wrong token or server error.';}};

// Open the live view straight away when a token is saved.
if(savedToken)$('loadLive').click();
