// /workshop/api/payments — Razorpay orders for workshop registrations.
// POST {action:'create-order', registration_id|reference}
// POST {action:'verify', razorpay_order_id, razorpay_payment_id, razorpay_signature}
// POST {action:'webhook'}  (Razorpay server webhook, raw-body signature)
// GET  ?action=config     -> {gateway_configured, key_id} (key_id is public)
// Amount is server-derived from the offering/batch/registration snapshot;
// the client never sets it. A seat is confirmed ONLY after verified payment.
// bodyParser is disabled so the webhook signature can be checked over the
// exact raw bytes; other actions parse JSON from the same raw body.
var L = require('./_lib.js');
var V = require('./_v2.js');

function fail(res, status, message, extra) {
  res.status(status).json(Object.assign({ ok: false, message: message }, extra || {}));
}
async function rows(path) {
  var r = await L.sb(path);
  return r.ok && Array.isArray(r.data) ? r.data : null;
}
function readRaw(req) {
  if (req.rawBody) return Promise.resolve(Buffer.from(req.rawBody));
  if (req.body !== undefined && req.body !== null) {
    // Already parsed upstream (local tests): re-serialising may not match the
    // signed bytes, so webhook verification can legitimately fail here.
    return Promise.resolve(Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body)));
  }
  return new Promise(function (resolve) {
    var chunks = [];
    req.on('data', function (c) { chunks.push(c); });
    req.on('end', function () { resolve(Buffer.concat(chunks)); });
    req.on('error', function () { resolve(Buffer.alloc(0)); });
  });
}
async function findRegistration(body) {
  var id = L.clean(body.registration_id, 80);
  var ref = L.clean(body.reference, 80);
  if (!id && !ref) return null;
  var q = id ? 'id=eq.' + L.enc(id) : 'reference=eq.' + L.enc(ref);
  var r = await rows('workshop_registrations?' + q + '&select=*&limit=1');
  return r && r.length ? r[0] : null;
}
// Confirm the seat after verified payment (existing transactional RPC first).
async function confirmSeat(reg) {
  if (reg.status === 'confirmed') return { confirmed: true, already: true };
  var rpc = await L.sb('rpc/confirm_registration', { method: 'POST',
    body: { p_registration_id: reg.id, p_expected_version: reg.version || 1, p_actor: 'payment' } });
  if (rpc.ok && rpc.data && rpc.data.ok) return { confirmed: true };
  if (rpc.ok && rpc.data && rpc.data.code === 'batch_full') {
    return { confirmed: false, code: 'batch_full' };
  }
  // RPC unavailable (schema not run): capacity-checked patch fallback.
  if (reg.batch_id) {
    var b = await rows('workshop_batches?id=eq.' + L.enc(reg.batch_id) + '&select=*&limit=1');
    if (b && b.length && b[0].capacity !== null) {
      var conf = await rows('workshop_registrations?batch_id=eq.' + L.enc(reg.batch_id) +
        '&status=eq.confirmed&archived=eq.false&select=id') || [];
      if (conf.length >= b[0].capacity) return { confirmed: false, code: 'batch_full' };
    }
  }
  var patch = await L.sb('workshop_registrations?id=eq.' + L.enc(reg.id) +
    '&version=eq.' + (reg.version || 1), { method: 'PATCH',
    headers: { 'Prefer': 'return=representation' },
    body: { status: 'confirmed', version: (reg.version || 1) + 1 } });
  if (patch.ok && Array.isArray(patch.data) && patch.data.length) {
    await L.statusEvent(reg.id, reg.status, 'confirmed', 'payment', 'payment_verified');
    return { confirmed: true };
  }
  return { confirmed: false, code: 'version_conflict' };
}
async function markPaid(order, paymentId, source) {
  if (order.status === 'paid') return { already: true };
  var upd = await L.sb('workshop_orders?id=eq.' + L.enc(order.id) + '&status=neq.paid', {
    method: 'PATCH', headers: { 'Prefer': 'return=representation' },
    body: { status: 'paid', razorpay_payment_id: paymentId,
      paid_at: new Date().toISOString(), updated_at: new Date().toISOString() } });
  if (!upd.ok || !Array.isArray(upd.data) || !upd.data.length) return { already: true };
  var regRows = await rows('workshop_registrations?id=eq.' + L.enc(order.registration_id) + '&select=*&limit=1');
  var reg = regRows && regRows.length ? regRows[0] : null;
  var seat = reg ? await confirmSeat(reg) : { confirmed: false, code: 'registration_missing' };
  if (reg) {
    var amountText = (order.currency || 'INR') + ' ' +
      (order.amount_minor / 100).toLocaleString('en-IN');
    await L.queueEmail({ unique_key: 'payment-receipt:' + order.id,
      template_key: 'payment_receipt', to_email: reg.email, registration_id: reg.id,
      subject: 'Unschool AI — payment received (' + (reg.reference || '') + ')',
      body_text: 'Hello ' + reg.full_name + ',\n\nPayment received: ' + amountText +
        ' for ' + (reg.offering_id || reg.workshop) + '. Reference: ' + (reg.reference || '') +
        '. Payment ID: ' + paymentId + '.\n' +
        (seat.confirmed
          ? 'Your seat is confirmed. Joining details are in your learner portal and will also be emailed before the session.'
          : 'Your payment is recorded, but the batch filled before confirmation. We will contact you to move you to another date or refund you.') +
        '\n\nUnschool AI — Learn by doing. Build what matters.' });
  }
  await L.audit('payment', 'order_paid', 'order', order.id,
    { source: source, payment_id: paymentId, seat_confirmed: seat.confirmed, code: seat.code || null });
  return { seat: seat };
}

async function handler(req, res) {
  var url = new URL(req.url || '/', 'http://x');
  var action = L.clean(url.searchParams.get('action'), 40);
  if (req.method === 'GET') {
    if (action === 'config' || !action) {
      res.status(200).json({ ok: true, gateway_configured: V.razorpayConfigured(),
        key_id: V.razorpayConfigured() ? process.env.RAZORPAY_KEY_ID : null });
      return;
    }
    fail(res, 400, 'Unknown action.'); return;
  }
  if (req.method !== 'POST') { fail(res, 405, 'Method not allowed'); return; }
  if (!L.sbConfig()) { fail(res, 500, 'Payments are not connected yet.'); return; }
  var raw = await readRaw(req);
  var body = {};
  try { body = raw.length ? JSON.parse(raw.toString('utf8')) : {}; } catch (e) { body = {}; }
  action = action || L.clean(body.action, 40);
  // Razorpay webhooks carry no action; detect by signature header.
  if (!action && req.headers && req.headers['x-razorpay-signature']) action = 'webhook';
  try {
    if (action === 'config') {
      res.status(200).json({ ok: true, gateway_configured: V.razorpayConfigured(),
        key_id: V.razorpayConfigured() ? process.env.RAZORPAY_KEY_ID : null }); return;
    }
    if (action === 'create-order') {
      if (!V.razorpayConfigured()) {
        res.status(200).json({ ok: false, gateway_configured: false,
          message: 'Payment gateway keys pending' }); return;
      }
      var reg = await findRegistration(body);
      if (!reg || reg.archived) { fail(res, 404, 'Registration not found.'); return; }
      if (reg.status === 'cancelled') { fail(res, 400, 'This registration is cancelled.'); return; }
      var batch = null;
      if (reg.batch_id) {
        var bRows = await rows('workshop_batches?id=eq.' + L.enc(reg.batch_id) + '&select=*&limit=1');
        batch = bRows && bRows.length ? bRows[0] : null;
      }
      var offering = L.resolveOffering(reg.offering_id || reg.workshop, reg.level);
      var amount = V.paymentAmount(reg, batch, offering);
      if (!amount) {
        fail(res, 400, 'No fee is payable for this registration yet (free or fee announced later).',
          { code: 'no_fee' }); return;
      }
      // Reuse an existing unpaid order for the same amount (idempotent retry).
      var existing = await rows('workshop_orders?registration_id=eq.' + L.enc(reg.id) +
        '&status=eq.created&amount_minor=eq.' + amount.amount_minor +
        '&select=*&order=created_at.desc&limit=1');
      if (existing && existing.length) {
        res.status(200).json({ ok: true, gateway_configured: true, reused: true,
          key_id: process.env.RAZORPAY_KEY_ID, order_id: existing[0].razorpay_order_id,
          amount_minor: existing[0].amount_minor, currency: existing[0].currency,
          reference: reg.reference }); return;
      }
      var rz = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json',
          'Authorization': 'Basic ' + Buffer.from(
            process.env.RAZORPAY_KEY_ID + ':' + process.env.RAZORPAY_KEY_SECRET).toString('base64') },
        body: JSON.stringify({ amount: amount.amount_minor, currency: amount.currency,
          receipt: reg.reference || reg.id,
          notes: { registration_id: reg.id, reference: reg.reference || '',
            offering_id: reg.offering_id || reg.workshop || '' } })
      });
      var rzData = await rz.json().catch(function () { return {}; });
      if (!rz.ok || !rzData.id) {
        await L.audit('payment', 'order_create_failed', 'registration', reg.id,
          { razorpay_status: rz.status });
        fail(res, 502, 'Payment gateway could not create the order. Please retry.'); return;
      }
      var ins = await L.sb('workshop_orders', { method: 'POST',
        headers: { 'Prefer': 'return=representation' },
        body: { registration_id: reg.id, razorpay_order_id: rzData.id,
          amount_minor: amount.amount_minor, currency: amount.currency,
          status: 'created', receipt: reg.reference || null } });
      if (!ins.ok) { fail(res, 502, 'Order created at gateway but could not be saved. Contact Vedant before paying.'); return; }
      res.status(200).json({ ok: true, gateway_configured: true,
        key_id: process.env.RAZORPAY_KEY_ID, order_id: rzData.id,
        amount_minor: amount.amount_minor, currency: amount.currency,
        reference: reg.reference, name: reg.full_name, email: reg.email }); return;
    }
    if (action === 'verify') {
      var orderId = L.clean(body.razorpay_order_id, 80);
      var paymentId = L.clean(body.razorpay_payment_id, 80);
      var signature = L.clean(body.razorpay_signature, 200);
      if (!V.verifyRazorpayCheckout(orderId, paymentId, signature)) {
        fail(res, 400, 'Payment signature did not verify. Seat is not confirmed.',
          { code: 'bad_signature' }); return;
      }
      var oRows = await rows('workshop_orders?razorpay_order_id=eq.' + L.enc(orderId) + '&select=*&limit=1');
      if (!oRows || !oRows.length) { fail(res, 404, 'Order not found.'); return; }
      var result = await markPaid(oRows[0], paymentId, 'checkout_verify');
      var regAfter = await rows('workshop_registrations?id=eq.' +
        L.enc(oRows[0].registration_id) + '&select=reference,status&limit=1');
      res.status(200).json({ ok: true, paid: true, already: !!result.already,
        seat_confirmed: result.seat ? result.seat.confirmed : (regAfter && regAfter[0].status === 'confirmed'),
        reference: regAfter && regAfter.length ? regAfter[0].reference : null,
        status: regAfter && regAfter.length ? regAfter[0].status : null }); return;
    }
    if (action === 'webhook') {
      var sig = req.headers && req.headers['x-razorpay-signature'];
      if (!process.env.RAZORPAY_WEBHOOK_SECRET) {
        fail(res, 500, 'Webhook secret not configured.'); return;
      }
      if (!V.verifyRazorpayWebhook(raw, sig)) {
        fail(res, 400, 'Webhook signature did not verify.', { code: 'bad_signature' }); return;
      }
      var eventId = (req.headers && req.headers['x-razorpay-event-id']) ||
        L.dedupeKey([body.event || '', JSON.stringify(body.payload || {})]);
      // Dedupe via existing workshop_webhook_events unique (provider,event_id).
      var ev = await L.sb('workshop_webhook_events?on_conflict=provider,provider_event_id', {
        method: 'POST', headers: { 'Prefer': 'resolution=ignore-duplicates,return=representation' },
        body: { provider: 'razorpay', provider_event_id: String(eventId),
          event_type: body.event || null, payload: body } });
      if (ev.ok && Array.isArray(ev.data) && !ev.data.length) {
        res.status(200).json({ ok: true, duplicate: true }); return;
      }
      var entity = body.payload && body.payload.payment && body.payload.payment.entity;
      if (body.event === 'payment.captured' && entity && entity.order_id) {
        var wRows = await rows('workshop_orders?razorpay_order_id=eq.' +
          L.enc(entity.order_id) + '&select=*&limit=1');
        if (wRows && wRows.length) await markPaid(wRows[0], entity.id, 'webhook');
      } else if (body.event === 'payment.failed' && entity && entity.order_id) {
        await L.sb('workshop_orders?razorpay_order_id=eq.' + L.enc(entity.order_id) +
          '&status=eq.created', { method: 'PATCH', headers: { 'Prefer': 'return=minimal' },
          body: { status: 'failed', updated_at: new Date().toISOString() } });
      } else if (body.event === 'refund.processed' || body.event === 'refund.created') {
        var refund = body.payload && body.payload.refund && body.payload.refund.entity;
        if (refund && refund.payment_id) {
          await L.sb('workshop_orders?razorpay_payment_id=eq.' + L.enc(refund.payment_id), {
            method: 'PATCH', headers: { 'Prefer': 'return=minimal' },
            body: { status: 'refunded', refund_id: refund.id,
              refunded_at: new Date().toISOString(), updated_at: new Date().toISOString() } });
        }
      }
      res.status(200).json({ ok: true }); return;
    }
    fail(res, 400, 'Unknown action.');
  } catch (e) {
    fail(res, 502, 'Payment request failed. Please retry.');
  }
}
module.exports = handler;
module.exports.config = { api: { bodyParser: false } };
