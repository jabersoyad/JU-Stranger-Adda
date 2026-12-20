// Permanent storage for reports and bans.
//
// - If DATABASE_URL is set (Neon Postgres in production), reports and bans
//   are stored in Postgres and survive restarts/redeploys.
// - If DATABASE_URL is absent, an in-memory store with the same interface is
//   used, so local development and tests work with zero setup.
//
// Privacy: raw anonymous client IDs are NEVER stored; matching uses
// HMAC-SHA256 hashes (keyed with BAN_HASH_SECRET). Raw IP addresses are kept
// only for moderation: on a report (the reported user's IP) and on a ban, so
// the admin can see who was banned and unban them later. Deleting the report
// or unbanning removes that IP.
const crypto = require('crypto');

function hashIdentity(secret, kind, value) {
  if (!value) return null;
  return crypto.createHmac('sha256', secret).update(`${kind}:${value}`).digest('hex');
}

function normalizeIp(ip) {
  if (!ip) return '';
  return String(ip).split(',')[0].trim().replace(/^::ffff:/, '');
}

// ---------------------------------------------------------------- memory ---
function createMemoryStore() {
  const reports = [];
  const bans = []; const images = new Map(); const feedback = [];
  return {
    mode: 'memory',
    async init() {},
    async saveReport(report) {
      reports.unshift(report);
      if (reports.length > 500) reports.pop();
      return report;
    },
    async listReports(limit = 200) { return reports.slice(0, limit); },
    async getReport(id) { return reports.find(r => r.id === id) || null; },
    async deleteReport(id) {
      const i = reports.findIndex(r => r.id === id);
      if (i !== -1) reports.splice(i, 1);
      return i !== -1;
    },
    async setReportStatus(id, status) {
      const r = reports.find(x => x.id === id);
      if (!r) return false;
      r.status = status;
      return true;
    },
    async addBan(ban) {
      const exists = bans.some(b =>
        (ban.clientHash && b.clientHash === ban.clientHash) ||
        (ban.ipHash && b.ipHash === ban.ipHash));
      if (!exists) bans.unshift({ id: crypto.randomUUID(), at: new Date().toISOString(), attempts: 0, lastSeenAt: null, lastIp: null, ...ban });
    },
    // A banned user tried to come back: count it and fill in the IP if it was unknown.
    async touchBan({ clientHash, ipHash, ip }) {
      bans.forEach(b => {
        if (!((clientHash && b.clientHash === clientHash) || (ipHash && b.ipHash === ipHash))) return;
        b.attempts = (b.attempts || 0) + 1; b.lastSeenAt = new Date().toISOString();
        if (ip) { b.lastIp = ip; if (!b.ip) b.ip = ip; }
      });
    },
    async isBanned({ clientHash, ipHash }) {
      return bans.some(b =>
        (clientHash && b.clientHash === clientHash) ||
        (ipHash && b.ipHash === ipHash));
    },
    async listBans() { return bans.slice(); },
    async saveImage(img) { images.set(img.id, img); },
    async getImage(id) { const i = images.get(id); return i && i.expiresAt > Date.now() ? i : null; },
    async deleteBan(id) { const i=bans.findIndex(b=>b.id===id); if(i!==-1)bans.splice(i,1); return i!==-1; },
    async listImages(limit=100) { return [...images.values()].filter(i=>i.expiresAt>Date.now()).slice(-limit).reverse().map(i=>({id:i.id,at:i.at,senderHash:i.senderHash,senderIpHash:i.senderIpHash,gender:i.gender,hall:i.hall,dept:i.dept,batch:i.batch,mood:i.mood})); },
    async deleteImage(id) { return images.delete(id); },
    async saveFeedback(f) { feedback.unshift(f); if (feedback.length > 500) feedback.pop(); return f; },
    async listFeedback(limit = 200) { return feedback.slice(0, limit); },
    async deleteFeedback(id) { const i = feedback.findIndex(f => f.id === id); if (i !== -1) feedback.splice(i, 1); return i !== -1; },
    async close() {}
  };
}

// -------------------------------------------------------------- postgres ---
const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS reports (
  id UUID PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  reporter_hash TEXT,
  reported_hash TEXT,
  reported_ip_hash TEXT,
  reporter_dept TEXT NOT NULL DEFAULT '',
  reporter_batch TEXT NOT NULL DEFAULT '',
  reported_dept TEXT NOT NULL DEFAULT '',
  reported_batch TEXT NOT NULL DEFAULT '',
  snapshot JSONB NOT NULL DEFAULT '[]'::jsonb
);
CREATE INDEX IF NOT EXISTS reports_created_at_idx ON reports (created_at DESC);
CREATE TABLE IF NOT EXISTS bans (
  id UUID PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  client_hash TEXT,
  ip_hash TEXT,
  reason TEXT NOT NULL DEFAULT '',
  report_id UUID REFERENCES reports(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS bans_client_hash_idx ON bans (client_hash) WHERE client_hash IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS bans_ip_hash_idx ON bans (ip_hash) WHERE ip_hash IS NOT NULL;
CREATE TABLE IF NOT EXISTS images (
  id UUID PRIMARY KEY, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL, mime TEXT NOT NULL, data BYTEA NOT NULL,
  sender_hash TEXT, sender_ip_hash TEXT
);
ALTER TABLE images ADD COLUMN IF NOT EXISTS sender_ip_hash TEXT;
ALTER TABLE images ADD COLUMN IF NOT EXISTS sender_gender TEXT;
ALTER TABLE images ADD COLUMN IF NOT EXISTS sender_hall TEXT;
ALTER TABLE images ADD COLUMN IF NOT EXISTS sender_dept TEXT;
ALTER TABLE images ADD COLUMN IF NOT EXISTS sender_batch TEXT;
ALTER TABLE images ADD COLUMN IF NOT EXISTS sender_mood TEXT;
CREATE TABLE IF NOT EXISTS feedback (
  id UUID PRIMARY KEY, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  kind TEXT NOT NULL DEFAULT 'suggestion', text TEXT NOT NULL
);
ALTER TABLE reports ADD COLUMN IF NOT EXISTS reporter_profile JSONB;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS reported_profile JSONB;
ALTER TABLE reports ADD COLUMN IF NOT EXISTS reported_ip TEXT;
ALTER TABLE bans ADD COLUMN IF NOT EXISTS ip TEXT;
ALTER TABLE bans ADD COLUMN IF NOT EXISTS last_ip TEXT;
ALTER TABLE bans ADD COLUMN IF NOT EXISTS profile JSONB;
ALTER TABLE bans ADD COLUMN IF NOT EXISTS source TEXT;
ALTER TABLE bans ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bans ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;
`;

function jsonOf(v) { if (!v) return null; if (typeof v === 'object') return v; try { return JSON.parse(v); } catch (e) { return null; } }
function rowToReport(row) {
  return {
    id: row.id,
    at: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
    reason: row.reason,
    status: row.status || 'open',
    reporterHash: row.reporter_hash,
    reportedHash: row.reported_hash,
    reportedIpHash: row.reported_ip_hash,
    reportedIp: row.reported_ip || null,
    reporterProfile: { dept: row.reporter_dept || '', batch: row.reporter_batch || '', ...(jsonOf(row.reporter_profile) || {}) },
    reportedProfile: { dept: row.reported_dept || '', batch: row.reported_batch || '', ...(jsonOf(row.reported_profile) || {}) },
    snapshot: Array.isArray(row.snapshot) ? row.snapshot : JSON.parse(row.snapshot || '[]')
  };
}

function createPostgresStore(pool) {
  return {
    mode: 'postgres',
    async init() { await pool.query(SCHEMA_SQL); },
    async saveReport(r) {
      await pool.query(
        `INSERT INTO reports (id, created_at, reason, status, reporter_hash, reported_hash,
           reported_ip_hash, reporter_dept, reporter_batch, reported_dept, reported_batch, snapshot,
           reporter_profile, reported_profile, reported_ip)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [r.id, r.at, r.reason, r.status || 'open', r.reporterHash, r.reportedHash, r.reportedIpHash,
         r.reporterProfile?.dept || '', r.reporterProfile?.batch || '',
         r.reportedProfile?.dept || '', r.reportedProfile?.batch || '',
         JSON.stringify(r.snapshot || []),
         JSON.stringify(r.reporterProfile || {}), JSON.stringify(r.reportedProfile || {}),
         r.reportedIp || null]);
      return r;
    },
    async listReports(limit = 200) {
      const { rows } = await pool.query(
        'SELECT * FROM reports ORDER BY created_at DESC LIMIT $1', [limit]);
      return rows.map(rowToReport);
    },
    async getReport(id) {
      const { rows } = await pool.query('SELECT * FROM reports WHERE id = $1', [id]);
      return rows.length ? rowToReport(rows[0]) : null;
    },
    async deleteReport(id) {
      const res = await pool.query('DELETE FROM reports WHERE id = $1', [id]);
      return res.rowCount > 0;
    },
    async setReportStatus(id, status) {
      const res = await pool.query('UPDATE reports SET status = $2 WHERE id = $1', [id, status]);
      return res.rowCount > 0;
    },
    async addBan(ban) {
      // One row per identity; ignore if this client/IP is already banned.
      await pool.query(
        `INSERT INTO bans (id, client_hash, ip_hash, reason, report_id, ip, profile, source)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT DO NOTHING`,
        [crypto.randomUUID(), ban.clientHash || null, ban.ipHash || null,
         ban.reason || '', ban.reportId || null, ban.ip || null,
         JSON.stringify(ban.profile || {}), ban.source || null]);
    },
    // A banned user tried to come back: count it and fill in the IP if it was unknown.
    async touchBan({ clientHash, ipHash, ip }) {
      if (!clientHash && !ipHash) return;
      await pool.query(
        `UPDATE bans SET attempts = attempts + 1, last_seen_at = now(),
           last_ip = COALESCE($3, last_ip), ip = COALESCE(ip, $3)
         WHERE ($1::text IS NOT NULL AND client_hash = $1) OR ($2::text IS NOT NULL AND ip_hash = $2)`,
        [clientHash || null, ipHash || null, ip || null]);
    },
    async isBanned({ clientHash, ipHash }) {
      if (!clientHash && !ipHash) return false;
      const { rows } = await pool.query(
        'SELECT 1 FROM bans WHERE ($1::text IS NOT NULL AND client_hash = $1) OR ($2::text IS NOT NULL AND ip_hash = $2) LIMIT 1',
        [clientHash || null, ipHash || null]);
      return rows.length > 0;
    },
    async listBans() {
      const { rows } = await pool.query(
        'SELECT * FROM bans ORDER BY created_at DESC LIMIT 500');
      const iso = d => d instanceof Date ? d.toISOString() : (d || null);
      return rows.map(r => ({
        id: r.id,
        at: iso(r.created_at),
        clientHash: r.client_hash, ipHash: r.ip_hash,
        reason: r.reason, reportId: r.report_id,
        ip: r.ip || null, lastIp: r.last_ip || null,
        profile: jsonOf(r.profile) || {}, source: r.source || null,
        attempts: r.attempts || 0, lastSeenAt: iso(r.last_seen_at)
      }));
    },
    async saveImage(img) {
      await pool.query('DELETE FROM images WHERE expires_at < now()');
      await pool.query('INSERT INTO images (id, expires_at, mime, data, sender_hash, sender_ip_hash, sender_gender, sender_hall, sender_dept, sender_batch, sender_mood) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
        [img.id, new Date(img.expiresAt).toISOString(), img.mime, img.data, img.senderHash || null, img.senderIpHash || null, img.gender||'', img.hall||'', img.dept||'', img.batch||'', img.mood||'']);
    },
    async getImage(id) {
      const { rows } = await pool.query('SELECT mime, data FROM images WHERE id=$1 AND expires_at > now()', [id]);
      return rows.length ? { mime: rows[0].mime, data: rows[0].data } : null;
    },
    async deleteBan(id) { const r=await pool.query('DELETE FROM bans WHERE id=$1',[id]); return r.rowCount>0; },
    async listImages(limit=100) {
      const { rows } = await pool.query('SELECT id, created_at, sender_hash, sender_ip_hash, sender_gender, sender_hall, sender_dept, sender_batch, sender_mood FROM images WHERE expires_at > now() ORDER BY created_at DESC LIMIT $1',[limit]);
      return rows.map(r=>({id:r.id,at:r.created_at,senderHash:r.sender_hash,senderIpHash:r.sender_ip_hash,gender:r.sender_gender,hall:r.sender_hall,dept:r.sender_dept,batch:r.sender_batch,mood:r.sender_mood}));
    },
    async deleteImage(id) { const r=await pool.query('DELETE FROM images WHERE id=$1',[id]); return r.rowCount>0; },
    async saveFeedback(f) { await pool.query('INSERT INTO feedback (id, kind, text) VALUES ($1,$2,$3)', [f.id, f.kind, f.text]); return f; },
    async listFeedback(limit = 200) {
      const { rows } = await pool.query('SELECT id, created_at, kind, text FROM feedback ORDER BY created_at DESC LIMIT $1', [limit]);
      return rows.map(r => ({ id: r.id, at: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at, kind: r.kind, text: r.text }));
    },
    async deleteFeedback(id) { const r = await pool.query('DELETE FROM feedback WHERE id=$1', [id]); return r.rowCount > 0; },
    async close() { await pool.end(); }
  };
}

// ---------------------------------------------------------------- factory --
// poolFactory is injectable so tests can pass a mock pool.
function createStore({ databaseUrl = process.env.DATABASE_URL || '', poolFactory } = {}) {
  if (!databaseUrl) return createMemoryStore();
  let pool;
  if (poolFactory) {
    pool = poolFactory(databaseUrl);
  } else {
    const { Pool } = require('pg');
    const needsSsl = /sslmode=require/i.test(databaseUrl) || /\.neon\.tech/i.test(databaseUrl);
    pool = new Pool({
      connectionString: databaseUrl,
      max: 5, // Neon free tier: keep the pool small
      ssl: needsSsl ? { rejectUnauthorized: false } : undefined
    });
  }
  return createPostgresStore(pool);
}

module.exports = { createStore, createMemoryStore, createPostgresStore, hashIdentity, normalizeIp, SCHEMA_SQL };
