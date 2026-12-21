const DEPARTMENTS = ['Economics','English','Bangla','History','Philosophy','International Relations','Government and Politics','Public Administration','Anthropology','Geography and Environment','Urban and Regional Planning','Archaeology','Mathematics','Statistics','Physics','Chemistry','Biochemistry and Molecular Biology','Microbiology','Botany','Zoology','Environmental Sciences','Geological Sciences','Computer Science and Engineering','Information Technology','Pharmacy','Public Health and Informatics','Business Administration','Finance and Banking','Marketing','Accounting and Information Systems','Management Studies','Drama and Dramatics','Fine Arts','Law and Justice','Journalism and Media Studies','Other'];
const $ = id => document.getElementById(id);
const INTERESTS = ['Music','Football','Movies','Books','Travel','Food','Photography','Politics','Tech','Art','Nature','Adda'];
let selectedMood = null;
const selectedInterests = new Set();
INTERESTS.forEach(name => {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'chip'; b.textContent = name;
  b.addEventListener('click', () => {
    if (selectedInterests.has(name)) selectedInterests.delete(name);
    else if (selectedInterests.size < 5) selectedInterests.add(name);
    b.classList.toggle('selected', selectedInterests.has(name)); saveProfile();
  });
  $('interests')?.appendChild(b);
});
const MOODS = {
  casual: { label: '☕ Casual Talk', title: 'Casual Talk', sub: 'Light adda with a JU stranger', placeholder: 'Write a message…', intro: 'Casual Talk connected. Say hi, keep it light and kind.' },
  date: { label: '💙 Date', title: 'Date', sub: 'Romantic mood, respect first', placeholder: 'Say something sweet…', intro: 'Date mood connected. Be respectful, no pressure, no personal information unless you want to share.' },
  deep: { label: '🌙 Deep Talk', title: 'Deep Talk', sub: 'Slow, honest conversation', placeholder: 'Share what is on your mind…', intro: 'Deep Talk connected. Listen first, judge less.' },
  spicy: { label: '🔥 Spicy Talk 18+', title: 'Spicy Talk', sub: '18+ flirty talk, no explicit content', placeholder: 'Say something flirty…', intro: '🔥 Spicy Talk 18+ connected. Flirty talk only. No explicit or NSFW content, no pressure. Report anyone who crosses the line.' }
};
function updateStart() {
  const filled = $('hall').value.trim() && $('dept').value && /^\d{2}$/.test($('batch').value.trim());
  const hasGender = !!$('gender').value;
  const ready = !!selectedMood && hasGender && filled && $('agree').checked;
  $('startBtn').disabled = !ready;
  $('startBtn').textContent = !selectedMood ? 'Select a mood first' : (!hasGender ? 'Select your gender' : (!filled ? 'Fill verification information' : (!$('agree').checked ? 'Tick the box above' : 'Start chatting →')));
}
function saveProfile(){try{localStorage.setItem('jusa_profile',JSON.stringify({gender:$('gender').value,hall:$('hall').value,dept:$('dept').value,batch:$('batch').value,mood:selectedMood,interests:[...selectedInterests]}));}catch(e){}}
['gender','hall','dept','batch'].forEach(id => $(id).addEventListener('input', () => { saveProfile(); updateStart(); }));
function setMood(mood) {
  selectedMood = MOODS[mood] ? mood : null;
  if (!selectedMood) return;
  document.body.className = 'mood-' + selectedMood;
  document.querySelectorAll('.mood').forEach(x => x.classList.toggle('selected', x.dataset.mood === selectedMood));
  $('msgInput').placeholder = MOODS[selectedMood].placeholder;
  saveProfile(); updateStart();
}
document.querySelectorAll('.mood').forEach(b => b.addEventListener('click', () => setMood(b.dataset.mood)));
document.body.className = 'mood-casual';
DEPARTMENTS.forEach(d => { const o = document.createElement('option'); o.value = d; o.textContent = d; $('dept').appendChild(o); const o2=o.cloneNode(true); $('prefDeptName').appendChild(o2); });
try{const sp=JSON.parse(localStorage.getItem('jusa_profile')||'null');if(sp){if(sp.gender)$('gender').value=sp.gender;if(sp.hall)$('hall').value=sp.hall;if(sp.dept)$('dept').value=sp.dept;if(sp.batch)$('batch').value=sp.batch;(sp.interests||[]).forEach(n=>{if(INTERESTS.includes(n)&&selectedInterests.size<5)selectedInterests.add(n);});document.querySelectorAll('#interests .chip').forEach(c=>c.classList.toggle('selected',selectedInterests.has(c.textContent)));if(sp.mood&&MOODS[sp.mood])setMood(sp.mood);}}catch(e){}
try{const pt=localStorage.getItem('jusa_premium');if(pt)$('premiumToken').value=pt;
 if(new URLSearchParams(location.search).get('premium')==='1'||pt)$('premiumBox').classList.remove('hidden');}catch(e){}
$('premiumToken').addEventListener('change',()=>{try{localStorage.setItem('jusa_premium',$('premiumToken').value);}catch(e){}});
updateStart();

let clientId = localStorage.getItem('jusa_client_id');
if (!clientId) { clientId = crypto.randomUUID(); localStorage.setItem('jusa_client_id', clientId); }
let tabId = sessionStorage.getItem('jusa_tab_id');
if (!tabId) { tabId = crypto.randomUUID(); sessionStorage.setItem('jusa_tab_id', tabId); }

const socket = io({ reconnection: true, reconnectionAttempts: Infinity, reconnectionDelay: 500, reconnectionDelayMax: 5000, timeout: 20000 });
setInterval(() => { if (socket.connected) socket.emit('heartbeat'); }, 20000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && !socket.connected) socket.connect(); });
window.addEventListener('online', () => { if (!socket.connected) socket.connect(); });
let matched = false, typingTimer = null, joined = false, firstConnect = true;

$('agree').addEventListener('change', updateStart);

function saveState() {
  try {
    const msgs = [...$('messages').children].map(d => ({ text: d.textContent, cls: d.className.replace('msg ', '') }));
    sessionStorage.setItem('jusa_state', JSON.stringify({ joined, dept: $('dept').value, batch: $('batch').value, mood: selectedMood, interests: [...selectedInterests], msgs: msgs.slice(-50) }));
  } catch (e) {}
}
function addMsg(text, cls, m) {
  const div = document.createElement('div');
  div.className = 'msg ' + cls;
  if (m && m.id) { decorate(div, m); const t = document.createElement('span'); t.className = 'mtext'; t.textContent = text; div.appendChild(t); renderReactions(div, m.reactions); }
  else div.textContent = text;
  $('messages').appendChild(div);
  $('messages').scrollTop = $('messages').scrollHeight;
  saveState();
}
function showChat(status, sub) {
  $('landing').classList.add('hidden'); $('genderPage').classList.add('hidden'); $('chat').classList.remove('hidden');
  $('partnerTitle').textContent = status; $('partnerSub').textContent = sub || 'JU student';
  setPartnerGender(null);
}
// Stranger's gender: colored badge in the chat header and a tint on their bubbles.
function setPartnerGender(g) {
  const b = $('partnerGender'), ok = g === 'M' || g === 'F';
  b.className = 'gbadge' + (ok ? ' g-' + g : ' hidden');
  b.textContent = g === 'M' ? '♂ Male' : g === 'F' ? '♀ Female' : '';
  $('chat').classList.toggle('partner-M', g === 'M'); $('chat').classList.toggle('partner-F', g === 'F');
}
function profile() {
  return { clientId: $('premiumToken').value ? tabId : clientId, dept: $('dept').value, batch: $('batch').value.trim(), prefDept: $('prefDept').checked, prefBatch: $('prefBatch').checked, mood: selectedMood, interests: [...selectedInterests], gender: $('gender').value, hall: $('hall').value.trim(), premiumToken: $('premiumToken').value, prefGender: $('prefGender').value, prefDeptName: $('prefDeptName').value, prefBatchNum: $('prefBatchNum').value.trim(), roomCode: $('roomCode').value.trim() };
}

// Gender is required on the homepage for every mood.
function paintGender() { document.querySelectorAll('.gmbtn').forEach(b => b.classList.toggle('picked', b.dataset.g === $('gender').value)); }
document.querySelectorAll('.gmbtn').forEach(b => b.addEventListener('click', () => { $('gender').value = b.dataset.g; paintGender(); saveProfile(); updateStart(); }));
paintGender(); updateStart();
// Start -> chat. Spicy Talk asks for gender a second time on its own page, and it must match.
$('startBtn').addEventListener('click', () => {
  if (!selectedMood || !$('gender').value) return;
  if (selectedMood !== 'spicy') { startChat(); return; }
  document.querySelectorAll('.gcard').forEach(c => c.classList.remove('picked'));
  $('gMismatch').classList.add('hidden');
  $('landing').classList.add('hidden'); $('genderPage').classList.remove('hidden'); window.scrollTo(0, 0);
});
$('genderBack').addEventListener('click', () => { $('genderPage').classList.add('hidden'); $('landing').classList.remove('hidden'); });
document.querySelectorAll('.gcard').forEach(c => c.addEventListener('click', () => {
  if (c.dataset.g !== $('gender').value) {
    const w = $('gMismatch');
    w.textContent = 'This does not match your homepage choice (' + ($('gender').value === 'M' ? 'Male' : 'Female') + '). Pick the same gender, or go Back to change it.';
    w.classList.remove('hidden'); c.classList.remove('shake'); void c.offsetWidth; c.classList.add('shake');
    return;
  }
  $('gMismatch').classList.add('hidden');
  document.querySelectorAll('.gcard').forEach(x => x.classList.toggle('picked', x === c));
  setTimeout(startChat, 260);
}));
function startChat() {
  showChat('Finding your ' + MOODS[selectedMood].title + ' stranger…', MOODS[selectedMood].sub);
  $('messages').innerHTML = '';
  addMsg('Matching… waiting for someone from JU.', 'system');
  joined = true; saveState();
  socket.emit('join_queue', profile());
}

socket.on('connect', () => {
  if (firstConnect) { firstConnect = false; return; }
  if (joined && !$('chat').classList.contains('hidden')) {
    matched = false;
    showChat('Reconnecting…', 'Finding a stranger again');
    addMsg('Connection lost. Reconnecting…', 'system');
    socket.emit('join_queue', profile());
  }
});
socket.on('disconnect', () => {
  if (joined && !$('chat').classList.contains('hidden')) {
    matched = false;
    showChat('Connection lost', 'Reconnecting…');
  }
});
socket.on('online_count', n => { $('onlineCount').textContent = n; });
socket.on('waiting', ({ moodCounts = {}, yourMood, holding } = {}) => {
  if (matched) return;
  if (holding) { showChat('Waiting for your last stranger…', 'They dropped. We will try to reconnect you first.'); $('moodSwitch').classList.add('hidden'); return; }
  showChat('Finding your ' + MOODS[selectedMood].title + ' stranger…', 'Waiting in ' + MOODS[selectedMood].label);
  const others = Object.keys(MOODS).filter(m => m !== selectedMood);
  const waitingOthers = others.reduce((n, m) => n + (moodCounts[m] || 0), 0);
  const panel = $('moodSwitch');
  if ((moodCounts[selectedMood] || 0) <= 1 && waitingOthers > 0) {
    panel.innerHTML = '<strong>No one is waiting in ' + MOODS[selectedMood].label + ' right now.</strong><span>Shift to another mood?</span>';
    others.forEach(m => {
      const b = document.createElement('button');
      b.className = 'ghost'; b.textContent = MOODS[m].label + ' (' + (moodCounts[m] || 0) + ' waiting)';
      b.addEventListener('click', () => {
        setMood(m); matched = false; panel.classList.add('hidden');
        $('messages').innerHTML = '';
        showChat('Finding your ' + MOODS[m].title + ' stranger…', MOODS[m].sub);
        addMsg('Shifted to ' + MOODS[m].label + '. Matching…', 'system');
        saveState(); socket.emit('join_queue', profile());
      });
      panel.appendChild(b);
    });
    panel.classList.remove('hidden');
  } else {
    panel.classList.add('hidden');
  }
});
let reconnectTimer = null;
socket.on('partner_reconnecting', () => {
  $('typing').classList.add('hidden');
  addMsg('Stranger disconnected. Waiting for them to reconnect…', 'system');
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => {
    if (!matched) return;
    const panel = $('moodSwitch');
    panel.innerHTML = '<strong>Stranger is taking long to reconnect.</strong><span>You can wait, or find a new stranger.</span>';
    const b = document.createElement('button');
    b.className = 'ghost'; b.textContent = 'Find new stranger →';
    b.addEventListener('click', () => { panel.classList.add('hidden'); $('nextBtn').click(); });
    panel.appendChild(b);
    panel.classList.remove('hidden');
  }, 15000);
});
socket.on('partner_back', () => { clearTimeout(reconnectTimer); $('moodSwitch').classList.add('hidden'); addMsg('Stranger reconnected.', 'system'); });
socket.on('matched', ({ partner, resumed, reunited, history }) => {
  $('moodSwitch').classList.add('hidden');
  matched = true;
  if (partner.mood) setMood(partner.mood);
  const bits = [MOODS[selectedMood].label];
  if ((partner.interests || []).length) bits.push(partner.interests.join(', '));
  // Gender shows as the colored badge for everyone; premium also sees hall, department and batch here.
  if (partner.hall || partner.dept || partner.batch) { const id=[partner.hall, partner.dept, partner.batch?'Batch '+partner.batch:''].filter(Boolean); bits.push((selectedMood==='spicy'?'🔥 ':selectedMood==='date'?'💙 ':'⭐ ')+id.join(' · ')); }
  showChat(MOODS[selectedMood].title + ' connected', bits.join(' • '));
  setPartnerGender(partner.gender);
  if (resumed && history) {
    $('messages').innerHTML = '';
    history.forEach(m => { const im = /^\[image ([\w-]+)\]$/.exec(m.text); if (im) addImage('/api/image/' + im[1], m.mine ? 'me' : 'them', m); else addMsg(m.text, m.mine ? 'me' : 'them', m); });
    addMsg(reunited ? 'You are back with the same stranger you were talking to.' : 'Reconnected with the same stranger. Your chat is back.', 'system');
  } else {
    addMsg(MOODS[selectedMood].intro, 'system');
  }
  $('msgInput').focus();
});
socket.on('message', m => { $('typing').classList.add('hidden'); addMsg(m.text, 'them', m); });
socket.on('message_sent', m => addMsg(m.text, 'me', m));
function addImage(url, cls, m){const d=document.createElement('div');d.className='msg '+cls;if(m&&m.id)decorate(d,m);const i=document.createElement('img');i.src=url;i.alt='Shared image';i.className='chatimg';i.draggable=false;i.onclick=()=>{if(!d.dataset.dragged)window.open(url,'_blank');};d.appendChild(i);if(m)renderReactions(d,m.reactions);$('messages').appendChild(d);$('messages').scrollTop=$('messages').scrollHeight;}
socket.on('image', ({url,id}) => { $('typing').classList.add('hidden'); addImage(url,'them',{id}); });
socket.on('image_sent', ({url,id}) => addImage(url,'me',{id}));
$('imgBtn').onclick=()=>{ if(!matched){addMsg('Connect with a stranger first.','system');return;}
 const old=document.getElementById('imgMenu'); if(old){old.remove();return;}
 const menu=document.createElement('div');menu.id='imgMenu';
 const gal=document.createElement('button');gal.type='button';gal.className='ghost';gal.textContent='🖼️ Choose from gallery';
 gal.onclick=()=>{menu.remove();$('imgFile').click();};
 const cam=document.createElement('button');cam.type='button';cam.className='ghost';cam.textContent='📸 Take photo';
 cam.onclick=()=>{menu.remove();$('camFile').click();};
 menu.append(gal,cam);$('sendForm').style.position='relative';$('sendForm').appendChild(menu); };
async function sendImageFile(f){
  if(!f) return;
  if(f.size>8*1024*1024){addMsg('Image is too large.','system');return;}
  const bmp=await createImageBitmap(f); const scale=Math.min(1,1280/Math.max(bmp.width,bmp.height));
  const c=document.createElement('canvas'); c.width=Math.round(bmp.width*scale); c.height=Math.round(bmp.height*scale);
  c.getContext('2d').drawImage(bmp,0,0,c.width,c.height);
  socket.emit('image',{dataUrl:c.toDataURL('image/jpeg',0.82)});
}
$('camFile').addEventListener('change', e=>{ sendImageFile(e.target.files[0]); e.target.value=''; });
$('imgFile').addEventListener('change', async e=>{
  const f=e.target.files[0]; e.target.value=''; if(!f) return;
  if(f.size>8*1024*1024){addMsg('Image is too large.','system');return;}
  const bmp=await createImageBitmap(f); const scale=Math.min(1,1280/Math.max(bmp.width,bmp.height));
  const c=document.createElement('canvas'); c.width=Math.round(bmp.width*scale); c.height=Math.round(bmp.height*scale);
  c.getContext('2d').drawImage(bmp,0,0,c.width,c.height);
  socket.emit('image',{dataUrl:c.toDataURL('image/jpeg',0.82)});
});
socket.on('system', text => addMsg(text, 'system'));
socket.on('typing', on => $('typing').classList.toggle('hidden', !on || !matched));
socket.on('partner_left', ({ reason } = {}) => {
  $('typing').classList.add('hidden'); clearTimeout(reconnectTimer); $('moodSwitch').classList.add('hidden');
  matched = false;
  showChat('Stranger left', 'Press Next to connect with someone new');
  addMsg(reason === 'timeout' ? 'The stranger lost connection. Press Next: if they come back in the next few minutes, you will be matched with them first.' : 'The stranger ended the chat.', 'system');
});
socket.on('verification_required', () => {
  joined = false; matched = false;
  sessionStorage.removeItem('jusa_state');
  $('chat').classList.add('hidden'); $('landing').classList.remove('hidden');
  updateStart();
  alert('Please fill gender, hall, department and batch. If anything is wrong, your device will be banned.');
});
socket.on('replaced', () => {
  joined = false; matched = false; sessionStorage.removeItem('jusa_state');
  showChat('Chat moved', 'This chat continues in your other tab or window');
  addMsg('This chat was opened in another tab or window, so it continues there.', 'system');
});
socket.on('banned', () => { addMsg('You are banned for breaking the rules.', 'system'); });

$('sendForm').addEventListener('submit', e => {
  e.preventDefault();
  const text = $('msgInput').value.trim();
  if (!text || !matched) return;
  socket.emit('message', replyTarget ? { text, replyTo: replyTarget } : text);
  socket.emit('typing', false);
  $('msgInput').value = ''; clearReply();
});
$('msgInput').addEventListener('input', () => {
  socket.emit('typing', true);
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => socket.emit('typing', false), 1200);
});

$('nextBtn').addEventListener('click', () => {
  matched = false; $('messages').innerHTML = '';
  showChat('Finding a stranger…', 'Waiting for someone new');
  socket.emit('next');
});
function goBack() {
  matched = false; joined = false; sessionStorage.removeItem('jusa_state'); socket.emit('leave');
  $('chat').classList.add('hidden'); $('landing').classList.remove('hidden');
}
$('leaveBtn').addEventListener('click', goBack);
$('backBtn').addEventListener('click', goBack);
$('blockBtn').addEventListener('click', () => {
  matched = false; $('messages').innerHTML = '';
  showChat('Blocked. Finding a new stranger…', 'You will not match with this person again');
  socket.emit('block');
});
$('reportBtn').addEventListener('click', () => $('reportDialog').showModal());
$('sendReport').addEventListener('click', () => socket.emit('report', { reason: $('reportReason').value }));

sessionStorage.removeItem('jusa_state');

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
let installPrompt = null;
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault(); installPrompt = e;
  $('installBtn').classList.remove('hidden');
});
$('installBtn').addEventListener('click', async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice;
  installPrompt = null;
  $('installBtn').classList.add('hidden');
});

// Header logo acts as the homepage button: in a chat it goes back to the start screen without reloading.
$('homeLogo').addEventListener('click', (e) => {
  e.preventDefault();
  if (!$('chat').classList.contains('hidden')) goBack();
  window.scrollTo({ top: 0, behavior: 'smooth' });
});

// ---------- reply (swipe right) and react (hold 1 second) ----------
const REACTIONS = ['❤️', '😂', '😮', '😢', '👍', '🔥'];
const HOLD_MS = 1000, SWIPE_PX = 60;
const msgsEl = $('messages');
let replyTarget = null, gest = null, lastPtr = 'mouse', picker = null;
const snipText = t => /^\[image [\w-]+\]$/.test(t || '') ? '📷 Photo' : (t || '');
const byId = id => msgsEl.querySelector('[data-id="' + CSS.escape(id) + '"]');
function bubbleText(div) { const t = div.querySelector('.mtext'); return t ? t.textContent : (div.querySelector('img') ? '📷 Photo' : ''); }

function decorate(div, m) {
  div.dataset.id = m.id;
  if (!m.reply) return;
  const q = document.createElement('div'); q.className = 'quote';
  const w = document.createElement('b'); w.textContent = m.reply.mine ? 'You' : 'Stranger';
  const t = document.createElement('span'); t.textContent = snipText(m.reply.text);
  q.append(w, t);
  q.addEventListener('click', e => {
    e.stopPropagation();
    const o = byId(m.reply.id); if (!o) return;
    o.scrollIntoView({ behavior: 'smooth', block: 'center' });
    o.classList.remove('flash'); void o.offsetWidth; o.classList.add('flash');
  });
  div.appendChild(q);
}
function renderReactions(div, list) {
  const old = div.querySelector('.reacts'); if (old) old.remove();
  div.classList.toggle('has-react', !!(list && list.length));
  if (!list || !list.length) return;
  const counts = {};
  list.forEach(x => { const c = counts[x.emoji] = counts[x.emoji] || { n: 0, mine: false }; c.n++; if (x.mine) c.mine = true; });
  const r = document.createElement('div'); r.className = 'reacts';
  Object.entries(counts).forEach(([e, c]) => { const b = document.createElement('span'); b.className = 'react' + (c.mine ? ' mine' : ''); b.textContent = e + (c.n > 1 ? ' ' + c.n : ''); r.appendChild(b); });
  r.addEventListener('click', e => { e.stopPropagation(); openPicker(div); });
  div.appendChild(r);
}
socket.on('reaction', ({ id, reactions }) => { const d = byId(id); if (d) renderReactions(d, reactions); });

// reply bar above the input
const replyBar = document.createElement('div');
replyBar.className = 'replybar hidden';
replyBar.innerHTML = '<div class="rb-body"><b></b><span></span></div><button type="button" class="rb-x" aria-label="Cancel reply">✕</button>';
$('sendForm').before(replyBar);
replyBar.querySelector('.rb-x').addEventListener('click', clearReply);
function setReply(div) {
  if (!matched || !div.dataset.id) return;
  replyTarget = div.dataset.id;
  replyBar.querySelector('b').textContent = 'Replying to ' + (div.classList.contains('me') ? 'yourself' : 'Stranger');
  replyBar.querySelector('span').textContent = bubbleText(div);
  replyBar.classList.remove('hidden');
  $('msgInput').focus();
  if (navigator.vibrate) navigator.vibrate(10);
}
function clearReply() { replyTarget = null; replyBar.classList.add('hidden'); }
$('msgInput').addEventListener('keydown', e => { if (e.key === 'Escape') { clearReply(); closePicker(); } });
socket.on('matched', clearReply);
socket.on('partner_left', () => { clearReply(); closePicker(); });

// emoji picker
function closePicker() {
  if (picker) { picker.remove(); picker = null; }
  msgsEl.querySelectorAll('.msg.picked').forEach(x => x.classList.remove('picked'));
}
function openPicker(div) {
  if (!matched || !div.dataset.id) return;
  closePicker();
  div.classList.add('picked');
  picker = document.createElement('div'); picker.className = 'picker';
  REACTIONS.forEach(e => {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = e;
    b.addEventListener('click', () => { socket.emit('react', { id: div.dataset.id, emoji: e }); closePicker(); });
    picker.appendChild(b);
  });
  const rb = document.createElement('button'); rb.type = 'button'; rb.className = 'pk-reply'; rb.textContent = '↩ Reply';
  rb.addEventListener('click', () => { closePicker(); setReply(div); });
  picker.appendChild(rb);
  $('chat').appendChild(picker);
  const cr = $('chat').getBoundingClientRect(), br = div.getBoundingClientRect();
  const pw = picker.offsetWidth, ph = picker.offsetHeight;
  let top = br.top - cr.top - ph - 8; if (top < 64) top = br.bottom - cr.top + 8;
  let left = div.classList.contains('me') ? br.right - cr.left - pw : br.left - cr.left;
  left = Math.max(8, Math.min(left, cr.width - pw - 8));
  picker.style.top = top + 'px'; picker.style.left = left + 'px';
  if (navigator.vibrate) navigator.vibrate(20);
}
document.addEventListener('pointerdown', e => { if (picker && !picker.contains(e.target)) closePicker(); }, true);
msgsEl.addEventListener('scroll', () => { if (picker && !gest) closePicker(); });

// gestures on bubbles
msgsEl.addEventListener('pointerdown', e => {
  lastPtr = e.pointerType;
  const d = e.target.closest('.msg[data-id]');
  if (!d || e.button > 0 || e.target.closest('.quote,.reacts')) return;
  delete d.dataset.dragged;
  d.classList.add('holding');
  gest = { d, x: e.clientX, y: e.clientY, dx: 0, id: e.pointerId, swiping: false,
    timer: setTimeout(() => { if (gest && gest.d === d && !gest.swiping) { d.classList.remove('holding'); d.dataset.dragged = '1'; openPicker(d); gest = null; } }, HOLD_MS) };
});
msgsEl.addEventListener('pointermove', e => {
  if (!gest || e.pointerId !== gest.id) return;
  const dx = e.clientX - gest.x, dy = e.clientY - gest.y;
  if (!gest.swiping) {
    if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) return endGesture(false);
    if (dx > 10 && dx > Math.abs(dy)) {
      gest.swiping = true; clearTimeout(gest.timer);
      gest.d.classList.remove('holding'); gest.d.classList.add('swiping');
      try { msgsEl.setPointerCapture(e.pointerId); } catch (_) {}
    } else if (Math.abs(dx) > 10) return endGesture(false);
  }
  if (gest.swiping) {
    gest.dx = Math.max(0, dx);
    gest.d.style.transform = 'translateX(' + Math.min(gest.dx * 0.8, 90) + 'px)';
    gest.d.classList.toggle('reply-ready', gest.dx > SWIPE_PX);
    gest.d.dataset.dragged = '1';
  }
});
function endGesture(commit) {
  if (!gest) return;
  const { d, dx, swiping, timer } = gest; gest = null;
  clearTimeout(timer);
  d.classList.remove('holding', 'swiping', 'reply-ready'); d.style.transform = '';
  if (commit && swiping && dx > SWIPE_PX) setReply(d);
  setTimeout(() => { delete d.dataset.dragged; }, 60);
}
msgsEl.addEventListener('pointerup', () => endGesture(true));
msgsEl.addEventListener('pointercancel', () => endGesture(false));
msgsEl.addEventListener('contextmenu', e => {
  const d = e.target.closest('.msg[data-id]'); if (!d) return;
  e.preventDefault();
  if (lastPtr === 'mouse') { if (gest) endGesture(false); openPicker(d); }
});

// ---- Premium: live list of people online, tap one to chat with them ----
(function () {
  const dlg = $('peopleDialog'), list = $('peopleList'), note = $('peopleNote');
  let timer = null;
  const MOOD_ICON = { casual: '☕', date: '💙', deep: '🌙', spicy: '🔥' };
  function render(users) {
    list.innerHTML = '';
    if (!users.length) { list.innerHTML = '<p class="fine">Nobody else is online right now.</p>'; return; }
    users.forEach(u => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'pitem g-' + (u.gender || 'x') + (u.state === 'chatting' ? ' busy' : '');
      b.disabled = false;
      const top = document.createElement('span'); top.className = 'ptop';
      top.textContent = (u.gender === 'M' ? '♂ Male' : u.gender === 'F' ? '♀ Female' : 'Unknown') + '  ' + (MOOD_ICON[u.mood] || '') + ' ' + (MOODS[u.mood] ? MOODS[u.mood].title : u.mood);
      const sub = document.createElement('span'); sub.className = 'psub';
      sub.textContent = [u.hall, u.dept, u.batch ? 'Batch ' + u.batch : ''].filter(Boolean).join(' · ');
      const st = document.createElement('span'); st.className = 'pstate ' + u.state;
      st.textContent = u.state === 'waiting' ? 'Waiting · tap to chat' : 'In a chat · tap to take over';
      b.append(top, sub, st);
      b.addEventListener('click', () => { if (u.state === 'chatting' && !confirm('They are in a chat. End it and connect them to you?')) return; connect(u); });
      list.appendChild(b);
    });
  }
  function refresh() {
    socket.emit('premium_list', { token: $('premiumToken').value }, res => {
      if (!res || res.error) { note.textContent = (res && res.error) || 'Could not load the list.'; list.innerHTML = ''; return; }
      note.textContent = 'Tap anyone to chat with them. If they are in a chat, it ends and they join you.';
      render(res.users);
    });
  }
  function connect(u) {
    $('messages').innerHTML = '';
    socket.emit('premium_connect', { targetId: u.id, profile: profile() }, res => {
      if (res && res.ok) { joined = true; saveState(); close(); return; }
      note.textContent = (res && res.error) || 'Could not connect.'; refresh();
    });
  }
  function close() { clearInterval(timer); timer = null; if (dlg.open) dlg.close(); }
  $('peopleBtn').addEventListener('click', () => {
    if (!$('premiumToken').value) { alert('Enter your premium token first.'); return; }
    dlg.showModal(); refresh(); timer = setInterval(refresh, 3000);
  });
  $('peopleClose').addEventListener('click', close);
  dlg.addEventListener('close', () => { clearInterval(timer); timer = null; });
})();

// Keep the chat the size of what the phone really shows (address bar, keyboard).
(function () {
  const vv = window.visualViewport; if (!vv) return;
  const fit = () => { document.documentElement.style.setProperty('--vvh', vv.height + 'px'); if (!$('chat').classList.contains('hidden')) { window.scrollTo(0, 0); const m = $('messages'); m.scrollTop = m.scrollHeight; } };
  vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit); fit();
})();

// ---- Problems and suggestions box ----
$('fbSend').addEventListener('click', async () => {
  const note = $('fbNote'), text = $('fbText').value.trim();
  if (text.length < 3) { note.textContent = 'Write a few words first.'; return; }
  $('fbSend').disabled = true;
  try {
    const r = await fetch('/api/feedback', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: $('fbKind').value, text }) });
    const j = await r.json().catch(() => ({}));
    if (r.ok) { $('fbText').value = ''; note.textContent = 'Thank you. The admin will read it.'; }
    else note.textContent = j.error || 'Could not send. Try again.';
  } catch (e) { note.textContent = 'Could not send. Check your connection.'; }
  $('fbSend').disabled = false;
});
