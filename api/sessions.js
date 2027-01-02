// GET /workshop/api/sessions (rewritten to /api/sessions by vercel.json)
// Returns published Unschool AI sessions from Supabase.
// An empty list is valid: the enroll page then offers the waitlist.
// Secrets live only in Vercel env vars: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.status(405).json({ sessions: [] });
    return;
  }

  var url = process.env.SUPABASE_URL;
  var key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    res.status(200).json({ sessions: [] });
    return;
  }

  try {
    var query = '/rest/v1/workshop_sessions' +
      '?select=id,workshop,level,title,starts_at,time_zone,duration_minutes,revision' +
      '&state=eq.published&order=starts_at.asc';
    var r = await fetch(url.replace(/\/$/, '') + query, {
      headers: {
        'apikey': key,
        ...(key.indexOf('sb_') === 0 ? {} : { 'Authorization': 'Bearer ' + key })
      }
    });
    if (!r.ok) {
      res.status(200).json({ sessions: [] });
      return;
    }
    var rows = await r.json();
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ sessions: Array.isArray(rows) ? rows : [] });
  } catch (e) {
    res.status(200).json({ sessions: [] });
  }
};
