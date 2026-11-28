const SOCIAL_PLATFORMS = [
  { id: 'facebook', name: 'Facebook', icon: 'fa-facebook' },
  { id: 'messenger', name: 'Facebook Messenger', icon: 'fa-facebook-messenger' },
  { id: 'youtube', name: 'YouTube', icon: 'fa-youtube' },
  { id: 'tiktok', name: 'TikTok', icon: 'fa-tiktok' },
  { id: 'instagram', name: 'Instagram', icon: 'fa-instagram' },
  { id: 'x', name: 'X (Twitter)', icon: 'fa-x-twitter' },
  { id: 'viber', name: 'Viber', icon: 'fa-viber' },
  { id: 'telegram', name: 'Telegram', icon: 'fa-telegram' },
  { id: 'whatsapp', name: 'WhatsApp', icon: 'fa-whatsapp' },
  { id: 'linkedin', name: 'LinkedIn', icon: 'fa-linkedin' },
  { id: 'threads', name: 'Threads', icon: 'fa-threads' },
  { id: 'pinterest', name: 'Pinterest', icon: 'fa-pinterest' },
  { id: 'reddit', name: 'Reddit', icon: 'fa-reddit' },
  { id: 'discord', name: 'Discord', icon: 'fa-discord' },
  { id: 'spotify', name: 'Spotify', icon: 'fa-spotify' },
  { id: 'github', name: 'GitHub', icon: 'fa-github' },
  { id: 'google', name: 'Google Business / Maps', icon: 'fa-google' },
  { id: 'line', name: 'LINE', icon: 'fa-line' },
  { id: 'snapchat', name: 'Snapchat', icon: 'fa-snapchat' },
  { id: 'tumblr', name: 'Tumblr', icon: 'fa-tumblr' },
];
function getSocialLinks(settings = {}) {
  let list = [];
  if (settings.social_links) {
    try { list = JSON.parse(settings.social_links); } catch (e) { list = []; }
  }
  if (!Array.isArray(list) || !list.length) {
    const leg = [['facebook', settings.social_facebook], ['youtube', settings.social_youtube], ['tiktok', settings.social_tiktok], ['x', settings.social_x]];
    list = leg.filter(([, u]) => u).map(([platform, url]) => ({ platform, url }));
  }
  return list.filter((x) => x && /^https?:\/\//i.test(String(x.url || '').trim())).map((x) => {
    const p = SOCIAL_PLATFORMS.find((m) => m.id === x.platform || m.name.toLowerCase() === String(x.platform || '').toLowerCase());
    return { platform: p ? p.id : (x.platform || 'link'), label: (x.label && x.label.trim()) || (p ? p.name : x.platform || 'Social'), icon: p ? p.icon : 'fa-share-nodes', url: String(x.url).trim() };
  });
}
module.exports = { SOCIAL_PLATFORMS, getSocialLinks };
