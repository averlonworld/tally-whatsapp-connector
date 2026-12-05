/**
 * Ageing slabs for receivables: every pending bill falls in a slab by its days overdue
 * (due date = bill date + the credit period entered in Tally).
 * Slabs come from Automation settings, e.g. [15, 30, 60] -> Not due · 1-15 · 16-30 · 31-60 · Over 60 days.
 *
 * Tally cannot answer the connector while it waits for one of the add-on's requests, so the Tally screen
 * (F4 Receivables) is served from a copy kept here and refreshed in the background (see snapshot / kick).
 */
const settings = require('./settings');

const DEFAULT = [15, 30, 60];

/** The slab limits in days: 1 to 3 rising whole numbers */
function slabs(list) {
  const src = list !== undefined ? list : settings.get('automation').ageingSlabs;
  const arr = (Array.isArray(src) ? src : String(src || '').split(/[,\s/]+/)).map((x) => parseInt(x, 10)).filter((n) => n > 0 && n < 10000);
  const out = [...new Set(arr)].sort((a, b) => a - b).slice(0, 3);
  return out.length ? out : DEFAULT;
}

/** Parses what the user typed ("15, 30, 60"); throws a readable error when it is not usable */
function parseSlabs(text) {
  const parts = String(text || '').split(/[,\s/]+/).filter(Boolean);
  if (!parts.length || parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) throw new Error('Ageing slabs: enter 1 to 3 day limits, e.g. 15, 30, 60');
  const n = parts.map(Number);
  if (n.some((x) => x < 1 || x > 9999) || n.some((x, i) => i && x <= n[i - 1])) throw new Error('Ageing slabs: each limit must be bigger than the one before, e.g. 15, 30, 60');
  return n;
}

/** Column labels: Not due, 1-15 days, 16-30 days, 31-60 days, Over 60 days */
function labels(s = slabs()) {
  const out = ['Not due'];
  let from = 1;
  for (const to of s) { out.push(`${from}-${to} days`); from = to + 1; }
  out.push(`Over ${s[s.length - 1]} days`);
  return out;
}

/** Slab index of a bill overdue by `days` (0 = not due yet) */
function slabOf(days, s = slabs()) {
  if (!(days > 0)) return 0;
  const i = s.findIndex((x) => days <= x);
  return i === -1 ? s.length + 1 : i + 1;
}

/** Adds ageing to a party from getOutstanding(): amounts per slab, oldest slab, bill-wise total */
function forParty(o, s = slabs()) {
  const amounts = Array(s.length + 2).fill(0);
  for (const b of o.bills || []) amounts[slabOf(b.overdueDays, s)] += b.amount;
  const billed = amounts.reduce((x, y) => x + y, 0);
  return { ageing: amounts.map((x) => Math.round(x * 100) / 100), slab: (o.bills || []).length ? slabOf(o.maxOverdue, s) : -1, billed };
}

/** Overdue amounts by slab as text for messages: "31-60 days: ₹5,800 · Over 60 days: ₹2,000" */
function summaryText(bills, s = slabs()) {
  const lab = labels(s); const amt = Array(s.length + 2).fill(0);
  for (const b of bills) amt[slabOf(b.overdueDays, s)] += b.amount;
  const inr = (n) => '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 });
  return amt.map((a, i) => (i && a ? `${lab[i]} overdue: ${inr(a)}` : '')).filter(Boolean).join(' · ');
}

/* ---------------------------------------------------------------- copy for the Tally screen */
const snaps = new Map(); // company -> { at: Date, rows }
const running = new Set();

async function refresh(company) {
  if (running.has(company)) return;
  running.add(company);
  const tally = require('./tally');
  try {
    const rows = await tally.withCompany(company, () => tally.getOutstanding());
    snaps.set(company, { at: new Date(), rows });
  } catch { /* Tally busy or closed: keep the last copy */ } finally { running.delete(company); }
}

/** Refreshes the copy a moment later (once Tally is free again), at most once a minute */
function kick(company, delay = 1500) {
  const s = snaps.get(company);
  if (running.has(company) || (s && !s.stale && Date.now() - s.at.getTime() < 60000)) return;
  setTimeout(() => refresh(company), delay);
}

const snapshot = (company) => snaps.get(company) || null;

/** A voucher was saved: refresh the copy soon even if it is less than a minute old */
function stale(company) {
  const s = snaps.get(company);
  if (s) s.stale = true;
  kick(company, 5000);
}

module.exports = { DEFAULT, slabs, parseSlabs, labels, slabOf, forParty, summaryText, refresh, kick, stale, snapshot };
