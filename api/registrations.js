// POST /workshop/api/registrations (also /workshop/api/enroll for compatibility)
// Server derives offering, fee and status. Retry key makes repeats idempotent.
var L = require('./_lib.js');

async function findBatch(batchId) {
  if (!batchId) return null;
  var r = await L.sb('workshop_batches?id=eq.' + L.enc(batchId) + '&select=*');
  if (!r.ok || !Array.isArray(r.data) || !r.data.length) return null;
  var batch = r.data[0];
  var c = await L.sb('workshop_registrations?batch_id=eq.' + L.enc(batchId) +
    '&status=eq.confirmed&archived=eq.false&select=id');
  batch.confirmed = c.ok && Array.isArray(c.data) ? c.data.length : 0;
  return batch;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ ok: false, message: 'Method not allowed' }); return; }
  if (!L.sbConfig()) {
    res.status(500).json({ ok: false, message: 'Registration is not connected yet. Please contact Vedant.' });
    return;
  }
  var body = req.body || {};
  if (L.clean(body.website, 200)) { res.status(200).json({ ok: true }); return; } // honeypot

  var fullName = L.clean(body.fullName || body.full_name, 90);
  var email = L.clean(body.email, 254).toLowerCase();
  var offering = L.resolveOffering(body.offering || body.workshop, body.level);
  var country = L.clean(body.country, 10);
  var timeZone = L.clean(body.time_zone, 80) || 'Asia/Kolkata';
  var batchId = L.clean(body.batch_id, 80) || null;
  var sessionId = L.clean(body.session_id, 120) || null;
  if (sessionId === 'wait') sessionId = null;
  var retryKey = L.clean(body.retry_key, 120) || null;
  var consentVersion = L.clean(body.consent_version, 40) || 'v1';
  var source = L.clean(body.source, 60) || 'workshop_enroll';
  var isTest = source === 'backend-test' || email === 'test@example.com';

  if (fullName.length < 2 || !L.isEmail(email) || body.consent !== true) {
    res.status(400).json({ ok: false, message: 'Please review your details and try again.' });
    return;
  }
  if (!offering) {
    res.status(400).json({ ok: false, code: 'offering_unavailable', message: 'That offering is unavailable. Please choose another offering — you have not been registered for anything else.' });
    return;
  }

  try {
    // Idempotent retry: same retry key returns the original receipt.
    if (retryKey) {
      var prior = await L.sb('workshop_registrations?retry_key=eq.' + L.enc(retryKey) +
        '&select=id,reference,status,workshop&limit=1');
      if (prior.ok && Array.isArray(prior.data) && prior.data.length) {
        res.status(200).json({ ok: true, duplicate: true, reference: prior.data[0].reference, status: prior.data[0].status });
        return;
      }
    }
    // One active entry per learner + offering (+batch): neutral receipt.
    var dupQ = 'workshop_registrations?email=eq.' + L.enc(email) +
      '&offering_id=eq.' + L.enc(offering.id) + '&archived=eq.false' +
      '&status=in.(requested,waitlisted,confirmed)&select=id,reference,status,batch_id&limit=5';
    var dup = await L.sb(dupQ);
    if (dup.ok && Array.isArray(dup.data)) {
      var same = dup.data.find(function (r) { return (r.batch_id || null) === batchId; });
      if (same) {
        res.status(200).json({ ok: true, duplicate: true, reference: same.reference, status: same.status });
        return;
      }
    }

    var batch = batchId ? await findBatch(batchId) : null;
    if (batchId && (!batch || batch.offering_id !== offering.id)) {
      res.status(400).json({ ok: false, code: 'batch_unavailable', message: 'That batch is no longer available. Please choose another date or join the waitlist.' });
      return;
    }
    var derived = L.deriveStatus(offering, batch);
    var fee = batch && batch.fee_override_minor !== null && batch.fee_override_minor !== undefined
      ? { fee_minor: batch.fee_override_minor, currency: batch.currency || 'INR', fee_state: 'fixed' }
      : L.feeFor(offering);
    var reference = L.makeReference();

    // Learner record (best effort; registration is the source of truth).
    var learnerId = null;
    var lr = await L.sb('workshop_learners?on_conflict=email', {
      method: 'POST',
      headers: { 'Prefer': 'resolution=merge-duplicates,return=representation' },
      body: { email: email, full_name: fullName, country: country || null, time_zone: timeZone }
    });
    if (lr.ok && Array.isArray(lr.data) && lr.data.length) learnerId = lr.data[0].id;

    var row = {
      full_name: fullName, email: email,
      workshop: offering.slug, offering_id: offering.id,
      level: offering.level || L.clean(body.level, 60) || null,
      country: country || null, time_zone: timeZone,
      session_id: sessionId, batch_id: batchId, learner_id: learnerId,
      consent: true, consent_version: consentVersion,
      status: derived.status, source: source,
      reference: reference, retry_key: retryKey,
      fee_minor: fee.fee_minor, currency: fee.currency, fee_state: fee.fee_state,
      test: isTest
    };
    var r = await L.sb('workshop_registrations', {
      method: 'POST', headers: { 'Prefer': 'return=representation' }, body: row
    });
    if (!r.ok) {
      // Pre-migration fallback: legacy columns only, so enrolment never breaks
      // before the backend-plan SQL has been run.
      var legacy = await L.sb('workshop_registrations', {
        method: 'POST', headers: { 'Prefer': 'return=minimal' },
        body: {
          full_name: fullName, email: email, workshop: offering.slug,
          level: row.level, country: row.country, time_zone: timeZone,
          session_id: sessionId, consent: true, status: derived.status,
          source: source
        }
      });
      if (!legacy.ok) {
        res.status(502).json({ ok: false, message: 'Unable to save your registration. Please retry or contact Vedant.' });
        return;
      }
      res.status(200).json({ ok: true, reference: reference, status: derived.status, legacy: true, test: isTest });
      return;
    }
    var saved = Array.isArray(r.data) && r.data.length ? r.data[0] : row;
    await L.statusEvent(saved.id, null, derived.status, 'learner', derived.reason);

    var feeText = fee.fee_minor ? ' Fee: ' + (fee.currency || 'INR') + ' ' + (fee.fee_minor / 100).toLocaleString('en-IN') + '.' : '';
    var nextStep = derived.status === 'waitlisted'
      ? 'You are on the waitlist. No seat is reserved and no payment is taken. We will email you when a date is published.'
      : 'Your request is received. We will email you once your seat is confirmed.';
    var mail = await L.queueEmail({
      unique_key: 'receipt:' + saved.id,
      template_key: derived.status === 'waitlisted' ? 'waitlist_receipt' : 'registration_receipt',
      to_email: email,
      subject: 'Unschool AI — ' + offering.title + ' (' + reference + ')',
      body_text: 'Hello ' + fullName + ',\n\nThank you for registering for ' + offering.title +
        (offering.level ? ' · ' + offering.level : '') + '.' + feeText +
        '\nReference: ' + reference + '\nStatus: ' + derived.status + '\n\n' + nextStep +
        '\n\nUnschool AI — Learn by doing. Build what matters.',
      registration_id: saved.id
    });
    res.status(200).json({
      ok: true, reference: reference, status: derived.status,
      offering: offering.id, test: isTest, email: mail.queued ? (mail.send || 'queued') : 'queue_unavailable'
    });
  } catch (e) {
    res.status(502).json({ ok: false, message: 'Unable to save your registration. Please retry or contact Vedant.' });
  }
};
