const showOnly=id=>{if(typeof currentView!=='undefined'&&id!==currentView){currentView=null;clearInterval(pollTimer);}['empty','live','images','chats','bans','out','feedback'].forEach(x=>{const el=$(x);if(el)el.style.display=x===id?'':'none';});
  document.querySelectorAll('.tab').forEach(t=>t.classList.toggle('active',t.dataset.view===id));};
// Toasts and a soft confirm dialog instead of the browser's alert boxes.
function toast(msg,kind){const t=document.createElement('div');t.className='toast'+(kind?' '+kind:'');t.textContent=msg;$('toasts').appendChild(t);
  setTimeout(()=>{t.classList.add('out');setTimeout(()=>t.remove(),300);},2600);}
function ask(title,text,okLabel,danger=true){return new Promise(res=>{const ov=document.createElement('div');ov.className='modal';
  ov.innerHTML='<div class="modalbox"><h3></h3><p class="fine"></p><div class="modalbtns"><button class="ghost">Cancel</button><button class="primary small"></button></div></div>';
  ov.querySelector('h3').textContent=title;ov.querySelector('p').textContent=text||'';const [no,yes]=ov.querySelectorAll('button');yes.textContent=okLabel||'Confirm';if(danger)yes.classList.add('dangerbtn');
  const done=v=>{ov.classList.add('out');setTimeout(()=>ov.remove(),200);document.removeEventListener('keydown',key);res(v);};
  const key=e=>{if(e.key==='Escape')done(false);if(e.key==='Enter')done(true);};document.addEventListener('keydown',key);
  no.onclick=()=>done(false);yes.onclick=()=>done(true);ov.onclick=e=>{if(e.target===ov)done(false);};document.body.appendChild(ov);yes.focus();});}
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
$('forget').onclick=()=>{localStorage.removeItem('juAlapAdminToken');$('token').value='';toast('Token forgotten on this device');};
$('token').addEventListener('keydown',e=>{if(e.key==='Enter'){localStorage.setItem('juAlapAdminToken',$('token').value);$('loadLive').click();}});
async function api(path,opts={}){const r=await fetch(path,{...opts,headers:{'x-admin-token':$('token').value,'content-type':'application/json'}});if(!r.ok)throw new Error(r.status);return r.json();}
$('load').onclick=async()=>{showOnly('out');try{const d=await api('/api/admin/reports');$('out').innerHTML='';
 if(!d.reports.length)$('out').textContent='No reports.';
 d.reports.forEach(rep=>{const div=document.createElement('div');div.className='chatbox';
  const head=document.createElement('strong');head.textContent=rep.reason+' ['+(rep.status||'open')+'] — '+new Date(rep.at).toLocaleString();div.appendChild(head);
  const meta=document.createElement('p');meta.className='fine';meta.textContent='Reported: '+genderName(rep.reportedProfile.gender)+' · '+(rep.reportedProfile.hall||'?')+' · '+(rep.reportedProfile.dept||'?')+' '+(rep.reportedProfile.batch||'')+' · Reporter: '+genderName(rep.reporterProfile.gender)+' · '+(rep.reporterProfile.hall||'?')+' · '+(rep.reporterProfile.dept||'?')+' '+(rep.reporterProfile.batch||'');div.appendChild(meta);
  if(rep.reportedProfile.mood)div.classList.add('mood-'+rep.reportedProfile.mood);
  div.appendChild(chatView(rep.snapshot,'reporter',{reporter:'Reporter',reported:'Reported user'}));
  const ban=document.createElement('button');ban.className='ghost danger';ban.textContent='Ban reported user';
  ban.onclick=async()=>{await api('/api/admin/ban',{method:'POST',body:JSON.stringify({reportId:rep.id,reason:rep.reason})});ban.textContent='Banned';ban.disabled=true;toast('Reported user banned 🔨','bad');};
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
const MOOD={casual:'☕ Casual',date:'💙 Date',deep:'🌙 Deep',spicy:'🔥 Spicy 18+'};
const MOOD_ORDER=['spicy','date','deep','casual'];
const who=p=>[genderName(p.gender),p.hall,p.dept,p.batch?'Batch '+p.batch:''].filter(x=>x&&x!=='?').join(' · ');
async function banLive(sid,btn,label){if(!await ask('Ban '+(label||'this user')+'?','They are kicked from the chat and blocked.','Ban'))return false;
  await api('/api/admin/ban-live',{method:'POST',body:JSON.stringify({socketId:sid,reason:'admin ban'})});
  if(btn){btn.textContent='Banned';btn.disabled=true;}toast('User banned 🔨','bad');return true;}

// ---------- watch one user: side panel with their live chat ----------
let watchTimer=null,watchSig=null;
function closeWatch(){clearInterval(watchTimer);watchTimer=null;const d=$('watch');if(d){d.classList.add('out');setTimeout(()=>d.remove(),250);}document.removeEventListener('keydown',watchKey);}
const watchKey=e=>{if(e.key==='Escape')closeWatch();};
function watchUser(sid,u){closeWatch();watchSig=null;
  const ov=el('div','watchwrap');ov.id='watch';ov.onclick=e=>{if(e.target===ov)closeWatch();};
  const pane=el('aside','watchpane');const head=el('div','watchhead');
  const av=el('div','avatar g-'+(u.gender||'x'),u.gender==='F'?'👩':u.gender==='M'?'👨':'👤');
  const tt=el('div','watchwho');tt.append(el('strong',null,who(u)||'Unknown user'),el('span','fine',(MOOD[u.mood]||u.mood||'')));
  const x=el('button','ghost','✕');x.onclick=closeWatch;head.append(av,tt,x);
  const body=el('div','watchbody');const foot=el('div','watchfoot');
  pane.append(head,body,foot);ov.appendChild(pane);document.body.appendChild(ov);document.addEventListener('keydown',watchKey);
  const banMe=el('button','primary small dangerbtn','🔨 Ban this user');banMe.onclick=async()=>{if(await banLive(sid,banMe,'this user'))setTimeout(closeWatch,600);};
  const tick=async()=>{if(document.hidden)return;let d;try{d=await api('/api/admin/chats');}catch(e){body.textContent='Failed to load.';return;}
    const c=d.chats.find(c=>c.a.socketId===sid||c.b.socketId===sid);
    const sig=c?JSON.stringify(c):'none';if(sig===watchSig)return;watchSig=sig;
    const stick=body.scrollHeight-body.scrollTop-body.clientHeight<60;body.innerHTML='';foot.innerHTML='';foot.appendChild(banMe);
    if(!c){const h=el('div','hello');h.append(el('div','hello-emoji','💤'),el('h3',null,'Not in a chat right now'),el('p','fine','Waiting or idle. This updates live when they match.'));body.appendChild(h);return;}
    const me=c.a.socketId===sid?'A':'B',other=me==='A'?c.b:c.a;
    const info=el('div','watchinfo');const dur=el('span','fine');dur.append('💬 Chatting for ',timer(c.since),' · '+c.messages.length+' msgs');
    const pw=el('span','pchip g-'+(other.gender||'x'),'With: '+(who(other)||'stranger'));pw.title='Watch the partner';pw.onclick=()=>watchUser(other.socketId,other);
    info.append(dur,pw);body.appendChild(info);
    body.appendChild(chatView(c.messages,me,{[me]:'This user',[me==='A'?'B':'A']:'Partner'}));
    const banP=el('button','ghost danger','Ban partner');banP.onclick=()=>banLive(other.socketId,banP,'the partner');foot.prepend(banP);
    if(stick||!body.dataset.seen){body.scrollTop=body.scrollHeight;body.dataset.seen=1;}};
  tick();watchTimer=setInterval(tick,2000);}
// Live users: one box per gender+mood. Rows are keyed by user and updated in place, in a fixed
// order (join time), so nothing jumps while you read. Adds/removals wait while the pointer is on the list.
const liveRows=new Map();let liveHover=false;
const LCATS=[];MOOD_ORDER.forEach(m=>['M','F'].forEach(g=>LCATS.push({key:m+g,m,g})));
function buildLive(){const box=$('live');box.innerHTML='';liveBar(box);liveRows.clear();
  const stats=el('div','stats');stats.id='liveStats';['Online now','Waiting','Chatting','Reconnecting'].forEach(k=>{const t=el('div','stat');const v=el('span','statv','0');t.append(v,el('span','statk',k));stats.appendChild(t);});box.appendChild(stats);
  const board=el('div','livecats');board.id='liveCats';board.onmouseenter=()=>{liveHover=true;};board.onmouseleave=()=>{liveHover=false;};
  LCATS.forEach(c=>{const sec=el('section','livecat none mood-'+c.m+' cg-'+c.g);sec.id='cat-'+c.key;
    const h=el('div','livecathead');h.append(el('strong',null,(c.g==='M'?'♂ Male':'♀ Female')+' · '+MOOD[c.m]),el('span','count','0'));
    const tbl=el('table','livetable');const hr=el('tr');['Status','On site','In state','Hall','Dept','Batch','Msgs',''].forEach(t=>hr.appendChild(el('th',null,t)));
    tbl.appendChild(el('thead')).appendChild(hr);tbl.appendChild(el('tbody'));
    const wrap=el('div','tablewrap');wrap.appendChild(tbl);
    sec.append(h,wrap,el('p','fine empty','Nobody here right now.'));board.appendChild(sec);});
  box.appendChild(board);}
function makeLiveRow(){const tr=el('tr','clickrow');const r={tr,u:null,since:{}};
  r.st=el('td');r.stBadge=el('span','badge');r.prem=el('span','badge b-prem','⭐');r.priv=el('span','badge','🔒');r.st.append(r.stBadge,r.prem,r.priv);
  r.on=el('td');r.onT=timer(0);r.on.appendChild(r.onT);r.ins=el('td');r.insT=timer(0);r.ins.appendChild(r.insT);
  r.hall=el('td');r.dept=el('td');r.batch=el('td');r.msgs=el('td');
  r.act=el('td','acts');const view=el('button','ghost','👁 Watch');r.ban=el('button','ghost danger','Ban');
  r.ban.onclick=e=>{e.stopPropagation();banLive(r.u.socketId,r.ban);};r.act.append(view,r.ban);
  tr.append(r.st,r.on,r.ins,r.hall,r.dept,r.batch,r.msgs,r.act);tr.onclick=()=>watchUser(r.u.socketId,r.u);return r;}
function updateLiveRow(r,u){r.u=u;const [ic,name]=STATE[u.state]||['?',u.state];
  r.tr.className='clickrow st-'+u.state;r.stBadge.className='badge b-'+u.state;r.stBadge.textContent=ic+' '+name;
  r.prem.style.display=u.premium?'':'none';r.priv.style.display=u.private?'':'none';
  const set=(t,since)=>{t.dataset.since=since||'';t.textContent=since?fmtDur(Date.now()+clockOffset-since):'–';if(!since)delete t.dataset.since;};
  set(r.onT,u.onlineSince);set(r.insT,u.state==='waiting'?u.waitingSince:u.chatSince);
  const tx=(td,t)=>{if(td.textContent!==t)td.textContent=t;};
  tx(r.hall,u.hall||'?');tx(r.dept,u.dept||'?');tx(r.batch,u.batch||'?');tx(r.msgs,u.partnerId?String(u.messages):'–');
  r.tr.title=u.interests&&u.interests.length?'Interests: '+u.interests.join(', '):'';}
async function renderLive(){try{const d=await api('/api/admin/live');clockOffset=d.now-Date.now();
  if(!$('liveCats'))buildLive();if($('updated'))$('updated').dataset.at=Date.now();
  const count=s=>d.live.filter(u=>u.state===s).length;
  [d.online,count('waiting'),count('chatting'),count('reconnecting')].forEach((v,i)=>{const e=$('liveStats').children[i].firstChild;if(e.textContent!==String(v))e.textContent=String(v);});
  const groups={};LCATS.forEach(c=>groups[c.key]=[]);
  d.live.forEach(u=>{groups[(MOOD[u.mood]?u.mood:'casual')+(u.gender==='F'?'F':'M')].push(u);});
  const seen=new Set();
  LCATS.forEach(c=>{const sec=$('cat-'+c.key),tb=sec.querySelector('tbody');
    const list=groups[c.key].sort((a,b)=>((a.onlineSince||0)-(b.onlineSince||0))||(a.socketId<b.socketId?-1:1));
    list.forEach(u=>{let r=liveRows.get(u.socketId);if(!r){if(liveHover)return;r=makeLiveRow();liveRows.set(u.socketId,r);}
      seen.add(u.socketId);updateLiveRow(r,u);});
    if(!liveHover){list.forEach((u,i)=>{const r=liveRows.get(u.socketId);if(r&&tb.children[i]!==r.tr)tb.insertBefore(r.tr,tb.children[i]||null);});}
    });
  if(!liveHover)for(const [sid,r] of [...liveRows]){if(!seen.has(sid)){r.tr.remove();liveRows.delete(sid);}}
  LCATS.forEach(c=>{const sec=$('cat-'+c.key),n=sec.querySelector('tbody').children.length;sec.classList.toggle('none',!n);const ct=sec.querySelector('.count');if(ct.textContent!==String(n))ct.textContent=String(n);});
}catch(e){$('live').textContent='Failed: wrong token or server error.';clearInterval(pollTimer);}}
$('loadLive').onclick=()=>{showOnly('live');startPolling('live',renderLive,3000);};

$('loadImages').onclick=async()=>{showOnly('images');try{const d=await api('/api/admin/images');$('images').innerHTML='';
 const head=document.createElement('h3');head.textContent='All sent images: '+d.images.length;$('images').appendChild(head);
 for(const im of d.images){const box=document.createElement('div');box.className='chatbox imgcard';
  const img=document.createElement('img');img.className='imgthumb';img.title='Click to view sender';
  const r=await fetch('/api/image/'+im.id); if(r.ok){img.src=URL.createObjectURL(await r.blob());}
  const meta=document.createElement('p');meta.className='fine';meta.textContent=genderName(im.gender)+' · '+(im.hall||'?')+' · '+(im.dept||'?')+' · Batch '+(im.batch||'?')+' · '+(im.mood||'')+' · '+new Date(im.at).toLocaleString();
  const del=document.createElement('button');del.className='ghost';del.textContent='Delete image';
  del.onclick=async()=>{await api('/api/admin/images/'+im.id,{method:'DELETE'});box.remove();};
  const ban=document.createElement('button');ban.className='ghost danger';ban.textContent='Ban sender';
  ban.onclick=async()=>{if(!await ask('Ban this sender?','The image sender is blocked from the site.','Ban'))return;await api('/api/admin/ban-image-sender',{method:'POST',body:JSON.stringify({imageId:im.id})});ban.textContent='Banned';ban.disabled=true;toast('User banned 🔨','bad');};
  img.onclick=()=>{const ov=document.createElement('div');
   ov.className='viewer';
   ov.innerHTML='<button class="ghost closebtn">✕ Close</button><h2>Image sender</h2>';
   const big=document.createElement('img');big.src=img.src;big.className='bigimg';
   const info=document.createElement('div');
   info.innerHTML='<p><b>'+genderName(im.gender)+'</b></p><p>Hall: '+(im.hall||'?')+'</p><p>Department: '+(im.dept||'?')+'</p><p>Batch: '+(im.batch||'?')+'</p><p>Mood: '+(im.mood||'')+'</p><p>Sent: '+new Date(im.at).toLocaleString()+'</p>';
   ov.append(big,info);ov.querySelector('button').onclick=()=>ov.remove();document.body.appendChild(ov);};
  const view=document.createElement('button');view.className='primary small';view.textContent='View sender';view.onclick=()=>img.click();box.append(img,meta,view,del,ban);$('images').appendChild(box);}
}catch(e){$('images').textContent='Failed: wrong token or server error.';}};

let chatsHover=false;
async function renderChats(){try{const d=await api('/api/admin/chats');clockOffset=d.now-Date.now();
 const sig=JSON.stringify(d.chats);if($('updated'))$('updated').dataset.at=Date.now();if(sig===lastSig.chats||chatsHover)return;lastSig.chats=sig;const keepY=window.scrollY;$('chats').innerHTML='';liveBar($('chats'));
 const head=document.createElement('h3');head.textContent='Live chats: '+d.chats.length;$('chats').appendChild(head);
 // One box per mood, each holding that mood's live chats.
 const groups={};d.chats.forEach(c=>{const m=MOOD[c.a.mood]?c.a.mood:'casual';(groups[m]=groups[m]||[]).push(c);});
 const board=el('div','moodboard');
 MOOD_ORDER.forEach(m=>{const list=groups[m]||[];const sec=el('section','moodbox mood-'+m);
  const sh=el('div','moodhead');sh.append(el('strong',null,MOOD[m]),el('span','count',String(list.length)));sec.appendChild(sh);
  if(!list.length)sec.appendChild(el('p','fine empty','No chats right now.'));
  list.forEach(c=>{const box=el('div','chatbox mood-'+m);const dur=el('div','fine');dur.append('⏱ ',timer(c.since),' · '+c.messages.length+(c.messages.length===1?' message':' messages'));box.appendChild(dur);
   const pair=el('div','pair');[['A',c.a],['B',c.b]].forEach(([k,p],i)=>{const chip=el('button','pchip g-'+(p.gender||'x'),k+': '+who(p));chip.title='Watch this user';chip.onclick=()=>watchUser(p.socketId,p);pair.appendChild(chip);if(!i)pair.appendChild(el('span','fine','↔'));});
   box.appendChild(pair);box.appendChild(chatView(c.messages,'A',{A:'A',B:'B'}));
   [['Ban A',c.a.socketId],['Ban B',c.b.socketId]].forEach(([label,sid])=>{const ban=el('button','ghost danger',label);ban.onclick=()=>banLive(sid,ban,label.slice(4));box.appendChild(ban);});
   sec.appendChild(box);});
  board.appendChild(sec);});
 $('chats').appendChild(board);board.onmouseenter=()=>{chatsHover=true;};board.onmouseleave=()=>{chatsHover=false;};window.scrollTo(0,keepY);
}catch(e){$('chats').textContent='Failed: wrong token or server error.';clearInterval(pollTimer);}}
$('loadChats').onclick=()=>{showOnly('chats');startPolling('chats',renderChats,4000);};

// ---------- ban list: who, from where, and one click to unban ----------
const ago=t=>{if(!t)return '';const s=Math.max(0,(Date.now()-new Date(t))/1000);return s<60?'just now':s<3600?Math.floor(s/60)+'m ago':s<86400?Math.floor(s/3600)+'h ago':Math.floor(s/86400)+'d ago';};
const SOURCE={live:'🟢 Live user',report:'🚩 From report',image:'🖼️ Image sender',admin:'🛠️ Admin'};
function copyBtn(text){const b=el('button','copy','Copy');b.title='Copy IP';b.onclick=async()=>{try{await navigator.clipboard.writeText(text);b.textContent='Copied ✓';b.classList.add('ok');toast('IP copied: '+text);setTimeout(()=>{b.textContent='Copy';b.classList.remove('ok');},1400);}catch(e){toast('Copy failed','bad');}};return b;}
function banCard(b,i){const p=b.profile||{};const card=el('article','bancard');card.style.animationDelay=Math.min(i,12)*40+'ms';
  card.dataset.search=[b.ip,b.lastIp,b.reason,p.hall,p.dept,p.batch,genderName(p.gender),b.device].join(' ').toLowerCase();
  const head=el('div','banhead');const av=el('div','avatar',p.gender==='F'?'👩':p.gender==='M'?'👨':'👤');
  const who=el('div','banwho');who.append(el('strong',null,p.dept?(p.dept+(p.batch?' · Batch '+p.batch:'')):'Unknown user'),el('span','fine',(p.hall?p.hall+' · ':'')+'Banned '+ago(b.at)));
  head.append(av,who,el('span','badge reason',b.reason||'banned'));card.appendChild(head);
  const ipBox=el('div','ipbox'+(b.ip?'':' none'));ipBox.appendChild(el('span','iplabel','IP address'));
  if(b.ip){ipBox.append(el('code','ip',b.ip),copyBtn(b.ip));}else ipBox.appendChild(el('span','fine','Not captured yet. It fills in if they try to come back.'));
  card.appendChild(ipBox);
  const grid=el('dl','facts');const add=(k,v)=>{if(v==null||v==='')return;const d=el('div');d.append(el('dt',null,k),el('dd',null,v));grid.appendChild(d);};
  add('Gender',p.gender?genderName(p.gender):'');add('Hall',p.hall);add('Mood',p.mood?(MOOD[p.mood]||p.mood):'');
  add('Banned on',new Date(b.at).toLocaleString());add('Source',SOURCE[b.source]||'');add('Device ID',b.device?'#'+b.device:'');
  if(b.lastIp&&b.lastIp!==b.ip)add('Latest IP',b.lastIp);
  add('Tried to return',b.attempts?b.attempts+(b.attempts===1?' time':' times')+(b.lastSeenAt?' · last '+ago(b.lastSeenAt):''):'Not yet');
  card.appendChild(grid);
  const foot=el('div','banfoot');const un=el('button','primary small unban','Unban');
  un.onclick=async()=>{if(!await ask('Unban this user?',(b.ip?'IP '+b.ip+' ':'This user ')+'can use JU Alap again.','Unban',false))return;
    un.disabled=true;try{await api('/api/admin/bans/'+b.id,{method:'DELETE'});card.classList.add('leaving');setTimeout(renderBans,350);toast('Unbanned ✨','good');}catch(e){un.disabled=false;toast('Unban failed','bad');}};
  foot.appendChild(un);card.appendChild(foot);return card;}
function updateBanCount(){const n=document.querySelectorAll('.bancard').length;if($('banCount'))$('banCount').textContent=n;
  const g=$('banGrid');if(g&&!n&&!g.querySelector('.hello')){const h=el('div','hello');h.append(el('div','hello-emoji','🕊️'),el('h3',null,'No one is banned'),el('p','fine','Peaceful day on JU Alap.'));g.appendChild(h);}}
async function renderBans(){const box=$('bans');try{const d=await api('/api/admin/bans');box.innerHTML='';
  const bar=el('div','banbar');const title=el('h3');title.append('Banned users ',el('span','count',String(d.bans.length)));title.querySelector('.count').id='banCount';
  const q=el('input','search');q.type='search';q.placeholder='Search IP, hall, dept, reason…';
  const re=el('button','ghost','↻ Refresh');re.onclick=renderBans;bar.append(title,q,re);box.appendChild(bar);
  const withIp=d.bans.filter(b=>b.ip).length,back=d.bans.filter(b=>b.attempts).length;
  const stats=el('div','stats');[['Banned',d.bans.length],['With IP',withIp],['Tried to return',back],['Today',d.bans.filter(b=>Date.now()-new Date(b.at)<86400000).length]].forEach(([k,v])=>{const t=el('div','stat');t.append(el('span','statv',String(v)),el('span','statk',k));stats.appendChild(t);});box.appendChild(stats);
  const grid=el('div','bangrid');grid.id='banGrid';d.bans.forEach((b,i)=>grid.appendChild(banCard(b,i)));box.appendChild(grid);updateBanCount();
  q.oninput=()=>{const s=q.value.trim().toLowerCase();grid.querySelectorAll('.bancard').forEach(c=>c.classList.toggle('hidden',!!s&&!c.dataset.search.includes(s)));};
}catch(e){box.textContent='Failed: wrong token or server error.';}}
$('loadBans').onclick=()=>{showOnly('bans');renderBans();};

async function renderFeedback(){const box=$('feedback');try{const d=await api('/api/admin/feedback');box.innerHTML='';box.appendChild(el('h3',null,'Problems and suggestions: '+d.feedback.length));
  if(!d.feedback.length)box.appendChild(el('p','fine','Nothing yet.'));
  d.feedback.forEach(f=>{const it=el('div','fbitem');const h=el('strong',null,(f.kind==='problem'?'🐞 Problem':'💡 Suggestion')+' · '+new Date(f.at).toLocaleString());const p=el('p',null,f.text);const del=el('button','ghost danger','Delete');del.onclick=async()=>{await api('/api/admin/feedback/'+f.id,{method:'DELETE'});it.remove();};it.append(h,p,del);box.appendChild(it);});
}catch(e){box.textContent='Failed: wrong token or server error.';}}
$('loadFeedback').onclick=()=>{showOnly('feedback');renderFeedback();};
// Open the live view straight away when a token is saved.
if(savedToken)$('loadLive').click();else showOnly('empty');
