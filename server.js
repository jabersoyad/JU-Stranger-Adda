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

// ---------- live state (in memory; chats are never written to disk) ----------
// Only REPORTS and BANS persist (Postgres via DATABASE_URL, see db.js).
const queue = [];                 // waiting sockets
const partners = new Map();       // socketId -> socketId
const profiles = new Map();       // socketId -> {clientId, ip, dept, batch, prefDept, prefBatch}
const histories = new Map();      // roomKey -> last messages (memory only, for report snapshot)
const blockedPairs = new Set();   // "clientA|clientB" sorted (session-level block)
let banCache = [];
const disconnected = new Map(); // clientId -> {socketId, timer} grace period for reconnect
const GRACE_MS = 60000;                // loaded at startup, refreshed on new ban (saves DB compute)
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
  return { mood: p.mood || 'casual', interests: p.interests || [] };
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
function tryMatch(socket) {
  let idx = queue.findIndex(other => other.id !== socket.id && compatible(socket, other) && sharedInterest(socket, other));
  if (idx === -1) idx = queue.findIndex(other => other.id !== socket.id && compatible(socket, other) && interestReady(socket, other));
  if (idx === -1) {
    if (!queue.includes(socket)) queue.push(socket);
    const moodCounts = { casual: 0, date: 0, deep: 0 };
    queue.forEach(q => { const m = profiles.get(q.id)?.mood || 'casual'; moodCounts[m]++; });
    socket.emit('waiting', { online: io.engine.clientsCount, moodCounts, yourMood: profiles.get(socket.id)?.mood || 'casual' });
    clearTimeout(socket.data.interestTimer);
    socket.data.interestTimer = setTimeout(() => { if (queue.includes(socket)) tryMatch(socket); }, 21000);
    return;
  }
  const other = queue.splice(idx, 1)[0];
  const qi = queue.indexOf(socket); if (qi !== -1) queue.splice(qi, 1);
  partners.set(socket.id, other.id);
  partners.set(other.id, socket.id);
  histories.set(roomKey(socket.id, other.id), []);
  socket.emit('matched', { partner: profiles.get(socket.id)?.premium ? { ...publicProfile(other), gender: profiles.get(other.id)?.gender, hall: profiles.get(other.id)?.hall, dept: profiles.get(other.id)?.dept, batch: profiles.get(other.id)?.batch } : publicProfile(other) });
  other.emit('matched', { partner: publicProfile(socket) });
}

function endChat(socket, notifyPartner = true) {
  const partnerId = partners.get(socket.id);
  const qi = queue.indexOf(socket); if (qi !== -1) queue.splice(qi, 1);
  if (partnerId) {
    partners.delete(socket.id); partners.delete(partnerId);
    histories.delete(roomKey(socket.id, partnerId));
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
      socket.emit('banned'); return;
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
        socket.emit('matched', { partner: publicProfile(io.sockets.sockets.get(partnerId) || { id: partnerId }),
          resumed: true, history: hist.map(m => ({ mine: m.from === profile.clientId, text: m.text })) });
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

  socket.on('message', raw => {
    const partnerId = partners.get(socket.id);
    if (!partnerId) return;
    const text = String(raw || '').trim().slice(0, 500);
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
    hist.push({ from: profiles.get(socket.id)?.clientId || socket.id, text, at: new Date().toISOString() });
    if (hist.length > 50) hist.shift();
    histories.set(roomKey(socket.id, partnerId), hist);
    io.to(partnerId).emit('message', { text });
    socket.emit('message_sent', { text });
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
    hist.push({ from: profiles.get(socket.id)?.clientId || socket.id, text: '[image ' + id + ']', at: new Date().toISOString() });
    if (hist.length > 50) hist.shift(); histories.set(roomKey(socket.id, partnerId), hist);
    io.to(partnerId).emit('image', { url: '/api/image/' + id });
    socket.emit('image_sent', { url: '/api/image/' + id });
  });

  socket.on('typing', isTyping => {
    const partnerId = partners.get(socket.id);
    if (partnerId) io.to(partnerId).emit('typing', !!isTyping);
  });

  socket.on('next', () => { endChat(socket); const p = profiles.get(socket.id); if (p) { p.joinedAt = Date.now(); tryMatch(socket); } });
  socket.on('leave', () => endChat(socket));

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
    const them = partnerId ? profiles.get(partnerId) : null;
    const reason = ['harassment','sexual','spam','scam','hate','other'].includes(payload?.reason) ? payload.reason : 'other';
    try {
      await store.saveReport({
        id: crypto.randomUUID(),
        at: new Date().toISOString(),
        reason,
        status: 'open',
        // Only hashes are stored — never raw client IDs or IPs.
        reporterHash: me ? clientHashOf(me.clientId) : null,
        reportedHash: them ? clientHashOf(them.clientId) : null,
        reportedIpHash: them ? ipHashOf(them.ip) : null,
        reporterProfile: me ? { dept: me.dept, batch: me.batch, gender: me.gender, hall: me.hall } : {},
        reportedProfile: them ? { dept: them.dept, batch: them.batch, gender: them.gender, hall: them.hall } : {},
        snapshot: partnerId ? (histories.get(roomKey(socket.id, partnerId)) || []).map(m => ({ who: m.from === me?.clientId ? 'reporter' : 'reported', text: m.text, at: m.at })) : []
      });
      socket.emit('system', 'Report received. Thank you. You can press Next.');
    } catch (e) {
      console.error('save report failed:', e.message);
      socket.emit('system', 'Report failed, please try again.');
    }
  });

  socket.on('disconnect', () => {
    const profile = profiles.get(socket.id);
    const partnerId = partners.get(socket.id);
    const qi = queue.indexOf(socket); if (qi !== -1) queue.splice(qi, 1);
    if (profile && partnerId) {
      io.to(partnerId).emit('partner_reconnecting');
      const timer = setTimeout(() => {
        if (partners.get(socket.id) !== partnerId) return;
        disconnected.delete(profile.clientId);
        partners.delete(socket.id); partners.delete(partnerId);
        histories.delete(roomKey(socket.id, partnerId));
        profiles.delete(socket.id);
        io.to(partnerId).emit('partner_left');
      }, GRACE_MS);
      disconnected.set(profile.clientId, { socketId: socket.id, timer });
    } else {
      profiles.delete(socket.id);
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
const wrap = fn => (req, res) => fn(req, res).catch(e => {
  console.error('admin api failed:', e.message);
  res.status(500).json({ error: 'Server error' });
});
app.get('/api/admin/live', requireAdmin, wrap(async (req, res) => {
  const waitingIds = new Set(queue.map(q => q.id));
  const live = [...profiles.entries()].map(([socketId, p]) => ({ socketId, gender: p.gender || '', hall: p.hall || '', dept: p.dept || '', batch: p.batch || '', mood: p.mood || 'casual', interests: p.interests || [], state: waitingIds.has(socketId) ? 'waiting' : (partners.has(socketId) ? 'chatting' : 'online'), waitingSeconds: waitingIds.has(socketId) && p.joinedAt ? Math.round((Date.now()-p.joinedAt)/1000) : 0 }));
  res.json({ online: io.engine.clientsCount, live });
}));
app.post('/api/admin/ban-live', requireAdmin, wrap(async (req, res) => {
  const socketId = String(req.body?.socketId || '');
  const p = profiles.get(socketId);
  if (!p) return res.status(404).json({ error: 'User not live' });
  await store.addBan({ clientHash: clientHashOf(p.clientId), ipHash: ipHashOf(p.ip), reason: String(req.body?.reason || 'admin ban'), reportId: null });
  await refreshBanCache();
  io.to(socketId).emit('banned');
  io.sockets.sockets.get(socketId)?.disconnect(true);
  res.json({ ok: true });
}));
app.get('/api/admin/bans', requireAdmin, wrap(async (req, res) => {
  const bans = await store.listBans();
  res.json({ bans: bans.map(b => ({ id: b.id, at: b.at || b.created_at, reason: b.reason || '' })) });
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
    chats.push({ a: { socketId: a, ...pub(pa) }, b: { socketId: b, ...pub(pb) },
      messages: (histories.get(key) || []).map(m => ({ who: m.from === pa.clientId ? 'A' : 'B', text: m.text, at: m.at })) });
  }
  res.json({ chats });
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
  await store.addBan({ clientHash: img.senderHash, ipHash: img.senderIpHash, reason: 'image abuse / crime prevention' });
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
  let clientHash = null, ipHash = null, reportId = null;
  if (req.body?.reportId) {
    const report = await store.getReport(String(req.body.reportId));
    if (!report) return res.status(404).json({ error: 'Report not found' });
    clientHash = report.reportedHash; ipHash = report.reportedIpHash; reportId = report.id;
  } else if (req.body?.clientId) {
    clientHash = clientHashOf(String(req.body.clientId));
  }
  if (!clientHash && !ipHash) return res.status(400).json({ error: 'Nothing to ban' });
  await store.addBan({ clientHash, ipHash, reason: String(req.body?.reason || ''), reportId });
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
