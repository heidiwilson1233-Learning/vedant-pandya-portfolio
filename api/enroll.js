// POST /workshop/api/enroll (rewritten to /api/enroll by vercel.json)
// Saves Unschool AI workshop registrations to Supabase.
// Secrets live only in Vercel env vars: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
// The service-role key must never appear in this repo or in browser code.

function clean(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, message: 'Method not allowed' });
    return;
  }

  var url = process.env.SUPABASE_URL;
  var key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    res.status(500).json({ ok: false, message: 'Registration is not connected yet. Please contact Vedant.' });
    return;
  }

  var body = req.body || {};

  // Honeypot: real visitors never fill the hidden "website" field.
  if (clean(body.website, 200)) {
    res.status(200).json({ ok: true });
    return;
  }

  var fullName = clean(body.fullName, 90);
  var email = clean(body.email, 254).toLowerCase();
  var workshop = clean(body.workshop, 120);
  var level = clean(body.level, 60);
  var country = clean(body.country, 10);
  var timeZone = clean(body.time_zone, 80);
  var sessionId = clean(body.session_id, 120) || null;

  if (fullName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !/^[a-z0-9][a-z0-9-]*$/.test(workshop) || body.consent !== true) {
    res.status(400).json({ ok: false, message: 'Please review your details and try again.' });
    return;
  }

  try {
    var r = await fetch(url.replace(/\/$/, '') + '/rest/v1/workshop_registrations', {
      method: 'POST',
      headers: {
        'apikey': key,
        ...(key.indexOf('sb_') === 0 ? {} : { 'Authorization': 'Bearer ' + key }),
        'Content-Type': 'application/json',
        'Prefer': 'return=minimal'
      },
      body: JSON.stringify({
        full_name: fullName,
        email: email,
        workshop: workshop,
        level: level || null,
        country: country || null,
        time_zone: timeZone || null,
        session_id: sessionId,
        consent: true,
        status: sessionId ? 'requested' : 'waitlisted',
        source: 'workshop_enroll'
      })
    });
    if (!r.ok) {
      res.status(502).json({ ok: false, message: 'Unable to save your registration. Please retry or contact Vedant.' });
      return;
    }
    res.status(200).json({ ok: true });
  } catch (e) {
    res.status(502).json({ ok: false, message: 'Unable to save your registration. Please retry or contact Vedant.' });
  }
};
