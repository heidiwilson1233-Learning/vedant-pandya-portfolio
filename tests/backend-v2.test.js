// Backend v2 Part C tests: work queue, test-flag, waitlist conversion,
// MFA login gate, payments/storage honest errors. No network: fetch stubbed.
// Run: node tests/backend-v2.test.js
const assert = require('assert');
const crypto = require('crypto');
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_test';
process.env.ADMIN_PASSWORD = 'test-admin-password';
process.env.MFA_ENCRYPTION_KEY = 'a'.repeat(64);
delete process.env.RAZORPAY_KEY_ID; delete process.env.RAZORPAY_KEY_SECRET;
delete process.env.SMTP_USER; delete process.env.SMTP_PASS;
delete process.env.ZEPTOMAIL_API_KEY; delete process.env.RESEND_API_KEY;

const admin = require('../api/admin.js');
const H = admin.helpers;
const V2 = require('../api/_v2.js');
const registrations = require('../api/registrations.js');
let passed = 0;
function t(name, fn) { fn(); passed++; console.log('ok -', name); }
const NOW = new Date('2027-01-02T12:00:00Z').getTime();
const iso = (ms) => new Date(ms).toISOString();

/* ---- pure: test flag + counts ---- */
t('isTestRegistration: flag, backend-test source, test email', () => {
  assert.ok(H.isTestRegistration({ test: true }));
  assert.ok(H.isTestRegistration({ source: 'backend-test', email: 'a@x.com' }));
  assert.ok(H.isTestRegistration({ email: 'Test@Example.com' }));
  assert.ok(!H.isTestRegistration({ email: 'a@x.com', source: 'workshop_enroll' }));
});
t('dashboardCounts excludes test by default, honors show_test, test_hidden', () => {
  const regs = [
    { status: 'requested', email: 'a@x.com' },
    { status: 'waitlisted', email: 'test@example.com' },
    { status: 'confirmed', source: 'backend-test', email: 'b@x.com' },
    { status: 'requested', email: 'c@x.com', archived: true }];
  const c = H.dashboardCounts(regs, [], false);
  assert.strictEqual(c.total, 1); assert.strictEqual(c.test_hidden, 2);
  assert.strictEqual(c.test_entries, 2); assert.strictEqual(c.show_test, false);
  const c2 = H.dashboardCounts(regs, [], true);
  assert.strictEqual(c2.total, 3); assert.strictEqual(c2.test_hidden, 0);
});

/* ---- pure: work queue ---- */
const queueInput = {
  now: NOW,
  registrations: [
    { id: 'r2', full_name: 'Newer Req', offering_id: 'excel-beginner', status: 'requested', email: 'n@x.com', created_at: iso(NOW - 3600e3), owner: 'ops' },
    { id: 'r1', full_name: 'Older Wait', offering_id: 'excel-beginner', status: 'waitlisted', email: 'o@x.com', created_at: iso(NOW - 72 * 3600e3), batch_id: 'b1' },
    { id: 'rt', full_name: 'Test Req', offering_id: 'excel-beginner', status: 'requested', email: 'test@example.com', created_at: iso(NOW - 96 * 3600e3) },
    { id: 'rc', full_name: 'Confirmed', status: 'confirmed', email: 'c@x.com', created_at: iso(NOW - 96 * 3600e3) }],
  invitations: [
    { id: 'i1', registration_id: 'r1', batch_id: 'b1', created_at: iso(NOW - 3600e3), expires_at: iso(NOW + 24 * 3600e3) },
    { id: 'i2', registration_id: 'r1', batch_id: 'b1', created_at: iso(NOW - 3600e3), expires_at: iso(NOW + 72 * 3600e3) },
    { id: 'i3', registration_id: 'r1', batch_id: 'b1', created_at: iso(NOW - 3600e3), expires_at: iso(NOW + 3600e3), responded_at: iso(NOW) }],
  batches: [
    { id: 'b1', name: 'Batch One', state: 'published', join_url: null, instructor_id: null, created_at: iso(NOW - 48 * 3600e3) },
    { id: 'b2', name: 'Batch Two', state: 'published', join_url: 'https://meet.example/x', instructor_id: 'inst-1', created_at: iso(NOW - 48 * 3600e3) },
    { id: 'b3', name: 'Draft', state: 'draft', join_url: null, created_at: iso(NOW - 48 * 3600e3) }],
  outbox: [
    { id: 'm1', status: 'failed', template_key: 'receipt', to_email: 'a@x.com', created_at: iso(NOW - 2 * 3600e3), registration_id: 'r2', last_error: 'smtp down' },
    { id: 'm2', status: 'bounced', template_key: 'receipt', to_email: 'test@example.com', created_at: iso(NOW - 2 * 3600e3) },
    { id: 'm3', status: 'sent', template_key: 'receipt', to_email: 'a@x.com', created_at: iso(NOW - 2 * 3600e3) }]
};
t('work queue: oldest first, all row types, required row shape', () => {
  const q = H.buildWorkQueue({ ...queueInput, showTest: false });
  const types = q.map((r) => r.type);
  assert.deepStrictEqual(types, ['waitlisted', 'batch_no_join_link', 'batch_no_host',
    'email_failed', 'unanswered_request', 'invitation_expiring']);
  q.forEach((r) => {
    ['type', 'item', 'since', 'owner', 'registration_id', 'batch_id'].forEach((k) =>
      assert.ok(k in r, k + ' missing'));
  });
  assert.strictEqual(q[0].registration_id, 'r1');
  assert.strictEqual(q[5].expires_at, iso(NOW + 24 * 3600e3)); // <48h only, not 72h/responded
});
t('work queue: test rows hidden by default, shown with show_test', () => {
  const hidden = H.buildWorkQueue({ ...queueInput, showTest: false });
  assert.ok(!hidden.some((r) => r.registration_id === 'rt'));
  assert.ok(!hidden.some((r) => r.type === 'email_bounced'));
  const shown = H.buildWorkQueue({ ...queueInput, showTest: true });
  assert.ok(shown.some((r) => r.registration_id === 'rt'));
  assert.ok(shown.some((r) => r.type === 'email_bounced'));
  assert.strictEqual(shown[0].registration_id, 'rt'); // oldest overall
});

/* ---- pure: waitlist conversion ---- */
t('waitlist conversion: converted/ever, No data on zero denominator', () => {
  const regs = [{ id: 'a', status: 'confirmed' }, { id: 'b', status: 'waitlisted' },
    { id: 'c', status: 'requested' }, { id: 'd', status: 'confirmed' }];
  const events = [
    { registration_id: 'a', from_status: null, to_status: 'waitlisted' },
    { registration_id: 'a', from_status: 'waitlisted', to_status: 'confirmed' },
    { registration_id: 'c', from_status: 'waitlisted', to_status: 'requested' },
    { registration_id: 'zz', from_status: 'waitlisted', to_status: 'confirmed' }]; // unknown reg ignored
  const conv = H.waitlistConversion(regs, events);
  assert.strictEqual(conv.ever_waitlisted, 3); // a, b, c
  assert.strictEqual(conv.converted, 2);
  assert.strictEqual(conv.pct, 66.7); assert.strictEqual(conv.label, '66.7%');
  const none = H.waitlistConversion([{ id: 'd', status: 'confirmed' }], []);
  assert.strictEqual(none.pct, null); assert.strictEqual(none.label, 'No data');
  assert.strictEqual(none.denominator, 0);
});
t('normalizeSamplePages shapes strings/objects, rejects non-array', () => {
  assert.strictEqual(H.normalizeSamplePages('nope'), null);
  assert.deepStrictEqual(H.normalizeSamplePages(['Hello', { title: 'T', text: 'Body' }]),
    [{ page: 1, title: null, body: 'Hello', image_url: null },
     { page: 2, title: 'T', body: 'Body', image_url: null }]);
});

/* ---- handler tests with stubbed Supabase REST ---- */
function mockRes() {
  return { statusCode: 0, body: null, headers: {},
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    setHeader(k, v) { this.headers[k] = v; } };
}
function stubFetch(handler) {
  const calls = [];
  global.fetch = async (url, opts) => {
    calls.push({ url: String(url), opts: opts || {} });
    const r = handler(String(url), opts || {}) || { ok: true, status: 200, data: [] };
    return { ok: r.ok, status: r.status,
      text: async () => (typeof r.data === 'string' ? r.data : JSON.stringify(r.data)),
      json: async () => r.data };
  };
  return calls;
}
const owner = (action, extra) => ({ method: 'POST',
  body: { action, password: 'test-admin-password', ...(extra || {}) } });

(async () => {
  let n = 0;
  const ok = (name) => { n++; console.log('ok -', name); };

  // Dashboard handler: counts/queue honor show_test.
  const dashRegs = queueInput.registrations;
  stubFetch((url) => {
    if (url.includes('workshop_registrations')) return { ok: true, status: 200, data: dashRegs };
    if (url.includes('workshop_invitations')) return { ok: true, status: 200, data: queueInput.invitations };
    if (url.includes('workshop_batches')) return { ok: true, status: 200, data: queueInput.batches };
    if (url.includes('workshop_outbox')) return { ok: true, status: 200, data: queueInput.outbox };
    return { ok: true, status: 200, data: [] };
  });
  let res = mockRes();
  await admin(owner('dashboard'), res);
  assert.strictEqual(res.body.ok, true);
  assert.strictEqual(res.body.show_test, false);
  assert.strictEqual(res.body.test_hidden, 1);
  assert.strictEqual(res.body.counts.total, 3);
  assert.ok(!res.body.work_queue.some((r) => r.registration_id === 'rt'));
  res = mockRes();
  await admin(owner('dashboard', { show_test: true }), res);
  assert.strictEqual(res.body.test_hidden, 0);
  assert.strictEqual(res.body.counts.total, 4);
  assert.ok(res.body.work_queue.some((r) => r.registration_id === 'rt'));
  ok('dashboard handler show_test / test_hidden / queue filtering');

  // Reports handler: waitlist conversion + No data.
  stubFetch((url) => {
    if (url.includes('workshop_status_events')) return { ok: true, status: 200, data: [
      { registration_id: 'a', from_status: 'waitlisted', to_status: 'confirmed' }] };
    if (url.includes('workshop_registrations')) return { ok: true, status: 200, data: [
      { id: 'a', status: 'confirmed', email: 'a@x.com' },
      { id: 'b', status: 'waitlisted', email: 'b@x.com' },
      { id: 't', status: 'waitlisted', email: 'test@example.com' }] };
    return { ok: true, status: 200, data: [] };
  });
  res = mockRes();
  await admin(owner('reports'), res);
  assert.strictEqual(res.body.waitlist_conversion.pct, 50);
  assert.strictEqual(res.body.metrics.waitlist_conversion_label, '50%');
  assert.strictEqual(res.body.test_hidden, 1);
  stubFetch(() => ({ ok: true, status: 200, data: [] }));
  res = mockRes();
  await admin(owner('reports'), res);
  assert.strictEqual(res.body.waitlist_conversion.label, 'No data');
  assert.strictEqual(res.body.metrics.waitlist_conversion_pct, null);
  ok('reports waitlist conversion incl. No data');

  // Payments: table missing + no gateway -> honest empty; refund blocked.
  stubFetch((url) => url.includes('workshop_orders')
    ? { ok: false, status: 404, data: { message: 'relation does not exist' } }
    : { ok: true, status: 200, data: [] });
  res = mockRes();
  await admin(owner('payments_list'), res);
  assert.strictEqual(res.body.ok, true);
  assert.deepStrictEqual(res.body.orders, []);
  assert.strictEqual(res.body.gateway_configured, false);
  assert.strictEqual(res.body.orders_available, false);
  res = mockRes();
  await admin(owner('payment_refund', { payment_id: 'pay_123' }), res);
  assert.strictEqual(res.body.ok, false);
  assert.strictEqual(res.body.code, 'gateway_not_configured');
  ok('payments_list empty+gateway flag; refund honest error without keys');

  // MFA: owner enrol -> verify -> login needs_totp -> login with code.
  let settingsRow = null; // owner MFA row in workshop_staff_roles (email='owner')
  stubFetch((url, opts) => {
    if (url.includes('workshop_staff_roles')) {
      if ((opts.method || 'GET') === 'POST') {
        settingsRow = { ...(settingsRow || {}), ...JSON.parse(opts.body) };
        return { ok: true, status: 201, data: [settingsRow] };
      }
      return { ok: true, status: 200, data: settingsRow ? [settingsRow] : [] };
    }
    return { ok: true, status: 200, data: [] };
  });
  res = mockRes();
  await admin(owner('mfa_enrol'), res);
  assert.strictEqual(res.body.ok, true);
  assert.ok(res.body.secret && res.body.otpauth_url.includes('otpauth://totp/'));
  assert.strictEqual(res.body.recovery_codes.length, 10);
  assert.strictEqual(res.body.mfa_enabled, false);
  const secret = res.body.secret;
  const recovery = res.body.recovery_codes[0];
  assert.ok(!JSON.stringify(settingsRow).includes(secret), 'secret must be encrypted at rest');
  res = mockRes();
  await admin(owner('mfa_verify', { code: '000000' === V2.totpAt(secret) ? '111111' : '000000' }), res);
  assert.strictEqual(res.body.ok, false);
  res = mockRes();
  await admin(owner('mfa_verify', { code: V2.totpAt(secret) }), res);
  assert.strictEqual(res.body.mfa_enabled, true);
  res = mockRes();
  await admin(owner('login'), res);
  assert.strictEqual(res.statusCode, 401);
  assert.deepStrictEqual(
    { ok: res.body.ok, needs_totp: res.body.needs_totp }, { ok: false, needs_totp: true });
  res = mockRes();
  await admin(owner('login', { totp: V2.totpAt(secret) }), res);
  assert.strictEqual(res.body.ok, true); assert.strictEqual(res.body.mfa_enabled, true);
  // Recovery code works once, then is consumed.
  res = mockRes();
  await admin(owner('login', { totp: recovery }), res);
  assert.strictEqual(res.body.ok, true);
  res = mockRes();
  await admin(owner('login', { totp: recovery }), res);
  assert.strictEqual(res.body.ok, false); assert.strictEqual(res.body.needs_totp, true);
  ok('mfa enrol/verify/login gate + single-use recovery code');

  // Staff login with totp_enabled requires code (staff row path).
  const staffSecret = V2.generateTotpSecret();
  const salt = 'testsalt';
  const staffRow = { id: 's1', email: 'ops@example.com', role: 'operations', active: true,
    password_hash: salt + ':' + crypto.scryptSync('staff-password-1', salt, 64).toString('hex'),
    totp_enabled: true, totp_secret_enc: V2.encryptTotpSecret(staffSecret),
    recovery_code_hashes: [] };
  stubFetch((url) => url.includes('workshop_staff_roles')
    ? { ok: true, status: 200, data: [staffRow] }
    : { ok: true, status: 200, data: [] });
  res = mockRes();
  await admin({ method: 'POST', body: { action: 'login', email: 'ops@example.com', password: 'staff-password-1' } }, res);
  assert.strictEqual(res.body.needs_totp, true);
  res = mockRes();
  await admin({ method: 'POST', body: { action: 'login', email: 'ops@example.com',
    password: 'staff-password-1', totp: V2.totpAt(staffSecret) } }, res);
  assert.strictEqual(res.body.ok, true); assert.strictEqual(res.body.role, 'operations');
  ok('staff totp_enabled login gate');

  // Book samples save/read via workshop_book_samples (position/title/body).
  let sampleRows = [];
  stubFetch((url, opts) => {
    const method = opts.method || 'GET';
    if (url.includes('workshop_book_samples')) {
      if (method === 'DELETE') { sampleRows = []; return { ok: true, status: 204, data: [] }; }
      if (method === 'POST') { sampleRows.push(JSON.parse(opts.body)); return { ok: true, status: 201, data: [] }; }
      return { ok: true, status: 200, data: sampleRows };
    }
    if (url.includes('workshop_books')) {
      if (method === 'PATCH') return { ok: false, status: 400, data: { message: 'sample_pages column does not exist' } };
      return { ok: true, status: 200, data: [{ slug: 'econ', title: 'Econ' }] };
    }
    return { ok: false, status: 404, data: [] };
  });
  res = mockRes();
  await admin(owner('book_samples_save', { slug: 'econ', sample_pages: ['Page one'] }), res);
  assert.strictEqual(res.body.ok, true);
  assert.strictEqual(res.body.source, 'workshop_book_samples');
  assert.strictEqual(res.body.sample_pages[0].body, 'Page one');
  assert.strictEqual(sampleRows[0].position, 1);
  res = mockRes();
  await admin(owner('book_samples', { slug: 'econ' }), res);
  assert.strictEqual(res.body.source, 'workshop_book_samples');
  assert.strictEqual(res.body.sample_pages.length, 1);
  assert.strictEqual(res.body.sample_pages[0].page, 1);
  ok('book_samples save/read');

  // Upload signed URL: bucket missing honest error, then success shape.
  stubFetch((url) => url.includes('/storage/v1/')
    ? { ok: false, status: 404, data: { message: 'Bucket not found' } }
    : { ok: true, status: 200, data: [] });
  res = mockRes();
  await admin(owner('upload_signed_url', { filename: 'sample.pdf' }), res);
  assert.strictEqual(res.body.ok, false); assert.strictEqual(res.body.code, 'bucket_missing');
  stubFetch((url) => url.includes('/storage/v1/')
    ? { ok: true, status: 200, data: { url: '/object/upload/sign/workshop-files/uploads/x-sample.pdf?token=abc' } }
    : { ok: true, status: 200, data: [] });
  res = mockRes();
  await admin(owner('upload_signed_url', { filename: 'sample.pdf', folder: 'books' }), res);
  assert.strictEqual(res.body.ok, true);
  assert.strictEqual(res.body.bucket, 'workshop-files');
  assert.ok(res.body.path.startsWith('books/') && res.body.path.endsWith('-sample.pdf'));
  assert.ok(res.body.signed_url.startsWith('https://example.supabase.co/storage/v1/object/upload/sign/'));
  assert.strictEqual(res.body.method, 'PUT');
  res = mockRes();
  await admin(owner('upload_signed_url', { filename: 'evil.exe' }), res);
  assert.strictEqual(res.body.ok, false);
  ok('upload_signed_url bucket-missing + success + ext guard');

  // Registrations: test=true for backend-test source and test email.
  const inserted = [];
  stubFetch((url, opts) => {
    if (url.includes('workshop_registrations') && (opts.method || 'GET') === 'POST') {
      const row = JSON.parse(opts.body); inserted.push(row);
      return { ok: true, status: 201, data: [{ id: 'reg1', ...row }] };
    }
    if (url.includes('workshop_learners')) return { ok: true, status: 201, data: [{ id: 'l1' }] };
    if (url.includes('workshop_outbox')) return { ok: true, status: 201, data: [{ id: 'o1' }] };
    return { ok: true, status: 200, data: [] };
  });
  res = mockRes();
  await registrations({ method: 'POST', body: { fullName: 'Real Name', email: 'real@example.com',
    offering: 'data-analyst-program', consent: true, source: 'backend-test' } }, res);
  assert.strictEqual(res.body.ok, true); assert.strictEqual(res.body.test, true);
  assert.strictEqual(inserted[0].test, true); assert.strictEqual(inserted[0].source, 'backend-test');
  res = mockRes();
  await registrations({ method: 'POST', body: { fullName: 'Real Name', email: 'test@example.com',
    offering: 'data-analyst-program', consent: true, source: 'workshop_enroll' } }, res);
  assert.strictEqual(inserted[1].test, true);
  res = mockRes();
  await registrations({ method: 'POST', body: { fullName: 'Real Name', email: 'real2@example.com',
    offering: 'data-analyst-program', consent: true } }, res);
  assert.strictEqual(inserted[2].test, false); assert.strictEqual(res.body.test, false);
  ok('registrations test-flag: backend-test source / test email / normal');

  console.log('\n' + (passed + n) + ' tests passed (' + passed + ' pure + ' + n + ' handler)');
})().catch((e) => { console.error(e); process.exit(1); });
