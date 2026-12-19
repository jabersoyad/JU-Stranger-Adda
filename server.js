const path = require('path');
const crypto = require('crypto');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const { createStore, hashIdentity, normalizeIp } = require('./db');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 16 * 1024 });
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
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:; img-src 'self' data:");
  next();
});
app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (req, res) => res.json({ ok: true, online: io.engine.clientsCount }));

// ---------- live state (in memory; chats are never written to disk) ----------
// Only REPORTS and BANS persist (Postgres via DATABASE_URL, see db.js).
const queue = [];                 // waiting sockets
const partners = new Map();       // socketId -> socketId
const profiles = new Map();       // socketId -> {clientId, ip, dept, batch, prefDept, prefBatch}
const histories = new Map();      // roomKey -> last messages (memory only, for report snapshot)
const blockedPairs = new Set();   // "clientA|clientB" sorted (session-level block)

const DEPARTMENTS = ['Economics','English','Bangla','History','Philosophy','International Relations','Government and Politics','Public Administration','Anthropology','Geography and Environment','Urban and Regional Planning','Archaeology','Mathematics','Statistics','Physics','Chemistry','Biochemistry and Molecular Biology','Microbiology','Botany','Zoology','Environmental Sciences','Geological Sciences','Computer Science and Engineering','Information Technology','Pharmacy','Public Health and Informatics','Business Administration','Finance and Banking','Marketing','Accounting and Information Systems','Management Studies','Drama and Dramatics','Fine Arts','Law and Justice','Journalism and Media Studies','Other'];

function cleanProfile(p = {}) {
  const dept = DEPARTMENTS.includes(p.dept) ? p.dept : '';
  const batch = /^\d{2}$/.test(String(p.batch || '')) ? String(p.batch) : '';
  const clientId = /^[a-zA-Z0-9-]{8,64}$/.test(String(p.clientId || '')) ? String(p.clientId) : crypto.randomUUID();
  return { clientId, dept, batch, prefDept: !!p.prefDept, prefBatch: !!p.prefBatch };
}
function pairKey(a, b) { return [a, b].sort().join('|'); }
function roomKey(a, b) { return [a, b].sort().join(':'); }

function compatible(a, b) {
  const pa = profiles.get(a.id), pb = profiles.get(b.id);
  if (!pa || !pb || pa.clientId === pb.clientId) return false;
  if (blockedPairs.has(pairKey(pa.clientId, pb.clientId))) return false;
  if ((pa.prefDept || pb.prefDept) && !(pa.dept && pa.dept === pb.dept)) return false;
  if ((pa.prefBatch || pb.prefBatch) && !(pa.batch && pa.batch === pb.batch)) return false;
  return true;
}

function publicProfile(socket) {
  const p = profiles.get(socket.id) || {};
  return { dept: p.dept || '', batch: p.batch || '' };
}

function tryMatch(socket) {
  const idx = queue.findIndex(other => other.id !== socket.id && compatible(socket, other));
  if (idx === -1) {
    if (!queue.includes(socket)) queue.push(socket);
    socket.emit('waiting', { online: io.engine.clientsCount });
    return;
  }
  const other = queue.splice(idx, 1)[0];
  const qi = queue.indexOf(socket); if (qi !== -1) queue.splice(qi, 1);
  partners.set(socket.id, other.id);
  partners.set(other.id, socket.id);
  histories.set(roomKey(socket.id, other.id), []);
  socket.emit('matched', { partner: publicProfile(other) });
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

// ---------- content filter: links, phone, email, social handles ----------
const BLOCKED_PATTERNS = [
  /https?:\/\//i, /www\./i, /\b[a-z0-9-]+\.(com|net|org|bd|io|me|gg|xyz|info|site|online)\b/i,
  /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i,
  /(\+?880|0)1[3-9][\s-]?\d{4}[\s-]?\d{4}/, /\b\d{11}\b/,
  /@[a-z0-9._]{3,}/i,
  /\b(facebook|instagram|whatsapp|telegram|messenger|snapchat|tiktok|imo|viber)\b.*\b(id|username|handle|number|profile|link|add|search|dm|inbox)\b/i,
  /\b(fb|ig|insta)\s*[:\-]?\s*[a-z0-9._]{3,}/i,
  /\b(bkash|nagad|rocket)\b.*\d{6,}/i
];
function containsContact(text) { return BLOCKED_PATTERNS.some(rx => rx.test(text)); }

io.on('connection', socket => {
  io.emit('online_count', io.engine.clientsCount);
  socket.data.msgTimes = [];

  socket.on('join_queue', async payload => {
    const profile = cleanProfile(payload);
    profile.ip = socketIp(socket);
    try {
      if (await store.isBanned({ clientHash: clientHashOf(profile.clientId), ipHash: ipHashOf(profile.ip) })) {
        socket.emit('banned'); return;
      }
    } catch (e) { console.error('ban check failed:', e.message); }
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
      socket.emit('system', 'Ektu slow koro, rate limit. / Please slow down.');
      return;
    }
    if (containsContact(text)) {
      socket.emit('system', 'Link, phone, email ba social handle share kora jabe na. / Contact details are blocked for safety.');
      return;
    }
    socket.data.msgTimes.push(now); socket.data.lastMsg = now;
    const hist = histories.get(roomKey(socket.id, partnerId)) || [];
    hist.push({ from: socket.id, text, at: new Date().toISOString() });
    if (hist.length > 50) hist.shift();
    histories.set(roomKey(socket.id, partnerId), hist);
    io.to(partnerId).emit('message', { text });
    socket.emit('message_sent', { text });
  });

  socket.on('typing', isTyping => {
    const partnerId = partners.get(socket.id);
    if (partnerId) io.to(partnerId).emit('typing', !!isTyping);
  });

  socket.on('next', () => { endChat(socket); if (profiles.has(socket.id)) tryMatch(socket); });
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
        reporterProfile: me ? { dept: me.dept, batch: me.batch } : {},
        reportedProfile: them ? { dept: them.dept, batch: them.batch } : {},
        snapshot: partnerId ? (histories.get(roomKey(socket.id, partnerId)) || []).map(m => ({ who: m.from === socket.id ? 'reporter' : 'reported', text: m.text, at: m.at })) : []
      });
      socket.emit('system', 'Report received. Dhonnobad. Chaile Next chap dao.');
    } catch (e) {
      console.error('save report failed:', e.message);
      socket.emit('system', 'Report save hoyni, abar try koro. / Report failed, please retry.');
    }
  });

  socket.on('disconnect', () => {
    endChat(socket);
    profiles.delete(socket.id);
    io.emit('online_count', io.engine.clientsCount);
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

store.init()
  .then(() => {
    console.log(store.mode === 'postgres'
      ? 'Storage: Postgres (reports & bans persist)'
      : 'Storage: in-memory (set DATABASE_URL for permanent reports & bans)');
    server.listen(PORT, () => console.log(`JU Stranger Adda listening on http://localhost:${PORT}`));
  })
  .catch(e => {
    console.error('Database init failed — check DATABASE_URL:', e.message);
    process.exit(1);
  });
