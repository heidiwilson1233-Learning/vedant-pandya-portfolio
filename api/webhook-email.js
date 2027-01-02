// POST /workshop/api/webhooks/email — Resend delivery events.
// Signature verified when RESEND_WEBHOOK_SECRET is set; without it the
// webhook is honestly disabled (503), never silently trusted.
var L = require('./_lib.js');
module.exports = async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ ok: false }); return; }
  var secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) { res.status(503).json({ ok: false, message: 'Email webhook not enabled (RESEND_WEBHOOK_SECRET not set).' }); return; }
  var raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {});
  var id = req.headers['svix-id'], ts = req.headers['svix-timestamp'], sig = req.headers['svix-signature'];
  if (!L.verifyWebhook(secret, id, ts, raw, sig)) {
    res.status(401).json({ ok: false, message: 'Invalid signature.' }); return;
  }
  var event = typeof req.body === 'object' ? req.body : {};
  var type = L.clean(event.type, 60);
  var messageId = event.data && L.clean(event.data.email_id, 120);
  // Dedupe provider events.
  var dedupe = await L.sb('workshop_webhook_events?on_conflict=provider_event_id', {
    method: 'POST', headers: { 'Prefer': 'resolution=ignore-duplicates,return=representation' },
    body: { provider: 'resend', provider_event_id: id, event_type: type, payload: event }
  });
  if (dedupe.ok && Array.isArray(dedupe.data) && !dedupe.data.length) {
    res.status(200).json({ ok: true, duplicate: true }); return;
  }
  var statusMap = { 'email.delivered': 'delivered', 'email.bounced': 'bounced', 'email.complained': 'bounced', 'email.delivery_delayed': 'sent' };
  if (messageId && statusMap[type]) {
    await L.sb('workshop_outbox?provider_message_id=eq.' + L.enc(messageId), {
      method: 'PATCH', headers: { 'Prefer': 'return=minimal' },
      body: { status: statusMap[type], last_error: type === 'email.bounced' ? 'Bounced (provider event).' : null }
    });
  }
  res.status(200).json({ ok: true });
};
