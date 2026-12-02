// Price quotes: nightly rates, seasonal rules, fees, Maine lodging tax, deposit schedule.
const { db } = require('./db');
const settings = require('./settings');
const { nightsOf, weekday, addDays, todayLocal, diffDays } = require('./dates');

function rulesCovering(date) {
  // Most recently added rule wins when rules overlap.
  return db.prepare('SELECT * FROM rate_rules WHERE start_date <= ? AND end_date >= ? ORDER BY id DESC LIMIT 1').get(date, date);
}

function isWeekendNight(date) {
  const wd = weekday(date);
  return wd === 5 || wd === 6; // Friday and Saturday nights
}

function nightRate(date, s = settings.all()) {
  const rule = rulesCovering(date);
  const weekend = isWeekendNight(date);
  const cents = rule ? (weekend ? rule.weekend_cents : rule.weekday_cents) : (weekend ? s.base_weekend_cents : s.base_weekday_cents);
  return { cents, weekend, rule: rule ? rule.name : null, minNights: rule && rule.min_nights ? rule.min_nights : s.min_nights };
}

function round(n) {
  return Math.round(n);
}

// Builds the full price for a stay. Does not check availability (see availability.checkStay).
function quote({ checkin, checkout, adults = 1, children = 0, pets = 0 }, s = settings.all()) {
  const errors = [];
  const list = nightsOf(checkin, checkout);
  const guests = Number(adults) + Number(children);
  if (Number(adults) < 1) errors.push('At least one adult needs to be on the booking.');
  if (guests > s.max_guests) errors.push(`The house sleeps ${s.max_guests} at most.`);
  if (Number(pets) > s.max_pets) errors.push(`We can host up to ${s.max_pets} dogs.`);

  const nights = list.map((d) => ({ date: d, ...nightRate(d, s) }));
  const minNights = nights.length ? nights[0].minNights : s.min_nights;
  if (nights.length && nights.length < minNights) errors.push(`The minimum stay for those dates is ${minNights} nights.`);

  const rent = nights.reduce((a, n) => a + n.cents, 0);
  const discountPct = nights.length >= 7 ? Number(s.weekly_discount_pct) || 0 : 0;
  const discount = round((rent * discountPct) / 100);
  const cleaning = nights.length ? s.cleaning_fee_cents : 0;
  const petFee = s.pet_fee_cents * Math.max(0, Number(pets) || 0);
  const taxable = rent - discount + cleaning + petFee;
  const tax = round(taxable * s.tax_rate);
  const total = taxable + tax;

  // Payment schedule: deposit now, balance charged automatically before arrival.
  const today = todayLocal();
  const balanceDue = addDays(checkin, -s.balance_days_before);
  const payInFull = s.deposit_pct >= 100 || balanceDue <= today || diffDays(today, checkin) <= s.balance_days_before;
  const deposit = payInFull ? total : round((total * s.deposit_pct) / 100);

  return {
    checkin, checkout,
    nights,
    nightCount: nights.length,
    minNights,
    adults: Number(adults), children: Number(children), pets: Number(pets),
    rent, discount, discountPct, cleaning, petFee, taxable,
    taxRate: s.tax_rate, tax, total,
    deposit, balance: total - deposit,
    balanceDue: payInFull ? null : balanceDue,
    payInFull,
    errors,
  };
}

function money(cents, { showCents = false } = {}) {
  const v = (cents || 0) / 100;
  return v.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: showCents || v % 1 ? 2 : 0, maximumFractionDigits: 2 });
}

module.exports = { quote, nightRate, isWeekendNight, money };
