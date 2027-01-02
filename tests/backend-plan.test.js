// Local unit tests for backend-plan pure logic. Run: node tests/backend-plan.test.js
const assert = require('assert');
const crypto = require('crypto');
const L = require('../api/_lib.js');
let passed = 0;
function t(name, fn) { fn(); passed++; console.log('ok -', name); }

t('catalogue has 38 offerings', () => assert.strictEqual(L.CATALOG.length, 38));
t('data analyst program fee/hours agree with plan example', () => {
  const o = L.resolveOffering('data-analyst-program');
  assert.strictEqual(o.hours, 60); assert.strictEqual(o.fee, 12999);
  assert.strictEqual(L.feeFor(o).fee_minor, 1299900);
});
t('legacy excel-reporting + level resolves, never falls back', () => {
  assert.strictEqual(L.resolveOffering('excel-reporting', 'Intermediate').id, 'excel-intermediate');
  assert.strictEqual(L.resolveOffering('ai-for-beginners/workshop/Beginner').id, 'ai-for-beginners-beginner');
  assert.strictEqual(L.resolveOffering('no-such-thing'), null);
});
t('fee announced later when catalogue fee missing', () => {
  const o = L.resolveOffering('ai-for-beginners-beginner');
  assert.strictEqual(L.feeFor(o).fee_state, 'announced_later');
  assert.strictEqual(L.feeFor(o).fee_minor, null);
});
t('capacity: last seat math', () => {
  assert.strictEqual(L.remainingSeats(10, 9, 0), 1);
  assert.strictEqual(L.remainingSeats(10, 10, 0), 0);
  assert.strictEqual(L.remainingSeats(null, 5, 0), null);
});
t('derive status: no dates -> waitlist, open -> requested, full -> waitlist', () => {
  const o = L.resolveOffering('ai-for-beginners-beginner');
  assert.strictEqual(L.deriveStatus(o, null).status, 'waitlisted');
  assert.strictEqual(L.deriveStatus(o, { state: 'published', capacity: 10, confirmed: 3 }).status, 'requested');
  assert.strictEqual(L.deriveStatus(o, { state: 'published', capacity: 10, confirmed: 10 }).reason, 'batch_full');
  assert.strictEqual(L.deriveStatus(o, { state: 'draft', capacity: 10, confirmed: 0 }).status, 'waitlisted');
  assert.strictEqual(L.deriveStatus(o, { state: 'published', capacity: 10, confirmed: 0, booking_deadline: '2020-01-01' }).reason, 'deadline_passed');
});
t('status transitions guard illegal moves', () => {
  assert.ok(L.canTransition('waitlisted', 'requested'));
  assert.ok(L.canTransition('confirmed', 'cancelled'));
  assert.ok(!L.canTransition('cancelled', 'confirmed'));
});
t('reference format + dedupe key stable', () => {
  assert.ok(/^UA-20270102-[0-9A-F]{6}$/.test(L.makeReference(new Date('2027-01-02T00:00:00Z'), 'abcdef1234')));
  assert.strictEqual(L.dedupeKey(['a', 'b']), L.dedupeKey(['a', 'b']));
  assert.notStrictEqual(L.dedupeKey(['a', 'b']), L.dedupeKey(['a', 'c']));
});
t('csv formula neutralised', () => {
  assert.strictEqual(L.csvCell('=2+2'), '"\'=2+2"');
  assert.strictEqual(L.csvCell('a"b'), '"a""b"');
});
t('metrics definitions incl. zero denominator', () => {
  const m = L.metrics(
    [{ email: 'a@x.com', status: 'confirmed', batch_id: 'b1' }, { email: 'a@x.com', status: 'waitlisted' }, { email: 'b@x.com', status: 'cancelled', archived: true }],
    [{ id: 'b1', state: 'published', capacity: 10 }],
    [{ state: 'published' }, { state: 'draft' }],
    [{ status: 'sent' }, { status: 'failed' }, { status: 'no_sender' }],
    [{ mark: 'present' }, { mark: 'absent' }]);
  assert.strictEqual(m.total_registrations, 2);
  assert.strictEqual(m.distinct_learners, 1);
  assert.strictEqual(m.seat_utilisation_pct, 10);
  assert.strictEqual(m.email_failure_pct, 50);
  assert.strictEqual(m.attendance_pct, 50);
  assert.strictEqual(L.metrics([], [], [], [], []).seat_utilisation_pct, null);
});
t('webhook signature verify (svix style)', () => {
  const secret = 'whsec_' + Buffer.from('test-secret-key').toString('base64');
  const body = '{"type":"email.delivered"}';
  const sig = crypto.createHmac('sha256', Buffer.from('test-secret-key'))
    .update('msg_1.123.' + body).digest('base64');
  assert.ok(L.verifyWebhook(secret, 'msg_1', '123', body, 'v1,' + sig));
  assert.ok(!L.verifyWebhook(secret, 'msg_1', '123', body, 'v1,invalid'));
});
t('email provider order: Zoho SMTP first', () => {
  const saved = { ...process.env };
  delete process.env.SMTP_USER; delete process.env.SMTP_PASS;
  delete process.env.ZEPTOMAIL_API_KEY; delete process.env.RESEND_API_KEY;
  assert.strictEqual(L.emailProvider(), null);
  process.env.RESEND_API_KEY = 'x'; assert.strictEqual(L.emailProvider(), 'resend');
  process.env.ZEPTOMAIL_API_KEY = 'x'; assert.strictEqual(L.emailProvider(), 'zeptomail');
  process.env.SMTP_USER = 'vedant@getkalsha.com'; process.env.SMTP_PASS = 'x';
  assert.strictEqual(L.emailProvider(), 'zoho_smtp');
  process.env = saved;
});
t('token hash is not the token', () => {
  assert.notStrictEqual(L.hashToken('secret-token'), 'secret-token');
  assert.strictEqual(L.hashToken('a'), L.hashToken('a'));
});
console.log('\n' + passed + ' tests passed');

/* Handler tests with stubbed Supabase REST (no network, no real data). */
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_test';
process.env.ADMIN_PASSWORD = 'test-admin-password';
const registrations = require('../api/registrations.js');
const admin = require('../api/admin.js');
function mockRes() {
  return { statusCode: 0, body: null, headers: {},
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    setHeader(k, v) { this.headers[k] = v; } };
}
(async () => {
  let n = 0;
  // Invalid offering: specific choice error, never substitutes another product.
  let res = mockRes();
  await registrations({ method: 'POST', body: { fullName: 'Test Learner', email: 't@example.com', offering: 'nope', consent: true } }, res);
  assert.strictEqual(res.statusCode, 400); assert.strictEqual(res.body.code, 'offering_unavailable'); n++;
  // Honeypot silently accepted.
  res = mockRes();
  await registrations({ method: 'POST', body: { website: 'spam', fullName: 'Bot', email: 'b@example.com', offering: 'data-analyst-program', consent: true } }, res);
  assert.strictEqual(res.body.ok, true); n++;
  // Admin: wrong password rejected, owner login accepted (no DB hit for owner).
  global.fetch = async () => ({ ok: true, status: 200, text: async () => '[]', json: async () => [] });
  res = mockRes();
  await admin({ method: 'POST', body: { action: 'login', password: 'wrong' } }, res);
  assert.strictEqual(res.statusCode, 401); n++;
  res = mockRes();
  await admin({ method: 'POST', body: { action: 'login', password: 'test-admin-password' } }, res);
  assert.strictEqual(res.body.role, 'owner'); n++;
  // Analyst role cannot list registrations (role check before DB).
  // (Staff auth needs DB; simulate by checking permission map via dashboard action with owner only here.)
  res = mockRes();
  await admin({ method: 'POST', body: { action: 'dashboard', password: 'test-admin-password' } }, res);
  assert.strictEqual(res.body.ok, true); assert.strictEqual(res.body.counts.total, 0); n++;
  console.log(n + ' handler tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
