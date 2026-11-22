// Posting to the barangay Facebook Page (needs a Page ID and Page access token, saved privately
// on the Newsletter page). Personal accounts cannot be posted to by any app; for those the pages
// offer a "Share" button that opens Facebook's own share box instead.
const db = require('../db');
const u = require('./util');

const privateSetting = async (key) => ((await db.one('SELECT value FROM settings WHERE key=$1', [key])) || {}).value || '';

async function isConnected() {
  return Boolean((await privateSetting('_fb_page_id')) && (await privateSetting('_fb_page_token')));
}

async function postToPage(message, link) {
  const pageId = await privateSetting('_fb_page_id');
  const token = await privateSetting('_fb_page_token');
  if (!pageId || !token) throw new u.UserError('The Facebook Page is not connected yet.');
  const body = new URLSearchParams({ message, access_token: token });
  if (link) body.set('link', link);
  const r = await fetch(`https://graph.facebook.com/v19.0/${encodeURIComponent(pageId)}/feed`, { method: 'POST', body });
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data.error) throw new Error((data.error && data.error.message) || `Facebook returned ${r.status}`);
  return data.id;
}

module.exports = { isConnected, postToPage };
