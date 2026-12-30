const express = require('express');
const { db, log } = require('../lib/db');
const auth = require('../lib/auth');
const settings = require('../lib/settings');
const pricing = require('../lib/pricing');
const bookings = require('../lib/bookings');
const payments = require('../lib/payments');
const sync = require('../lib/sync');
const exporter = require('../lib/export');
const mailer = require('../lib/mailer');
const social = require('../lib/social');
const instagram = require('../lib/instagram');
const { isISODate, todayLocal, addDays, prettyRange, pretty, diffDays } = require('../lib/dates');

const router = express.Router();

function render(res, view, data = {}) {
  res.render(`admin/${view}`, {
    money: pricing.money, pretty, prettyRange, diffDays, today: todayLocal(),
    flash: res.locals.flash, nav: view, brand: require('../content/site').brand,
    openRequests: db.prepare("SELECT COUNT(*) n FROM bookings WHERE status = 'request'").get().n,
    unreadMessages: db.prepare('SELECT COUNT(*) n FROM messages WHERE handled = 0').get().n,
    syncProblems: db.prepare("SELECT COUNT(*) n FROM feeds WHERE url != '' AND last_error IS NOT NULL").get().n,
    ...data,
  });
}

// Flash messages via query string (?ok=… / ?err=…)
router.use((req, res, next) => {
  res.locals.flash = req.query.ok ? { type: 'ok', text: String(req.query.ok) } : req.query.err ? { type: 'err', text: String(req.query.err) } : null;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  next();
});
const back = (res, url, msg, isErr = false) => res.redirect(`${url}${url.includes('?') ? '&' : '?'}${isErr ? 'err' : 'ok'}=${encodeURIComponent(msg)}`);

router.get('/login', (req, res) => {
  if (auth.isAuthed(req)) return res.redirect('/admin');
  res.render('admin/login', { ready: auth.ready(), problem: auth.problem(), error: null, brand: require('../content/site').brand });
});
router.post('/login', (req, res) => {
  if (!auth.ready()) return res.render('admin/login', { ready: false, problem: auth.problem(), error: null, brand: require('../content/site').brand });
  if (auth.tooManyAttempts(req.ip)) return res.status(429).render('admin/login', { brand: require('../content/site').brand, ready: true, problem: null, error: 'Too many tries. Wait 15 minutes.' });
  if (!auth.checkPassword(req.body.password)) {
    auth.noteFailure(req.ip);
    return res.status(401).render('admin/login', { brand: require('../content/site').brand, ready: true, problem: null, error: 'That password didn’t match.' });
  }
  auth.login(res);
  res.redirect('/admin');
});
router.post('/logout', (req, res) => { auth.logout(res); res.redirect('/admin/login'); });

router.use(auth.requireAdmin);

// Every stay from every channel, merged.
function allStays(from, to) {
  const direct = db.prepare(`SELECT * FROM bookings WHERE status IN ('confirmed','hold','approved','request','block') AND checkout > ? AND checkin < ? ORDER BY checkin`).all(from, to)
    .filter((b) => !(['hold', 'approved'].includes(b.status) && b.hold_expires_at && b.hold_expires_at <= new Date().toISOString().replace('T', ' ').slice(0, 19)));
  const ext = db.prepare('SELECT e.*, f.label, f.channel FROM external_events e JOIN feeds f ON f.id = e.feed_id WHERE e.end_date > ? AND e.start_date < ? ORDER BY e.start_date').all(from, to);
  const out = [
    ...direct.map((b) => ({
      source: b.kind === 'block' ? 'blocked' : 'direct', label: b.kind === 'block' ? 'Blocked' : 'Website',
      start: b.checkin, end: b.checkout, title: b.kind === 'block' ? (b.host_notes || 'Blocked') : b.name,
      status: b.status, id: b.id, guests: b.adults + b.children, pets: b.pets, conflict: b.conflict,
    })),
    ...ext.map((e) => ({ source: e.channel, label: e.label, start: e.start_date, end: e.end_date, title: e.summary || 'Reserved', status: 'external', description: e.description })),
  ];
  return out.sort((a, b) => a.start.localeCompare(b.start) || a.source.localeCompare(b.source));
}

router.get('/', (req, res) => {
  const today = todayLocal();
  const stays = allStays(addDays(today, -1), addDays(today, 365)).filter((x) => x.status !== 'request');
  const arrivals = stays.filter((x) => x.source !== 'blocked' && x.start >= today).slice(0, 8);
  const current = stays.find((x) => x.source !== 'blocked' && x.start <= today && x.end > today);
  // Turnovers in the next 30 days: a check-out, and whether someone arrives the same day.
  const turnovers = stays.filter((x) => x.source !== 'blocked' && x.end >= today && x.end <= addDays(today, 30))
    .map((x) => ({ date: x.end, out: x, sameDay: stays.find((y) => y.start === x.end && y.source !== 'blocked') }));
  const requests = db.prepare("SELECT * FROM bookings WHERE status = 'request' ORDER BY created_at").all();
  const conflicts = db.prepare("SELECT * FROM bookings WHERE conflict IS NOT NULL AND status = 'confirmed' AND checkout > ?").all(today);
  const failedBalances = db.prepare("SELECT * FROM bookings WHERE balance_status = 'failed' AND status = 'confirmed' AND checkout > ?").all(today);
  const feeds = db.prepare('SELECT * FROM feeds ORDER BY id').all();
  const yr = today.slice(0, 4);
  const stats = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(total_cents),0) total FROM bookings WHERE kind='stay' AND status='confirmed' AND substr(checkin,1,4) = ?`).get(yr);
  const activity = db.prepare('SELECT a.*, b.code, b.name FROM activity a LEFT JOIN bookings b ON b.id = a.booking_id ORDER BY a.id DESC LIMIT 12').all();
  render(res, 'dashboard', { arrivals, current, turnovers, requests, conflicts, failedBalances, feeds, stats, yr, activity, stripeOn: payments.enabled(), mailOn: mailer.configured(), s: settings.all() });
});

router.get('/calendar', (req, res) => {
  const today = todayLocal();
  const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : today.slice(0, 7);
  const first = `${month}-01`;
  const d = new Date(first + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 1);
  const next = d.toISOString().slice(0, 10);
  const p = new Date(first + 'T00:00:00Z'); p.setUTCMonth(p.getUTCMonth() - 1);
  const stays = allStays(first, next).filter((x) => x.status !== 'request');
  const days = [];
  for (let x = first; x < next; x = addDays(x, 1)) {
    const s = stays.filter((st) => st.start <= x && st.end > x);
    const s2 = settings.all();
    days.push({ date: x, stays: s, arrive: stays.filter((st) => st.start === x), leave: stays.filter((st) => st.end === x), price: pricing.nightRate(x, s2).cents, open: require('../lib/availability').inSeason(x, s2) });
  }
  // Show stays that leave on the 1st of next month too
  render(res, 'calendar', { month, first, days, prev: p.toISOString().slice(0, 7), next: next.slice(0, 7), list: stays });
});

router.get('/bookings', (req, res) => {
  const filter = ['upcoming', 'requests', 'past', 'closed', 'all'].includes(req.query.filter) ? req.query.filter : 'upcoming';
  const today = todayLocal();
  const where = {
    upcoming: `kind = 'stay' AND status IN ('confirmed','approved','hold') AND checkout >= '${today}'`,
    requests: "status = 'request'",
    past: `kind = 'stay' AND status = 'confirmed' AND checkout < '${today}'`,
    closed: "status IN ('cancelled','declined','expired')",
    all: "kind = 'stay'",
  }[filter];
  const order = filter === 'past' || filter === 'closed' || filter === 'all' ? 'checkin DESC' : 'checkin ASC';
  const rows = db.prepare(`SELECT * FROM bookings WHERE ${where} ORDER BY ${order} LIMIT 300`).all();
  const channelStays = filter === 'upcoming' ? allStays(today, addDays(today, 400)).filter((x) => x.status === 'external') : [];
  render(res, 'bookings', { rows, filter, channelStays });
});

router.get('/bookings/:id', (req, res) => {
  const b = bookings.byId(Number(req.params.id));
  if (!b) return res.redirect('/admin/bookings?err=Booking+not+found');
  const pays = db.prepare('SELECT * FROM payments WHERE booking_id = ? ORDER BY id').all(b.id);
  const acts = db.prepare('SELECT * FROM activity WHERE booking_id = ? ORDER BY id DESC').all(b.id);
  render(res, 'booking', { b, q: JSON.parse(b.quote_json || '{}'), pays, acts, guestLink: b.kind === 'stay' ? bookings.guestLink(b) : null });
});

router.post('/bookings/:id/approve', (req, res) => {
  const r = bookings.approve(Number(req.params.id));
  back(res, `/admin/bookings/${req.params.id}`, r.error || (payments.enabled() ? 'Approved. The guest has been emailed a payment link.' : 'Approved. Stripe isn’t connected, so collect payment yourself and record it below.'), Boolean(r.error));
});
router.post('/bookings/:id/decline', (req, res) => {
  const r = bookings.decline(Number(req.params.id), String(req.body.reason || '').slice(0, 500));
  back(res, `/admin/bookings/${req.params.id}`, r.error || 'Declined. The guest has been emailed.', Boolean(r.error));
});
router.post('/bookings/:id/cancel', (req, res) => {
  const r = bookings.cancel(Number(req.params.id), { notifyGuest: req.body.notify === 'on' });
  back(res, `/admin/bookings/${req.params.id}`, r.error || 'Cancelled and dates released. Issue any refund from your Stripe dashboard.', Boolean(r.error));
});
router.post('/bookings/:id/notes', (req, res) => {
  db.prepare("UPDATE bookings SET host_notes = ?, updated_at = datetime('now') WHERE id = ?").run(String(req.body.notes || '').slice(0, 4000), Number(req.params.id));
  back(res, `/admin/bookings/${req.params.id}`, 'Notes saved.');
});
router.post('/bookings/:id/clear-conflict', (req, res) => {
  db.prepare('UPDATE bookings SET conflict = NULL WHERE id = ?').run(Number(req.params.id));
  log(Number(req.params.id), 'Double-booking warning dismissed by host');
  back(res, `/admin/bookings/${req.params.id}`, 'Warning dismissed.');
});
// Record a payment made outside Stripe (cash, Venmo, check).
router.post('/bookings/:id/record-payment', (req, res) => {
  const b = bookings.byId(Number(req.params.id));
  const cents = Math.round(parseFloat(String(req.body.amount || '').replace(/[^0-9.]/g, '')) * 100);
  if (!b || !(cents > 0)) return back(res, `/admin/bookings/${req.params.id}`, 'Enter an amount.', true);
  if (b.status === 'request') {
    const r = bookings.approve(b.id);
    if (r.error) return back(res, `/admin/bookings/${b.id}`, r.error, true);
  }
  bookings.recordPayment(bookings.byId(b.id), { kind: 'manual', amount: cents, ref: `manual-${b.id}-${Date.now()}` });
  db.prepare('UPDATE payments SET note = ? WHERE booking_id = ? AND id = (SELECT MAX(id) FROM payments WHERE booking_id = ?)').run(String(req.body.note || '').slice(0, 200), b.id, b.id);
  back(res, `/admin/bookings/${b.id}`, 'Payment recorded.');
});

router.post('/blocks', (req, res) => {
  const { checkin, checkout, note } = req.body;
  const to = req.body.return || '/admin/calendar';
  if (!isISODate(checkin) || !isISODate(checkout) || checkout <= checkin) return back(res, to, 'Pick a start date and an end date after it.', true);
  const r = bookings.addBlock({ checkin, checkout, note: String(note || '').slice(0, 200) });
  back(res, to, r.error || `Blocked ${prettyRange(checkin, checkout)}. Airbnb, VRBO and Booking.com will pick it up on their next sync.`, Boolean(r.error));
});
router.post('/blocks/:id/delete', (req, res) => {
  db.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ? AND kind = 'block'").run(Number(req.params.id));
  back(res, req.body.return || '/admin/calendar', 'Block removed.');
});

// ---- Rates & rules ----
router.get('/rates', (req, res) => {
  const rules = db.prepare('SELECT * FROM rate_rules ORDER BY start_date').all();
  render(res, 'rates', { s: settings.all(), rules, stripeOn: payments.enabled() });
});
const dollars = (v) => Math.round(parseFloat(String(v || '0').replace(/[^0-9.]/g, '')) * 100) || 0;
router.post('/rates', (req, res) => {
  const b = req.body;
  const md = (v, d) => (/^\d{2}-\d{2}$/.test(v || '') ? v : d);
  settings.set({
    booking_mode: b.booking_mode === 'request' ? 'request' : 'instant',
    base_weekday_cents: dollars(b.base_weekday), base_weekend_cents: dollars(b.base_weekend),
    cleaning_fee_cents: dollars(b.cleaning_fee), pet_fee_cents: dollars(b.pet_fee),
    max_pets: b.max_pets, min_nights: b.min_nights, max_nights: b.max_nights, max_guests: b.max_guests,
    weekly_discount_pct: b.weekly_discount_pct, deposit_pct: Math.min(100, Math.max(0, Number(b.deposit_pct) || 0)),
    balance_days_before: b.balance_days_before, min_lead_days: b.min_lead_days, booking_window_days: b.booking_window_days,
    tax_rate: Number(b.tax_pct) / 100,
    season_enabled: b.season_enabled === 'on', export_closed_season: b.export_closed_season === 'on',
    season_open: md(b.season_open, '04-05'), season_close: md(b.season_close, '10-31'),
    checkin_time: b.checkin_time, checkout_time: b.checkout_time, contact_phone: b.contact_phone,
    cancellation_policy: b.cancellation_policy, arrival_instructions: b.arrival_instructions,
    ...(b.arrival_details === undefined ? {} : { arrival_details: b.arrival_details }),
    ...(b.arrival_days_before === undefined ? {} : { arrival_days_before: Math.min(14, Math.max(0, Number(b.arrival_days_before) || 0)) }),
  });
  back(res, '/admin/rates', 'Saved. The website uses the new settings right away.');
});
router.post('/rates/rules', (req, res) => {
  const b = req.body;
  if (!isISODate(b.start_date) || !isISODate(b.end_date) || b.end_date < b.start_date) return back(res, '/admin/rates', 'Pick a start and end date for the rate.', true);
  db.prepare('INSERT INTO rate_rules (name, start_date, end_date, weekday_cents, weekend_cents, min_nights) VALUES (?, ?, ?, ?, ?, ?)')
    .run(String(b.name || 'Seasonal rate').slice(0, 80), b.start_date, b.end_date, dollars(b.weekday), dollars(b.weekend), parseInt(b.min_nights, 10) || null);
  back(res, '/admin/rates', 'Seasonal rate added.');
});
router.post('/rates/rules/:id/delete', (req, res) => {
  db.prepare('DELETE FROM rate_rules WHERE id = ?').run(Number(req.params.id));
  back(res, '/admin/rates', 'Seasonal rate removed.');
});

// ---- Channels (calendar sync) ----
router.get('/channels', (req, res) => {
  const feeds = db.prepare('SELECT * FROM feeds ORDER BY id').all();
  render(res, 'channels', { feeds, links: exporter.links(bookings.SITE_URL()) });
});
router.post('/channels', async (req, res) => {
  for (const f of db.prepare('SELECT * FROM feeds').all()) {
    const url = String(req.body[`url_${f.channel}`] || '').trim();
    if (url && !/^https:\/\/\S+$/i.test(url)) return back(res, '/admin/channels', `The ${f.label} link should start with https://`, true);
    if (url !== f.url) {
      db.prepare('UPDATE feeds SET url = ?, last_error = NULL, last_success = NULL, event_count = 0 WHERE id = ?').run(url, f.id);
      if (!url) db.prepare('DELETE FROM external_events WHERE feed_id = ?').run(f.id);
    }
  }
  const results = await sync.syncAll();
  const bad = results.filter((r) => r.ok === false);
  back(res, '/admin/channels', bad.length ? `Saved, but ${bad.map((r) => r.channel).join(', ')} didn’t load: ${bad[0].error}` : 'Saved and synced.', bad.length > 0);
});
router.post('/channels/sync', async (req, res) => {
  const results = await sync.syncAll();
  const bad = results.filter((r) => r.ok === false);
  back(res, req.body.return || '/admin/channels', bad.length ? `Sync problem with ${bad.map((r) => r.channel).join(', ')}: ${bad[0].error}` : 'All calendars synced.', bad.length > 0);
});
router.post('/channels/rotate', (req, res) => {
  settings.rotateIcalToken();
  back(res, '/admin/channels', 'New calendar links created. Paste them into Airbnb, VRBO and Booking.com again; the old links no longer work.');
});

// ---- Lodging tax report (direct bookings only; Airbnb/VRBO/Booking.com remit their own) ----
function taxRows(year) {
  return db.prepare(`SELECT substr(checkin,1,7) month, COUNT(*) n, SUM(total_cents - tax_cents) taxable, SUM(tax_cents) tax, SUM(total_cents) total
    FROM bookings WHERE kind = 'stay' AND status = 'confirmed' AND substr(checkin,1,4) = ? GROUP BY month ORDER BY month`).all(String(year));
}
router.get('/taxes', (req, res) => {
  const year = /^\d{4}$/.test(req.query.year || '') ? req.query.year : todayLocal().slice(0, 4);
  const rows = taxRows(year);
  const stays = db.prepare(`SELECT * FROM bookings WHERE kind='stay' AND status='confirmed' AND substr(checkin,1,4) = ? ORDER BY checkin`).all(String(year));
  render(res, 'taxes', { year, rows, stays });
});
router.get('/taxes.csv', (req, res) => {
  const year = /^\d{4}$/.test(req.query.year || '') ? req.query.year : todayLocal().slice(0, 4);
  const stays = db.prepare(`SELECT * FROM bookings WHERE kind='stay' AND status='confirmed' AND substr(checkin,1,4) = ? ORDER BY checkin`).all(String(year));
  const lines = ['code,guest,checkin,checkout,nights,rent_and_fees,lodging_tax,total,paid'];
  const c = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  for (const b of stays) lines.push([b.code, c(b.name), b.checkin, b.checkout, diffDays(b.checkin, b.checkout), ((b.total_cents - b.tax_cents) / 100).toFixed(2), (b.tax_cents / 100).toFixed(2), (b.total_cents / 100).toFixed(2), (b.paid_cents / 100).toFixed(2)].join(','));
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="direct-bookings-${year}.csv"`);
  res.send(lines.join('\n'));
});

// ---- Reviews shown on the website ----
router.get('/reviews', (req, res) => {
  render(res, 'reviews', { rows: db.prepare('SELECT * FROM reviews ORDER BY sort, id').all() });
});
router.post('/reviews', (req, res) => {
  const b = req.body;
  if (!String(b.name || '').trim() || !String(b.body || '').trim()) return back(res, '/admin/reviews', 'Add the guest’s name and the review.', true);
  db.prepare('INSERT INTO reviews (name, source, stay_month, body, sort) VALUES (?, ?, ?, ?, ?)').run(String(b.name).slice(0, 80), String(b.source || '').slice(0, 40), String(b.stay_month || '').slice(0, 40), String(b.body).slice(0, 1200), parseInt(b.sort, 10) || 0);
  back(res, '/admin/reviews', 'Review added to the website.');
});
router.post('/reviews/:id/toggle', (req, res) => {
  db.prepare('UPDATE reviews SET visible = 1 - visible WHERE id = ?').run(Number(req.params.id));
  back(res, '/admin/reviews', 'Updated.');
});
router.post('/reviews/:id/delete', (req, res) => {
  db.prepare('DELETE FROM reviews WHERE id = ?').run(Number(req.params.id));
  back(res, '/admin/reviews', 'Review removed.');
});

// ---- Messages from the contact form ----
router.get('/messages', (req, res) => {
  render(res, 'messages', { rows: db.prepare('SELECT * FROM messages ORDER BY handled, id DESC LIMIT 200').all() });
});
router.post('/messages/:id/toggle', (req, res) => {
  db.prepare('UPDATE messages SET handled = 1 - handled WHERE id = ?').run(Number(req.params.id));
  back(res, '/admin/messages', 'Updated.');
});

// ---- Social: Instagram posts shown on the website ----
router.get('/social', (req, res) => {
  render(res, 'social', { posts: social.instagramPosts(), custom: Boolean(String(settings.get('instagram_posts') || '').trim()), ig: instagram.status(), live: instagram.posts() });
});
router.post('/social/connect', async (req, res) => {
  const r = await instagram.connect(req.body.token);
  if (r.error) return back(res, '/admin/social', r.error, true);
  if (r.ok === false) return back(res, '/admin/social', `Connected, but the first sync failed: ${r.error}`, true);
  back(res, '/admin/social', `Connected to @${r.username}. Your ${r.count} newest posts are on the website now and will update every hour.`);
});
router.post('/social/sync', async (req, res) => {
  const r = await instagram.sync();
  back(res, '/admin/social', r.ok ? `Synced ${r.count} posts.` : `Sync failed: ${r.error}`, !r.ok);
});
router.post('/social/disconnect', (req, res) => {
  instagram.disconnect();
  back(res, '/admin/social', 'Live feed disconnected. The site shows the post links below instead.');
});
router.post('/social', (req, res) => {
  const lines = String(req.body.posts || '').split(/\s+/).filter(Boolean);
  const good = lines.map(social.normalize).filter(Boolean);
  if (lines.length && !good.length) return back(res, '/admin/social', 'Those don’t look like Instagram post links. Copy them from the post’s ⋯ menu → Copy link.', true);
  settings.set({ instagram_posts: good.join('\n') });
  back(res, '/admin/social', `Saved ${good.length} posts. The newest 3 show on the home page, up to 9 on the photos page.`);
});

module.exports = router;
