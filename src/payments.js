const QRCode = require('qrcode');
const config = require('./config');
const settings = require('./settings');
const db = require('./db');

function upiLink(amount, note) {
  const b = settings.get('business');
  if (!b.upiId) return null;
  const p = new URLSearchParams({ pa: b.upiId, pn: b.upiName || b.name, am: Number(amount).toFixed(2), cu: 'INR', tn: note || 'Payment' });
  return `upi://pay?${p.toString()}`;
}

async function razorpayLink(amount, voucherNo, party, phone) {
  const { keyId, keySecret } = config.razorpay;
  if (!keyId || !keySecret) return null;
  const res = await fetch('https://api.razorpay.com/v1/payment_links', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64') },
    body: JSON.stringify({
      amount: Math.round(amount * 100), currency: 'INR', reference_id: `${voucherNo}-${Date.now()}`,
      description: `Payment for ${voucherNo}`, customer: { name: party, contact: phone ? `+${phone}` : undefined },
      notify: { sms: false, email: false },
    }),
  });
  if (!res.ok) throw new Error('Razorpay: ' + (await res.text()));
  return (await res.json()).short_url;
}

/** Returns { upi, url, qrPng(Buffer) } — url is Razorpay link if configured, else null */
async function createPayment({ amount, voucherNo, party, phone }) {
  if (!(amount > 0)) return null;
  const upi = upiLink(amount, `${voucherNo || 'Invoice'} ${party || ''}`.trim());
  let url = null;
  try { url = await razorpayLink(amount, voucherNo, party, phone); } catch (e) { console.error(e.message); }
  const target = upi || url;
  if (!target) return null;
  const qrPng = await QRCode.toBuffer(target, { width: 300, margin: 1 });
  db.prepare('INSERT INTO payment_links (voucher_no,party,amount,url,provider) VALUES (?,?,?,?,?)')
    .run(voucherNo || '', party || '', amount, url || upi, url ? 'razorpay' : 'upi');
  return { upi, url, qrPng };
}

module.exports = { createPayment, upiLink };
