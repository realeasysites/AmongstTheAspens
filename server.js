// Short-term rental website, direct booking engine and calendar hub (see TEMPLATE.md).
const path = require('path');
const express = require('express');
const compression = require('compression');

const { db } = require('./lib/db');
const sync = require('./lib/sync');
const bookings = require('./lib/bookings');
const payments = require('./lib/payments');
const arrivals = require('./lib/arrivals');
require('./lib/upgrades').run();
const instagram = require('./lib/instagram');

const app = express();
const PORT = process.env.PORT || 3000;
const SYNC_MINUTES = Number(process.env.SYNC_MINUTES || 10);

app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.locals.site = require('./content/site'); // brand + content available in every page, incl. errors
app.disable('x-powered-by');
app.use(compression());

// Redirect to the canonical host (e.g. www → apex) and force https in production.
app.use((req, res, next) => {
  const canonical = process.env.CANONICAL_HOST;
  if (canonical && req.hostname !== canonical && !req.hostname.endsWith('.onrender.com')) {
    return res.redirect(301, `https://${canonical}${req.originalUrl}`);
  }
  if (process.env.NODE_ENV === 'production' && req.protocol === 'http' && !req.hostname.endsWith('localhost')) {
    return res.redirect(301, `https://${req.hostname}${req.originalUrl}`);
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  next();
});

// Stripe needs the raw body to verify webhook signatures, so this comes before express.json().
app.post('/stripe/webhook', express.raw({ type: 'application/json', limit: '1mb' }), async (req, res) => {
  if (!payments.enabled() || !process.env.STRIPE_WEBHOOK_SECRET) return res.status(400).send('Stripe not configured');
  try {
    const type = await payments.handleWebhook(req.body, req.headers['stripe-signature']);
    res.json({ received: true, type });
  } catch (err) {
    console.error('[stripe] webhook error:', err.message);
    res.status(400).send(`Webhook error: ${err.message}`);
  }
});

app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: false, limit: '200kb' }));

app.use(express.static(path.join(__dirname, 'public'), {
  maxAge: '7d',
  setHeaders(res, file) {
    if (/\.(css|js)$/.test(file)) res.setHeader('Cache-Control', 'public, max-age=3600');
  },
}));

// Saved Instagram images (see lib/instagram.js)
app.use('/ig', express.static(instagram.IMG_DIR, { maxAge: '1d' }));

app.get('/healthz', (req, res) => {
  db.prepare('SELECT 1').get();
  res.json({ ok: true });
});

app.use('/admin', require('./routes/admin'));
app.use('/', require('./routes/public'));

app.use((req, res) => res.status(404).render('404', { title: 'Page not found' }));
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  console.error(err);
  res.status(500).render('404', { title: 'Something went wrong', error: true });
});

// Background jobs
async function runSync() {
  try {
    await sync.syncAll();
    sync.alertStaleFeeds();
  } catch (e) { console.error('[sync]', e.message); }
}
function minuteJobs() {
  try { bookings.expireStale(); } catch (e) { console.error('[expire]', e.message); }
}
async function hourlyJobs() {
  try { await payments.chargeDueBalances(); } catch (e) { console.error('[balance]', e.message); }
  try { await arrivals.sendDue(); } catch (e) { console.error('[arrival]', e.message); }
  try { await instagram.refreshToken(); await instagram.sync(); } catch (e) { console.error('[instagram]', e.message); }
}

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`${require('./content/site').brand.name} running on http://localhost:${PORT}`);
    setTimeout(runSync, 3000);
    setInterval(runSync, SYNC_MINUTES * 60 * 1000);
    setInterval(minuteJobs, 60 * 1000);
    setTimeout(hourlyJobs, 30 * 1000);
    setInterval(hourlyJobs, 60 * 60 * 1000);
  });
}

module.exports = app;
