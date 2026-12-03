// Email via SMTP (same Gmail app-password setup as the other Real Easy Sites builds).
// Env: SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, MAIL_FROM, NOTIFY_EMAIL
const nodemailer = require('nodemailer');
const BRAND = require('../content/site').brand;

let transport = null;
function configured() {
  return Boolean(process.env.SMTP_USER && process.env.SMTP_PASS);
}

function getTransport() {
  if (!configured()) return null;
  if (!transport) {
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port: Number(process.env.SMTP_PORT || 465),
      secure: String(process.env.SMTP_SECURE || 'true') !== 'false',
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  }
  return transport;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Simple, readable email shell.
function wrap(title, bodyHtml) {
  return `<!doctype html><html><body style="margin:0;background:#eef0ea;font-family:Helvetica,Arial,sans-serif;color:#26261f">
  <div style="max-width:560px;margin:0 auto;padding:28px 20px">
    <div style="font-family:Georgia,serif;font-size:20px;color:${BRAND.emailAccent};margin-bottom:18px">${esc(BRAND.name)}</div>
    <div style="background:#fff;border-radius:10px;padding:26px 24px;line-height:1.55;font-size:15px">
      <h1 style="font-family:Georgia,serif;font-weight:normal;font-size:22px;margin:0 0 14px">${esc(title)}</h1>
      ${bodyHtml}
    </div>
    <div style="font-size:12px;color:#6b6f63;margin-top:16px">${esc(BRAND.name)}, ${esc(BRAND.city)}, ${esc(BRAND.region)}</div>
  </div></body></html>`;
}

async function send({ to, subject, title, html, text, replyTo }) {
  const t = getTransport();
  if (!t || !to) {
    console.log(`[mail] (not sent${t ? '' : ': SMTP not configured'}) to=${to} subject=${subject}`);
    return false;
  }
  try {
    await t.sendMail({
      from: process.env.MAIL_FROM || `"${BRAND.name}" <${process.env.SMTP_USER}>`,
      to, subject, replyTo,
      html: wrap(title || subject, html),
      text: text || html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
    });
    return true;
  } catch (err) {
    console.error('[mail] send failed:', err.message);
    return false;
  }
}

function notifyHost(subject, html) {
  return send({ to: process.env.NOTIFY_EMAIL, subject, title: subject, html });
}

module.exports = { send, notifyHost, configured, esc };
