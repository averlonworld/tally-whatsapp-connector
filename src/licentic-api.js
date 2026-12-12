/**
 * Licentic (https://dashboard.licentic.org) as seen by this product: requests, a customer's licences of this product,
 * the WhatsApp numbers and users a licence pays for, and the public price list. No database here, so both a connector
 * (licence.js) and the workspace portal (gateway.js) use it.
 */
const URL_ = (process.env.LICENTIC_URL || 'https://dashboard.licentic.org').replace(/\/+$/, ''); // public address: links for people
// Address the server itself calls (API only). On a server that also runs Licentic, its API container directly
// (e.g. http://lms-backend:4000 on the shared Docker network): the server's own public IP times out from a container.
const API_ = (process.env.LICENTIC_API_URL || URL_).replace(/\/+$/, '');
// This connector's product in Licentic (code from its Products page). Built in, so every install checks the right
// product without extra setup; LICENTIC_PRODUCT in .env overrides it (e.g. a test product in a Licentic sandbox).
const DEFAULT_PRODUCT = 'TALLY-WHATSAPP-CONNECTOR_UFPP';
const PRODUCT = (process.env.LICENTIC_PRODUCT || DEFAULT_PRODUCT).trim(); // product code (pricing, sign-up)
const PRODUCT_NAME = (process.env.LICENTIC_PRODUCT_NAME || '').trim(); // product name as on the licence
const FREE_PLAN = (process.env.LICENTIC_FREE_PLAN || '').trim(); // empty = no free plan (paid subscription only)
const INCLUDED_NUMBERS = 1; // the plan has at least one WhatsApp number
const INCLUDED_USERS = 1; // dashboard logins included in the plan (the "dashboard-users" add-on counts this one)
// dashboard logins included with each paid WhatsApp number ("₹2,400 per WhatsApp number per year, including one user")
// users included with each paid WhatsApp number: 0 = none (the plan includes the admin; more users are bought on their own,
// as many as needed, on any number of WhatsApp numbers). LICENTIC_USERS_PER_NUMBER=1 counts one user per number as well.
const USERS_PER_NUMBER = Math.max(0, Math.floor(Number(process.env.LICENTIC_USERS_PER_NUMBER ?? 0)));
// fields of a licence that name the total number of users directly (a licence assigned by hand may use them)
const USER_TOTAL_FIELDS = ['maxUsers', 'max_users', 'userLimit', 'seats', 'maxSeats', 'totalUsers'];
// Licentic licence states in which the plan works
const ACTIVE_STATES = new Set(['active', 'trial', 'trialing']);
const normStatus = (x) => String(x || '').trim().toLowerCase();
const isActiveState = (x) => ACTIVE_STATES.has(normStatus(x));
const NUMBER_SLUGS = ['user-limit', 'whatsapp-numbers', 'whatsapp-number', 'whatsapp_numbers', 'numbers']; // WhatsApp numbers (checkout quantity first)
const USER_SLUGS = ['dashboard-users', 'dashboard-user', 'dashboard_users', 'team-users']; // total dashboard users allowed
// yearly list prices shown when Licentic's price list can't be read (Licentic's own prices win; Licentic charges)
const NUMBER_PRICE = Number(process.env.LICENTIC_NUMBER_PRICE) || 2400;
const USER_PRICE = Number(process.env.LICENTIC_USER_PRICE) || 500;
const TENANT = process.env.LICENTIC_TENANT || '';

const lower = (e) => String(e || '').trim().toLowerCase();

/** One request to Licentic: the API address first; if it cannot be reached at all, once more on the public address */
async function call(method, path, body, token) {
  try { return await callAt(API_, method, path, body, token); } catch (e) {
    if (API_ === URL_ || e.status) throw e;
    console.warn(`[licence] ${API_} unreachable (${e.message}); trying ${URL_}`);
    return callAt(URL_, method, path, body, token);
  }
}
async function callAt(base, method, path, body, token) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(base + path, {
      method, signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.message || data.error?.message || `Licentic answered ${res.status}`), { status: res.status, code: data.code || data.error?.code });
    // the refresh token comes as a cookie for browsers; API clients keep it from the header
    const cookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie') || ''];
    const rt = cookies.map((c) => /(?:^|,\s*)refreshToken=([^;]+)/.exec(c)?.[1]).find(Boolean);
    return { ...data, _refreshToken: rt ? decodeURIComponent(rt) : undefined };
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Licentic did not answer. Check the internet connection.');
    if (!e.status) throw new Error(`Cannot reach Licentic (${e.cause?.code || e.message}). Check the internet connection.`);
    throw e;
  } finally { clearTimeout(t); }
}

const matchesProduct = (l) => {
  // a licence that names this product's code or id is this product's, whatever its display name
  const ids = [l.productCode, l.productId?.code, l.productId?.productCode, l.productId?._id, typeof l.productId === 'string' ? l.productId : '']
    .filter(Boolean).map((x) => String(x).trim().toLowerCase());
  if (ids.includes(PRODUCT.toLowerCase())) return true;
  const p = String(l.product || '').toLowerCase();
  if (PRODUCT_NAME) return p === PRODUCT_NAME.toLowerCase();
  const norm = (x) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
  const code = norm(PRODUCT.replace(/_[A-Za-z0-9]{3,5}$/, '')); // TALLY-WHATSAPP-CONNECTOR_NDPH -> "tallywhatsappconnector"
  // A product id (not a code) is matched by this product's own name only: other WhatsApp products of the same
  // seller (e.g. "Averlon WhatsApp Connector" for Bitrix24) must not unlock this connector.
  return norm(p) === (/^[a-f0-9]{24}$/i.test(PRODUCT) ? 'tallywhatsappconnector' : code);
};


/** This product's licences on a Licentic customer account (token = that customer's sign-in) */
async function fetchLicences(token) {
  const r = await call('GET', '/api/renewal/my-licenses', null, token);
  // my-licenses lists only licences bought at checkout; own-licenses also has the ones the seller assigned by hand
  let ownOk = true;
  const own = await call('GET', '/api/license/own-licenses', null, token).catch(() => { ownOk = false; return {}; });
  const ownList = own.licenses || own.data?.licenses || (Array.isArray(own.data) ? own.data : []) || [];
  const bought = [...(r.licenses?.active || []), ...(r.licenses?.expiringSoon || []), ...(r.licenses?.expired || [])];
  const keys = new Set(bought.map((l) => l.licenseKey).filter(Boolean));
  const assigned = ownList.filter((l) => !l.licenseKey || !keys.has(l.licenseKey)).map((l) => ({
    product: l.productId?.name || l.product || '', productCode: l.productId?.code || l.productCode || '', productId: l.productId,
    licenseType: l.licenseTypeId?.name || l.licenseType || l.plan || '', licenseKey: l.licenseKey || '', status: l.status,
    endDate: l.endDate || l.expiresAt || l.expiryDate, autoRenewEnabled: !!l.autoRenew?.enabled,
    maxLimits: l.maxLimits, limits: l.limits, ...Object.fromEntries(USER_TOTAL_FIELDS.filter((k) => l[k] !== undefined).map((k) => [k, l[k]])) }));
  const all = [...bought, ...assigned].filter((l) => l.endDate && matchesProduct(l))
    .map((l) => ({ ...l, status: normStatus(l.status) || 'active' }));
  all.sort((a, b) => isActiveState(a.status) - isActiveState(b.status) || new Date(a.endDate) - new Date(b.endDate));
  return { all, ownList, ownOk };
}
const usable = (l) => isActiveState(l.status) && new Date(l.endDate) > new Date();

/** A licence's limits as { slug: number }. Licentic sends maxLimits as an object; older or hand-made licences may send a
 *  Map, or a list of { slug|key|name|code, value|limit|max } (also under "limits"). Slugs are compared in lower case. */
function limitsOf(l) {
  const out = {};
  const put = (k, v) => { const n = Math.floor(Number(v)); if (k && Number.isFinite(n) && n > 0) out[String(k).trim().toLowerCase()] = Math.max(out[String(k).trim().toLowerCase()] || 0, n); };
  for (const m of [l?.maxLimits, l?.limits]) {
    if (!m) continue;
    if (m instanceof Map) for (const [k, v] of m) put(k, v);
    else if (Array.isArray(m)) for (const x of m) put(x?.slug ?? x?.key ?? x?.name ?? x?.code, x?.value ?? x?.limit ?? x?.max ?? x?.quantity);
    else if (typeof m === 'object') for (const [k, v] of Object.entries(m)) put(k, v && typeof v === 'object' ? v.value ?? v.limit ?? v.max : v);
  }
  return out;
}
const limitOf = (l, slugs) => { const m = limitsOf(l); return Math.max(0, ...slugs.map((k) => m[k] || 0)); };
/** WhatsApp numbers a licence pays for: Licentic's user limit (the quantity chosen at checkout), or a numbers limit when higher; at least 1 */
const numbersOf = (l) => Math.max(INCLUDED_NUMBERS, limitOf(l, NUMBER_SLUGS));
/** Dashboard users a licence pays for: the admin (1 included, whatever the WhatsApp numbers) plus the extra users bought
 *  with the "dashboard-users" add-on (its limit counts the included user: limit 4 = admin + 3 extra); at least a total
 *  named on the licence (maxUsers / seats) */
function usersOf(l, numbers = numbersOf(l)) {
  const extra = Math.max(0, limitOf(l, USER_SLUGS) - INCLUDED_USERS);
  const total = Math.max(0, ...USER_TOTAL_FIELDS.map((k) => Math.floor(Number(l?.[k]) || 0)));
  // the included user(s) (the admin; or one per number with LICENTIC_USERS_PER_NUMBER=1) plus every extra user bought
  return Math.max(Math.max(INCLUDED_USERS, numbers * USERS_PER_NUMBER) + extra, total, INCLUDED_USERS);
}
/** Plans for the "Buy plan" screen (Licentic's public pricing feed, each with its checkout link) */
async function plans() {
  if (!configured()) return [];
  const r = await call('GET', `/api/public/pricing/${encodeURIComponent(PRODUCT)}`);
  // A fixed-length plan (fixedDays) has one price for its whole term: Licentic's checkout offers only its "monthly" cycle, labelled
  // with the term, so that is the price shown and the checkout link names that cycle (cycle=monthly; yearly would charge 12 terms).
  return (r.plans || r.data?.plans || []).filter((p) => p.available !== false).map((p) => {
    const cycles = p.cycles || p.billing || {};
    const fixedDays = Number(p.fixedDays) || 0;
    const link = p.checkoutUrl || (p.licenseId ? `${URL_}/buy/${p.licenseId}` : '');
    const userAddOn = (p.addOns || []).find((a) => USER_SLUGS.includes(a.slug)); // extra dashboard users, priced in Licentic
    return { name: p.name || p.plan, price: p.unitPrice, users: p.users, unit: p.usersUnit || '', unitLabel: p.usersLabel || '', free: !!p.free,
      userPrice: userAddOn ? Number(userAddOn.price) : null,
      features: p.features || [], fixedDays, term: fixedDays ? cycles.monthly || null : null, cycles: fixedDays ? {} : cycles,
      // fixed-length plan: name its only cycle (its whole term), else Licentic's checkout page may fall back to yearly = 12 terms
      checkoutUrl: !link || /[?&]cycle=/.test(link) ? link : `${link}${link.includes('?') ? '&' : '?'}cycle=${fixedDays ? 'monthly' : 'yearly'}` };
  });
}

/** A Licentic customer's email and password (or the code Licentic asked for): their session and this product's licences.
 *  Returns { mfaRequired, mfaToken } when Licentic asks for a code. Throws with .status when Licentic refuses. */
async function customerLogin({ email, password, code, mfaToken }) {
  const r = mfaToken
    ? await call('POST', '/api/user/login/mfa', { mfaToken, code: String(code || '').trim() })
    : await call('POST', '/api/user/login', { email: lower(email), password, role: 'customer', ...(TENANT ? { tenant: TENANT } : {}) });
  if (r.mfaRequired) return { mfaRequired: true, mfaToken: r.mfaToken };
  if (!r.token) throw Object.assign(new Error('Licentic did not sign you in. Try again.'), { status: 401 });
  const sess = { email: lower(r.user?.email || email), name: r.user?.name || '', token: r.token, refreshToken: r._refreshToken || '', licences: [] };
  try { sess.licences = (await fetchLicences(r.token)).all; } catch (e) { sess.licenceError = e.message; }
  sess.usable = sess.licences.some(usable);
  return sess;
}

const configured = () => !!PRODUCT;

/** Free plan sign-up from the product (Licentic POST /api/external/register): Licentic makes the customer account with
 *  a licence of the free plan (LICENTIC_FREE_PLAN, a ₹0 licence type) and emails a link to choose the password */
async function registerFree({ name, mobile, email }) {
  if (!FREE_PLAN) throw Object.assign(new Error('There is no free trial on this connector.'), { status: 400 });
  const r = await call('POST', '/api/external/register', { name, mobile, email: lower(email), productId: PRODUCT, plan: FREE_PLAN });
  return { message: r.message || 'Registered. Check your email to set your password.', emailSent: r.emailSent };
}

module.exports = {
  URL_, API_, PRODUCT, PRODUCT_NAME, FREE_PLAN, INCLUDED_NUMBERS, INCLUDED_USERS, USERS_PER_NUMBER, USER_TOTAL_FIELDS, NUMBER_SLUGS, USER_SLUGS,
  NUMBER_PRICE, USER_PRICE, TENANT, normStatus, isActiveState, lower, configured,
  call, matchesProduct, fetchLicences, usable, limitsOf, numbersOf, usersOf, plans, customerLogin, registerFree,
};
