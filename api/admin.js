// POST /workshop/api/admin — Unschool AI admin workspace API.
// Auth: owner via ADMIN_PASSWORD env; named staff via workshop_staff_roles
// (email + scrypt password hash + role). Role checked on every action.
var crypto = require('crypto');
var L = require('./_lib.js');

function pwOk(given, expected) {
  if (!given || !expected) return false;
  var a = crypto.createHash('sha256').update(given).digest();
  var b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}
function hashPassword(pw) {
  var salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
}
function verifyPassword(pw, stored) {
  if (!pw || !stored || stored.indexOf(':') < 0) return false;
  var parts = stored.split(':');
  var hash = crypto.scryptSync(pw, parts[0], 64);
  var expected = Buffer.from(parts[1], 'hex');
  return hash.length === expected.length && crypto.timingSafeEqual(hash, expected);
}
var PERMS = {
  owner: ['*'],
  operations: ['dashboard', 'registrations', 'batches', 'attendance', 'communication', 'catalogue_read', 'library', 'reports', 'export', 'certificates'],
  instructor: ['dashboard', 'attendance', 'roster'],
  editor: ['dashboard', 'catalogue', 'library', 'website'],
  analyst: ['dashboard', 'reports']
};
function allowed(role, perm) {
  var list = PERMS[role] || [];
  return list.indexOf('*') >= 0 || list.indexOf(perm) >= 0;
}
async function authenticate(body) {
  var email = L.clean(body.email, 254).toLowerCase();
  var password = L.clean(body.password, 200);
  if (!password) return null;
  if (!email || email === 'owner') {
    return process.env.ADMIN_PASSWORD && pwOk(password, process.env.ADMIN_PASSWORD)
      ? { actor: 'owner', role: 'owner' } : null;
  }
  var r = await L.sb('workshop_staff_roles?email=eq.' + L.enc(email) + '&active=eq.true&select=*&limit=1');
  if (r.ok && Array.isArray(r.data) && r.data.length && verifyPassword(password, r.data[0].password_hash)) {
    return { actor: email, role: r.data[0].role };
  }
  return null;
}
function fail(res, status, message, code) {
  res.status(status).json({ ok: false, message: message, code: code || undefined });
}
async function rows(path) {
  var r = await L.sb(path);
  return r.ok && Array.isArray(r.data) ? r.data : null;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') { fail(res, 405, 'Method not allowed'); return; }
  if (!process.env.ADMIN_PASSWORD) { fail(res, 500, 'Admin password is not set in Vercel yet (ADMIN_PASSWORD).'); return; }
  if (!L.sbConfig()) { fail(res, 500, 'Supabase is not connected yet.'); return; }
  var body = req.body || {};
  var auth = await authenticate(body);
  if (!auth) {
    await new Promise(function (r) { setTimeout(r, 600); });
    fail(res, 401, 'Wrong admin credentials.'); return;
  }
  var action = L.clean(body.action, 60) || 'dashboard';
  var actor = auth.actor, role = auth.role;
  function need(perm) {
    if (allowed(role, perm)) return true;
    fail(res, 403, 'Your role (' + role + ') cannot do this.'); return false;
  }
  try {
    if (action === 'login') { res.status(200).json({ ok: true, role: role, actor: actor }); return; }
    if (action === 'dashboard' || action === 'list') {
      if (!need('dashboard')) return;
      var regs = await rows('workshop_registrations?select=*&order=created_at.desc&limit=1000') || [];
      var sessions = await rows('workshop_sessions?select=*&order=starts_at.asc&limit=500') || [];
      var batches = await rows('workshop_batches?select=*&order=created_at.desc&limit=200') || [];
      var outbox = await rows('workshop_outbox?select=id,status,template_key,to_email,created_at,last_error&order=created_at.desc&limit=200') || [];
      var operational = regs.filter(function (r) { return !r.test && !r.archived; });
      var queue = [];
      operational.filter(function (r) { return r.status === 'requested'; })
        .sort(function (a, b) { return new Date(a.created_at) - new Date(b.created_at); })
        .slice(0, 10).forEach(function (r) {
          queue.push({ type: 'unanswered_request', label: r.full_name + ' — ' + (r.offering_id || r.workshop), reference: r.reference, id: r.id, since: r.created_at, owner: r.owner || null });
        });
      outbox.filter(function (m) { return ['failed', 'bounced', 'no_sender'].indexOf(m.status) >= 0; })
        .slice(0, 10).forEach(function (m) {
          queue.push({ type: 'email_' + m.status, label: m.template_key + ' → ' + m.to_email, id: m.id, since: m.created_at, detail: m.last_error });
        });
      batches.filter(function (b) { return b.state === 'published' && !b.join_url; }).forEach(function (b) {
        queue.push({ type: 'batch_no_join_link', label: b.name + ' has no private join link', id: b.id, since: b.created_at });
      });
      res.status(200).json({ ok: true, role: role, actor: actor,
        registrations: action === 'list' ? regs : undefined, sessions: sessions, batches: batches,
        counts: { total: operational.length,
          requested: operational.filter(function (r) { return r.status === 'requested'; }).length,
          waitlisted: operational.filter(function (r) { return r.status === 'waitlisted'; }).length,
          confirmed: operational.filter(function (r) { return r.status === 'confirmed'; }).length,
          published_sessions: sessions.filter(function (s) { return s.state === 'published' && new Date(s.starts_at) > new Date(); }).length,
          test_entries: regs.filter(function (r) { return r.test; }).length },
        work_queue: queue, email_provider: L.emailProvider(), email_configured: L.senderConfigured() });
      return;
    }
    if (action === 'system_status') {
      if (!need('dashboard')) return;
      var tables = ['workshop_offerings', 'workshop_batches', 'workshop_outbox', 'workshop_certificates', 'workshop_staff_roles'];
      var checks = {};
      for (var ti = 0; ti < tables.length; ti++) {
        var tr = await L.sb(tables[ti] + '?select=id&limit=1');
        checks[tables[ti]] = tr.ok;
      }
      res.status(200).json({ ok: true, tables: checks,
        env: { ADMIN_PASSWORD: !!process.env.ADMIN_PASSWORD, SUPABASE: !!L.sbConfig(),
          email_provider: L.emailProvider(), EMAIL_FROM: !!process.env.EMAIL_FROM,
          webhook_secret: !!process.env.RESEND_WEBHOOK_SECRET } }); return;
    }
    if (action === 'registrations_list') {
      if (!need('registrations')) return;
      var page = Math.max(1, parseInt(body.page, 10) || 1);
      var pageSize = Math.min(100, Math.max(5, parseInt(body.page_size, 10) || 25));
      var q = 'workshop_registrations?select=*&order=created_at.desc';
      if (body.status) q += '&status=eq.' + L.enc(L.clean(body.status, 30));
      if (body.offering_id) q += '&offering_id=eq.' + L.enc(L.clean(body.offering_id, 120));
      if (body.source) q += '&source=eq.' + L.enc(L.clean(body.source, 60));
      if (body.owner) q += '&owner=eq.' + L.enc(L.clean(body.owner, 120));
      q += '&archived=eq.' + (body.archived ? 'true' : 'false');
      if (!body.include_test) q += '&test=eq.false';
      if (body.search) {
        var term = L.clean(body.search, 80).replace(/[%_(),]/g, '');
        q += '&or=(full_name.ilike.*' + L.enc(term) + '*,email.ilike.*' + L.enc(term) + '*,reference.ilike.*' + L.enc(term) + '*)';
      }
      var all = await rows(q + '&limit=1000');
      if (all === null) all = await rows('workshop_registrations?select=*&order=created_at.desc&limit=1000') || [];
      res.status(200).json({ ok: true, total: all.length, page: page, page_size: pageSize,
        registrations: all.slice((page - 1) * pageSize, page * pageSize) }); return;
    }
    if (action === 'registration_detail') {
      if (!need('registrations')) return;
      var det = await rows('workshop_registrations?id=eq.' + L.enc(L.clean(body.id, 80)) + '&select=*&limit=1');
      if (!det || !det.length) { fail(res, 404, 'Registration not found.'); return; }
      res.status(200).json({ ok: true, registration: det[0],
        events: await rows('workshop_status_events?registration_id=eq.' + L.enc(body.id) + '&select=*&order=created_at.asc') || [],
        emails: await rows('workshop_outbox?registration_id=eq.' + L.enc(body.id) + '&select=id,template_key,status,to_email,created_at,last_error&order=created_at.desc') || [],
        certificates: await rows('workshop_certificates?registration_id=eq.' + L.enc(body.id) + '&select=*&order=issued_at.desc') || [],
        learner_history: await rows('workshop_registrations?email=eq.' + L.enc(det[0].email) + '&select=id,reference,offering_id,workshop,status,created_at&order=created_at.desc') || [] });
      return;
    }
    if (action === 'registration_create') {
      if (!need('registrations')) return;
      var offering = L.resolveOffering(body.offering_id, body.level);
      if (!offering || !L.isEmail(L.clean(body.email, 254)) || L.clean(body.full_name, 90).length < 2) {
        fail(res, 400, 'Check name, email and offering.'); return;
      }
      var fee = L.feeFor(offering);
      var created = await L.sb('workshop_registrations', { method: 'POST', headers: { 'Prefer': 'return=representation' },
        body: { full_name: L.clean(body.full_name, 90), email: L.clean(body.email, 254).toLowerCase(),
          workshop: offering.slug, offering_id: offering.id, level: offering.level || null,
          batch_id: L.clean(body.batch_id, 80) || null, consent: true, consent_version: 'staff',
          status: L.clean(body.status, 30) || 'waitlisted', source: 'admin_manual',
          reference: L.makeReference(), fee_minor: fee.fee_minor, currency: fee.currency,
          fee_state: fee.fee_state, test: !!body.test, owner: actor } });
      if (!created.ok) { fail(res, 502, 'Unable to save registration.'); return; }
      await L.audit(actor, 'registration_create', 'registration', created.data[0].id, { offering: offering.id });
      res.status(200).json({ ok: true, registration: created.data[0] }); return;
    }
    if (action === 'registration_action' || action === 'update_status' || action === 'delete_registration') {
      if (!need('registrations')) return;
      var id = L.clean(body.id, 80);
      var op = action === 'delete_registration' ? 'archive'
        : action === 'update_status' ? 'set_status' : L.clean(body.op, 40);
      var cur = await rows('workshop_registrations?id=eq.' + L.enc(id) + '&select=*&limit=1');
      if (!cur || !cur.length) { fail(res, 404, 'Registration not found.'); return; }
      var reg = cur[0];
      if (body.version !== undefined && Number(body.version) !== Number(reg.version || 1)) {
        fail(res, 409, 'This record changed since you opened it. Reload and retry.', 'version_conflict'); return;
      }
      var reason = L.clean(body.reason, 300) || null;
      async function patchReg(patch) {
        patch.version = (reg.version || 1) + 1;
        var r = await L.sb('workshop_registrations?id=eq.' + L.enc(id) + '&version=eq.' + (reg.version || 1),
          { method: 'PATCH', headers: { 'Prefer': 'return=representation' }, body: patch });
        return r.ok && Array.isArray(r.data) && r.data.length ? r.data[0] : null;
      }
      async function batchFull(batchId) {
        if (!batchId) return false;
        var b = await rows('workshop_batches?id=eq.' + L.enc(batchId) + '&select=*&limit=1');
        if (!b || !b.length || b[0].capacity === null) return false;
        var conf = await rows('workshop_registrations?batch_id=eq.' + L.enc(batchId) + '&status=eq.confirmed&archived=eq.false&select=id') || [];
        return conf.length >= b[0].capacity;
      }
      if (op === 'confirm' || (op === 'set_status' && body.status === 'confirmed')) {
        var rpc = await L.sb('rpc/confirm_registration', { method: 'POST',
          body: { p_registration_id: id, p_expected_version: reg.version || 1, p_actor: actor } });
        if (!rpc.ok) {
          if (await batchFull(reg.batch_id)) { fail(res, 409, 'This batch is full. The request stays as-is; offer the waitlist.', 'batch_full'); return; }
          if (!(await patchReg({ status: 'confirmed' }))) { fail(res, 409, 'Record changed. Reload and retry.', 'version_conflict'); return; }
        }
        await L.statusEvent(id, reg.status, 'confirmed', actor, reason);
        var batchRow = reg.batch_id ? await rows('workshop_batches?id=eq.' + L.enc(reg.batch_id) + '&select=*&limit=1') : null;
        var joinLine = batchRow && batchRow.length && batchRow[0].join_url
          ? '\nJoining link: ' + batchRow[0].join_url : '\nJoining details will follow before the session.';
        var mail = await L.queueEmail({ unique_key: 'confirmed:' + id + ':' + (reg.batch_id || 'none'),
          template_key: 'seat_confirmed', to_email: reg.email, registration_id: id,
          subject: 'Unschool AI — seat confirmed (' + (reg.reference || '') + ')',
          body_text: 'Hello ' + reg.full_name + ',\n\nYour seat is confirmed for ' +
            (reg.offering_id || reg.workshop) + '. Reference: ' + (reg.reference || '') + '.' + joinLine + '\n\nUnschool AI' });
        await L.audit(actor, 'registration_confirm', 'registration', id, { email: mail.send || 'queued' });
        res.status(200).json({ ok: true, status: 'confirmed', email: mail.send || 'queued' }); return;
      }
      if (op === 'transfer') {
        var dest = L.clean(body.batch_id, 80);
        if (!dest) { fail(res, 400, 'Choose a destination batch.'); return; }
        if (await batchFull(dest)) { fail(res, 409, 'Destination batch is full. Original seat kept.', 'batch_full'); return; }
        if (!(await patchReg({ batch_id: dest }))) { fail(res, 409, 'Record changed. Reload and retry.', 'version_conflict'); return; }
        await L.statusEvent(id, reg.status, reg.status, actor, 'transfer:' + dest + (reason ? ' ' + reason : ''));
        await L.audit(actor, 'registration_transfer', 'registration', id, { to_batch: dest });
        res.status(200).json({ ok: true }); return;
      }
      if (op === 'archive' || op === 'restore') {
        if (!(await patchReg({ archived: op === 'archive' }))) { fail(res, 409, 'Record changed. Reload and retry.', 'version_conflict'); return; }
        await L.audit(actor, 'registration_' + op, 'registration', id, { reason: reason });
        res.status(200).json({ ok: true, archived: op === 'archive' }); return;
      }
      if (op === 'note' || op === 'assign_owner' || op === 'correct' || op === 'contacted') {
        var patch = {};
        if (op === 'note') patch.notes = L.clean(body.notes, 2000);
        if (op === 'assign_owner') patch.owner = L.clean(body.owner, 120) || null;
        if (op === 'correct') {
          if (body.full_name) patch.full_name = L.clean(body.full_name, 90);
          if (body.email && L.isEmail(L.clean(body.email, 254))) patch.email = L.clean(body.email, 254).toLowerCase();
          if (body.country) patch.country = L.clean(body.country, 10);
          if (body.time_zone) patch.time_zone = L.clean(body.time_zone, 80);
        }
        if (op === 'contacted') patch.last_contact_at = new Date().toISOString();
        var savedPatch = await patchReg(patch);
        if (!savedPatch) { fail(res, 409, 'Record changed. Reload and retry.', 'version_conflict'); return; }
        await L.statusEvent(id, reg.status, reg.status, actor, op + (reason ? ': ' + reason : ''));
        res.status(200).json({ ok: true, registration: savedPatch }); return;
      }
      if (op === 'set_status' || op === 'cancel' || op === 'waitlist' || op === 'request') {
        var to = op === 'cancel' ? 'cancelled' : op === 'waitlist' ? 'waitlisted'
          : op === 'request' ? 'requested' : L.clean(body.status, 30);
        if (to === 'contacted') {
          await patchReg({ last_contact_at: new Date().toISOString() });
          await L.statusEvent(id, reg.status, reg.status, actor, 'contacted');
          res.status(200).json({ ok: true, status: reg.status }); return;
        }
        if (!L.canTransition(reg.status, to)) { fail(res, 400, 'Cannot move from ' + reg.status + ' to ' + to + '.'); return; }
        if (!(await patchReg({ status: to }))) { fail(res, 409, 'Record changed. Reload and retry.', 'version_conflict'); return; }
        await L.statusEvent(id, reg.status, to, actor, reason);
        if (to === 'cancelled') {
          await L.queueEmail({ unique_key: 'cancelled:' + id + ':' + Date.now(), template_key: 'registration_cancelled',
            to_email: reg.email, registration_id: id,
            subject: 'Unschool AI — registration cancelled (' + (reg.reference || '') + ')',
            body_text: 'Hello ' + reg.full_name + ',\n\nYour registration ' + (reg.reference || '') +
              ' is cancelled and any seat is released. You can request another date on the enroll page.\n\nUnschool AI' });
        }
        await L.audit(actor, 'registration_status', 'registration', id, { from: reg.status, to: to });
        res.status(200).json({ ok: true, status: to }); return;
      }
      fail(res, 400, 'Unknown registration action.'); return;
    }
    if (action === 'learners_list') {
      if (!need('registrations')) return;
      var learners = await rows('workshop_learners?select=*&order=created_at.desc&limit=500');
      if (learners === null) {
        var allRegs = await rows('workshop_registrations?select=full_name,email,country,time_zone,created_at&order=created_at.desc&limit=1000') || [];
        var seen = {}; learners = [];
        allRegs.forEach(function (r) { if (!seen[r.email]) { seen[r.email] = 1; learners.push(r); } });
      }
      res.status(200).json({ ok: true, learners: learners }); return;
    }
    if (action === 'export_csv') {
      if (!need('export')) return;
      var exp = await rows('workshop_registrations?archived=eq.false&test=eq.false&select=reference,full_name,email,offering_id,workshop,level,status,batch_id,country,time_zone,source,created_at&order=created_at.desc&limit=2000') || [];
      var cols = ['reference', 'full_name', 'email', 'offering_id', 'workshop', 'level', 'status', 'batch_id', 'country', 'time_zone', 'source', 'created_at'];
      var csv = cols.join(',') + '\n' + exp.map(function (r) {
        return cols.map(function (c) { return L.csvCell(r[c]); }).join(',');
      }).join('\n');
      await L.audit(actor, 'export_csv', 'registrations', null, { rows: exp.length });
      res.status(200).json({ ok: true, rows: exp.length, csv: csv }); return;
    }
    if (action === 'batches_list') {
      if (!need('batches')) return;
      res.status(200).json({ ok: true,
        batches: await rows('workshop_batches?select=*&order=created_at.desc&limit=200') || [],
        sessions: await rows('workshop_sessions?select=*&order=starts_at.asc&limit=500') || [] }); return;
    }
    if (action === 'batch_save' || action === 'create_session') {
      if (!need('batches')) return;
      var off = L.resolveOffering(body.offering_id || body.workshop, body.level);
      if (!off) { fail(res, 400, 'Choose an offering from the catalogue.'); return; }
      var capacity = parseInt(body.capacity, 10);
      if (isNaN(capacity) || capacity < 1 || capacity > 10000) { fail(res, 400, 'Capacity must be at least 1.'); return; }
      var startsAt = L.clean(body.starts_at, 60);
      var deadline = L.clean(body.booking_deadline, 60) || null;
      if (startsAt && isNaN(Date.parse(startsAt))) { fail(res, 400, 'Invalid start date/time.'); return; }
      if (deadline && startsAt && Date.parse(deadline) > Date.parse(startsAt)) {
        fail(res, 400, 'Booking deadline cannot be after the first meeting.'); return;
      }
      var batchId = L.clean(body.id, 80) || ('batch-' + off.id + '-' + Date.now().toString(36));
      var batchRow2 = { id: batchId, offering_id: off.id,
        name: L.clean(body.name || body.title, 160) || (off.title + ' batch'),
        capacity: capacity, booking_deadline: deadline ? new Date(deadline).toISOString() : null,
        instructor_id: L.clean(body.instructor_id, 80) || null,
        join_url: L.clean(body.join_url, 500) || null,
        delivery_method: L.clean(body.delivery_method, 60) || null,
        fee_override_minor: body.fee_override === '' || body.fee_override === undefined || body.fee_override === null
          ? null : Math.round(parseFloat(body.fee_override) * 100),
        currency: 'INR', time_zone: L.clean(body.time_zone, 60) || 'Asia/Kolkata',
        state: ['draft', 'published', 'closed', 'cancelled'].indexOf(body.state) >= 0 ? body.state : 'draft' };
      var br = await L.sb('workshop_batches?on_conflict=id', { method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=representation' }, body: batchRow2 });
      if (!br.ok) { fail(res, 502, 'Unable to save batch. Has the backend-plan SQL been run?'); return; }
      var sessionIds = [];
      var meetings = Array.isArray(body.meetings) && body.meetings.length ? body.meetings
        : (startsAt ? [{ starts_at: startsAt, duration_minutes: body.duration_minutes, title: body.title }] : []);
      for (var mi = 0; mi < meetings.length; mi++) {
        var m = meetings[mi];
        if (isNaN(Date.parse(m.starts_at))) continue;
        var sid = batchId + '-m' + (mi + 1);
        var sr = await L.sb('workshop_sessions?on_conflict=id', { method: 'POST',
          headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
          body: { id: sid, batch_id: batchId, workshop: off.slug, offering_id: off.id,
            level: off.level || null, title: L.clean(m.title, 160) || batchRow2.name,
            starts_at: new Date(m.starts_at).toISOString(), time_zone: batchRow2.time_zone,
            duration_minutes: Math.min(600, Math.max(15, parseInt(m.duration_minutes, 10) || 120)),
            state: batchRow2.state === 'published' ? 'published' : 'draft', revision: String(Date.now()) } });
        if (sr.ok) sessionIds.push(sid);
      }
      await L.audit(actor, 'batch_save', 'batch', batchId, { state: batchRow2.state, meetings: sessionIds.length });
      res.status(200).json({ ok: true, batch: br.data[0], session_ids: sessionIds }); return;
    }
    if (action === 'batch_state') {
      if (!need('batches')) return;
      var bid = L.clean(body.id, 80), state = L.clean(body.state, 20);
      if (['draft', 'published', 'closed', 'cancelled'].indexOf(state) < 0) { fail(res, 400, 'Invalid batch state.'); return; }
      var updB = await L.sb('workshop_batches?id=eq.' + L.enc(bid), { method: 'PATCH',
        headers: { 'Prefer': 'return=representation' }, body: { state: state } });
      if (!updB.ok || !updB.data.length) { fail(res, 404, 'Batch not found.'); return; }
      await L.sb('workshop_sessions?batch_id=eq.' + L.enc(bid), { method: 'PATCH',
        headers: { 'Prefer': 'return=minimal' },
        body: { state: state === 'published' ? 'published' : state === 'cancelled' ? 'cancelled' : 'draft', revision: String(Date.now()) } });
      await L.audit(actor, 'batch_' + state, 'batch', bid, null);
      res.status(200).json({ ok: true, batch: updB.data[0] }); return;
    }
    if (action === 'invitations_preview' || action === 'invitations_send') {
      if (!need('batches')) return;
      var ib = L.clean(body.batch_id, 80);
      var batch3 = await rows('workshop_batches?id=eq.' + L.enc(ib) + '&select=*&limit=1');
      if (!batch3 || !batch3.length) { fail(res, 404, 'Batch not found.'); return; }
      var eligible = await rows('workshop_registrations?offering_id=eq.' + L.enc(batch3[0].offering_id) +
        '&status=eq.waitlisted&archived=eq.false&test=eq.false&select=id,full_name,email,reference,created_at&order=created_at.asc&limit=200') || [];
      if (action === 'invitations_preview') {
        res.status(200).json({ ok: true, batch: batch3[0], eligible: eligible, send_enabled: batch3[0].state === 'published' }); return;
      }
      if (batch3[0].state !== 'published') { fail(res, 400, 'Publish the batch before sending invitations.'); return; }
      var ids = Array.isArray(body.registration_ids) && body.registration_ids.length
        ? body.registration_ids : eligible.map(function (r) { return r.id; });
      var expiryDays = Math.min(30, Math.max(1, parseInt(body.expiry_days, 10) || 3));
      var sentCount = 0;
      for (var ii = 0; ii < ids.length; ii++) {
        var target = eligible.find(function (r) { return r.id === ids[ii]; });
        if (!target) continue;
        var token = crypto.randomBytes(24).toString('hex');
        var invR = await L.sb('workshop_invitations', { method: 'POST', headers: { 'Prefer': 'return=representation' },
          body: { registration_id: target.id, batch_id: ib, token_hash: L.hashToken(token),
            expires_at: new Date(Date.now() + expiryDays * 864e5).toISOString(), sent_by: actor } });
        if (!invR.ok) continue;
        await L.queueEmail({ unique_key: 'invitation:' + invR.data[0].id, template_key: 'waitlist_invitation',
          to_email: target.email, registration_id: target.id,
          subject: 'Unschool AI — a place may be available: ' + batch3[0].name,
          body_text: 'Hello ' + target.full_name + ',\n\nA batch is now published: ' + batch3[0].name +
            '. This is an invitation to request a place; no seat is reserved until staff confirm.\n' +
            'Respond within ' + expiryDays + ' days: https://vedant-pandya-portfolio.vercel.app/workshop/invite/?token=' + token +
            '\n\nUnschool AI' });
        sentCount++;
      }
      await L.audit(actor, 'invitations_send', 'batch', ib, { count: sentCount });
      res.status(200).json({ ok: true, invited: sentCount, email_configured: L.senderConfigured() }); return;
    }
    if (action === 'catalogue_list') {
      if (!allowed(role, 'catalogue_read') && !allowed(role, 'catalogue')) { fail(res, 403, 'Your role cannot do this.'); return; }
      var offs = await rows('workshop_offerings?select=*&order=display_order.asc,title.asc&limit=200');
      res.status(200).json({ ok: true, source: offs ? 'database' : 'embedded', offerings: offs || L.CATALOG }); return;
    }
    if (action === 'offering_save' || action === 'offering_publish' || action === 'offering_archive' || action === 'offering_restore') {
      if (!need('catalogue')) return;
      if (action === 'offering_save') {
        var oid = L.clean(body.id, 120).toLowerCase();
        if (!L.slugOk(oid) || !L.clean(body.title, 160)) { fail(res, 400, 'Offering ID (slug) and title are required.'); return; }
        var draft = { id: oid, slug: L.clean(body.slug, 120) || oid, kind: L.clean(body.kind, 30) || 'course',
          title: L.clean(body.title, 160), level: L.clean(body.level, 60) || null,
          topic: L.clean(body.topic, 80) || null,
          hours: body.hours === '' ? null : parseFloat(body.hours) || null,
          fee_minor: body.fee === '' || body.fee === undefined ? null : Math.round(parseFloat(body.fee) * 100),
          currency: 'INR', fee_state: body.fee === '' || body.fee === undefined ? 'announced_later' : 'fixed',
          enrolment_mode: L.clean(body.enrolment_mode, 30) || 'waitlist',
          visibility: 'draft', description: L.clean(body.description, 4000) || null,
          display_order: parseInt(body.display_order, 10) || 0, archived: false };
        var rev = await L.sb('workshop_offering_revisions', { method: 'POST', headers: { 'Prefer': 'return=representation' },
          body: { offering_id: oid, snapshot: draft, state: 'draft', created_by: actor } });
        var up = await L.sb('workshop_offerings?on_conflict=id', { method: 'POST',
          headers: { 'Prefer': 'resolution=merge-duplicates,return=representation' }, body: draft });
        if (!up.ok) { fail(res, 502, 'Unable to save offering draft.'); return; }
        await L.audit(actor, 'offering_draft', 'offering', oid, null);
        res.status(200).json({ ok: true, offering: up.data[0], revision_saved: rev.ok }); return;
      }
      var targetId = L.clean(body.id, 120);
      if (action === 'offering_publish' && role === 'editor') {
        fail(res, 403, 'Editors prepare drafts; publishing needs owner/operations grant.'); return;
      }
      var patchOff = action === 'offering_publish' ? { visibility: L.clean(body.visibility, 20) || 'public', archived: false }
        : action === 'offering_archive' ? { archived: true, visibility: 'draft' } : { archived: false };
      var pr = await L.sb('workshop_offerings?id=eq.' + L.enc(targetId), { method: 'PATCH',
        headers: { 'Prefer': 'return=representation' }, body: patchOff });
      if (!pr.ok || !pr.data.length) { fail(res, 404, 'Offering not found.'); return; }
      await L.sb('workshop_offering_revisions', { method: 'POST', headers: { 'Prefer': 'return=minimal' },
        body: { offering_id: targetId, snapshot: pr.data[0], state: action.replace('offering_', ''), created_by: actor } });
      await L.audit(actor, action, 'offering', targetId, patchOff);
      res.status(200).json({ ok: true, offering: pr.data[0] }); return;
    }
    if (action === 'offering_revisions') {
      if (!need('catalogue')) return;
      res.status(200).json({ ok: true, revisions: await rows('workshop_offering_revisions?offering_id=eq.' + L.enc(L.clean(body.id, 120)) + '&select=id,state,created_by,created_at&order=created_at.desc&limit=50') || [] }); return;
    }
    if (action === 'instructors_list' || action === 'instructor_save') {
      if (!need('catalogue')) return;
      if (action === 'instructors_list') {
        res.status(200).json({ ok: true, instructors: await rows('workshop_instructors?select=*&order=name.asc') || [] }); return;
      }
      var ins = await L.sb('workshop_instructors?on_conflict=id', { method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=representation' },
        body: { id: L.clean(body.id, 80) || ('instructor-' + Date.now().toString(36)),
          name: L.clean(body.name, 120), bio: L.clean(body.bio, 2000) || null,
          email: L.clean(body.email, 254) || null, active: body.active !== false } });
      if (!ins.ok) { fail(res, 502, 'Unable to save instructor.'); return; }
      res.status(200).json({ ok: true, instructor: ins.data[0] }); return;
    }
    if (action === 'books_list' || action === 'book_save' || action === 'notify_list') {
      if (!need('library')) return;
      if (action === 'books_list') {
        res.status(200).json({ ok: true, books: await rows('workshop_books?select=*&order=title.asc') || [] }); return;
      }
      if (action === 'notify_list') {
        res.status(200).json({ ok: true, subscriptions: await rows('workshop_book_subscriptions?select=*&order=created_at.desc&limit=500') || [] }); return;
      }
      var book = await L.sb('workshop_books?on_conflict=slug', { method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=representation' },
        body: { slug: L.clean(body.slug, 120), title: L.clean(body.title, 200),
          author: L.clean(body.author, 120), topic: L.clean(body.topic, 80) || null,
          level: L.clean(body.level, 60) || null, description: L.clean(body.description, 4000) || null,
          pages: parseInt(body.pages, 10) || null,
          availability: L.clean(body.availability, 30) || 'coming_soon',
          buy_url: L.clean(body.buy_url, 500) || null, visibility: L.clean(body.visibility, 20) || 'public' } });
      if (!book.ok) { fail(res, 502, 'Unable to save book.'); return; }
      await L.audit(actor, 'book_save', 'book', body.slug, null);
      res.status(200).json({ ok: true, book: book.data[0] }); return;
    }
    if (action === 'content_list' || action === 'content_save' || action === 'content_publish' || action === 'content_restore') {
      if (!need('website')) return;
      if (action === 'content_list') {
        res.status(200).json({ ok: true, items: await rows('workshop_content?select=*&order=type.asc,slug.asc&limit=300') || [] }); return;
      }
      if (action === 'content_save') {
        var ctype = L.clean(body.type, 30), cslug = L.clean(body.slug, 120);
        if (['page', 'exercise', 'faq', 'book'].indexOf(ctype) < 0 || !L.slugOk(cslug)) {
          fail(res, 400, 'Choose a content type and slug.'); return;
        }
        var contentRow = { type: ctype, slug: cslug, title: L.clean(body.title, 200),
          body: L.clean(body.body, 50000), meta: body.meta || null, state: 'draft' };
        var cr = await L.sb('workshop_content?on_conflict=type,slug', { method: 'POST',
          headers: { 'Prefer': 'resolution=merge-duplicates,return=representation' }, body: contentRow });
        if (!cr.ok) { fail(res, 502, 'Unable to save content draft.'); return; }
        await L.sb('workshop_content_revisions', { method: 'POST', headers: { 'Prefer': 'return=minimal' },
          body: { content_id: cr.data[0].id, snapshot: contentRow, state: 'draft', created_by: actor } });
        res.status(200).json({ ok: true, item: cr.data[0] }); return;
      }
      if (role === 'editor' && action === 'content_publish') {
        fail(res, 403, 'Editors prepare drafts; publishing needs owner/operations grant.'); return;
      }
      var cid = L.clean(body.id, 80);
      var cpatch = action === 'content_publish' ? { state: 'published' } : { state: 'draft' };
      var cp = await L.sb('workshop_content?id=eq.' + L.enc(cid), { method: 'PATCH',
        headers: { 'Prefer': 'return=representation' }, body: cpatch });
      if (!cp.ok || !cp.data.length) { fail(res, 404, 'Content not found.'); return; }
      await L.audit(actor, action, 'content', cid, cpatch);
      res.status(200).json({ ok: true, item: cp.data[0] }); return;
    }
    if (action === 'templates_list' || action === 'template_save' || action === 'outbox_list' || action === 'outbox_retry') {
      if (!need('communication')) return;
      if (action === 'templates_list') {
        res.status(200).json({ ok: true, templates: await rows('workshop_templates?select=*&order=key.asc') || [], email_provider: L.emailProvider() }); return;
      }
      if (action === 'template_save') {
        var tpl = await L.sb('workshop_templates?on_conflict=key', { method: 'POST',
          headers: { 'Prefer': 'resolution=merge-duplicates,return=representation' },
          body: { key: L.clean(body.key, 80), subject: L.clean(body.subject, 300),
            body_text: L.clean(body.body_text, 10000), active: body.active !== false } });
        if (!tpl.ok) { fail(res, 502, 'Unable to save template.'); return; }
        res.status(200).json({ ok: true, template: tpl.data[0] }); return;
      }
      if (action === 'outbox_list') {
        var oq = 'workshop_outbox?select=*&order=created_at.desc&limit=200';
        if (body.status) oq += '&status=eq.' + L.enc(L.clean(body.status, 30));
        res.status(200).json({ ok: true, outbox: await rows(oq) || [], email_provider: L.emailProvider() }); return;
      }
      var msg = await rows('workshop_outbox?id=eq.' + L.enc(L.clean(body.id, 80)) + '&select=*&limit=1');
      if (!msg || !msg.length) { fail(res, 404, 'Message not found.'); return; }
      var result = await L.sendOutboxRow(msg[0]);
      await L.audit(actor, 'outbox_retry', 'outbox', body.id, { result: result });
      res.status(200).json({ ok: true, result: result }); return;
    }
    if (action === 'attendance_list' || action === 'attendance_mark') {
      if (!need('attendance')) return;
      if (action === 'attendance_list') {
        var sessId = L.clean(body.session_id, 120);
        var roster = [];
        if (sessId) {
          var sess = await rows('workshop_sessions?id=eq.' + L.enc(sessId) + '&select=*&limit=1');
          if (sess && sess.length && sess[0].batch_id) {
            roster = await rows('workshop_registrations?batch_id=eq.' + L.enc(sess[0].batch_id) +
              '&status=eq.confirmed&archived=eq.false&select=id,full_name,email,reference&order=full_name.asc') || [];
          }
        }
        res.status(200).json({ ok: true,
          sessions: await rows('workshop_sessions?select=id,title,starts_at,batch_id,state&order=starts_at.desc&limit=100') || [],
          roster: roster,
          marks: sessId ? await rows('workshop_attendance?session_id=eq.' + L.enc(sessId) + '&select=*') || [] : [] }); return;
      }
      var mark = L.clean(body.mark, 20);
      if (['present', 'absent', 'excused'].indexOf(mark) < 0) { fail(res, 400, 'Invalid attendance mark.'); return; }
      var am = await L.sb('workshop_attendance?on_conflict=registration_id,session_id', { method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=representation' },
        body: { registration_id: L.clean(body.registration_id, 80), session_id: L.clean(body.session_id, 120),
          mark: mark, reason: L.clean(body.reason, 300) || null, marked_by: actor } });
      if (!am.ok) { fail(res, 502, 'Unable to save attendance.'); return; }
      res.status(200).json({ ok: true, attendance: am.data[0] }); return;
    }
    if (action === 'certificate_issue' || action === 'certificate_revoke' || action === 'certificates_list') {
      if (!need('certificates')) return;
      if (action === 'certificates_list') {
        res.status(200).json({ ok: true, certificates: await rows('workshop_certificates?select=*&order=issued_at.desc&limit=500') || [] }); return;
      }
      if (action === 'certificate_revoke') {
        var rv = await L.sb('workshop_certificates?id=eq.' + L.enc(L.clean(body.id, 80)), { method: 'PATCH',
          headers: { 'Prefer': 'return=representation' },
          body: { status: 'revoked', revoked_at: new Date().toISOString(), revoke_reason: L.clean(body.reason, 300) || null } });
        if (!rv.ok || !rv.data.length) { fail(res, 404, 'Certificate not found.'); return; }
        await L.audit(actor, 'certificate_revoke', 'certificate', body.id, { reason: body.reason || null });
        res.status(200).json({ ok: true, certificate: rv.data[0] }); return;
      }
      var creg = await rows('workshop_registrations?id=eq.' + L.enc(L.clean(body.registration_id, 80)) + '&select=*&limit=1');
      if (!creg || !creg.length) { fail(res, 404, 'Registration not found.'); return; }
      var cr2 = creg[0];
      if (cr2.status !== 'confirmed' && !body.completed) {
        fail(res, 400, 'Certificates are issued only for confirmed/completed registrations.'); return;
      }
      var existing = await rows('workshop_certificates?registration_id=eq.' + L.enc(cr2.id) + '&status=eq.issued&select=*&limit=1');
      if (existing && existing.length) { res.status(200).json({ ok: true, duplicate: true, certificate: existing[0] }); return; }
      var off2 = L.resolveOffering(cr2.offering_id || cr2.workshop, cr2.level);
      var certNumber = 'UA-CERT-' + new Date().getUTCFullYear() + '-' + crypto.randomBytes(3).toString('hex').toUpperCase();
      var verifyCode = crypto.randomBytes(6).toString('hex').toUpperCase();
      var cert = await L.sb('workshop_certificates', { method: 'POST', headers: { 'Prefer': 'return=representation' },
        body: { certificate_number: certNumber, verification_code: verifyCode,
          registration_id: cr2.id, learner_name: cr2.full_name, learner_email: cr2.email,
          offering_id: cr2.offering_id || cr2.workshop,
          offering_title: off2 ? off2.title : (cr2.offering_id || cr2.workshop),
          level: cr2.level || null, hours: off2 ? off2.hours : null, status: 'issued', issued_by: actor } });
      if (!cert.ok) { fail(res, 502, 'Unable to issue certificate. Has the backend-plan SQL been run?'); return; }
      var verifyUrl = 'https://vedant-pandya-portfolio.vercel.app/workshop/verify/?code=' + verifyCode;
      var cmail = await L.queueEmail({ unique_key: 'certificate:' + cert.data[0].id, template_key: 'certificate_issued',
        to_email: cr2.email, registration_id: cr2.id,
        subject: 'Unschool AI — your certificate ' + certNumber,
        body_text: 'Hello ' + cr2.full_name + ',\n\nCongratulations on completing ' +
          cert.data[0].offering_title + '. Your certificate number is ' + certNumber +
          '.\nVerify it anytime: ' + verifyUrl + '\n\nUnschool AI — Learn by doing. Build what matters.' });
      await L.audit(actor, 'certificate_issue', 'certificate', cert.data[0].id, { number: certNumber, email: cmail.send || 'queued' });
      res.status(200).json({ ok: true, certificate: cert.data[0], verify_url: verifyUrl, email: cmail.send || 'queued' }); return;
    }
    if (action === 'reports') {
      if (!need('reports')) return;
      res.status(200).json({ ok: true, timezone: 'Asia/Kolkata', generated_at: new Date().toISOString(),
        metrics: L.metrics(
          await rows('workshop_registrations?test=eq.false&select=*&limit=2000') || [],
          await rows('workshop_batches?select=*&limit=500') || [],
          await rows('workshop_sessions?select=*&limit=1000') || [],
          await rows('workshop_outbox?select=status&limit=2000') || [],
          await rows('workshop_attendance?select=mark&limit=2000') || []) }); return;
    }
    if (action === 'audit_list') {
      if (role !== 'owner') { fail(res, 403, 'Audit log is owner-only.'); return; }
      res.status(200).json({ ok: true, audit: await rows('workshop_audit_log?select=*&order=created_at.desc&limit=200') || [] }); return;
    }
    if (action === 'staff_list' || action === 'staff_save' || action === 'staff_revoke') {
      if (role !== 'owner') { fail(res, 403, 'Staff management is owner-only.'); return; }
      if (action === 'staff_list') {
        res.status(200).json({ ok: true, staff: await rows('workshop_staff_roles?select=id,email,role,active,created_at&order=created_at.asc') || [] }); return;
      }
      if (action === 'staff_revoke') {
        var rk = await L.sb('workshop_staff_roles?id=eq.' + L.enc(L.clean(body.id, 80)), { method: 'PATCH',
          headers: { 'Prefer': 'return=minimal' }, body: { active: false } });
        if (!rk.ok) { fail(res, 502, 'Unable to revoke staff access.'); return; }
        await L.audit(actor, 'staff_revoke', 'staff', body.id, null);
        res.status(200).json({ ok: true }); return;
      }
      var semail = L.clean(body.email, 254).toLowerCase();
      var srole = L.clean(body.role, 30);
      if (!L.isEmail(semail) || ['operations', 'instructor', 'editor', 'analyst'].indexOf(srole) < 0 ||
          L.clean(body.password, 200).length < 10) {
        fail(res, 400, 'Staff email, role and a temporary password of 10+ characters are required.'); return;
      }
      var st = await L.sb('workshop_staff_roles?on_conflict=email', { method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=representation' },
        body: { email: semail, role: srole, password_hash: hashPassword(body.password), active: true } });
      if (!st.ok) { fail(res, 502, 'Unable to save staff account.'); return; }
      await L.audit(actor, 'staff_save', 'staff', semail, { role: srole });
      res.status(200).json({ ok: true, staff: { email: semail, role: srole } }); return;
    }
    fail(res, 400, 'Unknown action.');
  } catch (e) {
    fail(res, 502, 'Admin request failed. Please retry.');
  }
};
