/**
 * Licensing, sign-in and team tests against a fake Licentic (nothing real is contacted, no real data is touched).
 *
 *   npm test
 *
 * Starts a fake Licentic on a free port, then the connector with demo Tally and a temporary data folder for each case,
 * and checks: the licence owner signs in with their Licentic account, users paid follow the licence (the admin plus the
 * users bought with dashboard-users, whatever the WhatsApp numbers; user-limit = numbers,
 * dashboard-users add-on, list-shaped limits, capital-letter status), seats are enforced, admins cannot lock
 * themselves out, role changes apply at once, and an installed connector cannot be claimed by a stranger.
 */
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
const check = (name, cond, detail) => { if (cond) { pass++; console.log(`PASS  ${name}`); } else { fail++; console.log(`FAIL  ${name}${detail ? `  ->  ${JSON.stringify(detail).slice(0, 300)}` : ''}`); } };

/* ---- fake Licentic: owner@acme.in and team@acme.in hold the same licence, other@foo.in another one, nolic@foo.in none */
let licence = {};
const ACCOUNTS = { 'owner@acme.in': 'Secret123', 'team@acme.in': 'Secret123', 'other@foo.in': 'Secret123', 'nolic@foo.in': 'Secret123' };
function fakeLicentic() {
  return http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
      const b = body ? JSON.parse(body) : {};
      const send = (code, o, h = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...h }); res.end(JSON.stringify(o)); };
      const tok = (req.headers.authorization || '').slice(7);
      if (req.url === '/api/user/login') {
        if (ACCOUNTS[b.email] !== b.password) return send(401, { message: 'Invalid email or password' });
        return send(200, { token: `T:${b.email}`, user: { email: b.email, name: 'Acme Owner' } }, { 'Set-Cookie': `refreshToken=R:${b.email}; HttpOnly` });
      }
      if (req.url === '/api/user/refresh') return send(200, { token: `T:${String(b.refreshToken).slice(2)}` });
      if (req.url === '/api/user/logout') return send(200, {});
      if (req.url.startsWith('/api/public/pricing')) return send(200, { plans: [] });
      const who = tok.startsWith('T:') ? tok.slice(2) : null;
      if (!who) return send(401, { message: 'unauthorized' });
      const has = who !== 'nolic@foo.in';
      const end = new Date(Date.now() + 200 * 86400000).toISOString();
      const status = licence.status || 'active';
      const key = who === 'other@foo.in' ? 'LIC-OTHER-9999-QQQQ' : 'LIC-ABCD-1234-WXYZ';
      const lic = { licenseKey: key, product: 'Tally WhatsApp Connector', licenseType: 'Yearly', status, endDate: end, maxLimits: licence.limits };
      const full = { _id: 'DOC-' + key, licenseKey: key, productId: { name: 'Tally WhatsApp Connector' }, licenseTypeId: { name: 'Yearly' }, status, endDate: end, maxLimits: licence.limits };
      // Licentic "Add more": the plan's numbers, and Users when the plan has that add-on; paying raises the limit
      const L = licence.limits || {};
      if (req.url === '/api/renewal/extras/DOC-' + key && req.method === 'GET') return send(200, { status: 'active', endDate: end, items: [
        { slug: 'user-limit', label: 'WhatsApp numbers', unitPrice: 2400, included: 1, current: L['user-limit'] || 1, oneMore: { total: 2832 } },
        ...(licence.usersAddOn ? [{ slug: 'dashboard-users', label: 'Users', unitPrice: 500, included: 1, current: L['dashboard-users'] || 1, oneMore: { total: 590 } }] : [])] });
      if (req.url === '/api/renewal/extras/order' && req.method === 'POST') {
        if (b.licenseId !== 'DOC-' + key) return send(404, { message: 'License not found' });
        if (b.slug === 'dashboard-users' && !licence.usersAddOn) return send(400, { message: 'This plan has nothing like that to add' });
        licence.pending = { slug: b.slug, add: b.add };
        return send(200, { orderId: 'order_TEST000001', key: 'rzp_test_abc123', amount: 590 * b.add, amountInPaise: 59000 * b.add, currency: 'INR', licenseDetails: { product: 'Tally WhatsApp Connector' } });
      }
      if (req.url === '/api/renewal/extras/verify-payment' && req.method === 'POST') {
        if (b.razorpay_order_id !== 'order_TEST000001' || !licence.pending) return send(400, { message: 'Invalid payment signature' });
        L[licence.pending.slug] = (L[licence.pending.slug] || 1) + licence.pending.add; licence.limits = L; licence.pending = null;
        return send(200, { applied: true });
      }
      if (req.url === '/api/renewal/my-licenses') return send(200, { licenses: { active: has && !licence.assigned ? [lic] : [], expiringSoon: [], expired: [] } });
      if (req.url === '/api/license/own-licenses') return send(200, { licenses: has ? [full] : [] });
      send(404, { message: 'not found' });
    });
  });
}

/* ---- the connector, fresh for each case */
let child = null, base = '';
async function startConnector(licPort, opts, extraEnv = {}) {
  licence = opts;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twc-test-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  base = `http://127.0.0.1:${port}/api`;
  child = spawn(process.execPath, ['src/server.js'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, DATA_DIR: dir, PORT: String(port), TALLY_MOCK: 'true', WA_MOCK: 'false', LICENTIC_URL: `http://127.0.0.1:${licPort}`, LICENTIC_API_URL: '', LICENTIC_PRODUCT: '', ADMIN_EMAIL: 'admin@local', ADMIN_PASSWORD: 'admin123', BACKUP_DAYS: '0', LICENCE_OWNER: '', ...extraEnv } });
  let log = ''; child.stdout.on('data', (d) => (log += d)); child.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 60; i++) { try { await fetch(`${base}/auth/options`); return dir; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  throw new Error(`connector did not start:\n${log}`);
}
async function stopConnector(dir) {
  if (child) { child.kill(); await new Promise((r) => child.once('exit', r)); child = null; }
  fs.rmSync(dir, { recursive: true, force: true });
}
async function api(method, p, body, token, headers = {}) {
  const r = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
}
const login = (email, password) => api('POST', '/auth/login', { email, password });

async function main() {
  const lic = fakeLicentic();
  await new Promise((r) => lic.listen(0, '127.0.0.1', r));
  const licPort = lic.address().port;
  let dir;
  try {
    console.log('\n# Licence assigned by hand in Licentic (1 number, Users 5 = admin + 4 bought), new connector');
    dir = await startConnector(licPort, { limits: { 'user-limit': 1, 'dashboard-users': 5 }, assigned: true });
    check('first run offered', (await api('GET', '/auth/options')).firstRun === true);
    check('account without a plan cannot claim', /no active plan/.test((await login('nolic@foo.in', 'Secret123')).error));
    let r = await login('owner@acme.in', 'nope');
    check('wrong Licentic password refused, saying Licentic refused it', r.status === 401 && /Licentic did not accept/.test(r.error || ''), r);
    r = await login('owner@acme.in', 'Secret123');
    check('licence owner signs in as admin with the Licentic account', r.user?.role === 'admin' && r.mustChange === false, r);
    const T = r.token;
    let st = await api('GET', '/license', null, T);
    check('plan active: 1 WhatsApp number, 5 users (admin + 4 bought)', st.active && st.users === 5 && st.numbers === 1, st);
    check('default admin switched off', (await login('admin@local', 'admin123')).status === 401);
    r = await login('other@foo.in', 'Secret123');
    check('another licensed account cannot take over, and is told why', !r.token && /another company/.test(r.error || ''), r);
    r = await login('team@acme.in', 'Secret123');
    check('a user assigned this licence in Licentic signs in as a member', r.user?.role === 'agent' && r.mustChange === false, r);
    for (let i = 1; i <= 3; i++) check(`member ${i} added`, !!(await api('POST', '/users', { name: `M${i}`, email: `m${i}@acme.in`, password: 'Member123' }, T)).id);
    check('6th user refused (5 paid)', /pays for 5 users/.test((await api('POST', '/users', { name: 'M5', email: 'm5@acme.in', password: 'Member123' }, T)).error));
    check('invalid email refused', /valid email/.test((await api('POST', '/users', { name: 'X', email: 'nope', password: 'Member123' }, T)).error));
    r = await login('m1@acme.in', 'Member123');
    check('member signs in and must choose a password', r.mustChange === true && !!r.token, r);
    const MT = (await api('POST', '/auth/change-password', { current: 'Member123', password: 'Mine12345' }, r.token)).token;
    check('member works after choosing a password', (await api('GET', '/me', null, MT)).role === 'agent');
    check('member cannot add users', (await api('POST', '/users', { name: 'Z', email: 'z@acme.in', password: 'Member123' }, MT)).status === 403);
    const me = await api('GET', '/me', null, T);
    check('admin cannot disable themselves', /cannot remove your own/.test((await api('PATCH', `/users/${me.id}`, { active: false }, T)).error));
    const users = await api('GET', '/users', null, T); const m1 = (Array.isArray(users) ? users : Object.values(users)).find((u) => u.email === 'm1@acme.in');
    await api('PATCH', `/users/${m1.id}`, { role: 'admin' }, T);
    check('promotion applies to an open session at once', (await api('GET', '/bridge', null, MT)).status === 200);
    await api('PATCH', `/users/${m1.id}`, { role: 'agent' }, T);
    check('demotion applies to an open session at once', (await api('GET', '/bridge', null, MT)).status === 403);
    check('unknown user: 404', (await api('PATCH', '/users/9999', { name: 'x' }, T)).status === 404);
    await api('PATCH', `/users/${m1.id}`, { active: false }, T);
    check('disabling frees a place', !!(await api('POST', '/users', { name: 'M5', email: 'm5@acme.in', password: 'Member123' }, T)).id);
    check('re-enabling beyond the plan refused', /pays for 5 users/.test((await api('PATCH', `/users/${m1.id}`, { active: true }, T)).error));
    // behind Cloudflare: each visitor has their own wrong-password limit (not the Cloudflare server's address)
    const cf = (ip) => ({ 'X-Forwarded-For': `${ip}, 172.71.4.9` });
    for (let i = 0; i < 5; i++) await api('POST', '/auth/login', { email: 'm2@acme.in', password: 'wrong' }, null, cf('49.36.1.2'));
    check('visitor locked out after 5 wrong passwords', (await api('POST', '/auth/login', { email: 'm2@acme.in', password: 'wrong' }, null, cf('49.36.1.2'))).status === 429);
    check('another visitor through the same Cloudflare server is not', (await api('POST', '/auth/login', { email: 'm2@acme.in', password: 'Member123' }, null, cf('49.36.1.3'))).token !== undefined);
    // access to WhatsApp numbers: a member cannot send from the owner's own number
    const own = await api('POST', '/wa/accounts', { name: 'Owner personal', kind: 'personal', ownerId: me.id }, T);
    check('admin adds a personal number', !!own.id, own);
    const TM = (await login('team@acme.in', 'Secret123')).token; // an active member
    const shareAs = await api('POST', '/share', { docType: 'voucher', number: '1', accountId: own.id }, TM);
    check("a member cannot send from someone's own number", /do not have access/.test(shareAs.error || ''), shareAs);
    // a member the admin switched off stays off, even though their Licentic account holds the licence
    const userList = async () => { const x = await api('GET', '/users', null, T); return Array.isArray(x) ? x : Object.values(x); };
    const teamU = (await userList()).find((u) => u.email === 'team@acme.in');
    await api('PATCH', `/users/${teamU.id}`, { active: false }, T);
    r = await login('team@acme.in', 'Secret123');
    check('a switched-off member cannot switch themselves on by signing in with Licentic', !r.token && r.status === 403 && /switched off/.test(r.error || ''), r);
    check('and stays switched off', (await userList()).find((u) => u.email === 'team@acme.in')?.active === 0);
    check('a session made before switching off stops working', (await api('GET', '/me', null, TM)).status === 401);
    await api('PATCH', `/users/${teamU.id}`, { active: true }, T);
    check('switched on again by the admin, they sign in with Licentic', !!(await login('team@acme.in', 'Secret123')).token);
    check('a chat cannot be assigned to a user who does not exist', (await api('POST', '/conversations/1/assign', { userId: 9999 }, T)).status >= 400);
    check('health check answers', (await fetch(base.replace('/api', '/healthz')).then((x) => x.json())).ok === true);
    check('unknown API address: JSON 404', (await api('GET', '/does-not-exist', null, T)).status === 404);
    // stopping cleanly (docker stop sends SIGTERM)
    const exited = new Promise((res) => child.once('exit', (code) => res(code)));
    child.kill('SIGTERM');
    check('stops cleanly on SIGTERM', (await Promise.race([exited, new Promise((res) => setTimeout(() => res('timeout'), 12000))])) === 0);
    child = null;
    await stopConnector(dir);

    console.log('\n# Bought at checkout: 2 numbers + Users add-on 3 (1 included + 2 extra)');
    dir = await startConnector(licPort, { limits: { 'user-limit': 2, 'dashboard-users': 3 }, usersAddOn: true });
    st = await api('GET', '/license', null, (await login('owner@acme.in', 'Secret123')).token);
    check('2 numbers, 3 users (admin + 2 bought; numbers add no users)', st.numbers === 2 && st.users === 3, st);
    {
      // buying 2 more users inside the dashboard (Licentic Add more + Razorpay), no seller involved
      const OT = (await login('owner@acme.in', 'Secret123')).token;
      let x = await api('GET', '/license/extras', null, OT);
      check('Add more lists Users and WhatsApp numbers with prices', x.items?.some((i) => i.kind === 'users' && i.oneMore?.total === 590) && x.items?.some((i) => i.kind === 'numbers'), x);
      const order = await api('POST', '/license/extras/order', { slug: 'dashboard-users', add: 2 }, OT);
      check('a payment order is made for 2 users', order.orderId === 'order_TEST000001' && order.key && order.amountInPaise === 118000, order);
      check('bad quantities refused', /how many/.test((await api('POST', '/license/extras/order', { slug: 'dashboard-users', add: 0 }, OT)).error || ''));
      const v = await api('POST', '/license/extras/verify', { razorpay_order_id: 'order_TEST000001', razorpay_payment_id: 'pay_TEST000001', razorpay_signature: 'sigTEST000001' }, OT);
      check('the payment is confirmed', v.ok === true, v);
      st = await api('POST', '/license/check', null, OT);
      check('the 2 bought users count at once: 3 + 2 = 5', st.users === 5, st);
    }
    await stopConnector(dir);

    console.log('\n# Limits as a list, status in capitals');
    dir = await startConnector(licPort, { limits: [{ slug: 'user-limit', value: 1 }, { slug: 'dashboard-users', value: 3 }], status: 'ACTIVE' });
    st = await api('GET', '/license', null, (await login('owner@acme.in', 'Secret123')).token);
    check('active, 3 users', st.active && st.users === 3, st);
    await stopConnector(dir);

    console.log('\n# Many WhatsApp numbers, no users bought: just the admin');
    dir = await startConnector(licPort, { limits: { 'user-limit': 5 } });
    st = await api('GET', '/license', null, (await login('owner@acme.in', 'Secret123')).token);
    check('5 numbers, 1 user (numbers add no users)', st.numbers === 5 && st.users === 1, st);
    await stopConnector(dir);

    console.log('\n# Installed connector (admin chose a password), plan for 1 user');
    dir = await startConnector(licPort, { limits: { 'user-limit': 1 } });
    const A = (await api('POST', '/auth/change-password', { current: 'admin123', password: 'Better1234' }, (await login('admin@local', 'admin123')).token)).token;
    check('no first run once an admin is set up', (await api('GET', '/auth/options')).firstRun === false);
    r = await login('owner@acme.in', 'Secret123');
    check('a licensed stranger cannot claim it, and is told to use their own address', !r.token && /own connector address/.test(r.error || ''), r);
    check('admin links Licentic on the Subscription page', (await api('POST', '/license/login', { email: 'owner@acme.in', password: 'Secret123' }, A)).active === true);
    r = await login('owner@acme.in', 'Secret123');
    check('then the owner signs in with Licentic and takes the paid place', r.user?.role === 'admin' && r.user.overPlan === false, r);
    check('the other admin is beyond the plan (limited view)', (await login('admin@local', 'Better1234')).user?.overPlan === true);
    check('signing out of Licentic keeps the owner', (await api('POST', '/license/logout', null, r.token)).owner === 'owner@acme.in');
    check('the owner can sign in again', (await login('owner@acme.in', 'Secret123')).user?.role === 'admin');
    check('a different licence does not let in', !(await login('other@foo.in', 'Secret123')).token);
    await stopConnector(dir);

    console.log('\n# New customer connector made with LICENCE_OWNER (scripts/new-client.sh)');
    dir = await startConnector(licPort, { limits: { 'user-limit': 2 } }, { LICENCE_OWNER: 'owner@acme.in' });
    const opt = await api('GET', '/auth/options');
    check('welcome card names the owner (masked)', opt.firstRun === true && opt.ownerHint === 'ow•••@acme.in', opt);
    check('another licensed account cannot claim a connector named for someone else', !(await login('other@foo.in', 'Secret123')).token);
    r = await login('owner@acme.in', 'Secret123');
    check('the named owner signs in as admin', r.user?.role === 'admin', r);
    await stopConnector(dir);

    console.log('\n# Seller sets LICENCE_OWNER for an installed connector');
    dir = await startConnector(licPort, { limits: { 'user-limit': 1, 'dashboard-users': 3 } }, { LICENCE_OWNER: 'owner@acme.in' });
    await api('POST', '/auth/change-password', { current: 'admin123', password: 'Better1234' }, (await login('admin@local', 'admin123')).token);
    r = await login('owner@acme.in', 'Secret123');
    check('the owner named by the seller signs in as admin at once', r.user?.role === 'admin', r);
    check('and the plan is linked (3 users)', (await api('GET', '/license', null, r.token)).users === 3);
  } finally {
    if (dir) await stopConnector(dir).catch(() => {});
    lic.close();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); if (child) child.kill(); process.exit(1); });
