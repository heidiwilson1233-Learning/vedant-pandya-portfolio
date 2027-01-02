// /workshop/api/portal — learner portal, email magic link (no passwords).
// POST {action:'request-link', email}  always neutral response
// POST {action:'exchange', token}      -> {session} (token single-use, 30 min)
// POST {action:'me', session}          own registrations/dates/certs/subscriptions
// POST {action:'logout', session}
// Tokens and sessions are stored only as SHA-256 hashes. Join links are
// returned ONLY for confirmed registrations.
var L = require('./_lib.js');
var V = require('./_v2.js');

var SITE = process.env.SITE_ORIGIN || 'https://vedant-pandya-portfolio.vercel.app';
function fail(res, status, message, code) {
  res.status(status).json({ ok: false, message: message, code: code || undefined });
}
async function rows(path) {
  var r = await L.sb(path);
  return r.ok && Array.isArray(r.data) ? r.data : null;
}
async function sessionRow(session) {
  if (!session || typeof session !== 'string') return null;
  var r = await rows('workshop_learner_sessions?token_hash=eq.' +
    L.enc(L.hashToken(session)) + '&select=*&limit=1');
  if (!r || !r.length || !V.tokenUsable(r[0])) return null;
  return r[0];
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') { fail(res, 405, 'Method not allowed'); return; }
  if (!L.sbConfig()) { fail(res, 500, 'Learner portal is not connected yet.'); return; }
  var body = req.body || {};
  var action = L.clean(body.action, 40);
  try {
    if (action === 'request-link') {
      var email = L.clean(body.email, 254).toLowerCase();
      // Neutral response either way: never reveal whether the email exists.
      var neutral = { ok: true,
        message: 'If this email has a registration, a sign-in link is on its way. It works once and expires in 30 minutes.' };
      if (!L.isEmail(email)) { res.status(200).json(neutral); return; }
      var regs = await rows('workshop_registrations?email=eq.' + L.enc(email) +
        '&archived=eq.false&select=id&limit=1');
      var subs = regs && regs.length ? regs
        : await rows('workshop_book_subscriptions?email=eq.' + L.enc(email) + '&select=id&limit=1');
      if (!subs || !subs.length) { res.status(200).json(neutral); return; }
      var token = V.makeToken();
      var ins = await L.sb('workshop_learner_tokens', { method: 'POST',
        headers: { 'Prefer': 'return=representation' },
        body: { email: email, token_hash: L.hashToken(token),
          expires_at: V.tokenExpiry(30) } });
      if (ins.ok && Array.isArray(ins.data) && ins.data.length) {
        await L.queueEmail({ unique_key: 'portal-link:' + ins.data[0].id,
          template_key: 'portal_magic_link', to_email: email,
          subject: 'Unschool AI — your learner portal sign-in link',
          body_text: 'Hello,\n\nOpen your learner portal (link works once, expires in 30 minutes):\n' +
            SITE + '/workshop/portal/?token=' + token +
            '\n\nIf you did not ask for this, ignore this email.\n\nUnschool AI' });
      }
      res.status(200).json(neutral); return;
    }
    if (action === 'exchange') {
      var given = L.clean(body.token, 200);
      if (!given) { fail(res, 400, 'Sign-in link is invalid or expired. Request a new one.', 'bad_token'); return; }
      var tRows = await rows('workshop_learner_tokens?token_hash=eq.' +
        L.enc(L.hashToken(given)) + '&select=*&limit=1');
      var t = tRows && tRows.length ? tRows[0] : null;
      if (!t || !V.tokenUsable(t)) {
        fail(res, 400, 'Sign-in link is invalid, used, or expired. Request a new one.', 'bad_token'); return;
      }
      // Single use: claim it atomically before issuing the session.
      var claim = await L.sb('workshop_learner_tokens?id=eq.' + L.enc(t.id) + '&used_at=is.null', {
        method: 'PATCH', headers: { 'Prefer': 'return=representation' },
        body: { used_at: new Date().toISOString() } });
      if (!claim.ok || !Array.isArray(claim.data) || !claim.data.length) {
        fail(res, 400, 'Sign-in link was already used. Request a new one.', 'bad_token'); return;
      }
      var session = V.makeToken();
      var sIns = await L.sb('workshop_learner_sessions', { method: 'POST',
        headers: { 'Prefer': 'return=representation' },
        body: { email: t.email, token_hash: L.hashToken(session),
          expires_at: V.tokenExpiry(60 * 24 * 7) } }); // 7 days
      if (!sIns.ok) { fail(res, 502, 'Could not start your session. Request a new link.'); return; }
      res.status(200).json({ ok: true, session: session, email: t.email }); return;
    }
    if (action === 'logout') {
      var sRow = await sessionRow(L.clean(body.session, 200));
      if (sRow) {
        await L.sb('workshop_learner_sessions?id=eq.' + L.enc(sRow.id), { method: 'PATCH',
          headers: { 'Prefer': 'return=minimal' },
          body: { revoked_at: new Date().toISOString() } });
      }
      res.status(200).json({ ok: true }); return;
    }
    if (action === 'me') {
      var sess = await sessionRow(L.clean(body.session, 200));
      if (!sess) { fail(res, 401, 'Session expired. Request a new sign-in link.', 'no_session'); return; }
      var email2 = sess.email;
      var myRegs = await rows('workshop_registrations?email=eq.' + L.enc(email2) +
        '&archived=eq.false&select=id,reference,offering_id,workshop,level,status,batch_id,fee_minor,currency,fee_state,created_at&order=created_at.desc&limit=100') || [];
      var batchIds = [];
      myRegs.forEach(function (r) { if (r.batch_id && batchIds.indexOf(r.batch_id) < 0) batchIds.push(r.batch_id); });
      var batches = batchIds.length
        ? await rows('workshop_batches?id=in.(' + batchIds.map(L.enc).join(',') + ')&select=id,name,offering_id,state,join_url,delivery_method,time_zone') || []
        : [];
      var meetings = batchIds.length
        ? await rows('workshop_sessions?batch_id=in.(' + batchIds.map(L.enc).join(',') +
            ')&state=in.(published,rescheduled)&select=id,batch_id,title,starts_at,duration_minutes,time_zone,state,join_url&order=starts_at.asc&limit=200') || []
        : [];
      var regIds = myRegs.map(function (r) { return r.id; });
      var attendance = regIds.length
        ? await rows('workshop_attendance?registration_id=in.(' + regIds.map(L.enc).join(',') + ')&select=registration_id,session_id,mark') || []
        : [];
      var certificates = await rows('workshop_certificates?learner_email=eq.' + L.enc(email2) +
        '&select=certificate_number,verification_code,offering_title,level,hours,status,issued_at&order=issued_at.desc') || [];
      var subscriptions = await rows('workshop_book_subscriptions?email=eq.' + L.enc(email2) +
        '&select=book_slug,created_at,withdrawn_at&order=created_at.desc') || [];
      var orders = regIds.length
        ? await rows('workshop_orders?registration_id=in.(' + regIds.map(L.enc).join(',') +
            ')&select=registration_id,amount_minor,currency,status,paid_at,created_at&order=created_at.desc') || []
        : [];
      var registrations = myRegs.map(function (r) {
        var batch = batches.find(function (b) { return b.id === r.batch_id; }) || null;
        var confirmed = r.status === 'confirmed';
        return {
          id: r.id, reference: r.reference, offering_id: r.offering_id || r.workshop,
          level: r.level, status: r.status, fee_minor: r.fee_minor,
          currency: r.currency, fee_state: r.fee_state, created_at: r.created_at,
          batch: batch ? { id: batch.id, name: batch.name, state: batch.state,
            delivery_method: batch.delivery_method, time_zone: batch.time_zone,
            // Join link ONLY for a confirmed seat.
            join_url: confirmed ? (batch.join_url || null) : null } : null,
          meetings: meetings.filter(function (m) { return m.batch_id === r.batch_id; })
            .map(function (m) {
              return { id: m.id, title: m.title, starts_at: m.starts_at,
                duration_minutes: m.duration_minutes, time_zone: m.time_zone,
                state: m.state, join_url: confirmed ? (m.join_url || null) : null };
            }),
          attendance: attendance.filter(function (a) { return a.registration_id === r.id; }),
          payments: orders.filter(function (o) { return o.registration_id === r.id; })
        };
      });
      res.status(200).json({ ok: true, email: email2, registrations: registrations,
        certificates: certificates, subscriptions: subscriptions }); return;
    }
    fail(res, 400, 'Unknown action.');
  } catch (e) {
    fail(res, 502, 'Learner portal request failed. Please retry.');
  }
};
