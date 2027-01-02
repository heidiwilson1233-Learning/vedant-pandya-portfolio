// POST /workshop/api/admin (rewritten to /api/admin by vercel.json)
// Unschool AI admin: list registrations/sessions, update status, add sessions.
// Auth: ADMIN_PASSWORD env var in Vercel, checked server-side on every request.
// Supabase secret key stays server-side only.

var crypto = require('crypto');

function clean(v, max) { return typeof v === 'string' ? v.trim().slice(0, max) : ''; }

function passwordOk(given, expected) {
  if (!given || !expected) return false;
  var a = crypto.createHash('sha256').update(given).digest();
  var b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

function headers(key) {
  var h = { 'apikey': key, 'Content-Type': 'application/json' };
  if (key.indexOf('sb_') !== 0) h['Authorization'] = 'Bearer ' + key;
  return h;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ ok: false, message: 'Method not allowed' }); return; }
  var adminPassword = process.env.ADMIN_PASSWORD;
  var url = process.env.SUPABASE_URL;
  var key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!adminPassword) { res.status(500).json({ ok: false, message: 'Admin password is not set in Vercel yet (ADMIN_PASSWORD).' }); return; }
  if (!url || !key) { res.status(500).json({ ok: false, message: 'Supabase is not connected yet.' }); return; }

  var body = req.body || {};
  if (!passwordOk(clean(body.password, 200), adminPassword)) {
    await new Promise(function (r) { setTimeout(r, 600); });
    res.status(401).json({ ok: false, message: 'Wrong admin password.' });
    return;
  }
  var base = url.replace(/\/$/, '') + '/rest/v1/';
  var action = clean(body.action, 40) || 'list';

  try {
    if (action === 'list') {
      var r1 = await fetch(base + 'workshop_registrations?select=*&order=created_at.desc&limit=500', { headers: headers(key) });
      var r2 = await fetch(base + 'workshop_sessions?select=*&order=starts_at.asc', { headers: headers(key) });
      if (!r1.ok || !r2.ok) throw new Error('supabase');
      res.status(200).json({ ok: true, registrations: await r1.json(), sessions: await r2.json() });
      return;
    }
    if (action === 'update_status') {
      var id = clean(body.id, 80);
      var status = clean(body.status, 30);
      if (!/^[0-9a-f-]{36}$/i.test(id) || ['requested', 'waitlisted', 'confirmed', 'cancelled', 'contacted'].indexOf(status) < 0) {
        res.status(400).json({ ok: false, message: 'Invalid status update.' }); return;
      }
      var ru = await fetch(base + 'workshop_registrations?id=eq.' + encodeURIComponent(id), {
        method: 'PATCH', headers: Object.assign(headers(key), { 'Prefer': 'return=minimal' }),
        body: JSON.stringify({ status: status })
      });
      if (!ru.ok) throw new Error('supabase');
      res.status(200).json({ ok: true }); return;
    }
    if (action === 'delete_registration') {
      var did = clean(body.id, 80);
      if (!/^[0-9a-f-]{36}$/i.test(did)) { res.status(400).json({ ok: false, message: 'Invalid id.' }); return; }
      var rd = await fetch(base + 'workshop_registrations?id=eq.' + encodeURIComponent(did), { method: 'DELETE', headers: headers(key) });
      if (!rd.ok) throw new Error('supabase');
      res.status(200).json({ ok: true }); return;
    }
    if (action === 'create_session') {
      var workshop = clean(body.workshop, 120);
      var title = clean(body.title, 160);
      var startsAt = clean(body.starts_at, 60);
      var state = clean(body.state, 20) || 'draft';
      if (!/^[a-z0-9][a-z0-9-]*$/.test(workshop) || !title || isNaN(Date.parse(startsAt)) ||
          ['draft', 'published', 'closed'].indexOf(state) < 0) {
        res.status(400).json({ ok: false, message: 'Please check session details.' }); return;
      }
      var sid = workshop + '-' + Date.parse(startsAt).toString(36);
      var rc = await fetch(base + 'workshop_sessions', {
        method: 'POST', headers: Object.assign(headers(key), { 'Prefer': 'return=minimal' }),
        body: JSON.stringify({
          id: sid, workshop: workshop, level: clean(body.level, 60) || null, title: title,
          starts_at: new Date(startsAt).toISOString(), time_zone: 'Asia/Kolkata',
          duration_minutes: Math.min(600, Math.max(15, parseInt(body.duration_minutes, 10) || 120)),
          state: state, revision: String(Date.now())
        })
      });
      if (!rc.ok) throw new Error('supabase');
      res.status(200).json({ ok: true, id: sid }); return;
    }
    res.status(400).json({ ok: false, message: 'Unknown action.' });
  } catch (e) {
    res.status(502).json({ ok: false, message: 'Admin request failed. Please retry.' });
  }
};
