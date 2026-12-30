// End-to-end tests for the booking engine and calendar hub.
// Run: npm test   (uses a throwaway database)
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aspens-'));
process.env.DB_PATH = path.join(tmp, 'test.db');
process.env.ADMIN_PASSWORD = 'correct-horse';
process.env.SESSION_SECRET = 'test-secret';
delete process.env.STRIPE_SECRET_KEY;
delete process.env.SMTP_USER;

const app = require('../server');
const { db } = require('../lib/db');
require('../lib/settings').set({ base_weekday_cents: 16500, base_weekend_cents: 26000 }); // fixed prices so the arithmetic below stays readable
const settings = require('../lib/settings');
const sync = require('../lib/sync');
const exporter = require('../lib/export');
const ical = require('../lib/ical');
const bookings = require('../lib/bookings');
const pricing = require('../lib/pricing');
const { todayLocal, addDays } = require('../lib/dates');

// Pick a summer far enough ahead to always be bookable and in season.
const Y = Number(todayLocal().slice(0, 4)) + (todayLocal().slice(5) > '05-01' ? 1 : 0);
const D = (md) => `${Y}-${md}`;

// Fake Airbnb / VRBO calendar server
let feedBodies = {};
const feedServer = http.createServer((req, res) => {
  const body = feedBodies[req.url];
  if (!body) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': 'text/calendar' });
  res.end(body);
});
let base, feedBase, server;

const AIRBNB_ICS = (events) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Airbnb Inc//Hosting Calendar//EN',
  ...events.flatMap((e) => ['BEGIN:VEVENT', `DTSTART;VALUE=DATE:${e[0].replace(/-/g, '')}`, `DTEND;VALUE=DATE:${e[1].replace(/-/g, '')}`, `UID:${e[3] || e[0]}@airbnb.com`, `SUMMARY:${e[2]}`, 'END:VEVENT']),
  'END:VCALENDAR'].join('\r\n');

test.before(async () => {
  await new Promise((r) => feedServer.listen(0, r));
  feedBase = `http://localhost:${feedServer.address().port}`;
  server = app.listen(0);
  await new Promise((r) => server.on('listening', r));
  base = `http://localhost:${server.address().port}`;
  process.env.SITE_URL = base;
});
test.after(() => { server.close(); feedServer.close(); });

const post = (p, body) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('ical parser handles folding, date-times and cancelled events', () => {
  const text = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nDTSTART;VALUE=DATE:20270610\r\nDTEND;VALUE=DATE:20270613\r\nUID:abc\r\nSUMMARY:Reserv\r\n ed\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nDTSTART:20270701T150000Z\r\nDTEND:20270703T100000Z\r\nUID:x2\r\nSTATUS:CANCELLED\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nDTSTART:20270801\r\nUID:x3\r\nEND:VEVENT\r\nEND:VCALENDAR';
  const ev = ical.parse(text);
  assert.equal(ev.length, 2);
  assert.deepEqual([ev[0].start, ev[0].end, ev[0].summary], ['2027-06-10', '2027-06-13', 'Reserved']);
  assert.deepEqual([ev[1].start, ev[1].end], ['2027-08-01', '2027-08-02']);
  const out = ical.build({ name: 'x', events: [{ uid: 'u1', start: '2027-06-10', end: '2027-06-12', summary: 'A, b; c' }] });
  assert.match(out, /DTSTART;VALUE=DATE:20270610/);
  assert.deepEqual(ical.parse(out)[0].summary, 'A, b; c');
});

test('pricing: weekday/weekend, cleaning, dogs, 9% tax, deposit schedule', () => {
  // Find a Sunday in July → Sun..Wed check-out = 3 weekday nights; then a Thu→Sun = Thu + Fri + Sat.
  let sun = D('07-01'); while (new Date(sun + 'T00:00:00Z').getUTCDay() !== 0) sun = addDays(sun, 1);
  const q = pricing.quote({ checkin: sun, checkout: addDays(sun, 3), adults: 2, pets: 1 });
  const s = settings.all();
  assert.equal(q.rent, 3 * s.base_weekday_cents);
  assert.equal(q.taxable, q.rent + s.cleaning_fee_cents + s.pet_fee_cents);
  assert.equal(q.tax, Math.round(q.taxable * 0.09));
  assert.equal(q.total, q.taxable + q.tax);
  assert.equal(q.deposit, Math.round(q.total / 2));
  assert.equal(q.balanceDue, addDays(sun, -7));
  const thu = addDays(sun, 4);
  const q2 = pricing.quote({ checkin: thu, checkout: addDays(thu, 3), adults: 2 });
  assert.equal(q2.rent, s.base_weekday_cents + 2 * s.base_weekend_cents);
  assert.ok(pricing.quote({ checkin: thu, checkout: addDays(thu, 1), adults: 2 }).errors.length, 'min nights enforced');
  assert.ok(pricing.quote({ checkin: thu, checkout: addDays(thu, 3), adults: 4, children: 2 }).errors.length, 'max guests enforced');
});

test('seasonal rate rules override the base price', () => {
  db.prepare("INSERT INTO rate_rules (name, start_date, end_date, weekday_cents, weekend_cents, min_nights) VALUES ('July 4th', ?, ?, 30000, 35000, 3)").run(D('07-02'), D('07-05'));
  const r = pricing.nightRate(D('07-03'));
  assert.equal(r.rule, 'July 4th');
  assert.equal(r.minNights, 3);
});

test('closed season and lead time block booking', async () => {
  const r = await (await post('/api/quote', { checkin: D('01-10'), checkout: D('01-12'), adults: 2 })).json();
  assert.ok(r.errors.some((e) => /closed season/.test(e)));
  const t = todayLocal();
  const r2 = await (await post('/api/quote', { checkin: t, checkout: addDays(t, 2), adults: 2 })).json();
  assert.ok(r2.errors.length);
});

test('Airbnb + VRBO calendars block nights; failed fetch keeps last copy', async () => {
  feedBodies['/airbnb.ics'] = AIRBNB_ICS([[D('06-10'), D('06-14'), 'Reserved', 'r1'], [D('06-20'), D('06-22'), 'Airbnb (Not available)', 'b1']]);
  feedBodies['/vrbo.ics'] = AIRBNB_ICS([[D('06-14'), D('06-16'), 'Reserved - Smith', 'v1']]);
  db.prepare("UPDATE feeds SET url = ? WHERE channel = 'airbnb'").run(`${feedBase}/airbnb.ics`);
  db.prepare("UPDATE feeds SET url = ? WHERE channel = 'vrbo'").run(`${feedBase}/vrbo.ics`);
  const res = await sync.syncAll();
  assert.ok(res.every((r) => r.ok), JSON.stringify(res));
  const cal = await (await fetch(`${base}/api/calendar?from=${D('06-01')}&months=1`)).json();
  assert.equal(cal.days[D('06-10')].s, 'booked');
  assert.equal(cal.days[D('06-13')].s, 'booked');
  assert.equal(cal.days[D('06-15')].s, 'booked'); // VRBO
  assert.equal(cal.days[D('06-16')].s, 'open');   // check-out day is open
  assert.equal(cal.days[D('06-20')].s, 'booked');
  // Feed goes down: dates must stay blocked.
  delete feedBodies['/airbnb.ics'];
  const res2 = await sync.syncAll();
  assert.equal(res2.find((r) => r.channel === 'airbnb').ok, false);
  assert.equal(db.prepare("SELECT event_count FROM feeds WHERE channel='airbnb'").get().event_count, 2);
  const cal2 = await (await fetch(`${base}/api/calendar?from=${D('06-01')}&months=1`)).json();
  assert.equal(cal2.days[D('06-11')].s, 'booked');
  feedBodies['/airbnb.ics'] = AIRBNB_ICS([[D('06-10'), D('06-14'), 'Reserved', 'r1'], [D('06-20'), D('06-22'), 'Airbnb (Not available)', 'b1']]);
  await sync.syncAll();
});

test('booking request: overlapping dates refused, back-to-back allowed', async () => {
  const guest = { name: 'Test Guest', email: 'guest@example.com', phone: '207-555-0100', agree: true, adults: 2 };
  const bad = await post('/api/book', { ...guest, checkin: D('06-12'), checkout: D('06-15') });
  assert.equal(bad.status, 409);
  // Same-day turnover: Airbnb guest leaves 06-16? VRBO ends 06-16 → arrive 06-16.
  const ok = await post('/api/book', { ...guest, checkin: D('06-16'), checkout: D('06-19') });
  assert.equal(ok.status, 200, await ok.clone().text());
  const out = await ok.json();
  assert.match(out.redirect, /^\/booking\/ATA-/);
  const b = db.prepare('SELECT * FROM bookings ORDER BY id DESC LIMIT 1').get();
  assert.equal(b.status, 'request'); // no Stripe key → request mode
  // A request doesn't hold the dates until approved...
  const cal = await (await fetch(`${base}/api/calendar?from=${D('06-01')}&months=1`)).json();
  assert.equal(cal.days[D('06-17')].s, 'open');
  // ...approving does.
  assert.ok(bookings.approve(b.id).ok);
  const cal2 = await (await fetch(`${base}/api/calendar?from=${D('06-01')}&months=1`)).json();
  assert.equal(cal2.days[D('06-17')].s, 'booked');
  // Guest page works with token, 404 without.
  assert.equal((await fetch(`${base}${out.redirect}`)).status, 200);
  assert.equal((await fetch(`${base}/booking/${b.code}`)).status, 404);
  // Recording a payment confirms it.
  bookings.recordPayment(bookings.byId(b.id), { kind: 'manual', amount: b.deposit_cents, ref: 'm1' });
  assert.equal(bookings.byId(b.id).status, 'confirmed');
  assert.equal(bookings.recordPayment(bookings.byId(b.id), { kind: 'manual', amount: b.deposit_cents, ref: 'm1' }), false, 'payments are idempotent');
});

test('validation: missing details and honeypot rejected', async () => {
  const r = await post('/api/book', { checkin: D('07-20'), checkout: D('07-23'), adults: 2, name: '', email: 'x', phone: '1', agree: true });
  assert.equal(r.status, 400);
  const r2 = await post('/api/book', { checkin: D('07-20'), checkout: D('07-23'), adults: 2, name: 'Bot', email: 'b@x.com', phone: '2075550100', agree: true, website: 'spam' });
  assert.equal(r2.status, 400);
});

test('holds expire and release dates', () => {
  const r = bookings.create({ checkin: D('08-02'), checkout: D('08-05'), adults: 2, children: 0, pets: 0, name: 'Holder', email: 'h@example.com', phone: '2075550101', message: '', status: 'hold' });
  assert.ok(r.booking);
  assert.ok(bookings.create({ checkin: D('08-03'), checkout: D('08-06'), adults: 2, children: 0, pets: 0, name: 'Second', email: 's@example.com', phone: '2075550102', message: '', status: 'hold' }).error, 'second guest blocked by hold');
  db.prepare("UPDATE bookings SET hold_expires_at = datetime('now', '-1 minute') WHERE id = ?").run(r.booking.id);
  assert.equal(bookings.expireStale(), 1);
  assert.ok(bookings.create({ checkin: D('08-03'), checkout: D('08-06'), adults: 2, children: 0, pets: 0, name: 'Second', email: 's@example.com', phone: '2075550102', message: '', status: 'hold' }).booking);
});

test('exports: each channel gets everything except its own events, no echoes', () => {
  const confirmed = db.prepare("SELECT * FROM bookings WHERE status = 'confirmed'").get();
  const airbnb = ical.parse(exporter.build('airbnb'));
  const vrbo = ical.parse(exporter.build('vrbo'));
  const all = ical.parse(exporter.build('all', { forHost: true }));
  const has = (evs, a, b) => evs.some((e) => e.start === a && e.end === b);
  assert.ok(has(airbnb, confirmed.checkin, confirmed.checkout), 'direct booking goes to Airbnb');
  assert.ok(has(airbnb, D('06-14'), D('06-16')), 'VRBO booking goes to Airbnb');
  assert.ok(!has(airbnb, D('06-10'), D('06-14')), 'Airbnb never gets its own booking back');
  assert.ok(has(vrbo, D('06-10'), D('06-14')), 'Airbnb booking goes to VRBO');
  assert.ok(!has(vrbo, D('06-14'), D('06-16')), 'VRBO never gets its own booking back');
  assert.ok(airbnb.every((e) => !/Test Guest/.test(e.summary)), 'no guest names sent to channels');
  assert.ok(all.some((e) => /Test Guest/.test(e.summary)), 'host calendar shows names');
  assert.ok(airbnb.some((e) => /closed/i.test(e.summary)), 'closed season exported');
  // Echo: Airbnb re-exports our direct booking as "Not available" with identical dates → not sent to VRBO twice / no conflict.
  feedBodies['/airbnb.ics'] = AIRBNB_ICS([[D('06-10'), D('06-14'), 'Reserved', 'r1'], [confirmed.checkin, confirmed.checkout, 'Airbnb (Not available)', 'echo1']]);
});

test('echoes are ignored, real double bookings are flagged', async () => {
  await sync.syncAll();
  const confirmed = db.prepare("SELECT * FROM bookings WHERE status = 'confirmed'").get();
  assert.equal(bookings.byId(confirmed.id).conflict, null, 'echo of our own booking is not a conflict');
  const vrbo = ical.parse(exporter.build('vrbo'));
  assert.equal(vrbo.filter((e) => e.start === confirmed.checkin && e.end === confirmed.checkout).length, 1, 'echo not duplicated');
  // Now a real overlapping Airbnb reservation shows up.
  feedBodies['/airbnb.ics'] = AIRBNB_ICS([[D('06-10'), D('06-14'), 'Reserved', 'r1'], [addDays(confirmed.checkin, 1), addDays(confirmed.checkout, 2), 'Reserved', 'r9']]);
  await sync.syncAll();
  assert.match(bookings.byId(confirmed.id).conflict || '', /Airbnb/);
});

test('ical export requires the secret token', async () => {
  assert.equal((await fetch(`${base}/calendar/wrong/airbnb.ics`)).status, 404);
  const ok = await fetch(`${base}/calendar/${settings.icalToken()}/airbnb.ics`);
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('content-type'), /text\/calendar/);
});

test('admin: locked without login, every page renders after login', async () => {
  const r = await fetch(`${base}/admin`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  const bad = await fetch(`${base}/admin/login`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'password=nope', redirect: 'manual' });
  assert.equal(bad.status, 401);
  const login = await fetch(`${base}/admin/login`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'password=correct-horse', redirect: 'manual' });
  assert.equal(login.status, 302);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const b = db.prepare("SELECT id FROM bookings WHERE kind='stay' LIMIT 1").get();
  for (const p of ['/admin', `/admin/calendar?month=${Y}-06`, '/admin/bookings', '/admin/bookings?filter=requests', '/admin/bookings?filter=closed', `/admin/bookings/${b.id}`, '/admin/rates', '/admin/channels', `/admin/taxes?year=${Y}`, '/admin/reviews']) {
    const res = await fetch(base + p, { headers: { cookie } });
    assert.equal(res.status, 200, `${p} → ${res.status}`);
  }
  const csv = await (await fetch(`${base}/admin/taxes.csv?year=${Y}`, { headers: { cookie } })).text();
  assert.match(csv, /Test Guest/);
  // Block dates through the admin form
  const blk = await fetch(`${base}/admin/blocks`, { method: 'POST', headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' }, body: `checkin=${D('09-01')}&checkout=${D('09-03')}&note=Family`, redirect: 'manual' });
  assert.match(blk.headers.get('location'), /ok=/);
  const cal = await (await fetch(`${base}/api/calendar?from=${D('09-01')}&months=1`)).json();
  assert.equal(cal.days[D('09-01')].s, 'booked');
  // Save settings
  const save = await fetch(`${base}/admin/rates`, { method: 'POST', headers: { cookie, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ booking_mode: 'request', base_weekday: '170', base_weekend: '265', cleaning_fee: '75', pet_fee: '50', max_pets: '2', min_nights: '2', max_nights: '30', max_guests: '5', weekly_discount_pct: '10', deposit_pct: '50', balance_days_before: '7', min_lead_days: '1', booking_window_days: '365', tax_pct: '9', season_enabled: 'on', export_closed_season: 'on', season_open: '04-10', season_close: '10-31', checkin_time: '3:00 PM', checkout_time: '10:00 AM', contact_phone: '207-838-0117', cancellation_policy: 'x', arrival_instructions: 'y' }).toString(), redirect: 'manual' });
  assert.match(save.headers.get('location'), /ok=/);
  assert.equal(settings.get('base_weekday_cents'), 17000);
  assert.equal(settings.get('weekly_discount_pct'), 10);
});

test('public pages: gallery shows every photo, contact form saves a message', async () => {
  const site = require('../content/site');
  const html = await (await fetch(`${base}/gallery`)).text();
  const count = (html.match(/data-lightbox="/g) || []).length;
  assert.equal(count, site.galleryGroups.reduce((a, g) => a + g.photos.length, 0));
  assert.ok(count >= 50, `gallery has ${count} photos`);
  assert.match(html, /instagram-media/);
  const home = await (await fetch(`${base}/`)).text();
  assert.match(home, /See all \d+ photos/);
  assert.equal((home.match(/class="instagram-media"/g) || []).length, 3);
  assert.doesNotMatch(home, /[Gg]as fireplace/);
  for (const p of ['/contact', '/policies', '/book']) assert.equal((await fetch(base + p)).status, 200, p);
  const bad = await fetch(`${base}/contact`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'name=&email=x&body=', redirect: 'manual' });
  assert.equal(bad.status, 400);
  const ok = await fetch(`${base}/contact`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'name=Sam&email=sam%40example.com&body=Is+the+loft+ok+for+a+6+year+old%3F', redirect: 'manual' });
  assert.equal(ok.status, 302);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM messages').get().n, 1);
  const social = require('../lib/social');
  assert.equal(social.normalize('https://www.instagram.com/amongsttheaspens/p/DeVKzbZM2ip/?img_index=1'), 'https://www.instagram.com/p/DeVKzbZM2ip/');
  assert.equal(social.normalize('https://example.com/x'), null);
});
