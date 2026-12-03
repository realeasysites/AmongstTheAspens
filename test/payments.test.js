// Payment flow tests against a fake Stripe client (no network).
const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aspens-pay-'));
process.env.DB_PATH = path.join(tmp, 'pay.db');
process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_fake';
process.env.SITE_URL = 'https://example.test';
delete process.env.SMTP_USER;

// ---- Fake Stripe ----
const calls = [];
const sessions = new Map();
let nextPiStatus = 'succeeded';
let piCount = 0;
const fake = {
  customers: { create: async (p) => { calls.push(['customer', p]); return { id: 'cus_1' }; } },
  checkout: {
    sessions: {
      create: async (p) => {
        calls.push(['session', p]);
        const s = { id: `cs_${sessions.size + 1}`, url: `https://checkout.stripe.test/${sessions.size + 1}`, metadata: p.metadata, amount_total: p.line_items[0].price_data.unit_amount, customer: p.customer, payment_status: 'unpaid', payment_intent: null };
        sessions.set(s.id, s);
        return s;
      },
      retrieve: async (id) => sessions.get(id),
    },
  },
  paymentIntents: {
    retrieve: async (id) => ({ id, payment_method: 'pm_card' }),
    create: async (p, o) => {
      calls.push(['pi', p, o]);
      if (nextPiStatus === 'decline') { const e = new Error('Your card was declined.'); e.code = 'card_declined'; throw e; }
      return { id: `pi_bal_${++piCount}`, status: nextPiStatus };
    },
  },
  webhooks: {
    constructEvent: (raw, sig) => {
      if (sig !== 'good') throw new Error('bad signature');
      return JSON.parse(raw.toString());
    },
  },
};
const stripePath = require.resolve('stripe');
require.cache[stripePath] = { id: stripePath, filename: stripePath, loaded: true, exports: () => fake };

const app = require('../server');
const { db } = require('../lib/db');
const bookings = require('../lib/bookings');
const payments = require('../lib/payments');
const { todayLocal, addDays } = require('../lib/dates');

const Y = Number(todayLocal().slice(0, 4)) + (todayLocal().slice(5) > '05-01' ? 1 : 0);
let base, server;
test.before(async () => { server = app.listen(0); await new Promise((r) => server.on('listening', r)); base = `http://localhost:${server.address().port}`; });
test.after(() => server.close());

const guest = { name: 'Pay Guest', email: 'pay@example.com', phone: '207-555-0199', agree: true, adults: 2, pets: 1 };

test('instant book: hold → Stripe Checkout for the 50% deposit, card saved', async () => {
  const r = await fetch(`${base}/api/book`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...guest, checkin: `${Y}-07-11`, checkout: `${Y}-07-14` }) });
  const out = await r.json();
  assert.equal(r.status, 200, JSON.stringify(out));
  assert.match(out.redirect, /checkout\.stripe\.test/);
  const b = db.prepare('SELECT * FROM bookings ORDER BY id DESC LIMIT 1').get();
  assert.equal(b.status, 'hold');
  const sess = calls.find((c) => c[0] === 'session')[1];
  assert.equal(sess.line_items[0].price_data.unit_amount, b.deposit_cents);
  assert.equal(sess.payment_intent_data.setup_future_usage, 'off_session');
  assert.equal(sess.metadata.kind, 'deposit');
  assert.ok(b.deposit_cents < b.total_cents);
});

test('webhook confirms the booking once; bad signatures rejected', async () => {
  const b = db.prepare('SELECT * FROM bookings ORDER BY id DESC LIMIT 1').get();
  const s = sessions.get(b.stripe_session);
  s.payment_status = 'paid';
  s.payment_intent = 'pi_dep_1';
  const event = JSON.stringify({ type: 'checkout.session.completed', data: { object: { id: s.id } } });
  const bad = await fetch(`${base}/stripe/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'stripe-signature': 'nope' }, body: event });
  assert.equal(bad.status, 400);
  for (let i = 0; i < 2; i++) {
    const ok = await fetch(`${base}/stripe/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'stripe-signature': 'good' }, body: event });
    assert.equal(ok.status, 200);
  }
  // Success page also settles (idempotent)
  await fetch(`${base}/booking/${b.code}/paid?t=${b.token}&session_id=${s.id}`, { redirect: 'manual' });
  const after = bookings.byId(b.id);
  assert.equal(after.status, 'confirmed');
  assert.equal(after.paid_cents, b.deposit_cents, 'deposit counted once');
  assert.equal(after.stripe_payment_method, 'pm_card');
  assert.equal(after.balance_status, 'scheduled');
});

test('balance is charged off-session on the due date', async () => {
  const b = db.prepare("SELECT * FROM bookings WHERE status = 'confirmed' LIMIT 1").get();
  db.prepare('UPDATE bookings SET balance_due_date = ? WHERE id = ?').run(todayLocal(), b.id);
  const r = await payments.chargeDueBalances();
  assert.deepEqual(r, [{ code: b.code, ok: true }]);
  const pi = calls.filter((c) => c[0] === 'pi').pop();
  assert.equal(pi[1].amount, b.total_cents - b.paid_cents);
  assert.equal(pi[1].off_session, true);
  const after = bookings.byId(b.id);
  assert.equal(after.paid_cents, after.total_cents);
  assert.equal(after.balance_status, 'paid');
  assert.deepEqual(await payments.chargeDueBalances(), [], 'never charged twice');
});

test('declined balance → marked failed, guest gets a pay link that works', async () => {
  const r = bookings.create({ checkin: `${Y}-08-15`, checkout: `${Y}-08-18`, adults: 2, children: 0, pets: 0, name: 'Decline Guest', email: 'd@example.com', phone: '2075550123', message: '', status: 'hold' });
  bookings.recordPayment(r.booking, { kind: 'deposit', amount: r.booking.deposit_cents, ref: 'pi_dep_2', customer: 'cus_1', paymentMethod: 'pm_card' });
  db.prepare('UPDATE bookings SET balance_due_date = ? WHERE id = ?').run(todayLocal(), r.booking.id);
  nextPiStatus = 'decline';
  const res = await payments.chargeDueBalances();
  assert.equal(res[0].ok, false);
  const b = bookings.byId(r.booking.id);
  assert.equal(b.balance_status, 'failed');
  const pay = await fetch(`${base}/pay/${b.code}?t=${b.token}`, { redirect: 'manual' });
  assert.equal(pay.status, 303);
  const sess = calls.filter((c) => c[0] === 'session').pop()[1];
  assert.equal(sess.metadata.kind, 'balance');
  assert.equal(sess.line_items[0].price_data.unit_amount, b.total_cents - b.paid_cents);
  nextPiStatus = 'succeeded';
});

test('booking inside the balance window pays in full', async () => {
  const soon = addDays(todayLocal(), 3);
  const { quote } = require('../lib/pricing');
  const q = quote({ checkin: soon, checkout: addDays(soon, 2), adults: 2 });
  assert.equal(q.payInFull, true);
  assert.equal(q.deposit, q.total);
});

test('two guests paying for the same dates at the same moment: one wins, one is told', async () => {
  const body = (name) => JSON.stringify({ ...guest, name, pets: 0, checkin: `${Y}-09-10`, checkout: `${Y}-09-13` });
  const [a, b] = await Promise.all([
    fetch(`${base}/api/book`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body('Racer A') }),
    fetch(`${base}/api/book`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: body('Racer B') }),
  ]);
  const codes = [a.status, b.status].sort();
  assert.deepEqual(codes, [200, 409]);
  const loser = a.status === 409 ? await a.json() : await b.json();
  assert.match(loser.error, /already booked/);
});
