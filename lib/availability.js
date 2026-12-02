// Which nights are taken, from every source: direct bookings, payment holds,
// manual blocks, and the Airbnb / VRBO / Booking.com calendars.
const { db } = require('./db');
const settings = require('./settings');
const { nightsOf, addDays, todayLocal, diffDays } = require('./dates');

// Statuses that hold the dates. Holds and approved requests only count until they expire.
const BLOCKING_SQL = `
  status IN ('confirmed', 'block')
  OR (status IN ('hold', 'approved') AND hold_expires_at > datetime('now'))
`;

function directBlocks(from, to, excludeId = 0) {
  return db.prepare(`
    SELECT id, code, kind, status, checkin, checkout, name FROM bookings
    WHERE (${BLOCKING_SQL}) AND checkin < ? AND checkout > ? AND id != ?
  `).all(to, from, excludeId);
}

function externalBlocks(from, to, excludeChannel = null) {
  return db.prepare(`
    SELECT e.id, e.uid, e.start_date, e.end_date, e.summary, e.description, f.channel, f.label
    FROM external_events e JOIN feeds f ON f.id = e.feed_id
    WHERE e.start_date < ? AND e.end_date > ? ${excludeChannel ? 'AND f.channel != ?' : ''}
  `).all(...[to, from, excludeChannel].filter((v) => v !== null));
}

// Is this night inside the open season?
function inSeason(date, s = settings.all()) {
  if (!s.season_enabled) return true;
  const md = date.slice(5);
  const open = s.season_open;
  const close = s.season_close;
  return open <= close ? md >= open && md <= close : md >= open || md <= close;
}

// Map of date -> what is occupying it, for [from, to).
function takenNights(from, to, { excludeBookingId = 0 } = {}) {
  const taken = new Map();
  for (const b of directBlocks(from, to, excludeBookingId)) {
    for (const n of nightsOf(b.checkin, b.checkout)) {
      if (n >= from && n < to && !taken.has(n)) taken.set(n, { source: b.kind === 'block' ? 'blocked' : 'direct', ref: b.code });
    }
  }
  for (const e of externalBlocks(from, to)) {
    for (const n of nightsOf(e.start_date, e.end_date)) {
      if (n >= from && n < to && !taken.has(n)) taken.set(n, { source: e.channel, ref: e.uid });
    }
  }
  return taken;
}

// Full check for a requested stay. Returns a list of problems (empty = bookable).
function checkStay({ checkin, checkout, excludeBookingId = 0, ignoreLeadTime = false }, s = settings.all()) {
  const problems = [];
  const nights = diffDays(checkin, checkout);
  const today = todayLocal();
  if (nights < 1) return ['Check-out has to be after check-in.'];
  if (!ignoreLeadTime && diffDays(today, checkin) < s.min_lead_days) {
    problems.push(s.min_lead_days <= 1 ? 'The earliest check-in we can take online is tomorrow.' : `Online bookings need at least ${s.min_lead_days} days' notice.`);
  }
  if (diffDays(today, checkin) > s.booking_window_days) problems.push(`We take bookings up to ${s.booking_window_days} days ahead.`);
  if (nights > s.max_nights) problems.push(`Stays are ${s.max_nights} nights at most.`);
  const all = nightsOf(checkin, checkout);
  if (all.some((n) => !inSeason(n, s))) problems.push('Those dates fall in our closed season.');
  const taken = takenNights(checkin, checkout, { excludeBookingId });
  if (taken.size) problems.push('Some of those nights are already booked.');
  return problems;
}

// Day-by-day calendar for the public booking widget.
function calendar(from, to, pricing) {
  const s = settings.all();
  const today = todayLocal();
  const firstBookable = addDays(today, s.min_lead_days);
  const lastBookable = addDays(today, s.booking_window_days);
  const taken = takenNights(from, to);
  const days = {};
  for (let d = from; d < to; d = addDays(d, 1)) {
    let st = 'open';
    if (d < firstBookable || d > lastBookable) st = 'past';
    else if (!inSeason(d, s)) st = 'closed';
    else if (taken.has(d)) st = 'booked';
    const day = { s: st };
    if (st === 'open') {
      const r = pricing.nightRate(d, s);
      day.p = r.cents;
      if (r.minNights !== s.min_nights) day.m = r.minNights;
    }
    days[d] = day;
  }
  return days;
}

module.exports = { BLOCKING_SQL, directBlocks, externalBlocks, takenNights, checkStay, calendar, inSeason };
