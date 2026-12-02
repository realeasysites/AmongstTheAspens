// Calendar hub: pulls Airbnb / VRBO / Booking.com calendars on a schedule and
// before every payment, and flags overlapping reservations.
const { db, log } = require('./db');
const ical = require('./ical');
const mailer = require('./mailer');
const { todayLocal, addDays, prettyRange } = require('./dates');

const FETCH_TIMEOUT_MS = 15000;
const MAX_ICS_BYTES = 2 * 1024 * 1024;
let running = null;

async function fetchText(url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, redirect: 'follow', headers: { 'User-Agent': 'AmongstTheAspens-CalendarSync/1.0', Accept: 'text/calendar, */*' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    if (text.length > MAX_ICS_BYTES) throw new Error('Calendar file is too large');
    if (!text.includes('BEGIN:VCALENDAR')) throw new Error('That link did not return a calendar (.ics) file');
    return text;
  } finally {
    clearTimeout(timer);
  }
}

async function syncFeed(feed, timeoutMs = FETCH_TIMEOUT_MS) {
  if (!feed.url) return { channel: feed.channel, skipped: true };
  db.prepare("UPDATE feeds SET last_attempt = datetime('now') WHERE id = ?").run(feed.id);
  try {
    const text = await fetchText(feed.url, timeoutMs);
    // Only keep events that haven't ended more than a month ago.
    const cutoff = addDays(todayLocal(), -31);
    const events = ical.parse(text).filter((e) => e.end >= cutoff);
    const replace = db.transaction(() => {
      // Keep first_seen for events we already knew about, so new ones can be spotted.
      const known = new Map(db.prepare('SELECT uid, first_seen FROM external_events WHERE feed_id = ?').all(feed.id).map((r) => [r.uid, r.first_seen]));
      db.prepare('DELETE FROM external_events WHERE feed_id = ?').run(feed.id);
      const ins = db.prepare("INSERT INTO external_events (feed_id, uid, start_date, end_date, summary, description, first_seen) VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now')))");
      for (const e of events) ins.run(feed.id, e.uid, e.start, e.end, e.summary, e.description, known.get(e.uid) || null);
      db.prepare("UPDATE feeds SET last_success = datetime('now'), last_error = NULL, event_count = ?, stale_alerted = 0 WHERE id = ?").run(events.length, feed.id);
    });
    replace();
    return { channel: feed.channel, ok: true, events: events.length };
  } catch (err) {
    const msg = err.name === 'AbortError' ? 'Timed out reaching the calendar link' : err.message;
    // Keep the last good copy of the calendar: a failed fetch never unblocks dates.
    db.prepare('UPDATE feeds SET last_error = ? WHERE id = ?').run(msg, feed.id);
    return { channel: feed.channel, ok: false, error: msg };
  }
}

// Sync every connected calendar. Concurrent callers share one run.
function syncAll({ timeoutMs = FETCH_TIMEOUT_MS } = {}) {
  if (running) return running;
  const feeds = db.prepare("SELECT * FROM feeds WHERE url != ''").all();
  running = Promise.all(feeds.map((f) => syncFeed(f, timeoutMs)))
    .then((results) => {
      checkConflicts();
      return results;
    })
    .finally(() => { running = null; });
  return running;
}

// Sync, but never make a guest wait more than `maxWaitMs`.
async function syncBeforeBooking(maxWaitMs = 8000) {
  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), maxWaitMs); });
  const r = await Promise.race([syncAll({ timeoutMs: maxWaitMs - 500 }), timeout]);
  clearTimeout(timer);
  return r;
}

// Is an external event a real reservation that clashes with a direct booking?
// - "Reserved"-type events that overlap at all are a clash.
// - "Not available"/"Closed" events are usually our own direct booking echoed back
//   by Airbnb or Booking.com, so they only count when they cover part of the stay
//   (an echo always covers the whole stay).
function isClash(e, b) {
  const s = String(e.summary || '');
  if (/amongst the aspens/i.test(s)) return false;
  const overlaps = e.start_date < b.checkout && e.end_date > b.checkin;
  if (!overlaps) return false;
  const coversWholeStay = e.start_date <= b.checkin && e.end_date >= b.checkout;
  const blockOnly = /not available|blocked|closed|unavailable/i.test(s);
  return blockOnly ? !coversWholeStay : true;
}

function checkConflicts() {
  const today = todayLocal();
  const direct = db.prepare("SELECT * FROM bookings WHERE kind = 'stay' AND status = 'confirmed' AND checkout > ?").all(today);
  const ext = db.prepare('SELECT e.*, f.label FROM external_events e JOIN feeds f ON f.id = e.feed_id WHERE e.end_date > ?').all(today);
  const found = [];
  for (const b of direct) {
    const hits = ext.filter((e) => isClash(e, b));
    const note = hits.length ? `Overlaps a ${hits.map((h) => h.label).join(' and ')} reservation (${hits.map((h) => prettyRange(h.start_date, h.end_date)).join('; ')})` : null;
    if (note !== (b.conflict || null)) {
      db.prepare("UPDATE bookings SET conflict = ?, updated_at = datetime('now') WHERE id = ?").run(note, b.id);
      if (note) {
        found.push(b);
        log(b.id, `Double-booking warning: ${note}`);
        mailer.notifyHost(`Double-booking warning: ${b.code}`, `<p><b>${mailer.esc(b.name)}</b> booked ${prettyRange(b.checkin, b.checkout)} on your website.</p><p>${mailer.esc(note)}.</p><p>Open the admin dashboard to sort it out, and contact the guest who booked last.</p>`);
      }
    }
  }
  return found;
}

// Feeds that haven't synced for 2+ hours: email once until they recover.
function alertStaleFeeds() {
  const stale = db.prepare("SELECT * FROM feeds WHERE url != '' AND stale_alerted = 0 AND (last_success IS NULL OR last_success < datetime('now', '-2 hours')) AND last_attempt IS NOT NULL").all();
  for (const f of stale) {
    db.prepare('UPDATE feeds SET stale_alerted = 1 WHERE id = ?').run(f.id);
    mailer.notifyHost(`${f.label} calendar isn't syncing`, `<p>Your website hasn't been able to read the ${mailer.esc(f.label)} calendar for over 2 hours.</p><p>Last error: ${mailer.esc(f.last_error || 'unknown')}</p><p>Until it's fixed, new ${mailer.esc(f.label)} bookings won't block dates on your website. Check the link under Channels in the admin dashboard.</p>`);
  }
}

module.exports = { syncAll, syncFeed, syncBeforeBooking, checkConflicts, alertStaleFeeds, isClash };
