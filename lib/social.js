// Instagram posts shown on the site. Kivvy edits the list in admin → Social;
// until then it uses the recent posts saved in content/site.js.
const settings = require('./settings');
const site = require('../content/site');

const POST_URL = /^https:\/\/(www\.)?instagram\.com\/(?:[\w.]+\/)?(p|reel|tv)\/([\w-]+)/i;

function normalize(url) {
  const m = String(url || '').trim().match(POST_URL);
  return m ? `https://www.instagram.com/${m[2].toLowerCase()}/${m[3]}/` : null;
}

function instagramPosts() {
  const saved = String(settings.get('instagram_posts') || '').split(/\s+/).map(normalize).filter(Boolean);
  const list = saved.length ? saved : site.instagramSeed;
  return [...new Set(list)];
}

module.exports = { instagramPosts, normalize };
