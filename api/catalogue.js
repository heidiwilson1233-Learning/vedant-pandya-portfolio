// GET /workshop/api/catalogue[?id=offering-id] — public catalogue.
// DB rows win when the backend-plan SQL has run; embedded catalogue is the
// honest fallback so public pages never break pre-migration.
var L = require('./_lib.js');
module.exports = async function handler(req, res) {
  if (req.method !== 'GET') { res.status(405).json({ ok: false }); return; }
  var id = L.clean((req.query || {}).id, 120);
  var items = null, source = 'embedded';
  var r = await L.sb('workshop_offerings?visibility=neq.draft&archived=eq.false&select=*&order=display_order.asc,title.asc');
  if (r.ok && Array.isArray(r.data) && r.data.length) { items = r.data; source = 'database'; }
  else items = L.CATALOG.map(function (i) {
    var fee = L.feeFor(i);
    return { id: i.id, slug: i.slug, kind: i.kind, title: i.title, level: i.level || null,
      hours: i.hours, fee_minor: fee.fee_minor, currency: fee.currency, fee_state: fee.fee_state,
      enrolment_mode: 'waitlist', visibility: 'public' };
  });
  res.setHeader('Cache-Control', 'no-store');
  if (id) {
    var one = items.find(function (i) { return i.id === id; });
    if (!one) { res.status(404).json({ ok: false, code: 'offering_unavailable', message: 'That offering is unavailable.' }); return; }
    res.status(200).json({ ok: true, source: source, offering: one }); return;
  }
  res.status(200).json({ ok: true, source: source, count: items.length, offerings: items });
};
