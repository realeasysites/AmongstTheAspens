// "Next open weekends": the first Fri–Sun stays that are free on the calendar,
// with the full price for two adults (fees and tax included).
const settings = require('./settings');
const pricing = require('./pricing');
const availability = require('./availability');
const { todayLocal, addDays, weekday } = require('./dates');

function nextOpenWeekends(count = 4, s = settings.all()) {
  const out = [];
  let d = addDays(todayLocal(), Math.max(1, s.min_lead_days));
  while (weekday(d) !== 5) d = addDays(d, 1);
  for (let i = 0; i < 60 && out.length < count; i++, d = addDays(d, 7)) {
    const checkout = addDays(d, 2);
    if (availability.checkStay({ checkin: d, checkout }, s).length) continue;
    const q = pricing.quote({ checkin: d, checkout, adults: 2 }, s);
    if (q.errors.length) continue;
    out.push({ checkin: d, checkout, total: q.total });
  }
  return out;
}

module.exports = { nextOpenWeekends };
