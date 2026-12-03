// Live Instagram feed (Instagram API with Instagram Login).
// The site pulls the newest posts every hour, saves the images on its own disk
// (Instagram's image links expire), and renews the 60-day token every week.
const fs = require('fs');
const path = require('path');
const { db, DB_PATH } = require('./db');
const settings = require('./settings');
const mailer = require('./mailer');

// Two kinds of keys work:
// - Instagram User token (Instagram Login): graph.instagram.com, /me, renews every 60 days
// - Business Integration System User token (Unified Login, starts with "EAA"): graph.facebook.com,
//   account id from /me/assigned_instagram_accounts, expiry set by the Meta configuration
const API = 'https://graph.instagram.com/v26.0';
const FB_API = 'https://graph.facebook.com/v26.0';
const isFacebookToken = (t) => /^EAA/.test(t);
const IMG_DIR = path.join(path.dirname(DB_PATH), 'ig');
const KEEP = 12;
fs.mkdirSync(IMG_DIR, { recursive: true });

function token() {
  return settings.get('instagram_token') || process.env.INSTAGRAM_TOKEN || '';
}
function connected() {
  return Boolean(token());
}

async function getJSON(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.error) {
      const msg = body.error ? body.error.message : `HTTP ${res.status}`;
      throw Object.assign(new Error(msg), { code: body.error && body.error.code });
    }
    return body;
  } finally {
    clearTimeout(t);
  }
}

async function download(url, file) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`image HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 15 * 1024 * 1024) throw new Error('image too large');
    fs.writeFileSync(path.join(IMG_DIR, file), buf);
  } finally {
    clearTimeout(t);
  }
}

// Check a token and return the account it belongs to: { id, username, host }.
async function whoAmI(tok) {
  const q = `access_token=${encodeURIComponent(tok)}`;
  if (isFacebookToken(tok)) {
    const list = await getJSON(`${FB_API}/me/assigned_instagram_accounts?${q}`);
    const first = (list.data || [])[0];
    if (!first) throw new Error('That key isn’t linked to an Instagram account yet');
    const acct = await getJSON(`${FB_API}/${first.id}?fields=id,username&${q}`);
    return { id: acct.id, username: acct.username || first.username, host: FB_API };
  }
  const me = await getJSON(`${API}/me?fields=user_id,username,account_type&${q}`);
  return { id: 'me', username: me.username, host: API };
}

async function sync() {
  const tok = token();
  if (!tok) return { skipped: true };
  try {
    const me = await whoAmI(tok);
    const list = await getJSON(`${me.host}/${me.id}/media?fields=id,caption,media_type,media_url,thumbnail_url,permalink,timestamp&limit=${KEEP}&access_token=${encodeURIComponent(tok)}`);
    const items = (list.data || []).slice(0, KEEP);
    const saved = [];
    for (const m of items) {
      const src = m.media_type === 'VIDEO' ? m.thumbnail_url : m.media_url;
      const file = `${String(m.id).replace(/\W/g, '')}.jpg`;
      if (!src) continue;
      if (!fs.existsSync(path.join(IMG_DIR, file))) {
        try { await download(src, file); } catch (e) { console.error('[instagram] image', m.id, e.message); continue; }
      }
      saved.push({ ...m, file });
    }
    if (!saved.length && items.length) throw new Error('Couldn’t save any post images');
    db.transaction(() => {
      db.prepare('DELETE FROM instagram_media').run();
      const ins = db.prepare('INSERT INTO instagram_media (id, caption, media_type, permalink, posted_at, image_file, sort) VALUES (?, ?, ?, ?, ?, ?, ?)');
      saved.forEach((m, i) => ins.run(String(m.id), (m.caption || '').slice(0, 2200), m.media_type, m.permalink, m.timestamp, m.file, i));
    })();
    // Remove image files for posts that dropped off the list.
    const keep = new Set(saved.map((m) => m.file));
    for (const f of fs.readdirSync(IMG_DIR)) if (!keep.has(f)) fs.rmSync(path.join(IMG_DIR, f), { force: true });
    settings.set({ instagram_username: me.username || '', instagram_last_sync: new Date().toISOString(), instagram_error: '' });
    return { ok: true, count: saved.length, username: me.username };
  } catch (err) {
    const msg = err.name === 'AbortError' ? 'Timed out reaching Instagram' : err.message;
    const was = settings.get('instagram_error');
    settings.set({ instagram_error: msg });
    // Expired or revoked token (Meta error 190): tell Kivvy once.
    if (err.code === 190 && was !== msg) {
      mailer.notifyHost('Instagram feed on your website needs reconnecting', `<p>Instagram stopped accepting the website’s key (${mailer.esc(msg)}). The site keeps showing the last posts it saved. To fix it, make a new token and paste it in admin → Instagram.</p>`);
    }
    return { ok: false, error: msg };
  }
}

// Long-lived tokens last 60 days; renewing weekly keeps the feed connected for good.
async function refreshToken({ force = false } = {}) {
  const tok = token();
  if (!tok || isFacebookToken(tok)) return { skipped: true }; // business keys don't use this renewal
  const last = Date.parse(settings.get('instagram_token_refreshed') || '') || 0;
  if (!force && Date.now() - last < 7 * 86400000) return { skipped: true };
  try {
    const r = await getJSON(`https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(tok)}`);
    if (r.access_token) settings.set({ instagram_token: r.access_token, instagram_token_refreshed: new Date().toISOString() });
    return { ok: true, expiresInDays: Math.round((r.expires_in || 0) / 86400) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function connect(tok) {
  const t = String(tok || '').trim();
  if (!/^[A-Za-z0-9_\-|.]{40,}$/.test(t)) return { error: 'That doesn’t look like an Instagram access token. Copy the whole token from the Meta App Dashboard.' };
  try {
    const me = await whoAmI(t);
    settings.set({ instagram_token: t, instagram_token_refreshed: new Date().toISOString(), instagram_username: me.username || '', instagram_error: '' });
  } catch (err) {
    return { error: `Instagram didn’t accept that token: ${err.message}` };
  }
  return sync();
}

function disconnect() {
  settings.set({ instagram_token: '', instagram_token_refreshed: '', instagram_username: '', instagram_last_sync: '', instagram_error: '' });
  db.prepare('DELETE FROM instagram_media').run();
  for (const f of fs.readdirSync(IMG_DIR)) fs.rmSync(path.join(IMG_DIR, f), { force: true });
}

function posts(limit = KEEP) {
  return db.prepare('SELECT * FROM instagram_media ORDER BY sort LIMIT ?').all(limit);
}

function status() {
  const s = settings.all();
  return { connected: connected(), username: s.instagram_username, lastSync: s.instagram_last_sync, error: s.instagram_error, refreshed: s.instagram_token_refreshed, count: posts().length };
}

module.exports = { sync, refreshToken, connect, disconnect, posts, status, connected, IMG_DIR };
