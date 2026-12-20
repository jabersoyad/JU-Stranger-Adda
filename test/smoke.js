const { spawn } = require('child_process');
const { io } = require('socket.io-client');
const PORT = 3107, URL = `http://localhost:${PORT}`;
const server = spawn('node', ['server.js'], { env: { ...process.env, PORT, ADMIN_TOKEN: 'test-token-123', DATABASE_URL: '' }, stdio: 'pipe' });
const wait = ms => new Promise(r => setTimeout(r, ms));
function once(socket, event, timeout = 4000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout waiting ' + event)), timeout);
    socket.once(event, data => { clearTimeout(t); resolve(data); });
  });
}
(async () => {
  try {
    await wait(2500);
    const health = await (await fetch(URL + '/health')).json();
    if (!health.ok) throw new Error('health failed');
    const home = await (await fetch(URL + '/')).text();
    if (!home.includes('JU Alap')) throw new Error('home failed');

    const a = io(URL), b = io(URL);
    await Promise.all([once(a, 'connect'), once(b, 'connect')]);
    const ma = once(a, 'matched'), mb = once(b, 'matched');
    a.emit('join_queue', { clientId: 'client-aaaa', dept: 'Economics', batch: '52', gender: 'M', hall: 'Test Hall', prefDept: true });
    await wait(150);
    b.emit('join_queue', { clientId: 'client-bbbb', dept: 'Economics', batch: '52', gender: 'M', hall: 'Test Hall' });
    const [ra, rb] = await Promise.all([ma, mb]);
    console.log('matched:', ra.partner, rb.partner);

    const got = once(b, 'message');
    a.emit('message', 'Hi, tea or coffee?');
    console.log('message delivered:', (await got).text);

    const social = once(b, 'message');
    await wait(400);
    a.emit('message', 'my instagram is @mir.test and number 01712345678');
    console.log('social/contact allowed:', (await social).text);
    const blocked = once(a, 'system');
    await wait(400);
    a.emit('message', 'visit https://example.com now');
    console.log('link blocked:', await blocked);

    a.emit('report', { reason: 'spam' });
    await wait(300);
    const admin = await (await fetch(URL + '/api/admin/reports', { headers: { 'x-admin-token': 'test-token-123' } })).json();
    if (!admin.reports.length || !admin.reports[0].snapshot.length) throw new Error('report snapshot missing');
    console.log('report snapshot ok:', admin.reports[0].reason, admin.reports[0].snapshot.length, 'messages');
    const denied = await fetch(URL + '/api/admin/reports');
    if (denied.status !== 401) throw new Error('admin auth failed');
    console.log('admin auth ok (401 without token)');
    if (JSON.stringify(admin).includes('client-aaaa') || JSON.stringify(admin).includes('client-bbbb'))
      throw new Error('raw client id leaked in admin reports');
    console.log('privacy ok (no raw client ids stored/shown)');

    const H = { 'x-admin-token': 'test-token-123', 'content-type': 'application/json' };
    const repId = admin.reports[0].id;
    await fetch(URL + '/api/admin/reports/' + repId + '/status',
      { method: 'PATCH', headers: H, body: JSON.stringify({ status: 'reviewed' }) });
    const afterStatus = await (await fetch(URL + '/api/admin/reports', { headers: H })).json();
    if (afterStatus.reports[0].status !== 'reviewed') throw new Error('status not persisted');
    console.log('report status ok');

    const bGone = once(b, 'banned');
    await fetch(URL + '/api/admin/ban',
      { method: 'POST', headers: H, body: JSON.stringify({ reportId: repId, reason: 'spam' }) });
    await bGone;
    console.log('live banned socket kicked ok');
    const b2 = io(URL);
    await once(b2, 'connect');
    const bannedAgain = once(b2, 'banned');
    b2.emit('join_queue', { clientId: 'client-bbbb', dept: 'Economics', batch: '52', gender: 'M', hall: 'Test Hall' });
    await bannedAgain;
    console.log('banned identity blocked on rejoin ok');
    b2.close();

    await fetch(URL + '/api/admin/reports/' + repId, { method: 'DELETE', headers: H });
    const afterDelete = await (await fetch(URL + '/api/admin/reports', { headers: H })).json();
    if (afterDelete.reports.length) throw new Error('report delete failed');
    if (!afterDelete.banned.length) throw new Error('ban should survive report delete');
    console.log('report delete ok, ban persists');
    a.close(); b.close();
    console.log('SMOKE TEST PASSED');
  } catch (e) {
    console.error('SMOKE TEST FAILED:', e.message);
    process.exitCode = 1;
  } finally { server.kill(); }
})();
