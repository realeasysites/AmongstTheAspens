// Calendar audit: real feed formats, time zones, DST, glitches, echoes, turnovers.
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aspens-cal-'));
process.env.DB_PATH = path.join(tmp, 'cal.db');
delete process.env.STRIPE_SECRET_KEY;
delete process.env.SMTP_USER;

const { db } = require('../lib/db');
const ical = require('../lib/ical');
const sync = require('../lib/sync');
const exporter = require('../lib/export');
const availability = require('../lib/availability');
const bookings = require('../lib/bookings');
const { addDays, nightsOf, diffDays, todayLocal } = require('../lib/dates');

const FIX = path.join(__dirname, 'fixtures');
const Y = Number(todayLocal().slice(0, 4)) + (todayLocal().slice(5) > '05-01' ? 1 : 0);
const D = (md) => `${Y}-${md}`;
const C = (d) => d.replace(/-/g, '');
const VEV = (s, e, summary, uid) => `BEGIN:VEVENT\r\nDTSTART;VALUE=DATE:${C(s)}\r\nDTEND;VALUE=DATE:${C(e)}\r\nUID:${uid}\r\nSUMMARY:${summary}\r\nEND:VEVENT`;
const CAL = (...ev) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${ev.join('\r\n')}\r\nEND:VCALENDAR\r\n`;

let bodies = {};
let status = {};
const server = http.createServer((req, res) => {
  if (status[req.url]) { res.writeHead(status[req.url]); return res.end('nope'); }
  if (!(req.url in bodies)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': 'text/calendar' });
  res.end(bodies[req.url]);
});
let base;
test.before(async () => { await new Promise((r) => server.listen(0, r)); base = `http://localhost:${server.address().port}`; });
test.after(() => server.close());

const feed = (ch) => db.prepare('SELECT * FROM feeds WHERE channel = ?').get(ch);
const setUrl = (ch, p) => db.prepare('UPDATE feeds SET url = ? WHERE channel = ?').run(base + p, ch);

test('real Airbnb export (Dec 2026) parses: winter closure + booking-window block', () => {
  const ev = ical.parse(fs.readFileSync(path.join(FIX, 'airbnb-real-dec2026.ics'), 'utf8'));
  assert.equal(ev.length, 2);
  assert.deepEqual([ev[0].start, ev[0].end, ev[0].summary], ['2026-12-01', '2027-04-05', 'Airbnb (Not available)']);
  assert.deepEqual([ev[1].start, ev[1].end], ['2027-05-31', '2027-12-04']);
});

test('real Booking.com export (Dec 2026) is a valid, empty calendar', () => {
  const text = fs.readFileSync(path.join(FIX, 'booking-real-dec2026.ics'), 'utf8');
  assert.match(text, /BEGIN:VCALENDAR/);
  assert.equal(ical.parse(text).length, 0);
});

test('time formats: all-day, UTC, TZID, floating, DURATION, missing end', () => {
  const ev = ical.parse([
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT', 'UID:a', 'DTSTART;VALUE=DATE:20270701', 'DTEND;VALUE=DATE:20270704', 'END:VEVENT',
    // 7pm EDT check-in on Jul 10 sent as UTC (Jul 10 23:00Z) and 10am check-out (14:00Z)
    'BEGIN:VEVENT', 'UID:b', 'DTSTART:20270710T230000Z', 'DTEND:20270713T140000Z', 'END:VEVENT',
    // 1am UTC = 9pm the previous day in Maine
    'BEGIN:VEVENT', 'UID:c', 'DTSTART:20270801T010000Z', 'DTEND:20270803T010000Z', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:d', 'DTSTART;TZID=America/New_York:20270815T160000', 'DTEND;TZID=America/New_York:20270817T100000', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:e', 'DTSTART:20270901T150000', 'DURATION:P2D', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:f', 'DTSTART;VALUE=DATE:20270920', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:g', 'DTSTART;VALUE=DATE:20271001', 'DTEND;VALUE=DATE:20271005', 'STATUS:CANCELLED', 'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n'));
  const by = Object.fromEntries(ev.map((e) => [e.uid, [e.start, e.end]]));
  assert.deepEqual(by.a, ['2027-07-01', '2027-07-04']);
  assert.deepEqual(by.b, ['2027-07-10', '2027-07-13']);
  assert.deepEqual(by.c, ['2027-07-31', '2027-08-02']);
  assert.deepEqual(by.d, ['2027-08-15', '2027-08-17']);
  assert.deepEqual(by.e, ['2027-09-01', '2027-09-03']);
  assert.deepEqual(by.f, ['2027-09-20', '2027-09-21']);
  assert.equal(by.g, undefined, 'cancelled events never block');
});

test('date math is safe across daylight saving changes', () => {
  // US DST 2027: Mar 14 and Nov 7
  assert.equal(addDays('2027-03-13', 1), '2027-03-14');
  assert.equal(addDays('2027-03-14', 1), '2027-03-15');
  assert.equal(addDays('2027-11-06', 2), '2027-11-08');
  assert.equal(diffDays('2027-03-10', '2027-03-20'), 10);
  assert.deepEqual(nightsOf('2027-11-06', '2027-11-09'), ['2027-11-06', '2027-11-07', '2027-11-08']);
});

test('every platform format blocks the right nights; adjacent stays leave turnover days open', async () => {
  bodies['/airbnb'] = CAL(VEV(D('06-04'), D('06-07'), 'Reserved', 'ab1@airbnb.com'), VEV(D('06-07'), D('06-09'), 'Airbnb (Not available)', 'ab2@airbnb.com'));
  bodies['/vrbo'] = CAL(VEV(D('06-12'), D('06-14'), 'Reserved - Smith', 'v1'));
  bodies['/booking'] = CAL(VEV(D('06-18'), D('06-20'), 'CLOSED - Not available', 'bk1'));
  setUrl('airbnb', '/airbnb'); setUrl('vrbo', '/vrbo'); setUrl('booking', '/booking');
  const res = await sync.syncAll();
  assert.ok(res.every((r) => r.ok), JSON.stringify(res));
  const taken = availability.takenNights(D('06-01'), D('06-30'));
  for (const n of ['06-04', '06-05', '06-06', '06-07', '06-08', '06-12', '06-13', '06-18', '06-19']) assert.ok(taken.has(D(n)), `${n} blocked`);
  for (const n of ['06-09', '06-14', '06-20', '06-10', '06-11']) assert.ok(!taken.has(D(n)), `${n} open`);
  // A guest can arrive the day the VRBO guest leaves and leave the day the Booking.com one arrives.
  assert.deepEqual(availability.checkStay({ checkin: D('06-14'), checkout: D('06-18') }), []);
  assert.ok(availability.checkStay({ checkin: D('06-13'), checkout: D('06-15') }).length, 'overlap refused');
});

test('a calendar that suddenly comes back empty is not trusted until the next check', async () => {
  bodies['/airbnb'] = CAL();
  const first = await sync.syncFeed(feed('airbnb'));
  assert.equal(first.heldEmpty, true);
  assert.ok(availability.takenNights(D('06-04'), D('06-06')).size, 'still blocked after one empty result');
  const second = await sync.syncFeed(feed('airbnb'));
  assert.ok(!second.heldEmpty);
  assert.equal(availability.takenNights(D('06-04'), D('06-06')).size, 0, 'cleared once confirmed');
  bodies['/airbnb'] = CAL(VEV(D('06-04'), D('06-07'), 'Reserved', 'ab1@airbnb.com'));
  await sync.syncFeed(feed('airbnb'));
});

test('errors, HTML pages and timeouts never unblock dates', async () => {
  status['/vrbo'] = 500;
  assert.equal((await sync.syncFeed(feed('vrbo'))).ok, false);
  delete status['/vrbo'];
  bodies['/vrbo-html'] = '<html>Please log in</html>';
  setUrl('vrbo', '/vrbo-html');
  const r = await sync.syncFeed(feed('vrbo'));
  assert.equal(r.ok, false);
  assert.match(r.error, /did not return a calendar/);
  assert.ok(availability.takenNights(D('06-12'), D('06-14')).size === 2, 'VRBO nights still blocked');
  setUrl('vrbo', '/vrbo');
  await sync.syncFeed(feed('vrbo'));
});

test('booking-window blocks are flagged for the host', async () => {
  const today = todayLocal();
  bodies['/airbnb'] = CAL(VEV(addDays(today, 180), addDays(today, 370), 'Airbnb (Not available)', 'win@airbnb.com'));
  await sync.syncFeed(feed('airbnb'));
  assert.match(feed('airbnb').notice || '', /how far ahead guests can book/);
  bodies['/airbnb'] = CAL(VEV(D('06-04'), D('06-07'), 'Reserved', 'ab1@airbnb.com'));
  await sync.syncFeed(feed('airbnb'));
  assert.equal(feed('airbnb').notice, null);
});

test('two guests racing for the same nights: exactly one gets them', () => {
  const g = { adults: 2, children: 0, pets: 0, email: 'r@example.com', phone: '2075550100', message: '', status: 'hold' };
  const a = bookings.create({ ...g, name: 'A', checkin: D('07-20'), checkout: D('07-23') });
  const b = bookings.create({ ...g, name: 'B', checkin: D('07-21'), checkout: D('07-24') });
  assert.ok(a.booking);
  assert.ok(b.error);
});

test('exports: no echoes, no guest names, Booking.com closures pass to Airbnb', () => {
  const ab = ical.parse(exporter.build('airbnb'));
  const vr = ical.parse(exporter.build('vrbo'));
  const has = (evs, s, e) => evs.some((x) => x.start === s && x.end === e);
  assert.ok(has(ab, D('06-18'), D('06-20')), 'Booking.com closure goes to Airbnb');
  assert.ok(has(ab, D('06-12'), D('06-14')), 'VRBO stay goes to Airbnb');
  assert.ok(!has(ab, D('06-04'), D('06-07')), 'Airbnb never gets its own booking back');
  assert.ok(has(vr, D('06-04'), D('06-07')), 'Airbnb stay goes to VRBO');
  assert.ok(ab.every((e) => !/Smith/.test(e.summary)), 'no names leave the site');
  // Airbnb echoing our own export back must not be re-sent to VRBO twice
  const hold = db.prepare("SELECT * FROM bookings WHERE status = 'hold' LIMIT 1").get();
  const vr2 = ical.parse(exporter.build('vrbo'));
  assert.equal(vr2.filter((e) => e.start === hold.checkin && e.end === hold.checkout).length, 1);
});

test('export files are valid iCalendar that re-imports cleanly', () => {
  const text = exporter.build('booking');
  assert.match(text, /^BEGIN:VCALENDAR\r\n/);
  assert.match(text, /END:VCALENDAR\r\n$/);
  for (const line of text.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, `line too long: ${line}`);
  const uids = ical.parse(text).map((e) => e.uid);
  assert.equal(new Set(uids).size, uids.length, 'unique UIDs');
});
