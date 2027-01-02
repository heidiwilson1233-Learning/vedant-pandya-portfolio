// Shared backend helpers for Unschool AI workshop APIs.
// Secrets only from Vercel env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// (sb_secret_ format -> apikey header only), ADMIN_PASSWORD,
// Email: SMTP_USER/SMTP_PASS (Zoho), else ZEPTOMAIL_API_KEY, else RESEND_API_KEY.
var crypto = require('crypto');
var CATALOG = require('./_catalog.js');

function clean(v, max) { return typeof v === 'string' ? v.trim().slice(0, max || 500) : ''; }
function isEmail(e) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e || ''); }
function slugOk(s) { return /^[a-z0-9][a-z0-9-]*$/.test(s || ''); }

function sbConfig() {
  var url = process.env.SUPABASE_URL;
  var key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? { base: url.replace(/\/$/, '') + '/rest/v1/', key: key } : null;
}
function sbHeaders(key, extra) {
  var h = { 'apikey': key, 'Content-Type': 'application/json' };
  if (key.indexOf('sb_') !== 0) h['Authorization'] = 'Bearer ' + key;
  return Object.assign(h, extra || {});
}
// Returns {ok,status,data}. Never throws on HTTP errors.
async function sb(path, opts) {
  var cfg = sbConfig();
  if (!cfg) return { ok: false, status: 0, data: null, error: 'not_configured' };
  opts = opts || {};
  try {
    var r = await fetch(cfg.base + path, {
      method: opts.method || 'GET',
      headers: sbHeaders(cfg.key, opts.headers),
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body)
    });
    var text = await r.text();
    var data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
    return { ok: r.ok, status: r.status, data: data };
  } catch (e) {
    return { ok: false, status: 0, data: null, error: 'network' };
  }
}
function enc(v) { return encodeURIComponent(String(v)); }

/* ---------- catalogue / pure logic (unit-tested) ---------- */
var ALIASES = {
  'ai-for-beginners|beginner': 'ai-for-beginners-beginner',
  'ai-for-beginners|': 'ai-for-beginners-beginner',
  'power-bi|beginner': 'power-bi-beginner',
  'power-bi|intermediate': 'power-bi-intermediate',
  'power-bi|advanced': 'power-bi-advanced',
  'excel|beginner': 'excel-beginner',
  'excel|intermediate': 'excel-intermediate',
  'excel|advanced': 'excel-advanced',
  'excel-reporting|': 'excel-reporting',
  'excel-reporting|beginner': 'excel-beginner',
  'excel-reporting|intermediate': 'excel-intermediate',
  'excel-reporting|advanced': 'excel-advanced'
};
function resolveOffering(idOrSlug, level) {
  var id = clean(idOrSlug, 120).toLowerCase();
  var lv = clean(level, 60).toLowerCase();
  // Legacy slug + explicit level wins over a same-named course
  // (excel-reporting + Intermediate -> excel-intermediate workshop).
  var alias = (lv && ALIASES[id + '|' + lv]) || null;
  if (alias) return CATALOG.find(function (i) { return i.id === alias; }) || null;
  var direct = CATALOG.find(function (i) { return i.id === id; });
  if (direct) return direct;
  alias = ALIASES[id + '|'];
  if (alias) return CATALOG.find(function (i) { return i.id === alias; }) || null;
  // Legacy select values look like "ai-for-beginners/workshop/Beginner".
  var parts = id.split('/');
  if (parts.length >= 2) return resolveOffering(parts[0], parts[2] || level);
  return null;
}
function feeFor(offering) {
  if (!offering || offering.fee === null || offering.fee === undefined) {
    return { fee_minor: null, currency: null, fee_state: 'announced_later' };
  }
  if (offering.fee === 0) return { fee_minor: 0, currency: offering.currency || 'INR', fee_state: 'free' };
  return { fee_minor: Math.round(offering.fee * 100), currency: offering.currency || 'INR', fee_state: 'fixed' };
}
function remainingSeats(capacity, confirmed, holds) {
  if (capacity === null || capacity === undefined) return null;
  return Math.max(0, capacity - (confirmed || 0) - (holds || 0));
}
// Server-derived registration status. batch: null or
// {state, capacity, confirmed, booking_deadline, first_starts_at}
function deriveStatus(offering, batch, now) {
  now = now || new Date();
  if (!batch) return { status: 'waitlisted', reason: 'no_dates' };
  if (batch.state !== 'published') return { status: 'waitlisted', reason: 'batch_not_published' };
  if (batch.booking_deadline && new Date(batch.booking_deadline) < now) {
    return { status: 'waitlisted', reason: 'deadline_passed' };
  }
  if (remainingSeats(batch.capacity, batch.confirmed, batch.holds) === 0) {
    return { status: 'waitlisted', reason: 'batch_full' };
  }
  return { status: 'requested', reason: 'open_batch' };
}
var TRANSITIONS = {
  requested: ['confirmed', 'waitlisted', 'cancelled'],
  waitlisted: ['requested', 'confirmed', 'cancelled'],
  confirmed: ['cancelled', 'waitlisted'],
  cancelled: ['requested', 'waitlisted'],
  contacted: ['requested', 'waitlisted', 'cancelled']
};
function canTransition(from, to) {
  if (from === to) return true;
  return (TRANSITIONS[from] || []).indexOf(to) >= 0;
}
function makeReference(now, rand) {
  now = now || new Date();
  var tail = (rand || crypto.randomBytes(4).toString('hex')).toUpperCase().slice(0, 6);
  return 'UA-' + now.getUTCFullYear() + String(now.getUTCMonth() + 1).padStart(2, '0') +
    String(now.getUTCDate()).padStart(2, '0') + '-' + tail;
}
function dedupeKey(parts) {
  return crypto.createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 48);
}
function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}
function csvCell(v) {
  var s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // neutralise spreadsheet formulas
  return '"' + s.replace(/"/g, '""') + '"';
}
function metrics(regs, batches, sessions, outbox, attendance) {
  regs = regs || []; batches = batches || []; sessions = sessions || [];
  outbox = outbox || []; attendance = attendance || [];
  var active = regs.filter(function (r) { return !r.archived; });
  var byStatus = {};
  active.forEach(function (r) { byStatus[r.status] = (byStatus[r.status] || 0) + 1; });
  var learners = {};
  active.forEach(function (r) { learners[(r.email || '').toLowerCase()] = 1; });
  var cap = 0, conf = 0;
  batches.forEach(function (b) {
    if (b.state === 'published' || b.state === 'closed') {
      cap += b.capacity || 0;
      conf += active.filter(function (r) { return r.batch_id === b.id && r.status === 'confirmed'; }).length;
    }
  });
  var attempted = outbox.filter(function (m) {
    return ['sent', 'delivered', 'bounced', 'failed'].indexOf(m.status) >= 0;
  }).length;
  var failed = outbox.filter(function (m) { return m.status === 'failed' || m.status === 'bounced'; }).length;
  var present = attendance.filter(function (a) { return a.mark === 'present'; }).length;
  var marked = attendance.filter(function (a) { return a.mark && a.mark !== 'unmarked'; }).length;
  function ratio(n, d) { return d === 0 ? null : Math.round((n / d) * 1000) / 10; }
  return {
    total_registrations: active.length,
    distinct_learners: Object.keys(learners).length,
    by_status: byStatus,
    published_sessions: sessions.filter(function (s) { return s.state === 'published'; }).length,
    batches: batches.length,
    seat_utilisation_pct: ratio(conf, cap),
    confirmed_seats: conf, total_capacity: cap,
    email_failure_pct: ratio(failed, attempted),
    email_attempted: attempted, email_failed: failed,
    attendance_pct: ratio(present, marked),
    attendance_present: present, attendance_marked: marked
  };
}
// Svix-style webhook verification (Resend). secret like "whsec_<base64>".
function verifyWebhook(secret, id, timestamp, body, signatureHeader) {
  if (!secret || !id || !timestamp || !signatureHeader) return false;
  var key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  var expected = crypto.createHmac('sha256', key)
    .update(id + '.' + timestamp + '.' + body).digest('base64');
  return signatureHeader.split(' ').some(function (part) {
    var sig = part.replace(/^v1,/, '');
    try {
      var a = Buffer.from(sig), b = Buffer.from(expected);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch (e) { return false; }
  });
}

/* ---------- email outbox ---------- */
// Provider order: 1) Zoho SMTP (user's mailbox) 2) ZeptoMail 3) Resend.
function emailProvider() {
  if (process.env.SMTP_USER && process.env.SMTP_PASS) return 'zoho_smtp';
  if (process.env.ZEPTOMAIL_API_KEY) return 'zeptomail';
  if (process.env.RESEND_API_KEY) return 'resend';
  return null;
}
function senderConfigured() { return !!emailProvider(); }
function noSenderMsg() {
  return 'No email sender configured. Set SMTP_USER + SMTP_PASS (Zoho app password), or ZEPTOMAIL_API_KEY, or RESEND_API_KEY.';
}
async function queueEmail(job) {
  var row = {
    unique_key: job.unique_key,
    template_key: job.template_key || null,
    to_email: job.to_email,
    subject: job.subject,
    body_text: job.body_text,
    registration_id: job.registration_id || null,
    status: senderConfigured() ? 'queued' : 'no_sender',
    last_error: senderConfigured() ? null : noSenderMsg()
  };
  var r = await sb('workshop_outbox?on_conflict=unique_key', {
    method: 'POST',
    headers: { 'Prefer': 'resolution=ignore-duplicates,return=representation' },
    body: row
  });
  if (!r.ok) return { queued: false, reason: 'outbox_unavailable', status: r.status };
  var inserted = Array.isArray(r.data) && r.data.length ? r.data[0] : null;
  if (!inserted) return { queued: true, duplicate: true };
  if (senderConfigured()) {
    var sent = await sendOutboxRow(inserted);
    return { queued: true, id: inserted.id, send: sent };
  }
  return { queued: true, id: inserted.id, send: 'no_sender' };
}
async function deliver(row) {
  var provider = emailProvider();
  var from = process.env.EMAIL_FROM || process.env.SMTP_USER;
  var replyTo = process.env.EMAIL_REPLY_TO || undefined;
  if (provider === 'zoho_smtp') {
    var nodemailer = require('nodemailer');
    var port = parseInt(process.env.SMTP_PORT || '465', 10);
    var transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.zoho.in',
      port: port, secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
    });
    var info = await transport.sendMail({
      from: from, replyTo: replyTo, to: row.to_email,
      subject: row.subject, text: row.body_text,
      headers: { 'X-Unschool-Outbox-Key': row.unique_key }
    });
    return { provider: provider, messageId: info.messageId || null };
  }
  if (provider === 'zeptomail') {
    var zr = await fetch('https://api.zeptomail.in/v1.1/email', {
      method: 'POST',
      headers: { 'Authorization': 'Zoho-enczapikey ' + process.env.ZEPTOMAIL_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: { address: (from.match(/<([^>]+)>/) || [null, from])[1], name: 'Unschool AI' },
        to: [{ email_address: { address: row.to_email } }],
        reply_to: replyTo ? [{ address: replyTo }] : undefined,
        subject: row.subject, textbody: row.body_text
      })
    });
    if (!zr.ok) throw new Error('ZeptoMail HTTP ' + zr.status);
    var zd = await zr.json().catch(function () { return {}; });
    return { provider: provider, messageId: (zd.data && zd.data[0] && zd.data[0].message_id) || null };
  }
  if (provider === 'resend') {
    var rr = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json', 'Idempotency-Key': row.unique_key },
      body: JSON.stringify({ from: from, reply_to: replyTo, to: [row.to_email], subject: row.subject, text: row.body_text })
    });
    if (!rr.ok) throw new Error('Resend HTTP ' + rr.status);
    var rd = await rr.json().catch(function () { return {}; });
    return { provider: provider, messageId: rd.id || null };
  }
  return null;
}
async function sendOutboxRow(row) {
  var attempts = (row.attempts || 0) + 1;
  if (!senderConfigured()) {
    await sb('workshop_outbox?id=eq.' + enc(row.id), {
      method: 'PATCH', headers: { 'Prefer': 'return=minimal' },
      body: { status: 'no_sender', last_error: noSenderMsg(), attempts: attempts }
    });
    return 'no_sender';
  }
  try {
    var result = await deliver(row);
    await sb('workshop_outbox?id=eq.' + enc(row.id), {
      method: 'PATCH', headers: { 'Prefer': 'return=minimal' },
      body: { status: 'sent', provider: result.provider, provider_message_id: result.messageId,
        sent_at: new Date().toISOString(), last_error: null, attempts: attempts }
    });
    return 'sent';
  } catch (e) {
    await sb('workshop_outbox?id=eq.' + enc(row.id), {
      method: 'PATCH', headers: { 'Prefer': 'return=minimal' },
      body: { status: 'failed', provider: emailProvider(),
        last_error: String(e && e.message || 'Send failed').slice(0, 300), attempts: attempts }
    });
    return 'failed';
  }
}

async function audit(actor, action, entity, entityId, detail) {
  await sb('workshop_audit_log', {
    method: 'POST', headers: { 'Prefer': 'return=minimal' },
    body: { actor: actor || 'system', action: action, entity: entity, entity_id: entityId ? String(entityId) : null, detail: detail || null }
  }).catch(function () {});
}
async function statusEvent(registrationId, from, to, actor, reason) {
  await sb('workshop_status_events', {
    method: 'POST', headers: { 'Prefer': 'return=minimal' },
    body: { registration_id: registrationId, from_status: from || null, to_status: to, actor: actor || 'system', reason: reason || null }
  }).catch(function () {});
}

module.exports = {
  clean, isEmail, slugOk, sb, sbConfig, enc, CATALOG, resolveOffering,
  feeFor, remainingSeats, deriveStatus, canTransition, TRANSITIONS,
  makeReference, dedupeKey, hashToken, csvCell, metrics, verifyWebhook,
  senderConfigured, emailProvider, queueEmail, sendOutboxRow, audit, statusEvent
};
