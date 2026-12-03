// Booking lifecycle: create holds/requests, confirm after payment, approve/decline,
// cancel, and the guest/host emails that go with each step.
const crypto = require('crypto');
const { db, log } = require('./db');
const settings = require('./settings');
const pricing = require('./pricing');
const availability = require('./availability');
const mailer = require('./mailer');
const { prettyRange, pretty } = require('./dates');
const site = require('../content/site');
const BRAND = site.brand;

const SITE_URL = () => (process.env.SITE_URL || 'http://localhost:3000').replace(/\/$/, '');

function newCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let c = '';
  for (const b of crypto.randomBytes(6)) c += alphabet[b % alphabet.length];
  return `ATA-${c}`;
}

function byCode(code) {
  return db.prepare('SELECT * FROM bookings WHERE code = ?').get(code);
}
function byId(id) {
  return db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
}

function guestLink(b) {
  return `${SITE_URL()}/booking/${b.code}?t=${b.token}`;
}

function amountDueNow(b) {
  if (b.paid_cents <= 0) return b.deposit_cents || b.total_cents;
  return Math.max(0, b.total_cents - b.paid_cents);
}

// Create a booking (hold for card payment, or a request) inside one synchronous
// transaction, so two guests can never take the same nights.
function create({ checkin, checkout, adults, children, pets, name, email, phone, message, status }) {
  const s = settings.all();
  const q = pricing.quote({ checkin, checkout, adults, children, pets }, s);
  if (q.errors.length) return { error: q.errors[0] };
  const tx = db.transaction(() => {
    const problems = availability.checkStay({ checkin, checkout }, s);
    if (problems.length) return { error: problems[0] };
    const code = newCode();
    const token = crypto.randomBytes(16).toString('base64url');
    const holdUntil = status === 'hold' ? `+${s.hold_minutes} minutes` : null;
    const info = db.prepare(`
      INSERT INTO bookings (code, token, kind, status, checkin, checkout, adults, children, pets, name, email, phone, message,
        quote_json, total_cents, tax_cents, deposit_cents, balance_due_date, hold_expires_at)
      VALUES (?, ?, 'stay', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${holdUntil ? "datetime('now', ?)" : 'NULL'})
    `).run(code, token, status, checkin, checkout, q.adults, q.children, q.pets, name, email, phone, message,
      JSON.stringify(q), q.total, q.tax, q.deposit, q.balanceDue, ...(holdUntil ? [holdUntil] : []));
    return { booking: byId(info.lastInsertRowid), quote: q };
  });
  const r = tx();
  if (r.booking) log(r.booking.id, status === 'hold' ? 'Guest started checkout (dates held for payment)' : 'Booking request received');
  return r;
}

function summaryHtml(b) {
  const q = JSON.parse(b.quote_json || '{}');
  const guests = `${b.adults} adult${b.adults === 1 ? '' : 's'}${b.children ? `, ${b.children} child${b.children === 1 ? '' : 'ren'}` : ''}${b.pets ? `, ${b.pets} dog${b.pets === 1 ? '' : 's'}` : ''}`;
  const rows = [
    ['Dates', `${prettyRange(b.checkin, b.checkout)} (${q.nightCount || ''} nights)`],
    ['Guests', guests],
    ['Total', pricing.money(b.total_cents, { showCents: true }) + ` incl. ${+(settings.get('tax_rate') * 100).toFixed(2)}% ${BRAND.taxLabel}`],
    ['Paid so far', pricing.money(b.paid_cents, { showCents: true })],
  ];
  if (b.total_cents > b.paid_cents && b.balance_due_date) rows.push(['Balance', `${pricing.money(b.total_cents - b.paid_cents, { showCents: true })}, charged automatically on ${pretty(b.balance_due_date)}`]);
  return `<table style="border-collapse:collapse;width:100%;font-size:14px">${rows.map(([k, v]) => `<tr><td style="padding:6px 0;color:#6b6f63;width:110px;vertical-align:top">${k}</td><td style="padding:6px 0">${mailer.esc(v)}</td></tr>`).join('')}</table>`;
}

// Called once a payment succeeds (from the Stripe webhook or the success page).
function recordPayment(b, { kind, amount, ref, customer, paymentMethod }) {
  const tx = db.transaction(() => {
    if (ref && db.prepare('SELECT 1 FROM payments WHERE stripe_ref = ?').get(ref)) return false; // already recorded
    db.prepare('INSERT INTO payments (booking_id, kind, amount_cents, stripe_ref) VALUES (?, ?, ?, ?)').run(b.id, kind, amount, ref || null);
    const paid = db.prepare("SELECT COALESCE(SUM(amount_cents), 0) n FROM payments WHERE booking_id = ?").get(b.id).n;
    const fullyPaid = paid >= b.total_cents;
    db.prepare(`UPDATE bookings SET paid_cents = ?, status = CASE WHEN status IN ('hold','approved','expired','request') THEN 'confirmed' ELSE status END,
      hold_expires_at = NULL, balance_status = ?, stripe_customer = COALESCE(?, stripe_customer),
      stripe_payment_method = COALESCE(?, stripe_payment_method), updated_at = datetime('now') WHERE id = ?`)
      .run(paid, fullyPaid ? 'paid' : 'scheduled', customer || null, paymentMethod || null, b.id);
    return true;
  });
  const isNew = tx();
  if (!isNew) return false;
  const after = byId(b.id);
  log(b.id, `Payment received: ${pricing.money(amount, { showCents: true })} (${kind})`);
  const wasNewBooking = ['hold', 'approved', 'expired', 'request'].includes(b.status);
  if (wasNewBooking) {
    // Dates could have been taken by another channel while the guest was paying.
    const clash = availability.takenNights(after.checkin, after.checkout, { excludeBookingId: after.id });
    if (clash.size) {
      const note = `Paid while those dates were also blocked by ${[...new Set([...clash.values()].map((v) => v.source))].join(', ')}`;
      db.prepare('UPDATE bookings SET conflict = ? WHERE id = ?').run(note, after.id);
      log(after.id, `Double-booking warning: ${note}`);
    }
    sendConfirmation(byId(b.id));
  } else if (kind === 'balance') {
    mailer.send({ to: after.email, subject: `Balance paid for your stay at ${BRAND.name}`, title: 'Your stay is paid in full', html: `<p>Hi ${mailer.esc(firstName(after))}, we charged the balance for your stay. You're all set.</p>${summaryHtml(after)}<p><a href="${guestLink(after)}">View your booking</a></p>` });
  }
  return true;
}

function firstName(b) {
  return String(b.name || '').trim().split(/\s+/)[0] || 'there';
}

function sendConfirmation(b) {
  const s = settings.all();
  mailer.send({
    to: b.email,
    replyTo: process.env.NOTIFY_EMAIL,
    subject: `You're booked: ${prettyRange(b.checkin, b.checkout)} at ${BRAND.name}`,
    title: "You're booked",
    html: `<p>Hi ${mailer.esc(firstName(b))}, thanks for booking with us directly. Here are your details. Your confirmation code is <b>${b.code}</b>.</p>
      ${summaryHtml(b)}
      <p>Check-in is after ${mailer.esc(s.checkin_time)} and check-out is by ${mailer.esc(s.checkout_time)}.</p>
      <p>${mailer.esc(s.arrival_instructions)}</p>
      <p><a href="${guestLink(b)}">View your booking</a></p>
      <p>Questions? Call or text ${mailer.esc(s.contact_phone)}.</p><p>${mailer.esc(site.hosts)}</p>`,
  });
  mailer.notifyHost(`New direct booking: ${b.name}, ${prettyRange(b.checkin, b.checkout)}${b.conflict ? ' (CHECK FOR DOUBLE BOOKING)' : ''}`,
    `${b.conflict ? `<p style="color:#9b2c1f"><b>Warning:</b> ${mailer.esc(b.conflict)}</p>` : ''}
     <p><b>${mailer.esc(b.name)}</b> · ${mailer.esc(b.email)} · ${mailer.esc(b.phone)}</p>${summaryHtml(b)}
     ${b.message ? `<p>Message: ${mailer.esc(b.message)}</p>` : ''}
     <p><a href="${SITE_URL()}/admin/bookings/${b.id}">Open in admin</a></p>`);
}

function sendRequestReceived(b) {
  mailer.send({
    to: b.email,
    replyTo: process.env.NOTIFY_EMAIL,
    subject: `We got your booking request for ${prettyRange(b.checkin, b.checkout)}`,
    title: 'Request received',
    html: `<p>Hi ${mailer.esc(firstName(b))}, thanks for your request. We'll look it over and reply within a day. Nothing has been charged yet.</p>${summaryHtml(b)}<p><a href="${guestLink(b)}">View your request</a></p>`,
  });
  mailer.notifyHost(`Booking request: ${b.name}, ${prettyRange(b.checkin, b.checkout)}`,
    `<p><b>${mailer.esc(b.name)}</b> · ${mailer.esc(b.email)} · ${mailer.esc(b.phone)}</p>${summaryHtml(b)}${b.message ? `<p>Message: ${mailer.esc(b.message)}</p>` : ''}
     <p><a href="${SITE_URL()}/admin/bookings/${b.id}">Approve or decline it in admin</a></p>`);
}

function approve(id) {
  const s = settings.all();
  const b = byId(id);
  if (!b || b.status !== 'request') return { error: 'Only open requests can be approved.' };
  const tx = db.transaction(() => {
    const problems = availability.checkStay({ checkin: b.checkin, checkout: b.checkout, excludeBookingId: b.id, ignoreLeadTime: true }, s);
    if (problems.length) return { error: problems[0] };
    db.prepare("UPDATE bookings SET status = 'approved', hold_expires_at = datetime('now', ?), updated_at = datetime('now') WHERE id = ?").run(`+${s.request_pay_hours} hours`, id);
    return { ok: true };
  });
  const r = tx();
  if (r.ok) {
    const a = byId(id);
    log(id, 'Request approved; payment link sent');
    mailer.send({
      to: a.email, replyTo: process.env.NOTIFY_EMAIL,
      subject: `Approved: your stay at ${BRAND.name}`, title: "You're approved",
      html: `<p>Hi ${mailer.esc(firstName(a))}, good news: we can host you. Pay ${pricing.money(amountDueNow(a), { showCents: true })} within ${s.request_pay_hours} hours to lock in your dates.</p>${summaryHtml(a)}
        <p><a href="${SITE_URL()}/pay/${a.code}?t=${a.token}" style="display:inline-block;background:#3e5a4c;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none">Pay and confirm</a></p>`,
    });
  }
  return r;
}

function decline(id, reason = '') {
  const b = byId(id);
  if (!b || !['request', 'approved'].includes(b.status)) return { error: 'This booking can no longer be declined.' };
  db.prepare("UPDATE bookings SET status = 'declined', hold_expires_at = NULL, updated_at = datetime('now') WHERE id = ?").run(id);
  log(id, `Request declined${reason ? `: ${reason}` : ''}`);
  mailer.send({
    to: b.email, replyTo: process.env.NOTIFY_EMAIL,
    subject: `About your request for ${prettyRange(b.checkin, b.checkout)}`, title: "We can't host these dates",
    html: `<p>Hi ${mailer.esc(firstName(b))}, unfortunately we can't host you for ${prettyRange(b.checkin, b.checkout)}.${reason ? ` ${mailer.esc(reason)}` : ''} Nothing was charged.</p><p>You're welcome to pick other dates at <a href="${SITE_URL()}">${BRAND.domain}</a>.</p>`,
  });
  return { ok: true };
}

function cancel(id, { notifyGuest = true } = {}) {
  const b = byId(id);
  if (!b || ['cancelled', 'declined', 'expired'].includes(b.status)) return { error: 'This booking is already closed.' };
  db.prepare("UPDATE bookings SET status = 'cancelled', hold_expires_at = NULL, balance_status = CASE WHEN balance_status = 'scheduled' THEN NULL ELSE balance_status END, updated_at = datetime('now') WHERE id = ?").run(id);
  log(id, 'Booking cancelled by host; dates released');
  if (notifyGuest && b.kind === 'stay' && b.email) {
    mailer.send({ to: b.email, replyTo: process.env.NOTIFY_EMAIL, subject: `Your booking ${b.code} was cancelled`, title: 'Booking cancelled',
      html: `<p>Hi ${mailer.esc(firstName(b))}, your booking for ${prettyRange(b.checkin, b.checkout)} has been cancelled. If a refund is due, it goes back to your card within 5 to 10 business days.</p><p>Questions? Call or text ${mailer.esc(settings.get('contact_phone'))}.</p>` });
  }
  return { ok: true };
}

function addBlock({ checkin, checkout, note }) {
  const tx = db.transaction(() => {
    const clash = availability.takenNights(checkin, checkout);
    if (clash.size) return { error: 'Some of those nights are already booked or blocked.' };
    const info = db.prepare("INSERT INTO bookings (code, token, kind, status, checkin, checkout, host_notes) VALUES (?, ?, 'block', 'block', ?, ?, ?)")
      .run(newCode().replace('ATA', 'BLK'), crypto.randomBytes(8).toString('hex'), checkin, checkout, note || '');
    return { ok: true, id: info.lastInsertRowid };
  });
  return tx();
}

// Expire unpaid holds and approved requests whose payment window ran out.
function expireStale() {
  const rows = db.prepare("SELECT * FROM bookings WHERE status IN ('hold','approved') AND hold_expires_at <= datetime('now')").all();
  for (const b of rows) {
    db.prepare("UPDATE bookings SET status = 'expired', updated_at = datetime('now') WHERE id = ?").run(b.id);
    log(b.id, b.status === 'hold' ? 'Checkout not completed; dates released' : 'Approved request not paid in time; dates released');
    if (b.status === 'approved') mailer.notifyHost(`Unpaid approval expired: ${b.name}`, `<p>${mailer.esc(b.name)} didn't pay for ${prettyRange(b.checkin, b.checkout)} in time, so the dates are open again.</p>`);
  }
  return rows.length;
}

module.exports = { create, byCode, byId, recordPayment, approve, decline, cancel, addBlock, expireStale, amountDueNow, guestLink, sendRequestReceived, sendConfirmation, summaryHtml, SITE_URL };
