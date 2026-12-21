const path = require('path');
const crypto = require('crypto');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { createStore, hashIdentity, normalizeIp } = require('./db');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 3 * 1024 * 1024, pingInterval: 10000, pingTimeout: 60000 });
const PORT = process.env.PORT || 3000;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';
// Key for hashing anonymous client IDs / IPs before storage. Set a stable
// BAN_HASH_SECRET in production; changing it makes old bans unrecognisable.
const HASH_SECRET = process.env.BAN_HASH_SECRET || ADMIN_TOKEN || 'dev-only-insecure-secret';
const store = createStore(); // Postgres if DATABASE_URL set, else in-memory
const clientHashOf = clientId => hashIdentity(HASH_SECRET, 'client', clientId);
const ipHashOf = ip => hashIdentity(HASH_SECRET, 'ip', normalizeIp(ip));
function socketIp(socket) {
  return normalizeIp(socket.handshake.headers['x-forwarded-for'] || socket.handshake.address);
}

app.disable('x-powered-by');
app.use(express.json({ limit: '32kb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:; img-src 'self' data: blob:");
  next();
});
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1d', setHeaders: (res, file) => {
  if (file.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
} }));
app.get('/api/image/:id', async (req, res) => {
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(404).end();
  try { const img = await store.getImage(req.params.id); if (!img) return res.status(404).end();
    res.setHeader('Content-Type', img.mime); res.setHeader('Cache-Control', 'private, max-age=86400'); res.send(img.data);
  } catch (e) { res.status(500).end(); }
});
app.get('/health', (req, res) => res.json({ ok: true, online: io.engine.clientsCount }));
// Problems and suggestions from the homepage. Text only, no identity stored; 3 per 10 minutes per IP.
const feedbackHits = new Map();
app.post('/api/feedback', async (req, res) => {
  try {
    const text = String((req.body && req.body.text) || '').trim().slice(0, 1000);
    const kind = ['problem', 'suggestion'].includes(req.body && req.body.kind) ? req.body.kind : 'suggestion';
    if (text.length < 3) return res.status(400).json({ error: 'Write a few words first.' });
    const key = ipHashOf(req.get('x-forwarded-for') || req.socket.remoteAddress), now = Date.now();
    const hits = (feedbackHits.get(key) || []).filter(t => now - t < 600000);
    if (hits.length >= 3) return res.status(429).json({ error: 'Too many messages. Try again in a few minutes.' });
    hits.push(now); feedbackHits.set(key, hits);
    await store.saveFeedback({ id: crypto.randomUUID(), at: new Date().toISOString(), kind, text });
    res.json({ ok: true });
  } catch (e) { console.error('feedback failed:', e.message); res.status(500).json({ error: 'Server error' }); }
});

// ---------- live state (in memory; chats are never written to disk) ----------
// Only REPORTS and BANS persist (Postgres via DATABASE_URL, see db.js).
const queue = [];                 // waiting sockets
const partners = new Map();       // socketId -> socketId
const profiles = new Map();       // socketId -> {clientId, ip, dept, batch, prefDept, prefBatch}
const histories = new Map();      // roomKey -> last messages (memory only, for report snapshot)
const MAX_HISTORY = 1000;         // messages kept per live chat, so a report holds the whole chat
const REUNION_MS = 3 * 60 * 1000; // after a dropped chat, the pair is reunited if both return within this time
const REUNION_HOLD_MS = 30000;    // the partner who stayed waits this long for the dropped one before random matching
const reunions = new Map();       // clientId -> {partner: clientId, until, endedAt, history, started}
const chatStart = new Map();      // roomKey -> ms when that chat began (admin view)
const sessionSince = new Map();   // clientId -> ms when this user first joined (kept across Next and reconnects)
const blockedPairs = new Set();   // "clientA|clientB" sorted (session-level block)
let banCache = [];
const disconnected = new Map(); // clientId -> {socketId, timer} grace period for reconnect
const GRACE_MS = Number(process.env.GRACE_MS) || 60000;               // loaded at startup, refreshed on new ban (saves DB compute)
async function refreshBanCache() { try { banCache = await store.listBans(); } catch (e) { console.error('ban cache failed:', e.message); } }
function isBannedCached(clientHash, ipHash) {
  return banCache.some(b => (clientHash && b.clientHash === clientHash) || (ipHash && b.ipHash === ipHash));
}

const DEPARTMENTS = ['Economics','English','Bangla','History','Philosophy','International Relations','Government and Politics','Public Administration','Anthropology','Geography and Environment','Urban and Regional Planning','Archaeology','Mathematics','Statistics','Physics','Chemistry','Biochemistry and Molecular Biology','Microbiology','Botany','Zoology','Environmental Sciences','Geological Sciences','Computer Science and Engineering','Information Technology','Pharmacy','Public Health and Informatics','Business Administration','Finance and Banking','Marketing','Accounting and Information Systems','Management Studies','Drama and Dramatics','Fine Arts','Law and Justice','Journalism and Media Studies','Other'];

function cleanProfile(p = {}) {
  const dept = DEPARTMENTS.includes(p.dept) ? p.dept : '';
  const batch = /^\d{2}$/.test(String(p.batch || '')) ? String(p.batch) : '';
  const clientId = /^[a-zA-Z0-9-]{8,64}$/.test(String(p.clientId || '')) ? String(p.clientId) : crypto.randomUUID();
  const mood = ['casual','date','deep'].includes(p.mood) ? p.mood : 'casual';
  const allowed = ['Music','Football','Movies','Books','Travel','Food','Photography','Politics','Tech','Art','Nature','Adda'];
  const interests = Array.isArray(p.interests) ? [...new Set(p.interests.filter(i => allowed.includes(i)))].slice(0, 5) : [];
  const gender = ['M','F'].includes(p.gender) ? p.gender : '';
  const hall = String(p.hall || '').trim().slice(0, 60);
  const premium = !!ADMIN_TOKEN && String(p.premiumToken || '') === ADMIN_TOKEN;
  return { clientId, dept, batch, prefDept: !!p.prefDept, prefBatch: !!p.prefBatch, mood, interests, gender, hall,
    premium, prefGender: premium && ['M','F'].includes(p.prefGender) ? p.prefGender : '',
    prefDeptName: premium ? (DEPARTMENTS.includes(p.prefDeptName) ? p.prefDeptName : '') : '',
    prefBatchNum: premium && /^\d{2}$/.test(String(p.prefBatchNum || '')) ? String(p.prefBatchNum) : '', roomCode: String(p.roomCode || '').trim().slice(0, 32) };
}
// ---------- message ids, replies, reactions ----------
const REACTIONS = ['❤️', '😂', '😮', '😢', '👍', '🔥'];
const snip = t => String(t || '').slice(0, 120);
function reactionsFor(m, me) { return Object.entries(m.reactions || {}).map(([c, e]) => ({ emoji: e, mine: c === me })); }
// One message as a given person sees it (mine = they sent it).
function viewMsg(m, hist, me) {
  const r = m.replyTo ? hist.find(x => x.id === m.replyTo) : null;
  return { id: m.id, mine: m.from === me, text: m.text,
    reply: r ? { id: r.id, text: snip(r.text), mine: r.from === me } : null, reactions: reactionsFor(m, me) };
}
// One message for admin views: who is a label chosen by the caller.
function adminMsg(m, hist, whoOf) {
  const r = m.replyTo ? hist.find(x => x.id === m.replyTo) : null;
  return { who: whoOf(m.from), text: m.text, at: m.at, reply: r ? { who: whoOf(r.from), text: snip(r.text) } : null,
    reactions: Object.entries(m.reactions || {}).map(([c, e]) => ({ who: whoOf(c), emoji: e })) };
}
function pairKey(a, b) { return [a, b].sort().join('|'); }
function roomKey(a, b) { return [a, b].sort().join(':'); }

function compatible(a, b) {
  const pa = profiles.get(a.id), pb = profiles.get(b.id);
  if (!pa || !pb || pa.clientId === pb.clientId) return false;
  if (blockedPairs.has(pairKey(pa.clientId, pb.clientId))) return false;
  if ((pa.prefDept || pb.prefDept) && !(pa.dept && pa.dept === pb.dept)) return false;
  if ((pa.prefBatch || pb.prefBatch) && !(pa.batch && pa.batch === pb.batch)) return false;
  if ((pa.mood || 'casual') !== (pb.mood || 'casual')) return false;
  if ((pa.roomCode || '') !== (pb.roomCode || '')) return false;
  if (pa.prefGender && pb.gender !== pa.prefGender) return false;
  if (pb.prefGender && pa.gender !== pb.prefGender) return false;
  if (pa.prefDeptName && pb.dept !== pa.prefDeptName) return false;
  if (pb.prefDeptName && pa.dept !== pb.prefDeptName) return false;
  if (pa.prefBatchNum && pb.batch !== pa.prefBatchNum) return false;
  if (pb.prefBatchNum && pa.batch !== pb.prefBatchNum) return false;
  return true;
}

function publicProfile(socket) {
  const p = profiles.get(socket.id) || {};
  // Gender is shown to the partner only in Date and Spicy Talk; hall, department and batch stay admin-only (premium excepted).
  return { mood: p.mood || 'casual', interests: p.interests || [], ...(p.mood === 'date' ? { gender: p.gender || '' } : {}) };
}
// What `viewer` may see of `other`: premium (admin) sees full identity, everyone else public only.
function partnerProfileFor(viewer, other) {
  if (!profiles.get(viewer.id)?.premium) return publicProfile(other);
  const p = profiles.get(other.id) || {};
  return { ...publicProfile(other), gender: p.gender || '', hall: p.hall || '', dept: p.dept || '', batch: p.batch || '' };
}

function sharedInterest(a, b) {
  return (profiles.get(a.id)?.interests || []).some(i => (profiles.get(b.id)?.interests || []).includes(i));
}
function interestReady(a, b) { if (profiles.get(a.id)?.premium || profiles.get(b.id)?.premium) return true;
  const pa = profiles.get(a.id), pb = profiles.get(b.id);
  if (sharedInterest(a, b)) return true;
  const wantsInterest = (pa?.interests || []).length || (pb?.interests || []).length;
  if (!wantsInterest) return true;
  // Interest first: wait up to 20 seconds for a shared interest, then allow any same-mood match.
  return Date.now() - Math.min(pa?.joinedAt || 0, pb?.joinedAt || 0) > 20000;
}
function reunionFor(socket) {
  const p = profiles.get(socket.id); if (!p) return null;
  const r = reunions.get(p.clientId);
  if (!r || r.until < Date.now()) { if (r) reunions.delete(p.clientId); return null; }
  return r;
}
function isReunion(a, b) {
  const ra = reunionFor(a), pb = profiles.get(b.id);
  if (!ra || !pb || ra.partner !== pb.clientId) return false;
  const pa = profiles.get(a.id);
  return !blockedPairs.has(pairKey(pa.clientId, pb.clientId));
}
function partnerIsBusy(clientId) {
  for (const [sid, p] of profiles) if (p.clientId === clientId && partners.has(sid)) return true;
  return false;
}
function isHeld(socket) {
  const r = reunionFor(socket);
  return !!r && Date.now() - r.endedAt < REUNION_HOLD_MS && !partnerIsBusy(r.partner);
}
function tryMatch(socket) {
  const reunionIdx = queue.findIndex(other => other.id !== socket.id && isReunion(socket, other));
  if (reunionIdx !== -1) return startChat(socket, queue.splice(reunionIdx, 1)[0], true);
  // Hold a user whose partner just dropped, so the pair can find each other again.
  if (isHeld(socket)) {
    const r = reunionFor(socket);
    if (!queue.includes(socket)) queue.push(socket);
    socket.emit('waiting', { online: io.engine.clientsCount, moodCounts: {}, yourMood: profiles.get(socket.id)?.mood || 'casual', holding: true });
    clearTimeout(socket.data.interestTimer);
    socket.data.interestTimer = setTimeout(() => { if (queue.includes(socket)) tryMatch(socket); }, REUNION_HOLD_MS - (Date.now() - r.endedAt) + 200);
    return;
  }
  let idx = queue.findIndex(other => other.id !== socket.id && !isHeld(other) && compatible(socket, other) && sharedInterest(socket, other));
  if (idx === -1) idx = queue.findIndex(other => other.id !== socket.id && !isHeld(other) && compatible(socket, other) && interestReady(socket, other));
  if (idx === -1) {
    if (!queue.includes(socket)) queue.push(socket);
    const moodCounts = { casual: 0, date: 0, deep: 0 };
    queue.forEach(q => { const m = profiles.get(q.id)?.mood || 'casual'; moodCounts[m]++; });
    socket.emit('waiting', { online: io.engine.clientsCount, moodCounts, yourMood: profiles.get(socket.id)?.mood || 'casual' });
    clearTimeout(socket.data.interestTimer);
    socket.data.interestTimer = setTimeout(() => { if (queue.includes(socket)) tryMatch(socket); }, 21000);
    return;
  }
  startChat(socket, queue.splice(idx, 1)[0], false);
}

function startChat(socket, other, reunited) {
  const qi = queue.indexOf(socket); if (qi !== -1) queue.splice(qi, 1);
  clearTimeout(socket.data.interestTimer); clearTimeout(other.data.interestTimer);
  const pa = profiles.get(socket.id), pb = profiles.get(other.id);
  const r = reunited ? reunions.get(pa.clientId) : null;
  if (pa) reunions.delete(pa.clientId); if (pb) reunions.delete(pb.clientId);
  if (r) {
    const key = roomKey(socket.id, other.id);
    histories.set(key, r.history || []); chatStart.set(key, r.started || Date.now());
    for (const [s, o] of [[socket, other], [other, socket]]) {
      partners.set(s.id, o.id);
      const me = profiles.get(s.id)?.clientId;
      s.emit('matched', { partner: partnerProfileFor(s, o), resumed: true, reunited: true,
        history: (r.history || []).map(m => viewMsg(m, r.history, me)) });
    }
    return;
  }
  partners.set(socket.id, other.id);
  partners.set(other.id, socket.id);
  histories.set(roomKey(socket.id, other.id), []);
  chatStart.set(roomKey(socket.id, other.id), Date.now());
  socket.emit('matched', { partner: partnerProfileFor(socket, other) });
  other.emit('matched', { partner: partnerProfileFor(other, socket) });
}

// Keep the last finished chat on each socket for 15 minutes, so "Report" after the stranger left still sends the whole chat.
function rememberChat(aId, bId) {
  const hist = histories.get(roomKey(aId, bId)) || [], at = Date.now();
  for (const [x, y] of [[aId, bId], [bId, aId]]) {
    const s = io.sockets.sockets.get(x), other = profiles.get(y);
    if (s && other) s.data.lastChat = { history: hist, other: { ...other }, at };
  }
}
function endChat(socket, notifyPartner = true) {
  const partnerId = partners.get(socket.id);
  const qi = queue.indexOf(socket); if (qi !== -1) queue.splice(qi, 1);
  if (partnerId) {
    rememberChat(socket.id, partnerId);
    partners.delete(socket.id); partners.delete(partnerId);
    histories.delete(roomKey(socket.id, partnerId)); chatStart.delete(roomKey(socket.id, partnerId));
    if (notifyPartner) io.to(partnerId).emit('partner_left');
  }
  return partnerId;
}

// ---------- content filter: links only ----------
const BLOCKED_PATTERNS = [
  /https?:\/\//i, /www\./i,
  /(?<![@\w.-])[a-z0-9-]+\.(com|net|org|bd|io|me|gg|xyz|info|site|online)\b/i
];
function containsLink(text) { return BLOCKED_PATTERNS.some(rx => rx.test(text)); }

function emitQueue(){const c={casual:0,date:0,deep:0};queue.forEach(q=>{const m=profiles.get(q.id)?.mood||'casual';c[m]++;});io.emit('queue_counts',c);}
io.on('connection', socket => {
  io.emit('online_count', io.engine.clientsCount); emitQueue();
  socket.data.msgTimes = [];

  socket.on('join_queue', async payload => {
    const profile = cleanProfile(payload);
    if (!profile.gender || !profile.hall || !profile.dept || !profile.batch) {
      socket.emit('verification_required');
      return;
    }
    profile.ip = socketIp(socket);
    if (isBannedCached(clientHashOf(profile.clientId), ipHashOf(profile.ip))) {
      store.touchBan({ clientHash: clientHashOf(profile.clientId), ipHash: ipHashOf(profile.ip), ip: profile.ip || null })
        .catch(e => console.error('touch ban failed:', e.message));
      socket.emit('banned'); return;
    }
    if (!sessionSince.has(profile.clientId)) sessionSince.set(profile.clientId, Date.now());
    // Same device on a new socket while the server still holds the old one (network drop not yet noticed,
    // or a second tab). Hand the old socket's chat to this one instead of matching a new stranger.
    if (!disconnected.has(profile.clientId)) {
      const stale = [...profiles.keys()].find(sid => sid !== socket.id && profiles.get(sid).clientId === profile.clientId);
      if (stale) {
        disconnected.set(profile.clientId, { socketId: stale, timer: null });
        const oldSock = io.sockets.sockets.get(stale);
        if (oldSock) { oldSock.data.replaced = true; oldSock.emit('replaced'); oldSock.disconnect(true); }
      }
    }
    const grace = disconnected.get(profile.clientId);
    if (grace) {
      clearTimeout(grace.timer); disconnected.delete(profile.clientId);
      const oldId = grace.socketId, partnerId = partners.get(oldId);
      profiles.delete(oldId); profiles.set(socket.id, profile);
      const qi = queue.findIndex(q => q.id === oldId); if (qi !== -1) queue.splice(qi, 1);
      if (partnerId && profiles.has(partnerId)) {
        partners.delete(oldId); partners.set(socket.id, partnerId); partners.set(partnerId, socket.id);
        const hist = histories.get(roomKey(oldId, partnerId)) || [];
        histories.delete(roomKey(oldId, partnerId)); histories.set(roomKey(socket.id, partnerId), hist);
        const started = chatStart.get(roomKey(oldId, partnerId)) || Date.now();
        chatStart.delete(roomKey(oldId, partnerId)); chatStart.set(roomKey(socket.id, partnerId), started);
        socket.emit('matched', { partner: publicProfile(io.sockets.sockets.get(partnerId) || { id: partnerId }),
          resumed: true, history: hist.map(m => viewMsg(m, hist, profile.clientId)) });
        io.to(partnerId).emit('partner_back');
        return;
      }
    }
    if (partners.has(socket.id) && profiles.get(socket.id)?.clientId === profile.clientId) return;
    profile.joinedAt = Date.now();
    profiles.set(socket.id, profile);
    endChat(socket);
    tryMatch(socket);
  });

  // ---------- premium: see who is online and pick someone to chat with ----------
  const isPremiumToken = t => !!ADMIN_TOKEN && String(t || '') === ADMIN_TOKEN;
  socket.on('premium_list', (payload, cb) => {
    const reply = typeof cb === 'function' ? cb : () => {};
    if (!isPremiumToken(payload && payload.token)) return reply({ error: 'Premium only' });
    const users = [];
    for (const [sid, p] of profiles) {
      if (sid === socket.id) continue;
      const s = io.sockets.sockets.get(sid);
      if (!s || p.clientId === profiles.get(socket.id)?.clientId) continue;
      const state = partners.has(sid) ? 'chatting' : (queue.includes(s) ? 'waiting' : '');
      if (!state) continue;
      users.push({ id: sid, state, mood: p.mood || 'casual', gender: p.gender || '', hall: p.hall || '', dept: p.dept || '', batch: p.batch || '', interests: p.interests || [] });
    }
    users.sort((a, b) => (a.state === b.state ? 0 : a.state === 'waiting' ? -1 : 1));
    reply({ users });
  });
  socket.on('premium_connect', (payload, cb) => {
    const reply = typeof cb === 'function' ? cb : () => {};
    const profile = cleanProfile(payload && payload.profile);
    if (!profile.premium || !isPremiumToken(payload && payload.profile && payload.profile.premiumToken)) return reply({ error: 'Premium only' });
    if (!profile.gender || !profile.hall || !profile.dept || !profile.batch) return reply({ error: 'Fill your gender, hall, department and batch first.' });
    profile.ip = socketIp(socket);
    if (isBannedCached(clientHashOf(profile.clientId), ipHashOf(profile.ip))) { socket.emit('banned'); return reply({ error: 'Banned' }); }
    const target = io.sockets.sockets.get(String((payload && payload.targetId) || ''));
    const tp = target && profiles.get(target.id);
    if (!target || target.id === socket.id || !tp || tp.clientId === profile.clientId || disconnected.has(tp.clientId)
        || !(queue.includes(target) || partners.has(target.id))
        || blockedPairs.has(pairKey(profile.clientId, tp.clientId))) {
      return reply({ error: 'That person is not available any more.' });
    }
    endChat(socket);
    // Premium takes over: if the person is chatting, their current chat ends (old partner sees "stranger left")
    // and neither side is reunited with the old chat.
    if (partners.has(target.id)) {
      const oldPartner = partners.get(target.id);
      reunions.delete(tp.clientId);
      const op = profiles.get(oldPartner); if (op) reunions.delete(op.clientId);
      endChat(target);
    }
    profile.mood = tp.mood || 'casual';
    profile.joinedAt = Date.now();
    if (!sessionSince.has(profile.clientId)) sessionSince.set(profile.clientId, Date.now());
    profiles.set(socket.id, profile);
    const ti = queue.indexOf(target); if (ti !== -1) queue.splice(ti, 1);
    startChat(socket, target, false);
    emitQueue();
    reply({ ok: true });
  });

  socket.on('message', raw => {
    const partnerId = partners.get(socket.id);
    if (!partnerId) return;
    const text = String((raw && typeof raw === 'object' ? raw.text : raw) || '').trim().slice(0, 500);
    const replyTo = raw && typeof raw === 'object' ? String(raw.replyTo || '').slice(0, 40) : '';
    if (!text) return;
    const now = Date.now();
    socket.data.msgTimes = socket.data.msgTimes.filter(t => now - t < 60000);
    if (socket.data.msgTimes.length >= 25 || (socket.data.lastMsg && now - socket.data.lastMsg < 350)) {
      socket.emit('system', 'Please slow down.');
      return;
    }
    if (containsLink(text)) {
      socket.emit('system', 'Links are blocked for safety.');
      return;
    }
    socket.data.msgTimes.push(now); socket.data.lastMsg = now;
    const hist = histories.get(roomKey(socket.id, partnerId)) || [];
    const me = profiles.get(socket.id)?.clientId || socket.id;
    const msg = { id: crypto.randomUUID(), from: me, text, at: new Date().toISOString() };
    if (replyTo && hist.some(x => x.id === replyTo)) msg.replyTo = replyTo;
    hist.push(msg);
    if (hist.length > MAX_HISTORY) hist.shift();
    histories.set(roomKey(socket.id, partnerId), hist);
    io.to(partnerId).emit('message', viewMsg(msg, hist, profiles.get(partnerId)?.clientId));
    socket.emit('message_sent', viewMsg(msg, hist, me));
  });

  socket.on('image', async payload => {
    const partnerId = partners.get(socket.id); if (!partnerId) return;
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(payload?.dataUrl || ''));
    if (!m) { socket.emit('system', 'Only JPG, PNG or WebP images are allowed.'); return; }
    const data = Buffer.from(m[2], 'base64');
    if (!data.length || data.length > 2 * 1024 * 1024) { socket.emit('system', 'Image is too large. Maximum 2 MB.'); return; }
    const now = Date.now(); socket.data.imgTimes = (socket.data.imgTimes || []).filter(t => now - t < 60000);
    if (socket.data.imgTimes.length >= 5) { socket.emit('system', 'Please slow down with images.'); return; }
    socket.data.imgTimes.push(now);
    const id = crypto.randomUUID();
    try {
      await store.saveImage({ id, mime: m[1], data, expiresAt: now + 7 * 24 * 3600 * 1000,
        senderHash: clientHashOf(profiles.get(socket.id)?.clientId), senderIpHash: ipHashOf(profiles.get(socket.id)?.ip), at: new Date().toISOString(),
        gender: profiles.get(socket.id)?.gender, hall: profiles.get(socket.id)?.hall,
        dept: profiles.get(socket.id)?.dept, batch: profiles.get(socket.id)?.batch, mood: profiles.get(socket.id)?.mood });
    } catch (e) { socket.emit('system', 'Image could not be saved. Try again.'); return; }
    const hist = histories.get(roomKey(socket.id, partnerId)) || [];
    hist.push({ id, from: profiles.get(socket.id)?.clientId || socket.id, text: '[image ' + id + ']', at: new Date().toISOString() });
    if (hist.length > MAX_HISTORY) hist.shift(); histories.set(roomKey(socket.id, partnerId), hist);
    io.to(partnerId).emit('image', { url: '/api/image/' + id, id });
    socket.emit('image_sent', { url: '/api/image/' + id, id });
  });

  // React to a message: one emoji per person per message; the same emoji again removes it.
  socket.on('react', payload => {
    const partnerId = partners.get(socket.id); if (!partnerId) return;
    const emoji = REACTIONS.includes(payload?.emoji) ? payload.emoji : null;
    const hist = histories.get(roomKey(socket.id, partnerId)) || [];
    const m = hist.find(x => x.id === String(payload?.id || ''));
    const me = profiles.get(socket.id)?.clientId; if (!m || !me) return;
    m.reactions = m.reactions || {};
    if (!emoji || m.reactions[me] === emoji) delete m.reactions[me]; else m.reactions[me] = emoji;
    socket.emit('reaction', { id: m.id, reactions: reactionsFor(m, me) });
    io.to(partnerId).emit('reaction', { id: m.id, reactions: reactionsFor(m, profiles.get(partnerId)?.clientId) });
  });

  socket.on('typing', isTyping => {
    const partnerId = partners.get(socket.id);
    if (partnerId) io.to(partnerId).emit('typing', !!isTyping);
  });

  socket.on('next', () => { endChat(socket); const p = profiles.get(socket.id); if (p) { p.joinedAt = Date.now(); tryMatch(socket); } });
  socket.on('leave', () => { const p = profiles.get(socket.id); if (p) reunions.delete(p.clientId); endChat(socket); });

  socket.on('block', () => {
    const partnerId = partners.get(socket.id);
    const me = profiles.get(socket.id);
    const them = partnerId ? profiles.get(partnerId) : null;
    if (me && them) blockedPairs.add(pairKey(me.clientId, them.clientId));
    endChat(socket);
    if (profiles.has(socket.id)) tryMatch(socket);
  });

  socket.on('report', async payload => {
    const partnerId = partners.get(socket.id);
    const me = profiles.get(socket.id);
    const last = !partnerId && socket.data.lastChat && Date.now() - socket.data.lastChat.at < 15 * 60 * 1000 ? socket.data.lastChat : null;
    const them = partnerId ? profiles.get(partnerId) : (last ? last.other : null);
    const history = partnerId ? (histories.get(roomKey(socket.id, partnerId)) || []) : (last ? last.history : []);
    const reason = ['harassment','sexual','spam','scam','hate','other'].includes(payload?.reason) ? payload.reason : 'other';
    const prof = p => p ? { dept: p.dept, batch: p.batch, gender: p.gender, hall: p.hall, mood: p.mood } : {};
    try {
      await store.saveReport({
        id: crypto.randomUUID(),
        at: new Date().toISOString(),
        reason,
        status: 'open',
        // Client IDs are stored only as hashes. The reported user's IP is kept for moderation.
        reporterHash: me ? clientHashOf(me.clientId) : null,
        reportedHash: them ? clientHashOf(them.clientId) : null,
        reportedIpHash: them ? ipHashOf(them.ip) : null,
        reportedIp: them && them.ip ? normalizeIp(them.ip) : null,
        reporterProfile: prof(me),
        reportedProfile: prof(them),
        // The whole chat between the two, in order.
        snapshot: history.map(m => adminMsg(m, history, c => c === me?.clientId ? 'reporter' : 'reported'))
      });
      socket.emit('system', 'Report received. Thank you. You can press Next.');
    } catch (e) {
      console.error('save report failed:', e.message);
      socket.emit('system', 'Report failed, please try again.');
    }
  });

  socket.on('disconnect', () => {
    if (socket.data.replaced) { io.emit('online_count', io.engine.clientsCount); return; }
    const profile = profiles.get(socket.id);
    const partnerId = partners.get(socket.id);
    const qi = queue.indexOf(socket); if (qi !== -1) queue.splice(qi, 1);
    if (profile && partnerId) {
      io.to(partnerId).emit('partner_reconnecting');
      const timer = setTimeout(() => {
        if (partners.get(socket.id) !== partnerId) return;
        disconnected.delete(profile.clientId);
        rememberChat(socket.id, partnerId);
        const partnerProfile = profiles.get(partnerId);
        if (partnerProfile) {
          const now = Date.now(), key = roomKey(socket.id, partnerId);
          const rec = { until: now + REUNION_MS, endedAt: now, history: histories.get(key) || [], started: chatStart.get(key) || now };
          reunions.set(profile.clientId, { ...rec, partner: partnerProfile.clientId });
          reunions.set(partnerProfile.clientId, { ...rec, partner: profile.clientId });
        }
        partners.delete(socket.id); partners.delete(partnerId);
        histories.delete(roomKey(socket.id, partnerId)); chatStart.delete(roomKey(socket.id, partnerId));
        profiles.delete(socket.id); sessionSince.delete(profile.clientId);
        io.to(partnerId).emit('partner_left', { reason: 'timeout' });
      }, GRACE_MS);
      disconnected.set(profile.clientId, { socketId: socket.id, timer });
    } else {
      profiles.delete(socket.id);
      if (profile && ![...profiles.values()].some(p => p.clientId === profile.clientId)) sessionSince.delete(profile.clientId);
    }
    io.emit('online_count', io.engine.clientsCount); emitQueue();
  });
});

// ---------- admin ----------
function requireAdmin(req, res, next) {
  const token = req.get('x-admin-token') || '';
  if (!ADMIN_TOKEN || token.length !== ADMIN_TOKEN.length ||
      !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(ADMIN_TOKEN))) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}
const pubProfile = p => ({ gender: p.gender || '', hall: p.hall || '', dept: p.dept || '', batch: p.batch || '', mood: p.mood || '' });
// First live profile matching a client hash or IP hash (used to capture IP/profile at ban time).
function liveMatch(clientHash, ipHash) {
  for (const p of profiles.values())
    if ((clientHash && clientHashOf(p.clientId) === clientHash) || (ipHash && ipHashOf(p.ip) === ipHash)) return p;
  return null;
}
const wrap = fn => (req, res) => fn(req, res).catch(e => {
  console.error('admin api failed:', e.message);
  res.status(500).json({ error: 'Server error' });
});
app.get('/api/admin/feedback', requireAdmin, wrap(async (req, res) => { res.json({ feedback: await store.listFeedback() }); }));
app.delete('/api/admin/feedback/:id', requireAdmin, wrap(async (req, res) => { res.json({ ok: await store.deleteFeedback(req.params.id) }); }));
app.get('/api/admin/live', requireAdmin, wrap(async (req, res) => {
  const waitingIds = new Set(queue.map(q => q.id));
  const away = new Set([...disconnected.values()].map(d => d.socketId));
  const live = [...profiles.entries()].map(([socketId, p]) => {
    const partnerId = partners.get(socketId);
    const state = away.has(socketId) ? 'reconnecting' : waitingIds.has(socketId) ? 'waiting' : (partnerId ? 'chatting' : 'online');
    return { socketId, gender: p.gender || '', hall: p.hall || '', dept: p.dept || '', batch: p.batch || '', mood: p.mood || 'casual',
      interests: p.interests || [], premium: !!p.premium, private: !!p.roomCode, state, partnerId: partnerId || null,
      onlineSince: sessionSince.get(p.clientId) || p.joinedAt || null,
      waitingSince: waitingIds.has(socketId) ? (p.joinedAt || null) : null,
      chatSince: partnerId ? (chatStart.get(roomKey(socketId, partnerId)) || null) : null,
      messages: partnerId ? (histories.get(roomKey(socketId, partnerId)) || []).length : 0 };
  });
  res.json({ now: Date.now(), online: io.engine.clientsCount, live });
}));
app.post('/api/admin/ban-live', requireAdmin, wrap(async (req, res) => {
  const socketId = String(req.body?.socketId || '');
  const p = profiles.get(socketId);
  if (!p) return res.status(404).json({ error: 'User not live' });
  await store.addBan({ clientHash: clientHashOf(p.clientId), ipHash: ipHashOf(p.ip), reason: String(req.body?.reason || 'admin ban'), reportId: null,
    ip: p.ip || null, profile: pubProfile(p), source: 'live' });
  await refreshBanCache();
  io.to(socketId).emit('banned');
  io.sockets.sockets.get(socketId)?.disconnect(true);
  res.json({ ok: true });
}));
app.get('/api/admin/bans', requireAdmin, wrap(async (req, res) => {
  const bans = await store.listBans();
  // A banned user who is somehow still connected (e.g. ban made before this deploy): show their IP too.
  const liveIp = b => liveMatch(b.clientHash, b.ipHash)?.ip || null;
  res.json({ bans: bans.map(b => ({ id: b.id, at: b.at || b.created_at, reason: b.reason || '',
    ip: b.ip || liveIp(b), lastIp: b.lastIp || null, profile: b.profile || {}, source: b.source || (b.reportId ? 'report' : null),
    reportId: b.reportId || null, attempts: b.attempts || 0, lastSeenAt: b.lastSeenAt || null,
    device: b.clientHash ? b.clientHash.slice(0, 8) : null })) });
}));
app.delete('/api/admin/bans/:id', requireAdmin, wrap(async (req, res) => {
  const ok = await store.deleteBan(req.params.id); await refreshBanCache(); res.json({ ok });
}));
app.get('/api/admin/chats', requireAdmin, wrap(async (req, res) => {
  const seen = new Set(); const chats = [];
  for (const [a, b] of partners.entries()) {
    const key = roomKey(a, b); if (seen.has(key)) continue; seen.add(key);
    const pa = profiles.get(a) || {}, pb = profiles.get(b) || {};
    const pub = p => ({ gender: p.gender || '?', hall: p.hall || '?', dept: p.dept || '?', batch: p.batch || '?', mood: p.mood || 'casual' });
    chats.push({ since: chatStart.get(key) || null, a: { socketId: a, ...pub(pa) }, b: { socketId: b, ...pub(pb) },
      messages: (histories.get(key) || []).map((m, i, h) => adminMsg(m, h, c => c === pa.clientId ? 'A' : 'B')) });
  }
  res.json({ now: Date.now(), chats });
}));
app.get('/api/admin/images', requireAdmin, wrap(async (req, res) => {
  res.json({ images: await store.listImages(100) });
}));
app.delete('/api/admin/images/:id', requireAdmin, wrap(async (req, res) => {
  res.json({ ok: await store.deleteImage(req.params.id) });
}));
app.post('/api/admin/ban-image-sender', requireAdmin, wrap(async (req, res) => {
  const img = (await store.listImages(500)).find(i => i.id === req.body?.imageId);
  if (!img) return res.status(404).json({ error: 'not found' });
  const live = liveMatch(img.senderHash, img.senderIpHash);
  await store.addBan({ clientHash: img.senderHash, ipHash: img.senderIpHash, reason: 'image abuse / crime prevention',
    ip: live?.ip || null, profile: { gender: img.gender, hall: img.hall, dept: img.dept, batch: img.batch, mood: img.mood }, source: 'image' });
  await refreshBanCache();
  io.sockets.sockets.forEach(sk => { const pr = profiles.get(sk.id);
    if (pr && (clientHashOf(pr.clientId) === img.senderHash || ipHashOf(pr.ip) === img.senderIpHash)) sk.emit('banned'); });
  res.json({ ok: true });
}));
app.get('/api/admin/reports', requireAdmin, wrap(async (req, res) => {
  res.json({ reports: await store.listReports(), banned: await store.listBans(), storage: store.mode });
}));
app.delete('/api/admin/reports/:id', requireAdmin, wrap(async (req, res) => {
  await store.deleteReport(req.params.id);
  res.json({ ok: true });
}));
app.patch('/api/admin/reports/:id/status', requireAdmin, wrap(async (req, res) => {
  const status = ['open', 'reviewed', 'resolved'].includes(req.body?.status) ? req.body.status : null;
  if (!status) return res.status(400).json({ error: 'Bad status' });
  const ok = await store.setReportStatus(req.params.id, status);
  res.status(ok ? 200 : 404).json({ ok });
}));
// Ban by reportId (preferred: hashes come from the stored report, raw IDs
// never leave the server) or by raw clientId (hashed here, never stored raw).
app.post('/api/admin/ban', requireAdmin, wrap(async (req, res) => {
  let clientHash = null, ipHash = null, reportId = null, ip = null, profile = {};
  if (req.body?.reportId) {
    const report = await store.getReport(String(req.body.reportId));
    if (!report) return res.status(404).json({ error: 'Report not found' });
    clientHash = report.reportedHash; ipHash = report.reportedIpHash; reportId = report.id;
    ip = report.reportedIp || null; profile = report.reportedProfile || {};
  } else if (req.body?.clientId) {
    clientHash = clientHashOf(String(req.body.clientId));
  }
  if (!clientHash && !ipHash) return res.status(400).json({ error: 'Nothing to ban' });
  const live = liveMatch(clientHash, ipHash);
  if (!ip && live) ip = live.ip || null;
  if (!Object.keys(profile).length && live) profile = pubProfile(live);
  await store.addBan({ clientHash, ipHash, reason: String(req.body?.reason || ''), reportId, ip, profile, source: reportId ? 'report' : 'admin' });
    await refreshBanCache();
  // Kick any live socket belonging to the banned identity.
  for (const [sid, p] of profiles) {
    if ((clientHash && clientHashOf(p.clientId) === clientHash) ||
        (ipHash && ipHashOf(p.ip) === ipHash)) {
      io.to(sid).emit('banned');
      io.sockets.sockets.get(sid)?.disconnect(true);
    }
  }
  res.json({ ok: true, banned: await store.listBans() });
}));

process.on('uncaughtException', e => { console.error('fatal, restarting:', e); process.exit(1); });
process.on('unhandledRejection', e => { console.error('fatal, restarting:', e); process.exit(1); });
store.init().then(refreshBanCache)
  .then(() => {
    console.log(store.mode === 'postgres'
      ? 'Storage: Postgres (reports & bans persist)'
      : 'Storage: in-memory (set DATABASE_URL for permanent reports & bans)');
    server.listen(PORT, () => console.log(`JU Alap listening on http://localhost:${PORT}`));
  })
  .catch(e => {
    console.error('Database init failed — check DATABASE_URL:', e.message);
    process.exit(1);
  });
