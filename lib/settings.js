// Business settings, editable in /admin → Rates & rules. Money is stored in cents.
const crypto = require('crypto');
const { db } = require('./db');
const BRAND = require('../content/site').brand;

const DEFAULTS = {
  booking_mode: 'instant',        // instant | request
  base_weekday_cents: 21500,      // Sun–Thu nights
  base_weekend_cents: 28000,      // Fri + Sat nights
  cleaning_fee_cents: 7500,
  pet_fee_cents: 5000,            // per stay, per dog
  max_pets: 2,
  tax_rate: 0.09,                 // lodging tax on the whole stay (label: brand.taxLabel)
  min_nights: 2,
  max_nights: 30,
  max_guests: 5,
  weekly_discount_pct: 0,         // stays of 7+ nights
  deposit_pct: 50,
  balance_days_before: 7,
  min_lead_days: 1,               // earliest check-in: tomorrow
  booking_window_days: 365,
  season_enabled: true,
  season_open: '04-05',           // MM-DD first night open
  season_close: '10-31',          // MM-DD last night open
  export_closed_season: true,     // also block the off-season on Airbnb/VRBO/Booking.com
  hold_minutes: 35,
  request_pay_hours: 48,
  checkin_time: '3:00 PM',
  checkout_time: '10:00 AM',
  contact_phone: BRAND.phone,
  contact_email: '',
  cancellation_policy:
    'Cancel at least 30 days before check-in for a full refund. Cancel 7 to 29 days before and we refund half of your total. Cancellations within 7 days of check-in are not refundable. If your plans change, call or text us as soon as you can.',
  arrival_instructions:
    'Your arrival details (address, parking and door code) will be sent 3 days before check-in.',
  // Private: address, directions, parking, door code. Emailed to paid guests before arrival,
  // never shown on the website. While it's blank, the host is reminded to send details by hand.
  arrival_details: '',
  arrival_days_before: 3,
  instagram_posts: '',            // one Instagram post/reel link per line, newest first
  ical_token: '',
  // Live Instagram feed (admin → Instagram). Token is never shown back in the admin.
  instagram_token: '',
  instagram_token_refreshed: '',  // ISO time of last token refresh
  instagram_username: '',
  instagram_last_sync: '',
  instagram_error: '',
};

const NUMBER_KEYS = new Set(Object.keys(DEFAULTS).filter((k) => typeof DEFAULTS[k] === 'number'));
const BOOL_KEYS = new Set(Object.keys(DEFAULTS).filter((k) => typeof DEFAULTS[k] === 'boolean'));

const getStmt = db.prepare('SELECT key, value FROM settings');
const setStmt = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');

function all() {
  const out = { ...DEFAULTS };
  for (const row of getStmt.all()) {
    if (!(row.key in DEFAULTS)) continue;
    try { out[row.key] = JSON.parse(row.value); } catch { /* keep default */ }
  }
  return out;
}

function get(key) {
  return all()[key];
}

function set(values) {
  const tx = db.transaction((entries) => {
    for (const [k, v] of entries) {
      if (!(k in DEFAULTS)) continue;
      let val = v;
      if (NUMBER_KEYS.has(k)) {
        val = Number(v);
        if (!Number.isFinite(val)) continue;
      } else if (BOOL_KEYS.has(k)) {
        val = v === true || v === 'true' || v === 'on' || v === '1';
      } else {
        val = String(v ?? '');
      }
      setStmt.run(k, JSON.stringify(val));
    }
  });
  tx(Object.entries(values));
}

// Private token that protects the calendar export links.
function icalToken() {
  let t = get('ical_token');
  if (!t) {
    t = crypto.randomBytes(18).toString('base64url');
    set({ ical_token: t });
  }
  return t;
}

function rotateIcalToken() {
  set({ ical_token: crypto.randomBytes(18).toString('base64url') });
  return get('ical_token');
}

module.exports = { DEFAULTS, all, get, set, icalToken, rotateIcalToken };
