// Stripe: Checkout for deposits/full payments (card saved for the balance),
// automatic off-session balance charges, and webhooks.
// Env: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET
const Stripe = require('stripe');
const { db, log } = require('./db');
const bookings = require('./bookings');
const mailer = require('./mailer');
const pricing = require('./pricing');
const { prettyRange, todayLocal, pretty } = require('./dates');
const BRAND = require('../content/site').brand;
const settings = require('./settings');

let stripe = null;
function enabled() {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}
function client() {
  if (!enabled()) return null;
  if (!stripe) stripe = Stripe(process.env.STRIPE_SECRET_KEY);
  return stripe;
}

async function customerFor(b) {
  if (b.stripe_customer) return b.stripe_customer;
  const c = await client().customers.create({ name: b.name, email: b.email, phone: b.phone || undefined, metadata: { booking: b.code } });
  db.prepare('UPDATE bookings SET stripe_customer = ? WHERE id = ?').run(c.id, b.id);
  return c.id;
}

// Stripe Checkout for whatever is due now on this booking.
async function checkoutSession(b) {
  const amount = bookings.amountDueNow(b);
  if (amount <= 0) throw new Error('Nothing is due on this booking.');
  const first = b.paid_cents <= 0;
  const kind = first ? (amount >= b.total_cents ? 'full' : 'deposit') : 'balance';
  const label = { full: 'Payment in full', deposit: 'Deposit', balance: 'Remaining balance' }[kind];
  const customer = await customerFor(b);
  const site = bookings.SITE_URL();
  const session = await client().checkout.sessions.create({
    mode: 'payment',
    customer,
    payment_method_types: ['card'],
    line_items: [{
      quantity: 1,
      price_data: {
        currency: 'usd',
        unit_amount: amount,
        product_data: {
          name: `${label}: ${BRAND.name}, ${prettyRange(b.checkin, b.checkout)}`,
          description: `Booking ${b.code}. Total stay ${pricing.money(b.total_cents, { showCents: true })} incl. ${+(settings.get('tax_rate') * 100).toFixed(2)}% ${BRAND.taxLabel}.`,
        },
      },
    }],
    // Save the card so the balance can be charged automatically before arrival.
    payment_intent_data: {
      setup_future_usage: kind === 'deposit' ? 'off_session' : undefined,
      description: `${label} for ${b.code}`,
      metadata: { booking: b.code, kind },
    },
    metadata: { booking: b.code, kind },
    expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
    success_url: `${site}/booking/${b.code}/paid?t=${b.token}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${site}/booking/${b.code}?t=${b.token}&cancelled=1`,
  });
  db.prepare('UPDATE bookings SET stripe_session = ? WHERE id = ?').run(session.id, b.id);
  return session;
}

// Confirm a completed Checkout session (idempotent: webhook and success page both call it).
async function settleSession(sessionOrId) {
  const session = typeof sessionOrId === 'string'
    ? await client().checkout.sessions.retrieve(sessionOrId, { expand: ['payment_intent'] })
    : sessionOrId;
  if (session.payment_status !== 'paid') return { paid: false };
  const b = bookings.byCode(session.metadata && session.metadata.booking);
  if (!b) return { paid: true, error: 'Booking not found' };
  let pi = session.payment_intent;
  if (typeof pi === 'string') pi = await client().paymentIntents.retrieve(pi);
  bookings.recordPayment(b, {
    kind: session.metadata.kind || 'deposit',
    amount: session.amount_total,
    ref: pi ? pi.id : session.id,
    customer: typeof session.customer === 'string' ? session.customer : session.customer && session.customer.id,
    paymentMethod: pi && (typeof pi.payment_method === 'string' ? pi.payment_method : pi.payment_method && pi.payment_method.id),
  });
  return { paid: true, booking: bookings.byId(b.id) };
}

async function handleWebhook(rawBody, signature) {
  const event = client().webhooks.constructEvent(rawBody, signature, process.env.STRIPE_WEBHOOK_SECRET);
  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    await settleSession(event.data.object.id);
  } else if (event.type === 'checkout.session.expired') {
    const b = bookings.byCode(event.data.object.metadata && event.data.object.metadata.booking);
    if (b && b.status === 'hold' && b.stripe_session === event.data.object.id) {
      db.prepare("UPDATE bookings SET status = 'expired', updated_at = datetime('now') WHERE id = ?").run(b.id);
      log(b.id, 'Checkout expired; dates released');
    }
  }
  return event.type;
}

// Charge balances that are due (runs every hour; tries each booking once a day).
async function chargeDueBalances() {
  if (!enabled()) return [];
  const today = todayLocal();
  const due = db.prepare(`SELECT * FROM bookings WHERE kind = 'stay' AND status = 'confirmed' AND paid_cents > 0 AND paid_cents < total_cents
    AND balance_due_date IS NOT NULL AND balance_due_date <= ? AND checkout > ?
    AND (balance_attempted_at IS NULL OR balance_attempted_at < datetime('now', '-23 hours'))`).all(today, today);
  const results = [];
  for (const b of due) {
    const amount = b.total_cents - b.paid_cents;
    db.prepare("UPDATE bookings SET balance_attempted_at = datetime('now') WHERE id = ?").run(b.id);
    try {
      if (!b.stripe_customer || !b.stripe_payment_method) throw Object.assign(new Error('No saved card on file'), { code: 'no_card' });
      const pi = await client().paymentIntents.create({
        amount, currency: 'usd', customer: b.stripe_customer, payment_method: b.stripe_payment_method,
        off_session: true, confirm: true, description: `Remaining balance for ${b.code}`, metadata: { booking: b.code, kind: 'balance' },
      }, { idempotencyKey: `balance-${b.code}-${today}` });
      if (pi.status === 'succeeded') {
        bookings.recordPayment(b, { kind: 'balance', amount, ref: pi.id });
        results.push({ code: b.code, ok: true });
        continue;
      }
      throw new Error(`Payment status: ${pi.status}`);
    } catch (err) {
      db.prepare("UPDATE bookings SET balance_status = 'failed', updated_at = datetime('now') WHERE id = ?").run(b.id);
      log(b.id, `Balance charge failed: ${err.message}`);
      const link = `${bookings.SITE_URL()}/pay/${b.code}?t=${b.token}`;
      mailer.send({
        to: b.email, replyTo: process.env.NOTIFY_EMAIL,
        subject: `Action needed: balance for your ${BRAND.name} stay`, title: 'Your balance payment didn’t go through',
        html: `<p>Hi ${mailer.esc(String(b.name || '').split(' ')[0])}, we tried to charge the remaining ${pricing.money(amount, { showCents: true })} for your stay on ${pretty(b.checkin)}, but your bank didn't approve it.</p>
          <p><a href="${link}" style="display:inline-block;background:#3e5a4c;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none">Pay the balance</a></p>`,
      });
      mailer.notifyHost(`Balance charge failed: ${b.name}`, `<p>The ${pricing.money(amount, { showCents: true })} balance for ${prettyRange(b.checkin, b.checkout)} didn't go through (${mailer.esc(err.message)}). The guest has been emailed a payment link.</p>`);
      results.push({ code: b.code, ok: false, error: err.message });
    }
  }
  return results;
}

module.exports = { enabled, checkoutSession, settleSession, handleWebhook, chargeDueBalances };
