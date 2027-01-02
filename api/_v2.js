// Shared v2 helpers: Razorpay signatures, TOTP MFA, magic tokens, reminders.
// Pure functions only (no DB) so they can be unit-tested. Secrets from env:
// RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET, MFA_ENCRYPTION_KEY
// (32-byte hex or base64; required to store TOTP secrets encrypted).
var crypto = require('crypto');
var L = require('./_lib.js');

/* ---------- timing-safe compare ---------- */
function safeEqualHex(a, b) {
  if (!a || !b || typeof a !== 'string' || typeof b !== 'string') return false;
  var ba = Buffer.from(a), bb = Buffer.from(b);
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

/* ---------- Razorpay ---------- */
function razorpayConfigured() {
  return !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
}
// Checkout verify: HMAC_SHA256(order_id + "|" + payment_id, key_secret)
function verifyRazorpayCheckout(orderId, paymentId, signature, secret) {
  secret = secret || process.env.RAZORPAY_KEY_SECRET;
  if (!secret || !orderId || !paymentId || !signature) return false;
  var expected = crypto.createHmac('sha256', secret)
    .update(orderId + '|' + paymentId).digest('hex');
  return safeEqualHex(expected, String(signature).toLowerCase());
}
// Webhook: HMAC_SHA256(raw_body, webhook_secret). Raw body MUST be the exact
// bytes Razorpay sent; re-serialised JSON will not verify.
function verifyRazorpayWebhook(rawBody, signature, secret) {
  secret = secret || process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret || rawBody === undefined || rawBody === null || !signature) return false;
  var expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return safeEqualHex(expected, String(signature).toLowerCase());
}
// Amount is ALWAYS server-derived. Precedence: batch fee override >
// registration fee_minor (snapshotted at enrolment) > catalogue offering fee.
// Returns {amount_minor, currency} or null when free / fee announced later.
function paymentAmount(registration, batch, offering) {
  if (batch && batch.fee_override_minor !== null && batch.fee_override_minor !== undefined) {
    return batch.fee_override_minor > 0
      ? { amount_minor: batch.fee_override_minor, currency: batch.currency || 'INR' } : null;
  }
  if (registration && registration.fee_minor !== null && registration.fee_minor !== undefined) {
    return registration.fee_minor > 0
      ? { amount_minor: registration.fee_minor, currency: registration.currency || 'INR' } : null;
  }
  var fee = L.feeFor(offering);
  return fee.fee_minor > 0 ? { amount_minor: fee.fee_minor, currency: fee.currency || 'INR' } : null;
}

/* ---------- base32 (RFC 4648, no padding) ---------- */
var B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Encode(buf) {
  var bits = 0, value = 0, out = '';
  for (var i = 0; i < buf.length; i++) {
    value = (value << 8) | buf[i]; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function base32Decode(str) {
  var cleanStr = String(str || '').toUpperCase().replace(/[\s=-]/g, '');
  var bits = 0, value = 0, bytes = [];
  for (var i = 0; i < cleanStr.length; i++) {
    var idx = B32.indexOf(cleanStr[i]);
    if (idx < 0) return null;
    value = (value << 5) | idx; bits += 5;
    if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(bytes);
}

/* ---------- TOTP (RFC 6238, SHA-1, 30s, 6 digits, window +/-1) ---------- */
function generateTotpSecret() { return base32Encode(crypto.randomBytes(20)); }
function totpAt(secretBase32, epochMs) {
  var key = base32Decode(secretBase32);
  if (!key || !key.length) return null;
  var counter = Math.floor((epochMs || Date.now()) / 30000);
  var msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  var hash = crypto.createHmac('sha1', key).update(msg).digest();
  var offset = hash[hash.length - 1] & 15;
  var code = ((hash[offset] & 127) << 24) | (hash[offset + 1] << 16) |
    (hash[offset + 2] << 8) | hash[offset + 3];
  return String(code % 1000000).padStart(6, '0');
}
function verifyTotp(secretBase32, code, epochMs) {
  var given = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(given)) return false;
  var now = epochMs || Date.now();
  for (var w = -1; w <= 1; w++) {
    var expected = totpAt(secretBase32, now + w * 30000);
    if (expected && safeEqualHex(expected, given)) return true;
  }
  return false;
}
function otpauthUrl(secretBase32, account, issuer) {
  issuer = issuer || 'Unschool AI';
  return 'otpauth://totp/' + encodeURIComponent(issuer + ':' + account) +
    '?secret=' + secretBase32 + '&issuer=' + encodeURIComponent(issuer) +
    '&algorithm=SHA1&digits=6&period=30';
}
/* TOTP secret at rest: AES-256-GCM, key = MFA_ENCRYPTION_KEY (hex/base64 32B).
   Format: v1.<iv b64>.<tag b64>.<ciphertext b64>. Null when key absent —
   callers must refuse enrolment rather than store plaintext. */
function mfaKey() {
  var raw = process.env.MFA_ENCRYPTION_KEY || '';
  var buf = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  return buf.length === 32 ? buf : null;
}
function encryptTotpSecret(secretBase32) {
  var key = mfaKey();
  if (!key) return null;
  var iv = crypto.randomBytes(12);
  var cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  var ct = Buffer.concat([cipher.update(secretBase32, 'utf8'), cipher.final()]);
  return 'v1.' + iv.toString('base64') + '.' + cipher.getAuthTag().toString('base64') +
    '.' + ct.toString('base64');
}
function decryptTotpSecret(stored) {
  var key = mfaKey();
  if (!key || !stored || String(stored).indexOf('v1.') !== 0) return null;
  try {
    var p = String(stored).split('.');
    var decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(p[1], 'base64'));
    decipher.setAuthTag(Buffer.from(p[2], 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(p[3], 'base64')), decipher.final()]).toString('utf8');
  } catch (e) { return null; }
}
/* Recovery codes: shown once, only SHA-256 hashes stored. */
function generateRecoveryCodes(count) {
  var codes = [];
  for (var i = 0; i < (count || 10); i++) {
    var raw = crypto.randomBytes(5).toString('hex').toUpperCase(); // 10 hex chars
    codes.push(raw.slice(0, 5) + '-' + raw.slice(5));
  }
  return codes;
}
function hashRecoveryCode(code) {
  return crypto.createHash('sha256')
    .update(String(code || '').toUpperCase().replace(/[\s-]/g, '')).digest('hex');
}
// Returns index of matching hash or -1. Caller removes it (single use).
function matchRecoveryCode(code, hashes) {
  var h = hashRecoveryCode(code);
  for (var i = 0; i < (hashes || []).length; i++) {
    if (safeEqualHex(h, hashes[i])) return i;
  }
  return -1;
}

/* ---------- magic-link / session tokens (hash at rest) ---------- */
function makeToken() { return crypto.randomBytes(32).toString('hex'); }
function tokenExpiry(minutes, now) {
  return new Date((now || Date.now()) + minutes * 60000).toISOString();
}
function tokenUsable(row, now) {
  if (!row || row.used_at || row.revoked_at) return false;
  return new Date(row.expires_at).getTime() > (now || Date.now());
}

/* ---------- reminders (24h / 1h, skip elapsed, idempotent) ---------- */
// Which reminder kinds are due for a meeting starting at startsAt, as of now.
// 24h kind only while >1h remains (so a late first cron run does not send a
// stale "tomorrow" mail); 1h kind once <=1h remains; nothing after start.
function remindersDue(startsAt, now) {
  var ms = new Date(startsAt).getTime() - (now || Date.now());
  if (isNaN(ms) || ms <= 0) return [];
  if (ms <= 3600000) return ['1h'];
  if (ms <= 24 * 3600000) return ['24h'];
  return [];
}
function reminderKey(sessionId, registrationId, kind) {
  return 'reminder:' + kind + ':' + sessionId + ':' + registrationId;
}

module.exports = {
  safeEqualHex, razorpayConfigured, verifyRazorpayCheckout, verifyRazorpayWebhook,
  paymentAmount, base32Encode, base32Decode, generateTotpSecret, totpAt, verifyTotp,
  otpauthUrl, encryptTotpSecret, decryptTotpSecret, generateRecoveryCodes,
  hashRecoveryCode, matchRecoveryCode, makeToken, tokenExpiry, tokenUsable,
  remindersDue, reminderKey
};
