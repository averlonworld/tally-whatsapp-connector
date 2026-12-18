/* Tally WhatsApp Connector — dashboard (vanilla JS, no build step) */
'use strict';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const inr0 = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isoToday = () => new Date().toISOString().slice(0, 10);
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const parseTs = (t) => (t ? new Date(String(t).includes('T') ? t : String(t).replace(' ', 'T') + 'Z') : null);
const fmtDate = (d) => { if (!d) return ''; const x = new Date(d); return isNaN(x) ? d : x.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); };
function ago(t) {
  const d = parseTs(t); if (!d) return ''; const s = (Date.now() - d) / 1000;
  if (s < 60) return 'just now'; if (s < 3600) return Math.floor(s / 60) + 'm ago'; if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  if (s < 7 * 86400) return Math.floor(s / 86400) + 'd ago'; return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}
const timeOf = (t) => parseTs(t)?.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) || '';
const waFmt = (s) => esc(s).replace(/\*([^*\n]+)\*/g, '<b>$1</b>').replace(/_([^_\n]+)_/g, '<i>$1</i>').replace(/~([^~\n]+)~/g, '<s>$1</s>')
  .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
const COLORS = ['#00a884', '#3b82f6', '#a855f7', '#f59e0b', '#ef4444', '#14b8a6', '#ec4899', '#6366f1'];
const avatar = (name, size = 34) => { const n = String(name || '?'); const c = COLORS[[...n].reduce((a, ch) => a + ch.charCodeAt(0), 0) % COLORS.length];
  const ini = n.replace(/[^a-zA-Z0-9 ]/g, '').split(' ').filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '#';
  return `<div class="av" style="background:${c};width:${size}px;height:${size}px;font-size:${size * 0.38}px">${ini}</div>`; };

const ICONS = {
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  send: '<path d="m22 2-7 20-4-9-9-4z"/><path d="M22 2 11 13"/>',
  inbox: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>',
  zap: '<path d="M13 2 3 14h9l-1 8 10-12h-9z"/>',
  wallet: '<path d="M20 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h15v13H5a2 2 0 0 1-2-2V5"/><path d="M16 13h.01"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>',
  alert: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>',
  check: '<path d="M20 6 9 17l-5-5"/>', x: '<path d="M18 6 6 18M6 6l12 12"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>', refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>', sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M11 18h2"/>', rupee: '<path d="M6 3h12M6 8h12M6 13l8.5 8M6 13h3a5 5 0 0 0 0-10"/>',
  book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V2H6.5A2.5 2.5 0 0 0 4 4.5z"/><path d="M4 19.5V22h16"/>', chart: '<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', menu: '<path d="M3 6h18M3 12h18M3 18h18"/>', eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>', link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  paperclip: '<path d="m21.4 11-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/>', user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3 3.9M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/><path d="m2 2 20 20"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>', megaphone: '<path d="m3 11 15-6v14L3 13z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>', tag: '<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/>', store: '<path d="M3 9l1.5-5h15L21 9M3 9h18v2a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0zM5 13v8h14v-8"/>',
};
const ic = (n, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24">${ICONS[n] || ''}</svg>`;

let token = null, me = null;
// shown wherever a number is linked, and on the portal: the risk to the number, up front
const WA_RISK = `<div class="auth-note" style="margin:10px 0">${ic('alert')}<span><b>Before you link a number:</b> the connector links it the way WhatsApp Web does. It is not Meta's official WhatsApp Business API and is not made or approved by WhatsApp. WhatsApp can restrict or ban a number that sends many messages to people who do not know you, or that many people block or report. The built-in sending limits lower this risk but cannot remove it. Message customers who know you, and do not use your only business number for bulk marketing.</span></div>`;
try { token = localStorage.getItem('token'); me = JSON.parse(localStorage.getItem('me') || 'null'); } catch { /* storage blocked */ }
let socket, waState = {}, tallyState = null, users = [], appSettings = {}, page = 'home';
let waAccounts = []; // WhatsApp numbers this user can see (Company or a team member's own)
async function loadWaAccounts() { try { waAccounts = (await api('/wa/accounts')).accounts || []; } catch { /* older server */ } return waAccounts; }
const accName = (id) => waAccounts.find((a) => a.id === id)?.name || '';
let lic = { enabled: false, active: true }; // subscription (Licentic) state

/* ---------- UI primitives ---------- */
function toast(msg, type = '') {
  const t = document.createElement('div'); t.className = 'toast ' + type;
  t.innerHTML = (type === 'ok' ? ic('check') : type === 'err' ? ic('alert') : ic('info')) + `<span>${esc(msg)}</span>`;
  $('#toasts').appendChild(t); setTimeout(() => t.remove(), type === 'err' ? 6000 : 3500);
}
function modal({ title, body, foot = '', wide = false, onClose }) {
  const ov = document.createElement('div'); ov.className = 'ov';
  ov.innerHTML = `<div class="modal ${wide ? 'wide' : ''}"><div class="modal-h"><h3>${title}</h3><button class="ghost" data-x>${ic('x')}</button></div>
    <div class="modal-b">${body}</div>${foot ? `<div class="modal-f">${foot}</div>` : ''}</div>`;
  const close = () => { ov.remove(); onClose && onClose(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => e.key === 'Escape' && close();
  ov.addEventListener('mousedown', (e) => e.target === ov && close()); $('[data-x]', ov).onclick = close;
  document.addEventListener('keydown', onKey); document.body.appendChild(ov);
  return { el: ov, close };
}
function confirmBox(title, text, okLabel = 'Confirm', danger = false) {
  return new Promise((resolve) => {
    const m = modal({ title, body: `<p style="margin:0;line-height:1.5">${text}</p>`, foot: `<button class="sec" data-n>Cancel</button><button class="${danger ? 'danger' : ''}" data-y>${okLabel}</button>`, onClose: () => resolve(false) });
    $('[data-n]', m.el).onclick = () => m.close(); $('[data-y]', m.el).onclick = () => { resolve(true); m.el.remove(); };
  });
}
function promptBox(title, label, value = '', placeholder = '') {
  return new Promise((resolve) => {
    // title and label are plain text (they can hold a Tally ledger name): escaped
    const m = modal({ title: esc(title), body: `<label class="f">${esc(label)}</label><input id="pb" value="${esc(value)}" placeholder="${esc(placeholder)}">`, foot: `<button class="sec" data-n>Cancel</button><button data-y>Save</button>`, onClose: () => resolve(null) });
    const inp = $('#pb', m.el); inp.focus(); inp.select();
    const ok = () => { resolve(inp.value.trim()); m.el.remove(); };
    $('[data-n]', m.el).onclick = () => m.close(); $('[data-y]', m.el).onclick = ok; inp.onkeydown = (e) => { if (e.key === 'Enter') ok(); };
  });
}
function popover(anchor, html) {
  $$('.pop').forEach((p) => p.remove());
  const p = document.createElement('div'); p.className = 'pop'; p.innerHTML = html; document.body.appendChild(p);
  const r = anchor.getBoundingClientRect(); const pw = Math.max(240, p.offsetWidth);
  p.style.left = Math.max(8, Math.min(window.innerWidth - pw - 8, r.right - pw)) + 'px';
  const below = r.bottom + 6 + p.offsetHeight < window.innerHeight; p.style.top = (below ? r.bottom + 6 : r.top - p.offsetHeight - 6) + 'px';
  const close = () => { p.remove(); document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  const h = (e) => { if (!p.contains(e.target)) close(); }; const k = (e) => e.key === 'Escape' && close();
  setTimeout(() => { document.addEventListener('mousedown', h); document.addEventListener('keydown', k); }, 0);
  return p;
}
const loading = (rows = 4) => Array(rows).fill('<div class="skel"></div>').join('');
const empty = (icon, title, sub = '', action = '') => `<div class="empty">${ic(icon)}<div style="font-weight:600;color:var(--ink2)">${title}</div><div style="margin:4px 0 12px">${sub}</div>${action}</div>`;
const statusPill = (s) => !s ? '<span class="pill">Not sent</span>' : ({ pending: '<span class="pill">🕓 Sending</span>', sent: '<span class="pill blue">✓ Sent</span>', delivered: '<span class="pill ok">✓✓ Delivered</span>', read: '<span class="pill ok" style="color:#0b8fd6">✓✓ Read</span>', failed: '<span class="pill bad">Failed</span>', received: '<span class="pill">Received</span>' }[s] || `<span class="pill">${esc(s)}</span>`);
const tick = (s) => ({ pending: '🕓', sent: '✓', delivered: '✓✓', read: '<span style="color:#53bdeb">✓✓</span>', failed: '<span style="color:var(--red)">⚠</span>' }[s] || '');
const isAdmin = () => me?.role === 'admin';

async function api(path, opts = {}) {
  // readings from Tally get an answer or a clear message within 90 s (the server gives up on Tally sooner)
  const limit = opts.timeout ?? (/^\/(tally|documents)\//.test(path) ? 90000 : 0);
  const ctrl = limit ? new AbortController() : null; const timer = limit ? setTimeout(() => ctrl.abort(), limit) : null;
  let res;
  try { res = await fetch('/api' + path, { ...opts, signal: ctrl?.signal, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: opts.body ? JSON.stringify(opts.body) : undefined }); }
  catch (e) { if (e.name === 'AbortError') throw new Error(`Tally did not answer within ${Math.round(limit / 1000)} seconds. Check that Tally is open with the company and not waiting in a voucher or message box, then retry.`); throw new Error('The connector cannot be reached. Check the internet connection.'); }
  finally { clearTimeout(timer); }
  if (res.status === 401 && path !== '/auth/login') { logout(); throw new Error('Session expired, please log in again'); }
  if (res.status === 403 && path !== '/auth/change-password' && (await res.clone().json().catch(() => ({}))).mustChange) { logout(); throw new Error('Sign in again and set your own password'); }
  // the plan now pays for fewer users and this admin is beyond them: switch to the limited view (plan, team, support)
  if (res.status === 403 && !me?.overPlan && (await res.clone().json().catch(() => ({}))).overPlan) { me = { ...me, overPlan: true }; socket?.disconnect(); boot(); throw new Error('Your login is beyond the users your plan pays for'); }
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : await res.blob();
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}
function logout() { try { localStorage.removeItem('token'); localStorage.removeItem('me'); } catch { /* */ } token = null; socket?.disconnect(); renderLogin(); }
function setTheme(t) { document.documentElement.dataset.theme = t; try { localStorage.setItem('theme', t); } catch { /* */ } }

/* ---------- Login ---------- */
// the email box starts with the last email that signed in on this browser (never a fixed account)
const lastEmail = () => { try { return localStorage.getItem('lastEmail') || ''; } catch { return ''; } };
const LOGIN_ART = () => `<div class="login-art">
    <div class="logo" style="padding:0;margin-bottom:28px"><div class="mark">${ic('inbox')}</div><div>Tally WhatsApp<small style="color:#c9f1e5">Connector</small></div></div>
    <h1>Send invoices, statements & reminders from Tally to WhatsApp, in one click.</h1>
    <ul style="list-style:none;padding:0;font-size:15px">
      <li>${ic('check')} Use your own WhatsApp number</li><li>${ic('check')} Payment links & UPI QR on every invoice</li>
      <li>${ic('check')} Auto-send invoices & payment reminders</li><li>${ic('check')} Shared team inbox with delivery tracking</li></ul></div>`;
const authShell = (inner) => `<div class="login-wrap">${LOGIN_ART()}<div class="login-form">${inner}</div></div>`;
const authHead = (title, sub) => `<div class="auth-head"><div class="mark">${ic('inbox')}</div><div><h2>${title}</h2><p class="mut">${sub}</p></div></div>`;
const pwField = (id, label, auto, extra = '') => `<div class="auth-row"><label class="f" for="${id}">${label}</label>${extra}</div>
      <div class="pw-wrap"><input id="${id}" type="password" autocomplete="${auto}" required maxlength="128" spellcheck="false">
      <button type="button" class="pw-eye" data-eye="${id}" aria-label="Show password" title="Show password">${ic('eye')}</button></div>`;
function wireAuthForm(root) {
  $$('[data-eye]', root).forEach((b) => (b.onclick = () => {
    const i = $('#' + b.dataset.eye); const show = i.type === 'password'; i.type = show ? 'text' : 'password';
    b.innerHTML = ic(show ? 'eyeOff' : 'eye'); b.title = show ? 'Hide password' : 'Show password'; b.setAttribute('aria-label', b.title); i.focus();
  }));
  $$('input[type=password]', root).forEach((i) => ['keydown', 'keyup'].forEach((ev) => i.addEventListener(ev, (e) => {
    const c = $('#authCaps'); if (c && e.getModifierState) c.classList.toggle('hidden', !e.getModifierState('CapsLock'));
  })));
}
const authError = (msg) => { const el = $('#authErr'); el.innerHTML = msg ? `${ic('alert')}<span>${esc(msg)}</span>` : ''; el.classList.toggle('hidden', !msg); };
function busy(btn, on, label) { btn.disabled = on; btn.innerHTML = on ? `<span class="spin"></span> ${label}` : label; }

let authOpts = null; // { emailReset, licence, firstRun } from the server
function renderLogin(notice = '') {
  if (!authOpts) fetch('/api/auth/options').then((r) => r.json()).then((o) => { authOpts = o; if ($('#lform') && $('#lemail').value === lastEmail() && !$('#lpass').value) renderLogin(notice); }).catch(() => { authOpts = {}; });
  const first = authOpts?.firstRun;
  $('#root').innerHTML = authShell(`<form class="card auth-card" id="lform" novalidate>
      ${authHead(first ? 'Welcome' : 'Sign in', authOpts?.workspace ? `to <b>${esc(authOpts.workspace.name)}</b>` : first ? 'Set up your Tally WhatsApp Connector' : 'to your Tally WhatsApp Connector')}
      ${notice ? `<div class="auth-note">${ic('info')}<span>${esc(notice)}</span></div>` : ''}
      ${first ? `<div class="auth-note">${ic('lock')}<span>First time here? Sign in with the <b>Licentic account your licence was issued to</b>${authOpts.ownerHint ? ` (<b>${esc(authOpts.ownerHint)}</b>)` : ''}, with its email and password. You become the admin and your plan is linked at once.</span></div>` : ''}
      <div id="authErr" class="auth-alert hidden" role="alert" aria-live="assertive"></div>
      <label class="f" for="lemail">Email</label>
      <input id="lemail" type="email" value="${esc(lastEmail())}" placeholder="name@company.com" autocomplete="username" required maxlength="254" spellcheck="false" autocapitalize="off">
      ${pwField('lpass', 'Password', 'current-password', '<a href="#" id="lforgot" class="auth-link">Forgot password?</a>')}
      <div id="authCaps" class="auth-caps hidden">${ic('alert')} Caps Lock is on</div>
      <div id="lmfa" class="hidden"><label class="f" for="lcode">Code from your authenticator app</label>
      <input id="lcode" inputmode="numeric" autocomplete="one-time-code" maxlength="8" spellcheck="false"></div>
      <button type="submit" id="lbtn" class="auth-btn">Sign in</button>
      ${authOpts?.licence && !first ? `<div class="mut" style="font-size:12px;margin-top:10px;text-align:center">Assigned this connector's licence? Your Licentic email and password work here. New team member? Ask your admin to add you under Team.</div>` : ''}
      ${authOpts?.workspace ? `<div class="mut" style="font-size:12.5px;margin-top:10px;text-align:center">Another company, or buying a plan? <a href="${esc(authOpts.workspace.portal)}">Open the portal</a></div>` : ''}
      <div class="auth-foot">${ic('lock')}<span>Your connection is encrypted. You stay signed in on this browser for 7 days.</span></div>
    </form>`);
  let mfaToken = null;
  const f = $('#lform'); wireAuthForm(f);
  f.onsubmit = async (e) => {
    e.preventDefault(); authError('');
    const email = $('#lemail').value.trim(), password = $('#lpass').value;
    if (!mfaToken && !/^[^\s@]+@[^\s@]+$/.test(email)) { authError('Enter a valid email address.'); return $('#lemail').focus(); }
    if (!mfaToken && !password) { authError('Enter your password.'); return $('#lpass').focus(); }
    if (mfaToken && !$('#lcode').value.trim()) { authError('Enter the code from your authenticator app.'); return $('#lcode').focus(); }
    busy($('#lbtn'), true, 'Signing in…');
    try {
      const d = await api('/auth/login', { method: 'POST', body: mfaToken ? { mfaToken, code: $('#lcode').value.trim() } : { email, password } });
      if (d.mfaRequired) { // Licentic asks for a code (licence owner signing in with their Licentic account)
        mfaToken = d.mfaToken; $('#lmfa').classList.remove('hidden'); busy($('#lbtn'), false, 'Verify and sign in'); return $('#lcode').focus();
      }
      try { localStorage.setItem('lastEmail', d.user.email || email); } catch { /* */ }
      if (d.mustChange) return renderSetPassword(d, password);
      startSession(d);
    } catch (err) {
      authError(err.message); busy($('#lbtn'), false, 'Sign in');
      if (mfaToken) { mfaToken = null; $('#lmfa').classList.add('hidden'); $('#lcode').value = ''; }
      $('#lpass').select();
    }
  };
  $('#lforgot').onclick = (e) => { e.preventDefault(); renderForgot($('#lemail').value.trim()); };
  ($('#lemail').value ? $('#lpass') : $('#lemail')).focus();
}
function startSession(d) {
  token = d.token; me = d.user;
  try { localStorage.setItem('token', token); localStorage.setItem('me', JSON.stringify(me)); } catch { /* */ }
  boot();
}
const PW_RULES = [
  ['At least 8 characters', (p) => p.length >= 8],
  ['Letters and numbers', (p) => /[a-z]/i.test(p) && /[0-9]/.test(p)],
  ['Not a common password', (p) => p.length > 0 && !['admin123', 'password', 'password1', 'password123', '12345678', '123456789', 'qwerty123', 'welcome1', 'welcome123', 'admin@123'].includes(p.toLowerCase())],
];
function renderSetPassword(d, current) {
  token = d.token; // in memory only: a refresh before the new password is set means signing in again
  $('#root').innerHTML = authShell(`<form class="card auth-card" id="sform" novalidate>
      ${authHead('Choose a new password', esc(d.user.email))}
      <div class="auth-note">${ic('lock')}<span>For your security, set your own password before you continue.</span></div>
      <div id="authErr" class="auth-alert hidden" role="alert" aria-live="assertive"></div>
      ${pwField('snew', 'New password', 'new-password')}
      <ul class="pw-rules" id="srules">${PW_RULES.map(([t]) => `<li>${ic('check')}<span>${t}</span></li>`).join('')}</ul>
      ${pwField('sconf', 'Confirm new password', 'new-password')}
      <div id="authCaps" class="auth-caps hidden">${ic('alert')} Caps Lock is on</div>
      <button type="submit" id="sbtn" class="auth-btn">Save and continue</button>
      <button type="button" class="auth-link center" id="sout">Sign out</button></form>`);
  const f = $('#sform'); wireAuthForm(f);
  const paint = () => { const p = $('#snew').value; $$('#srules li').forEach((li, i) => li.classList.toggle('ok', PW_RULES[i][1](p))); };
  $('#snew').oninput = paint;
  $('#sout').onclick = () => { token = null; renderLogin(); };
  f.onsubmit = async (e) => {
    e.preventDefault(); authError('');
    const p = $('#snew').value;
    const fail = PW_RULES.find(([, t]) => !t(p)); if (fail) { authError(`Password: ${fail[0].toLowerCase()}.`); return $('#snew').focus(); }
    if (p !== $('#sconf').value) { authError('The two passwords do not match.'); return $('#sconf').focus(); }
    busy($('#sbtn'), true, 'Saving…');
    try { const r = await api('/auth/change-password', { method: 'POST', body: { current, password: p } }); toast('Password updated', 'ok'); startSession({ ...d, token: r.token || d.token }); }
    catch (err) { authError(err.message); busy($('#sbtn'), false, 'Save and continue'); }
  };
  $('#snew').focus();
}

async function renderForgot(email) {
  let opts = { emailReset: false };
  try { opts = await api('/auth/options'); } catch { /* older server */ }
  const adminHelp = (open) => `<details class="auth-details"${open ? ' open' : ''}><summary>${opts.emailReset ? 'No access to your email?' : 'I am the administrator and cannot sign in'}</summary>
        <p>An administrator can set a temporary password for you in <b>Team → Change password</b>; you then choose your own when you sign in. If no administrator can sign in, the person who manages the server can reset any account with the <b>reset-password</b> tool included with the connector (see the setup guide).</p></details>`;
  if (!opts.emailReset) {
    $('#root').innerHTML = authShell(`<div class="card auth-card">
      ${authHead('Reset your password', email ? esc(email) : 'Tally WhatsApp Connector')}
      <p style="line-height:1.6;margin-top:0">Password reset by email is not set up on this connector, so passwords are reset by your administrator.</p>
      <ol class="auth-steps"><li>Ask an administrator to open <b>Team</b> and choose <b>Change password</b> for your account.</li>
        <li>Sign in with the temporary password they give you.</li><li>You will then choose your own new password.</li></ol>
      ${adminHelp(false)}
      <button type="button" class="auth-btn sec" id="fback">Back to sign in</button></div>`);
    $('#fback').onclick = () => renderLogin();
    return;
  }
  $('#root').innerHTML = authShell(`<form class="card auth-card" id="fform" novalidate>
      ${authHead('Reset your password', 'We will email you a secure link')}
      <div id="authErr" class="auth-alert hidden" role="alert" aria-live="assertive"></div>
      <label class="f" for="femail">Email</label>
      <input id="femail" type="email" value="${esc(email || lastEmail())}" placeholder="name@company.com" autocomplete="username" required maxlength="254" spellcheck="false" autocapitalize="off">
      <div class="hint">Enter the email you sign in with. The link is valid for 30 minutes and works once.</div>
      <button type="submit" id="fbtn" class="auth-btn">Send reset link</button>
      <button type="button" class="auth-link center" id="fback">Back to sign in</button>
      <div style="margin-top:14px">${adminHelp(false)}</div></form>`);
  $('#fback').onclick = () => renderLogin();
  $('#fform').onsubmit = async (e) => {
    e.preventDefault(); authError('');
    const em = $('#femail').value.trim();
    if (!/^[^\s@]+@[^\s@]+$/.test(em)) { authError('Enter a valid email address.'); return $('#femail').focus(); }
    busy($('#fbtn'), true, 'Sending…');
    try { await api('/auth/forgot', { method: 'POST', body: { email: em } }); renderResetSent(em); }
    catch (err) { authError(err.message); busy($('#fbtn'), false, 'Send reset link'); }
  };
  $('#femail').focus();
}
function renderResetSent(email) {
  $('#root').innerHTML = authShell(`<div class="card auth-card">
      ${authHead('Check your email', esc(email))}
      <div class="auth-note">${ic('check')}<span>If an account exists for this email, we have sent a link to reset the password.</span></div>
      <ol class="auth-steps"><li>Open the email "Reset your password".</li><li>Click <b>Choose a new password</b> within 30 minutes.</li><li>Sign in with your new password.</li></ol>
      <p class="hint" style="margin-top:0">No email after a few minutes? Check your spam folder, make sure the email address is the one you sign in with, or send it again.</p>
      <button type="button" class="auth-btn" id="rback">Back to sign in</button>
      <button type="button" class="auth-link center" id="ragain">Send the link again</button></div>`);
  $('#rback').onclick = () => renderLogin();
  $('#ragain').onclick = () => renderForgot(email);
}
async function renderReset(tok) {
  history.replaceState(null, '', location.pathname); // keep the one-time link out of the address bar and history
  let chk = { valid: false };
  try { chk = await api('/auth/reset/' + encodeURIComponent(tok)); } catch { /* */ }
  if (!chk.valid) {
    $('#root').innerHTML = authShell(`<div class="card auth-card">
      ${authHead('Link not valid', 'Tally WhatsApp Connector')}
      <div class="auth-alert">${ic('alert')}<span>This reset link has expired or was already used. Links work once, for 30 minutes.</span></div>
      <button type="button" class="auth-btn" id="rnew">Request a new link</button>
      <button type="button" class="auth-link center" id="rback">Back to sign in</button></div>`);
    $('#rnew').onclick = () => renderForgot('');
    $('#rback').onclick = () => renderLogin();
    return;
  }
  $('#root').innerHTML = authShell(`<form class="card auth-card" id="rform" novalidate>
      ${authHead('Choose a new password', esc(chk.email))}
      <div id="authErr" class="auth-alert hidden" role="alert" aria-live="assertive"></div>
      ${pwField('rnew1', 'New password', 'new-password')}
      <ul class="pw-rules" id="rrules">${PW_RULES.map(([t]) => `<li>${ic('check')}<span>${t}</span></li>`).join('')}</ul>
      ${pwField('rnew2', 'Confirm new password', 'new-password')}
      <div id="authCaps" class="auth-caps hidden">${ic('alert')} Caps Lock is on</div>
      <button type="submit" id="rbtn" class="auth-btn">Save new password</button>
      <button type="button" class="auth-link center" id="rback">Back to sign in</button></form>`);
  const f = $('#rform'); wireAuthForm(f);
  $('#rnew1').oninput = () => { const p = $('#rnew1').value; $$('#rrules li').forEach((li, i) => li.classList.toggle('ok', PW_RULES[i][1](p))); };
  $('#rback').onclick = () => renderLogin();
  f.onsubmit = async (e) => {
    e.preventDefault(); authError('');
    const p = $('#rnew1').value;
    const fail = PW_RULES.find(([, t]) => !t(p)); if (fail) { authError(`Password: ${fail[0].toLowerCase()}.`); return $('#rnew1').focus(); }
    if (p !== $('#rnew2').value) { authError('The two passwords do not match.'); return $('#rnew2').focus(); }
    busy($('#rbtn'), true, 'Saving…');
    try {
      await api('/auth/reset', { method: 'POST', body: { token: tok, password: p } });
      try { localStorage.removeItem('token'); localStorage.removeItem('me'); } catch { /* */ }
      token = null; renderLogin('Your password has been changed. Sign in with your new password.');
    } catch (err) { authError(err.message); busy($('#rbtn'), false, 'Save new password'); }
  };
  $('#rnew1').focus();
}

/* ---------- Shell ---------- */
// an admin beyond the users the plan pays for sees only what fixes that
const LIMITED_PAGES = ['subscription', 'team', 'support'];
const NAV = () => me?.overPlan ? [['-', 'Manage'], ['subscription', 'Subscription', 'wallet'], ['team', 'Team', 'users'], ['support', 'Support', 'info']] : [
  ['home', 'Home', 'home'], ['send', 'Send from Tally', 'send'], ['inbox', 'Inbox', 'inbox'], ['history', 'Sent History', 'history'],
  ['campaigns', 'Campaigns', 'megaphone'], ['-', 'Manage'], ['automation', 'Automation', 'zap'], ['subscription', 'Subscription', 'wallet'], ['team', 'Team', 'users'],
  ['support', 'Support', 'info'], ['settings', 'Settings', 'settings'],
];
const TITLES = { home: ['Home', 'Overview of your WhatsApp & Tally activity'], send: ['Send from Tally', 'Share invoices, statements, reminders & reports'], inbox: ['Inbox', 'Customer & supplier conversations'],
  history: ['Sent History', 'Every message and document sent, with delivery status'], campaigns: ['Campaigns', 'Broadcast a message to many customers, with delivery & read report'], automation: ['Automation', 'Let the connector work for you'],
  team: ['Team', 'Users, roles & workload'], settings: ['Settings', 'Business profile, templates & Tally connection'],
  subscription: ['Subscription', 'Your plan, renewal and billing (Licentic)'], support: ['Support', 'Raise a ticket with our support team'] };

function renderShell() {
  $('#root').innerHTML = `<div class="app"><aside class="side" id="side">
    <div class="logo"><div class="mark">${ic('inbox')}</div><div>Tally WhatsApp<small>${authOpts?.workspace ? esc(authOpts.workspace.name) : 'Connector'}</small></div></div>
    <nav class="nav">${NAV().map(([k, l, i]) => k === '-' ? `<div class="sec-l">${l}</div>` : `<a href="#${k}" data-p="${k}">${ic(i)}<span>${l}</span>${k === 'inbox' ? '<span class="badge hidden" id="unreadBadge"></span>' : ''}</a>`).join('')}</nav>
    <div class="me">${avatar(me.name)}<div class="grow" style="min-width:0"><div style="font-weight:600;overflow:hidden;text-overflow:ellipsis">${esc(me.name)}</div><div class="mut" style="font-size:12px">${me.role === 'admin' ? 'Administrator' : 'Agent'}</div></div>
      ${authOpts?.workspace ? `<button class="ghost" id="portalBtn" title="Workspace: ${esc(authOpts.workspace.name)}. Open the portal to switch workspace or buy a plan">${ic('home')}</button>` : ''}<button class="ghost" id="logoutBtn" title="Log out">${ic('logout')}</button></div></aside>
    <div class="content"><header class="top"><button class="ghost menu-btn" id="menuBtn">${ic('menu')}</button>
      <div class="grow" style="min-width:0"><h1 id="pgTitle"></h1><div class="sub" id="pgSub"></div></div>
      <span class="chip" id="waChip" title="WhatsApp"><span class="dot"></span><span class="lbl">WhatsApp</span></span>
      <span class="chip" id="tallyChip" title="Tally"><span class="dot"></span><span class="lbl">Tally</span></span>
      <span class="chip" id="planChip" title="Subscription">${ic('wallet')}<span id="planAmt">—</span></span>
      <button class="ghost" id="bellBtn" style="position:relative">${ic('bell')}<span class="badge hidden" id="notifBadge" style="position:absolute;top:0;right:0;font-size:10px;padding:0 5px"></span></button>
      <button class="ghost" id="themeBtn" title="Toggle dark mode">${ic(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon')}</button>
    </header><div id="licBanner"></div><main class="main" id="main"></main></div></div>`;
  $('#logoutBtn').onclick = logout;
  $('#portalBtn')?.addEventListener('click', () => { location.href = authOpts.workspace.portal; });
  $('#menuBtn').onclick = () => $('#side').classList.toggle('open');
  $('#themeBtn').onclick = () => { setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'); $('#themeBtn').innerHTML = ic(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon'); };
  $('#planChip').onclick = () => (location.hash = 'subscription');
  $('#waChip').onclick = () => (location.hash = 'home');
  $('#tallyChip').onclick = () => (location.hash = 'settings?tab=tally');
  $('#bellBtn').onclick = showNotifications;
}

function paintChips() {
  const w = $('#waChip'); if (!w) return;
  const ws = waState.status; $('.dot', w).className = 'dot ' + (ws === 'connected' ? 'ok' : ws === 'qr' ? 'warn' : 'bad');
  $('.lbl', w).textContent = ws === 'connected' ? 'WhatsApp' : ws === 'qr' ? 'Scan QR' : 'WhatsApp offline';
  const t = $('#tallyChip'); const ts = tallyState;
  $('.dot', t).className = 'dot ' + (!ts ? '' : ts.connected ? 'ok' : 'bad');
  $('.lbl', t).textContent = !ts ? 'Tally' : ts.connected ? (ts.mock ? 'Tally (demo)' : 'Tally') : 'Tally offline';
  t.title = ts?.connected ? ts.company : ts?.error || '';
}

async function boot() {
  try { lic = await api('/license'); } catch { /* older server */ }
  if (!token) return; // the saved sign-in had expired: the login form is showing, do not draw the app over it
  try { me = { ...me, ...(await api('/me')) }; localStorage.setItem('me', JSON.stringify(me)); } catch { /* */ }
  if (!token) return;
  renderShell(); paintLic();
  if (me.overPlan) { // limited: no live chats, WhatsApp or Tally; the plan, the team and support only
    try { users = await api('/users'); } catch { /* */ }
    if (!LIMITED_PAGES.includes((location.hash.slice(1) || '').split('?')[0])) location.hash = '#subscription';
    return route();
  }
  socket = io({ auth: { token } });
  socket.on('wa-state', (s) => {
    const a = waAccounts.find((x) => x.id === s.accountId); if (a) a.state = s;
    window.onWaState && window.onWaState(s);
    if (s.accountId && !s.isDefault) return; // another number: only the WhatsApp numbers screen shows it
    const was = waState.status; waState = s; paintChips();
    if (page === 'home') { if ((was === 'connected') !== (s.status === 'connected')) route(); else renderWACard(); } // keep "Get started" ticks live
  });
  socket.on('message', (m) => { refreshBadges(); window.onMessage && window.onMessage(m); if (m.direction === 'in' && page !== 'inbox') toast('New message: ' + (m.body || '').slice(0, 60)); });
  socket.on('status', (s) => { $$(`[data-mid="${s.id}"] .st`).forEach((el) => (el.innerHTML = tick(s.status))); window.onStatus && window.onStatus(s); });
  socket.on('license', (s) => {
    const was = lic.active; lic = s; paintLic();
    // never redraw while someone is typing in a box on the page (e.g. the Licentic email / password)
    const typing = document.activeElement?.matches?.('#main input, #main textarea');
    if (!typing && (page === 'subscription' || was !== s.active)) route();
  });
  socket.on('msgchange', (m) => { if ($(`#msgs [data-mid="${m.id}"]`)) appendMsg(m); });
  socket.on('notification', () => refreshBadges());
  socket.on('conversation', (d) => {
    // a number was logged out and its chats deleted: an open chat of it is gone, so show the Inbox afresh
    if (d?.cleared && page === 'inbox' && ib.current) { ib.current = null; if (location.hash === '#inbox') route(); else location.hash = '#inbox'; refreshBadges(); return; }
    if (d?.cleared) refreshBadges();
    window.onConversation && window.onConversation();
  });
  try { [users, appSettings] = await Promise.all([api('/users'), api('/settings'), loadWaAccounts()]); } catch { /* */ }
  api('/wa/state').then((s) => { waState = s; paintChips(); });
  checkTally();
  refreshBadges(); route();
}
async function checkTally() { try { tallyState = await api('/tally/status'); } catch { tallyState = { connected: false }; } paintChips(); return tallyState; }
async function refreshBadges() {
  try {
    const [s, n] = await Promise.all([api('/stats'), api('/notifications')]);
    const ub = $('#unreadBadge'); if (ub) { ub.textContent = s.unread; ub.classList.toggle('hidden', !s.unread); }
    const un = n.filter((x) => !x.read).length; const nb = $('#notifBadge'); if (nb) { nb.textContent = un; nb.classList.toggle('hidden', !un); }
  } catch { /* */ }
}
async function showNotifications() {
  const n = await api('/notifications');
  const p = popover($('#bellBtn'), `<div style="padding:12px 14px;font-weight:700;border-bottom:1px solid var(--bd)">Notifications</div>` +
    (n.map((x) => `<div class="it">${x.read ? '' : '<span class="dot ok" style="display:inline-block;margin-right:6px"></span>'}<b>${esc(x.title)}</b><div class="mut" style="font-size:12.5px">${esc(x.body)}</div><div class="mut" style="font-size:11px">${ago(x.created_at)}</div></div>`).join('') || '<div class="it mut">You are all caught up 🎉</div>'));
  p.style.width = '340px';
  await api('/notifications/read', { method: 'POST' }); refreshBadges();
}

// a reset link opened in a tab where the connector is already open
window.onhashchange = () => (location.hash.startsWith('#reset=') ? renderReset(decodeURIComponent(location.hash.slice(7))) : route());
function route() {
  $$('.pop').forEach((x) => x.remove());
  if (!$('#pgTitle')) return;
  const [p, qs] = (location.hash.slice(1) || 'home').split('?');
  page = p === 'wallet' ? 'subscription' : TITLES[p] ? p : 'home'; // old #wallet links
  if (me?.overPlan && !LIMITED_PAGES.includes(page)) page = 'subscription';
  window.onMessage = window.onStatus = window.onConversation = window.onWaState = null;
  $$('.nav a[data-p]').forEach((a) => a.classList.toggle('on', a.dataset.p === page));
  $('#side')?.classList.remove('open');
  $('#pgTitle').textContent = TITLES[page][0]; $('#pgSub').textContent = TITLES[page][1];
  const params = new URLSearchParams(qs || '');
  ({ home: pageHome, send: pageSend, inbox: pageInbox, history: pageHistory, campaigns: pageCampaigns, automation: pageAutomation, team: pageTeam, settings: pageSettings, subscription: pageSubscription, support: pageSupport }[page])(params);
  paintLic();
}

/* ---------- Home ---------- */
async function pageHome() {
  $('#main').innerHTML = `<div id="onb"></div><div class="grid g5" id="kpis">${Array(5).fill(`<div class="card">${loading(2)}</div>`).join('')}</div>
    <div class="grid g2" style="margin-top:16px;align-items:start"><div><div class="card" id="waCard">${loading(3)}</div><div class="card" id="tallyCard">${loading(2)}</div></div>
    <div><div class="card"><div class="card-h"><h3>Quick actions</h3></div><div class="grid g2" id="qa"></div></div><div class="card" id="recent">${loading(4)}</div></div></div>`;
  $('#qa').innerHTML = [
    ['file', 'Send invoices', 'Share today\'s sales invoices', 'send?tab=vouchers'], ['rupee', 'Payment reminders', 'Chase outstanding dues', 'send?tab=outstanding'],
    ['book', 'Ledger statements', 'Send account statements', 'send?tab=statements'], ['chart', 'Financial reports', 'Balance Sheet, P&L', 'send?tab=reports'],
  ].map(([i, t, s, h]) => `<a class="qa" href="#${h}" style="text-decoration:none"><span class="ic">${ic(i)}</span>${t}<small>${s}</small></a>`).join('');
  renderWACard();
  const s = await api('/stats');
  const kp = [['send', 'Sent today', s.sentToday], ['file', 'Documents today', s.docsToday], ['inbox', 'Unread chats', s.unread], ['rupee', 'Reminders (7 days)', s.remindersWeek], ['wallet', 'Plan', lic.active ? `${esc(lic.plan || 'Active')}${lic.daysLeft !== null && lic.daysLeft !== undefined ? ` · ${lic.daysLeft}d` : ''}` : 'Not active']];
  $('#kpis').innerHTML = kp.map(([i, l, v]) => `<div class="card kpi"><div class="ic">${ic(i)}</div><div><span>${l}</span><b>${v}</b></div></div>`).join('');
  const o = s.onboarding; const steps = [
    ['Connect your WhatsApp', 'Scan the QR code with your phone', o.whatsapp || waState.status === 'connected', null],
    ['Add your business details', 'Name, GSTIN, UPI ID & logo for documents', o.business, ['Open settings', '#settings']],
    ['Choose your plan', 'Buy the subscription and sign in to Licentic', o.plan, ['Open', '#subscription']],
    ['Install the Tally add-on', 'Adds a WhatsApp (Alt+W) button inside Tally', o.tdl, ['How to install', 'tdl']],
    ['Send your first document', 'Share an invoice from Tally', o.firstSend, ['Send now', '#send']],
  ];
  const done = steps.filter((x) => x[2]).length;
  if (done < steps.length) {
    $('#onb').innerHTML = `<div class="card" style="margin-bottom:16px"><div class="card-h"><h3>Get started</h3><span class="mut">${done} of ${steps.length} done</span><div class="grow"></div><div class="progress" style="width:180px"><div style="width:${done / steps.length * 100}%"></div></div></div>
      <div class="steps">${steps.map(([t, d, ok, a], i) => `<div class="step ${ok ? 'done' : ''}"><div class="n">${ok ? '✓' : i + 1}</div><div class="grow"><div class="t" style="font-weight:600">${t}</div><div class="mut" style="font-size:12.5px">${d}</div></div>${!ok && a ? (a[1] === 'tdl' ? `<button class="sec sm" data-tdl>${a[0]}</button>` : `<a class="btn sec sm" href="${a[1]}">${a[0]}</a>`) : ''}</div>`).join('')}</div></div>`;
    $('[data-tdl]')?.addEventListener('click', showTdlHelp);
  }
  $('#recent').innerHTML = `<div class="card-h"><h3>Recent activity</h3><div class="grow"></div><a href="#history" style="font-size:13px">View all</a></div>` +
    (s.recent.length ? s.recent.map((r) => `<div class="list-item"><div class="ic" style="color:var(--brand-d)">${ic(r.doc_type ? 'file' : 'inbox')}</div><div class="grow" style="min-width:0"><div style="font-weight:600">${esc(r.party || '')}</div>
      <div class="mut" style="font-size:12.5px">${esc(r.doc_type === 'voucher' && r.doc_vtype ? r.doc_vtype : docLabel(r.doc_type))}${r.doc_ref && !['balance-sheet', 'profit-loss'].includes(r.doc_type) ? ' · ' + esc(r.doc_ref) : ''} · ${ago(r.created_at)}</div></div>${statusPill(r.status)}</div>`).join('') : empty('send', 'Nothing sent yet', 'Documents you send will appear here.'));
  const t = await checkTally();
  $('#tallyCard').innerHTML = `<div class="card-h"><h3>Tally</h3><div class="grow"></div>${t.connected ? '<span class="pill ok">● Connected</span>' : '<span class="pill bad">● Not connected</span>'}</div>` +
    (t.connected ? `<div class="kv"><span>Company</span><b>${esc(t.company)}</b></div>${t.mock ? '<p class="hint">Running with demo data (TALLY_MOCK=true).</p>' : ''}`
      : `<p class="mut" style="margin-top:0">${esc(t.error || '')}</p><ol style="padding-left:18px;line-height:1.8;margin:0"><li>Open TallyPrime and load your company</li><li>Press <b>F1 → Settings → Connectivity</b></li><li>Set <b>TallyPrime acts as: Both</b>, Port <b>9000</b></li></ol><button class="sec sm" id="retryTally" style="margin-top:10px">${ic('refresh')} Retry</button>`);
  $('#retryTally')?.addEventListener('click', pageHome);
}
const docLabel = (t) => ({ voucher: 'Invoice / Voucher', ledger: 'Ledger statement', reminder: 'Payment reminder', confirmation: 'Confirmation of accounts', 'balance-sheet': 'Balance Sheet', 'profit-loss': 'Profit & Loss', summary: 'Daily summary' }[t] || 'Message');

function renderWACard() {
  const el = $('#waCard'); if (!el) return; const s = waState;
  const others = waAccounts.length > 1 || waAccounts.some((a) => a.manage && !a.is_default);
  const more = `<p class="hint" style="margin-bottom:0">${ic('phone')} ${others ? `${waAccounts.length} WhatsApp number${waAccounts.length === 1 ? '' : 's'} · ` : ''}<a href="#settings?tab=numbers">${others ? 'Manage WhatsApp numbers' : 'Add another WhatsApp number (Company or a team member\'s own)'}</a></p>`;
  const showMore = isAdmin() || others || waAccounts.some((a) => a.manage);
  if (s.status === 'connected') {
    const num = (s.me?.id || '').split(':')[0].split('@')[0];
    el.innerHTML = `<div class="card-h"><h3>WhatsApp</h3><div class="grow"></div><span class="pill ok">● Connected</span></div>
      <div style="display:flex;gap:12px;align-items:center">${avatar(s.me?.name || num, 46)}<div class="grow"><div style="font-weight:700">${esc(s.me?.name || 'Your WhatsApp')}</div><div class="mut">+${esc(num)}</div></div>
      ${isAdmin() ? `<button class="sec sm" id="walo">Switch number</button>` : ''}</div>`;
    $('#walo')?.addEventListener('click', async () => { if (await confirmBox('Disconnect WhatsApp?', 'This logs out the linked number and deletes all its chats and messages from the connector (they stay on the phone). This cannot be undone. You can then scan again with any number.', 'Disconnect and delete chats', true)) { await api('/wa/logout', { method: 'POST', body: { clearChats: true } }); toast('Disconnected. Chats deleted'); } });
  } else if (s.status === 'qr') {
    el.innerHTML = `<div class="card-h"><h3>Link your WhatsApp</h3><div class="grow"></div><span class="pill warn">Waiting for scan</span></div>
      <div class="qr-box"><img src="${s.qr}" alt="WhatsApp QR code"><ol><li>Open <b>WhatsApp</b> on your phone</li><li>Tap <b>⋮ Menu</b> or <b>Settings</b></li><li>Tap <b>Linked devices → Link a device</b></li><li>Point your phone at this code</li></ol></div>
      ${WA_RISK}<p class="hint">Works with WhatsApp and WhatsApp Business. Your phone does not need to stay online after linking.
      <a href="#" id="pairLink">Link with phone number instead</a> (also available inside Tally: Gateway → WhatsApp → Link WhatsApp).</p>`;
    $('#pairLink').onclick = async (e) => {
      e.preventDefault();
      const phone = await promptBox('Link with phone number', 'Your WhatsApp number with country code', '91', '919876543210');
      if (!phone) return;
      try { const r = await api('/wa/pair', { method: 'POST', body: { phone } });
        modal({ title: 'Your link code', body: `<div style="text-align:center;font-size:34px;font-weight:800;letter-spacing:4px;margin:10px 0">${esc(r.code)}</div><p class="mut" style="text-align:center">On your phone: WhatsApp → Linked devices → Link a device → <b>Link with phone number instead</b> → enter this code.</p>` });
      } catch (err) { toast(err.message, 'err'); }
    };
  } else if (s.qrExpired) {
    el.innerHTML = `<div class="card-h"><h3>Link your WhatsApp</h3><div class="grow"></div><span class="pill">Not linked</span></div>
      <p class="mut" style="margin-top:0">The QR code expired because nobody scanned it. Show a new one when the phone is ready.</p>
      ${isAdmin() ? `<button id="waNewQr">${ic('refresh')} Show a new QR code</button>` : ''}`;
    $('#waNewQr')?.addEventListener('click', async (e) => { e.currentTarget.disabled = true; try { await api('/wa/accounts/' + s.accountId + '/link', { method: 'POST' }); } catch (err) { toast(err.message, 'err'); e.currentTarget.disabled = false; } });
  } else {
    el.innerHTML = `${s.notice ? `<div class="hint" style="margin-bottom:10px;padding:10px 12px;border-radius:8px;background:var(--amber-l)">${esc(s.notice)}</div>` : ''}<div class="card-h"><h3>WhatsApp</h3><div class="grow"></div><span class="pill">${s.error ? 'Offline' : 'Starting'}</span></div>
      <div style="display:flex;gap:10px;align-items:center"><span class="spin" style="color:var(--brand)"></span><span class="mut">${s.error ? 'Cannot reach WhatsApp (' + esc(s.error) + '). Retrying…' : s.linked ? 'Connecting to WhatsApp…' : 'Preparing QR code…'}</span></div>
      ${s.error && isAdmin() ? (s.linked && s.fails >= 3
        ? `<p class="hint">WhatsApp has refused this number's saved session ${s.fails} times in a row. If <b>Check connection</b> shows all OK, the session is broken: press <b>Link again</b> and scan the new QR code with the same phone. Chats and history in the connector are kept.</p>
           <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="sm" id="waRelink">${ic('phone')} Link again</button><button class="sec sm" id="waCheck">${ic('refresh')} Check connection</button></div>`
        : '<p class="hint">If this stays, press <b>Check connection</b> to see whether the connector can reach WhatsApp. <button class="sec sm" id="waCheck" style="margin-left:6px">' + ic('refresh') + ' Check connection</button></p>') : ''}`;
    $('#waCheck')?.addEventListener('click', checkWhatsApp);
    $('#waRelink')?.addEventListener('click', async () => {
      if (!await confirmBox('Link this number again?', 'The connector forgets its broken WhatsApp session and shows a new QR code. On the phone, remove the old "Tally Connector" from Linked devices if it is still listed, then scan the new code. Chats and history stay.', 'Link again')) return;
      try {
        await api('/wa/logout', { method: 'POST', body: { accountId: s.accountId } });
        if (!s.isDefault) await api('/wa/accounts/' + s.accountId + '/link', { method: 'POST' });
        toast('A new QR code is on its way');
      } catch (e) { toast(e.message, 'err'); }
    });
  }
  if (showMore) el.insertAdjacentHTML('beforeend', more);
}
/** "Check connection": the server tries DNS, web.whatsapp.com and a throwaway session (takes up to ~40 s) */
async function checkWhatsApp() {
  const m = modal({ title: 'Checking the connection to WhatsApp', body: '<div style="display:flex;gap:10px;align-items:center"><span class="spin" style="color:var(--brand)"></span><span class="mut">This takes up to a minute…</span></div>' });
  let r;
  try { r = await api('/wa/check', { method: 'POST' }); }
  catch (e) { m.close?.(); toast(e.message, 'err'); return; }
  m.close?.();
  modal({ title: r.ok ? 'WhatsApp can be reached' : 'WhatsApp cannot be reached', body:
    `<div style="display:grid;gap:8px">${r.steps.map((s) => `<div style="display:flex;gap:8px;align-items:flex-start"><span class="pill ${s.ok ? 'ok' : (s.name.includes('GitHub') ? 'warn' : 'bad')}" style="flex:none">${s.ok ? 'OK' : 'Failed'}</span><div><div style="font-weight:600">${esc(s.name)}</div><div class="mut" style="font-size:12.5px;word-break:break-word">${esc(s.detail || '')}</div></div></div>`).join('')}</div>
    <p style="margin-bottom:0">${esc(r.summary)}${r.ok ? ' The card retries by itself; if it still shows Offline, send a screenshot of this window and of the card to your support.' : ''}</p>` });
}
const verNewer = (a, b) => { const x = String(a).split('.').map(Number); const y = String(b || '0').split('.').map(Number); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
async function showTdlHelp() {
  // the compiled add-on (.tcp) when this connector has it; it always calls localhost:3500
  let a = { tcp: false, port: 3500 };
  try { a = await api('/addon'); } catch { /* older connector: the .tdl */ }
  const file = a.tcp ? 'WhatsAppConnector.tcp' : 'WhatsAppConnector.tdl';
  const portNote = a.tcp && !a.bridgeOnly && Number(a.port) !== 3500 ? ` This connector runs on port <b>${esc(a.port)}</b>: in Tally press <b>W: WhatsApp → F12 Configure</b> and set <b>Port</b> to ${esc(a.port)}.` : '';
  modal({ title: 'Install the Tally add-on', wide: false, body: `<ol style="padding-left:18px;line-height:1.9;margin-top:0">
    <li><a class="btn sm" href="/download/${a.tcp ? 'tcp' : 'tdl'}" download>${ic('download')} Download ${file}</a> and save it, e.g. in <code>C:\\TallyPrime\\</code>.${portNote}
      Optional: <a href="/download/tdl-extras" download>WhatsAppConnector-Extras.tdl</a> adds keys to invoice mode, outstanding reports, Balance Sheet and P&L. Remove it if Tally shows an error for it.</li>
    <li>In TallyPrime press <b>F1 (Help) → TDLs & Add-ons</b></li><li>Choose <b>Manage Local TDLs</b>, set <b>Load TDL files on startup = Yes</b></li>
    <li>In <b>List of TDL files</b>, enter the full path of the file and press Enter, then save</li></ol>
    <div class="card" style="background:var(--brand-l);border:0"><b>Everything works inside Tally, with no browser</b><ul style="margin:6px 0 0;padding-left:18px;line-height:1.8">
    <li><b>Save a Sales invoice or Receipt</b> → Tally asks "Send on WhatsApp to &lt;party&gt;?"</li>
    <li>Any voucher or <b>Day Book</b> → <b>Alt+W</b> sends the selected voucher</li>
    <li>Ledger statement & Ledger master → <b>Alt+W</b> statement · <b>Ctrl+Alt+W</b> payment reminder</li>
    <li>Gateway of Tally → <b>W: WhatsApp</b>: status & wallet, Link WhatsApp (code, no QR), Receivables & reminders, Parties without Mobile No., Messages, Sent log, New message, Balance Sheet / P&L</li></ul></div>
    <p class="hint">Keep this connector running in the background on the same computer as Tally.</p>`, onClose: () => page === 'home' && pageHome() });
}

/* ---------- Send from Tally ---------- */
const VTYPES = ['Sales', 'Sales Order', 'Purchase Order', 'Purchase', 'Receipt', 'Credit Note', 'Debit Note', 'Delivery Note'];
const PRESETS = { today: ['Today', () => [isoToday(), isoToday()]], week: ['7 days', () => [daysAgo(6), isoToday()]], month: ['This month', () => [isoToday().slice(0, 8) + '01', isoToday()]], all: ['All', () => ['', '']] };

function pageSend(params) {
  const tab = params.get('tab') || 'vouchers';
  const T = [['vouchers', 'file', 'Invoices & Orders'], ['outstanding', 'rupee', 'Outstanding & Reminders'], ['statements', 'book', 'Ledger Statements'], ['reports', 'chart', 'Financial Reports']];
  $('#main').innerHTML = `<div class="tabs">${T.map(([k, i, l]) => `<a href="#send?tab=${k}" class="${k === tab ? 'on' : ''}">${ic(i)}${l}</a>`).join('')}</div><div id="pane"></div>`;
  ({ vouchers: tabVouchers, outstanding: tabOutstanding, statements: tabStatements, reports: tabReports }[tab] || tabVouchers)(params);
}

function selectable(container, onChange) {
  const all = $('[data-all]', container); const boxes = () => $$('[data-sel]', container);
  const upd = () => { const sel = boxes().filter((b) => b.checked); if (all) all.checked = sel.length && sel.length === boxes().length; onChange(sel.map((b) => b.dataset.sel)); };
  all && (all.onchange = () => { boxes().forEach((b) => (b.checked = all.checked)); upd(); });
  boxes().forEach((b) => (b.onchange = upd)); upd();
}
function bulkBar(el, n, label, onClick) {
  el.innerHTML = n ? `<div class="bulk"><b>${n} selected</b><div class="grow"></div><button id="bulkGo">${ic('send')} ${label}</button></div>` : '';
  if (n) $('#bulkGo').onclick = onClick;
}

async function tabVouchers(params) {
  const st = { type: params.get('type') || '', preset: 'month', from: '', to: '', q: '', sent: 'all' };
  [st.from, st.to] = PRESETS.month[1]();
  $('#pane').innerHTML = `<div class="card"><div class="row">
      <div class="f1" style="max-width:200px"><label class="f">Voucher type</label><select id="vt"><option value="" ${!st.type ? 'selected' : ''}>All voucher types</option>${VTYPES.map((t) => `<option ${t === st.type ? 'selected' : ''}>${t}</option>`).join('')}</select></div>
      <div><label class="f">Period</label><div class="seg" id="preset">${Object.entries(PRESETS).map(([k, [l]]) => `<button data-k="${k}" class="${k === st.preset ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div class="f1" style="max-width:150px"><label class="f">From</label><input type="date" id="vf" value="${st.from}"></div><div class="f1" style="max-width:150px"><label class="f">To</label><input type="date" id="vto" value="${st.to}"></div>
      <div class="f1"><label class="f">Search</label><input id="vq" placeholder="Party or voucher no."></div>
      <div><label class="f">Show</label><div class="seg" id="sentF"><button data-k="all" class="on">All</button><button data-k="unsent">Not sent</button></div></div>
    </div></div><div class="card p0" style="margin-top:16px"><div id="vlist" style="padding:18px">${loading()}</div></div><div id="vbulk"></div>`;
  let data = []; let seq = 0;
  const load = async () => {
    const mine = ++seq; // a later click (another period or type) wins over an earlier, slower answer
    $('#vlist').innerHTML = `<div style="padding:18px">${loading()}<p class="mut hidden" id="vslow" style="margin:10px 0 0">${ic('clock')} Reading vouchers from Tally… A long period or a busy Tally takes longer.</p></div>`;
    const slow = setTimeout(() => $('#vslow')?.classList.remove('hidden'), 6000);
    try { const d = await api(`/tally/vouchers?type=${encodeURIComponent(st.type)}&from=${st.from}&to=${st.to}`); if (mine !== seq) return; data = d; draw(); }
    catch (e) {
      if (mine !== seq) return;
      $('#vlist').innerHTML = empty('alert', 'Could not load from Tally', esc(e.message), `<button class="sec" id="vretry">${ic('refresh')} Retry</button>`);
      $('#vretry').onclick = load;
    } finally { clearTimeout(slow); }
  };
  const draw = () => {
    const q = st.q.toLowerCase();
    const list = data.filter((v) => (!q || (v.party + ' ' + v.number).toLowerCase().includes(q)) && (st.sent === 'all' || !v.sent));
    if (!list.length) { $('#vlist').innerHTML = empty('file', 'No vouchers found', 'Try another voucher type or period.'); bulkBar($('#vbulk'), 0); return; }
    const total = list.reduce((s, v) => s + v.total, 0);
    $('#vlist').innerHTML = `<div class="tbl-wrap"><table class="tbl"><thead><tr><th style="width:36px"><input type="checkbox" data-all></th><th>Date</th><th>Voucher</th><th>Party</th><th class="right">Amount</th><th>WhatsApp</th><th></th></tr></thead><tbody>
      ${list.map((v) => `<tr><td><input type="checkbox" data-sel="${esc(v.type + '|' + v.number)}"></td><td class="nowrap">${fmtDate(v.date)}</td><td><b>${esc(v.number)}</b><div class="mut" style="font-size:12px">${esc(v.type)}</div></td>
        <td>${esc(v.party)}</td><td class="amt">${inr(v.total)}</td><td>${statusPill(v.sent?.status)}${v.sent ? `<div class="mut" style="font-size:11px">${ago(v.sent.at)}</div>` : ''}</td>
        <td class="right nowrap"><button class="ghost sm" data-pv="${esc(v.number)}" data-vt="${esc(v.type)}" title="Preview PDF">${ic('eye')}</button> <button class="sm ${v.sent ? 'sec' : ''}" data-send="${esc(v.number)}" data-vt="${esc(v.type)}">${ic('send')} ${v.sent ? 'Resend' : 'Send'}</button></td></tr>`).join('')}
      </tbody></table></div><div style="padding:10px 14px;display:flex;justify-content:space-between" class="mut"><span>${list.length} vouchers</span><b>Total ${inr(total)}</b></div>`;
    $$('[data-send]').forEach((b) => (b.onclick = () => openSend({ docType: 'voucher', number: b.dataset.send, voucherType: b.dataset.vt }, load)));
    $$('[data-pv]').forEach((b) => (b.onclick = () => previewPdf({ docType: 'voucher', number: b.dataset.pv, voucherType: b.dataset.vt })));
    selectable($('#vlist'), (sel) => bulkBar($('#vbulk'), sel.length, `Send ${sel.length} on WhatsApp`, () =>
      bulkSend(sel.map((k) => { const v = data.find((x) => `${x.type}|${x.number}` === k); return { label: `${v.type} ${v.number} · ${v.party}`, req: { docType: 'voucher', number: v.number, voucherType: v.type } }; }), load)));
  };
  $('#vt').onchange = () => { st.type = $('#vt').value; load(); };
  $$('#preset button').forEach((b) => (b.onclick = () => { $$('#preset button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); [st.from, st.to] = PRESETS[b.dataset.k][1](); $('#vf').value = st.from; $('#vto').value = st.to; load(); }));
  $('#vf').onchange = $('#vto').onchange = () => { st.from = $('#vf').value; st.to = $('#vto').value; $$('#preset button').forEach((x) => x.classList.remove('on')); load(); };
  $('#vq').oninput = () => { st.q = $('#vq').value; draw(); };
  $$('#sentF button').forEach((b) => (b.onclick = () => { $$('#sentF button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); st.sent = b.dataset.k; draw(); }));
  load();
}

async function tabOutstanding() {
  $('#pane').innerHTML = `<div class="grid g3" id="osum">${Array(3).fill(`<div class="card">${loading(2)}</div>`).join('')}</div>
    <div class="card" style="margin-top:16px"><div style="display:flex;align-items:center;gap:10px;margin-bottom:10px"><h3 class="grow" style="margin:0">Ageing <span class="mut" style="font-weight:400;font-size:13px">by days overdue (due date = bill date + credit period in Tally)</span></h3><a href="#automation" class="mut" style="font-size:13px">Change slabs</a></div><div class="age-strip" id="oage">${loading(1)}</div></div>
    <div class="card p0" style="margin-top:16px"><div style="padding:14px 18px;display:flex;gap:10px;align-items:center;flex-wrap:wrap;border-bottom:1px solid var(--bd)">
      <input id="oq" placeholder="Search party…" style="max-width:240px"><div class="seg" id="oflt"></div>
      <div class="grow"></div><a href="#automation" class="mut" style="font-size:13px">${ic('zap')} Automate reminders</a></div><div id="olist" style="padding:18px">${loading()}</div></div><div id="obulk"></div>`;
  let data = []; let flt = 'all'; let lab = ['Not due', '1-15 days', '16-30 days', '31-60 days', 'Over 60 days'];
  const filters = () => [['all', 'All'], ['overdue', 'Overdue'], ...lab.map((l, i) => [`s${i}`, l]).slice(1), ['nophone', 'No number']];
  const match = (o) => flt === 'all' || (flt === 'overdue' && o.maxOverdue > 0) || (flt === 'nophone' && !o.phone) || (flt[0] === 's' && (o.ageing?.[Number(flt.slice(1))] || 0) > 0);
  const setFlt = (k) => { flt = k; $$('#oflt button').forEach((x) => x.classList.toggle('on', x.dataset.k === k)); $$('#oage [data-age]').forEach((x) => x.classList.toggle('on', `s${x.dataset.age}` === k)); draw(); };
  const load = async () => {
    try { const [list, ag] = await Promise.all([api('/tally/outstanding'), api('/ageing')]); data = list; lab = ag.labels; } catch (e) { $('#olist').innerHTML = empty('alert', 'Could not load outstanding from Tally', esc(e.message)); $('#osum').innerHTML = ''; $('#oage').innerHTML = ''; return; }
    $('#oflt').innerHTML = filters().map(([k, l]) => `<button data-k="${k}" class="${k === flt ? 'on' : ''}">${esc(l)}</button>`).join('');
    $$('#oflt button').forEach((b) => (b.onclick = () => setFlt(b.dataset.k)));
    const last = lab.length - 1;
    const due = (o) => (o.ageing || []).slice(1).reduce((a, b) => a + b, 0);
    const total = data.reduce((s, o) => s + o.amount, 0), overdue = data.filter((o) => o.maxOverdue > 0), oldest = data.filter((o) => (o.ageing?.[last] || 0) > 0);
    $('#osum').innerHTML = [['rupee', 'Total receivable', inr0(total), `${data.length} parties`], ['clock', 'Overdue bills', inr0(overdue.reduce((s, o) => s + due(o), 0)), `${overdue.length} parties`], ['alert', `Overdue ${lab[last].toLowerCase()}`, inr0(oldest.reduce((s, o) => s + o.ageing[last], 0)), `${oldest.length} parties`]]
      .map(([i, l, v, s], n) => `<div class="card kpi"><div class="ic" style="${n === 2 ? 'background:var(--red-l);color:var(--red)' : n === 1 ? 'background:var(--amber-l);color:#b7791f' : ''}">${ic(i)}</div><div><span>${l}</span><b>${v}</b><span>${s}</span></div></div>`).join('');
    // one box per slab with amount and parties; a click shows only those parties
    const tot = lab.map((_, i) => data.reduce((s, o) => s + (o.ageing?.[i] || 0), 0)); const cnt = lab.map((_, i) => data.filter((o) => (o.ageing?.[i] || 0) > 0).length);
    const nbList = data.filter((o) => !o.bills.length); const nb = nbList.reduce((s, o) => s + o.amount, 0);
    const tone = (i) => (i === 0 ? 'ok' : i === last ? 'bad' : last > 2 && i === last - 1 ? 'warn' : '');
    $('#oage').innerHTML = lab.map((l, i) => `<button class="age-box ${tone(i)} ${flt === 's' + i ? 'on' : ''}" data-age="${i}" title="Show parties with bills in this slab"><span>${esc(l)}</span><b>${inr0(tot[i])}</b><span>${cnt[i]} part${cnt[i] === 1 ? 'y' : 'ies'}</span></button>`).join('')
      + (nb > 0 ? `<div class="age-box" title="Ledgers not maintained bill-wise in Tally: their age is not known"><span>Not bill-wise</span><b>${inr0(nb)}</b><span>${nbList.length} part${nbList.length === 1 ? 'y' : 'ies'}</span></div>` : '');
    $$('#oage [data-age]').forEach((b) => (b.onclick = () => setFlt(flt === 's' + b.dataset.age ? 'all' : 's' + b.dataset.age)));
    draw();
  };
  const cell = (o, i) => {
    const v = o.ageing?.[i] || 0; if (!v) return '<td class="amt mut">—</td>';
    const last = lab.length - 1; const c = i === last ? 'color:var(--red);font-weight:600' : last > 2 && i === last - 1 ? 'color:#b7791f;font-weight:600' : '';
    return `<td class="amt" style="${c}">${inr0(v)}</td>`;
  };
  const draw = () => {
    const q = $('#oq').value.toLowerCase();
    const list = data.filter((o) => (!q || o.party.toLowerCase().includes(q)) && match(o));
    if (!list.length) { $('#olist').style.padding = '18px'; $('#olist').innerHTML = empty('check', data.length ? 'No parties match' : 'No outstanding receivables 🎉', ''); bulkBar($('#obulk'), 0); return; }
    $('#olist').style.padding = '0';
    $('#olist').innerHTML = `<div class="tbl-wrap"><table class="tbl"><thead><tr><th style="width:36px"><input type="checkbox" data-all></th><th>Party</th><th>WhatsApp no.</th>${lab.map((l) => `<th class="right nowrap">${esc(l)}</th>`).join('')}<th class="right">Outstanding</th><th>Last reminder</th><th></th></tr></thead><tbody>
      ${list.map((o) => `<tr><td><input type="checkbox" data-sel="${esc(o.party)}"></td><td><div style="display:flex;gap:10px;align-items:center">${avatar(o.party, 30)}<div><b>${esc(o.party)}</b><div class="mut" style="font-size:11.5px" title="${esc(o.bills.map((b) => `${b.ref}: ${inr(b.amount)}${b.overdueDays ? ` (${b.overdueDays} days overdue)` : ' (not due)'}`).join('\n'))}">${o.bills.length ? `${o.bills.length} bill${o.bills.length > 1 ? 's' : ''}${o.maxOverdue ? ` · oldest ${o.maxOverdue} days overdue` : ' · not due'}` : 'not bill-wise'}</div></div></div></td>
        <td>${o.phone ? '+' + esc(o.phone) : `<button class="ghost sm" data-ph="${esc(o.party)}" style="color:var(--brand-d)">${ic('plus')} Add number</button>`}</td>
        ${lab.map((_, i) => cell(o, i)).join('')}<td class="amt"><b>${inr(o.amount)}</b></td><td>${o.lastReminder ? `${statusPill(o.lastReminder.status)}<div class="mut" style="font-size:11px">${ago(o.lastReminder.at)}</div>` : '<span class="mut">Never</span>'}</td>
        <td class="right nowrap"><button class="ghost sm" data-chat="${esc(o.party)}" title="Open chat">${ic('inbox')}</button> <button class="sec sm" data-st="${esc(o.party)}" title="Send statement">${ic('book')}</button> <button class="sm" data-rem="${esc(o.party)}">${ic('send')} Remind</button></td></tr>`).join('')}
      </tbody></table></div>`;
    $$('[data-rem]').forEach((b) => (b.onclick = () => openSend({ docType: 'reminder', ledger: b.dataset.rem }, load)));
    $$('[data-st]').forEach((b) => (b.onclick = () => openSend({ docType: 'ledger', ledger: b.dataset.st }, load)));
    $$('[data-chat]').forEach((b) => (b.onclick = () => (location.hash = 'inbox?ledger=' + encodeURIComponent(b.dataset.chat))));
    $$('[data-ph]').forEach((b) => (b.onclick = async () => { const p = await promptBox('WhatsApp number for ' + b.dataset.ph, 'Mobile number with country code', '91', '919876543210'); if (p) { await api('/ledger-phone', { method: 'POST', body: { ledger: b.dataset.ph, phone: p } }); toast('Number saved', 'ok'); load(); } }));
    selectable($('#olist'), (sel) => bulkBar($('#obulk'), sel.length, `Send ${sel.length} payment reminder${sel.length > 1 ? 's' : ''}`, () => bulkSend(sel.map((p) => ({ label: p, req: { docType: 'reminder', ledger: p } })), load)));
  };
  $('#oq').oninput = draw;
  load();
}

async function tabStatements() {
  $('#pane').innerHTML = `<div class="card"><div class="row"><div class="f1"><label class="f">Search party</label><input id="lq" placeholder="Name…"></div>
      <div><label class="f">Group</label><div class="seg" id="lg"><button data-k="all" class="on">All</button><button data-k="debtors">Customers</button><button data-k="creditors">Suppliers</button></div></div>
      <div><label class="f">Send as</label><div class="seg" id="lkind"><button data-k="ledger" class="on">Statement</button><button data-k="confirmation">Confirmation of accounts</button></div></div>
      <div class="f1" style="max-width:160px"><label class="f">From</label><input type="date" id="lf"></div><div class="f1" style="max-width:160px"><label class="f">To</label><input type="date" id="lt"></div></div>
      <p class="hint" id="lhint">Leave dates empty to use the current financial year in Tally.</p></div>
    <div class="card p0" style="margin-top:16px"><div id="llist" style="padding:18px">${loading()}</div></div><div id="lbulk"></div>`;
  let data = []; let grp = 'all'; let kind = 'ledger';
  const HINT = { ledger: 'Leave dates empty to use the current financial year in Tally.',
    confirmation: 'Confirmation of accounts: a balance confirmation letter as on the <b>To</b> date (e.g. 31 March for year-end), with a reply slip and the ledger account. The party replies <b>Confirmed</b> or sends their statement. Tip: filter by group, select all, send.' };
  try { data = await api('/tally/parties'); } catch (e) { $('#llist').innerHTML = empty('alert', 'Could not load ledgers from Tally', esc(e.message)); return; }
  const range = () => ({ from: $('#lf').value, to: $('#lt').value });
  const draw = () => {
    const q = $('#lq').value.toLowerCase();
    const list = data.filter((l) => l.name.toLowerCase().includes(q) && (grp === 'all' || new RegExp(grp, 'i').test(l.primaryGroup || l.group))).slice(0, 300);
    if (!list.length) { $('#llist').innerHTML = empty('book', 'No parties found'); bulkBar($('#lbulk'), 0); return; }
    $('#llist').style.padding = '0';
    $('#llist').innerHTML = `<div class="tbl-wrap"><table class="tbl"><thead><tr><th style="width:36px"><input type="checkbox" data-all></th><th>Party</th><th>Group</th><th>WhatsApp no.</th><th class="right">Closing balance</th><th>Last sent</th><th></th></tr></thead><tbody>
      ${list.map((l) => `<tr><td><input type="checkbox" data-sel="${esc(l.name)}"></td><td><div style="display:flex;gap:10px;align-items:center">${avatar(l.name, 30)}<b>${esc(l.name)}</b></div></td><td class="mut">${esc(l.group)}</td>
        <td>${l.phone ? '+' + esc(l.phone) : '<span class="mut">—</span>'}</td><td class="amt">${inr(Math.abs(l.closingBalance))} <span class="mut">${l.closingBalance < 0 ? 'Dr' : 'Cr'}</span></td>
        <td>${(kind === 'confirmation' ? l.confirmSent : l.sent) ? statusPill((kind === 'confirmation' ? l.confirmSent : l.sent).status) + `<div class="mut" style="font-size:11px">${ago((kind === 'confirmation' ? l.confirmSent : l.sent).at)}</div>` : '<span class="mut">—</span>'}</td>
        <td class="right nowrap"><button class="ghost sm" data-pv="${esc(l.name)}">${ic('eye')}</button> <button class="sm" data-send="${esc(l.name)}">${ic('send')} Send</button></td></tr>`).join('')}</tbody></table></div>`;
    $$('[data-send]').forEach((b) => (b.onclick = () => openSend({ docType: kind, ledger: b.dataset.send, ...range() })));
    $$('[data-pv]').forEach((b) => (b.onclick = () => previewPdf({ docType: kind, ledger: b.dataset.pv, ...range() })));
    const what = kind === 'confirmation' ? 'confirmation' : 'statement';
    selectable($('#llist'), (sel) => bulkBar($('#lbulk'), sel.length, `Send ${sel.length} ${what}${sel.length > 1 ? 's' : ''}`, () => bulkSend(sel.map((n) => ({ label: n, req: { docType: kind, ledger: n, ...range() } })))));
  };
  $('#lq').oninput = draw;
  $$('#lkind button').forEach((b) => (b.onclick = () => { $$('#lkind button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); kind = b.dataset.k; $('#lhint').innerHTML = HINT[kind]; draw(); }));
  $$('#lg button').forEach((b) => (b.onclick = () => { $$('#lg button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); grp = b.dataset.k; draw(); }));
  draw();
}

function tabReports() {
  const card = (k, title, desc, icon, from) => `<div class="card"><div class="auto-card"><div class="ic">${ic(icon)}</div><div class="grow"><h3>${title}</h3><p class="mut" style="margin:0">${desc}</p>
    <div class="row" style="margin-top:6px">${from ? `<div class="f1"><label class="f">From</label><input type="date" id="${k}f"></div>` : ''}<div class="f1"><label class="f">${from ? 'To' : 'As on'}</label><input type="date" id="${k}t" value="${isoToday()}"></div></div>
    <label class="f">Send to (WhatsApp number)</label><input id="${k}p" placeholder="Mobile with country code, e.g. 919876543210">
    <div class="row" style="margin-top:14px"><button class="sec" data-pv="${k}">${ic('eye')} Preview</button><button data-go="${k}">${ic('send')} Send on WhatsApp</button></div></div></div></div>`;
  $('#pane').innerHTML = `<div class="grid g2">${card('balance-sheet', 'Balance Sheet', 'Assets & liabilities as on a date. Great for your CA, partners or bank.', 'chart', false)}${card('profit-loss', 'Profit & Loss', 'Income, expenses and net profit for a period.', 'rupee', true)}</div>`;
  const req = (k) => ({ docType: k, from: $(`#${k}f`)?.value || '', to: $(`#${k}t`).value, phone: $(`#${k}p`).value });
  $$('[data-pv]').forEach((b) => (b.onclick = () => previewPdf(req(b.dataset.pv), () => openSend(req(b.dataset.pv)))));
  $$('[data-go]').forEach((b) => (b.onclick = () => openSend(req(b.dataset.go))));
}

/** Preview a document (fresh from Tally) inside the page; onSend adds a "Send on WhatsApp" button */
async function previewPdf(req, onSend) {
  let url;
  const m = modal({ title: 'Preview', wide: true, onClose: () => url && URL.revokeObjectURL(url),
    body: `<div id="pvBox" style="height:72vh;display:flex;align-items:center;justify-content:center" class="mut">Fetching from Tally and preparing the PDF…</div>`,
    foot: `<a class="btn sec" id="pvOpen" target="_blank" style="display:none">${ic('eye')} Open in new tab</a>${onSend ? `<button id="pvSend">${ic('send')} Send on WhatsApp</button>` : ''}` });
  try {
    const blob = await api('/documents/preview?' + new URLSearchParams(Object.entries(req).filter(([, v]) => v !== '' && v !== undefined)));
    url = URL.createObjectURL(blob);
    $('#pvBox', m.el).innerHTML = `<iframe title="PDF preview" src="${url}#view=FitH" style="width:100%;height:100%;border:1px solid var(--bd);border-radius:8px;background:#fff"></iframe>`;
    const o = $('#pvOpen', m.el); o.href = url; o.style.display = '';
  } catch (e) { $('#pvBox', m.el).innerHTML = `<div style="color:var(--red)">${esc(e.message)}</div>`; }
  $('#pvSend', m.el)?.addEventListener('click', () => { m.close(); onSend(); });
}

/** Send dialog with WhatsApp-style live preview */
async function openSend(req, onDone) {
  const m = modal({ title: `${ic('send')} Send on WhatsApp`, wide: true, body: loading(6) });
  const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v !== undefined && v !== null));
  try {
    const d = await api('/documents/draft?' + new URLSearchParams(clean(req)));
    const hasPay = ['voucher', 'ledger', 'reminder'].includes(req.docType);
    const isRem = req.docType === 'reminder';
    $('.modal-b', m.el).innerHTML = `<div class="grid g2" style="gap:20px">
      <div><div style="display:flex;gap:10px;align-items:center;padding:12px;border:1px solid var(--bd);border-radius:10px">${ic('file')}<div class="grow"><b>${esc(d.fileName)}</b><div class="mut" style="font-size:12.5px">${esc(d.party || '')}</div></div><button class="ghost sm" id="sprev">${ic('eye')} View</button></div>
        <label class="f">WhatsApp number</label><input id="sp" value="${esc(req.phone || d.phone)}" placeholder="919876543210">
        <div class="hint">${d.phone ? 'From the party ledger in Tally.' : 'Not found in Tally. It will be remembered for next time.'} Include the country code (91 for India).</div>
        <label class="f">Also send to <span class="mut" style="font-weight:400">(optional)</span></label><input id="sx" value="${esc((d.extraPhones || []).join(', '))}" placeholder="9876543210, 9812345678">
        <label style="display:flex;gap:8px;align-items:center;margin-top:6px;font-size:13px"><input type="checkbox" id="sxs" ${d.extraPhones?.length ? 'checked' : ''}> Always send this party's documents to these numbers too</label>
        <label class="f">Message</label><textarea id="sm" rows="10">${esc(d.text)}</textarea>
        <div class="hint">Formatting: *bold*  _italic_  ~strike~</div>
        ${hasPay ? `<label style="display:flex;gap:8px;align-items:center;margin-top:12px"><input type="checkbox" id="spay" checked> Include payment link & UPI QR</label>` : ''}
        ${isRem ? `<label style="display:flex;gap:8px;align-items:center;margin-top:8px"><input type="checkbox" id="satt" ${appSettings.automation?.reminderAttachStatement !== false ? 'checked' : ''}> Attach ${appSettings.automation?.reminderPdf === 'statement' ? 'ledger statement' : 'reminder letter'} PDF</label>` : ''}
      </div><div><label class="f" style="margin-top:0">Preview</label><div class="wa-prev" id="wprev"></div></div></div>`;
    $('.modal', m.el).insertAdjacentHTML('beforeend', `<div class="modal-f"><span class="grow"></span><button class="sec" data-c>Cancel</button><button id="sgo">${ic('send')} Send</button></div>`);
    const attach = () => !isRem || $('#satt')?.checked;
    const paint = () => {
      $('#wprev').innerHTML = `<div class="bub out">${attach() ? `<div class="doc"><div class="pdf">PDF</div><div><b style="font-size:13px">${esc(d.fileName)}</b><div class="mut" style="font-size:11px">PDF document</div></div></div>` : ''}${waFmt($('#sm').value)}<div class="meta">${timeOf(new Date().toISOString())} ✓✓</div></div>`;
    };
    $('#sm').oninput = paint; $('#satt') && ($('#satt').onchange = paint); paint();
    const payload = () => ({ ...req, phone: $('#sp').value.replace(/[^0-9]/g, ''), message: $('#sm').value, extraPhones: $('#sx').value, saveExtra: $('#sxs').checked, replaceExtra: true, skipSavedExtra: true, includePayment: $('#spay') ? $('#spay').checked : false, ...(isRem ? { attachStatement: $('#satt').checked } : {}) });
    $('#sprev').onclick = () => { const p = payload(); previewPdf({ ...req, includePayment: p.includePayment }); };
    $('[data-c]', m.el).onclick = () => m.close();
    $('#sgo').onclick = async (e) => {
      const p = payload(); if (!p.phone) return toast('Enter a WhatsApp number', 'err');
      e.currentTarget.disabled = true; e.currentTarget.innerHTML = '<span class="spin"></span> Sending…';
      try { const r = await api('/share', { method: 'POST', body: p }); toast(`Sent to ${d.party || '+' + p.phone}${r.extraSent ? ` and ${r.extraSent} more number(s)` : ''}${r.extraFailed?.length ? ` (${r.extraFailed.length} failed)` : ''}`, r.extraFailed?.length ? 'err' : 'ok'); m.close(); refreshBadges(); onDone && onDone(); }
      catch (err) { toast(err.message, 'err'); $('#sgo').disabled = false; $('#sgo').innerHTML = `${ic('send')} Send`; }
    };
  } catch (e) { $('.modal-b', m.el).innerHTML = empty('alert', 'Could not prepare document', esc(e.message)); }
}

/** Sequential bulk send with a live progress list */
async function bulkSend(items, onDone) {
  if (!items.length) return;
  if (!await confirmBox(`Send ${items.length} message${items.length > 1 ? 's' : ''}?`, 'Each recipient gets their own document and message from your templates.', 'Send all')) return;
  const m = modal({ title: 'Sending…', body: `<div class="progress"><div id="bp" style="width:0"></div></div><p class="mut" id="bt">Starting…</p><div id="bl" style="max-height:340px;overflow:auto"></div>`, foot: '<button class="sec" data-stop>Stop</button>' });
  let stop = false, ok = 0, fail = 0; $('[data-stop]', m.el).onclick = () => { stop = true; };
  $('#bl').innerHTML = items.map((it, i) => `<div class="list-item" id="bi${i}"><span class="mut">🕓</span><span class="grow">${esc(it.label)}</span><span class="mut" style="font-size:12px">Waiting</span></div>`).join('');
  for (let i = 0; i < items.length && !stop; i++) {
    const row = $('#bi' + i); row.firstElementChild.innerHTML = '<span class="spin" style="color:var(--brand)"></span>';
    try { await api('/share', { method: 'POST', body: items[i].req }); ok++; row.firstElementChild.innerHTML = '✅'; row.lastElementChild.textContent = 'Sent'; }
    catch (e) { fail++; row.firstElementChild.innerHTML = '⚠️'; row.lastElementChild.innerHTML = `<span style="color:var(--red)">${esc(e.message)}</span>`; }
    $('#bp').style.width = ((i + 1) / items.length * 100) + '%'; $('#bt').textContent = `${i + 1} of ${items.length} · ${ok} sent · ${fail} failed`;
    if (i < items.length - 1) await sleep(1500); // gentle pacing protects your number
  }
  $('h3', m.el).textContent = stop ? 'Stopped' : 'Done'; $('[data-stop]', m.el).textContent = 'Close'; $('[data-stop]', m.el).onclick = () => m.close();
  toast(`${ok} sent${fail ? `, ${fail} failed` : ''}`, fail ? 'err' : 'ok'); refreshBadges(); onDone && onDone();
}

/* ---------- Inbox ---------- */
const ib = { filter: 'all', status: 'open', q: '', label: '', account: '', current: null, convs: [], convLimit: 500, msgLimit: 500 };
async function pageInbox(params) {
  $('#main').innerHTML = `<div class="inbox" id="ibx"><div class="clist">
      <div style="padding:12px;display:grid;gap:8px;border-bottom:1px solid var(--bd)">
        <div style="display:flex;gap:8px"><div style="position:relative;flex:1"><input id="cq" placeholder="Search name, number, ledger" style="padding-left:32px"><span style="position:absolute;left:9px;top:9px;color:var(--mut)">${ic('search')}</span></div>
          <button class="sec" id="newchat" title="New chat">${ic('plus')}</button></div>
        <div style="display:flex;gap:8px"><div class="seg grow" id="cf">${[['all', 'All'], ['mine', 'Mine'], ['unassigned', 'Unassigned']].map(([k, l]) => `<button data-k="${k}" class="${k === ib.filter ? 'on' : ''}" style="flex:1">${l}</button>`).join('')}</div>
          <select id="cs" style="width:96px;padding:5px 8px"><option value="open">Open</option><option value="closed">Closed</option><option value="all">All</option></select></div>
 ${waAccounts.length > 1 ? `<select id="cacc" style="padding:5px 8px"><option value="">All WhatsApp numbers</option>${waAccounts.map((a) => `<option value="${a.id}" ${String(a.id) === String(ib.account) ? 'selected' : ''}>📱 ${esc(a.name)}</option>`).join('')}</select>` : ''}
        ${(appSettings.labels || []).length ? `<select id="clb" style="padding:5px 8px"><option value="">All labels</option>${appSettings.labels.map((l) => `<option ${l === ib.label ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>` : ''}</div>
      <div class="items" id="convs">${loading(6)}</div></div>
    <div class="chat" id="chat"><div class="msgs" style="display:grid;place-items:center">${empty('inbox', 'Select a conversation', 'Customer replies to your invoices and reminders appear here.')}</div></div>
    <div class="profile hidden" id="prof"></div></div>`;
  $('#cs').value = ib.status;
  $$('#cf button').forEach((b) => (b.onclick = () => { $$('#cf button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); ib.filter = b.dataset.k; loadConvs(); }));
  $('#cs').onchange = () => { ib.status = $('#cs').value; loadConvs(); };
  $('#clb')?.addEventListener('change', () => { ib.label = $('#clb').value; loadConvs(); });
  $('#cacc')?.addEventListener('change', () => { ib.account = $('#cacc').value; loadConvs(); });
  let t; $('#cq').oninput = () => { clearTimeout(t); t = setTimeout(() => { ib.q = $('#cq').value; loadConvs(); }, 250); };
  $('#newchat').onclick = newChat;
  window.onMessage = (msg) => { loadConvs(); if (ib.current === msg.conversation_id) { appendMsg(msg); if (msg.direction === 'in') api(`/conversations/${msg.conversation_id}/messages`).catch(() => {}); } };
  window.onConversation = loadConvs;
  await loadConvs();
  const ledger = params.get('ledger');
  if (ledger) {
    const r = await api('/conversations/by-ledger?ledger=' + encodeURIComponent(ledger));
    if (r.id) { ib.status = 'all'; $('#cs').value = 'all'; await loadConvs(); openConv(r.id); }
    else { const p = await promptBox(`WhatsApp number for ${ledger}`, 'No mobile number in Tally for this ledger. Enter one (with country code):', '91'); if (p) { const c = await api('/conversations/start', { method: 'POST', body: { phone: p, name: ledger, ledger } }); await loadConvs(); openConv(c.id); } }
  } else if (ib.current) openConv(ib.current);
}
async function newChat() {
  const nums = waAccounts.filter((a) => a.state?.status === 'connected' || a.is_default);
  const m = modal({ title: 'New conversation', body: `${waAccounts.length > 1 ? `<label class="f">Send from</label><select id="nca">${waAccounts.map((a) => `<option value="${a.id}" ${String(a.id) === String(ib.account || (nums[0] || {}).id) ? 'selected' : ''}>📱 ${esc(a.name)}${a.state?.status === 'connected' ? '' : ' (not connected)'}</option>`).join('')}</select>` : ''}<label class="f">WhatsApp number</label><input id="ncp" placeholder="919876543210"><label class="f">Name (optional)</label><input id="ncn" placeholder="Customer name">
    <label class="f">Link to Tally ledger (optional)</label><input id="ncl" placeholder="Exact ledger name" list="ncll"><datalist id="ncll"></datalist>`, foot: '<button class="sec" data-c>Cancel</button><button data-ok>Start chat</button>' });
  api('/tally/parties').then((ls) => { $('#ncll').innerHTML = ls.map((l) => `<option value="${esc(l.name)}">`).join(''); $('#ncl').oninput = () => { const l = ls.find((x) => x.name === $('#ncl').value); if (l?.phone && !$('#ncp').value) $('#ncp').value = l.phone; if (l && !$('#ncn').value) $('#ncn').value = l.name; }; }).catch(() => {});
  $('[data-c]', m.el).onclick = () => m.close();
  $('[data-ok]', m.el).onclick = async () => { try { const c = await api('/conversations/start', { method: 'POST', body: { phone: $('#ncp').value, name: $('#ncn').value, ledger: $('#ncl').value, accountId: $('#nca') ? Number($('#nca').value) : undefined } }); m.close(); await loadConvs(); openConv(c.id); } catch (e) { toast(e.message, 'err'); } };
}
async function loadConvs() {
  const el = $('#convs'); if (!el) return;
  ib.convs = await api(`/conversations?filter=${ib.filter}&status=${ib.status}&q=${encodeURIComponent(ib.q)}&label=${encodeURIComponent(ib.label || '')}&account=${encodeURIComponent(ib.account || '')}&limit=${ib.convLimit}`);
  el.innerHTML = ib.convs.map((c) => { const name = convName(c); return `<div class="citem ${c.id === ib.current ? 'on' : ''}" data-id="${c.id}">${c.is_group ? groupAv(42) : avatar(name, 42)}<div class="b">
    <div class="t"><b>${c.is_group ? '👥 ' : ''}${esc(name)}</b><span class="mut" style="font-size:11.5px;${c.unread ? 'color:var(--brand-d);font-weight:700' : ''}">${ago(c.last_at)}</span></div>
    <div class="t"><small style="flex:1">${esc(c.last_message || '')}</small>${c.unread ? `<span class="badge">${c.unread}</span>` : ''}</div>
    <small>${waAccounts.length > 1 ? `<span class="numtag">📱 ${esc(c.account_name || '')}</span> ` : ''}${c.assignee ? '👤 ' + esc(c.assignee) : '<span style="color:var(--amber)">Unassigned</span>'}${c.ledger ? ' · 📒 ' + esc(c.ledger) : ''}${c.opted_out ? ' · <span style="color:var(--red)">opted out</span>' : ''}</small>${c.labels ? `<div style="margin-top:3px">${labelChips(c.labels)}</div>` : ''}</div></div>`; }).join('')
    || empty('inbox', 'No conversations', ib.filter === 'mine' ? 'Nothing assigned to you.' : 'Send a document or start a new chat.');
  if (ib.convs.length >= ib.convLimit) { el.insertAdjacentHTML('beforeend', `<div style="padding:12px;text-align:center"><button class="sec sm" id="moreConvs">Show more chats</button></div>`); $('#moreConvs').onclick = () => { ib.convLimit += 500; loadConvs(); }; }
  $$('.citem', el).forEach((d) => (d.onclick = () => openConv(Number(d.dataset.id))));
}
// WhatsApp hides some people's numbers behind its own id (jid "...@lid"): that id is not a phone number
const hiddenNo = (c) => /@lid$/.test(c?.jid || '') && (!c.phone || String(c.jid).startsWith(c.phone + '@'));
const phoneText = (c) => (hiddenNo(c) ? 'Hidden number' : '+' + (c?.phone || ''));
const convName = (c) => c.name || c.ledger || (c.is_group ? 'WhatsApp group' : phoneText(c));
const groupAv = (size) => `<div class="av" style="background:#64748b;width:${size}px;height:${size}px;font-size:${size * 0.45}px">👥</div>`;
const authorColor = (n) => COLORS[[...String(n)].reduce((a, ch) => a + ch.charCodeAt(0), 0) % COLORS.length];
let lastDay = '';
// the chat's newest ib.msgLimit messages; "Load earlier messages" on top fetches more, back to the start of the chat
async function showMsgs(id, keepPlace) {
  const box = $('#msgs'); if (!box) return;
  const list = await api(`/conversations/${id}/messages?limit=${ib.msgLimit}`); if (ib.current !== id) return;
  const fromEnd = box.scrollHeight - box.scrollTop;
  box.innerHTML = ''; lastDay = '';
  if (list.length >= ib.msgLimit) box.insertAdjacentHTML('beforeend', `<div style="text-align:center;margin:6px 0 10px"><button class="sec sm" id="olderMsgs">Load earlier messages</button></div>`);
  list.forEach(appendMsg);
  if (keepPlace) box.scrollTop = box.scrollHeight - fromEnd;
  $('#olderMsgs')?.addEventListener('click', (e) => { e.currentTarget.disabled = true; ib.msgLimit += 1000; showMsgs(id, true); });
}
function appendMsg(m) {
  const box = $('#msgs'); if (!box) return;
  const was = box.querySelector(`[data-mid="${m.id}"]`); // already shown: redraw it in place (deleted / edited on WhatsApp)
  const d = parseTs(m.created_at) || new Date(); const day = d.toDateString();
  if (!was && day !== lastDay) { lastDay = day; const isToday = day === new Date().toDateString(); box.insertAdjacentHTML('beforeend', `<div class="day"><span>${isToday ? 'Today' : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}</span></div>`); }
  const div = document.createElement('div'); div.className = 'bub ' + (m.direction === 'out' ? 'out' : ''); div.dataset.mid = m.id;
  const fromPhone = m.direction === 'out' && m.meta && m.meta.includes('"source":"phone"');
  let src = ''; try { src = JSON.parse(m.meta || 'null') || {}; } catch { src = {}; }
  // who sent it: a team member (dashboard), Tally, the phone itself, a campaign, or the connector's automation
  const who = m.direction !== 'out' ? '' : m.sender ? `👤 ${esc(m.sender)}${src.source === 'tally' ? ' via Tally' : ''}` : fromPhone ? '📱 from phone'
    : src.source === 'tally' ? `🧾 from Tally${src.tallyUser ? ' · ' + esc(src.tallyUser) : ''}` : src.campaign ? '📣 campaign' : m.meta ? '⚡ auto' : '';
  let wa = {}; try { wa = JSON.parse(m.meta || '{}') || {}; } catch {}
  const edits = Array.isArray(wa.editsOnWa) ? wa.editsOnWa : [];
  const waNote = (wa.deletedOnWa ? `<div class="wanote">🚫 Deleted on WhatsApp ${m.direction === 'out' ? (wa.deletedOnWa.by === 'phone' ? 'from the phone' : '') : 'by the sender'} · ${timeOf(wa.deletedOnWa.at)} · kept here</div>` : '')
    + (edits.length ? `<div class="wanote">✏️ Edited on WhatsApp · ${timeOf(edits[edits.length - 1].at)}<div>${waFmt(edits[edits.length - 1].text)}</div></div>` : '');
  if (wa.deletedOnWa || edits.length) div.classList.add('wachg');
  div.innerHTML = `${m.author && m.direction !== 'out' ? `<div class="author" style="color:${authorColor(m.author)}">${esc(m.author)}</div>` : ''}${m.kind === 'document' ? `<div class="doc"><div class="pdf">PDF</div><div><b style="font-size:13px">${esc(m.file_name)}</b><div class="mut" style="font-size:11px">${esc(docLabel(m.doc_type))}</div></div></div>` : ''}${m.kind === 'image' ? '📷 ' : ''}${waFmt(m.body)}${waNote}
    <div class="meta">${who ? who + ' · ' : ''}${timeOf(m.created_at)} <span class="st">${m.direction === 'out' ? tick(m.status) : ''}</span></div>`;
  if (was) { was.replaceWith(div); return; }
  box.appendChild(div); box.scrollTop = box.scrollHeight;
}
async function openConv(id) {
  ib.current = id; $('#ibx')?.classList.add('open'); $$('.citem').forEach((x) => x.classList.toggle('on', Number(x.dataset.id) === id));
  let c = ib.convs.find((x) => x.id === id);
  if (!c) { c = (await api(`/conversations?filter=all&status=all&id=${id}`)).find((x) => x.id === id); } if (!c) return;
  const name = convName(c);
  const sub = (c.is_group ? 'WhatsApp group' : esc(phoneText(c))) + (waAccounts.length > 1 ? ` · 📱 ${esc(c.account_name || '')}` : '');
  $('#chat').innerHTML = `<div class="hd"><button class="ghost menu-btn" id="back">←</button>${c.is_group ? groupAv(38) : avatar(name, 38)}<div class="grow" style="min-width:0"><b style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(name)}</b><div class="mut" style="font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${sub}</div></div>
      <select id="asg" style="width:150px;padding:6px 8px" title="Assign to"><option value="">Unassigned</option>${users.filter((u) => u.active).map((u) => `<option value="${u.id}" ${u.id === c.assigned_to ? 'selected' : ''}>👤 ${esc(u.name)}</option>`).join('')}</select>
      <button class="ghost" id="lblBtn" title="Labels">${ic('tag')}</button><button class="sec sm" id="cls">${c.status === 'open' ? `${ic('check')} Close` : 'Reopen'}</button>${c.is_group ? '' : `<button class="ghost" id="profBtn" title="Customer details">${ic('user')}</button>`}</div>
    ${c.tally_only ? `<div class="hint" style="margin:0;border-radius:0;text-align:center">${ic('book')} You see what was sent from Tally on this number, the customer's replies to it, and your own messages. The admin chose this.</div>` : ''}
    <div class="msgs" id="msgs"></div>
    <div class="compose"><button class="ghost" id="qrBtn" title="Quick replies">${ic('zap')}</button>${c.is_group ? '' : `<button class="ghost" id="attBtn" title="Send from Tally">${ic('paperclip')}</button>`}
      <textarea id="txt" rows="1" placeholder="Type a message"></textarea><button id="snd">${ic('send')}</button></div>`;
  $('#back').onclick = () => $('#ibx').classList.remove('open');
  $('#asg').onchange = async () => { await api(`/conversations/${id}/assign`, { method: 'POST', body: { userId: Number($('#asg').value) || null } }); toast('Conversation assigned', 'ok'); loadConvs(); };
  $('#cls').onclick = async () => { await api(`/conversations/${id}/status`, { method: 'POST', body: { status: c.status === 'open' ? 'closed' : 'open' } }); toast(c.status === 'open' ? 'Conversation closed' : 'Reopened', 'ok'); c.status = c.status === 'open' ? 'closed' : 'open'; await loadConvs(); openConv(id); };
  $('#lblBtn').onclick = () => labelMenu($('#lblBtn'), c, loadConvs);
  $('#profBtn')?.addEventListener('click', () => { $('#prof').classList.toggle('hidden'); $('#prof').classList.toggle('show'); });
  const txt = $('#txt'); txt.oninput = () => { txt.style.height = 'auto'; txt.style.height = Math.min(140, txt.scrollHeight) + 'px'; };
  const sendTxt = async () => { const text = txt.value.trim(); if (!text) return; txt.value = ''; txt.style.height = 'auto';
    try { await api('/messages/send', { method: 'POST', body: { conversationId: id, text } }); } catch (e) { toast(e.message, 'err'); txt.value = text; } };
  $('#snd').onclick = sendTxt; txt.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendTxt(); } };
  $('#qrBtn').onclick = async () => { const tpls = await api('/msg-templates').catch(() => []); const vars = { party: c.ledger || c.name || '', business: appSettings.business?.name || '', phone: '+' + c.phone };
    const p = popover($('#qrBtn'), `<div style="padding:10px 14px;font-weight:700;border-bottom:1px solid var(--bd)">Quick replies</div>` + (appSettings.quickReplies || []).map((q, i) => `<div class="it" data-q="${i}">${esc(q)}</div>`).join('')
      + (tpls.length ? `<div style="padding:8px 14px;font-weight:700;border-top:1px solid var(--bd)">Templates</div>` + tpls.map((t) => `<div class="it" data-t="${t.id}"><b>${esc(t.name)}</b></div>`).join('') : '') + `<div class="it mut" data-edit>${ic('settings')} Manage quick replies</div>`);
    $$('[data-q]', p).forEach((x) => (x.onclick = () => { txt.value = appSettings.quickReplies[x.dataset.q]; txt.focus(); txt.oninput(); p.remove(); }));
    $$('[data-t]', p).forEach((x) => (x.onclick = () => { txt.value = fillTpl(tpls.find((t) => t.id === Number(x.dataset.t)).body, vars); txt.focus(); txt.oninput(); p.remove(); }));
    $('[data-edit]', p).onclick = () => { p.remove(); location.hash = 'settings?tab=quick'; }; };
  if ($('#attBtn')) $('#attBtn').onclick = () => tallyMenu(c, id);
  ib.msgLimit = 500; await showMsgs(id);
  loadConvs(); refreshBadges();
  if (c.is_group) { $('#prof').classList.add('hidden'); $('#prof').innerHTML = ''; } else loadProfile(id, c);
}
function tallyMenu(c, id) {
  const p = popover($('#attBtn'), `<div style="padding:10px 14px;font-weight:700;border-bottom:1px solid var(--bd)">Send from Tally</div>
    <div class="it" data-a="ledger">${ic('book')} Ledger statement</div><div class="it" data-a="reminder">${ic('rupee')} Payment reminder</div><div class="it" data-a="voucher">${ic('file')} Invoice / voucher…</div>`);
  $$('[data-a]', p).forEach((x) => (x.onclick = async () => {
    p.remove();
    const ledger = c.ledger || await pickLedger(id);
    if (!ledger) return;
    if (x.dataset.a === 'voucher') return pickVoucher(ledger, c.phone, id);
    openSend({ docType: x.dataset.a, ledger, phone: c.phone }, () => openConv(id));
  }));
}
async function pickLedger(convId) {
  const ls = await api('/tally/parties').catch(() => []);
  return new Promise((resolve) => {
    const m = modal({ title: 'Link this chat to a Tally ledger', body: `<input id="plq" placeholder="Search ledger…"><div id="pll" style="max-height:340px;overflow:auto;margin-top:8px"></div>`, onClose: () => resolve(null) });
    const draw = () => { const q = $('#plq').value.toLowerCase(); $('#pll').innerHTML = ls.filter((l) => l.name.toLowerCase().includes(q)).slice(0, 80).map((l) => `<div class="list-item" style="cursor:pointer" data-l="${esc(l.name)}">${avatar(l.name, 28)}<span class="grow">${esc(l.name)}</span><span class="mut">${esc(l.group)}</span></div>`).join('') || '<p class="mut">No ledgers</p>';
      $$('[data-l]', m.el).forEach((x) => (x.onclick = async () => { await api(`/conversations/${convId}/link`, { method: 'POST', body: { ledger: x.dataset.l } }); toast('Linked to ' + x.dataset.l, 'ok'); resolve(x.dataset.l); m.el.remove(); loadConvs(); loadProfile(convId); })); };
    $('#plq').oninput = draw; draw(); $('#plq').focus();
  });
}
async function pickVoucher(ledger, phone, convId) {
  const m = modal({ title: `Vouchers of ${esc(ledger)}`, body: loading(4) });
  const vs = await api('/tally/vouchers?party=' + encodeURIComponent(ledger)).catch((e) => { $('.modal-b', m.el).innerHTML = esc(e.message); return null; });
  if (!vs) return;
  $('.modal-b', m.el).innerHTML = vs.length ? vs.slice(0, 50).map((v) => `<div class="list-item"><div class="grow"><b>${esc(v.number)}</b> <span class="mut">${esc(v.type)} · ${fmtDate(v.date)}</span></div><b>${inr(v.total)}</b><button class="sm" data-n="${esc(v.number)}" data-t="${esc(v.type)}">Send</button></div>`).join('') : empty('file', 'No vouchers for this party');
  $$('[data-n]', m.el).forEach((b) => (b.onclick = () => { m.close(); openSend({ docType: 'voucher', number: b.dataset.n, voucherType: b.dataset.t, phone }, () => openConv(convId)); }));
}
async function loadProfile(id, c) {
  const el = $('#prof'); if (!el) return;
  el.innerHTML = loading(6);
  if (window.innerWidth > 1200) el.classList.remove('hidden');
  const p = await api(`/conversations/${id}/profile`).catch((e) => ({ error: e.message }));
  if (p.error) { el.innerHTML = `<p class="mut">${esc(p.error)}</p>`; return; }
  const name = p.contact.name || p.contact.ledger || phoneText(p.contact);
  const bal = p.ledger?.closingBalance;
  el.innerHTML = `<div style="text-align:center"><div style="display:flex;justify-content:center;margin-bottom:8px">${avatar(name, 64)}</div><h3>${esc(name)}</h3><div class="mut">${esc(phoneText(p.contact))}</div>
      ${hiddenNo(p.contact) ? `<div class="hint" style="margin:4px 0 0">WhatsApp hides this person's number.${p.ledger?.phone ? ` Tally ledger: <b>+${esc(p.ledger.phone)}</b>.` : ''}${isAdmin() ? ` <a href="#" id="setPh">Add the real number</a>` : ''}</div>` : ''}
      ${p.contact.ledger ? `<span class="pill ok" style="margin-top:6px">📒 ${esc(p.contact.ledger)}</span>` : `<button class="sec sm" id="linkL" style="margin-top:8px">${ic('link')} Link Tally ledger</button>`}</div>
    ${p.tallyError ? `<div class="sec"><span class="pill bad">Tally: ${esc(p.tallyError)}</span></div>` : ''}
    ${p.ledger ? `<div class="sec"><div class="mut" style="font-size:12px">Closing balance</div><div class="big-bal" style="color:${bal < 0 ? 'var(--red)' : 'var(--brand-d)'}">${inr(Math.abs(bal))} <span style="font-size:14px">${bal < 0 ? 'Dr' : 'Cr'}</span></div>
      <div class="mut" style="font-size:12px">${bal < 0 ? 'Receivable from party' : bal > 0 ? 'Payable to party' : 'Settled'}</div>
      ${p.ledger.gstin ? `<div class="kv"><span>GSTIN</span><b>${esc(p.ledger.gstin)}</b></div>` : ''}${p.ledger.group ? `<div class="kv"><span>Group</span><b>${esc(p.ledger.group)}</b></div>` : ''}
      <div class="grid g2" style="gap:8px;margin-top:10px"><button class="sec sm" data-act="ledger">${ic('book')} Statement</button><button class="sm" data-act="reminder" ${bal < 0 ? '' : 'disabled'}>${ic('rupee')} Remind</button></div></div>` : ''}
    ${p.outstanding?.bills?.length ? `<div class="sec"><b>Pending bills</b>${p.outstanding.bills.map((b) => `<div class="kv"><span>${esc(b.ref)} · ${fmtDate(b.date)}${b.overdueDays ? ` <span class="pill ${b.overdueDays > 30 ? 'bad' : 'warn'}">${b.overdueDays}d</span>` : ''}</span><b>${inr(b.amount)}</b></div>`).join('')}</div>` : ''}
    ${p.vouchers?.length ? `<div class="sec"><b>Recent vouchers</b>${p.vouchers.map((v) => `<div class="list-item" style="padding:7px 0"><div class="grow"><div style="font-weight:600;font-size:13px">${esc(v.number)}</div><div class="mut" style="font-size:11.5px">${esc(v.type)} · ${fmtDate(v.date)} · ${inr(v.total)}</div></div>
      ${v.sent ? `<span title="${esc(v.sent.status)}">${tick(v.sent.status) || '✓'}</span>` : ''}<button class="ghost sm" data-v="${esc(v.number)}" data-t="${esc(v.type)}" title="Send">${ic('send')}</button></div>`).join('')}</div>` : ''}
    <div class="sec"><div class="kv"><span>Messages</span><b>${p.stats.total}</b></div><div class="kv"><span>Documents sent</span><b>${p.stats.docs || 0}</b></div></div>`;
  $('#setPh')?.addEventListener('click', async (e) => {
    e.preventDefault();
    const ph = await promptBox('Real number of this chat', 'Mobile number with country code (WhatsApp hides it; ask the customer or take it from Tally)', p.ledger?.phone || '91', '919876543210');
    if (!ph) return;
    try { await api(`/conversations/${id}/phone`, { method: 'POST', body: { phone: ph } }); toast('Number saved', 'ok'); loadConvs(); loadProfile(id, c); } catch (err) { toast(err.message, 'err'); }
  });
  $('#linkL')?.addEventListener('click', () => pickLedger(id));
  $$('[data-act]', el).forEach((b) => (b.onclick = () => openSend({ docType: b.dataset.act, ledger: p.contact.ledger, phone: p.contact.phone }, () => openConv(id))));
  $$('[data-v]', el).forEach((b) => (b.onclick = () => openSend({ docType: 'voucher', number: b.dataset.v, voucherType: b.dataset.t, phone: p.contact.phone }, () => openConv(id))));
}

/* ---------- Sent History ---------- */
async function pageHistory() {
  $('#main').innerHTML = `<div class="card"><div class="row"><div class="f1"><label class="f">Search</label><input id="hq" placeholder="Party, number, voucher…"></div>
    <div class="f1" style="max-width:200px"><label class="f">Type</label><select id="ht"><option value="">All types</option><option value="voucher">Invoices / vouchers</option><option value="reminder">Payment reminders</option><option value="ledger">Ledger statements</option><option value="confirmation">Confirmation of accounts</option><option value="balance-sheet">Balance Sheet</option><option value="profit-loss">Profit & Loss</option><option value="text">Chat messages</option></select></div>
    <div class="f1" style="max-width:170px"><label class="f">Status</label><select id="hs"><option value="">Any status</option><option value="read">Read</option><option value="delivered">Delivered</option><option value="sent">Sent</option><option value="failed">Failed</option></select></div></div></div>
    <div class="card p0" style="margin-top:16px" id="hlist">${loading()}</div>`;
  const load = async () => {
    const rows = await api(`/history?q=${encodeURIComponent($('#hq').value)}&docType=${$('#ht').value}&status=${$('#hs').value}`);
    $('#hlist').innerHTML = rows.length ? `<div class="tbl-wrap" style="max-height:calc(100vh - 250px)"><table class="tbl"><thead><tr><th>When</th><th>Party</th><th>Documents</th><th>Status</th><th>By</th><th></th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td class="nowrap">${ago(r.created_at)}<div class="mut" style="font-size:11px">${parseTs(r.created_at)?.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</div></td>
        <td><b>${esc(r.party || '')}</b><div class="mut" style="font-size:12px">${esc(phoneText(r))}</div></td>
        <td>${r.doc_type ? `${ic('file')} <b>${esc(r.doc_type === 'voucher' && r.doc_vtype ? r.doc_vtype : docLabel(r.doc_type))}</b>${r.doc_ref && !['balance-sheet', 'profit-loss'].includes(r.doc_type) ? ' · ' + esc(r.doc_ref) : ''}` : `<span class="mut">${esc(r.body)}</span>`}</td>
        <td>${statusPill(r.status)}${r.status === 'failed' && r.error ? `<div style="color:var(--red);font-size:11.5px;max-width:260px;margin-top:3px">${esc(r.error)}</div>` : ''}</td><td>${r.sender ? esc(r.sender) : r.source === 'tally' ? '<span class="pill ok">Tally</span>' : r.can_resend ? '<span class="pill blue">⚡ Auto</span>' : '—'}</td>
        <td class="right nowrap"><button class="ghost sm" data-chat="${r.conversation_id}" title="Open chat">${ic('inbox')}</button>${r.can_resend ? ` <button class="sec sm" data-re="${r.id}">${ic('refresh')} Resend</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`
      : empty('history', 'Nothing here yet', 'Messages and documents you send will be listed with live delivery status.');
    $$('[data-chat]').forEach((b) => (b.onclick = () => { ib.current = Number(b.dataset.chat); ib.status = 'all'; location.hash = 'inbox'; }));
    $$('[data-re]').forEach((b) => (b.onclick = async () => { if (!await confirmBox('Resend this document?', 'It will be regenerated with the latest data from Tally and sent again.', 'Resend')) return;
      b.disabled = true; try { await api(`/history/${b.dataset.re}/resend`, { method: 'POST' }); toast('Resent', 'ok'); load(); } catch (e) { toast(e.message, 'err'); b.disabled = false; } }));
  };
  let t; $('#hq').oninput = () => { clearTimeout(t); t = setTimeout(load, 250); }; $('#ht').onchange = $('#hs').onchange = load;
  window.onStatus = () => { clearTimeout(t); t = setTimeout(load, 800); };
  load();
}

/* ---------- Campaigns (broadcasts) & message templates ---------- */
const CAMP_VARS = ['party', 'balance', 'due', 'group', 'phone', 'business'];
const campPill = (s) => ({ draft: '<span class="pill">Draft</span>', running: '<span class="pill blue">● Sending</span>', paused: '<span class="pill warn">Paused</span>', done: '<span class="pill ok">✓ Finished</span>', cancelled: '<span class="pill bad">Cancelled</span>' }[s] || `<span class="pill">${esc(s)}</span>`);
const campDone = (n) => n.sent + n.delivered + n.read;
function campBar(n) {
  const t = Math.max(1, n.total); const w = (x) => (100 * x / t).toFixed(1) + '%';
  return `<div class="progress" style="display:flex" title="${campDone(n)} of ${n.total} sent"><div style="width:${w(n.read)};background:#0b8fd6"></div><div style="width:${w(n.delivered)}"></div><div style="width:${w(n.sent)};background:var(--brand-l)"></div><div style="width:${w(n.failed)};background:var(--red)"></div></div>`;
}
async function pageCampaigns(params) {
  const tab = params.get('id') ? 'view' : params.get('tab') || 'list';
  const T = [['list', 'send', 'Campaigns'], ['new', 'plus', 'New campaign'], ['templates', 'file', 'Message templates']];
  $('#main').innerHTML = `<div class="tabs">${T.map(([k, i, l]) => `<a href="#campaigns?tab=${k}" class="${k === tab ? 'on' : ''}">${ic(i)}${l}</a>`).join('')}</div><div id="campOff"></div><div id="cpane">${loading()}</div>`;
  api('/limits').then((l) => { if (!l.campaigns && $('#campOff')) $('#campOff').innerHTML = `<div class="card" style="margin-bottom:12px;background:var(--amber-l);border:0">Campaigns are switched off, so nothing is broadcast. ${isAdmin() ? 'Turn them on in <a href="#automation">Automation › Sending limits</a>.' : 'Ask an administrator to turn them on.'}</div>`; }).catch(() => {});
  if (tab === 'view') return campView(Number(params.get('id')));
  if (tab === 'new') return campNew(params);
  if (tab === 'templates') return campTemplates();
  return campList();
}
async function campList() {
  const P = $('#cpane');
  const draw = async () => {
    const list = await api('/campaigns');
    P.innerHTML = list.length ? `<div class="card p0"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Campaign</th><th>Status</th><th>Recipients</th><th style="width:28%">Progress</th><th>Read</th><th>Failed</th><th></th></tr></thead><tbody>
      ${list.map((c) => `<tr><td><b>${esc(c.name)}</b><div class="mut" style="font-size:12px">${ago(c.created_at)}${c.created_by_name ? ' · ' + esc(c.created_by_name) : ''}</div></td><td>${campPill(c.status)}</td>
        <td>${c.counts.total}${c.counts.skipped ? ` <span class="mut" style="font-size:12px">(+${c.counts.skipped} skipped)</span>` : ''}</td>
        <td>${campBar(c.counts)}<div class="mut" style="font-size:11.5px;margin-top:3px">${campDone(c.counts)} of ${c.counts.total} sent${c.error && c.status === 'running' ? ' · ' + esc(c.error.slice(0, 60)) : ''}</div></td>
        <td>${c.counts.read}</td><td>${c.counts.failed ? `<span style="color:var(--red)">${c.counts.failed}</span>` : 0}</td>
        <td class="right"><a class="btn sec sm" href="#campaigns?id=${c.id}">Open</a></td></tr>`).join('')}</tbody></table></div></div>`
      : empty('send', 'No campaigns yet', 'Send one message to many customers at once: festival greetings, new price list, payment drive, holiday notice.', `<a class="btn" href="#campaigns?tab=new">${ic('plus')} New campaign</a>`);
  };
  await draw();
  let t; window.onStatus = () => { clearTimeout(t); t = setTimeout(() => page === 'campaigns' && $('#cpane') && draw(), 1500); };
}
async function campView(id) {
  const P = $('#cpane');
  const draw = async () => {
    const c = await api('/campaigns/' + id).catch((e) => ({ error: e.message }));
    if (!document.body.contains(P)) return null; // left the page
    if (c.error) { P.innerHTML = empty('alert', 'Campaign not found', esc(c.error)); return; }
    const n = c.counts; const a = c.audience || {};
    const who = [a.groups?.length ? 'Groups: ' + a.groups.join(', ') : '', a.parties?.length ? `${a.parties.length} chosen part${a.parties.length === 1 ? 'y' : 'ies'}` : '', a.balance === 'receivable' ? 'only parties who owe us' : a.balance === 'payable' ? 'only parties we owe' : '', Number(a.minAmount) ? 'balance at least ' + inr(a.minAmount) : '', a.phones ? 'extra numbers' : ''].filter(Boolean).join(' · ');
    const tile = (label, v, color = '') => `<div class="card"><div class="mut" style="font-size:12px">${label}</div><div style="font-size:24px;font-weight:700;${color}">${v}</div></div>`;
    P.innerHTML = `<div class="card"><div style="display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap"><div class="grow"><h3 style="margin:0">${esc(c.name)} ${campPill(c.status)}</h3>
        <div class="mut" style="font-size:12.5px;margin-top:4px">${esc(who || 'Audience')}${c.account_name && waAccounts.length > 1 ? ` · 📱 ${esc(c.account_name)}` : ''} · created ${ago(c.created_at)}${c.created_by_name ? ' by ' + esc(c.created_by_name) : ''}</div>
        ${c.error && ['running', 'paused'].includes(c.status) ? `<div class="pill warn" style="margin-top:8px;white-space:normal">${esc(c.error)}</div>` : ''}</div>
        ${isAdmin() ? `<div style="display:flex;gap:8px;flex-wrap:wrap">${c.status === 'draft' ? `<button id="cLaunch">${ic('send')} Send now</button>` : ''}${c.status === 'paused' ? `<button id="cLaunch">${ic('send')} Resume</button>` : ''}
          ${c.status === 'running' ? `<button class="sec" id="cPause">Pause</button>` : ''}${['draft', 'running', 'paused'].includes(c.status) ? `<button class="sec" id="cCancel">Cancel</button>` : ''}
          <button class="sec" id="cCsv">${ic('download')} Report (CSV)</button>${c.status !== 'running' ? `<button class="ghost" id="cDel" title="Delete">${ic('x')}</button>` : ''}</div>` : `<button class="sec" id="cCsv">${ic('download')} Report (CSV)</button>`}</div>
      <div style="margin-top:14px">${campBar(n)}</div></div>
      <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px;margin-top:12px">
        ${tile('Recipients', n.total)}${tile('Waiting', n.queued + n.sending)}${tile('Sent', n.sent)}${tile('Delivered', n.delivered, 'color:var(--brand-d)')}${tile('Read', n.read, 'color:#0b8fd6')}${tile('Failed', n.failed, n.failed ? 'color:var(--red)' : '')}${tile('Skipped', n.skipped, 'color:var(--mut)')}</div>
      <div class="grid g2" style="align-items:start;margin-top:12px">
        <div class="card p0"><div class="tbl-wrap" style="max-height:calc(100vh - 380px)"><table class="tbl"><thead><tr><th>Party</th><th>Number</th><th>Status</th><th></th></tr></thead><tbody>
          ${c.recipients.map((r) => `<tr><td>${esc(r.party || '—')}</td><td class="nowrap">${r.phone ? '+' + esc(r.phone) : '<span class="mut">—</span>'}</td>
            <td>${r.status === 'queued' ? '<span class="pill">Waiting</span>' : r.status === 'skipped' ? `<span class="pill" title="${esc(r.error || '')}">Skipped</span><div class="mut" style="font-size:11px">${esc(r.error || '')}</div>` : r.status === 'cancelled' ? '<span class="pill">Cancelled</span>' : statusPill(r.status === 'sending' ? 'pending' : r.status) + (r.error ? `<div class="mut" style="font-size:11px;color:var(--red)">${esc(r.error)}</div>` : '')}</td>
            <td class="right">${r.conversation_id ? `<button class="ghost sm" data-chat="${r.conversation_id}" title="Open chat">${ic('inbox')}</button>` : ''}</td></tr>`).join('')}</tbody></table></div></div>
        <div class="card"><h3>Message</h3><div class="bub out" style="max-width:100%;margin:0;white-space:pre-wrap">${c.media ? `<div class="doc"><div class="pdf">${c.media.mime === 'application/pdf' ? 'PDF' : 'IMG'}</div><div><b style="font-size:13px">${esc(c.media.name)}</b></div></div>` : ''}${waFmt(c.body)}</div>
          <p class="mut" style="font-size:12px">Words in {braces} are filled in for each party. Messages go one by one within your sending limits (Automation › Sending limits), so a big list takes a while: this protects your number.</p></div></div>`;
    $('#cLaunch')?.addEventListener('click', async () => { if (!await confirmBox(c.status === 'paused' ? 'Resume this campaign?' : `Send to ${n.queued} recipient${n.queued === 1 ? '' : 's'} now?`, 'Messages go out one by one in the background, within your sending limits. You can pause or cancel any time.', c.status === 'paused' ? 'Resume' : 'Send now')) return; try { await api(`/campaigns/${id}/launch`, { method: 'POST' }); toast('Campaign started', 'ok'); draw(); } catch (e) { toast(e.message, 'err'); } });
    $('#cPause')?.addEventListener('click', async () => { await api(`/campaigns/${id}/pause`, { method: 'POST' }); toast('Paused', 'ok'); draw(); });
    $('#cCancel')?.addEventListener('click', async () => { if (!await confirmBox('Cancel this campaign?', 'Messages not sent yet will not be sent. This cannot be resumed.', 'Cancel campaign', true)) return; await api(`/campaigns/${id}/cancel`, { method: 'POST' }); toast('Cancelled', 'ok'); draw(); });
    $('#cDel')?.addEventListener('click', async () => { if (!await confirmBox('Delete this campaign?', 'The campaign and its report are removed. Messages already sent stay in the inbox.', 'Delete', true)) return; try { await api(`/campaigns/${id}`, { method: 'DELETE' }); location.hash = 'campaigns'; } catch (e) { toast(e.message, 'err'); } });
    $('#cCsv').onclick = async () => { const b = await api(`/campaigns/${id}/report.csv`); const u = URL.createObjectURL(b); const l = document.createElement('a'); l.href = u; l.download = `campaign-${id}.csv`; l.click(); setTimeout(() => URL.revokeObjectURL(u), 2000); };
    $$('[data-chat]').forEach((b) => (b.onclick = () => { ib.current = Number(b.dataset.chat); ib.status = 'all'; location.hash = 'inbox'; }));
    return c;
  };
  const c = await draw();
  let t; window.onStatus = () => { clearTimeout(t); t = setTimeout(() => page === 'campaigns' && $('#cpane') && draw(), 1200); };
  // a running campaign also changes without status events (waiting, skipped): refresh while it runs
  const iv = setInterval(() => { if (page !== 'campaigns' || !$('#cpane') || !location.hash.includes('id=' + id)) return clearInterval(iv); if (c && ['running'].includes(c.status)) draw(); }, 8000);
}
async function campNew(params) {
  const P = $('#cpane');
  if (!isAdmin()) { P.innerHTML = empty('lock', 'Only administrators can send campaigns'); return; }
  const [groups, parties, tpls] = await Promise.all([api('/tally/groups').catch(() => []), api('/tally/parties').catch(() => []), api('/msg-templates').catch(() => [])]);
  if (!document.body.contains(P)) return; // left the page while it was loading
  const st = { groups: new Set(), parties: new Set(), media: null };
  const pre = params.get('tpl') ? tpls.find((t) => String(t.id) === params.get('tpl')) : null;
  P.innerHTML = `<div class="grid g2" style="align-items:start">
    <div class="card"><h3>1. Message</h3>
      <label class="f">Campaign name (only you see it)</label><input id="cn" maxlength="100" placeholder="e.g. Diwali greetings 2026">
      ${waAccounts.length > 1 ? `<label class="f">Send from WhatsApp number</label><select id="cacc">${waAccounts.map((a) => `<option value="${a.id}" ${a.is_default ? 'selected' : ''}>📱 ${esc(a.name)}${a.is_default ? ' (main)' : ''}</option>`).join('')}</select>` : ''}
      <div class="row" style="align-items:end"><div class="f1"><label class="f">Message</label></div>
        <div style="max-width:240px" class="f1"><select id="ctpl"><option value="">Use a saved template…</option>${tpls.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('')}</select></div></div>
      <textarea id="cb" rows="9" maxlength="4000" placeholder="Dear {party},&#10;&#10;Wishing you and your family a very happy Diwali! 🪔&#10;&#10;{business}"></textarea>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin:6px 0">${CAMP_VARS.map((v) => `<button type="button" class="sec sm" data-var="${v}">{${v}}</button>`).join('')}</div>
      <div class="hint">{party} name · {balance} closing balance (Dr/Cr) · {due} amount they owe · {group} ledger group · {business} your business name. *bold* _italic_ work as on WhatsApp.</div>
      <label class="f" style="margin-top:12px">Attachment (optional): image or PDF, up to 5 MB</label><input type="file" id="cf" accept="image/png,image/jpeg,image/webp,application/pdf">
      <label style="display:flex;gap:8px;align-items:center;margin-top:12px"><input type="checkbox" id="cstop" checked> Add “Reply STOP to stop these messages.” (recommended: people who reply STOP are skipped next time)</label></div>
    <div class="card"><h3>2. Who gets it</h3>
      <label class="f">Ledger groups</label><div id="cgroups" style="display:flex;gap:6px;flex-wrap:wrap;max-height:120px;overflow:auto">${groups.length ? groups.map((g) => `<button type="button" class="sec sm" data-g="${esc(g.name)}">${esc(g.name)} <span class="mut">${g.count}</span></button>`).join('') : '<span class="mut">Tally is not reachable: groups cannot be listed.</span>'}</div>
      <div class="row"><div class="f1"><label class="f">Balance</label><select id="cbal"><option value="any">Any balance</option><option value="receivable">Only parties who owe us (Dr)</option><option value="payable">Only parties we owe (Cr)</option></select></div>
        <div class="f1"><label class="f">Minimum balance (₹)</label><input id="cmin" type="number" min="0" placeholder="0"></div></div>
      <label class="f">Or pick parties</label><input id="cpq" placeholder="Search party…"><div id="cplist" style="max-height:190px;overflow:auto;border:1px solid var(--bd);border-radius:8px;margin-top:6px"></div>
      <label class="f">Extra WhatsApp numbers (optional)</label><textarea id="cph" rows="2" placeholder="919876543210, 9812345678"></textarea>
      <div id="cest" class="auth-note" style="margin-top:12px">${ic('info')}<span>Choose groups, parties or numbers, then check the list.</span></div>
      <div id="cprev"></div>
      <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap"><button class="sec" id="cchk">${ic('users')} Check recipients</button><button class="sec" id="cdraft">Save as draft</button><button id="cgo">${ic('send')} Send now</button></div></div></div>`;
  const body = $('#cb');
  if (pre) body.value = pre.body;
  $('#ctpl').onchange = () => { const t = tpls.find((x) => String(x.id) === $('#ctpl').value); if (t) { body.value = t.body; if (!$('#cn').value) $('#cn').value = t.name; } };
  $$('[data-var]').forEach((b) => (b.onclick = () => { const s = body.selectionStart ?? body.value.length; body.value = body.value.slice(0, s) + `{${b.dataset.var}}` + body.value.slice(body.selectionEnd ?? s); body.focus(); }));
  $$('[data-g]').forEach((b) => (b.onclick = () => { const g = b.dataset.g; st.groups.has(g) ? st.groups.delete(g) : st.groups.add(g); b.classList.toggle('sec', !st.groups.has(g)); }));
  const drawParties = () => {
    const q = $('#cpq').value.toLowerCase();
    const ls = parties.filter((l) => !q || l.name.toLowerCase().includes(q)).slice(0, 150);
    $('#cplist').innerHTML = ls.map((l) => `<label style="display:flex;gap:8px;align-items:center;padding:6px 10px;border-bottom:1px solid var(--bd);cursor:pointer"><input type="checkbox" data-p="${esc(l.name)}" ${st.parties.has(l.name) ? 'checked' : ''}><span class="grow">${esc(l.name)}</span><span class="mut" style="font-size:12px">${l.phone ? '+' + esc(l.phone) : 'no mobile'}</span></label>`).join('') || '<p class="mut" style="padding:8px 10px;margin:0">No parties</p>';
    $$('[data-p]').forEach((x) => (x.onchange = () => { x.checked ? st.parties.add(x.dataset.p) : st.parties.delete(x.dataset.p); }));
  };
  $('#cpq').oninput = drawParties; drawParties();
  $('#cf').onchange = () => {
    const f = $('#cf').files[0]; st.media = null; if (!f) return;
    if (f.size > 5 * 1024 * 1024) { toast('The file is larger than 5 MB', 'err'); $('#cf').value = ''; return; }
    const rd = new FileReader(); rd.onload = () => { st.media = { name: f.name, mime: f.type, data: rd.result }; }; rd.readAsDataURL(f);
  };
  const audience = () => ({ groups: [...st.groups], parties: [...st.parties], balance: $('#cbal').value, minAmount: Number($('#cmin').value) || 0, phones: $('#cph').value });
  const check = async () => {
    const r = await api('/campaigns/estimate', { method: 'POST', body: { audience: audience() } });
    $('#cest').className = 'auth-note'; $('#cest').innerHTML = `${ic(r.count ? 'check' : 'alert')}<span><b>${r.count}</b> recipient${r.count === 1 ? '' : 's'}${r.skipped ? `, ${r.skipped} skipped (no mobile number or opted out)` : ''}.</span>`;
    const s = r.sample[0];
    $('#cprev').innerHTML = s && body.value.trim() ? `<label class="f">Preview for ${esc(s.party || '+' + s.phone)}</label><div class="bub out" style="max-width:100%;margin:0">${waFmt(fillTpl(body.value + ($('#cstop').checked ? '\n\nReply STOP to stop these messages.' : ''), { ...s.vars, phone: '+' + s.phone, business: appSettings.business?.name || 'Your business' }))}</div>` : '';
    return r;
  };
  $('#cchk').onclick = () => check().catch((e) => toast(e.message, 'err'));
  const save = async (launch) => {
    try {
      const r = await check();
      if (!r.count) return toast('No one to send to: choose groups, parties or numbers', 'err');
      if (launch && !await confirmBox(`Send to ${r.count} recipient${r.count === 1 ? '' : 's'}?`, 'Each one gets their own personalised message, one by one within your sending limits. You can pause or cancel from the campaign page.', 'Send now')) return;
      const c = await api('/campaigns', { method: 'POST', body: { name: $('#cn').value, body: body.value, audience: audience(), media: st.media, addStop: $('#cstop').checked, launch, accountId: $('#cacc') ? Number($('#cacc').value) : undefined } });
      toast(launch ? 'Campaign started' : 'Draft saved', 'ok'); location.hash = 'campaigns?id=' + c.id;
    } catch (e) { toast(e.message, 'err'); }
  };
  $('#cdraft').onclick = () => save(false); $('#cgo').onclick = () => save(true);
}
async function campTemplates() {
  const P = $('#cpane');
  const draw = async () => {
    const list = await api('/msg-templates');
    P.innerHTML = `<div class="grid g2" style="align-items:start"><div class="card p0">${list.length ? list.map((t) => `<div class="list-item" style="padding:12px 16px;align-items:flex-start"><div class="grow" style="min-width:0"><b>${esc(t.name)}</b><div class="mut" style="font-size:12.5px;white-space:pre-wrap;max-height:60px;overflow:hidden">${esc(t.body)}</div></div>
        <a class="btn sm" href="#campaigns?tab=new&tpl=${t.id}">Use</a>${isAdmin() ? `<button class="sec sm" data-ed="${t.id}">Edit</button><button class="ghost sm" data-rm="${t.id}" title="Delete">${ic('x')}</button>` : ''}</div>`).join('')
      : empty('file', 'No templates yet', 'Save messages you send often (festival greetings, price revision, holiday notice) and reuse them in campaigns and the inbox.')}</div>
      ${isAdmin() ? `<div class="card"><h3 id="tH">New template</h3><label class="f">Name</label><input id="tn" maxlength="80" placeholder="e.g. Price revision">
        <label class="f">Message</label><textarea id="tb" rows="8" maxlength="4000" placeholder="Dear {party},&#10;&#10;…&#10;&#10;{business}"></textarea>
        <div class="hint">Use {party}, {balance}, {due}, {group}, {business}: filled in for each party.</div>
        <div style="display:flex;gap:8px;margin-top:10px"><button id="tSv">${ic('check')} Save template</button><button class="sec hidden" id="tNew">New</button></div></div>` : ''}</div>`;
    let editing = null;
    const setForm = (t) => { editing = t?.id || null; $('#tn').value = t?.name || ''; $('#tb').value = t?.body || ''; $('#tH').textContent = t ? 'Edit template' : 'New template'; $('#tNew').classList.toggle('hidden', !t); };
    $$('[data-ed]').forEach((b) => (b.onclick = () => setForm(list.find((t) => t.id === Number(b.dataset.ed)))));
    $$('[data-rm]').forEach((b) => (b.onclick = async () => { if (!await confirmBox('Delete this template?', '', 'Delete', true)) return; await api('/msg-templates/' + b.dataset.rm, { method: 'DELETE' }); toast('Deleted', 'ok'); draw(); }));
    $('#tNew')?.addEventListener('click', () => setForm(null));
    $('#tSv')?.addEventListener('click', async () => { try { await api('/msg-templates', { method: 'POST', body: { id: editing, name: $('#tn').value, body: $('#tb').value } }); toast('Template saved', 'ok'); draw(); } catch (e) { toast(e.message, 'err'); } });
  };
  draw();
}

/* ---------- Inbox labels ---------- */
const labelChips = (labels) => String(labels || '').split(',').filter(Boolean).map((l) => `<span class="pill blue" style="font-size:10.5px;padding:1px 7px">${esc(l)}</span>`).join(' ');
function labelMenu(anchor, conv, done) {
  const cur = new Set(String(conv.labels || '').split(',').filter(Boolean));
  const all = [...new Set([...(appSettings.labels || []), ...cur])];
  const p = popover(anchor, `<div style="padding:10px 14px;font-weight:700;border-bottom:1px solid var(--bd)">Labels</div>${all.map((l) => `<label class="it" style="display:flex;gap:8px;align-items:center"><input type="checkbox" data-lb="${esc(l)}" ${cur.has(l) ? 'checked' : ''}> ${esc(l)}</label>`).join('')}<div class="it mut" data-edit>${ic('settings')} Manage labels</div>`);
  $$('[data-lb]', p).forEach((x) => (x.onchange = async () => { x.checked ? cur.add(x.dataset.lb) : cur.delete(x.dataset.lb); const r = await api(`/conversations/${conv.id}/labels`, { method: 'POST', body: { labels: [...cur] } }); conv.labels = r.labels.join(','); done && done(); }));
  $('[data-edit]', p).onclick = () => { p.remove(); location.hash = 'settings?tab=labels'; };
}

/* ---------- Automation ---------- */
async function pageAutomation() {
  const [st, lim] = await Promise.all([api('/automation/status'), api('/limits')]); const a = st.settings;
  const sw = (id, on) => `<label class="switch"><input type="checkbox" id="${id}" ${on ? 'checked' : ''} ${isAdmin() ? '' : 'disabled'}><span></span></label>`;
  const OV = [['aSend', 'Auto-send new invoices', a.autoSend], ['aThanks', 'Thank-you on payment', a.receiptThanks], ['aRem', 'Payment reminders', a.reminders],
    ['aDay', "Day's vouchers at a fixed time", a.dailySend], ['aOwn', 'Daily summary to you', a.ownerSummary], ['aMon', 'Monthly statements', a.monthlyStatements]];
  $('#main').innerHTML = `${isAdmin() ? '' : '<div class="card" style="margin-bottom:16px;background:var(--amber-l);border:0">Only administrators can change automation.</div>'}
  <div class="card"><h3 style="margin-top:0">What runs automatically</h3><p class="mut" style="margin:0 0 10px">Switch each one on below. Each company can override these in Settings &gt; Companies.</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap">${OV.map(([id, label, on]) => `<a href="javascript:void 0" data-jump="${id}" class="pill" style="display:inline-flex;gap:6px;align-items:center;padding:6px 12px;border:1px solid var(--bd);border-radius:20px;text-decoration:none;color:var(--ink)"><span style="width:8px;height:8px;border-radius:50%;background:${on ? 'var(--green, #16a34a)' : '#bbb'}"></span>${label} <b style="font-size:12px;color:${on ? 'var(--green, #16a34a)' : 'var(--ink3, #888)'}">${on ? 'On' : 'Off'}</b></a>`).join('')}</div></div>
  <div class="card"><div class="auto-card"><div class="ic">${ic('file')}</div><div class="grow"><div style="display:flex;align-items:center;gap:10px"><h3 class="grow" style="margin:0">Auto-send new invoices</h3>${sw('aSend', a.autoSend)}</div>
    <p class="mut" style="margin:4px 0 0">When you save a voucher in Tally, it is sent to the party on WhatsApp automatically, with PDF and payment link.</p>
    <div id="aSendOpts" style="${a.autoSend ? '' : 'opacity:.5'}"><label class="f">Voucher types</label><div style="display:flex;gap:14px;flex-wrap:wrap">${VTYPES.filter((t) => t !== 'Receipt').map((t) => `<label style="display:flex;gap:6px;align-items:center"><input type="checkbox" class="aType" value="${t}" ${a.autoSendTypes.includes(t) ? 'checked' : ''}> ${t}</label>`).join('')}</div>
    <div class="row"><div class="f1" style="max-width:220px"><label class="f">Check Tally every</label><select id="aPoll">${[1, 2, 5, 10, 15, 30].map((n) => `<option value="${n}" ${n === Number(a.pollMinutes) ? 'selected' : ''}>${n} minute${n > 1 ? 's' : ''}</option>`).join('')}</select></div>
    <label style="display:flex;gap:8px;align-items:center;margin-bottom:10px"><input type="checkbox" id="aPay" ${a.includePayment ? 'checked' : ''}> Include payment link & UPI QR</label></div></div>
    <div class="hint">Last check: ${st.lastPoll ? ago(st.lastPoll) + ' · ' + esc(st.lastPollResult) : 'not yet'} · Only vouchers created after you switch this on are sent.</div></div></div></div>
  <div class="card"><div class="auto-card"><div class="ic">${ic('check')}</div><div class="grow"><div style="display:flex;align-items:center;gap:10px"><h3 class="grow" style="margin:0">Thank-you on payment received</h3>${sw('aThanks', a.receiptThanks)}</div>
    <p class="mut" style="margin:4px 0 0">When a Receipt voucher is entered in Tally, the party gets a thank-you message confirming the amount. Builds trust and reduces "did you get my payment?" calls.</p></div></div></div>
  <div class="card"><div class="auto-card"><div class="ic">${ic('rupee')}</div><div class="grow"><div style="display:flex;align-items:center;gap:10px"><h3 class="grow" style="margin:0">Automatic payment reminders</h3>${sw('aRem', a.reminders)}</div>
    <p class="mut" style="margin:4px 0 0">Every day, parties with overdue bills get a polite reminder with outstanding amount, bill list and a payment link.</p>
    <div class="row" id="aRemOpts" style="${a.reminders ? '' : 'opacity:.5'}"><div class="f1"><label class="f">Send at</label><select id="aHour">${Array.from({ length: 14 }, (_, i) => i + 8).map((h) => `<option value="${h}" ${h === Number(a.reminderHour) ? 'selected' : ''}>${h > 12 ? h - 12 : h}:00 ${h >= 12 ? 'PM' : 'AM'}</option>`).join('')}</select></div>
      <div class="f1"><label class="f">Repeat every</label><select id="aEvery">${[3, 5, 7, 10, 15, 30].map((n) => `<option value="${n}" ${n === Number(a.reminderEveryDays) ? 'selected' : ''}>${n} days</option>`).join('')}</select></div>
      <div class="f1"><label class="f">Minimum outstanding (₹)</label><input type="number" id="aMin" value="${a.reminderMinAmount}"></div>
      <div class="f1"><label class="f">Only bills overdue more than</label><select id="aOver">${[...new Set([0, Number(a.reminderMinOverdue) || 0, ...(a.ageingSlabs || [15, 30, 60])])].sort((x, y) => x - y).map((n) => `<option value="${n}" ${n === (Number(a.reminderMinOverdue) || 0) ? 'selected' : ''}>${n ? n + ' days' : 'Any overdue bill'}</option>`).join('')}</select></div></div>
    <div class="row"><div class="f1" style="max-width:240px"><label class="f">Ageing slabs (days overdue)</label><input id="aSlabs" value="${esc((a.ageingSlabs || [15, 30, 60]).join(', '))}" placeholder="15, 30, 60"></div>
      <div class="f1" style="max-width:260px"><label class="f">PDF with the reminder</label><select id="aRPdf"><option value="letter" ${a.reminderPdf !== 'statement' ? 'selected' : ''}>Reminder letter (bills, due dates, days overdue)</option><option value="statement" ${a.reminderPdf === 'statement' ? 'selected' : ''}>Ledger statement</option></select></div>
      <label style="display:flex;gap:8px;align-items:center;margin-bottom:10px"><input type="checkbox" id="aAtt" ${a.reminderAttachStatement ? 'checked' : ''}> Attach the PDF</label></div>
    <div class="hint">Slabs: 1 to 3 day limits, e.g. <b>15, 30, 60</b> gives Not due · 1-15 · 16-30 · 31-60 · Over 60 days. Used on Outstanding &amp; Reminders, in Tally (F4 Receivables) and in the reminder letter.</div>
    <div class="hint">Last run: ${st.lastReminderRun ? ago(st.lastReminderRun) + ' · ' + esc(st.lastReminderResult) : 'not yet'}</div></div></div></div>
  <div class="card"><div class="auto-card"><div class="ic">${ic('send')}</div><div class="grow"><div style="display:flex;align-items:center;gap:10px"><h3 class="grow" style="margin:0">Send the day's vouchers at a fixed time</h3>${sw('aDay', a.dailySend)}</div>
    <p class="mut" style="margin:4px 0 0">Create invoices in Tally all day. At the time you choose, every voucher of the day that was not sent yet goes to its party on WhatsApp, with PDF. Also in Tally: Gateway &gt; WhatsApp &gt; F9.</p>
    <div id="aDayOpts" style="${a.dailySend ? '' : 'opacity:.5'}"><label class="f">Voucher types</label><div style="display:flex;gap:14px;flex-wrap:wrap">${VTYPES.map((t) => `<label style="display:flex;gap:6px;align-items:center"><input type="checkbox" class="aDType" value="${t}" ${(a.dailySendTypes || []).includes(t) ? 'checked' : ''}> ${t}</label>`).join('')}</div>
    <div class="row"><div class="f1" style="max-width:220px"><label class="f">Send at</label><input type="time" id="aDayTime" value="${esc(a.dailySendTime || '17:00')}"></div></div></div>
    <div class="hint">Last run: ${st.lastDailySend ? ago(st.lastDailySend) + ' · ' + esc(st.lastDailySendResult) : 'not yet'}</div></div></div></div>
  <div class="card"><div class="auto-card"><div class="ic">${ic('chart')}</div><div class="grow"><div style="display:flex;align-items:center;gap:10px"><h3 class="grow" style="margin:0">Daily business summary to you</h3>${sw('aOwn', a.ownerSummary)}</div>
    <p class="mut" style="margin:4px 0 0">Every evening you (and partners) get a WhatsApp with the day's sales, receipts, payments, money to receive and overdue parties, straight from Tally. No PDF, one short message.</p>
    <div class="row" id="aOwnOpts" style="${a.ownerSummary ? '' : 'opacity:.5'}"><div class="f1" style="max-width:160px"><label class="f">Send at</label><input type="time" id="aOwnTime" value="${esc(a.ownerSummaryTime || '20:00')}"></div>
      <div class="f1"><label class="f">Your WhatsApp number(s)</label><input id="aOwnPh" value="${esc(a.ownerPhones || '')}" placeholder="e.g. 9876543210, 9812345678"></div>
      <button class="sec" id="aOwnPrev" style="margin-bottom:10px">${ic('eye')} See today's summary</button></div>
    <div class="hint">Last sent: ${st.lastOwnerSummary ? ago(st.lastOwnerSummary) + ' · ' + esc(st.lastOwnerSummaryResult) : 'not yet'}</div></div></div></div>
  <div class="card"><div class="auto-card"><div class="ic">${ic('book')}</div><div class="grow"><div style="display:flex;align-items:center;gap:10px"><h3 class="grow" style="margin:0">Monthly statements to parties</h3>${sw('aMon', a.monthlyStatements)}</div>
    <p class="mut" style="margin:4px 0 0">At the start of each month, every customer with a balance gets last month's statement of account (PDF) with the closing balance and a payment link.</p>
    <div class="row" id="aMonOpts" style="${a.monthlyStatements ? '' : 'opacity:.5'}"><div class="f1" style="max-width:200px"><label class="f">Send on day</label><select id="aMonDay">${Array.from({ length: 28 }, (_, i) => i + 1).map((n) => `<option value="${n}" ${n === Number(a.monthlyDay || 1) ? 'selected' : ''}>${n} of the month</option>`).join('')}</select></div>
      <div class="f1" style="max-width:220px"><label class="f">Only if balance at least (₹)</label><input type="number" min="0" id="aMonMin" value="${Number(a.monthlyMinAmount ?? 1)}"></div></div>
    <div class="hint">Sent from 10 AM on that day, one by one within the sending limits. Last run: ${st.lastMonthly ? ago(st.lastMonthly) + ' · ' + esc(st.lastMonthlyResult) : 'not yet'}</div></div></div></div>
  <div class="card"><div class="auto-card"><div class="ic">${ic('alert')}</div><div class="grow"><h3 style="margin:0">Sending limits</h3>
    <p class="mut" style="margin:4px 0 0">Each number follows WhatsApp's own business messaging limits (the rules Meta sets for the WhatsApp Business Platform). A number may message a limited number of <b>new people</b> in 24 hours: 250 at first, then 2,000, 10,000 and 100,000 as it builds a good record. Replies to customers who wrote in the last 24 hours do not count. When the limit is reached, Tally shows a message and the rest go out automatically later.</p>
    <div class="tbl-wrap" style="margin-top:10px;max-height:none"><table class="tbl"><thead><tr><th>Number</th><th>WhatsApp limit</th><th>New people, last 24 h</th><th>Quality (7 days)</th><th>Next level</th></tr></thead><tbody>
    ${(lim.numbers || []).map((n) => { const qa = n.quality || {}; const col = { high: 'var(--green, #16a34a)', medium: '#d97706', low: '#dc2626' }[qa.level] || '#888';
      return `<tr><td>${esc(n.name || 'Number ' + n.accountId)}</td><td><b>${Number(n.tier).toLocaleString('en-IN')}</b> / day${n.perDay < n.tier ? ` <span class="mut">(your cap ${Number(n.perDay).toLocaleString('en-IN')})</span>` : ''}</td>
        <td>${n.day} of ${Number(n.perDay).toLocaleString('en-IN')}<div style="height:5px;background:var(--bd);border-radius:3px;margin-top:4px;max-width:140px"><div style="height:5px;border-radius:3px;background:${n.day >= n.perDay ? '#dc2626' : 'var(--green, #16a34a)'};width:${Math.min(100, Math.round((n.day / Math.max(1, n.perDay)) * 100))}%"></div></div></td>
        <td><b style="color:${col}">${esc((qa.level || '').replace(/^./, (c) => c.toUpperCase()))}</b><div class="mut" style="font-size:12px">${qa.note ? esc(qa.note) : `${qa.undelivered}% not delivered · ${qa.stop}% replied STOP`}</div></td>
        <td>${n.nextTier ? `${Number(n.nextTier).toLocaleString('en-IN')} / day<div class="mut" style="font-size:12px">${n.nextNeeds.have.toLocaleString('en-IN')} of ${n.nextNeeds.need.toLocaleString('en-IN')} ${esc(n.nextNeeds.what)}${qa.level !== 'high' ? ' · needs high quality' : ''}</div>` : '<span class="mut">Highest level</span>'}</td></tr>`; }).join('')}
    </tbody></table></div>
    <div class="row"><div class="f1" style="max-width:200px"><label class="f">Pause between messages (sec)</label><input type="number" min="1" id="lGap" value="${lim.gapSeconds}"></div>
      <div class="f1" style="max-width:200px"><label class="f">Max messages per hour (0 = no cap)</label><input type="number" min="0" id="lHour" value="${lim.perHour}"></div>
      <div class="f1" style="max-width:240px"><label class="f">Your own cap: new people per day</label><input type="number" min="0" id="lNew" value="${lim.newPerDay || ''}" placeholder="Follow WhatsApp's limit"></div></div>
    <label style="display:flex;gap:8px;align-items:center;margin:4px 0 8px"><input type="checkbox" id="lCamp" ${lim.campaigns ? 'checked' : ''} ${isAdmin() ? '' : 'disabled'}> Allow campaigns (broadcast messages to many parties)</label>
    <div class="hint">Your own cap can only be lower than WhatsApp's limit, never higher. Quality is <b>Low</b> when more than 20% of first messages are not delivered (blocked numbers stay undelivered) or more than 5% of people reply STOP: campaigns from that number then wait, and after 7 days of low quality the limit goes down one level. Even within these limits, a number that many people block or report can be banned by WhatsApp: send campaigns only to customers who know you.</div></div></div></div>
  ${isAdmin() ? `<div style="display:flex;gap:10px;margin-top:16px;flex-wrap:wrap"><button id="aSave">${ic('check')} Save automation</button><button class="sec" id="aPollNow">${ic('refresh')} Check Tally now</button><button class="sec" id="aRemNow">${ic('send')} Run reminders now</button><button class="sec" id="aDayNow">${ic('send')} Send today's vouchers now</button><button class="sec" id="aOwnNow">${ic('chart')} Send summary now</button><button class="sec" id="aMonNow">${ic('book')} Send monthly statements now</button>
    <a class="btn sec" href="#settings?tab=templates">${ic('file')} Edit message templates</a></div>` : ''}`;
  $$('[data-jump]').forEach((x) => (x.onclick = () => $('#' + x.dataset.jump)?.closest('.card')?.scrollIntoView({ behavior: 'smooth', block: 'center' })));
  $('#aOwnPrev').onclick = async () => { try { const r = await api('/automation/summary-preview'); modal({ title: "Today's summary (preview)", body: `<div class="wa-prev"><div class="bub out" style="white-space:pre-wrap">${esc(r.text).replace(/\*(.+?)\*/g, '<b>$1</b>')}</div></div>` }); } catch (e) { toast(e.message, 'err'); } };
  [['aSend', '#aSendOpts'], ['aRem', '#aRemOpts'], ['aDay', '#aDayOpts'], ['aOwn', '#aOwnOpts'], ['aMon', '#aMonOpts']].forEach(([id, box]) => $('#' + id)?.addEventListener('change', () => { $(box).style.opacity = $('#' + id).checked ? 1 : 0.5; }));
  if (!isAdmin()) return;
  $('#aSave').onclick = async () => {
    const body = { autoSend: $('#aSend').checked, autoSendTypes: $$('.aType').filter((x) => x.checked).map((x) => x.value), pollMinutes: Number($('#aPoll').value), includePayment: $('#aPay').checked,
      receiptThanks: $('#aThanks').checked, reminders: $('#aRem').checked, reminderHour: Number($('#aHour').value), reminderEveryDays: Number($('#aEvery').value), reminderMinAmount: Number($('#aMin').value), reminderAttachStatement: $('#aAtt').checked,
      reminderMinOverdue: Number($('#aOver').value) || 0, ageingSlabs: $('#aSlabs').value.trim() || '15, 30, 60', reminderPdf: $('#aRPdf').value,
      dailySend: $('#aDay').checked, dailySendTime: $('#aDayTime').value || '17:00', dailySendTypes: $$('.aDType').filter((x) => x.checked).map((x) => x.value),
      ownerSummary: $('#aOwn').checked, ownerSummaryTime: $('#aOwnTime').value || '20:00', ownerPhones: $('#aOwnPh').value.trim(),
      monthlyStatements: $('#aMon').checked, monthlyDay: Number($('#aMonDay').value), monthlyMinAmount: Math.max(0, Number($('#aMonMin').value) || 0) };
    if (body.ownerSummary && !body.ownerPhones) return toast('Add your WhatsApp number for the daily summary', 'err');
    const limits = { gapSeconds: Math.max(1, Number($('#lGap').value) || 4), perHour: Math.max(0, Number($('#lHour').value) || 0), newPerDay: Math.max(0, Number($('#lNew').value) || 0), campaigns: $('#lCamp').checked };
    try { appSettings.automation = await api('/settings/automation', { method: 'PUT', body }); await api('/settings/limits', { method: 'PUT', body: limits }); toast('Automation saved', 'ok'); } catch (e) { toast(e.message, 'err'); }
  };
  $('#aPollNow').onclick = async (e) => { e.currentTarget.disabled = true; try { const r = await api('/automation/poll', { method: 'POST' }); toast(r.skipped || `${r.sent} new document(s) sent`, r.errors?.length ? 'err' : 'ok'); } catch (err) { toast(err.message, 'err'); } pageAutomation(); };
  $('#aRemNow').onclick = async () => { if (!await confirmBox('Send reminders now?', 'All parties matching your reminder rules (overdue, above minimum amount, not reminded recently) will get a reminder.', 'Send reminders')) return;
    try { const r = await api('/automation/reminders', { method: 'POST' }); toast(r.skipped || `${r.sent} reminder(s) sent`, 'ok'); } catch (err) { toast(err.message, 'err'); } pageAutomation(); };
  $('#aOwnNow').onclick = async () => { if (!await confirmBox('Send the summary now?', `Today's summary goes to: ${esc($('#aOwnPh').value || '(no number saved)')}. Save first if you changed the number.`, 'Send')) return;
    try { const r = await api('/automation/owner-summary', { method: 'POST' }); toast(r.skipped || `Summary sent to ${r.sent} number(s)`, r.errors?.length ? 'err' : 'ok'); } catch (err) { toast(err.message, 'err'); } pageAutomation(); };
  $('#aMonNow').onclick = async () => { if (!await confirmBox('Send monthly statements now?', "Every customer with a balance (above the minimum) gets last month's statement on WhatsApp.", 'Send statements')) return;
    try { const r = await api('/automation/monthly', { method: 'POST' }); toast(r.message || r.skipped, 'ok'); } catch (err) { toast(err.message, 'err'); } pageAutomation(); };
  $('#aDayNow').onclick = async () => { if (!await confirmBox("Send today's vouchers now?", 'Every voucher of today (ticked types) that was not sent yet goes to its party on WhatsApp.', 'Send now')) return;
    try { const r = await api('/automation/send-day', { method: 'POST', body: { types: $$('.aDType').filter((x) => x.checked).map((x) => x.value) } }); toast(r.message, 'ok'); } catch (err) { toast(err.message, 'err'); } };
}

/* ---------- Subscription (Licentic) ---------- */
function paintLic() {
  const chip = $('#planChip'); const ban = $('#licBanner'); if (!chip || !ban) return;
  $('#planAmt').textContent = lic.safeMode ? 'Safe mode' : lic.active ? `${lic.plan || 'Plan'} · ${lic.daysLeft ?? '-'}d` : 'Not active';
  chip.style.color = !lic.active || lic.expiringSoon ? 'var(--red)' : '';
  ban.innerHTML = me?.overPlan
    ? `<div style="margin:12px 24px 0;padding:12px 16px;border-radius:10px;background:var(--amber-l);display:flex;gap:12px;align-items:center;flex-wrap:wrap">${ic('alert')}<div class="grow"><b>Your plan pays for ${lic.users || 1} user${lic.users === 1 || !lic.users ? '' : 's'} and your login is not one of them.</b> Only Subscription, Team and Support are open. Add users to the plan, or in Team disable a member you no longer need (an admin takes the free place), then sign in again.</div></div>`
    : !lic.active && page !== 'subscription'
    ? `<div style="margin:12px 24px 0;padding:12px 16px;border-radius:10px;background:var(--red-l, #fde8e8);color:var(--red, #b91c1c);display:flex;gap:12px;align-items:center;flex-wrap:wrap">${ic('alert')}<div class="grow"><b>WhatsApp is paused.</b> ${esc(lic.message)}</div>${lic.configured ? `<a class="btn sm" href="#subscription">${lic.email ? 'Buy / renew plan' : 'Buy or sign in'}</a>` : ''}</div>`
    : lic.expiringSoon && page !== 'subscription' ? `<div style="margin:12px 24px 0;padding:10px 16px;border-radius:10px;background:var(--amber-l);display:flex;gap:12px;align-items:center">${ic('clock')}<div class="grow">Your plan <b>${esc(lic.plan)}</b> ends on <b>${esc(lic.endText)}</b> (${lic.daysLeft} day${lic.daysLeft === 1 ? '' : 's'}). Renew to keep WhatsApp running.</div><a class="btn sm sec" href="#subscription">Renew</a></div>` : '';
}

async function pageSubscription() {
  lic = await api('/license').catch(() => lic); paintLic();
  const M = $('#main');
  if (lic.safeMode) { M.innerHTML = `<div class="card"><h3>Safe mode</h3><p class="mut" style="margin:0">WhatsApp is simulated (nothing reaches anyone), so the subscription is not checked. Start the connector normally to use your plan.</p></div>`; return; }
  if (!lic.configured) { M.innerHTML = `<div class="card"><h3>Subscription not set up</h3><p class="mut" style="margin:0">${esc(lic.message)}</p></div>`; return; }
  const admin = isAdmin();
  const statusCard = !lic.email ? '' : `<div class="card"><div style="display:flex;gap:14px;align-items:flex-start;flex-wrap:wrap"><div style="flex:1 1 420px;min-width:280px">
      <div class="mut" style="font-size:12px">YOUR PLAN</div><h2 style="margin:2px 0 6px">${esc(lic.plan || 'No plan yet')} ${lic.active ? '<span class="pill ok">Active</span>' : '<span class="pill bad">Not active</span>'}</h2>
      ${lic.endDate ? `<div>${lic.daysLeft !== null && lic.daysLeft <= 0 ? 'Ended on' : 'Valid till'} <b>${esc(lic.endText)}</b>${lic.daysLeft > 0 ? ` · ${lic.daysLeft} day${lic.daysLeft === 1 ? '' : 's'} left` : ''}${lic.autoRenew ? ' · auto-renew on' : ''}</div>` : ''}
      <div class="mut" style="font-size:12.5px;margin-top:6px">Account: ${esc(lic.email)}${lic.licenseKey ? ` · Licence ${esc(lic.licenseKey)}` : ''}${lic.lastCheck ? ` · checked ${ago(lic.lastCheck)}` : ''}</div>
      ${lic.users ? `<div style="margin-top:6px">${ic('users')} Users: <b>${lic.users} paid</b> (${lic.includedUsers || 1} included (admin)${lic.extraUsers ? ` + ${lic.extraUsers} bought` : ''}) · ${lic.usersUsed} active${lic.usersUsed > lic.users ? ` <span class="pill bad">${lic.usersUsed - lic.users} cannot sign in</span>` : ''}</div>` : ''}
      ${lic.owner ? `<div class="mut" style="font-size:12.5px;margin-top:4px">${ic('lock')} Licence owner <b>${esc(lic.owner)}</b> can always sign in to this dashboard as admin with the Licentic password.</div>` : ''}
      ${lic.numbers ? `<div style="margin-top:4px">${ic('phone')} WhatsApp numbers: <b>${lic.numbers} paid</b> · ${lic.numbersUsed} set up${lic.numbersUsed > lic.numbers ? ` <span class="pill bad">${lic.numbersUsed - lic.numbers} paused</span>` : ''}</div>` : ''}
      <div class="mut" style="font-size:12.5px;margin-top:4px">${ic('book')} One plan covers one Tally serial number with all its companies. It is priced per WhatsApp number and includes the admin's login; buy as many extra users as you need (₹${Number(lic.userPrice || 500).toLocaleString('en-IN')} + GST each per year) and more numbers numbers and users in the Licentic portal, then press <b>Check again</b>.${lic.boundSerial ? ` This plan: Tally serial <b>${esc(lic.boundSerial)}</b>.` : ''}${lic.tallySerial && lic.tallySerial !== lic.boundSerial ? ` This Tally: serial <b>${esc(lic.tallySerial)}</b>.` : ''}${!lic.tallySerial ? ' Open TallyPrime with a company to link the plan to its serial number.' : ''}</div></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;flex:0 1 auto;max-width:100%">${admin && lic.active ? `<button id="lcUsers" title="Choose how many and pay online here (Razorpay)">${ic('plus')} Add users</button><button id="lcAdd" title="Choose how many and pay online here (Razorpay)">${ic('plus')} Add WhatsApp numbers</button>` : ''}<button class="sec" id="lcCheck">${ic('refresh')} Check again</button><a class="btn sec" href="${esc(lic.portalUrl)}" target="_blank" rel="noopener">${ic('link')} Licentic portal</a>${admin ? `<button class="ghost" id="lcOut">Sign out</button>` : ''}</div></div>
    ${!lic.active ? `<div style="margin-top:12px;padding:10px 14px;border-radius:8px;background:var(--red-l, #fde8e8);color:var(--red, #b91c1c)"><b>WhatsApp is paused.</b> ${esc(lic.message)} Queued documents go out automatically once the plan is active.</div>` : ''}
    ${lic.notice ? `<div class="hint" style="margin-top:8px">${esc(lic.notice)}</div>` : ''}</div>`;
  const signIn = `<div class="card"><h3>Sign in with your Licentic account</h3><p class="mut" style="margin-top:0">Use the email and password of your Licentic customer account (the one your licence was issued to).</p>
      <label class="f">Email</label><input id="lcEmail" type="email" value="${esc(lic.email || '')}" autocomplete="username">
      <label class="f">Password</label><input id="lcPass" type="password" autocomplete="current-password">
      <div id="lcMfa" style="display:none"><label class="f">Code from your authenticator app</label><input id="lcCode" inputmode="numeric" maxlength="8"></div>
      <div style="display:flex;gap:10px;align-items:center;margin-top:12px;flex-wrap:wrap"><button id="lcIn">${ic('check')} Sign in</button><a href="${esc(lic.portalUrl)}/forgot-password" target="_blank" rel="noopener" class="mut" style="font-size:12.5px">Forgot password?</a></div></div>`;
  const freeCard = `<div class="card"><h3>New here? Start the free plan</h3><p class="mut" style="margin-top:0">We create your account and email you a link to set a password. Then sign in on the left.</p>
      <label class="f">Your name</label><input id="lrName"><label class="f">Mobile</label><input id="lrMob" inputmode="tel" placeholder="10-digit mobile"><label class="f">Email</label><input id="lrEmail" type="email">
      <button class="sec" id="lrGo" style="margin-top:12px">${ic('plus')} Start free plan</button></div>`;
  M.innerHTML = `${statusCard}
    ${!lic.signedIn && admin ? (lic.freePlan && !lic.email ? `<div class="grid g2" style="align-items:start">${signIn}${freeCard}</div>` : signIn) : ''}
    <div class="card"><div style="display:flex;align-items:center;gap:10px"><h3 class="grow" style="margin:0">${lic.active ? 'Upgrade or renew' : 'Buy a plan'}</h3><span class="mut" style="font-size:12.5px">Secure checkout by Licentic (Razorpay). GST invoice by email.</span></div>
      <div id="lcPlans" class="mut" style="margin-top:12px">Loading plans…</div>
      <div class="hint" style="margin-top:10px">After paying, come back and press <b>Check again</b>. WhatsApp turns back on by itself, no new QR scan needed.</div></div>`;
  $('#lcCheck')?.addEventListener('click', async (e) => { e.currentTarget.disabled = true; try { lic = await api('/license/check', { method: 'POST' }); toast(lic.active ? 'Subscription is active' : lic.message, lic.active ? 'ok' : 'err'); } catch (err) { toast(err.message, 'err'); } pageSubscription(); });
  // Add users / numbers open the licence in the Licentic portal (Add more, paid online); back here, Check again picks them up
  $('#lcUsers')?.addEventListener('click', () => buyMore('users'));
  $('#lcAdd')?.addEventListener('click', () => buyMore('numbers'));
  $('#lcOut')?.addEventListener('click', async () => { if (!await confirmBox('Sign out of Licentic?', 'WhatsApp will be paused until you sign in again.', 'Sign out', true)) return; lic = await api('/license/logout', { method: 'POST' }); pageSubscription(); });
  let mfaToken = null;
  const lcSignIn = async () => {
    const b = $('#lcIn'); if (!b || b.disabled) return;
    if (!mfaToken && (!$('#lcEmail').value.trim() || !$('#lcPass').value)) { toast('Enter your Licentic email and password', 'err'); return ($('#lcEmail').value.trim() ? $('#lcPass') : $('#lcEmail')).focus(); }
    const label = b.innerHTML; b.disabled = true; b.textContent = 'Signing in… (checking your plan with Licentic)';
    try {
      const r = await api('/license/login', { method: 'POST', body: mfaToken ? { mfaToken, code: $('#lcCode').value.trim() } : { email: $('#lcEmail').value.trim(), password: $('#lcPass').value } });
      if (r.mfaRequired) { mfaToken = r.mfaToken; $('#lcMfa').style.display = ''; $('#lcCode').focus(); toast('Enter the code from your authenticator app'); }
      else { lic = r; toast(r.active ? `Signed in. ${r.plan} active till ${r.endText}` : r.message, r.active ? 'ok' : 'err'); return pageSubscription(); }
    } catch (err) { toast(err.message, 'err'); }
    b.disabled = false; b.innerHTML = label;
  };
  $('#lcIn')?.addEventListener('click', lcSignIn);
  // Enter in the email, password or code box signs in (like the dashboard login)
  ['#lcEmail', '#lcPass', '#lcCode'].forEach((s) => $(s)?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); lcSignIn(); } }));
  $('#lrGo')?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    try { const r = await api('/license/register', { method: 'POST', body: { name: $('#lrName').value.trim(), mobile: $('#lrMob').value.trim(), email: $('#lrEmail').value.trim() } }); toast(r.message, 'ok'); return pageSubscription(); }
    catch (err) { toast(err.message, 'err'); e.currentTarget.disabled = false; }
  });
  try {
    const plans = await api('/license/plans');
    const money = (n) => (n || n === 0 ? '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 }) : '');
    $('#lcPlans').innerHTML = plans.length ? `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px">${plans.map((p) => {
      const y = p.cycles?.yearly; const m = p.cycles?.monthly; const t = p.term; const cur = lic.plan && p.name && lic.plan.toLowerCase() === String(p.name).toLowerCase();
      const per = /number/i.test(p.unit || p.unitLabel || '') ? 'WhatsApp number' : (p.unit || 'user').replace(/s$/, '');
      const termText = p.fixedDays === 365 ? 'year' : `${p.fixedDays} days`;
      return `<div style="border:1px solid ${cur ? 'var(--green, #16a34a)' : 'var(--bd)'};border-radius:12px;padding:14px;display:flex;flex-direction:column;gap:6px">
        <div style="display:flex;align-items:center;gap:6px"><b class="grow" style="font-size:15px">${esc(p.name)}</b>${cur ? '<span class="pill ok">Current</span>' : ''}</div>
        ${p.fixedDays ? `<div style="font-size:20px;font-weight:700">${money(t?.subtotal ?? p.price)}<span class="mut" style="font-size:12px;font-weight:400"> + GST per ${esc(per)} / ${esc(termText)}</span></div>
        <div class="mut" style="font-size:12px">${t ? `${money(t.total)} incl. GST · ` : ''}valid ${p.fixedDays} days · one ${esc(per)} each</div>`
        : `<div style="font-size:20px;font-weight:700">${y ? money(y.perMonth || (y.total / 12)) : money(m?.total ?? p.price)}<span class="mut" style="font-size:12px;font-weight:400"> / month</span></div>
        ${y ? `<div class="mut" style="font-size:12px">${money(y.total)} billed yearly incl. GST${y.discountPct ? ` · save ${y.discountPct}%` : ''}</div>` : ''}`}
        <div class="mut" style="font-size:12px">Per WhatsApp number · includes the admin's login${(p.userPrice ?? lic.userPrice) ? ` · extra users ₹${Number(p.userPrice ?? lic.userPrice).toLocaleString('en-IN')} + GST / ${p.fixedDays ? esc(termText) : 'month'}` : ''}</div>
        <ul style="margin:4px 0;padding-left:18px;font-size:12.5px">${(p.features || []).slice(0, 6).map((f) => `<li>${esc(typeof f === 'string' ? f : f.label || f.name || '')}</li>`).join('')}</ul>
        ${cur && lic.active ? `<a class="btn sec" style="margin-top:auto;text-align:center" href="${esc(lic.portalUrl)}" target="_blank" rel="noopener" title="Sign in to the Licentic portal and use Renew now (your users and numbers carry over)">Renew in Licentic portal</a>`
        : p.checkoutUrl ? `<a class="btn${cur ? ' sec' : ''}" style="margin-top:auto;text-align:center" href="${esc(p.checkoutUrl)}" target="_blank" rel="noopener">${cur ? 'Renew' : 'Buy'} ${esc(p.name)}</a>` : '<span class="mut" style="font-size:12px;margin-top:auto">Contact us for this plan</span>'}</div>`; }).join('')}</div>`
      : `<div>No plans published yet. <a href="${esc(lic.portalUrl)}" target="_blank" rel="noopener">Open the Licentic portal</a> or raise a ticket under Support.</div>`;
  } catch (e) { $('#lcPlans').innerHTML = `<div style="color:var(--red)">Could not load plans: ${esc(e.message)}</div><a href="${esc(lic.portalUrl)}" target="_blank" rel="noopener">Open the Licentic portal</a>`; }
}

/* ---------- Support tickets ---------- */
const TICKET_TYPES = [['TECHNICAL_SUPPORT', 'Technical problem'], ['BUG_REPORT', 'Something is not working (bug)'], ['BILLING_QUESTION', 'Billing / subscription'], ['FEATURE_REQUEST', 'Feature request'],
  ['SALES_INQUIRY', 'Sales question'], ['DEMO_REQUEST', 'Book a demo / training'], ['ENTERPRISE_CUSTOM_PLAN', 'Enterprise / custom plan'], ['OTHER', 'Other']];
async function pageSupport() {
  const data = await api('/support/tickets').catch((e) => ({ tickets: [], syncError: e.message }));
  const list = data.tickets || [];
  const tl = (k) => (TICKET_TYPES.find((t) => t[0] === k) || [k, k])[1];
  const sp = (s) => ({ OPEN: '<span class="pill blue">Open</span>', IN_PROGRESS: '<span class="pill">In progress</span>', WAITING_ON_CUSTOMER: '<span class="pill blue">Waiting for your reply</span>', RESOLVED: '<span class="pill ok">Resolved</span>', CLOSED: '<span class="pill">Closed</span>', NOT_SENT: '<span class="pill bad">Not sent</span>' }[s] || `<span class="pill">${esc(s)}</span>`);
  $('#main').innerHTML = `<div class="grid g2" style="align-items:start"><div class="card"><h3>Raise a ticket</h3><p class="mut" style="margin-top:0">Goes straight to our support team. We reply on your email / phone from the Business profile${lic.email ? ` and your Licentic account (${esc(lic.email)})` : ''}.</p>
      <label class="f">What is it about?</label><select id="tkType">${TICKET_TYPES.map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select>
      <label class="f">Subject</label><input id="tkSub" maxlength="150" placeholder="e.g. Invoice PDF not sent after saving in Tally">
      <label class="f">Describe the problem</label><textarea id="tkMsg" rows="6" placeholder="What did you do, what happened, and what did you expect? Voucher numbers and screenshots help."></textarea>
      <label style="display:flex;gap:8px;align-items:center;margin:10px 0"><input type="checkbox" id="tkAtt" checked> Attach system details (WhatsApp &amp; Tally status, plan, recent failures; no customer data)</label>
      <button id="tkGo">${ic('send')} Send ticket</button></div>
    <div class="card"><h3>Your tickets</h3>${list.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Date</th><th>Subject</th><th>Status</th></tr></thead><tbody>${list.map((t) => `<tr>
        <td style="white-space:nowrap">${ago(t.created_at)}</td><td><b>${esc(t.subject)}</b><div class="mut" style="font-size:12px">${esc(tl(t.type))}${t.remote_id ? ` · Ticket ${esc(t.ref || String(t.remote_id).slice(-6).toUpperCase())}` : ''}${t.by_name ? ' · ' + esc(t.by_name) : ''}</div>${t.error ? `<div style="color:var(--red);font-size:12px">${esc(t.error)}</div>` : ''}</td>
        <td>${sp(t.status)}${t.status === 'NOT_SENT' ? ` <button class="ghost sm" data-retry="${t.id}">Retry</button>` : ''}${t.remote_id ? `<div><button class="ghost sm" data-conv="${t.id}" style="margin-top:4px">${t.replies.length ? `${t.replies.length} repl${t.replies.length === 1 ? 'y' : 'ies'}` : 'Open'}</button></div>` : ''}</td></tr>
        <tr data-convrow="${t.id}" style="display:none"><td colspan="3" style="background:var(--bg2, #f6f7f9)">
          <div style="white-space:pre-wrap;font-size:13px;padding:8px 10px;border-radius:8px;background:var(--card, #fff);margin-bottom:6px"><b>You</b> · ${ago(t.created_at)}<br>${esc(t.message.split('\n\n--- System details')[0])}</div>
          ${t.replies.map((m) => `<div style="white-space:pre-wrap;font-size:13px;padding:8px 10px;border-radius:8px;margin:0 ${m.from !== 'CUSTOMER' ? '0 6px 24px' : '24px 6px 0'};background:${m.from !== 'CUSTOMER' ? 'var(--brand-l, #e7f6ee)' : 'var(--card, #fff)'}"><b>${m.from === 'SYSTEM' ? 'Update' : m.from === 'SUPPORT' ? `${esc(m.name || 'Support')} (support)` : 'You'}</b> · ${ago(m.createdAt)}<br>${esc(m.message)}</div>`).join('')}
          ${t.status === 'CLOSED' ? '<div class="mut" style="font-size:12px">This ticket is closed. Raise a new ticket if you need more help.</div>'
            : data.signedIn ? `<textarea rows="2" data-replytxt="${t.id}" placeholder="Reply to support…" style="margin-top:4px"></textarea><button class="sm" data-reply="${t.id}" style="margin-top:6px">${ic('send')} Send reply</button>` : '<div class="mut" style="font-size:12px">Sign in to Licentic on the Subscription page to reply here.</div>'}
        </td></tr>`).join('')}</tbody></table></div>`
      : empty('info', 'No tickets yet', 'Problems, questions or ideas: send them on the left.')}
      <div class="hint" style="margin-top:8px">${data.signedIn ? 'Status and replies from support update here (and come by email).' : 'Replies come by email. Sign in to Licentic (Subscription page) to see them here too.'}${data.syncError ? ` <span style="color:var(--red)">${esc(data.syncError)}</span>` : ''}</div></div></div>`;
  $('#tkGo').onclick = async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try { await api('/support/tickets', { method: 'POST', body: { type: $('#tkType').value, subject: $('#tkSub').value, message: $('#tkMsg').value, attach: $('#tkAtt').checked } }); toast('Ticket sent to support', 'ok'); return pageSupport(); }
    catch (err) { toast(err.message, 'err'); b.disabled = false; if (/Saved/.test(err.message)) pageSupport(); }
  };
  $$('[data-conv]').forEach((x) => (x.onclick = () => { const row = $(`[data-convrow="${x.dataset.conv}"]`); row.style.display = row.style.display === 'none' ? '' : 'none'; }));
  $$('[data-reply]').forEach((x) => (x.onclick = async () => {
    const id = x.dataset.reply; x.disabled = true;
    try { await api(`/support/tickets/${id}/reply`, { method: 'POST', body: { message: $(`[data-replytxt="${id}"]`).value } }); toast('Reply sent to support', 'ok'); await pageSupport(); const row = $(`[data-convrow="${id}"]`); if (row) row.style.display = ''; }
    catch (e) { toast(e.message, 'err'); x.disabled = false; }
  }));
  $$('[data-retry]').forEach((x) => (x.onclick = async () => { try { await api(`/support/tickets/${x.dataset.retry}/retry`, { method: 'POST' }); toast('Ticket sent', 'ok'); } catch (e) { toast(e.message, 'err'); } pageSupport(); }));
}

/* ---------- Buy more users / WhatsApp numbers on the plan (Licentic "Add more", paid with Razorpay Checkout here) ---------- */
let rzpScript = null;
const loadRazorpay = () => window.Razorpay ? Promise.resolve(window.Razorpay) : (rzpScript ||= new Promise((resolve, reject) => {
  const sc = document.createElement('script'); sc.src = 'https://checkout.razorpay.com/v1/checkout.js';
  sc.onload = () => resolve(window.Razorpay); sc.onerror = () => { rzpScript = null; reject(new Error('Could not load the payment window. Check the internet connection.')); };
  document.body.appendChild(sc);
}));
async function payWithRazorpay(order, description, prefill) {
  const Razorpay = await loadRazorpay();
  return new Promise((resolve, reject) => {
    new Razorpay({ key: order.key, order_id: order.orderId, amount: order.amountInPaise, currency: order.currency || 'INR', name: order.product || 'Tally WhatsApp Connector',
      description, prefill, handler: resolve, modal: { ondismiss: () => reject(Object.assign(new Error('Payment cancelled'), { cancelled: true })) } }).open();
  });
}
async function buyMore(focus = 'users') {
  const m = modal({ title: 'Add to your plan', body: loading(3), wide: true });
  const body = $('.modal-b', m.el);
  let info;
  try { info = await api('/license/extras'); } catch (e) {
    body.innerHTML = `<p style="color:var(--red);margin-top:0">${esc(e.message)}</p><p class="mut">You can also buy in the <a href="${esc(lic.addUsersUrl || lic.portalUrl)}" target="_blank" rel="noopener">Licentic portal</a> and then press <b>Check again</b> on Subscription.</p>`;
    return;
  }
  const items = (info.items || []).filter((i) => i.oneMore);
  const hasUsers = items.some((i) => i.kind === 'users');
  const money = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (!items.length) {
    body.innerHTML = info.status && info.status !== 'active'
      ? `<p style="margin-top:0">Nothing can be added: the licence is ${esc(info.status)}. Renew it under Subscription first.</p>`
      : `<p style="margin-top:0">Nothing is sold on your current plan${lic.plan ? ` (<b>${esc(lic.plan)}</b>)` : ''}. A free trial already includes its WhatsApp numbers and users (${lic.numbers || 1} number${lic.numbers === 1 ? '' : 's'}, ${lic.users || 1} user${lic.users === 1 ? '' : 's'}).</p><p class="mut">To add more, buy the paid plan under <a href="#subscription">Subscription</a> (or in the <a href="${esc(authOpts?.workspace?.portal || lic.portalUrl)}">portal</a>). Your workspace moves to it by itself, with all its data.</p>`;
    $('a[href="#subscription"]', body)?.addEventListener('click', () => m.close());
    return;
  }
  body.innerHTML = `
    ${!hasUsers && focus === 'users' ? `<div class="hint" style="margin:0 0 12px;padding:10px 12px;border-radius:8px;background:var(--amber-l)">Extra users can't be bought on this plan yet: the plan has no Users option in Licentic (add-on code <b>dashboard-users</b>). Once it is added, buy as many users as you need here, ${'₹'}${Number(lic.userPrice || 500).toLocaleString('en-IN')} + GST each per year.</div>` : ''}
    ${items.map((it) => `<div class="list-item" style="gap:12px;align-items:center;${it.kind === focus ? 'background:var(--hover);border-radius:10px' : ''}">
      <div class="grow"><b>${esc(it.label)}</b> <span class="mut">(now ${it.current})</span>
        <div class="mut" style="font-size:12px">${money(it.oneMore.total)} incl. GST each, until ${esc(info.endText || '')}</div></div>
      <input type="number" min="1" max="100" value="1" data-qty="${esc(it.slug)}" style="width:76px">
      <span class="nowrap" data-total="${esc(it.slug)}" style="min-width:110px;text-align:right;font-weight:600">${money(it.oneMore.total)}</span>
      <button data-buy="${esc(it.slug)}">Buy</button></div>`).join('')}
    <p class="hint" style="margin-bottom:0">Priced for the days left on your plan; your renewal then includes them. Payment by Razorpay; Licentic emails the GST invoice. The new places appear here within a minute.</p>`;
  const qtyOf = (slug) => Math.min(100, Math.max(1, Math.floor(Number($(`[data-qty="${slug}"]`, m.el).value) || 1)));
  $$('[data-qty]', m.el).forEach((inp) => {
    inp.addEventListener('wheel', (e) => e.preventDefault(), { passive: false }); // the mouse wheel never changes how many
    inp.oninput = () => { const it = items.find((x) => x.slug === inp.dataset.qty); $(`[data-total="${inp.dataset.qty}"]`, m.el).textContent = money(it.oneMore.total * qtyOf(it.slug)); };
  });
  $$('[data-buy]', m.el).forEach((b) => (b.onclick = async () => {
    const it = items.find((x) => x.slug === b.dataset.buy); const add = qtyOf(it.slug);
    const before = { users: lic.users, numbers: lic.numbers };
    $$('[data-buy]', m.el).forEach((x) => (x.disabled = true)); b.innerHTML = '<span class="spin"></span> Opening payment…';
    try {
      const order = await api('/license/extras/order', { method: 'POST', body: { slug: it.slug, add } });
      const paid = await payWithRazorpay(order, `${add} more ${String(it.label).toLowerCase()}`, { name: info.name || me?.name, email: info.email || me?.email });
      await api('/license/extras/verify', { method: 'POST', body: paid });
      m.close();
      toast(`Payment received. ${it.label} go up to ${it.current + add} in a moment.`, 'ok');
      // Licentic raises the limit when Razorpay confirms (seconds): read it a few times, then redraw the page
      for (let i = 0; i < 8; i++) {
        await sleep(4000);
        try { lic = await api('/license/check', { method: 'POST' }); } catch { /* try again */ }
        if (lic.users !== before.users || lic.numbers !== before.numbers) break;
      }
      paintLic(); route();
    } catch (e) {
      if (!e.cancelled) toast(e.message, 'err');
      $$('[data-buy]', m.el).forEach((x) => (x.disabled = false)); b.textContent = 'Buy';
    }
  }));
}

/* ---------- Team ---------- */
async function pageTeam() {
  [users, lic] = await Promise.all([api('/users'), api('/license').catch(() => lic)]);
  const activeN = users.filter((u) => u.active).length; const full = !!lic.users && activeN >= lic.users;
  $('#main').innerHTML = `<div class="card p0"><div style="padding:16px 18px;display:flex;align-items:center;gap:10px;flex-wrap:wrap"><h3 class="grow" style="margin:0">${users.length} team member${users.length === 1 ? '' : 's'}${lic.users ? `<span class="mut" style="font-size:13px;font-weight:400"> · ${activeN} of ${lic.users} paid user${lic.users === 1 ? '' : 's'} in use</span>` : ''}</h3>${isAdmin() ? `${full ? `<a class="btn" id="ubuy" href="${lic.active ? '#' : '#subscription'}" title="Choose how many, pay online here (Razorpay); the places appear by themselves">${ic('plus')} Buy more users${lic.userPrice ? ` (₹${Number(lic.userPrice).toLocaleString('en-IN')} + GST per user / year)` : ''}</a>` : ''}<button id="uadd" class="${full ? 'sec' : ''}">${ic('plus')} Add member</button>` : ''}</div>
    ${isAdmin() && !lic.active && !lic.safeMode ? `<div style="margin:0 18px 14px;padding:10px 14px;border-radius:8px;background:var(--amber-l)">${ic('alert')} No active plan is linked yet, so members cannot be added. <a href="#subscription">Open Subscription</a>: buy the plan (₹${Number(lic.numberPrice || 2400).toLocaleString('en-IN')} + GST per WhatsApp number per year, the admin included; extra users ₹${Number(lic.userPrice || 500).toLocaleString('en-IN')} + GST each), or sign in with the Licentic account your licence was issued to.</div>` : ''}
    <table class="tbl"><thead><tr><th>Member</th><th>Role</th><th>Open chats</th><th>Messages sent</th><th>Status</th><th></th></tr></thead><tbody>
    ${users.map((u) => `<tr><td><div style="display:flex;gap:10px;align-items:center">${avatar(u.name)}<div><b>${esc(u.name)}</b>${u.id === me.id ? ' <span class="pill">You</span>' : ''}<div class="mut" style="font-size:12px">${esc(u.email)}</div></div></div></td>
      <td>${u.role === 'admin' ? '<span class="pill blue">Admin</span>' : '<span class="pill">Agent</span>'}</td><td>${u.open_chats}</td><td>${u.sent}</td><td>${!u.active ? '<span class="pill bad">Disabled</span>' : u.overPlan ? `<span class="pill bad" title="Beyond the users your plan pays for: ${u.role === 'admin' ? 'can sign in only to Subscription, Team and Support' : 'cannot sign in'}. Add users under Subscription, or disable a member.">Not in plan</span>` : '<span class="pill ok">Active</span>'}</td>
      <td class="right nowrap">${isAdmin() || u.id === me.id ? `<button class="ghost sm" data-pw="${u.id}">Change password</button>` : ''}${isAdmin() && u.id !== me.id ? ` <button class="ghost sm" data-role="${u.id}" data-r="${u.role === 'admin' ? 'agent' : 'admin'}">Make ${u.role === 'admin' ? 'agent' : 'admin'}</button> <button class="sec sm" data-tog="${u.id}" data-a="${u.active ? 0 : 1}">${u.active ? 'Disable' : 'Enable'}</button>` : ''}</td></tr>`).join('')}
    </tbody></table></div>
    <div class="card"><h3>Roles</h3><div class="grid g2"><div><b>Admin</b><p class="mut" style="margin:4px 0 0">Everything, including the subscription, automation, settings, team and every WhatsApp number with all its chats.</p></div><div><b>Agent</b><p class="mut" style="margin:4px 0 0">Send documents and reply to chats on the WhatsApp numbers an admin gives them: all chats of a number, or its unassigned chats and chats assigned to them. Their own WhatsApp, if linked, is theirs to see.</p></div></div>
      ${isAdmin() ? `<p class="hint" style="margin-bottom:0">${ic('phone')} Choose who sees which number in <a href="#settings?tab=numbers">Settings → WhatsApp numbers</a>.</p>` : ''}</div>`;
  // the plan in Licentic has no Users add-on: extra users can't be bought on their own, but each WhatsApp number
  // includes one user, so offer that (and say why) instead of a button that leads to nothing to buy
  if ($('#ubuy') && lic.active) {
    $('#ubuy').addEventListener('click', (e) => { e.preventDefault(); buyMore('users'); });
  }
  $('#uadd')?.addEventListener('click', () => {
    if (full) return toast(`Your plan pays for ${lic.users} user${lic.users === 1 ? '' : 's'} and all are in use. Add users under Subscription, or disable a member first.`, 'err');
    const m = modal({ title: 'Add team member', body: `<label class="f">Full name</label><input id="un" maxlength="80"><label class="f">Email (login)</label><input id="ue" type="email" maxlength="254"><label class="f">First password</label><input id="up" type="password" maxlength="128" autocomplete="new-password">
      <div class="hint">At least 8 characters with letters and numbers. They choose their own password at the first sign-in.</div>
      <label class="f">Role</label><select id="ur"><option value="agent">Agent: chats & sending</option><option value="admin">Admin: full access</option></select>`, foot: '<button class="sec" data-c>Cancel</button><button data-ok>Add member</button>' });
    $('[data-c]', m.el).onclick = () => m.close();
    $('[data-ok]', m.el).onclick = async () => { try { await api('/users', { method: 'POST', body: { name: $('#un').value, email: $('#ue').value, password: $('#up').value, role: $('#ur').value } }); m.close(); toast('Member added', 'ok'); pageTeam(); } catch (e) { toast(e.message, 'err'); } };
  });
  $$('[data-tog]').forEach((b) => (b.onclick = async () => { try { await api('/users/' + b.dataset.tog, { method: 'PATCH', body: { active: b.dataset.a === '1' } }); } catch (e) { toast(e.message, 'err'); } pageTeam(); }));
  $$('[data-role]').forEach((b) => (b.onclick = async () => { try { await api('/users/' + b.dataset.role, { method: 'PATCH', body: { role: b.dataset.r } }); toast('Role changed', 'ok'); } catch (e) { toast(e.message, 'err'); } pageTeam(); }));
  $$('[data-pw]').forEach((b) => (b.onclick = async () => { const p = await promptBox('Change password', 'New password (at least 8 characters, letters and numbers)'); if (!p) return; if (p.length < 8) return toast('Use at least 8 characters', 'err');
    try { const r = await api('/users/' + b.dataset.pw, { method: 'PATCH', body: { password: p } }); if (r.token) { token = r.token; try { localStorage.setItem('token', token); } catch { /* */ } } toast(Number(b.dataset.pw) === me.id ? 'Password updated' : 'Password set. They will choose their own at the next sign-in.', 'ok'); } catch (e) { toast(e.message, 'err'); } }));
}

/* ---------- Settings ---------- */
const TPL = { invoice: ['Sales invoice', 'Sent with Sales vouchers'], salesOrder: ['Sales order', 'Order confirmation to customers'], purchaseOrder: ['Purchase order', 'Sent to suppliers'],
  quotation: ['Quotation', 'Voucher types named Quotation'], proforma: ['Proforma invoice', 'Voucher types named Proforma'], deliveryNote: ['Delivery note', 'With E-Way Bill / dispatch details'],
  receipt: ['Payment received', 'Thank-you on Receipt vouchers'], voucher: ['Other vouchers', 'Credit/Debit notes, Purchase, etc.'], ledger: ['Ledger statement', 'Account statement'], reminder: ['Payment reminder', 'Outstanding reminder'], confirmation: ['Confirmation of accounts', 'Balance confirmation letter'], report: ['Reports', 'Balance Sheet / P&L'] };
const TPL_VARS = { invoice: ['party', 'type', 'number', 'date', 'amount', 'payment', 'dispatch', 'business'], salesOrder: ['party', 'number', 'date', 'amount', 'payment', 'business'], purchaseOrder: ['party', 'number', 'date', 'amount', 'business'],
  quotation: ['party', 'number', 'date', 'amount', 'business'], proforma: ['party', 'number', 'date', 'amount', 'payment', 'business'], deliveryNote: ['party', 'number', 'date', 'dispatch', 'business'],
  receipt: ['party', 'number', 'date', 'amount', 'business'], voucher: ['party', 'type', 'number', 'date', 'amount', 'dispatch', 'business'], ledger: ['party', 'balance', 'amount', 'period', 'payment', 'business'], reminder: ['party', 'amount', 'bills', 'ageing', 'payment', 'business'], confirmation: ['party', 'balance', 'date', 'period', 'business'], report: ['report', 'period', 'business'] };
const SAMPLE = { dispatch: '🚚 E-Way Bill *331001234567* (05 Dec 2026) · Vehicle MH12AB1234 · VRL Logistics · LR/Doc 5521', party: 'Sharma Traders', type: 'Sales', number: 'INV-101', date: '20 Nov 2026', amount: '₹49,560.00', balance: '₹64,560.00 Dr', period: ' for 01 Apr 2026 to 03 Dec 2026', report: 'Balance Sheet',
  bills: 'Pending bills:\n• INV-087 (10 Oct 2026, due 09 Nov 2026) – ₹15,000.00 – *26 days overdue*', ageing: '16-30 days overdue: ₹15,000', payment: '💳 Pay online: https://rzp.io/l/demo\n📱 UPI: *yourname@upi* (or scan the QR code in the PDF)' };
const fillTpl = (t, v) => String(t || '').replace(/\{(\w+)\}/g, (m, k) => (v[k] !== undefined ? v[k] : m)).replace(/\n{3,}/g, '\n\n').trim();

/* ---------- Settings → WhatsApp numbers (several numbers, who can see each) ---------- */
const LEVEL_TXT = { all: 'All chats', assigned: 'Unassigned + own chats', none: 'No access' };
const SCOPE_TXT = { full: 'Full WhatsApp history', tally: 'Tally messages only' };
const waPill = (a) => { const s = a.state?.status;
  return a.paused ? '<span class="pill bad">Paused</span>' : s === 'connected' ? '<span class="pill ok">● Connected</span>' : s === 'qr' ? '<span class="pill warn">Waiting for scan</span>'
    : s === 'connecting' ? '<span class="pill">Connecting…</span>' : '<span class="pill">Not linked</span>'; };
async function paneNumbers(P) {
  const admin = isAdmin();
  const [r, team] = await Promise.all([api('/wa/accounts'), admin ? api('/users').catch(() => users) : Promise.resolve(users)]);
  waAccounts = r.accounts || [];
  const access = admin ? Object.fromEntries(await Promise.all(waAccounts.map(async (a) => [a.id, await api(`/wa/accounts/${a.id}/access`).catch(() => [])]))) : {};
  if (!document.body.contains(P)) return;
  const seen = (a) => { const list = (access[a.id] || []).filter((u) => u.active && u.level !== 'none' && !u.fixed);
    return `Admins${a.owner_name ? `, ${esc(a.owner_name)} (owner)` : ''}${list.map((u) => `, ${esc(u.name)} <span class="mut">(${LEVEL_TXT[u.level].toLowerCase()}${u.scope === 'tally' ? ', Tally messages only' : ''})</span>`).join('')}`; };
  const card = (a) => { const s = a.state || {}; const num = a.phone || (s.me?.id || '').split(/[:@]/)[0];
    return `<div class="card" data-acc="${a.id}"><div class="card-h">${avatar(a.name, 40)}<div class="grow" style="min-width:0;margin-left:10px"><b>${esc(a.name)}</b> ${a.is_default ? '<span class="pill blue">Main</span>' : ''}
        <div class="mut" style="font-size:12.5px">${a.kind === 'personal' ? `${ic('user')} ${esc(a.owner_name || '')}'s own WhatsApp` : `${ic('store')} Company number`}${num ? ` · +${esc(num)}` : ''} · ${a.chats} chat${a.chats === 1 ? '' : 's'}</div></div>${waPill(a)}</div>
      ${a.paused ? `<div class="auth-note" style="margin-bottom:10px">${ic('alert')}<span>${esc(a.paused)}</span></div>` : ''}
      ${a.manage && s.status === 'qr' && s.qr ? `<div class="qr-box" style="margin-bottom:8px"><img src="${s.qr}" alt="WhatsApp QR code"><ol><li>Open <b>WhatsApp</b> on ${a.kind === 'personal' ? `${esc(a.owner_name || 'the')}'s` : 'the company'} phone</li><li>Tap <b>⋮ Menu</b> or <b>Settings</b> → <b>Linked devices</b></li><li>Tap <b>Link a device</b> and point the phone at this code</li></ol></div>${WA_RISK}` : ''}
      ${a.kind === 'company' ? `<div class="hint" style="margin:0 0 4px">${ic('book')} Tally companies sending from it: ${a.companies?.length ? a.companies.map(esc).join(', ') : '<span class="mut">none</span>'}</div>` : ''}
      ${admin ? `<div class="hint" style="margin:0 0 10px">Who can see its chats: ${seen(a)}</div>` : `<div class="hint" style="margin:0 0 10px">Your access: ${LEVEL_TXT[a.level] || ''} · ${SCOPE_TXT[a.scope] || SCOPE_TXT.full}</div>`}
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${a.manage && !a.paused && s.status !== 'connected' && s.status !== 'qr' ? `<button class="sm" data-link="${a.id}">${ic('link')} Link this number</button>` : ''}
        ${a.manage && s.status === 'qr' ? `<button class="sec sm" data-pair="${a.id}">Link with phone number instead</button>` : ''}
        ${a.manage && s.status === 'connected' ? `<button class="sec sm" data-out="${a.id}">Disconnect</button>` : ''}
        ${admin ? `<button class="sec sm" data-acl="${a.id}">${ic('users')} Who can see</button><button class="ghost sm" data-ed="${a.id}">Edit</button>` : ''}
        ${admin && !a.is_default && a.kind === 'company' ? `<button class="ghost sm" data-main="${a.id}" title="Tally, automation and reminders send from the main number">Make main</button>` : ''}
        ${admin && !a.is_default ? `<button class="ghost sm" data-rm="${a.id}" title="Remove">${ic('x')}</button>` : ''}
      </div></div>`; };
  P.innerHTML = `<div class="card" style="background:var(--brand-l);border:0"><div style="display:flex;gap:12px;align-items:flex-start"><span style="color:var(--brand-d)">${ic('phone')}</span><div class="grow">
      <b>Link several WhatsApp numbers</b>: a <b>Company number</b> shared by the team, or a team member's <b>own WhatsApp</b>. Every chat on a linked number, groups included, comes into the Inbox.
      For each number the admin chooses who can see it: <b>All chats</b> or <b>Unassigned + own chats</b> (chats assigned to them), and what they read: the <b>Full WhatsApp history</b> or <b>Tally messages only</b>. Admins see every number; the owner of an individual number always sees its chats.
      Each Tally company sends its documents, automation and reminders from the Company number chosen for it (default: the <b>Main</b> number); a campaign or a new chat can pick any number.
      ${admin ? `<div class="hint" style="margin-top:6px">${ic('book')} One plan per Tally serial number covers every company of that Tally. It is priced per WhatsApp number (more numbers: Subscription &gt; Add WhatsApp numbers)${r.serial?.serial ? ` (this Tally: serial <b>${esc(r.serial.serial)}</b>${r.serial.companies.length ? `, companies: ${r.serial.companies.map(esc).join(', ')}` : ''})` : r.serial?.edu ? ' (this Tally is in Educational mode: no serial number)' : ''}. Choose which number each company sends from in <a href="#settings?tab=companies">Settings → Companies</a>.</div>` : ''}
      ${r.safeMode ? '<div class="hint" style="margin-top:6px">Safe mode: numbers are simulated, nothing is sent.</div>' : ''}</div>
      ${admin ? `<button id="naAdd">${ic('plus')} Add number</button>` : ''}</div></div>
    ${waAccounts.map(card).join('') || empty('phone', 'No WhatsApp number you can see', 'Ask an admin to give you access to a number.')}`;

  const again = () => paneNumbers(P);
  let t; window.onWaState = () => { clearTimeout(t); t = setTimeout(() => { if (!document.activeElement?.matches?.('.modal input, .modal select')) again(); }, 400); };
  $$('[data-link]', P).forEach((b) => (b.onclick = async () => { b.disabled = true; try { await api(`/wa/accounts/${b.dataset.link}/link`, { method: 'POST' }); toast('Preparing the QR code…'); setTimeout(again, 1500); } catch (e) { toast(e.message, 'err'); b.disabled = false; } }));
  $$('[data-pair]', P).forEach((b) => (b.onclick = async () => {
    const phone = await promptBox('Link with phone number', 'WhatsApp number of this account, with country code', '91', '919876543210'); if (!phone) return;
    try { const x = await api('/wa/pair', { method: 'POST', body: { phone, accountId: Number(b.dataset.pair) } });
      modal({ title: 'Your link code', body: `<div style="text-align:center;font-size:34px;font-weight:800;letter-spacing:4px;margin:10px 0">${esc(x.code)}</div><p class="mut" style="text-align:center">On the phone: WhatsApp → Linked devices → Link a device → <b>Link with phone number instead</b> → enter this code.</p>` });
    } catch (e) { toast(e.message, 'err'); } }));
  $$('[data-out]', P).forEach((b) => (b.onclick = async () => { const a = waAccounts.find((x) => x.id === Number(b.dataset.out));
    if (!await confirmBox(`Disconnect ${esc(a.name)}?`, `The connector stops receiving and sending on this number, and its ${a.chats ?? ''} chat${a.chats === 1 ? '' : 's'} and messages are deleted from the connector (they stay on the phone). This cannot be undone. Link a number to it again any time.`, 'Disconnect and delete chats', true)) return;
    try { await api('/wa/logout', { method: 'POST', body: { accountId: a.id, clearChats: true } }); toast('Disconnected. Chats deleted', 'ok'); again(); } catch (e) { toast(e.message, 'err'); } }));
  $$('[data-main]', P).forEach((b) => (b.onclick = async () => { const a = waAccounts.find((x) => x.id === Number(b.dataset.main));
    if (!await confirmBox(`Make ${esc(a.name)} the main number?`, 'Documents from Tally, automatic sending, reminders and summaries will go out from this number.', 'Make main')) return;
    try { await api(`/wa/accounts/${a.id}/default`, { method: 'POST' }); toast('Main number changed', 'ok'); waState = (await api('/wa/state')); paintChips(); again(); } catch (e) { toast(e.message, 'err'); } }));
  $$('[data-rm]', P).forEach((b) => (b.onclick = async () => { const a = waAccounts.find((x) => x.id === Number(b.dataset.rm));
    if (!await confirmBox(`Remove ${esc(a.name)}?`, `The number is disconnected and its ${a.chats} chat${a.chats === 1 ? '' : 's'} and messages are deleted from the connector (they stay on the phone). This cannot be undone.`, 'Remove number', true)) return;
    try { await api(`/wa/accounts/${a.id}`, { method: 'DELETE' }); toast('Number removed', 'ok'); again(); } catch (e) { toast(e.message, 'err'); } }));
  $$('[data-ed]', P).forEach((b) => (b.onclick = () => numberForm(team, waAccounts.find((x) => x.id === Number(b.dataset.ed)), again)));
  $$('[data-acl]', P).forEach((b) => (b.onclick = () => accessForm(waAccounts.find((x) => x.id === Number(b.dataset.acl)), access[Number(b.dataset.acl)] || [], again)));
  $('#naAdd')?.addEventListener('click', () => numberForm(team, null, again));
}
function numberForm(team, a, done) {
  const agents = team.filter((u) => u.active); const members = agents.filter((u) => u.role !== 'admin'); const kind0 = a?.kind || 'company';
  const m = modal({ title: a ? `Edit ${esc(a.name)}` : 'Add a WhatsApp number', body: `
    <label class="f">Whose number is it?</label><div class="seg" id="nkind"><button data-k="company" class="${!a || a.kind === 'company' ? 'on' : ''}">${ic('store')} Company number</button><button data-k="personal" class="${a?.kind === 'personal' ? 'on' : ''}">${ic('user')} A team member's own</button></div>
    <div id="nown" class="${a?.kind === 'personal' ? '' : 'hidden'}"><label class="f">Team member</label><select id="nowner">${agents.map((u) => `<option value="${u.id}" ${a?.owner_id === u.id ? 'selected' : ''}>${esc(u.name)}${u.role === 'admin' ? ' (admin)' : ''}</option>`).join('')}</select>
      <div class="hint">They always see this number's chats and can link it from their own sign-in. Add others under “Who can see”.</div></div>
    <label class="f">Name shown in the Inbox</label><input id="nname" maxlength="60" value="${esc(a?.name || '')}" placeholder="e.g. Sales WhatsApp, Rahul (personal)">
    ${a ? '' : `<div id="nwho" class="${members.length && kind0 === 'company' ? '' : 'hidden'}"><label class="f" style="display:flex;align-items:center;gap:8px">Who can see its chats <span class="mut" style="font-weight:400;font-size:12px">(admins always can)</span>
        <button type="button" class="ghost sm" id="nall" style="margin-left:auto">Select all</button></label>
      <div style="max-height:220px;overflow:auto;border:1px solid var(--bd);border-radius:10px;padding:4px 10px">${members.map((u) => `<label style="display:flex;align-items:center;gap:10px;padding:6px 0;cursor:pointer"><input type="checkbox" data-see="${u.id}" checked style="width:auto">${avatar(u.name, 26)}<span><b>${esc(u.name)}</b> <span class="mut" style="font-size:12px">${esc(u.email)}</span></span></label>`).join('')}</div>
      <div class="hint">Ticked members see <b>every chat and group</b> on this number with its <b>full history</b>. Change it any time under “Who can see”.</div></div>
    <p class="hint">After adding, link it by scanning the QR code with that phone (or with a pairing code). The phone's chat history is copied in while it links.</p>${WA_RISK}`}`,
  foot: `<button class="sec" data-c>Cancel</button><button data-ok>${a ? 'Save' : 'Add number'}</button>` });
  let kind = a?.kind || 'company';
  $$('#nkind button', m.el).forEach((b) => (b.onclick = () => { kind = b.dataset.k; $$('#nkind button', m.el).forEach((x) => x.classList.toggle('on', x === b)); $('#nown', m.el).classList.toggle('hidden', kind !== 'personal'); $('#nwho', m.el)?.classList.toggle('hidden', kind !== 'company' || !members.length);
    if (kind === 'personal' && !$('#nname', m.el).value) $('#nname', m.el).value = `${$('#nowner', m.el).selectedOptions[0]?.text.replace(' (admin)', '') || ''} (personal)`; }));
  $('#nowner', m.el).onchange = () => { const n = $('#nname', m.el); if (!n.value || / \(personal\)$/.test(n.value)) n.value = `${$('#nowner', m.el).selectedOptions[0]?.text.replace(' (admin)', '') || ''} (personal)`; };
  $('#nall', m.el)?.addEventListener('click', () => { const boxes = $$('[data-see]', m.el); const on = !boxes.every((x) => x.checked); boxes.forEach((x) => (x.checked = on)); });
  $('[data-c]', m.el).onclick = () => m.close();
  $('[data-ok]', m.el).onclick = async () => {
    const body = { name: $('#nname', m.el).value, kind, ownerId: kind === 'personal' ? Number($('#nowner', m.el).value) : null };
    const see = !a && kind === 'company' ? $$('[data-see]', m.el).filter((x) => x.checked).map((x) => ({ userId: Number(x.dataset.see), level: 'all', scope: 'full' })) : [];
    try {
      const x = a ? await api(`/wa/accounts/${a.id}`, { method: 'PATCH', body }) : await api('/wa/accounts', { method: 'POST', body });
      if (see.length) await api(`/wa/accounts/${x.id}/access`, { method: 'PUT', body: { users: see } }).catch((e) => toast('Number added, but access was not saved: ' + e.message, 'err'));
      m.close(); toast(a ? 'Saved' : see.length ? `Number added · ${see.length} member${see.length === 1 ? '' : 's'} can see all its chats` : 'Number added', 'ok');
      if (!a) await api(`/wa/accounts/${x.id}/link`, { method: 'POST' }).catch((e) => toast(e.message, 'err')); // show its QR code
      await loadWaAccounts(); done();
    } catch (e) { toast(e.message, 'err'); }
  };
}
function accessForm(a, rows, done) {
  const m = modal({ title: `Who can see ${esc(a.name)}`, wide: true, body: `<p class="mut" style="margin-top:0">Choose for each team member. <b>All chats</b>: every chat and group on this number. <b>Unassigned + own chats</b>: chats nobody is assigned to, and chats assigned to them.</p>
    <p class="mut">What they read: <b>Full WhatsApp history</b>: everything on this number, including messages typed on the phone and customers' replies. <b>Tally messages only</b>: what was sent from Tally (invoices, statements, reminders, Alt+W messages), the customer's replies to it, and what they send themselves. Messages typed on the phone and other team members' messages stay hidden, and so do chats without a Tally message. Admins always see everything.</p>
    <table class="tbl"><thead><tr><th>Member</th><th style="width:220px">Access</th><th style="width:210px">Shows</th></tr></thead><tbody>${rows.map((u) => `<tr><td><div style="display:flex;gap:10px;align-items:center">${avatar(u.name, 28)}<div><b>${esc(u.name)}</b>${u.active ? '' : ' <span class="pill bad">Disabled</span>'}<div class="mut" style="font-size:12px">${esc(u.email)}</div></div></div></td>
      <td>${u.fixed ? `<span class="pill ${u.fixed === 'admin' ? 'blue' : 'ok'}">All chats (${u.fixed === 'admin' ? 'admin' : 'owner'})</span>` : `<select data-u="${u.id}">${['none', 'assigned', 'all'].map((l) => `<option value="${l}" ${u.level === l ? 'selected' : ''}>${LEVEL_TXT[l]}</option>`).join('')}</select>`}</td>
      <td>${u.fixed ? `<span class="pill">${SCOPE_TXT.full}</span>` : `<select data-sc="${u.id}" ${u.level === 'none' ? 'disabled' : ''}>${['full', 'tally'].map((sc) => `<option value="${sc}" ${(u.scope || 'full') === sc ? 'selected' : ''}>${SCOPE_TXT[sc]}</option>`).join('')}</select>`}</td></tr>`).join('')}</tbody></table>`,
  foot: '<button class="sec" data-c>Cancel</button><button data-ok>Save access</button>' });
  $('[data-c]', m.el).onclick = () => m.close();
  $$('[data-u]', m.el).forEach((s) => (s.onchange = () => { const sc = $(`[data-sc="${s.dataset.u}"]`, m.el); if (sc) sc.disabled = s.value === 'none'; }));
  $('[data-ok]', m.el).onclick = async () => {
    try { await api(`/wa/accounts/${a.id}/access`, { method: 'PUT', body: { users: $$('[data-u]', m.el).map((s) => ({ userId: Number(s.dataset.u), level: s.value, scope: $(`[data-sc="${s.dataset.u}"]`, m.el)?.value || 'full' })) } }); m.close(); toast('Access saved', 'ok'); done(); }
    catch (e) { toast(e.message, 'err'); }
  };
}

async function pageSettings(params) {
  const tab = params.get('tab') || 'business';
  appSettings = await api('/settings');
  const T = [['business', 'store', 'Business profile'], ['numbers', 'phone', 'WhatsApp numbers'], ['companies', 'book', 'Companies'], ...(isAdmin() ? [['tallyusers', 'users', 'Tally users']] : []), ['invoice', 'file', 'Invoice design'], ['templates', 'file', 'Message templates'], ['quick', 'zap', 'Quick replies'], ['labels', 'tag', 'Labels'], ['tally', 'link', 'Tally connection']];
  $('#main').innerHTML = `<div class="tabs">${T.map(([k, i, l]) => `<a href="#settings?tab=${k}" class="${k === tab ? 'on' : ''}">${ic(i)}${l}</a>`).join('')}</div><div id="spane"></div>`;
  const ro = !isAdmin() ? '<div class="card" style="margin-bottom:16px;background:var(--amber-l);border:0">Only administrators can change settings.</div>' : '';
  const save = async (key, body, msg = 'Saved') => { try { appSettings[key] = await api('/settings/' + key, { method: 'PUT', body }); toast(msg, 'ok'); } catch (e) { toast(e.message, 'err'); } };
  const P = $('#spane');
  if (tab === 'numbers') return paneNumbers(P);
  if (tab === 'business') {
    const b = appSettings.business;
    const f = (id, label, ph = '', hint = '') => `<div><label class="f">${label}</label><input id="b_${id}" value="${esc(b[id])}" placeholder="${ph}">${hint ? `<div class="hint">${hint}</div>` : ''}</div>`;
    P.innerHTML = `${ro}<div class="grid g2" style="align-items:start"><div class="card"><h3>Business details</h3><p class="mut" style="margin-top:0">Printed on every PDF and used in messages.</p>
      <div style="display:flex;gap:16px;align-items:center"><label class="logo-up" id="logoBox">${b.logo ? `<img src="${b.logo}">` : `${ic('plus')}<br>Upload logo`}<input type="file" accept="image/png,image/jpeg" id="logoIn" hidden></label>
        <div class="grow"><div class="hint">PNG or JPG, ideally square, under 500 KB.</div>${b.logo ? '<button class="ghost sm" id="logoRm">Remove logo</button>' : ''}</div></div>
      <div class="grid g2" style="gap:0 12px">${f('name', 'Business name', 'My Business Pvt Ltd')}${f('gstin', 'GSTIN', '27ABCDE1234F1Z5')}${f('phone', 'Phone', '+91 98765 43210')}${f('email', 'Email', 'accounts@mybusiness.in')}</div>
      <label class="f">Address</label><textarea id="b_address" rows="2">${esc(b.address)}</textarea>
      <label class="f">Footer message on documents</label><input id="b_footer" value="${esc(b.footer)}"></div>
      <div class="card"><h3>Payments</h3><p class="mut" style="margin-top:0">Customers pay straight from the chat via UPI link & QR code.</p>
      ${f('upiId', 'UPI ID', 'mybusiness@okhdfcbank', 'A QR code and payment link for the exact amount is added to invoices & reminders.')}${f('upiName', 'Name shown in UPI apps', 'My Business')}
      <label class="f">Bank details (printed on PDFs)</label><textarea id="b_bankDetails" rows="4" placeholder="Bank: HDFC Bank&#10;A/c: 50200012345678&#10;IFSC: HDFC0001234">${esc(b.bankDetails)}</textarea>
      <div class="hint">For Razorpay payment links, set RAZORPAY_KEY_ID / SECRET in the .env file.</div></div></div>
      ${isAdmin() ? `<div style="margin-top:16px"><button id="bSave">${ic('check')} Save business profile</button> <button class="sec" id="bPrev">${ic('eye')} Preview a sample invoice</button></div>` : ''}`;
    let logo = b.logo;
    $('#logoIn').onchange = (e) => { const file = e.target.files[0]; if (!file) return; if (file.size > 600000) return toast('Logo must be under 500 KB', 'err');
      const r = new FileReader(); r.onload = () => { logo = r.result; $('#logoBox').innerHTML = `<img src="${logo}"><input type="file" accept="image/png,image/jpeg" id="logoIn" hidden>`; $('#logoIn').onchange = e.target.onchange; }; r.readAsDataURL(file); };
    $('#logoRm')?.addEventListener('click', () => { logo = ''; $('#logoBox').innerHTML = `${ic('plus')}<br>Upload logo`; });
    $('#bSave')?.addEventListener('click', () => { const body = { logo }; ['name', 'gstin', 'phone', 'email', 'address', 'footer', 'upiId', 'upiName', 'bankDetails'].forEach((k) => (body[k] = $('#b_' + k).value.trim())); save('business', body, 'Business profile saved'); });
    $('#bPrev')?.addEventListener('click', async () => { const v = await api('/tally/vouchers?type=Sales').catch(() => []); if (!v.length) return toast('No Sales voucher in Tally to preview', 'err'); previewPdf({ docType: 'voucher', number: v[0].number, voucherType: 'Sales' }); });
  } else if (tab === 'invoice') {
    const d = { ...appSettings.invoice };
    const chk = (k, label) => `<label style="display:flex;gap:8px;align-items:center;margin:6px 0"><input type="checkbox" data-ik="${k}" ${d[k] !== false ? 'checked' : ''}> ${label}</label>`;
    P.innerHTML = `${ro}<div class="grid g2" style="align-items:start">
      <div><div class="card"><h3>Invoice PDF format</h3>
        <div class="seg" id="iSrc" style="margin:4px 0 8px"><button data-k="connector" class="${d.source !== 'tally' ? 'on' : ''}">Connector design</button><button data-k="tally" class="${d.source === 'tally' ? 'on' : ''}">Tally's own print format (experimental)</button></div>
        <div class="hint" id="iSrcHint"></div></div>
      <div class="card" id="iDesign"><h3>Design</h3>
        <label class="f">Style</label><div class="seg" id="iStyle">${[['modern', 'Modern'], ['classic', 'Classic'], ['compact', 'Compact (Tally-like)']].map(([k, l]) => `<button data-k="${k}" class="${(d.style || 'modern') === k ? 'on' : ''}">${l}</button>`).join('')}</div>
        <div class="row" style="margin-top:6px"><div class="f1" style="max-width:150px"><label class="f">Brand colour</label><input type="color" id="iAcc" value="${esc(d.accent || '#075E54')}" style="height:38px;padding:2px"></div>
          <div class="f1"><label class="f">Title on Sales invoices</label><input id="iTitle" value="${esc(d.titleSales || 'TAX INVOICE')}"></div>
          <div class="f1"><label class="f">Copy label</label><input id="iCopy" value="${esc(d.copyLabel || '')}" placeholder="e.g. Original for Recipient"></div></div>
        <label class="f">Show on the invoice</label>
        <div class="grid g2" style="gap:0 12px">${chk('showLogo', 'Logo')}${chk('showPartyDetails', 'Party address, GSTIN, mobile')}${chk('showHsn', 'HSN/SAC column (from Tally items)')}${chk('showQtyRate', 'Quantity & rate columns')}${chk('showAmountWords', 'Amount in words')}${chk('showNarration', 'Narration')}${chk('showQR', 'UPI QR code to pay')}${chk('showSignature', 'Signature block')}</div>
        <label class="f">Terms & conditions</label><textarea id="iTerms" rows="3" placeholder="1. Goods once sold will not be taken back.&#10;2. Interest @18% p.a. after the due date.">${esc(d.terms || '')}</textarea>
        <div class="row"><div class="f1"><label class="f">Signatory label</label><input id="iSign" value="${esc(d.signatory || 'Authorised Signatory')}"></div>
          <div class="f1"><label class="f">Signature / stamp image</label><div style="display:flex;gap:8px;align-items:center"><label class="btn sec sm" style="cursor:pointer">${ic('plus')} Upload<input type="file" accept="image/png,image/jpeg" id="iSigIn" hidden></label><span class="mut" id="iSigName" style="font-size:12px">${d.signatureImage ? 'Image added' : 'None'}</span>${d.signatureImage ? '<button class="ghost sm" id="iSigRm">Remove</button>' : ''}</div></div></div>
        <div class="hint">Business name, address, GSTIN, logo and bank details come from <a href="#settings?tab=business">Business profile</a> (or the company's own details in Companies).</div></div>
      ${isAdmin() ? `<button id="iSave">${ic('check')} Save invoice design</button>` : ''}</div>
      <div class="card" style="position:sticky;top:12px"><div style="display:flex;align-items:center;gap:8px"><h3 class="grow" style="margin:0">Live preview</h3>
        <input id="iNum" placeholder="Sample, or a Tally voucher no." style="max-width:210px"><button class="sec sm" id="iRef">${ic('refresh')}</button></div>
        <iframe id="iFrame" title="Invoice preview" style="width:100%;height:760px;border:1px solid var(--bd);border-radius:8px;margin-top:10px;background:#fff"></iframe></div></div>`;
    let src = d.source === 'tally' ? 'tally' : 'connector'; let style = d.style || 'modern'; let sig = d.signatureImage || '';
    const hint = () => { $('#iSrcHint').innerHTML = src === 'tally'
      ? "Tally makes the PDF with its own invoice print (the same as Print / Export in Tally, with your print configuration). Used when you send from inside a voucher or right after saving it: Tally shows its Export screen, press E: Export (the PDF is also kept in Tally's export folder). Sending from the Day Book, F9 / daily send, automation and this dashboard uses the connector design below, because Tally can only print the voucher that is open on screen."
      : 'The connector makes the PDF with the design below: your logo, colours and the columns you choose. Used for every send (Tally, dashboard, automation).';
      $('#iDesign').style.opacity = 1; };
    hint();
    const cur = () => ({ source: src, style, accent: $('#iAcc').value, titleSales: $('#iTitle').value.trim() || 'TAX INVOICE', copyLabel: $('#iCopy').value.trim(),
      terms: $('#iTerms').value, signatory: $('#iSign').value.trim(), signatureImage: sig, ...Object.fromEntries($$('[data-ik]').map((x) => [x.dataset.ik, x.checked])) });
    let tmr, lastUrl;
    const render = () => { clearTimeout(tmr); tmr = setTimeout(async () => {
      try { const blob = await api('/invoice/preview', { method: 'POST', body: { design: cur(), number: $('#iNum').value.trim() || undefined } });
        if (lastUrl) URL.revokeObjectURL(lastUrl); lastUrl = URL.createObjectURL(blob); $('#iFrame').src = lastUrl + '#toolbar=0&view=FitH'; } catch (e) { toast(e.message, 'err'); } }, 350); };
    // the format takes effect at once (it used to wait for "Save invoice design" at the foot of the page, so choosing
    // Tally's own print looked done but Tally kept getting the connector design); unsaved design edits are not saved here
    $$('#iSrc button').forEach((b) => (b.onclick = async () => {
      if (src === b.dataset.k) return;
      $$('#iSrc button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); src = b.dataset.k; hint();
      if (!isAdmin()) return;
      await save('invoice', { ...appSettings.invoice, source: src }, src === 'tally' ? "Saved: invoices from inside a voucher go in Tally's own print format" : "Saved: invoices go in the connector's design");
    }));
    $$('#iStyle button').forEach((b) => (b.onclick = () => { $$('#iStyle button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); style = b.dataset.k; render(); }));
    P.querySelectorAll('#iDesign input, #iDesign textarea').forEach((x) => x.addEventListener(x.type === 'checkbox' || x.type === 'color' ? 'change' : 'input', render));
    $('#iRef').onclick = render; $('#iNum').onchange = render;
    $('#iSigIn').onchange = (e) => { const file = e.target.files[0]; if (!file) return; if (file.size > 400000) return toast('Image must be under 400 KB', 'err');
      const r = new FileReader(); r.onload = () => { sig = r.result; $('#iSigName').textContent = file.name; render(); }; r.readAsDataURL(file); };
    $('#iSigRm')?.addEventListener('click', () => { sig = ''; $('#iSigName').textContent = 'None'; render(); });
    $('#iSave')?.addEventListener('click', () => save('invoice', cur(), 'Invoice design saved'));
    render();
  } else if (tab === 'companies') {
    const d = await api('/companies');
    const tri = (id, v) => `<select data-k="${id}" style="width:100%"><option value="" ${v === undefined || v === null || v === '' ? 'selected' : ''}>As main</option><option value="1" ${v === true ? 'selected' : ''}>On</option><option value="0" ${v === false ? 'selected' : ''}>Off</option></select>`;
    const multi = d.numbers.length > 1;
    const numSel = (c) => `<select class="coNum" style="width:100%">${d.numbers.map((n) => `<option value="${n.is_default ? '' : n.id}" ${n.id === c.accountId ? 'selected' : ''}>📱 ${esc(n.name)}${n.is_default ? ' (main)' : ''}</option>`).join('')}</select>`;
    const sn = d.serial || {};
    P.innerHTML = `${ro}<div class="card" style="background:var(--brand-l);border:0;margin-bottom:16px"><div style="display:flex;gap:12px;align-items:flex-start"><span style="color:var(--brand-d)">${ic('book')}</span><div class="grow">
        ${sn.serial ? `<b>Tally serial number ${esc(sn.serial)}</b>${sn.companies.length ? ` · companies: ${sn.companies.map(esc).join(', ')}` : ''}` : sn.edu ? '<b>This Tally is in Educational mode</b> (no serial number)' : '<b>Tally serial number not read yet</b>: open TallyPrime with a company loaded.'}
        <div class="mut" style="font-size:12.5px;margin-top:4px">One plan per Tally serial number covers all its companies; it is priced per WhatsApp number; more numbers are bought in the Licentic portal (Subscription &gt; Add WhatsApp numbers). Each company can send from its own Company number${multi ? '' : ' (add more under <a href="#settings?tab=numbers">WhatsApp numbers</a>)'}.</div></div></div></div>
      <div class="card"><h3>Companies in Tally</h3><p class="mut" style="margin-top:0">Several Tally companies can share one WhatsApp number, or each can have its own. Choose where WhatsApp works; in other companies the Tally add-on stays quiet. The company's name goes on its messages and PDFs automatically. Each company can switch automation on or off for itself (<i>As main</i> = use the Automation page).</p>
      ${multi ? `<label class="f" style="margin-top:0">Which number Tally sends from</label><div class="seg" id="coTn" style="margin-bottom:6px"><button data-k="company" class="${d.tallyNumber !== 'choose' ? 'on' : ''}">Always the company's number</button><button data-k="choose" class="${d.tallyNumber === 'choose' ? 'on' : ''}">Choose in Tally when sending</button></div>
        <div class="hint" style="margin-bottom:14px"><i>Always the company's number</i>: everything from Tally goes out from the number set for the company below. <i>Choose in Tally</i>: Tally's Send on WhatsApp screen shows <b>Send from WhatsApp number</b> (preset to the company's number), so each invoice, statement or reminder can go from any Company number.</div>` : ''}
      <label class="f" style="margin-top:0">Where WhatsApp works</label><div class="seg" id="coMode" style="margin-bottom:14px"><button data-k="all" class="${d.mode !== 'selected' ? 'on' : ''}">All companies</button><button data-k="selected" class="${d.mode === 'selected' ? 'on' : ''}">Only ticked companies</button></div>
      ${d.list.length ? `<div id="coTbl">${d.list.map((c) => { const a = c.profile.automation || {}; return `<div class="coRow" data-co="${esc(c.name)}" style="border:1px solid var(--bd);border-radius:10px;padding:12px 14px;margin-bottom:10px">
        <label style="display:flex;align-items:center;gap:10px;font-weight:600;margin-bottom:10px"><input type="checkbox" class="coOn" ${c.enabled ? 'checked' : ''}> ${esc(c.name)}
          <span class="mut" style="font-weight:400;font-size:12px">${c.open ? '● open in Tally' : 'not open now'}${c.serial && c.serial !== sn.serial ? ` · Tally serial ${esc(c.serial)}` : ''}</span></label>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px">
          ${multi ? `<div><label>Sends from WhatsApp number</label>${numSel(c)}</div>` : ''}
          <div><label>Name on messages & PDFs</label><input class="coName" value="${esc(c.profile.displayName || '')}" placeholder="${esc(c.name)}"></div>
          <div><label>GSTIN</label><input class="coGst" value="${esc(c.profile.gstin || '')}" placeholder="as Business profile"></div>
          <div><label>UPI ID</label><input class="coUpi" value="${esc(c.profile.upiId || '')}" placeholder="as Business profile"></div>
          <div><label>Auto-send new vouchers</label>${tri('autoSend', a.autoSend)}</div>
          <div><label>Payment reminders</label>${tri('reminders', a.reminders)}</div>
          <div><label>Daily send at fixed time</label>${tri('dailySend', a.dailySend)}</div>
        </div></div>`; }).join('')}
      </div>` : empty('book', 'No companies yet', 'Open TallyPrime with your companies loaded, then reload this page.')}
      <div class="hint" style="margin-top:10px">Inside Tally you can also switch WhatsApp for the open company: Gateway &gt; WhatsApp &gt; F12 Settings &gt; <i>Use WhatsApp in this company</i>.</div></div>
      ${isAdmin() && d.list.length ? `<div style="margin-top:16px"><button id="coSave">${ic('check')} Save companies</button></div>` : ''}`;
    let mode = d.mode === 'selected' ? 'selected' : 'all';
    let tallyNumber = d.tallyNumber === 'choose' ? 'choose' : 'company';
    $$('#coTn button').forEach((b) => (b.onclick = () => { $$('#coTn button').forEach((x) => x.classList.toggle('on', x === b)); tallyNumber = b.dataset.k; }));
    const paintMode = () => $$('#coTbl .coOn').forEach((x) => { x.disabled = mode === 'all'; if (mode === 'all') x.checked = true; });
    $$('#coMode button').forEach((b) => (b.onclick = () => { $$('#coMode button').forEach((x) => x.classList.remove('on')); b.classList.add('on'); mode = b.dataset.k; paintMode(); }));
    paintMode();
    $('#coSave')?.addEventListener('click', async () => {
      const tv = (v) => (v === '1' ? true : v === '0' ? false : null);
      const list = $$('#coTbl .coRow').map((tr) => ({ name: tr.dataset.co, enabled: $('.coOn', tr).checked,
        profile: { ...($('.coNum', tr) ? { accountId: Number($('.coNum', tr).value) || null } : {}), displayName: $('.coName', tr).value.trim(), gstin: $('.coGst', tr).value.trim(), upiId: $('.coUpi', tr).value.trim(),
          automation: Object.fromEntries($$('select[data-k]', tr).map((x) => [x.dataset.k, tv(x.value)])) } }));
      if (mode === 'selected' && !list.some((x) => x.enabled)) return toast('Tick at least one company', 'err');
      try { await api('/companies', { method: 'PUT', body: { mode, list, tallyNumber } }); toast('Companies saved', 'ok'); } catch (e) { toast(e.message, 'err'); }
    });
  } else if (tab === 'tallyusers') {
    /* Tally users -> WhatsApp numbers they may send from (each user appears after using WhatsApp from Tally) */
    const draw = async () => {
      const d = await api('/tally-users');
      const numLabel = (n) => `${n.kind === 'personal' ? '👤' : '📱'} ${esc(n.name)}${n.is_default ? ' (main)' : ''}${n.kind === 'personal' && n.owner_name ? ` <span class="mut">· ${esc(n.owner_name)}'s own</span>` : ''}`;
      P.innerHTML = `<div class="card" style="background:var(--brand-l);border:0;margin-bottom:16px"><div style="display:flex;gap:12px;align-items:flex-start"><span style="color:var(--brand-d)">${ic('users')}</span><div class="grow">
          <b>Each Tally user sends from their own WhatsApp number</b>. Give every Tally user the numbers they may use. When this is on, whatever a user sends from Tally (Alt+W, statements, reminders, bulk sends) goes out only from their numbers:
          with one number nothing is asked, with several Tally's Send on WhatsApp screen lists only theirs, and a user without a number cannot send.
          <div class="hint" style="margin-top:6px">${ic('book')} Tally users appear here by themselves the first time they open WhatsApp in Tally (Alt+W or Gateway &gt; WhatsApp) with the updated add-on. You can also add a name now: type it exactly as in Tally (Company &gt; Users and Passwords).
          It needs user logins in Tally (Security Control on); a Tally without logins sends no user name, and the company's number is used as before.</div></div></div></div>
        <div class="card"><label style="display:flex;gap:10px;align-items:center;font-weight:600"><input type="checkbox" id="tuOn" ${d.enabled ? 'checked' : ''}> Tally users send only from the numbers given to them</label>
          ${d.enabled && d.users.some((u) => !u.numbers.length) ? `<div class="auth-note" style="margin-top:10px">${ic('alert')}<span>${d.users.filter((u) => !u.numbers.length).map((u) => esc(u.name)).join(', ')} cannot send from Tally until you give them a number.</span></div>` : ''}
        </div>
        <div class="card"><div class="card-h"><h3 style="margin:0" class="grow">Tally users (${d.users.length})</h3>
            <input id="tuNew" placeholder="Tally user name" style="width:200px"><button class="sec sm" id="tuAdd">Add</button></div>
          ${d.users.length ? `<table class="tbl"><thead><tr><th>Tally user</th><th>May send from</th><th style="width:150px"></th></tr></thead><tbody>${d.users.map((u) => `<tr data-tu="${esc(u.name)}">
            <td><b>${esc(u.name)}</b><div class="mut" style="font-size:12px">${u.lastSeen ? `last used ${esc(u.lastSeen)}` : 'added by hand, not seen in Tally yet'}${u.companies.length ? ` · ${u.companies.map(esc).join(', ')}` : ''}</div></td>
            <td>${d.numbers.map((n) => `<label style="display:flex;gap:8px;align-items:center;font-weight:400;margin:2px 0"><input type="checkbox" class="tuNum" value="${n.id}" ${u.numbers.includes(n.id) ? 'checked' : ''}> ${numLabel(n)}</label>`).join('')}</td>
            <td style="text-align:right"><button class="sm" data-save>${ic('check')} Save</button> <button class="ghost sm" data-del title="Remove">${ic('x')}</button></td></tr>`).join('')}</tbody></table>`
            : empty('users', 'No Tally users yet', 'They appear when someone uses WhatsApp from Tally with the updated add-on, or add a name above.')}</div>`;
      $('#tuOn').onchange = async (e) => { try { await api('/tally-users/rule', { method: 'PUT', body: { on: e.target.checked } }); toast(e.target.checked ? 'Tally users now send only from their numbers' : 'Rule turned off: Tally sends as before', 'ok'); draw(); } catch (er) { toast(er.message, 'err'); } };
      $('#tuAdd').onclick = async () => { const name = $('#tuNew').value.trim(); if (!name) return toast('Type the Tally user name', 'err');
        try { await api('/tally-users', { method: 'POST', body: { name } }); toast('Tally user added', 'ok'); draw(); } catch (er) { toast(er.message, 'err'); } };
      $$('[data-tu]').forEach((tr) => {
        $('[data-save]', tr).onclick = async () => { try { await api(`/tally-users/${encodeURIComponent(tr.dataset.tu)}`, { method: 'PUT', body: { numbers: $$('.tuNum', tr).filter((x) => x.checked).map((x) => Number(x.value)) } }); toast('Numbers saved', 'ok'); draw(); } catch (er) { toast(er.message, 'err'); } };
        $('[data-del]', tr).onclick = async () => { if (!confirm(`Take Tally user "${tr.dataset.tu}" off this list? They come back, without numbers, the next time they use WhatsApp from Tally.`)) return;
          try { await api(`/tally-users/${encodeURIComponent(tr.dataset.tu)}`, { method: 'DELETE' }); draw(); } catch (er) { toast(er.message, 'err'); } };
      });
    };
    await draw();
  } else if (tab === 'templates') {
    let cur = params.get('t') || 'invoice'; const tpls = { ...appSettings.templates };
    P.innerHTML = `${ro}<div class="grid" style="grid-template-columns:240px 1fr;align-items:start"><div class="card tpl-list" style="padding:8px">${Object.entries(TPL).map(([k, [l, d]]) => `<a data-k="${k}"><div>${l}</div><div class="mut" style="font-size:11.5px">${d}</div></a>`).join('')}</div>
      <div class="card"><div class="grid g2" style="gap:20px"><div><h3 id="tTitle"></h3><div class="hint">Click a variable to insert it. Formatting: *bold* _italic_</div><div class="vars" id="tVars"></div>
        <textarea id="tTxt" rows="14"></textarea>${isAdmin() ? `<div style="margin-top:12px;display:flex;gap:8px"><button id="tSave">${ic('check')} Save templates</button><button class="sec" id="tReset">Reset this template</button></div>` : ''}</div>
        <div><label class="f" style="margin-top:0">Live preview</label><div class="wa-prev"><div class="bub out" id="tPrev"></div></div></div></div></div></div>`;
    const DEF = { ...appSettings.templates };
    const sel = (k) => { cur = k; $$('.tpl-list a').forEach((a) => a.classList.toggle('on', a.dataset.k === k)); $('#tTitle').textContent = TPL[k][0]; $('#tTxt').value = tpls[k] || '';
      $('#tVars').innerHTML = TPL_VARS[k].map((v) => `<code data-v="${v}">{${v}}</code>`).join(''); $$('#tVars code').forEach((c) => (c.onclick = () => { const ta = $('#tTxt'); const p = ta.selectionStart; ta.value = ta.value.slice(0, p) + `{${c.dataset.v}}` + ta.value.slice(ta.selectionEnd); ta.focus(); ta.selectionStart = ta.selectionEnd = p + c.dataset.v.length + 2; prev(); })); prev(); };
    const prev = () => { tpls[cur] = $('#tTxt').value; $('#tPrev').innerHTML = waFmt(fillTpl(tpls[cur], { ...SAMPLE, business: appSettings.business.name })) + `<div class="meta">${timeOf(new Date().toISOString())} ✓✓</div>`; };
    $('#tTxt').oninput = prev; $$('.tpl-list a').forEach((a) => (a.onclick = () => sel(a.dataset.k))); sel(cur);
    $('#tSave')?.addEventListener('click', () => save('templates', tpls, 'Templates saved'));
    $('#tReset')?.addEventListener('click', async () => { const all = { ...tpls }; delete all[cur]; appSettings.templates = await api('/settings/templates', { method: 'PUT', body: all }); tpls[cur] = appSettings.templates[cur]; sel(cur); toast('Template reset to default', 'ok'); });
    void DEF;
  } else if (tab === 'quick') {
    let list = [...(appSettings.quickReplies || [])];
    const draw = () => { P.innerHTML = `${ro}<div class="card"><h3>Quick replies</h3><p class="mut" style="margin-top:0">One-click answers in the inbox (the ⚡ button).</p>
      ${list.map((q, i) => `<div style="display:flex;gap:8px;margin-bottom:8px"><input data-i="${i}" value="${esc(q)}"><button class="ghost" data-rm="${i}">${ic('x')}</button></div>`).join('')}
      <button class="sec" id="qAdd">${ic('plus')} Add reply</button> ${isAdmin() ? `<button id="qSave">${ic('check')} Save</button>` : ''}</div>`;
      $$('[data-i]').forEach((x) => (x.oninput = () => (list[x.dataset.i] = x.value)));
      $$('[data-rm]').forEach((x) => (x.onclick = () => { list.splice(Number(x.dataset.rm), 1); draw(); }));
      $('#qAdd').onclick = () => { list.push(''); draw(); $$('[data-i]').pop().focus(); };
      $('#qSave')?.addEventListener('click', () => save('quickReplies', list.filter((x) => x.trim()), 'Quick replies saved')); };
    draw();
  } else if (tab === 'labels') {
    let list = [...(appSettings.labels || [])];
    const draw = () => { P.innerHTML = `${ro}<div class="card"><h3>Inbox labels</h3><p class="mut" style="margin-top:0">Tag conversations (the label button in a chat) and filter the inbox by them, e.g. New order, Payment follow-up, Complaint.</p>
      ${list.map((q, i) => `<div style="display:flex;gap:8px;margin-bottom:8px"><input data-i="${i}" value="${esc(q)}" maxlength="40"><button class="ghost" data-rm="${i}">${ic('x')}</button></div>`).join('')}
      <button class="sec" id="lAdd">${ic('plus')} Add label</button> ${isAdmin() ? `<button id="lSave">${ic('check')} Save</button>` : ''}</div>`;
      $$('[data-i]').forEach((x) => (x.oninput = () => (list[x.dataset.i] = x.value)));
      $$('[data-rm]').forEach((x) => (x.onclick = () => { list.splice(Number(x.dataset.rm), 1); draw(); }));
      $('#lAdd').onclick = () => { list.push(''); draw(); $$('[data-i]').pop().focus(); };
      $('#lSave')?.addEventListener('click', () => save('labels', [...new Set(list.map((x) => x.replace(/,/g, ' ').trim()).filter(Boolean))], 'Labels saved')); };
    draw();
  } else if (tab === 'tally') {
    const t = appSettings.tally;
    P.innerHTML = `${ro}${isAdmin() ? '<div id="brCard" class="card" style="margin-bottom:16px"></div>' : ''}<div class="grid g2" style="align-items:start"><div class="card"><h3>Tally connection</h3><p class="mut" style="margin-top:0">The connector reads data from TallyPrime's built-in XML server.</p>
      <label class="f">Tally address</label><input id="tUrl" value="${esc(t.url)}" placeholder="http://localhost:9000"><div class="hint">Use the PC's IP (e.g. http://192.168.1.10:9000) if Tally runs on another computer.</div>
      <label class="f">Company name</label><input id="tCo" value="${esc(t.company)}" placeholder="Leave empty to use the company open in Tally">
      <div id="tRes" style="margin-top:12px"></div>
      <div style="display:flex;gap:8px;margin-top:12px">${isAdmin() ? `<button id="tSave">${ic('check')} Save</button>` : ''}<button class="sec" id="tTest">${ic('refresh')} Test connection</button></div></div>
      <div class="card"><h3>Enable Tally's XML server</h3><ol style="padding-left:18px;line-height:1.9;margin-top:0"><li>Open TallyPrime → press <b>F1 (Help)</b> → <b>Settings</b> → <b>Connectivity</b></li><li><b>Client/Server configuration</b> → TallyPrime acts as <b>Both</b></li><li>Port <b>9000</b> → save, then restart Tally</li></ol>
      <h3 style="margin-top:16px">Tally add-on (WhatsApp button)</h3><p class="mut">Adds Alt+W buttons to vouchers, ledgers, outstanding & reports.</p><button class="sec" id="tdlHelp">${ic('download')} Download & install add-on</button></div></div>`;
    const test = async () => { $('#tRes').innerHTML = '<span class="spin" style="color:var(--brand)"></span> Testing…'; const r = await checkTally();
      $('#tRes').innerHTML = r.connected ? `<span class="pill ok">✓ Connected to ${esc(r.company)}</span>` : `<span class="pill bad">✗ ${esc(r.error || 'Not reachable')}</span>`; };
    $('#tTest').onclick = test; $('#tdlHelp').onclick = showTdlHelp;
    if (isAdmin()) paneBridge();
    $('#tSave')?.addEventListener('click', async () => { await save('tally', { url: $('#tUrl').value.trim() || 'http://localhost:9000', company: $('#tCo').value.trim() }, 'Tally settings saved'); test(); });
  }
}

/* Tally Bridge: Tally on the client's PC, connector online. The PCs that are connected, and codes to add one. */
let brCode = null;
async function paneBridge() {
  const box = $('#brCard'); if (!box) return;
  clearTimeout(paneBridge.t);
  let d;
  try { d = await api('/bridge'); } catch (e) { box.innerHTML = `<span class="pill bad">${esc(e.message)}</span>`; return; }
  if (!document.body.contains(box)) return;
  // a workspace: the code carries its address (host/w/<name>/CODE), which the Bridge keeps for every call
  const host = location.host + (authOpts?.workspace && !location.host.startsWith(authOpts.workspace.slug + '.') ? '/w/' + authOpts.workspace.slug : '');
  const codeLeft = brCode && new Date(brCode.expiresAt) > new Date() ? brCode : null;
  // redraw only when something changed (keeps a selection of the code, and buttons, in place)
  const sig = JSON.stringify([d, codeLeft, d.devices.map((x) => x.last_seen && ago(x.last_seen))]);
  const again = () => { paneBridge.t = setTimeout(() => { if (document.body.contains(box)) paneBridge(); }, document.hidden ? 15000 : 5000); };
  if (box.dataset.sig === sig) return again();
  box.dataset.sig = sig;
  const dev = (x) => `<div style="display:flex;align-items:center;gap:10px;padding:10px 0;border-top:1px solid var(--bd);flex-wrap:wrap">
      <span class="pill ${x.online ? 'ok' : 'bad'}">${x.online ? '● Online' : '○ Offline'}</span>
      <div class="grow" style="min-width:180px"><b>${esc(x.name)}</b><div class="hint" style="margin:0">${x.online
        ? (x.tally ? (x.tally.ok ? 'Tally is running on this PC' : `Tally: ${esc(x.tally.msg || 'not reachable')}`) : 'Checking Tally…')
        : `Last seen ${x.last_seen ? esc(ago(x.last_seen)) : 'never'}`}${x.version ? ` · Bridge ${esc(x.version)}` : ''}${x.version && d.latest && verNewer(d.latest, x.version) ? ` · <b style="color:var(--amber, #b7791f)">update to ${esc(d.latest)}: download the Bridge app below and open it on that PC</b>` : ''}</div></div>
      <button class="ghost sm" data-ren="${x.id}">Rename</button><button class="ghost sm" data-del="${x.id}">Remove</button></div>`;
  box.innerHTML = `<div style="display:flex;align-items:start;gap:12px;flex-wrap:wrap"><div class="grow" style="min-width:260px"><h3 style="margin-top:0">Tally Bridge</h3>
      <p class="mut" style="margin-top:0">For a connector online (like this one at <b>${esc(host)}</b>) with Tally on the client's own PC. On the Tally PC, open this page, click <b>Download the Bridge app</b> and run it: it connects to this connector by itself and sets up Tally (the WhatsApp add-on and Tally's XML port; close Tally when it asks). No Node.js, no router or firewall changes.</p>${d.download && !d.signed ? `<p class="hint" style="margin:0">This server's Bridge app is not code-signed, so Windows may say <i>Windows protected your PC</i>: click <b>More info → Run anyway</b>. To sign it, see INSTALL.md, <i>Code-signing the Bridge</i>.</p>` : ''}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">${d.download ? `<button id="brDl">${ic('download')} Download the Bridge app</button>` : '<span class="pill warn" title="See INSTALL.md">Bridge app not built on this server</span>'}<button class="sec" id="brAdd" title="A connection code to paste in a Bridge that is already installed">${ic('plus')} Add a Tally PC</button></div></div>
    ${codeLeft ? `<div style="background:var(--brand-l);border-radius:10px;padding:14px;margin:6px 0 10px">
      <div class="hint" style="margin:0 0 6px">On the Tally PC, open the Bridge app and paste this connection code (works once, for ${d.minutes} minutes):</div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><code id="brCodeTxt" style="font-size:18px;font-weight:700;letter-spacing:.5px">${esc(host)}/${esc(codeLeft.code)}</code><button class="sec sm" id="brCopy">Copy</button></div></div>` : ''}
    ${d.devices.length ? d.devices.map(dev).join('') : '<div class="hint" style="border-top:1px solid var(--bd);padding-top:10px;margin:0">No Tally PC is connected through the Bridge. Tally is read from the Tally address below.</div>'}
    ${d.devices.length ? '<div class="hint" style="margin-top:8px">While a PC is listed here, Tally is read only through the Bridge (the Tally address below is not used).</div>' : ''}`;
  $('#brAdd').onclick = async () => { try { brCode = await api('/bridge/code', { method: 'POST' }); paneBridge(); } catch (e) { toast(e.message, 'err'); } };
  // the download carries a one-time code (admins only make codes): the Bridge connects by itself, nothing to paste
  $('#brDl')?.addEventListener('click', async () => {
    try {
      const c = isAdmin() ? await api('/bridge/code', { method: 'POST' }) : null;
      const a = document.createElement('a'); a.href = '/download/bridge' + (c ? '?code=' + encodeURIComponent(c.code) : ''); a.download = 'TallyWhatsAppBridge.exe';
      document.body.appendChild(a); a.click(); a.remove();
      toast(c ? 'Run the downloaded file on this Tally PC: it connects by itself (works once, within ' + d.minutes + ' minutes)' : 'Downloading the Bridge app', 'ok');
    } catch (e) { toast(e.message, 'err'); }
  });
  $('#brCopy')?.addEventListener('click', () => { navigator.clipboard?.writeText($('#brCodeTxt').textContent).then(() => toast('Connection code copied', 'ok'), () => toast('Select the code and copy it', 'err')); });
  $$('#brCard [data-del]').forEach((b) => (b.onclick = async () => {
    if (!confirm('Remove this PC? Its Bridge app disconnects at once. To connect it again, make a new code.')) return;
    try { await api('/bridge/' + b.dataset.del, { method: 'DELETE' }); toast('PC removed', 'ok'); paneBridge(); } catch (e) { toast(e.message, 'err'); }
  }));
  $$('#brCard [data-ren]').forEach((b) => (b.onclick = async () => {
    const x = d.devices.find((y) => String(y.id) === b.dataset.ren); const name = prompt('Name of this PC', x?.name || ''); if (!name) return;
    try { await api('/bridge/' + b.dataset.ren, { method: 'PUT', body: { name } }); paneBridge(); } catch (e) { toast(e.message, 'err'); }
  }));
  again(); // live status while the pane is open
}

/* ---------- Start ---------- */
// the workspace portal checked the Licentic password and hands the sign-in over (one-time, in the address fragment)
async function takeHandoff(t) {
  history.replaceState(null, '', location.pathname + location.search); // never leave it in the address bar or history
  try { const d = await api('/auth/handoff', { method: 'POST', body: { token: t } }); try { localStorage.setItem('lastEmail', d.user.email); } catch { /* */ } startSession(d); }
  catch (e) { renderLogin(e.message); }
}
// options first (workspace name, portal link), then the page; at most 3 s
Promise.race([fetch('/api/auth/options').then((r) => r.json()).then((o) => { authOpts = o; }), new Promise((r) => setTimeout(r, 3000))]).catch(() => { /* older server */ }).finally(() => {
  if (location.hash.startsWith('#handoff=')) takeHandoff(location.hash.slice(9));
  else if (location.hash.startsWith('#reset=')) renderReset(decodeURIComponent(location.hash.slice(7)));
  else if (token && me) boot(); else renderLogin();
});
