const DEPARTMENTS = ['Economics','English','Bangla','History','Philosophy','International Relations','Government and Politics','Public Administration','Anthropology','Geography and Environment','Urban and Regional Planning','Archaeology','Mathematics','Statistics','Physics','Chemistry','Biochemistry and Molecular Biology','Microbiology','Botany','Zoology','Environmental Sciences','Geological Sciences','Computer Science and Engineering','Information Technology','Pharmacy','Public Health and Informatics','Business Administration','Finance and Banking','Marketing','Accounting and Information Systems','Management Studies','Drama and Dramatics','Fine Arts','Law and Justice','Journalism and Media Studies','Other'];
const $ = id => document.getElementById(id);
DEPARTMENTS.forEach(d => { const o = document.createElement('option'); o.value = d; o.textContent = d; $('dept').appendChild(o); });

let clientId = localStorage.getItem('jusa_client_id');
if (!clientId) { clientId = crypto.randomUUID(); localStorage.setItem('jusa_client_id', clientId); }

const socket = io();
let matched = false, typingTimer = null;

$('agree').addEventListener('change', e => { $('startBtn').disabled = !e.target.checked; });

function addMsg(text, cls) {
  const div = document.createElement('div');
  div.className = 'msg ' + cls; div.textContent = text;
  $('messages').appendChild(div);
  $('messages').scrollTop = $('messages').scrollHeight;
}
function showChat(status, sub) {
  $('landing').classList.add('hidden'); $('chat').classList.remove('hidden');
  $('partnerTitle').textContent = status; $('partnerSub').textContent = sub || 'JU student';
}
function profile() {
  return { clientId, dept: $('dept').value, batch: $('batch').value.trim(), prefDept: $('prefDept').checked, prefBatch: $('prefBatch').checked };
}

$('startBtn').addEventListener('click', () => {
  showChat('Stranger khujchi…', 'Queue te acho, ektu wait koro');
  $('messages').innerHTML = '';
  addMsg('Matching… JU er karo jonno wait korchi.', 'system');
  socket.emit('join_queue', profile());
});

socket.on('online_count', n => { $('onlineCount').textContent = n; });
socket.on('waiting', () => { if (!matched) showChat('Stranger khujchi…', 'Keu online holei connect hobe'); });
socket.on('matched', ({ partner }) => {
  matched = true;
  const bits = ['JU student'];
  if (partner.dept) bits.push(partner.dept);
  if (partner.batch) bits.push('Batch ' + partner.batch);
  showChat('Connected! Adda shuru koro 🌿', bits.join(' • '));
  addMsg('Ekjon JU stranger connect hoyeche. Hi bolo! Personal info share koro na.', 'system');
  $('msgInput').focus();
});
socket.on('message', ({ text }) => { $('typing').classList.add('hidden'); addMsg(text, 'them'); });
socket.on('message_sent', ({ text }) => addMsg(text, 'me'));
socket.on('system', text => addMsg(text, 'system'));
socket.on('typing', on => $('typing').classList.toggle('hidden', !on || !matched));
socket.on('partner_left', () => {
  matched = false;
  showChat('Stranger chole geche', 'Next chap dile notun karo sathe connect hobe');
  addMsg('Stranger chat sesh koreche.', 'system');
});
socket.on('banned', () => { addMsg('Tumi banned. Rules vangle access bondho thake.', 'system'); });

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
  showChat('Stranger khujchi…', 'Notun karo jonno wait korchi');
  socket.emit('next');
});
$('leaveBtn').addEventListener('click', () => {
  matched = false; socket.emit('leave');
  $('chat').classList.add('hidden'); $('landing').classList.remove('hidden');
});
$('blockBtn').addEventListener('click', () => {
  matched = false; $('messages').innerHTML = '';
  showChat('Blocked. Notun stranger khujchi…', 'Ei manush tar sathe ar match hobe na');
  socket.emit('block');
});
$('reportBtn').addEventListener('click', () => $('reportDialog').showModal());
$('sendReport').addEventListener('click', () => socket.emit('report', { reason: $('reportReason').value }));
