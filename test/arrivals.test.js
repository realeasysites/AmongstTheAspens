const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
process.env.DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'aspens-arr-')), 't.db');
process.env.NOTIFY_EMAIL = 'host@example.com';
const mailer = require('../lib/mailer');
const mail = []; let up = true;
mailer.send = async (m) => { mail.push(m); return up; };
mailer.notifyHost = async (subject, html) => { mail.push({ to: 'HOST', subject, html }); return true; };
const { db } = require('../lib/db');
const settings = require('../lib/settings');
const pricing = require('../lib/pricing');
const upgrades = require('../lib/upgrades');
const arrivals = require('../lib/arrivals');
const T = '2027-07-10';
let n = 0;
const add = (checkin, o = {}) => db.prepare('INSERT INTO bookings (code, token, kind, status, checkin, checkout, name, email, phone, total_cents, paid_cents) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
  .run(o.code || `C${++n}`, 't', 'stay', o.status || 'confirmed', checkin, '2027-07-20', 'Ann <b>', 'ann@example.com', '1', 100, o.paid ?? 100).lastInsertRowid;

test('one-time upgrades replace old defaults only, and never undo the host', () => {
  settings.set({ base_weekday_cents: 16500, base_weekend_cents: 27500, cancellation_policy: 'All payments are non-refundable. If your plans change, call or text us as soon as you can.' });
  upgrades.run();
  assert.equal(pricing.nightRate('2027-07-01').cents, 21500, 'old default replaced');
  assert.equal(pricing.nightRate('2027-07-02').cents, 27500, 'price the host chose is kept');
  assert.match(settings.get('cancellation_policy'), /at least 30 days/);
  settings.set({ base_weekday_cents: 16500, cancellation_policy: 'Mine' });
  upgrades.run();
  assert.equal(pricing.nightRate('2027-07-01').cents, 16500);
  assert.equal(settings.get('cancellation_policy'), 'Mine');
});

test('no arrival details saved: host is reminded once, guest gets nothing', async () => {
  const id = add('2027-07-12');
  await arrivals.sendDue(T); await arrivals.sendDue(T);
  assert.equal(mail.length, 1); assert.equal(mail[0].to, 'HOST');
  db.prepare('DELETE FROM bookings WHERE id = ?').run(id); mail.length = 0;
});

test('details go once, to paid confirmed guests inside the window only', async () => {
  settings.set({ arrival_details: '1 Test Rd\nCode <1234>' });
  add('2027-07-13'); add('2027-07-14'); add('2027-07-09'); add('2027-07-12', { status: 'cancelled' }); add('2027-07-12', { status: 'request' });
  up = false; await arrivals.sendDue(T); up = true; mail.length = 0;
  await arrivals.sendDue(T); await arrivals.sendDue(T);
  assert.equal(mail.length, 1, 'retried after a failure, then sent once');
  assert.match(mail[0].html, /1 Test Rd<br>Code &lt;1234&gt;/); mail.length = 0;
});

test('unpaid balance holds the door code back until paid', async () => {
  const id = add('2027-07-11', { paid: 50 });
  await arrivals.sendDue(T);
  assert.deepEqual(mail.map((m) => m.to), ['HOST']);
  assert.ok(!/1234/.test(mail[0].html)); mail.length = 0;
  db.prepare('UPDATE bookings SET paid_cents = 100 WHERE id = ?').run(id);
  await arrivals.sendDue(T);
  assert.deepEqual(mail.map((m) => m.to), ['ann@example.com']);
});
