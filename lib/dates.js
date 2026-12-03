// Date helpers. All stay dates are plain 'YYYY-MM-DD' strings (no time zone).
// "Today" is always worked out in Maine time.

const TZ = require('../content/site').brand.timezone;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

function isISODate(s) {
  if (typeof s !== 'string' || !ISO.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function toUTC(s) {
  return new Date(s + 'T00:00:00Z');
}

function fmt(d) {
  return d.toISOString().slice(0, 10);
}

function addDays(s, n) {
  const d = toUTC(s);
  d.setUTCDate(d.getUTCDate() + n);
  return fmt(d);
}

function diffDays(a, b) {
  return Math.round((toUTC(b) - toUTC(a)) / 86400000);
}

// Every night of a stay: check-in through the night before check-out.
function nightsOf(checkin, checkout) {
  const out = [];
  for (let d = checkin; d < checkout; d = addDays(d, 1)) out.push(d);
  return out;
}

// 0 = Sunday ... 6 = Saturday
function weekday(s) {
  return toUTC(s).getUTCDay();
}

function todayLocal(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function pretty(s, opts = { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) {
  return toUTC(s).toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' });
}

function prettyRange(a, b) {
  const sameYear = a.slice(0, 4) === b.slice(0, 4);
  const first = pretty(a, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
  return `${first} – ${pretty(b, { month: 'short', day: 'numeric', year: 'numeric' })}`;
}

module.exports = { TZ, isISODate, addDays, diffDays, nightsOf, weekday, todayLocal, pretty, prettyRange };
