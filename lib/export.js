// Calendar links that Airbnb, VRBO, Booking.com (and your own Google Calendar) subscribe to.
// Each channel gets every booked night EXCEPT its own reservations, so nothing echoes back.
const { db } = require('./db');
const settings = require('./settings');
const ical = require('./ical');
const { BLOCKING_SQL, externalBlocks } = require('./availability');
const { todayLocal, addDays } = require('./dates');

const CHANNELS = ['airbnb', 'vrbo', 'booking', 'lodgify', 'all'];

function closedSeasonEvents(s) {
  if (!s.season_enabled || !s.export_closed_season) return [];
  const out = [];
  const year = Number(todayLocal().slice(0, 4));
  for (let y = year; y <= year + 1; y++) {
    // Closed from the night after season_close until the night before the next season_open.
    const start = addDays(`${y}-${s.season_close}`, 1);
    const end = `${y + 1}-${s.season_open}`;
    if (start < end) out.push({ uid: `closed-${y}@amongsttheaspens.com`, start, end, summary: 'Closed for the season' });
  }
  return out;
}

function build(channel, { forHost = false } = {}) {
  const s = settings.all();
  const from = addDays(todayLocal(), -60);
  const to = addDays(todayLocal(), 800);
  const events = [];

  const direct = db.prepare(`SELECT * FROM bookings WHERE (${BLOCKING_SQL}) AND checkout > ? AND checkin < ?`).all(from, to);
  for (const b of direct) {
    const isBlock = b.kind === 'block';
    events.push({
      uid: `${b.code}@amongsttheaspens.com`,
      start: b.checkin,
      end: b.checkout,
      summary: forHost
        ? (isBlock ? `Blocked${b.host_notes ? `: ${b.host_notes}` : ''}` : `${b.name} (direct${b.status !== 'confirmed' ? `, ${b.status}` : ''})`)
        : (isBlock ? 'Amongst the Aspens - blocked' : 'Amongst the Aspens - reserved'),
      description: forHost && !isBlock ? `${b.adults + b.children} guests${b.pets ? `, ${b.pets} dog(s)` : ''}\n${b.phone || ''}\n${b.email || ''}\nCode ${b.code}` : '',
    });
  }

  const ext = externalBlocks(from, to, forHost ? null : channel);
  // Skip events that are just an echo of something the target channel already knows about
  // (same dates as one of its own events or one of our direct bookings/blocks).
  const ownRanges = new Set();
  if (!forHost) {
    for (const e of externalBlocks(from, to).filter((e) => e.channel === channel)) ownRanges.add(`${e.start_date}|${e.end_date}`);
    for (const b of direct) ownRanges.add(`${b.checkin}|${b.checkout}`);
  }
  for (const e of ext) {
    if (!forHost && ownRanges.has(`${e.start_date}|${e.end_date}`)) continue;
    events.push({
      uid: `${e.channel}-${e.uid}`.replace(/[^\w@.\-]/g, '').slice(0, 200) + '@amongsttheaspens.com',
      start: e.start_date,
      end: e.end_date,
      summary: forHost ? `${e.label}: ${e.summary || 'Reserved'}` : 'Amongst the Aspens - reserved',
      description: forHost ? e.description : '',
    });
  }

  for (const c of closedSeasonEvents(s)) events.push(forHost ? c : { ...c, summary: 'Amongst the Aspens - closed' });

  return ical.build({ name: forHost ? 'Amongst the Aspens: all bookings' : 'Amongst the Aspens', events });
}

function links(siteUrl) {
  const t = settings.icalToken();
  const base = siteUrl.replace(/\/$/, '');
  return {
    airbnb: `${base}/calendar/${t}/airbnb.ics`,
    vrbo: `${base}/calendar/${t}/vrbo.ics`,
    booking: `${base}/calendar/${t}/booking.ics`,
    lodgify: `${base}/calendar/${t}/lodgify.ics`,
    all: `${base}/calendar/${t}/all.ics`,
  };
}

module.exports = { build, links, CHANNELS };
