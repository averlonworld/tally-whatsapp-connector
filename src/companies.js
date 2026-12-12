/**
 * Several Tally companies, one WhatsApp number.
 *  - mode 'all'      : WhatsApp works in every company
 *  - mode 'selected' : only in the ticked companies (others: the add-on stays quiet, Alt+W explains why)
 * Each company can have its own name on messages/PDFs and its own automation (on/off, times) on top of the
 * main settings. Settings key 'companies': { mode, enabled: [names], known: [names], profiles: { name: {...} } }
 */
const settings = require('./settings');

const cfg = () => settings.get('companies');
const save = (c) => settings.set('companies', c);

/** Every company Tally has asked about or reported, so the dashboard can list it even when it is closed */
function remember(name) {
  if (!name) return;
  const c = cfg();
  if (!c.known.includes(name)) save({ ...c, known: [...c.known, name] });
}

function isEnabled(name) {
  if (!name) return true; // company unknown (old add-on / mock): do not block
  const c = cfg();
  return c.mode !== 'selected' || c.enabled.includes(name);
}

/** Switch one company on/off (used by Tally F12 and the dashboard) */
function setEnabled(name, on) {
  if (!name) return cfg();
  remember(name);
  const c = cfg();
  let enabled = c.mode === 'selected' ? [...c.enabled] : [...c.known]; // leaving "all" mode: start from every known company
  enabled = on ? [...new Set([...enabled, name])] : enabled.filter((n) => n !== name);
  const allOn = c.known.every((n) => enabled.includes(n));
  return save({ ...c, mode: allOn ? 'all' : 'selected', enabled });
}

const profile = (name) => (name && cfg().profiles?.[name]) || {};

/** Name shown on messages and PDFs: the company's own display name, else the Tally company name, else the business name */
function displayName(name) {
  return profile(name).displayName || name || settings.get('business').name;
}

/** Business details for documents of this company (name, GSTIN, UPI... per company where set) */
function business(name) {
  const b = settings.get('business'); const p = profile(name);
  const out = { ...b };
  for (const k of ['gstin', 'upiId', 'phone', 'email', 'address']) if (p[k]) out[k] = p[k];
  out.name = p.displayName || (cfg().known.length > 1 && name ? name : b.name || name);
  return out;
}

/** Automation settings for a company: main settings with this company's own choices on top */
function automationFor(name) {
  const own = profile(name).automation || {};
  const clean = Object.fromEntries(Object.entries(own).filter(([, v]) => v !== null && v !== undefined && v !== ''));
  return { ...settings.get('automation'), ...clean };
}

function setProfile(name, patch) {
  if (!name) return;
  remember(name);
  const c = cfg();
  save({ ...c, profiles: { ...c.profiles, [name]: { ...(c.profiles?.[name] || {}), ...patch } } });
}

/* ---- Tally serial number: one plan covers every company of one TallyPrime serial (priced per WhatsApp number; the admin included, more users bought in the Licentic portal).
 * Settings raw 'tallySerial': { serial, edu, at, companies: { "<serial>": [company names seen with it] } } */
const loadSerial = () => { try { return JSON.parse(settings.raw('tallySerial') || '{}'); } catch { return {}; } };
/** Tally answered: remember its serial and the companies open in it */
function noteSerial({ serial, edu } = {}, open = []) {
  const s = loadSerial();
  const companies = { ...(s.companies || {}) };
  if (serial) companies[serial] = [...new Set([...(companies[serial] || []), ...open.filter(Boolean)])];
  const changed = s.serial !== (serial || '');
  settings.setRaw('tallySerial', JSON.stringify({ serial: serial || '', edu: !!edu, at: new Date().toISOString(), companies }));
  return changed;
}
/** { serial: current Tally serial ('' = unknown / Educational), edu, at, companies: names under the current serial } */
function serialInfo() {
  const s = loadSerial();
  return { serial: s.serial || '', edu: !!s.edu, at: s.at || '', companies: (s.companies || {})[s.serial] || [], all: s.companies || {} };
}

module.exports = { noteSerial, serialInfo, cfg, save, remember, isEnabled, setEnabled, profile, displayName, business, automationFor, setProfile };
