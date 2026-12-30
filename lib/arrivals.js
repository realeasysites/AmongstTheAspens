// Sends each direct guest their arrival details a few days before check-in.
const { db, log } = require('./db');
const settings = require('./settings');
const mailer = require('./mailer');
const { addDays, todayLocal, pretty, prettyRange } = require('./dates');
const site = require('../content/site');
const BRAND = site.brand;

const nl2br = (s) => mailer.esc(s).replace(/\r?\n/g, '<br>');

function due(today, s) {
  return db.prepare(`SELECT * FROM bookings WHERE kind = 'stay' AND status = 'confirmed' AND arrival_sent_at IS NULL
    AND checkin >= ? AND checkin <= ? ORDER BY checkin`).all(today, addDays(today, Number(s.arrival_days_before) || 0));
}

// Tell the host once per booking when we can't send automatically.
async function remindHost(b, why) {
  if (b.arrival_reminded_at) return;
  const ok = await mailer.notifyHost(`Send arrival details to ${b.name}`,
    `<p><b>${mailer.esc(b.name)}</b> arrives ${pretty(b.checkin)} and has not been sent the address and door code. ${mailer.esc(why)}</p><p>${mailer.esc(b.phone)} · ${mailer.esc(b.email)}</p>`);
  if (ok) db.prepare("UPDATE bookings SET arrival_reminded_at = datetime('now') WHERE id = ?").run(b.id);
}

// Runs every hour. A failed send is tried again next time.
async function sendDue(today = todayLocal()) {
  const s = settings.all();
  const results = [];
  for (const b of due(today, s)) {
    if (!s.arrival_details.trim()) {
      await remindHost(b, 'Add them under Rates & rules in admin and they will go out by themselves.');
      results.push({ code: b.code, sent: false, reason: 'no_details' });
      continue;
    }
    if (b.paid_cents < b.total_cents) {
      await remindHost(b, 'The balance is still unpaid, so they were held back. They will go out once it is paid.');
      results.push({ code: b.code, sent: false, reason: 'unpaid' });
      continue;
    }
    const ok = await mailer.send({
      to: b.email, replyTo: process.env.NOTIFY_EMAIL,
      subject: `Arrival details for your stay at ${BRAND.name}`, title: 'Your arrival details',
      html: `<p>Hi ${mailer.esc(String(b.name || '').trim().split(/\s+/)[0] || 'there')}, we're looking forward to having you ${prettyRange(b.checkin, b.checkout)}.</p>
        <p>${nl2br(s.arrival_details)}</p>
        <p>Check-in is after ${mailer.esc(s.checkin_time)} and check-out is by ${mailer.esc(s.checkout_time)}.</p>
        <p><b>Good to know:</b> the house is off-grid, and the air conditioning only runs while the generator is on. Instructions are posted inside.</p>
        <p>Questions? Call or text ${mailer.esc(s.contact_phone)}.</p><p>${mailer.esc(site.hosts)}</p>`,
    });
    if (ok) {
      db.prepare("UPDATE bookings SET arrival_sent_at = datetime('now') WHERE id = ?").run(b.id);
      log(b.id, 'Arrival details emailed to the guest');
    }
    results.push({ code: b.code, sent: ok });
  }
  return results;
}

module.exports = { sendDue };
