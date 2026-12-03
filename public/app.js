/* Tally WhatsApp Connector — dashboard SPA (vanilla JS) */
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
let token = localStorage.getItem('token'); let me = JSON.parse(localStorage.getItem('me') || 'null');
let socket, waState = {}, users = [], currentConv = null, page = 'dashboard';

function toast(msg) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 4000); }
async function api(path, opts = {}) {
  const res = await fetch('/api' + path, { ...opts, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  if (res.status === 401) { logout(); throw new Error('Session expired'); }
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : await res.blob();
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}
function logout() { localStorage.clear(); token = null; location.hash = ''; showLogin(); }
function showLogin() { $('#app').classList.add('hidden'); $('#login').classList.remove('hidden'); }
$('#lbtn').onclick = async () => {
  const res = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: $('#lemail').value, password: $('#lpass').value }) });
  const d = await res.json(); if (!res.ok) return ($('#lerr').textContent = d.error);
  token = d.token; me = d.user; localStorage.setItem('token', token); localStorage.setItem('me', JSON.stringify(me)); boot();
};
$('#lpass').onkeydown = (e) => e.key === 'Enter' && $('#lbtn').click();
$('#logout').onclick = (e) => { e.preventDefault(); logout(); };

function boot() {
  $('#login').classList.add('hidden'); $('#app').classList.remove('hidden');
  $('#whoami').textContent = `${me.name} (${me.role})`;
  socket = io({ auth: { token } });
  socket.on('wa-state', (s) => { waState = s; if (page === 'dashboard') renderWA(); });
  socket.on('message', (m) => { refreshBadges(); if (page === 'inbox') { loadConvs(); if (currentConv === m.conversation_id) appendMsg(m); } if (m.direction === 'in') toast('New WhatsApp message: ' + (m.body || '').slice(0, 60)); });
  socket.on('status', (s) => { const el = document.querySelector(`[data-mid="${s.id}"] .st`); if (el) el.innerHTML = tick(s.status); });
  socket.on('wallet', (w) => ($('#walletMini').textContent = 'Wallet: ' + inr(w.balance)));
  socket.on('notification', () => refreshBadges());
  socket.on('conversation', () => page === 'inbox' && loadConvs());
  api('/users').then((u) => (users = u));
  refreshBadges(); route();
}
async function refreshBadges() {
  const s = await api('/stats'); const n = await api('/notifications');
  const ub = $('#unreadBadge'); ub.textContent = s.unread; ub.classList.toggle('hidden', !s.unread);
  const un = n.filter((x) => !x.read).length; const nb = $('#notifBadge'); nb.textContent = un; nb.classList.toggle('hidden', !un);
  $('#walletMini').textContent = 'Wallet: ' + inr(s.balance);
}
window.onhashchange = route;
function route() {
  page = (location.hash || '#dashboard').slice(1).split('?')[0];
  document.querySelectorAll('.side a[data-p]').forEach((a) => a.classList.toggle('on', a.dataset.p === page));
  ({ dashboard, send, inbox, wallet, team, notifications }[page] || dashboard)();
}

/* ---------- Dashboard ---------- */
async function dashboard() {
  $('#main').innerHTML = `<h2>Dashboard</h2>
  <div class="grid" id="stats"></div>
  <div class="grid" style="margin-top:16px"><div class="card" id="wa"></div><div class="card" id="tallyCard"><h3>Tally</h3><p class="mut">Checking…</p></div></div>`;
  const s = await api('/stats');
  const st = Object.fromEntries(s.delivery.map((d) => [d.status, d.n]));
  $('#stats').innerHTML = [['Messages sent today', s.sentToday], ['Documents today', s.docsToday], ['Open chats', s.openChats], ['Unread', s.unread], ['Wallet balance', inr(s.balance)],
    ['Delivered / Read', `${st.delivered || 0} / ${st.read || 0}`], ['Failed', st.failed || 0]].map(([k, v]) => `<div class="card stat"><span>${k}</span><b>${v}</b></div>`).join('');
  waState = await api('/wa/state'); renderWA();
  const t = await api('/tally/status');
  $('#tallyCard').innerHTML = `<h3>Tally</h3>${t.connected ? `<span class="pill ok">Connected</span> <b>${esc(t.company)}</b>${t.mock ? ' <span class="pill">Demo data</span>' : ''}` : `<span class="pill bad">Not reachable</span><p class="mut">${esc(t.error)}</p><p>Enable Tally XML server: <b>F1 Help → Settings → Connectivity → Client/Server: Both, Port 9000</b>.</p>`}`;
}
function renderWA() {
  const el = $('#wa'); if (!el) return; const s = waState;
  if (s.status === 'connected') el.innerHTML = `<h3>WhatsApp</h3><span class="pill ok">Connected</span><p>Linked as <b>${esc(s.me?.name || '')}</b> (+${esc((s.me?.id || '').split(':')[0].split('@')[0])})</p>${me.role === 'admin' ? '<button class="danger" id="walo">Disconnect / Switch number</button>' : ''}`;
  else if (s.status === 'qr') el.innerHTML = `<h3>Link your WhatsApp</h3><div class="qr"><img src="${s.qr}" alt="QR"></div><ol class="mut"><li>Open WhatsApp on your phone</li><li>Tap <b>Menu ⋮ / Settings → Linked devices</b></li><li>Tap <b>Link a device</b> and scan this code</li></ol>`;
  else el.innerHTML = `<h3>WhatsApp</h3><span class="pill">${esc(s.status || 'starting')}…</span><p class="mut">${s.error ? 'Cannot reach WhatsApp: ' + esc(s.error) + ' — check internet. Retrying…' : 'Generating QR code…'}</p>`;
  const b = $('#walo'); if (b) b.onclick = async () => { if (confirm('Disconnect this WhatsApp number?')) await api('/wa/logout', { method: 'POST' }); };
}

/* ---------- Share Documents ---------- */
const VTYPES = ['Sales', 'Sales Order', 'Purchase Order', 'Purchase', 'Credit Note', 'Debit Note', 'Receipt'];
async function send() {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const tab = params.get('tab') || 'voucher';
  $('#main').innerHTML = `<h2>Share Documents from Tally</h2>
  <div class="tabs">${[['voucher', 'Invoices / Orders'], ['ledger', 'Ledger Statement'], ['balance-sheet', 'Balance Sheet'], ['profit-loss', 'Profit & Loss']].map(([k, l]) => `<button data-t="${k}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</div>
  <div class="card" id="pane"></div>`;
  document.querySelectorAll('.tabs button').forEach((b) => (b.onclick = () => (location.hash = 'send?tab=' + b.dataset.t)));
  const pane = $('#pane');
  if (tab === 'voucher') {
    pane.innerHTML = `<div class="row"><div><label>Voucher type</label><select id="vt">${VTYPES.map((t) => `<option>${t}</option>`).join('')}</select></div>
      <div><label>From</label><input type="date" id="vf"></div><div><label>To</label><input type="date" id="vto"></div><div style="flex:0"><button id="vload">Load</button></div></div>
      <div id="vlist" style="margin-top:12px"></div>`;
    const load = async () => {
      $('#vlist').innerHTML = '<p class="mut">Loading from Tally…</p>';
      try {
        const vs = await api(`/tally/vouchers?type=${encodeURIComponent($('#vt').value)}&from=${$('#vf').value}&to=${$('#vto').value}`);
        $('#vlist').innerHTML = vs.length ? `<table><tr><th>Date</th><th>No</th><th>Party</th><th>Amount</th><th></th></tr>${vs.map((v) => `<tr><td>${v.date}</td><td>${esc(v.number)}</td><td>${esc(v.party)}</td><td>${inr(v.total)}</td>
          <td><button class="sendv" data-n="${esc(v.number)}" data-t="${esc(v.type)}">Send on WhatsApp</button></td></tr>`).join('')}</table>` : '<p class="mut">No vouchers found.</p>';
        document.querySelectorAll('.sendv').forEach((b) => (b.onclick = () => openSend({ docType: 'voucher', number: b.dataset.n, voucherType: b.dataset.t })));
      } catch (e) { $('#vlist').innerHTML = `<p class="pill bad">${esc(e.message)}</p>`; }
    };
    $('#vload').onclick = load; load();
  } else if (tab === 'ledger') {
    pane.innerHTML = `<div class="row"><div><label>Party ledger</label><input id="lq" placeholder="Search ledger…"></div><div><label>From</label><input type="date" id="lf"></div><div><label>To</label><input type="date" id="lt"></div></div><div id="llist" style="margin-top:12px"><p class="mut">Loading ledgers…</p></div>`;
    let ledgers = [];
    try { ledgers = (await api('/tally/ledgers')).filter((l) => /debtor|creditor/i.test(l.group) || l.phone); } catch (e) { $('#llist').innerHTML = `<p class="pill bad">${esc(e.message)}</p>`; return; }
    const draw = () => {
      const q = $('#lq').value.toLowerCase(); const list = ledgers.filter((l) => l.name.toLowerCase().includes(q)).slice(0, 200);
      $('#llist').innerHTML = `<table><tr><th>Ledger</th><th>Group</th><th>Mobile</th><th>Closing</th><th></th></tr>${list.map((l) => `<tr><td>${esc(l.name)}</td><td>${esc(l.group)}</td><td>${esc(l.phone) || '<span class="mut">—</span>'}</td>
        <td>${inr(Math.abs(l.closingBalance))} ${l.closingBalance < 0 ? 'Dr' : 'Cr'}</td><td><button class="sendl" data-l="${esc(l.name)}">Send statement</button></td></tr>`).join('')}</table>`;
      document.querySelectorAll('.sendl').forEach((b) => (b.onclick = () => openSend({ docType: 'ledger', ledger: b.dataset.l, from: $('#lf').value, to: $('#lt').value })));
    };
    $('#lq').oninput = draw; draw();
  } else {
    const pl = tab === 'profit-loss';
    pane.innerHTML = `<div class="row">${pl ? '<div><label>From</label><input type="date" id="rf"></div>' : ''}<div><label>${pl ? 'To' : 'As on'}</label><input type="date" id="rt"></div>
      <div><label>Send to (mobile with country code)</label><input id="rp" placeholder="9198XXXXXXXX"></div><div style="flex:0"><button id="rgo">Preview & Send</button></div></div>`;
    $('#rgo').onclick = () => openSend({ docType: tab, from: pl ? $('#rf').value : '', to: $('#rt').value, phone: $('#rp').value });
  }
}

async function openSend(req) {
  const qs = new URLSearchParams(Object.entries(req).filter(([, v]) => v)).toString();
  const ov = document.createElement('div');
  ov.style = 'position:fixed;inset:0;background:#0007;display:flex;align-items:center;justify-content:center;z-index:5';
  ov.innerHTML = `<div class="card" style="width:min(560px,95vw);max-height:92vh;overflow:auto"><h3>Send on WhatsApp</h3><p class="mut">Preparing document…</p></div>`;
  document.body.appendChild(ov); ov.onclick = (e) => e.target === ov && ov.remove();
  try {
    const d = await api('/documents/draft?' + qs);
    const box = ov.firstElementChild;
    box.innerHTML = `<h3>Send on WhatsApp</h3><p>📄 <b>${esc(d.fileName)}</b> ${d.party ? '→ ' + esc(d.party) : ''}</p>
      <label>WhatsApp number (with country code)</label><input id="sp" value="${esc(req.phone || d.phone)}" placeholder="9198XXXXXXXX">
      <label>Message</label><textarea id="sm" rows="8">${esc(d.text)}</textarea>
      ${['voucher', 'ledger'].includes(req.docType) ? '<label><input type="checkbox" id="spay" checked style="width:auto"> Include payment link & UPI QR code</label>' : ''}
      <div class="row" style="margin-top:12px"><button class="sec" id="sprev">Preview PDF</button><button id="sgo">Send</button><button class="sec" id="sx">Cancel</button></div>`;
    $('#sx', box).onclick = () => ov.remove();
    const payload = () => ({ ...req, phone: $('#sp', box).value, message: $('#sm', box).value, includePayment: $('#spay', box) ? $('#spay', box).checked : false });
    $('#sprev', box).onclick = async () => { const p = payload(); const b = await api('/documents/preview?' + new URLSearchParams({ ...req, includePayment: p.includePayment })); window.open(URL.createObjectURL(b)); };
    $('#sgo', box).onclick = async (e) => {
      e.target.disabled = true; e.target.textContent = 'Sending…';
      try { const r = await api('/share', { method: 'POST', body: payload() }); toast(`Sent ✓ (cost ${inr(r.cost)}, balance ${inr(r.balance)})`); ov.remove(); refreshBadges(); if (window.onSent) window.onSent(); }
      catch (err) { toast('❌ ' + err.message); e.target.disabled = false; e.target.textContent = 'Send'; }
    };
  } catch (e) { ov.firstElementChild.innerHTML = `<h3>Error</h3><p>${esc(e.message)}</p><button class="sec" onclick="this.closest('div[style]').remove()">Close</button>`; }
}

/* ---------- Inbox ---------- */
let convFilter = 'all', convStatus = 'open';
function tick(s) { return { pending: '🕓', sent: '✓', delivered: '✓✓', read: '<span style="color:#34b7f1">✓✓</span>', failed: '<span style="color:red">⚠ failed</span>' }[s] || ''; }
async function inbox() {
  $('#main').innerHTML = `<div class="inbox" id="ibx"><div class="clist">
    <div style="padding:10px;display:grid;gap:6px"><input id="cq" placeholder="Search name / number / ledger">
      <div class="row"><select id="cf"><option value="all">All chats</option><option value="mine">Assigned to me</option><option value="unassigned">Unassigned</option></select>
      <select id="cs"><option value="open">Open</option><option value="closed">Closed</option><option value="all">Any status</option></select></div>
      <button id="newchat" class="sec">+ New chat</button></div><div class="items" id="convs"></div></div>
    <div class="chat" id="chat"><div class="msgs"><p class="mut" style="text-align:center;margin-top:30vh">Select a conversation</p></div></div></div>`;
  $('#cf').value = convFilter; $('#cs').value = convStatus;
  $('#cf').onchange = () => { convFilter = $('#cf').value; loadConvs(); };
  $('#cs').onchange = () => { convStatus = $('#cs').value; loadConvs(); };
  $('#cq').oninput = loadConvs;
  $('#newchat').onclick = async () => { const phone = prompt('WhatsApp number with country code (e.g. 919876543210)'); if (!phone) return; const text = prompt('Message'); if (!text) return;
    try { const m = await api('/messages/send', { method: 'POST', body: { phone, text } }); await loadConvs(); openConv(m.conversation_id); } catch (e) { toast('❌ ' + e.message); } };
  await loadConvs(); if (currentConv) openConv(currentConv);
}
async function loadConvs() {
  const el = $('#convs'); if (!el) return;
  const list = await api(`/conversations?filter=${convFilter}&status=${convStatus}&q=${encodeURIComponent($('#cq')?.value || '')}`);
  el.innerHTML = list.map((c) => `<div class="citem ${c.id === currentConv ? 'on' : ''}" data-id="${c.id}"><div class="t"><b>${esc(c.name || c.ledger || '+' + c.phone)}</b>${c.unread ? `<span class="badge">${c.unread}</span>` : ''}</div>
    <small>${esc(c.last_message || '')}</small><small>${c.assignee ? '👤 ' + esc(c.assignee) : 'Unassigned'} · ${esc(c.last_at || '')}</small></div>`).join('') || '<p class="mut" style="padding:12px">No conversations</p>';
  el.querySelectorAll('.citem').forEach((d) => (d.onclick = () => openConv(Number(d.dataset.id))));
}
function appendMsg(m) {
  const box = $('#msgs'); if (!box) return;
  const div = document.createElement('div'); div.className = 'bub ' + (m.direction === 'out' ? 'out' : ''); div.dataset.mid = m.id;
  div.innerHTML = `${m.kind === 'document' ? `<div>📄 <b>${esc(m.file_name)}</b></div>` : ''}${esc(m.body)}<div class="meta">${m.sender ? esc(m.sender) + ' · ' : ''}${esc(m.created_at || 'now')}${m.cost ? ' · ' + inr(m.cost) : ''} <span class="st">${m.direction === 'out' ? tick(m.status) : ''}</span></div>`;
  box.appendChild(div); box.scrollTop = box.scrollHeight;
}
async function openConv(id) {
  currentConv = id; $('#ibx')?.classList.add('open');
  const convs = await api(`/conversations?filter=all&status=all`); const c = convs.find((x) => x.id === id); if (!c) return;
  $('#chat').innerHTML = `<div class="hd"><button class="sec" id="back" style="padding:4px 8px">←</button><div style="flex:1"><b>${esc(c.name || '+' + c.phone)}</b><div class="mut" style="font-size:12px">+${esc(c.phone)}${c.ledger ? ' · Ledger: ' + esc(c.ledger) : ''}</div></div>
    <select id="asg" style="width:160px"><option value="">Unassigned</option>${users.filter((u) => u.active).map((u) => `<option value="${u.id}" ${u.id === c.assigned_to ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select>
    <button class="sec" id="ledbtn" title="Send ledger statement">📒 Ledger</button>
    <button class="sec" id="cls">${c.status === 'open' ? 'Close' : 'Reopen'}</button></div>
    <div class="msgs" id="msgs"></div><div class="compose"><textarea id="txt" rows="2" placeholder="Type a reply…"></textarea><button id="snd">Send</button></div>`;
  $('#back').onclick = () => $('#ibx').classList.remove('open');
  $('#asg').onchange = async () => { await api(`/conversations/${id}/assign`, { method: 'POST', body: { userId: Number($('#asg').value) || null } }); toast('Assigned'); loadConvs(); };
  $('#cls').onclick = async () => { await api(`/conversations/${id}/status`, { method: 'POST', body: { status: c.status === 'open' ? 'closed' : 'open' } }); loadConvs(); openConv(id); };
  $('#ledbtn').onclick = () => { const l = c.ledger || prompt('Tally ledger name for this contact'); if (l) { window.onSent = () => openConv(id); openSend({ docType: 'ledger', ledger: l, phone: c.phone }); } };
  const sendTxt = async () => { const text = $('#txt').value.trim(); if (!text) return; $('#txt').value = '';
    try { await api('/messages/send', { method: 'POST', body: { conversationId: id, text } }); } catch (e) { toast('❌ ' + e.message); } };
  $('#snd').onclick = sendTxt; $('#txt').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendTxt(); } };
  (await api(`/conversations/${id}/messages`)).forEach(appendMsg);
  loadConvs(); refreshBadges();
}

/* ---------- Wallet ---------- */
async function wallet() {
  const w = await api('/wallet');
  const max = Math.max(1, ...w.usage.map((u) => u.spent));
  $('#main').innerHTML = `<h2>Wallet & Usage</h2>
  <div class="grid"><div class="card stat"><span>Current balance</span><b style="color:${w.balance < w.pricing.lowBalance ? 'var(--red)' : 'inherit'}">${inr(w.balance)}</b></div>
    <div class="card stat"><span>Text message</span><b>${inr(w.pricing.text)}</b></div><div class="card stat"><span>Document message</span><b>${inr(w.pricing.document)}</b></div>
    ${w.byKind.map((k) => `<div class="card stat"><span>${esc(k.kind)} sent</span><b>${k.count}</b><span>${inr(k.cost)}</span></div>`).join('')}</div>
  ${me.role === 'admin' ? `<div class="card"><h3>Recharge wallet</h3><div class="row"><div><label>Amount (₹)</label><input id="ramt" type="number" value="500"></div><div><label>Reference / note</label><input id="rnote" placeholder="UPI txn id"></div><div style="flex:0"><button id="rgo">Recharge</button></div></div>
    <div class="row" style="margin-top:8px">${[100, 500, 1000, 5000].map((a) => `<button class="sec qa" data-a="${a}" style="flex:0">+₹${a}</button>`).join('')}</div></div>` : ''}
  <div class="card"><h3>Last 30 days spend</h3>${w.usage.length ? w.usage.map((u) => `<div style="display:flex;gap:8px;align-items:center;margin:3px 0"><span style="width:90px" class="mut">${u.day}</span><div style="height:14px;background:var(--g2);border-radius:3px;width:${(u.spent / max) * 60}%"></div><span>${inr(u.spent)} · ${u.messages} msgs</span></div>`).join('') : '<p class="mut">No usage yet.</p>'}</div>
  <div class="card"><h3>Transactions</h3><table><tr><th>Date</th><th>Type</th><th>Note</th><th>Amount</th><th>Balance</th></tr>${w.transactions.map((t) => `<tr><td>${t.created_at}</td><td><span class="pill ${t.type === 'credit' ? 'ok' : ''}">${t.type}</span></td><td>${esc(t.note)}</td><td>${t.type === 'credit' ? '+' : '-'}${inr(t.amount)}</td><td>${inr(t.balance_after)}</td></tr>`).join('')}</table></div>`;
  document.querySelectorAll('.qa').forEach((b) => (b.onclick = () => ($('#ramt').value = b.dataset.a)));
  const rg = $('#rgo'); if (rg) rg.onclick = async () => { try { await api('/wallet/recharge', { method: 'POST', body: { amount: Number($('#ramt').value), note: $('#rnote').value || 'Wallet recharge' } }); toast('Wallet recharged'); wallet(); refreshBadges(); } catch (e) { toast('❌ ' + e.message); } };
}

/* ---------- Team ---------- */
async function team() {
  users = await api('/users');
  $('#main').innerHTML = `<h2>Team Management</h2>
  ${me.role === 'admin' ? `<div class="card"><h3>Add team member</h3><div class="row"><div><label>Name</label><input id="un"></div><div><label>Email</label><input id="ue"></div><div><label>Password</label><input id="up" type="password"></div>
    <div><label>Role</label><select id="ur"><option value="agent">Agent</option><option value="admin">Admin</option></select></div><div style="flex:0"><button id="uadd">Add</button></div></div></div>` : ''}
  <div class="card"><table><tr><th>Name</th><th>Email</th><th>Role</th><th>Open chats</th><th>Messages sent</th><th>Status</th><th></th></tr>
  ${users.map((u) => `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td>${u.role}</td><td>${u.open_chats}</td><td>${u.sent}</td><td><span class="pill ${u.active ? 'ok' : 'bad'}">${u.active ? 'Active' : 'Disabled'}</span></td>
    <td>${me.role === 'admin' && u.id !== me.id ? `<button class="sec tog" data-id="${u.id}" data-a="${u.active ? 0 : 1}">${u.active ? 'Disable' : 'Enable'}</button> <button class="sec rst" data-id="${u.id}">Reset password</button>` : ''}</td></tr>`).join('')}</table></div>`;
  const add = $('#uadd'); if (add) add.onclick = async () => { try { await api('/users', { method: 'POST', body: { name: $('#un').value, email: $('#ue').value, password: $('#up').value, role: $('#ur').value } }); toast('User added'); team(); } catch (e) { toast('❌ ' + e.message); } };
  document.querySelectorAll('.tog').forEach((b) => (b.onclick = async () => { await api('/users/' + b.dataset.id, { method: 'PATCH', body: { active: b.dataset.a === '1' } }); team(); }));
  document.querySelectorAll('.rst').forEach((b) => (b.onclick = async () => { const p = prompt('New password'); if (p) { await api('/users/' + b.dataset.id, { method: 'PATCH', body: { password: p } }); toast('Password updated'); } }));
}

/* ---------- Notifications ---------- */
async function notifications() {
  const n = await api('/notifications');
  $('#main').innerHTML = `<h2>Notifications</h2><div class="card">${n.map((x) => `<div style="padding:8px 0;border-bottom:1px solid var(--bd)">${x.read ? '' : '🟢 '}<b>${esc(x.title)}</b><div class="mut">${esc(x.body)} · ${x.created_at}</div></div>`).join('') || '<p class="mut">No notifications</p>'}</div>`;
  await api('/notifications/read', { method: 'POST' }); refreshBadges();
}

if (token && me) boot(); else showLogin();
