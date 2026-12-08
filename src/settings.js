/** Runtime settings editable from the dashboard (stored in SQLite, defaults from .env) */
const db = require('./db');
const config = require('./config');

const DEFAULTS = {
  business: {
    name: config.business.name, gstin: config.business.gstin, address: '', phone: '', email: '',
    upiId: config.business.upiId, upiName: config.business.upiName, bankDetails: '', logo: '',
    footer: 'Thank you for your business!',
  },
  tally: { url: config.tally.url, company: config.tally.company },
  templates: {
    invoice: 'Dear {party},\n\nThank you for your business! 🙏\nPlease find attached *{type} {number}* dated {date} for *{amount}*.\n{payment}\n\nRegards,\n{business}',
    salesOrder: 'Dear {party},\n\nWe confirm your order *{number}* dated {date} for *{amount}*. The order confirmation is attached.\n\nRegards,\n{business}',
    purchaseOrder: 'Dear {party},\n\nPlease find attached our Purchase Order *{number}* dated {date} for *{amount}*.\nKindly confirm and share the expected delivery date.\n\nRegards,\n{business}',
    quotation: 'Dear {party},\n\nThank you for your enquiry. 🙏\nPlease find attached our Quotation *{number}* dated {date} for *{amount}*.\nWe look forward to your order.\n\nRegards,\n{business}',
    proforma: 'Dear {party},\n\nPlease find attached Proforma Invoice *{number}* dated {date} for *{amount}*.\n{payment}\n\nRegards,\n{business}',
    deliveryNote: 'Dear {party},\n\nYour goods have been dispatched. 🚚\nPlease find attached Delivery Note *{number}* dated {date}.\n{dispatch}\n\nRegards,\n{business}',
    receipt: 'Dear {party},\n\nWe have received your payment of *{amount}* (Receipt {number}, {date}). Thank you! 🙏\n\nRegards,\n{business}',
    voucher: 'Dear {party},\n\nPlease find attached {type} *{number}* dated {date} for *{amount}*.\n\nRegards,\n{business}',
    ledger: 'Dear {party},\n\nPlease find attached your account statement{period}.\nClosing balance: *{balance}*\n{payment}\n\nRegards,\n{business}',
    reminder: 'Dear {party},\n\nThis is a gentle reminder that *{amount}* is outstanding on your account.\n{bills}\n{payment}\n\nPlease ignore if already paid. 🙏\n\nRegards,\n{business}',
    confirmation: 'Dear {party},\n\nPlease find attached the confirmation of accounts{period}.\nAs per our books, the balance in your account as on {date} is *{balance}*.\n\nKindly check and reply *Confirmed*, or send us your statement if your books show a different balance.\n\nRegards,\n{business}',
    report: 'Please find attached the {report} of {business}{period}.',
  },
  quickReplies: [
    'Thank you! We have received your message and will get back to you shortly.',
    'Your order has been dispatched. 🚚',
    'Payment received, thank you! 🙏',
    'Please share your GSTIN and billing address.',
    'Our office hours are 10 AM – 7 PM, Monday to Saturday.',
  ],
  // inbox labels (WhatsApp Business style): tag conversations and filter by them
  labels: ['New order', 'Payment follow-up', 'Complaint', 'Important'],
  automation: {
    autoSend: false, autoSendTypes: ['Sales'], pollMinutes: 5, includePayment: true,
    receiptThanks: true,
    reminders: false, reminderHour: 10, reminderEveryDays: 7, reminderMinAmount: 1000, reminderAttachStatement: true,
    // ageing slabs in days overdue (15,30,60 -> Not due, 1-15, 16-30, 31-60, Over 60); remind only bills overdue more than N days;
    // PDF with reminders: 'letter' (formal reminder letter with pending bills) or 'statement' (ledger statement)
    ageingSlabs: [15, 30, 60], reminderMinOverdue: 0, reminderPdf: 'letter',
    // send the whole day's vouchers (not sent yet) to their parties at a fixed time
    dailySend: false, dailySendTime: '17:00', dailySendTypes: ['Sales'],
    // owner's daily business summary on WhatsApp (sales, receipts, outstanding)
    ownerSummary: false, ownerSummaryTime: '20:00', ownerPhones: '',
    // month-end: statement of account to every party with a balance
    monthlyStatements: false, monthlyDay: 1, monthlyMinAmount: 1,
  },
  // invoice PDF: Tally's own print format, or the connector's design (customised in Settings > Invoice design)
  invoice: {
    source: 'connector', style: 'modern', accent: '#075E54',
    showLogo: true, showHsn: true, showQtyRate: true, showAmountWords: true, showNarration: true, showPartyDetails: true,
    showQR: true, showSignature: true, signatory: 'Authorised Signatory', signatureImage: '',
    titleSales: 'TAX INVOICE', copyLabel: 'Original for Recipient', terms: '',
  },
  // protect each linked WhatsApp number (limits.js): pause between messages, cap per hour (0 = no cap), the admin's own
  // daily cap of new people (0 = WhatsApp's tier for the number: 250, 2,000, 10,000, 100,000), campaigns on/off
  limits: { gapSeconds: 4, perHour: 60, campaigns: true },
  // several Tally companies with one WhatsApp number (see companies.js)
  companies: { mode: 'all', enabled: [], known: [], profiles: {} },
};

function get(key) {
  const row = db.prepare('SELECT value FROM settings WHERE key=?').get(key);
  const val = row ? JSON.parse(row.value) : undefined;
  const def = DEFAULTS[key];
  if (def && !Array.isArray(def) && typeof def === 'object') return { ...def, ...(val || {}) };
  return val === undefined ? def : val;
}

function set(key, value) {
  db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run(key, JSON.stringify(value));
  return get(key);
}

const all = () => Object.fromEntries(Object.keys(DEFAULTS).map((k) => [k, get(k)]));
const raw = (key) => db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value;
const setRaw = (key, v) => db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, v);

module.exports = { get, set, all, raw, setRaw, DEFAULTS };
