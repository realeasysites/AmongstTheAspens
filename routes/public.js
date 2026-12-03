const express = require('express');
const { db } = require('../lib/db');
const site = require('../content/site');
const settings = require('../lib/settings');
const pricing = require('../lib/pricing');
const availability = require('../lib/availability');
const bookings = require('../lib/bookings');
const payments = require('../lib/payments');
const sync = require('../lib/sync');
const exporter = require('../lib/export');
const social = require('../lib/social');
const instagram = require('../lib/instagram');
const teaser = require('../lib/teaser');
const mailer = require('../lib/mailer');
const { isISODate, addDays, todayLocal, prettyRange, pretty, diffDays } = require('../lib/dates');

const router = express.Router();

// Simple per-IP limiter for the booking endpoints.
const hits = new Map();
function limit(max, windowMs) {
  return (req, res, next) => {
    const key = `${req.ip}:${req.path}`;
    const now = Date.now();
    const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length >= max) return res.status(429).json({ error: 'Too many tries. Wait a minute and try again.' });
    list.push(now);
    hits.set(key, list);
    next();
  };
}

function publicSettings(s = settings.all()) {
  return {
    mode: payments.enabled() ? s.booking_mode : 'request',
    minNights: s.min_nights, maxNights: s.max_nights, maxGuests: s.max_guests, maxPets: s.max_pets,
    petFee: s.pet_fee_cents, cleaningFee: s.cleaning_fee_cents, taxRate: s.tax_rate,
    depositPct: s.deposit_pct, balanceDays: s.balance_days_before,
    weekday: s.base_weekday_cents, weekend: s.base_weekend_cents,
    checkin: s.checkin_time, checkout: s.checkout_time,
    taxLabel: site.brand.taxLabel,
  };
}

function viewModel(extra = {}) {
  const s = settings.all();
  return {
    site, s, money: pricing.money, pretty, prettyRange,
    siteUrl: bookings.SITE_URL(),
    cfg: publicSettings(s),
    reviews: db.prepare('SELECT * FROM reviews WHERE visible = 1 ORDER BY sort, id').all(),
    rateRules: db.prepare('SELECT * FROM rate_rules WHERE end_date >= ? ORDER BY start_date').all(todayLocal()),
    instagram: social.instagramPosts(),
    igLive: instagram.posts(),
    ...extra,
  };
}

router.get('/', (req, res) => {
  let weekends = [];
  try { weekends = teaser.nextOpenWeekends(4); } catch (e) { console.error('[teaser]', e.message); }
  res.render('home', viewModel({ title: null, path: '/', weekends }));
});

router.get('/book', (req, res) => {
  const q = req.query;
  res.render('book', viewModel({
    title: 'Book your stay',
    path: '/book',
    metaDescription: `Check open dates and book ${site.brand.name} direct: see the full price with fees and ${site.brand.taxLabel}, pay a deposit, and skip the platform service fees.`,
    initial: {
      checkin: isISODate(q.checkin) ? q.checkin : '',
      checkout: isISODate(q.checkout) ? q.checkout : '',
      adults: Math.max(1, Math.min(10, parseInt(q.adults, 10) || 2)),
      children: Math.max(0, Math.min(10, parseInt(q.children, 10) || 0)),
      pets: Math.max(0, Math.min(5, parseInt(q.pets, 10) || 0)),
    },
    stripeOn: payments.enabled(),
  }));
});

router.get('/gallery', (req, res) => {
  res.render('gallery', viewModel({ title: 'Photos', path: '/gallery', metaDescription: `All ${site.gallery.length} photos of ${site.brand.name}, an ${site.brand.propertyType} in ${site.brand.city}, ${site.brand.region}, room by room.`, ogImage: site.gallery[0].src.replace('.webp', '-sm.webp') }));
});

router.get('/contact', (req, res) => {
  res.render('contact', viewModel({ title: 'Contact', path: '/contact', sent: req.query.sent === '1', error: null, form: {}, metaDescription: `Questions about ${site.brand.name}? Message ${site.hosts} or call ${settings.get('contact_phone')}. ${site.brand.propertyType[0].toUpperCase() + site.brand.propertyType.slice(1)} in ${site.brand.city}, ${site.brand.region}.` }));
});

router.post('/contact', limit(5, 10 * 60000), (req, res) => {
  const form = {
    name: String(req.body.name || '').trim().slice(0, 120),
    email: String(req.body.email || '').trim().slice(0, 200),
    phone: String(req.body.phone || '').trim().slice(0, 40),
    dates: String(req.body.dates || '').trim().slice(0, 120),
    body: String(req.body.body || '').trim().slice(0, 4000),
  };
  if (req.body.website) return res.redirect('/contact?sent=1'); // honeypot: pretend it worked
  if (!form.name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email) || !form.body) {
    return res.status(400).render('contact', viewModel({ title: 'Contact', path: '/contact', sent: false, error: 'Add your name, a valid email and a message.', form }));
  }
  const info = db.prepare('INSERT INTO messages (name, email, phone, dates, body) VALUES (?, ?, ?, ?, ?)').run(form.name, form.email, form.phone, form.dates, form.body);
  mailer.send({
    to: process.env.NOTIFY_EMAIL, replyTo: form.email,
    subject: `Website message from ${form.name}`, title: 'New message from the website',
    html: `<p><b>${mailer.esc(form.name)}</b> · ${mailer.esc(form.email)}${form.phone ? ` · ${mailer.esc(form.phone)}` : ''}</p>${form.dates ? `<p>Dates: ${mailer.esc(form.dates)}</p>` : ''}<p style="white-space:pre-wrap">${mailer.esc(form.body)}</p><p>Reply to this email to answer them. <a href="${bookings.SITE_URL()}/admin/messages">All messages</a></p>`,
  });
  res.redirect(`/contact?sent=1&m=${info.lastInsertRowid}`);
});

router.get('/policies', (req, res) => {
  res.render('policies', viewModel({ title: 'Policies & house rules', path: '/policies', metaDescription: `House rules, payments, cancellations and dogs at ${site.brand.name}, an ${site.brand.propertyType} in ${site.brand.city}, ${site.brand.region}.` }));
});

// ---- Booking API ----

router.get('/api/calendar', (req, res) => {
  const today = todayLocal();
  const from = isISODate(req.query.from) ? req.query.from : today.slice(0, 8) + '01';
  const months = Math.min(14, Math.max(1, parseInt(req.query.months, 10) || 2));
  const start = from.slice(0, 8) + '01';
  const d = new Date(start + 'T00:00:00Z');
  d.setUTCMonth(d.getUTCMonth() + months);
  const to = d.toISOString().slice(0, 10);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ from: start, to, today, days: availability.calendar(start, to, pricing), settings: publicSettings() });
});

function readStay(src) {
  const checkin = String(src.checkin || '');
  const checkout = String(src.checkout || '');
  if (!isISODate(checkin) || !isISODate(checkout)) return { error: 'Pick your check-in and check-out dates.' };
  return {
    checkin, checkout,
    adults: Math.max(0, parseInt(src.adults, 10) || 0),
    children: Math.max(0, parseInt(src.children, 10) || 0),
    pets: Math.max(0, parseInt(src.pets, 10) || 0),
  };
}

router.post('/api/quote', limit(60, 60000), (req, res) => {
  const stay = readStay(req.body);
  if (stay.error) return res.status(400).json({ error: stay.error });
  const s = settings.all();
  const q = pricing.quote(stay, s);
  const problems = availability.checkStay(stay, s);
  res.json({ ...q, errors: [...problems, ...q.errors] });
});

router.post('/api/book', limit(8, 10 * 60000), async (req, res) => {
  const stay = readStay(req.body);
  if (stay.error) return res.status(400).json({ error: stay.error });
  const name = String(req.body.name || '').trim().slice(0, 120);
  const email = String(req.body.email || '').trim().slice(0, 200);
  const phone = String(req.body.phone || '').trim().slice(0, 40);
  const message = String(req.body.message || '').trim().slice(0, 2000);
  if (req.body.website) return res.status(400).json({ error: 'Something went wrong. Please call us.' }); // honeypot
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || phone.replace(/\D/g, '').length < 10) {
    return res.status(400).json({ error: 'Add your name, a valid email, and a phone number we can text.' });
  }
  if (!req.body.agree) return res.status(400).json({ error: 'Please agree to the house rules and cancellation policy.' });

  // Re-read Airbnb / VRBO / Booking.com right now so we never sell nights that just sold elsewhere.
  await sync.syncBeforeBooking();

  const s = settings.all();
  const instant = payments.enabled() && s.booking_mode === 'instant';
  const r = bookings.create({ ...stay, name, email, phone, message, status: instant ? 'hold' : 'request' });
  if (r.error) return res.status(409).json({ error: r.error });

  if (!instant) {
    bookings.sendRequestReceived(r.booking);
    return res.json({ redirect: `/booking/${r.booking.code}?t=${r.booking.token}` });
  }
  try {
    const session = await payments.checkoutSession(r.booking);
    res.json({ redirect: session.url });
  } catch (err) {
    console.error('[stripe] checkout create failed:', err.message);
    db.prepare("UPDATE bookings SET status = 'expired' WHERE id = ?").run(r.booking.id);
    res.status(502).json({ error: 'We couldn’t open the payment page. Nothing was charged. Please try again in a minute or call us.' });
  }
});

// ---- Guest booking pages ----

function guestBooking(req) {
  const b = bookings.byCode(String(req.params.code));
  if (!b || b.kind !== 'stay' || String(req.query.t || '') !== b.token) return null;
  return b;
}

router.get('/booking/:code', (req, res) => {
  const b = guestBooking(req);
  if (!b) return res.status(404).render('404', { title: 'Booking not found' });
  res.render('booking', viewModel({ title: `Booking ${b.code}`, b, q: JSON.parse(b.quote_json || '{}'), cancelled: req.query.cancelled === '1', dueNow: bookings.amountDueNow(b), payOn: payments.enabled() }));
});

router.get('/booking/:code/paid', async (req, res) => {
  const b = guestBooking(req);
  if (!b) return res.status(404).render('404', { title: 'Booking not found' });
  if (payments.enabled() && req.query.session_id) {
    try { await payments.settleSession(String(req.query.session_id)); } catch (e) { console.error('[stripe] settle on return:', e.message); }
  }
  res.redirect(`/booking/${b.code}?t=${b.token}`);
});

// Pay what's due (approved requests, failed balances). Creates a fresh Stripe page each time.
router.get('/pay/:code', async (req, res) => {
  const b = guestBooking(req);
  if (!b) return res.status(404).render('404', { title: 'Booking not found' });
  const back = `/booking/${b.code}?t=${b.token}`;
  if (!payments.enabled() || bookings.amountDueNow(b) <= 0) return res.redirect(back);
  if (b.status === 'approved') {
    const problems = availability.checkStay({ checkin: b.checkin, checkout: b.checkout, excludeBookingId: b.id, ignoreLeadTime: true });
    if (problems.length) return res.redirect(back);
  } else if (b.status !== 'confirmed') {
    return res.redirect(back);
  }
  try {
    const session = await payments.checkoutSession(b);
    res.redirect(303, session.url);
  } catch (err) {
    console.error('[stripe] pay link failed:', err.message);
    res.redirect(back);
  }
});

// ---- Calendar export (paste these into Airbnb, VRBO, Booking.com, Google Calendar) ----

router.get('/calendar/:token/:channel.ics', (req, res) => {
  const { token, channel } = req.params;
  if (token !== settings.icalToken() || !exporter.CHANNELS.includes(channel)) return res.status(404).send('Not found');
  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.send(exporter.build(channel, { forHost: channel === 'all' }));
});

// ---- SEO ----

router.get('/robots.txt', (req, res) => {
  res.type('text/plain').send(`User-agent: *\nDisallow: /admin\nDisallow: /booking/\nDisallow: /pay/\nDisallow: /calendar/\nDisallow: /api/\n\nSitemap: ${bookings.SITE_URL()}/sitemap.xml\n`);
});
router.get('/sitemap.xml', (req, res) => {
  const base = bookings.SITE_URL();
  res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${['/', '/gallery', '/book', '/contact', '/policies'].map((p) => `<url><loc>${base}${p}</loc></url>`).join('')}</urlset>`);
});

// Old Lodgify addresses → new pages
const legacy = { '/en/overview': '/#the-house', '/en/gallery': '/gallery', '/en/rates': '/#rates', '/en/availability': '/book', '/en/reviews': '/#reviews', '/en/map': '/#area', '/en/what-to-do': '/#area', '/en/contact': '/contact', '/en/social-media': '/#follow', '/en': '/' };
for (const [from, to] of Object.entries(legacy)) router.get(from, (req, res) => res.redirect(301, to));

module.exports = router;
module.exports._internal = { readStay, diffDays, addDays };
