// GET /workshop/api/verify?code=XXXX — public certificate verification.
// Returns only learner name, offering, date and status. Nothing private.
var L = require('./_lib.js');
module.exports = async function handler(req, res) {
  if (req.method !== 'GET') { res.status(405).json({ ok: false }); return; }
  var code = L.clean((req.query || {}).code, 80).toUpperCase();
  if (!code) { res.status(400).json({ ok: false, message: 'Enter a certificate code.' }); return; }
  var r = await L.sb('workshop_certificates?verification_code=eq.' + L.enc(code) +
    '&select=certificate_number,learner_name,offering_title,level,hours,issued_at,status,revoked_at&limit=1');
  if (!r.ok) { res.status(502).json({ ok: false, message: 'Verification lookup failed. Please retry.' }); return; }
  if (!Array.isArray(r.data) || !r.data.length) {
    res.status(404).json({ ok: false, valid: false, message: 'No certificate found for this code.' }); return;
  }
  var c = r.data[0];
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ ok: true, valid: c.status === 'issued', certificate: c });
};
