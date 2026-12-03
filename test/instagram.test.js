// Live Instagram feed against a fake Graph API (no network).
const test = require('node:test');
const assert = require('node:assert');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aspens-ig-'));
process.env.DB_PATH = path.join(tmp, 'ig.db');
delete process.env.SMTP_USER;
delete process.env.INSTAGRAM_TOKEN;

const TOKEN = 'IGAA' + 'x'.repeat(60);
let tokenValid = true;
let refreshed = 0;
const realFetch = global.fetch;
global.fetch = async (url, opts) => {
  const u = String(url);
  if (!u.includes('instagram.com') && !u.includes('cdninstagram') && !u.includes('graph.facebook.com')) return realFetch(url, opts);
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  if (u.includes('cdninstagram')) return new Response(Buffer.from('fakejpeg'), { status: 200 });
  if (!tokenValid) return json({ error: { message: 'Error validating access token: Session has expired', code: 190 } }, 400);
  if (u.includes('assigned_instagram_accounts')) return json({ data: [{ id: '1784', username: 'amongsttheaspens' }] });
  if (u.includes('graph.facebook.com') && /\/1784\?/.test(u)) return json({ id: '1784', username: 'amongsttheaspens' });
  if (u.includes('/me/media') || u.includes('/1784/media')) {
    return json({ data: [
      { id: '111', caption: 'Rainy days in the woods\nmore', media_type: 'IMAGE', media_url: 'https://scontent.cdninstagram.com/a.jpg', permalink: 'https://www.instagram.com/p/AAA/', timestamp: '2026-11-30T12:00:00+0000' },
      { id: '222', caption: 'Shower reel', media_type: 'VIDEO', media_url: 'https://scontent.cdninstagram.com/v.mp4', thumbnail_url: 'https://scontent.cdninstagram.com/t.jpg', permalink: 'https://www.instagram.com/reel/BBB/', timestamp: '2026-11-29T12:00:00+0000' },
    ] });
  }
  if (u.includes('refresh_access_token')) { refreshed++; return json({ access_token: TOKEN + 'R', token_type: 'bearer', expires_in: 5184000 }); }
  if (u.includes('/me?')) return json({ user_id: '1', username: 'amongsttheaspens', account_type: 'BUSINESS' });
  return json({ error: { message: 'unknown' } }, 404);
};

const app = require('../server');
const instagram = require('../lib/instagram');
const settings = require('../lib/settings');
let base, server;
test.before(async () => { server = app.listen(0); await new Promise((r) => server.on('listening', r)); base = `http://localhost:${server.address().port}`; });
test.after(() => server.close());

test('without a token the site uses saved post embeds', async () => {
  const html = await (await fetch(`${base}/`)).text();
  assert.match(html, /instagram-media/);
  assert.doesNotMatch(html, /ig-tile/);
});

test('bad tokens are rejected before saving', async () => {
  assert.ok((await instagram.connect('nope')).error);
  tokenValid = false;
  assert.match((await instagram.connect(TOKEN)).error, /didn’t accept/);
  tokenValid = true;
  assert.equal(instagram.connected(), false);
});

test('connect pulls posts, saves images locally, shows tiles', async () => {
  const r = await instagram.connect(TOKEN);
  assert.equal(r.ok, true);
  assert.equal(r.count, 2);
  assert.equal(r.username, 'amongsttheaspens');
  const html = await (await fetch(`${base}/`)).text();
  assert.equal((html.match(/class="ig-tile"/g) || []).length, 2);
  assert.match(html, /Rainy days in the woods/);
  assert.doesNotMatch(html, /blockquote class="instagram-media"/);
  const img = await fetch(`${base}/ig/111.jpg`);
  assert.equal(img.status, 200);
  assert.equal((await fetch(`${base}/ig/nope.jpg`)).status, 404);
});

test('token renews weekly, not more often', async () => {
  assert.equal((await instagram.refreshToken()).skipped, true);
  settings.set({ instagram_token_refreshed: new Date(Date.now() - 8 * 86400000).toISOString() });
  const r = await instagram.refreshToken();
  assert.equal(r.ok, true);
  assert.equal(refreshed, 1);
  assert.equal(settings.get('instagram_token'), TOKEN + 'R');
});

test('expired token keeps the last posts and records the problem', async () => {
  tokenValid = false;
  const r = await instagram.sync();
  assert.equal(r.ok, false);
  assert.equal(instagram.posts().length, 2, 'old posts stay up');
  assert.match(instagram.status().error, /expired/);
  tokenValid = true;
  await instagram.sync();
  assert.equal(instagram.status().error, '');
});

test('disconnect clears the feed', async () => {
  instagram.disconnect();
  assert.equal(instagram.connected(), false);
  assert.equal(instagram.posts().length, 0);
});

test('business (Unified Login) keys read posts through graph.facebook.com', async () => {
  const r = await instagram.connect('EAA' + 'b'.repeat(80));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.username, 'amongsttheaspens');
  assert.equal(instagram.posts().length, 2);
  assert.equal((await instagram.refreshToken({ force: true })).skipped, true);
  instagram.disconnect();
});
