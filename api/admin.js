// POST /workshop/api/admin — Unschool AI admin workspace API.
// Auth: owner via ADMIN_PASSWORD env; named staff via workshop_staff_roles
// (email + scrypt password hash + role). Role checked on every action.
var crypto = require('crypto');
var L = require('./_lib.js');
var V2 = null;
try { V2 = require('./_v2.js'); } catch (e) { V2 = null; } // TOTP/Razorpay helpers (Part B)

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
  operations: ['dashboard', 'registrations', 'batches', 'attendance', 'communication', 'catalogue_read', 'library', 'reports', 'export', 'certificates', 'payments'],
  instructor: ['dashboard', 'attendance', 'roster'],
  editor: ['dashboard', 'catalogue', 'library', 'website'],
  analyst: ['dashboard', 'reports']
};
function allowed(role, perm) {
  var list = PERMS[role] || [];
  return list.indexOf('*') >= 0 || list.indexOf(perm) >= 0;
}

/* ---------- v2 pure helpers (unit-tested, exported below) ---------- */
function isTestRegistration(r) {
  return !!(r && (r.test === true || r.source === 'backend-test' ||
    String(r.email || '').toLowerCase() === 'test@example.com'));
}
function visibleRegistrations(regs, showTest) {
  return (regs || []).filter(function (r) {
    return !r.archived && (showTest || !isTestRegistration(r));
  });
}
function dashboardCounts(regs, sessions, showTest) {
  var visible = visibleRegistrations(regs, showTest);
  var testCount = (regs || []).filter(function (r) { return !r.archived && isTestRegistration(r); }).length;
  function n(status) { return visible.filter(function (r) { return r.status === status; }).length; }
  return { total: visible.length, requested: n('requested'), waitlisted: n('waitlisted'),
    confirmed: n('confirmed'),
    published_sessions: (sessions || []).filter(function (x) {
      return x.state === 'published' && new Date(x.starts_at) > new Date(); }).length,
    test_entries: testCount, test_hidden: showTest ? 0 : testCount, show_test: !!showTest };
}
// Work queue: waitlisted+requested (oldest first), invitations expiring
// within 48h, published batches missing join link/host, failed/bounced
// email. Test rows excluded unless showTest. Rows:
// {type,item,label,since,owner,registration_id,batch_id,...}
function buildWorkQueue(input) {
  input = input || {};
  var now = input.now ? new Date(input.now).getTime() : Date.now();
  var showTest = !!input.showTest;
  var regs = input.registrations || [];
  var regById = {};
  regs.forEach(function (r) { regById[r.id] = r; });
  var queue = [];
  function push(type, item, since, owner, registrationId, batchId, extra) {
    queue.push(Object.assign({ type: type, item: item, label: item, since: since || null,
      owner: owner || null, registration_id: registrationId || null,
      batch_id: batchId || null }, extra || {}));
  }
  visibleRegistrations(regs, showTest)
    .filter(function (r) { return r.status === 'requested' || r.status === 'waitlisted'; })
    .sort(function (a, b) { return new Date(a.created_at) - new Date(b.created_at); })
    .forEach(function (r) {
      push(r.status === 'waitlisted' ? 'waitlisted' : 'unanswered_request',
        r.full_name + ' — ' + (r.offering_id || r.workshop) + ' (' + r.status + ')',
        r.created_at, r.owner || null, r.id, r.batch_id || null,
        { id: r.id, reference: r.reference || null, status: r.status, test: isTestRegistration(r) });
    });
  (input.invitations || []).forEach(function (inv) {
    if (inv.responded_at || !inv.expires_at) return;
    var ms = new Date(inv.expires_at).getTime() - now;
    if (isNaN(ms) || ms <= 0 || ms > 48 * 3600000) return;
    var reg = regById[inv.registration_id];
    if (!showTest && reg && isTestRegistration(reg)) return;
    push('invitation_expiring',
      'Invitation expiring ' + inv.expires_at + (reg ? ' — ' + reg.full_name : ''),
      inv.created_at || inv.expires_at, inv.sent_by || null,
      inv.registration_id || null, inv.batch_id || null,
      { id: inv.id, invitation_id: inv.id, expires_at: inv.expires_at });
  });
  (input.batches || []).forEach(function (b) {
    if (b.state !== 'published') return;
    if (!b.join_url) push('batch_no_join_link', b.name + ' has no private join link',
      b.created_at, null, null, b.id, { id: b.id });
    if (!(b.instructor_id || b.host || b.host_name || b.instructor)) {
      push('batch_no_host', b.name + ' has no host/instructor assigned',
        b.created_at, null, null, b.id, { id: b.id });
    }
  });
  (input.outbox || []).forEach(function (m) {
    if (m.status !== 'failed' && m.status !== 'bounced') return;
    if (!showTest && String(m.to_email || '').toLowerCase() === 'test@example.com') return;
    push('email_' + m.status, (m.template_key || 'email') + ' → ' + m.to_email,
      m.created_at, null, m.registration_id || null, null,
      { id: m.id, detail: m.last_error || null });
  });
  queue.sort(function (a, b) {
    var ta = a.since ? new Date(a.since).getTime() : Infinity;
    var tb = b.since ? new Date(b.since).getTime() : Infinity;
    return ta - tb; // stable: same-age rows keep group order (regs first)
  });
  return queue.slice(0, input.limit || 100);
}
// Waitlist conversion: of everyone who ever waitlisted, how many moved to
// requested/confirmed (from status events). Zero denominator -> pct null,
// label 'No data' (never a fake 0%).
function waitlistConversion(regs, events) {
  regs = regs || []; events = events || [];
  var known = {};
  regs.forEach(function (r) { known[r.id] = 1; });
  var ever = {}, converted = {};
  regs.forEach(function (r) { if (r.status === 'waitlisted') ever[r.id] = 1; });
  events.forEach(function (e) {
    var id = e.registration_id;
    if (!id || (regs.length && !known[id])) return;
    if (e.to_status === 'waitlisted' || e.from_status === 'waitlisted') ever[id] = 1;
    if (e.from_status === 'waitlisted' &&
        (e.to_status === 'requested' || e.to_status === 'confirmed')) converted[id] = 1;
  });
  Object.keys(converted).forEach(function (id) { ever[id] = 1; });
  var denom = Object.keys(ever).length;
  var num = Object.keys(converted).length;
  var pct = denom === 0 ? null : Math.round((num / denom) * 1000) / 10;
  return { converted: num, ever_waitlisted: denom, denominator: denom, pct: pct,
    label: denom === 0 ? 'No data' : pct + '%',
    definition: 'Registrations that moved waitlisted -> requested/confirmed, divided by all registrations that ever waitlisted.' };
}
function normalizeSamplePages(input) {
  if (!Array.isArray(input)) return null;
  return input.slice(0, 100).map(function (p, i) {
    if (typeof p === 'string') return { page: i + 1, title: null, body: p.slice(0, 20000), image_url: null };
    p = p || {};
    return { page: parseInt(p.page, 10) || i + 1,
      title: L.clean(p.title, 200) || null,
      body: L.clean(p.body || p.text || p.content, 20000) || null,
      image_url: L.clean(p.image_url || p.image, 500) || null };
  }).filter(function (p) { return p.body || p.image_url || p.title; });
}
function razorpayConfigured() {
  return V2 && V2.razorpayConfigured ? V2.razorpayConfigured()
    : !!(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
}

/* ---------- MFA state (staff row columns, or owner settings row) ---------- */
function normalizeMfaState(raw) {
  if (!raw) return null;
  var v = raw;
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { return null; } }
  return { secret_encrypted: v.totp_secret_enc || v.totp_secret_encrypted || v.totp_secret || v.mfa_secret_encrypted || null,
    enabled: !!(v.totp_enabled || v.mfa_enabled),
    recovery_hashes: v.totp_recovery_hashes || v.recovery_code_hashes || v.mfa_recovery_hashes || [] };
}
async function ownerMfaState() {
  // Owner MFA lives on an 'owner' row in workshop_staff_roles (role check
  // allows 'owner'; password_hash stays null — owner auth is env-based and
  // never reads this row for passwords). Settings table is a fallback.
  var r = await rows('workshop_staff_roles?email=eq.owner&select=*&limit=1');
  if (r && r.length && (r[0].totp_secret_enc || r[0].totp_enabled)) return normalizeMfaState(r[0]);
  var st = await rows('workshop_settings?key=eq.owner_mfa&select=*&limit=1');
  if (!st || !st.length) return r && r.length ? normalizeMfaState(r[0]) : null;
  return normalizeMfaState(st[0].value !== undefined ? st[0].value : st[0]);
}
async function currentMfaState(auth) {
  if (auth.staff) return normalizeMfaState(auth.staff);
  return ownerMfaState();
}
async function saveMfaState(auth, state) {
  if (auth.staff) {
    var where = auth.staff.id ? 'id=eq.' + L.enc(auth.staff.id)
      : 'email=eq.' + L.enc(auth.actor);
    var attempts = [
      { totp_secret_enc: state.secret_encrypted, totp_enabled: state.enabled,
        recovery_code_hashes: state.recovery_hashes,
        mfa_enrolled_at: new Date().toISOString() },
      { totp_secret_encrypted: state.secret_encrypted, totp_enabled: state.enabled,
        totp_recovery_hashes: state.recovery_hashes }];
    for (var i = 0; i < attempts.length; i++) {
      var r = await L.sb('workshop_staff_roles?' + where, { method: 'PATCH',
        headers: { 'Prefer': 'return=representation' }, body: attempts[i] });
      if (r.ok && Array.isArray(r.data) && r.data.length) return true;
    }
    return false;
  }
  var ownerRow = await L.sb('workshop_staff_roles?on_conflict=email', { method: 'POST',
    headers: { 'Prefer': 'resolution=merge-duplicates,return=representation' },
    body: { email: 'owner', role: 'owner', active: true,
      totp_secret_enc: state.secret_encrypted, totp_enabled: state.enabled,
      recovery_code_hashes: state.recovery_hashes,
      mfa_enrolled_at: new Date().toISOString() } });
  if (ownerRow.ok) return true;
  var value = { totp_secret_enc: state.secret_encrypted,
    totp_enabled: state.enabled, recovery_code_hashes: state.recovery_hashes };
  var up = await L.sb('workshop_settings?on_conflict=key', { method: 'POST',
    headers: { 'Prefer': 'resolution=merge-duplicates,return=representation' },
    body: { key: 'owner_mfa', value: value } });
  if (up.ok) return true;
  var up2 = await L.sb('workshop_settings?on_conflict=key', { method: 'POST',
    headers: { 'Prefer': 'resolution=merge-duplicates,return=representation' },
    body: { key: 'owner_mfa', value: JSON.stringify(value) } });
  return up2.ok;
}
// Returns {ok} / {ok,recovery_index} / {error}. Recovery codes single-use.
function verifyMfaCode(state, code) {
  if (!V2 || !V2.verifyTotp) return { error: 'mfa_helper_unavailable' };
  if (!state || !state.secret_encrypted) return { error: 'mfa_not_enrolled' };
  var secret = V2.decryptTotpSecret ? V2.decryptTotpSecret(state.secret_encrypted) : null;
  if (!secret) return { error: 'mfa_secret_unreadable' };
  if (V2.verifyTotp(secret, code)) return { ok: true };
  var idx = V2.matchRecoveryCode ? V2.matchRecoveryCode(code, state.recovery_hashes || []) : -1;
  if (idx >= 0) return { ok: true, recovery_index: idx };
  return { ok: false };
}

async function authenticate(body) {
  var email = L.clean(body.email, 254).toLowerCase();
  var password = L.clean(body.password, 200);
  if (!password) return null;
  if (!email || email === 'owner') {
    return process.env.ADMIN_PASSWORD && pwOk(password, process.env.ADMIN_PASSWORD)
      ? { actor: 'owner', role: 'owner', staff: null } : null;
  }
  var r = await L.sb('workshop_staff_roles?email=eq.' + L.enc(email) + '&active=eq.true&select=*&limit=1');
  if (r.ok && Array.isArray(r.data) && r.data.length && verifyPassword(password, r.data[0].password_hash)) {
    return { actor: email, role: r.data[0].role, staff: r.data[0] };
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

async function handler(req, res) {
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
    if (action === 'login') {
      var mfaState = await currentMfaState(auth).catch(function () { return null; });
      if (mfaState && mfaState.enabled) {
        if (!V2 || !mfaState.secret_encrypted) {
          fail(res, 500, 'Two-factor authentication is enabled but cannot be verified on the server (missing MFA helper/secret). Contact the owner; login is blocked, not bypassed.', 'mfa_unavailable'); return;
        }
        var totpCode = L.clean(body.totp || body.code, 20);
        if (!totpCode) {
          res.status(401).json({ ok: false, needs_totp: true, message: 'Enter your authenticator code.' }); return;
        }
        var verdict = verifyMfaCode(mfaState, totpCode);
        if (verdict.error) {
          fail(res, 500, 'Two-factor authentication cannot be verified on the server (' + verdict.error + '). Login is blocked, not bypassed.', 'mfa_unavailable'); return;
        }
        if (!verdict.ok) {
          res.status(401).json({ ok: false, needs_totp: true, message: 'Invalid authenticator code.' }); return;
        }
        if (verdict.recovery_index !== undefined) {
          mfaState.recovery_hashes.splice(verdict.recovery_index, 1); // single use
          if (!(await saveMfaState(auth, mfaState))) {
            fail(res, 502, 'Recovery code could not be marked used, so login was not completed. Retry.'); return;
          }
          await L.audit(actor, 'mfa_recovery_code_used', 'staff', actor, null);
        }
      }
      res.status(200).json({ ok: true, role: role, actor: actor,
        mfa_enabled: !!(mfaState && mfaState.enabled) }); return;
    }
    if (action === 'dashboard' || action === 'list') {
      if (!need('dashboard')) return;
      var showTest = body.show_test === true || body.include_test === true;
      var regs = await rows('workshop_registrations?select=*&order=created_at.desc&limit=1000') || [];
      var sessions = await rows('workshop_sessions?select=*&order=starts_at.asc&limit=500') || [];
      var batches = await rows('workshop_batches?select=*&order=created_at.desc&limit=200') || [];
      var outbox = await rows('workshop_outbox?select=id,status,template_key,to_email,created_at,last_error,registration_id&order=created_at.desc&limit=200') || [];
      var invitations = await rows('workshop_invitations?select=*&order=expires_at.asc&limit=500') || [];
      var counts = dashboardCounts(regs, sessions, showTest);
      var queue = buildWorkQueue({ registrations: regs, invitations: invitations,
        batches: batches, outbox: outbox, showTest: showTest });
      res.status(200).json({ ok: true, role: role, actor: actor,
        registrations: action === 'list' ? visibleRegistrations(regs, showTest) : undefined,
        sessions: sessions, batches: batches, counts: counts,
        show_test: showTest, test_hidden: counts.test_hidden,
        work_queue: queue, queue_total: queue.length,
        email_provider: L.emailProvider(), email_configured: L.senderConfigured() });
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
          webhook_secret: !!process.env.RESEND_WEBHOOK_SECRET,
          RAZORPAY_KEY_ID: !!process.env.RAZORPAY_KEY_ID,
          RAZORPAY_KEY_SECRET: !!process.env.RAZORPAY_KEY_SECRET,
          RAZORPAY_WEBHOOK_SECRET: !!process.env.RAZORPAY_WEBHOOK_SECRET,
          MFA_ENCRYPTION_KEY: !!process.env.MFA_ENCRYPTION_KEY, CRON_SECRET: !!process.env.CRON_SECRET } }); return;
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
    if (action === 'payments_list' || action === 'payment_refund') {
      if (!need('payments')) return;
      if (action === 'payments_list') {
        var orders = await rows('workshop_orders?select=*&order=created_at.desc&limit=500');
        var list = orders || [];
        if (list.length) {
          var regIds = list.map(function (o) { return o.registration_id; }).filter(Boolean);
          if (regIds.length) {
            var payRegs = await rows('workshop_registrations?id=in.(' +
              regIds.map(L.enc).join(',') + ')&select=id,full_name,email,offering_id,workshop,reference') || [];
            var byReg = {}; payRegs.forEach(function (r) { byReg[r.id] = r; });
            list = list.map(function (o) {
              var r = byReg[o.registration_id] || {};
              return Object.assign({}, o, { full_name: r.full_name || null, email: r.email || null,
                offering_id: r.offering_id || r.workshop || null, reference: r.reference || o.receipt || null });
            });
          }
        }
        var paidMinor = 0, refundedMinor = 0;
        list.forEach(function (o) {
          var amt = o.amount_minor !== undefined && o.amount_minor !== null ? o.amount_minor : (o.amount || 0);
          if (['paid', 'captured', 'success'].indexOf(o.status) >= 0) paidMinor += amt || 0;
          if (['refunded', 'partially_refunded'].indexOf(o.status) >= 0) refundedMinor += o.refund_amount_minor || amt || 0;
        });
        res.status(200).json({ ok: true, orders: list, payments: list,
          gateway_configured: razorpayConfigured(), gateway: 'razorpay',
          orders_available: orders !== null,
          message: orders === null ? 'workshop_orders table is not available yet (backend-v2 schema not run). No payments to show.'
            : (!razorpayConfigured() ? 'Razorpay keys are not configured in Vercel (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET).' : null),
          summary: { count: list.length, paid_minor: paidMinor, refunded_minor: refundedMinor } }); return;
      }
      // payment_refund
      if (!razorpayConfigured()) {
        fail(res, 503, 'Razorpay is not configured (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET missing), so no refund was attempted.', 'gateway_not_configured'); return;
      }
      var paymentId = L.clean(body.payment_id || body.razorpay_payment_id, 80);
      var orderId = L.clean(body.order_id || body.id, 80);
      if (!paymentId && orderId) {
        var ord = await rows('workshop_orders?id=eq.' + L.enc(orderId) + '&select=*&limit=1');
        if (ord && ord.length) paymentId = ord[0].payment_id || ord[0].razorpay_payment_id || '';
      }
      if (!paymentId) { fail(res, 400, 'A Razorpay payment_id (or an order with one) is required to refund.'); return; }
      var refundAmount = body.amount_minor === undefined || body.amount_minor === null || body.amount_minor === ''
        ? null : parseInt(body.amount_minor, 10);
      if (refundAmount !== null && (isNaN(refundAmount) || refundAmount <= 0)) {
        fail(res, 400, 'Refund amount_minor must be a positive amount in paise, or omitted for a full refund.'); return;
      }
      var refundBody = { speed: 'normal', notes: { reason: L.clean(body.reason, 200) || 'Admin refund', actor: actor } };
      if (refundAmount !== null) refundBody.amount = refundAmount;
      var rr = await fetch('https://api.razorpay.com/v1/payments/' + encodeURIComponent(paymentId) + '/refund', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json',
          'Authorization': 'Basic ' + Buffer.from(process.env.RAZORPAY_KEY_ID + ':' + process.env.RAZORPAY_KEY_SECRET).toString('base64') },
        body: JSON.stringify(refundBody) });
      var rtext = await rr.text();
      var rdata = null; try { rdata = JSON.parse(rtext); } catch (e) { rdata = null; }
      if (!rr.ok) {
        fail(res, 502, 'Razorpay refund failed (HTTP ' + rr.status + ')' +
          (rdata && rdata.error && rdata.error.description ? ': ' + rdata.error.description : '') +
          '. No refund was recorded.', 'refund_failed'); return;
      }
      var orderUpdated = false;
      if (orderId) {
        var upd = await L.sb('workshop_orders?id=eq.' + L.enc(orderId), { method: 'PATCH',
          headers: { 'Prefer': 'return=minimal' },
          body: { status: refundAmount !== null ? 'partially_refunded' : 'refunded',
            refund_id: rdata && rdata.id,
            refunded_at: new Date().toISOString() } });
        orderUpdated = upd.ok;
      }
      await L.audit(actor, 'payment_refund', 'payment', paymentId,
        { refund_id: rdata && rdata.id, amount: rdata && rdata.amount, order_id: orderId || null });
      res.status(200).json({ ok: true, refund: rdata, refund_id: rdata && rdata.id,
        status: refundAmount !== null ? 'partially_refunded' : 'refunded', payment_id: paymentId,
        order_updated: orderUpdated }); return;
    }
    if (action === 'mfa_status' || action === 'mfa_enrol' || action === 'mfa_verify') {
      var state = await currentMfaState(auth).catch(function () { return null; });
      if (action === 'mfa_status') {
        res.status(200).json({ ok: true, mfa_enabled: !!(state && state.enabled),
          mfa_enrolled: !!(state && state.secret_encrypted),
          recovery_codes_remaining: state ? (state.recovery_hashes || []).length : 0 }); return;
      }
      if (!V2 || !V2.generateTotpSecret) {
        fail(res, 500, 'MFA helper (api/_v2.js) is not available on the server, so two-factor setup cannot run.', 'mfa_unavailable'); return;
      }
      if (action === 'mfa_enrol') {
        if (state && state.enabled) {
          var current = verifyMfaCode(state, L.clean(body.current_totp || body.totp, 20));
          if (!current.ok) {
            fail(res, 400, 'Two-factor is already enabled. Provide a current authenticator code (current_totp) to replace it.', 'mfa_already_enabled'); return;
          }
        }
        var secret = V2.generateTotpSecret();
        var encrypted = V2.encryptTotpSecret ? V2.encryptTotpSecret(secret) : null;
        if (!encrypted) {
          fail(res, 500, 'MFA_ENCRYPTION_KEY is not set in Vercel, so the TOTP secret cannot be stored encrypted. Nothing was saved.', 'mfa_key_missing'); return;
        }
        var recoveryCodes = V2.generateRecoveryCodes ? V2.generateRecoveryCodes(10) : [];
        var pending = { secret_encrypted: encrypted, enabled: false,
          recovery_hashes: recoveryCodes.map(function (c) { return V2.hashRecoveryCode(c); }) };
        if (!(await saveMfaState(auth, pending))) {
          fail(res, 502, 'Could not store the MFA secret (staff MFA columns / workshop_settings not available — backend-v2 schema may not be run). Nothing was enabled.'); return;
        }
        await L.audit(actor, 'mfa_enrol', 'staff', actor, null);
        res.status(200).json({ ok: true, secret: secret,
          otpauth_url: V2.otpauthUrl(secret, actor, 'Unschool AI'),
          recovery_codes: recoveryCodes, mfa_enabled: false,
          message: 'Save the recovery codes now — shown once. Then verify a code with mfa_verify to enable two-factor.' }); return;
      }
      // mfa_verify
      if (!state || !state.secret_encrypted) {
        fail(res, 400, 'No MFA enrolment is pending. Run mfa_enrol first.', 'mfa_not_enrolled'); return;
      }
      var code = L.clean(body.code || body.totp, 20);
      var decrypted = V2.decryptTotpSecret ? V2.decryptTotpSecret(state.secret_encrypted) : null;
      if (!decrypted) {
        fail(res, 500, 'Stored MFA secret cannot be read (MFA_ENCRYPTION_KEY missing/changed). Re-enrol after fixing the key.', 'mfa_unavailable'); return;
      }
      if (!code || !V2.verifyTotp(decrypted, code)) {
        res.status(401).json({ ok: false, needs_totp: true, message: 'Invalid authenticator code. Two-factor is not enabled yet.' }); return;
      }
      state.enabled = true;
      if (!(await saveMfaState(auth, state))) {
        fail(res, 502, 'Code verified but enabling MFA could not be saved. Retry.'); return;
      }
      await L.audit(actor, 'mfa_verify', 'staff', actor, null);
      res.status(200).json({ ok: true, mfa_enabled: true }); return;
    }
    if (action === 'book_samples' || action === 'book_samples_save') {
      if (!need('library')) return;
      var bookSlug = L.clean(body.slug || body.book_slug || body.book || body.id, 120);
      if (!bookSlug) { fail(res, 400, 'Book slug is required.'); return; }
      if (action === 'book_samples') {
        var bookRows = await rows('workshop_books?slug=eq.' + L.enc(bookSlug) + '&select=*&limit=1');
        if (bookRows && bookRows.length && Array.isArray(bookRows[0].sample_pages)) {
          res.status(200).json({ ok: true, slug: bookSlug, source: 'workshop_books.sample_pages',
            sample_pages: bookRows[0].sample_pages, pages: bookRows[0].sample_pages,
            samples: bookRows[0].sample_pages }); return;
        }
        var sampleRows = await rows('workshop_book_samples?book_slug=eq.' + L.enc(bookSlug) + '&select=*&order=position.asc');
        if (sampleRows === null) {
          sampleRows = await rows('workshop_book_samples?slug=eq.' + L.enc(bookSlug) + '&select=*&order=position.asc');
        }
        if (sampleRows) {
          var mappedPages = sampleRows.map(function (r) {
            return { page: r.position !== undefined && r.position !== null ? r.position : (r.page_number || r.page), title: r.title || null,
              body: r.body || r.content || r.text || null, image_url: r.image_url || null }; });
          res.status(200).json({ ok: true, slug: bookSlug, source: 'workshop_book_samples',
            sample_pages: mappedPages, pages: mappedPages, samples: mappedPages }); return;
        }
        res.status(200).json({ ok: true, slug: bookSlug, source: 'none', sample_pages: [], pages: [], samples: [],
          message: bookRows && bookRows.length ? 'No sample pages saved for this book yet.'
            : 'Book not found, or sample storage is not available yet (backend-v2 schema).' }); return;
      }
      var pages = normalizeSamplePages(body.sample_pages || body.pages);
      if (!pages) { fail(res, 400, 'sample_pages must be an array of pages.'); return; }
      var patchBook = await L.sb('workshop_books?slug=eq.' + L.enc(bookSlug), { method: 'PATCH',
        headers: { 'Prefer': 'return=representation' }, body: { sample_pages: pages } });
      if (patchBook.ok && Array.isArray(patchBook.data) && patchBook.data.length) {
        await L.audit(actor, 'book_samples_save', 'book', bookSlug, { pages: pages.length });
        res.status(200).json({ ok: true, slug: bookSlug, source: 'workshop_books.sample_pages',
          sample_pages: pages }); return;
      }
      // Dedicated samples table (backend-plan schema: book_slug, position,
      // title, body, published). Replace the book's sample set.
      await L.sb('workshop_book_samples?book_slug=eq.' + L.enc(bookSlug),
        { method: 'DELETE', headers: { 'Prefer': 'return=minimal' } });
      var savedSamples = 0;
      for (var spi = 0; spi < pages.length; spi++) {
        var sr2 = await L.sb('workshop_book_samples', { method: 'POST',
          headers: { 'Prefer': 'return=minimal' },
          body: { book_slug: bookSlug, position: pages[spi].page, title: pages[spi].title,
            body: pages[spi].body, published: body.published !== false } });
        if (sr2.ok) savedSamples++;
      }
      if (pages.length && savedSamples === pages.length) {
        await L.audit(actor, 'book_samples_save', 'book', bookSlug, { pages: pages.length });
        res.status(200).json({ ok: true, slug: bookSlug, source: 'workshop_book_samples',
          sample_pages: pages }); return;
      }
      fail(res, 502, 'Could not save sample pages: workshop_books.sample_pages and workshop_book_samples are unavailable (backend-v2 schema may not be run, or the book slug does not exist).'); return;
    }
    if (action === 'upload_signed_url') {
      if (!need('library')) return;
      var rawName = L.clean(body.filename || body.name || body.path, 200).split('/').pop();
      var safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, '-').replace(/^\.+/, '');
      var ext = (safeName.split('.').pop() || '').toLowerCase();
      var allowedExt = ['pdf', 'png', 'jpg', 'jpeg', 'webp', 'svg', 'mp4', 'mp3', 'zip',
        'docx', 'xlsx', 'pptx', 'txt', 'md', 'epub'];
      if (!safeName || allowedExt.indexOf(ext) < 0) {
        fail(res, 400, 'Provide a filename with an allowed extension (' + allowedExt.join(', ') + ').'); return;
      }
      var folder = L.clean(body.folder, 60).replace(/[^a-zA-Z0-9/_-]/g, '')
        .replace(/\.\./g, '').replace(/^\/+|\/+$/g, '') || 'uploads';
      var objectPath = folder + '/' + Date.now().toString(36) + '-' +
        crypto.randomBytes(3).toString('hex') + '-' + safeName;
      var storageBase = String(process.env.SUPABASE_URL || '').replace(/\/$/, '') + '/storage/v1';
      var sbKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
      var storageHeaders = { 'apikey': sbKey, 'Content-Type': 'application/json' };
      if (sbKey && sbKey.indexOf('sb_') !== 0) storageHeaders['Authorization'] = 'Bearer ' + sbKey;
      var signRes = await fetch(storageBase + '/object/upload/sign/workshop-files/' +
        objectPath.split('/').map(encodeURIComponent).join('/'),
        { method: 'POST', headers: storageHeaders, body: JSON.stringify({}) });
      var signText = await signRes.text();
      var signData = null; try { signData = JSON.parse(signText); } catch (e) { signData = null; }
      if (!signRes.ok || !signData || !signData.url) {
        if (signRes.status === 404 || /bucket not found/i.test(signText)) {
          fail(res, 503, 'Storage bucket "workshop-files" does not exist yet. Create it (private) in Supabase Storage, then retry. No upload URL was issued.', 'bucket_missing'); return;
        }
        fail(res, 502, 'Supabase Storage could not create a signed upload URL (HTTP ' + signRes.status + ').', 'storage_error'); return;
      }
      var signedUrl = signData.url.indexOf('http') === 0 ? signData.url : storageBase + signData.url;
      await L.audit(actor, 'upload_signed_url', 'storage', objectPath, null);
      res.status(200).json({ ok: true, bucket: 'workshop-files', path: objectPath,
        signed_url: signedUrl, upload_url: signedUrl, method: 'PUT',
        content_type: L.clean(body.content_type, 100) || null }); return;
    }
    if (action === 'reports') {
      if (!need('reports')) return;
      var showTestR = body.show_test === true || body.include_test === true;
      var allRegs = await rows('workshop_registrations?select=*&limit=2000') || [];
      var reportRegs = allRegs.filter(function (r) { return showTestR || !isTestRegistration(r); });
      var events = await rows('workshop_status_events?select=registration_id,from_status,to_status&limit=5000') || [];
      var conversion = waitlistConversion(reportRegs, events);
      var reportMetrics = L.metrics(reportRegs,
        await rows('workshop_batches?select=*&limit=500') || [],
        await rows('workshop_sessions?select=*&limit=1000') || [],
        await rows('workshop_outbox?select=status&limit=2000') || [],
        await rows('workshop_attendance?select=mark&limit=2000') || []);
      reportMetrics.waitlist_conversion_pct = conversion.pct;
      reportMetrics.waitlist_conversion_label = conversion.label;
      reportMetrics.waitlist_converted = conversion.converted;
      reportMetrics.waitlist_ever = conversion.ever_waitlisted;
      res.status(200).json({ ok: true, timezone: 'Asia/Kolkata', generated_at: new Date().toISOString(),
        show_test: showTestR,
        test_hidden: showTestR ? 0 : allRegs.filter(function (r) { return !r.archived && isTestRegistration(r); }).length,
        waitlist_conversion: conversion, metrics: reportMetrics }); return;
    }
    if (action === 'audit_list') {
      if (role !== 'owner') { fail(res, 403, 'Audit log is owner-only.'); return; }
      res.status(200).json({ ok: true, audit: await rows('workshop_audit_log?select=*&order=created_at.desc&limit=200') || [] }); return;
    }
    if (action === 'staff_list' || action === 'staff_save' || action === 'staff_revoke') {
      if (role !== 'owner') { fail(res, 403, 'Staff management is owner-only.'); return; }
      if (action === 'staff_list') {
        var staffRows = await rows('workshop_staff_roles?select=id,email,role,active,created_at,totp_enabled&order=created_at.asc');
        if (staffRows === null) {
          staffRows = await rows('workshop_staff_roles?select=id,email,role,active,created_at&order=created_at.asc') || [];
        }
        res.status(200).json({ ok: true, staff: staffRows.map(function (x) {
          return Object.assign({}, x, { mfa_enabled: !!x.totp_enabled }); }) }); return;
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
module.exports = handler;
module.exports.helpers = { isTestRegistration, visibleRegistrations,
  dashboardCounts, buildWorkQueue, waitlistConversion, normalizeSamplePages,
  normalizeMfaState, verifyMfaCode, razorpayConfigured, hashPassword, verifyPassword };
