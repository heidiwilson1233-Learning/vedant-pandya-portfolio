// GET /workshop/api/sessions — legacy contract for the enroll page.
// Published future meetings only. Failure is a distinct 502 (Retry state),
// an empty list means genuinely no dates (waitlist state).
var L = require('./_lib.js');
module.exports = async function handler(req, res) {
  if (req.method !== 'GET') { res.status(405).json({ sessions: [] }); return; }
  if (!L.sbConfig()) { res.status(502).json({ sessions: [], error: 'lookup_failed' }); return; }
  var now = L.enc(new Date().toISOString());
  var r = await L.sb('workshop_sessions?select=id,workshop,level,title,starts_at,time_zone,duration_minutes,revision,batch_id' +
    '&state=eq.published&starts_at=gte.' + now + '&order=starts_at.asc');
  if (!r.ok) {
    // Pre-migration table has no batch_id column.
    r = await L.sb('workshop_sessions?select=id,workshop,level,title,starts_at,time_zone,duration_minutes,revision' +
      '&state=eq.published&starts_at=gte.' + now + '&order=starts_at.asc');
  }
  if (!r.ok) { res.status(502).json({ sessions: [], error: 'lookup_failed' }); return; }
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ sessions: Array.isArray(r.data) ? r.data : [] });
};
