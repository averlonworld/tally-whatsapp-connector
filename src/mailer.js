/* Outgoing email (password reset links, security notices). Set up in .env:
     SMTP_HOST, SMTP_PORT (587, or 465 for SSL), SMTP_SECURE (true for 465), SMTP_USER, SMTP_PASS, MAIL_FROM
   MAIL_TRANSPORT=log writes emails to the console instead of sending them (testing only).
   Without SMTP_HOST, email is off and "Forgot password?" explains how an administrator resets passwords. */
const nodemailer = require('nodemailer');

let tx; // undefined = not made yet, false = email off
function transport() {
  if (tx !== undefined) return tx;
  const port = Number(process.env.SMTP_PORT || 587);
  if (String(process.env.MAIL_TRANSPORT || '').toLowerCase() === 'log') tx = { log: true };
  else if (process.env.SMTP_HOST) {
    tx = nodemailer.createTransport({
      host: process.env.SMTP_HOST, port,
      secure: String(process.env.SMTP_SECURE || '').toLowerCase() === 'true' || port === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' } : undefined,
      connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000,
    });
  } else tx = false;
  return tx;
}
const configured = () => !!transport();
const from = () => process.env.MAIL_FROM || (process.env.SMTP_USER ? `Tally WhatsApp Connector <${process.env.SMTP_USER}>` : 'Tally WhatsApp Connector <no-reply@localhost>');

async function send({ to, subject, text, html }) {
  const t = transport();
  if (!t) throw new Error('Email is not set up on this connector');
  if (t.log) { console.log(`[mail] to ${to}: ${subject}\n${text}\n[/mail]`); return; }
  await t.sendMail({ from: from(), to, subject, text, html });
}

const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Plain, widely compatible HTML email around a heading, paragraphs and an optional button */
function layout({ heading, paras, button, foot }) {
  return `<!doctype html><html><body style="margin:0;background:#f4f6f8;font-family:Segoe UI,Arial,sans-serif;color:#1f2933">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#fff;border-radius:12px;padding:32px">
<tr><td style="font-size:13px;font-weight:700;color:#00a884;padding-bottom:18px">Tally WhatsApp Connector</td></tr>
<tr><td style="font-size:20px;font-weight:700;padding-bottom:12px">${escHtml(heading)}</td></tr>
${paras.map((p) => `<tr><td style="font-size:14px;line-height:1.6;padding-bottom:12px">${escHtml(p)}</td></tr>`).join('')}
${button ? `<tr><td style="padding:8px 0 18px"><a href="${escHtml(button.url)}" style="display:inline-block;background:#00a884;color:#fff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:8px">${escHtml(button.label)}</a></td></tr>
<tr><td style="font-size:12px;color:#7b8794;line-height:1.5;padding-bottom:12px;word-break:break-all">If the button does not work, open this link: ${escHtml(button.url)}</td></tr>` : ''}
${foot ? `<tr><td style="font-size:12px;color:#7b8794;line-height:1.5;border-top:1px solid #e4e7eb;padding-top:14px">${escHtml(foot)}</td></tr>` : ''}
</table></td></tr></table></body></html>`;
}

module.exports = { configured, send, layout };
