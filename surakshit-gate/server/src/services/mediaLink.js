// Short-lived, signed public links to a photo. Twilio needs a public HTTPS URL to attach
// the child's photo to a WhatsApp message; the link works only until it expires and only
// for that one file (photos are otherwise visible only after login).
const crypto = require('crypto');
const config = require('../config');

const KINDS = new Set(['students', 'pickups']);
const sig = (kind, file, exp) => crypto.createHmac('sha256', config.mediaSecret).update(`${kind}/${file}/${exp}`).digest('base64url');

function signedPhotoUrl(kind, file, ttlSec = 24 * 3600) {
  if (!KINDS.has(kind) || !file) return null;
  // WhatsApp accepts JPG/PNG images (not SVG demo avatars)
  if (!/\.(jpe?g|png)$/i.test(file)) return null;
  if (!config.publicUrl.startsWith('https://')) return null; // Twilio can only fetch public HTTPS links
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  return `${config.publicUrl}/api/public/m/${mediaPath(kind, file, exp)}`;
}

// the part after /api/public/m/ (also used as a Twilio template variable)
const mediaPath = (kind, file, exp) => `${kind}/${exp}/${sig(kind, file, exp)}/${encodeURIComponent(file)}`;

function verify(kind, file, exp, s) {
  if (!KINDS.has(kind) || !/^\d{9,11}$/.test(String(exp)) || typeof s !== 'string') return false;
  if (Number(exp) < Date.now() / 1000) return false;
  const a = Buffer.from(sig(kind, file, exp));
  const b = Buffer.from(s);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = { signedPhotoUrl, verify, sig, mediaPath };
