// Minimal iCalendar (.ics) reader and writer for all-day stay events.
const { addDays, isISODate } = require('./dates');

function unfold(text) {
  return String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n[ \t]/g, '');
}

function unescapeText(v) {
  return v.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
}

const BRAND = require('../content/site').brand;
const TZ = BRAND.timezone;

// '20270415' | '20270415T150000' | '20270415T190000Z' | '2027-04-15' -> '2027-04-15'.
// UTC times ("...Z") are converted to the date in Maine, so a 1am-UTC check-out
// doesn't land on the wrong day. Local times (with or without TZID) keep their date.
function toDate(v) {
  const raw = String(v).trim();
  const utc = raw.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if (utc) {
    const d = new Date(Date.UTC(+utc[1], +utc[2] - 1, +utc[3], +utc[4], +utc[5], +utc[6]));
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
    const get = (t) => parts.find((p) => p.type === t).value;
    return `${get('year')}-${get('month')}-${get('day')}`;
  }
  const m = raw.match(/^(\d{4})-?(\d{2})-?(\d{2})/);
  if (!m) return null;
  const s = `${m[1]}-${m[2]}-${m[3]}`;
  return isISODate(s) ? s : null;
}

// DURATION:P3D / P1W / P2DT3H -> whole days (partial days round up to a night)
function durationDays(v) {
  const m = String(v).trim().match(/^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m) return null;
  const days = (+m[1] || 0) * 7 + (+m[2] || 0) + ((+m[3] || 0) || (+m[4] || 0) || (+m[5] || 0) ? 1 : 0);
  return days || null;
}

function parse(text) {
  const lines = unfold(text).split('\n');
  const events = [];
  let cur = null;
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (line === 'BEGIN:VEVENT') { cur = {}; continue; }
    if (line === 'END:VEVENT') {
      if (cur && cur.start) {
        let end = cur.end;
        if (!end && cur.duration) end = addDays(cur.start, cur.duration);
        if (!end || end <= cur.start) end = addDays(cur.start, 1);
        if (!cur.cancelled) {
          events.push({
            uid: cur.uid || `${cur.start}-${end}-${(cur.summary || '').slice(0, 40)}`,
            start: cur.start,
            end,
            summary: cur.summary || '',
            description: cur.description || '',
          });
        }
      }
      cur = null;
      continue;
    }
    if (!cur) continue;
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const name = line.slice(0, idx).split(';')[0].toUpperCase();
    const value = line.slice(idx + 1);
    if (name === 'DTSTART') cur.start = toDate(value);
    else if (name === 'DTEND') cur.end = toDate(value);
    else if (name === 'DURATION') cur.duration = durationDays(value);
    else if (name === 'UID') cur.uid = value.trim();
    else if (name === 'SUMMARY') cur.summary = unescapeText(value).trim();
    else if (name === 'DESCRIPTION') cur.description = unescapeText(value).trim().slice(0, 2000);
    else if (name === 'STATUS' && value.trim().toUpperCase() === 'CANCELLED') cur.cancelled = true;
  }
  return events;
}

function escapeText(v) {
  return String(v || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
}

// Lines longer than 75 octets must be folded.
function fold(line) {
  const out = [];
  let s = line;
  while (Buffer.byteLength(s) > 75) {
    let cut = 75;
    while (Buffer.byteLength(s.slice(0, cut)) > 75) cut--;
    out.push(s.slice(0, cut));
    s = ' ' + s.slice(cut);
  }
  out.push(s);
  return out.join('\r\n');
}

function compact(d) {
  return d.replace(/-/g, '');
}

function build({ name, events }) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:-//${BRAND.name}//Booking Calendar//EN`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(name)}`,
  ];
  for (const e of events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${e.uid}`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${compact(e.start)}`,
      `DTEND;VALUE=DATE:${compact(e.end)}`,
      `SUMMARY:${escapeText(e.summary)}`,
    );
    if (e.description) lines.push(`DESCRIPTION:${escapeText(e.description)}`);
    lines.push('TRANSP:OPAQUE', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

module.exports = { parse, build };
