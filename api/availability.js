// GET /workshop/api/availability?offering=<id>
// States: open / full / closed / no-dates. Lookup failure is a distinct 502.
var L = require('./_lib.js');
module.exports = async function handler(req, res) {
  if (req.method !== 'GET') { res.status(405).json({ ok: false }); return; }
  var offering = L.resolveOffering((req.query || {}).offering, (req.query || {}).level);
  if (!offering) { res.status(404).json({ ok: false, code: 'offering_unavailable' }); return; }
  if (!L.sbConfig()) { res.status(502).json({ ok: false, code: 'lookup_failed', message: 'Schedule lookup failed. Please retry.' }); return; }
  var r = await L.sb('workshop_batches?offering_id=eq.' + L.enc(offering.id) +
    '&state=eq.published&select=id,name,capacity,booking_deadline,fee_override_minor,currency,time_zone&order=created_at.asc');
  if (!r.ok) { res.status(502).json({ ok: false, code: 'lookup_failed', message: 'Schedule lookup failed. Please retry.' }); return; }
  var batches = [];
  for (var i = 0; i < (r.data || []).length; i++) {
    var b = r.data[i];
    var s = await L.sb('workshop_sessions?batch_id=eq.' + L.enc(b.id) +
      '&state=eq.published&starts_at=gte.' + L.enc(new Date().toISOString()) +
      '&select=id,title,starts_at,duration_minutes,time_zone&order=starts_at.asc');
    var sessions = s.ok && Array.isArray(s.data) ? s.data : [];
    if (!sessions.length) continue;
    var c = await L.sb('workshop_registrations?batch_id=eq.' + L.enc(b.id) +
      '&status=eq.confirmed&archived=eq.false&select=id');
    var confirmed = c.ok && Array.isArray(c.data) ? c.data.length : 0;
    var remaining = L.remainingSeats(b.capacity, confirmed, 0);
    var closed = b.booking_deadline && new Date(b.booking_deadline) < new Date();
    batches.push({ id: b.id, name: b.name, capacity: b.capacity, confirmed: confirmed,
      remaining: remaining, booking_deadline: b.booking_deadline,
      state: closed ? 'closed' : (remaining === 0 ? 'full' : 'open'), sessions: sessions });
  }
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ ok: true, offering: offering.id,
    state: batches.length ? (batches.some(function (b) { return b.state === 'open'; }) ? 'open' : batches[0].state) : 'no-dates',
    batches: batches });
};
