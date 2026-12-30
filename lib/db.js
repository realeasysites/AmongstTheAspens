// SQLite storage. On Render, set DB_PATH=/var/data/aspens.db on a persistent disk
// so bookings survive deploys.
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

// Use the Render disk automatically when it's attached at /var/data.
const DB_PATH = process.env.DB_PATH
  || (fs.existsSync('/var/data') ? '/var/data/aspens.db' : path.join(__dirname, '..', 'data', 'aspens.db'));
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

db.exec(`
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Direct bookings, booking requests, payment holds and manual date blocks.
CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  token TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'stay',          -- stay | block
  status TEXT NOT NULL,                       -- hold | request | approved | confirmed | cancelled | declined | expired | block
  checkin TEXT NOT NULL,
  checkout TEXT NOT NULL,
  adults INTEGER NOT NULL DEFAULT 0,
  children INTEGER NOT NULL DEFAULT 0,
  pets INTEGER NOT NULL DEFAULT 0,
  name TEXT, email TEXT, phone TEXT, message TEXT,
  quote_json TEXT,
  total_cents INTEGER NOT NULL DEFAULT 0,
  tax_cents INTEGER NOT NULL DEFAULT 0,
  deposit_cents INTEGER NOT NULL DEFAULT 0,
  paid_cents INTEGER NOT NULL DEFAULT 0,
  balance_due_date TEXT,
  balance_status TEXT,                        -- null | scheduled | paid | failed
  balance_attempted_at TEXT,
  stripe_customer TEXT,
  stripe_payment_method TEXT,
  stripe_session TEXT,
  hold_expires_at TEXT,
  conflict TEXT,
  host_notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS bookings_dates ON bookings (checkin, checkout);
CREATE INDEX IF NOT EXISTS bookings_status ON bookings (status);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  kind TEXT NOT NULL,                         -- deposit | full | balance | manual | refund
  amount_cents INTEGER NOT NULL,
  stripe_ref TEXT UNIQUE,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Calendars imported from Airbnb, VRBO and Booking.com.
CREATE TABLE IF NOT EXISTS feeds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel TEXT UNIQUE NOT NULL,               -- airbnb | vrbo | booking | other
  label TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '',
  last_attempt TEXT,
  last_success TEXT,
  last_error TEXT,
  event_count INTEGER NOT NULL DEFAULT 0,
  stale_alerted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS external_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  feed_id INTEGER NOT NULL REFERENCES feeds(id) ON DELETE CASCADE,
  uid TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  summary TEXT,
  description TEXT,
  first_seen TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ext_dates ON external_events (start_date, end_date);

-- Seasonal rates: override the default nightly price for a date range.
CREATE TABLE IF NOT EXISTS rate_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,                     -- last night the rule applies (inclusive)
  weekday_cents INTEGER NOT NULL,
  weekend_cents INTEGER NOT NULL,
  min_nights INTEGER
);

CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  stay_month TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  visible INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  dates TEXT,
  body TEXT NOT NULL,
  handled INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS instagram_media (
  id TEXT PRIMARY KEY,
  caption TEXT,
  media_type TEXT,
  permalink TEXT,
  posted_at TEXT,
  image_file TEXT,
  sort INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// Columns added after launch (safe to run on every start).
const feedCols = db.prepare('PRAGMA table_info(feeds)').all().map((c) => c.name);
if (!feedCols.includes('empty_streak')) db.exec('ALTER TABLE feeds ADD COLUMN empty_streak INTEGER NOT NULL DEFAULT 0');
if (!feedCols.includes('notice')) db.exec('ALTER TABLE feeds ADD COLUMN notice TEXT');

const bookingCols = db.prepare('PRAGMA table_info(bookings)').all().map((c) => c.name);
if (!bookingCols.includes('arrival_sent_at')) db.exec('ALTER TABLE bookings ADD COLUMN arrival_sent_at TEXT');
if (!bookingCols.includes('arrival_reminded_at')) db.exec('ALTER TABLE bookings ADD COLUMN arrival_reminded_at TEXT');

const CHANNELS = [
  ['airbnb', 'Airbnb'],
  ['vrbo', 'VRBO'],
  ['booking', 'Booking.com'],
  ['lodgify', 'Lodgify'],     // while Lodgify still manages VRBO; remove after the switch
];
const insertFeed = db.prepare('INSERT OR IGNORE INTO feeds (channel, label) VALUES (?, ?)');
for (const [c, l] of CHANNELS) insertFeed.run(c, l);

// Optional: seed calendar links from env (FEED_AIRBNB_URL etc.) when the admin box is empty.
for (const [c] of CHANNELS) {
  const url = process.env[`FEED_${c.toUpperCase()}_URL`];
  if (url && /^https:\/\//.test(url)) db.prepare("UPDATE feeds SET url = ? WHERE channel = ? AND url = ''").run(url, c);
}

if (db.prepare('SELECT COUNT(*) n FROM reviews').get().n === 0) {
  db.prepare('INSERT INTO reviews (name, source, stay_month, body, sort) VALUES (?, ?, ?, ?, ?)').run(
    'Tania B.', 'VRBO', '', 'The tiny home was well appointed and had everything we needed.', 1
  );
}

function log(bookingId, message) {
  db.prepare('INSERT INTO activity (booking_id, message) VALUES (?, ?)').run(bookingId || null, message);
}

module.exports = { db, log, DB_PATH };
