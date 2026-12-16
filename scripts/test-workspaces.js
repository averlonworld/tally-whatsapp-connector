/**
 * Workspaces (MULTI_WORKSPACE=true) end to end, against a fake Licentic. Nothing real is contacted.
 *
 *   node scripts/test-workspaces.js        (also part of: npm test)
 *
 * Portal sign-in, buying shown, a workspace per licence, the sign-in hand-off, isolation between companies, team
 * members, the add-on and Bridge through the workspace address, live updates, restart, and the connector from before
 * workspaces kept as "main".
 */
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const WebSocket = require('ws');

const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
const check = (name, cond, detail) => { if (cond) { pass++; console.log(`PASS  ${name}`); } else { fail++; console.log(`FAIL  ${name}${detail !== undefined ? `  ->  ${JSON.stringify(detail).slice(0, 300)}` : ''}`); } };

/* ---- fake Licentic: owner@acme.in has 2 licences, team@acme.in shares the first, other@foo.in has its own, nolic@foo.in none */
const end = new Date(Date.now() + 200 * 86400000).toISOString();
const L = (key, limits) => ({ licenseKey: key, productId: { name: 'Tally WhatsApp Connector' }, licenseTypeId: { name: 'Yearly' }, status: 'active', endDate: end, maxLimits: limits });
const LIC = {
  'owner@acme.in': [L('LIC-ACME-0001-AAAA', { 'user-limit': 2, 'dashboard-users': 3 }), L('LIC-ACME-0002-BBBB', { 'user-limit': 1 })],
  'team@acme.in': [L('LIC-ACME-0001-AAAA', { 'user-limit': 2, 'dashboard-users': 3 })],
  'other@foo.in': [L('LIC-FOO0-0003-CCCC', { 'user-limit': 1 })],
  'nolic@foo.in': [],
};
function fakeLicentic() {
  return http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => (body += c)); req.on('end', () => {
      const b = body ? JSON.parse(body) : {};
      const send = (code, o, h = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...h }); res.end(JSON.stringify(o)); };
      if (req.url === '/api/user/login') {
        if (!(b.email in LIC) || b.password !== 'Secret123') return send(401, { message: 'Invalid email or password' });
        return send(200, { token: `T:${b.email}`, user: { email: b.email, name: b.email.split('@')[0] } }, { 'Set-Cookie': `refreshToken=R:${b.email}; HttpOnly` });
      }
      if (req.url === '/api/user/refresh') return send(200, { token: `T:${String(b.refreshToken).slice(2)}` });
      if (req.url === '/api/external/register') { // free trial sign-up: account + free licence (password normally by email link)
        if (b.plan !== 'Free Trial') return send(404, { code: 'PLAN_NOT_FOUND', message: `No "${b.plan}" plan` });
        if (b.email in LIC) return send(409, { code: 'USER_EXISTS', message: 'User already exists' });
        LIC[b.email] = [{ ...L('LIC-TRIA-0009-TTTT', { 'user-limit': 2, 'dashboard-users': 5 }), licenseTypeId: { name: 'Free Trial' }, endDate: new Date(Date.now() + 30 * 86400000).toISOString() }];
        return send(200, { message: 'Registration successful! A link has been sent to your email to set your password.' });
      }
      if (req.url.startsWith('/api/public/pricing')) return send(200, { plans: [{ name: 'Free Trial', unitPrice: 0, free: true, fixedDays: 30, checkoutUrl: 'http://licentic.test/buy/free' }, { name: 'Yearly', unitPrice: 2400, fixedDays: 365, cycles: { monthly: { subtotal: 2400, total: 2832 } }, checkoutUrl: 'http://licentic.test/buy/1', addOns: [{ slug: 'dashboard-users', price: 500 }] }] });
      const who = (req.headers.authorization || '').startsWith('Bearer T:') ? req.headers.authorization.slice(9) : null;
      if (!who) return send(401, { message: 'unauthorized' });
      if (req.url === '/api/renewal/my-licenses') return send(200, { licenses: { active: [], expiringSoon: [], expired: [] } });
      if (req.url === '/api/license/own-licenses') return send(200, { licenses: LIC[who] || [] });
      send(404, { message: 'not found' });
    });
  });
}

/* ---- the gateway */
let gw = null, base = '', log = '';
async function startGateway(dir, licPort) {
  const port = 21000 + Math.floor(Math.random() * 15000);
  base = `http://127.0.0.1:${port}`;
  log = '';
  gw = spawn(process.execPath, ['src/server.js'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, MULTI_WORKSPACE: 'true', DATA_DIR: dir, PORT: String(port), WORKSPACE_PORT_BASE: String(port + 1), TALLY_MOCK: 'true', WA_MOCK: 'false',
      LICENTIC_URL: `http://127.0.0.1:${licPort}`, LICENTIC_API_URL: '', LICENTIC_PRODUCT: '', LICENCE_OWNER: '', LICENTIC_FREE_PLAN: 'Free Trial', BACKUP_DAYS: '0', WORKSPACE_DOMAIN: '', APP_URL: '' } });
  gw.stdout.on('data', (d) => (log += d)); gw.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 60; i++) { try { if ((await fetch(base + '/healthz')).ok) return; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 250)); }
  throw new Error('gateway did not start:\n' + log);
}
async function stopGateway() {
  if (!gw) return null;
  const exited = new Promise((r) => gw.once('exit', (code) => r(code)));
  gw.kill('SIGTERM');
  const code = await Promise.race([exited, new Promise((r) => setTimeout(() => r('timeout'), 15000))]);
  gw = null;
  return code;
}

/* ---- a tiny browser: keeps cookies per "person" */
class Browser {
  constructor() { this.jar = {}; this.token = null; }
  async req(method, p, body, extra = {}) {
    const headers = { 'Content-Type': 'application/json', Cookie: Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; '), ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}), ...extra };
    const r = await fetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
    for (const c of r.headers.getSetCookie?.() || []) { const [kv] = c.split(';'); const [k, ...v] = kv.split('='); if (v.join('=') === '' || /Max-Age=0/.test(c)) delete this.jar[k.trim()]; else this.jar[k.trim()] = v.join('='); }
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, location: r.headers.get('location'), body: ct.includes('json') ? await r.json() : await r.text() };
  }
  get(p, extra) { return this.req('GET', p, null, extra); }
  post(p, body, extra) { return this.req('POST', p, body, extra); }
  /** open a workspace link from the portal: the page visit sets the workspace, the dashboard takes the hand-off */
  async follow(url) {
    const [p, frag] = url.split('#');
    const r = await this.get(p, { Accept: 'text/html' });
    const h = await this.post('/api/auth/handoff', { token: decodeURIComponent(frag.replace(/^handoff=/, '')) });
    if (h.body.token) this.token = h.body.token;
    return { visit: r, handoff: h, token: frag.replace(/^handoff=/, '') };
  }
}
const licId = (key) => require('crypto').createHash('sha256').update(key).digest('hex').slice(0, 16);

async function main() {
  const lic = fakeLicentic();
  await new Promise((r) => lic.listen(0, '127.0.0.1', r));
  const licPort = lic.address().port;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'twc-ws-'));
  try {
    console.log('\n# Portal');
    await startGateway(dir, licPort);
    const owner = new Browser();
    let r = await owner.get('/');
    check('the front page sends new visitors to the portal', r.status === 302 && r.location === '/portal', r);
    r = await owner.get('/portal');
    check('portal page loads', r.status === 200 && /Workspaces/.test(r.body));
    r = await owner.get('/gw/api/plans');
    check('plans shown with the price per number and per user', r.body.plans?.[0]?.checkoutUrl && r.body.numberPrice === 2400 && r.body.userPrice === 500, r.body);
    r = await owner.post('/gw/api/login', { email: 'owner@acme.in', password: 'wrong' });
    check('wrong Licentic password: Licentic\'s reason shown', r.status === 401 && /Licentic did not accept/.test(r.body.error), r.body);
    r = await owner.post('/gw/api/login', { email: 'owner@acme.in', password: 'Secret123' });
    check('buyer signs in to the portal with the Licentic account', r.body.ok && owner.jar.twc_portal, r.body);
    r = await owner.get('/gw/api/me');
    check('portal lists the buyer\'s 2 licences, no workspace yet', r.body.signedIn && r.body.licences.length === 2 && r.body.workspaces.length === 0, r.body);
    check('licence keys are masked', r.body.licences.every((l) => /^•+[A-Z]{4}$/.test(l.key)), r.body.licences);
    check('users per licence: the admin + 2 bought = 3 (2 numbers add no users)', r.body.licences.find((l) => l.id === licId('LIC-ACME-0001-AAAA'))?.users === 3, r.body.licences);
    r = await owner.post('/gw/api/workspaces', { name: 'Admin', licence: licId('LIC-ACME-0001-AAAA') });
    check('reserved address refused', r.status === 400, r.body);

    console.log('\n# Workspace for the licence, sign-in handed over');
    r = await owner.post('/gw/api/workspaces', { name: 'Acme Traders', licence: licId('LIC-ACME-0001-AAAA') });
    check('workspace created at /w/acme-traders', r.status === 200 && /^\/w\/acme-traders\/#handoff=/.test(r.body.url || ''), r.body);
    const f = await owner.follow(r.body.url);
    check('opening it shows the workspace at its own address and remembers it', f.visit.status === 200 && /<div id="root">/.test(f.visit.body) && owner.jar.twc_ws === 'acme-traders', f.visit.status);
    check('the owner lands in the dashboard as admin, no password to set', f.handoff.body.user?.role === 'admin' && f.handoff.body.mustChange === false, f.handoff.body);
    r = await owner.get('/api/license');
    check('the workspace reads its own licence: active, 2 numbers, 3 users', r.body.active && r.body.numbers === 2 && r.body.users === 3, r.body);
    r = await owner.post('/api/auth/handoff', { token: decodeURIComponent(f.token) });
    check('a hand-off link works once', r.status === 401 && /already used/.test(r.body.error || ''), r.body);
    r = await owner.post('/gw/api/workspaces', { name: 'Acme Two', licence: licId('LIC-ACME-0001-AAAA') });
    check('one workspace per licence', r.status === 409, r.body);
    r = await owner.post('/api/users', { name: 'Ravi', email: 'ravi@acme.in', password: 'Member123' });
    check('the admin adds a team member', !!r.body.id, r.body);
    r = await owner.post('/api/auth/login', { email: 'admin@local', password: 'admin123' });
    check('a portal workspace has no default admin', r.status === 401, r.body);

    console.log('\n# Another company');
    const other = new Browser();
    await other.post('/gw/api/login', { email: 'other@foo.in', password: 'Secret123' });
    r = await other.post('/gw/api/workspaces/acme-traders/open');
    check('another company cannot open Acme\'s workspace from the portal', r.status === 403, r.body);
    r = await other.post('/gw/api/workspaces', { name: 'Foo Ltd', licence: licId('LIC-ACME-0001-AAAA') });
    check('nor make a workspace with Acme\'s licence', r.status === 400, r.body);
    r = await other.post('/gw/api/workspaces', { name: 'Foo Ltd', licence: licId('LIC-FOO0-0003-CCCC') });
    check('it makes its own workspace', r.status === 200, r.body);
    await other.follow(r.body.url);
    r = await other.get('/api/users');
    check('its workspace has only its own people (no Acme data)', Array.isArray(r.body) && r.body.length === 1 && r.body[0].email === 'other@foo.in', r.body);
    const stolen = new Browser(); stolen.jar.twc_ws = 'acme-traders'; stolen.token = other.token;
    r = await stolen.get('/api/users');
    check('Foo\'s sign-in does not work in Acme\'s workspace', r.status === 401, r.body);
    const nolic = new Browser();
    await nolic.post('/gw/api/login', { email: 'nolic@foo.in', password: 'Secret123' });
    r = await nolic.get('/gw/api/me');
    check('an account without a licence is offered the plans, not a workspace', r.body.signedIn && r.body.licences.length === 0, r.body);

    console.log('\n# Team members');
    r = await (new Browser()).get('/gw/api/find?slug=acme-traders');
    check('a team member finds the workspace by name', r.body.exists && r.body.url === '/w/acme-traders/', r.body);
    const ravi = new Browser();
    await ravi.get('/w/acme-traders/', { Accept: 'text/html' });
    r = await ravi.post('/api/auth/login', { email: 'ravi@acme.in', password: 'Member123' });
    check('the member signs in at the workspace (sets their own password next)', r.body.mustChange === true && !!r.body.token, r.body);
    const team = new Browser();
    await team.post('/gw/api/login', { email: 'team@acme.in', password: 'Secret123' });
    r = await team.post('/gw/api/workspaces/acme-traders/open');
    check('a Licentic user holding Acme\'s licence can open it from the portal', r.status === 200, r.body);
    const tf = await team.follow(r.body.url);
    check('and comes in as a member', tf.handoff.body.user?.role === 'agent', tf.handoff.body);

    console.log('\n# Tally add-on and Bridge through the workspace address');
    r = await (new Browser()).get('/w/acme-traders/tdl/ping');
    check('add-on calls without a Bridge are refused (no "local" trust behind the gateway)', /Access denied/.test(r.body), r.body);
    const code = (await owner.post('/api/bridge/code')).body.code;
    r = await (new Browser()).post('/w/acme-traders/bridge/pair', { code, name: 'Office PC' });
    check('a Bridge pairs with the workspace\'s connection code', !!r.body.token, r.body);
    const bt = r.body.token;
    r = await (new Browser()).get('/w/acme-traders/tdl/ping', { 'x-bridge-token': bt });
    check('the Bridge\'s add-on calls reach the workspace', /running/i.test(r.body), r.body);
    const wsOk = await new Promise((resolve) => {
      const ws = new WebSocket(base.replace('http', 'ws') + '/w/acme-traders/bridge/ws');
      const t = setTimeout(() => { ws.terminate(); resolve(false); }, 5000);
      ws.on('open', () => { clearTimeout(t); ws.close(); resolve(true); });
      ws.on('error', () => { clearTimeout(t); resolve(false); });
    });
    check('the Bridge\'s live connection (WebSocket) reaches the workspace', wsOk);
    r = await owner.get('/socket.io/?EIO=4&transport=polling');
    check('the dashboard\'s live updates reach the workspace', r.status === 200 && /"sid"/.test(r.body), r.body);
    r = await (new Browser()).get('/acme-traders/', { Accept: 'text/html' });
    check('a workspace typed without /w/ goes to its real address', r.status === 302 && r.location === '/w/acme-traders/', r);
    r = await (new Browser()).get('/w/nobody-here/', { Accept: 'text/html' });
    check('an unknown workspace address says so', r.status === 404, r.status);

    console.log('\n# Free 1-month trial, then the paid plan');
    const tr = new Browser();
    r = await tr.get('/gw/api/me');
    check('the portal offers the free trial', r.body.freePlan?.name === 'Free Trial', r.body);
    r = await tr.post('/gw/api/trial', { name: 'Trial Owner', mobile: '9876543210', email: 'trial@new.in' });
    check('a new customer starts the free trial (account made, password link emailed)', r.body.ok && /set your password/.test(r.body.message), r.body);
    r = await tr.post('/gw/api/trial', { name: 'Trial Owner', mobile: '9876543210', email: 'trial@new.in' });
    check('a second trial for the same email is refused with what to do', r.status === 409 && /already have a Licentic account/.test(r.body.error), r.body);
    // the sign-up limit (5 per visitor in 15 minutes) cannot be dodged with a made-up X-Forwarded-For: nginx adds the real
    // address on the right, and only that one counts
    const spoof = (i, real) => ({ 'X-Forwarded-For': `9.9.9.${i}, ${real}` });
    for (let i = 1; i <= 5; i++) await (new Browser()).post('/gw/api/trial', { name: 'Trial Owner', email: 'trial@new.in' }, spoof(i, '49.36.1.2'));
    r = await (new Browser()).post('/gw/api/trial', { name: 'Trial Owner', email: 'trial@new.in' }, spoof(6, '49.36.1.2'));
    check('a visitor making up X-Forwarded-For addresses is still limited', r.status === 429, r);
    r = await (new Browser()).post('/gw/api/trial', { name: 'Trial Owner', email: 'trial@new.in' }, spoof(7, '49.36.1.3'));
    check('another real visitor is not', r.status === 409, r);
    await tr.post('/gw/api/login', { email: 'trial@new.in', password: 'Secret123' });
    r = await tr.post('/gw/api/workspaces', { name: 'Trial Co', licence: licId('LIC-TRIA-0009-TTTT') });
    check('the trial licence makes a workspace', r.status === 200, r.body);
    await tr.follow(r.body.url);
    r = await tr.get('/api/license');
    check('the trial includes 2 numbers and 5 users, free', r.body.active && r.body.numbers === 2 && r.body.users === 5, r.body);
    // the month ends; the customer buys the paid plan in Licentic (a new licence)
    Object.assign(LIC['trial@new.in'][0], { status: 'expired', endDate: new Date(Date.now() - 86400000).toISOString() });
    LIC['trial@new.in'].push(L('LIC-PAID-0010-PPPP', { 'user-limit': 1, 'dashboard-users': 3 }));
    r = await tr.get('/gw/api/me');
    check('after the trial, the workspace moves to the paid licence by itself', (r.body.moved || []).includes('trial-co'), r.body);
    r = await tr.post('/gw/api/workspaces/trial-co/open');
    const tf2 = await tr.follow(r.body.url);
    r = await tr.get('/api/license');
    check('the workspace runs on the paid plan: active, 1 number, 3 users, same data', tf2.handoff.body.user?.role === 'admin' && r.body.active && r.body.users === 3 && /PPPP$/.test(r.body.licenseKey), r.body);

    console.log('\n# Restart');
    check('the gateway and its workspaces stop cleanly', (await stopGateway()) === 0);
    await startGateway(dir, licPort);
    r = await owner.post('/gw/api/workspaces/acme-traders/open');
    check('after a restart the workspaces start again and open', r.status === 200, r.body);
    const again = await owner.follow(r.body.url);
    r = await owner.get('/api/users');
    check('data is kept (the member is still there)', again.handoff.body.user?.role === 'admin' && Array.isArray(r.body) && r.body.some((u) => u.email === 'ravi@acme.in'), r.body);
    await stopGateway();

    console.log('\n# The connector from before workspaces is kept as "main"');
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'twc-main-'));
    spawnSync(process.execPath, ['-e', "require('./src/db')"], { cwd: ROOT, env: { ...process.env, DATA_DIR: dir2 } }); // an existing connector.db
    await startGateway(dir2, licPort);
    const old = new Browser();
    r = await old.get('/', { Accept: 'text/html' });
    check('with only the earlier connector, the front page is its dashboard as before', r.status === 200 && /<div id="root">/.test(r.body), r.status);
    r = await old.post('/api/auth/login', { email: 'admin@local', password: 'admin123' });
    check('its users still sign in', r.body.mustChange === true, r.body);
    await stopGateway();
    fs.rmSync(dir2, { recursive: true, force: true });
  } catch (e) {
    console.error(e); fail++;
    if (log) console.error(log.split('\n').slice(-40).join('\n'));
  } finally {
    await stopGateway().catch(() => {});
    lic.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
main();
