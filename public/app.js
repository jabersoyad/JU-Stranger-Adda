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
  deep: { label: '🌙 Deep Talk', title: 'Deep Talk', sub: 'Slow, honest conversation', placeholder: 'Share what is on your mind…', intro: 'Deep Talk connected. Listen first, judge less.' }
};
function updateStart() {
  const filled = $('gender').value && $('hall').value.trim() && $('dept').value && /^\d{2}$/.test($('batch').value.trim());
  const ready = !!selectedMood && filled && $('agree').checked;
  $('startBtn').disabled = !ready;
  $('startBtn').textContent = !selectedMood ? 'Select a mood first' : (!filled ? 'Fill verification information' : (!$('agree').checked ? 'Tick the box above' : 'Start chatting →'));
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
function addMsg(text, cls) {
  const div = document.createElement('div');
  div.className = 'msg ' + cls; div.textContent = text;
  $('messages').appendChild(div);
  $('messages').scrollTop = $('messages').scrollHeight;
  saveState();
}
function showChat(status, sub) {
  $('landing').classList.add('hidden'); $('chat').classList.remove('hidden');
  $('partnerTitle').textContent = status; $('partnerSub').textContent = sub || 'JU student';
}
function profile() {
  return { clientId, dept: $('dept').value, batch: $('batch').value.trim(), prefDept: $('prefDept').checked, prefBatch: $('prefBatch').checked, mood: selectedMood, interests: [...selectedInterests], gender: $('gender').value, hall: $('hall').value.trim(), premiumToken: $('premiumToken').value, prefGender: $('prefGender').value, prefDeptName: $('prefDeptName').value, prefBatchNum: $('prefBatchNum').value.trim(), roomCode: $('roomCode').value.trim() };
}

$('startBtn').addEventListener('click', () => {
  if (!selectedMood) return;
  showChat('Finding your ' + MOODS[selectedMood].title + ' stranger…', MOODS[selectedMood].sub);
  $('messages').innerHTML = '';
  addMsg('Matching… waiting for someone from JU.', 'system');
  joined = true; saveState();
  socket.emit('join_queue', profile());
});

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
socket.on('waiting', ({ moodCounts = {}, yourMood } = {}) => {
  if (matched) return;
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
socket.on('matched', ({ partner, resumed, history }) => {
  $('moodSwitch').classList.add('hidden');
  matched = true;
  if (partner.mood) setMood(partner.mood);
  const bits = [MOODS[selectedMood].label];
  if ((partner.interests || []).length) bits.push(partner.interests.join(', '));
  if (partner.gender) bits.push(partner.gender + ' · ' + (partner.hall||'') + ' · ' + (partner.dept||'') + ' · Batch ' + (partner.batch||''));
  showChat(MOODS[selectedMood].title + ' connected', bits.join(' • '));
  if (resumed && history) {
    $('messages').innerHTML = '';
    history.forEach(m => addMsg(m.text, m.mine ? 'me' : 'them'));
    addMsg('Reconnected with the same stranger. Your chat is back.', 'system');
  } else {
    addMsg(MOODS[selectedMood].intro, 'system');
  }
  $('msgInput').focus();
});
socket.on('message', ({ text }) => { $('typing').classList.add('hidden'); addMsg(text, 'them'); });
socket.on('message_sent', ({ text }) => addMsg(text, 'me'));
function addImage(url, cls){const d=document.createElement('div');d.className='msg '+cls;const i=document.createElement('img');i.src=url;i.alt='Shared image';i.className='chatimg';i.onclick=()=>window.open(url,'_blank');d.appendChild(i);$('messages').appendChild(d);$('messages').scrollTop=$('messages').scrollHeight;}
socket.on('image', ({url}) => { $('typing').classList.add('hidden'); addImage(url,'them'); });
socket.on('image_sent', ({url}) => addImage(url,'me'));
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
socket.on('partner_left', () => {
  $('typing').classList.add('hidden'); clearTimeout(reconnectTimer); $('moodSwitch').classList.add('hidden');
  matched = false;
  showChat('Stranger left', 'Press Next to connect with someone new');
  addMsg('The stranger ended the chat.', 'system');
});
socket.on('verification_required', () => {
  joined = false; matched = false;
  sessionStorage.removeItem('jusa_state');
  $('chat').classList.add('hidden'); $('landing').classList.remove('hidden');
  updateStart();
  alert('Please fill gender, hall, department and batch. If anything is wrong, your device will be banned.');
});
socket.on('banned', () => { addMsg('You are banned for breaking the rules.', 'system'); });

$('sendForm').addEventListener('submit', e => {
  e.preventDefault();
  const text = $('msgInput').value.trim();
  if (!text || !matched) return;
  socket.emit('message', text);
  socket.emit('typing', false);
  $('msgInput').value = '';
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
