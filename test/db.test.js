// Unit test for db.js Postgres code path using a mock pool (no real DB).
const assert = require('assert');
const { createStore, hashIdentity, normalizeIp } = require('../db');

(async () => {
  // Hashing: deterministic, kind-separated, never contains the raw value.
  const h1 = hashIdentity('secret', 'client', 'client-aaaa');
  assert.strictEqual(h1, hashIdentity('secret', 'client', 'client-aaaa'));
  assert.notStrictEqual(h1, hashIdentity('secret', 'ip', 'client-aaaa'));
  assert.ok(!h1.includes('client-aaaa'));
  assert.strictEqual(hashIdentity('secret', 'client', ''), null);
  assert.strictEqual(normalizeIp('::ffff:1.2.3.4'), '1.2.3.4');
  assert.strictEqual(normalizeIp('1.2.3.4, 5.6.7.8'), '1.2.3.4');
  console.log('hashing ok');

  // Mock pool: records queries, returns canned rows per statement type.
  const queries = [];
  const reportRow = {
    id: '11111111-1111-1111-1111-111111111111', created_at: new Date('2026-12-19T00:00:00Z'),
    reason: 'spam', status: 'open', reporter_hash: 'rh', reported_hash: 'th',
    reported_ip_hash: 'ih', reporter_dept: 'Economics', reporter_batch: '52',
    reported_dept: 'English', reported_batch: '51',
    snapshot: [{ who: 'reported', text: 'hi', at: '2026-12-19T00:00:00Z' }]
  };
  const mockPool = {
    async query(sql, params) {
      queries.push({ sql, params });
      if (/CREATE TABLE/.test(sql)) return { rows: [], rowCount: 0 };
      if (/INSERT INTO reports/.test(sql)) return { rows: [], rowCount: 1 };
      if (/SELECT \* FROM reports ORDER/.test(sql)) return { rows: [reportRow], rowCount: 1 };
      if (/SELECT \* FROM reports WHERE/.test(sql)) return { rows: [reportRow], rowCount: 1 };
      if (/DELETE FROM reports/.test(sql)) return { rows: [], rowCount: 1 };
      if (/UPDATE reports SET status/.test(sql)) return { rows: [], rowCount: 1 };
      if (/INSERT INTO bans/.test(sql)) return { rows: [], rowCount: 1 };
      if (/SELECT 1 FROM bans/.test(sql)) return { rows: params[0] === 'th' ? [{}] : [], rowCount: params[0] === 'th' ? 1 : 0 };
      if (/FROM bans ORDER/.test(sql)) return { rows: [{ id: 'b1', created_at: new Date(), client_hash: 'th', ip_hash: 'ih', reason: 'spam', report_id: reportRow.id }], rowCount: 1 };
      throw new Error('unexpected SQL: ' + sql);
    },
    async end() {}
  };

  const store = createStore({ databaseUrl: 'postgres://mock', poolFactory: () => mockPool });
  assert.strictEqual(store.mode, 'postgres');
  await store.init();
  assert.ok(/CREATE TABLE IF NOT EXISTS reports/.test(queries[0].sql));
  assert.ok(/CREATE TABLE IF NOT EXISTS bans/.test(queries[0].sql));
  console.log('schema auto-create ok');

  await store.saveReport({
    id: reportRow.id, at: '2026-12-19T00:00:00Z', reason: 'spam', status: 'open',
    reporterHash: 'rh', reportedHash: 'th', reportedIpHash: 'ih',
    reporterProfile: { dept: 'Economics', batch: '52' },
    reportedProfile: { dept: 'English', batch: '51' },
    snapshot: reportRow.snapshot
  });
  const insert = queries.find(q => /INSERT INTO reports/.test(q.sql));
  assert.ok(insert.params.includes('th') && insert.params.includes('ih'));
  assert.ok(!JSON.stringify(insert.params).includes('client-'));
  console.log('saveReport ok (hashes only)');

  const list = await store.listReports();
  assert.strictEqual(list[0].reportedProfile.dept, 'English');
  assert.strictEqual(list[0].status, 'open');
  assert.strictEqual(list[0].snapshot[0].text, 'hi');
  const one = await store.getReport(reportRow.id);
  assert.strictEqual(one.reportedHash, 'th');
  assert.strictEqual(await store.setReportStatus(reportRow.id, 'resolved'), true);
  assert.strictEqual(await store.deleteReport(reportRow.id), true);
  console.log('list/get/status/delete ok');

  await store.addBan({ clientHash: 'th', ipHash: 'ih', reason: 'spam', reportId: reportRow.id });
  assert.strictEqual(await store.isBanned({ clientHash: 'th', ipHash: null }), true);
  assert.strictEqual(await store.isBanned({ clientHash: 'other', ipHash: null }), false);
  assert.strictEqual(await store.isBanned({ clientHash: null, ipHash: null }), false);
  const bans = await store.listBans();
  assert.strictEqual(bans[0].clientHash, 'th');
  console.log('ban add/check/list ok');

  // Memory fallback when no DATABASE_URL.
  const mem = createStore({ databaseUrl: '' });
  assert.strictEqual(mem.mode, 'memory');
  await mem.init();
  await mem.saveReport({ id: 'm1', at: new Date().toISOString(), reason: 'other', status: 'open', snapshot: [] });
  assert.strictEqual((await mem.listReports()).length, 1);
  await mem.addBan({ clientHash: 'x', ipHash: null });
  assert.strictEqual(await mem.isBanned({ clientHash: 'x' }), true);
  console.log('memory fallback ok');

  console.log('DB TEST PASSED');
})().catch(e => { console.error('DB TEST FAILED:', e); process.exit(1); });
