// /workshop/api/cron-reminders — session reminders (24h and 1h before).
// Auth: CRON_SECRET via "Authorization: Bearer <secret>" (Vercel Cron sends
// this automatically when CRON_SECRET is set) or ?secret= for manual runs.
// Idempotent: workshop_reminders.unique_key + outbox unique_key, so re-runs
// and overlapping crons never double-send. Cancelled/elapsed are skipped.
var L = require('./_lib.js');
var V = require('./_v2.js');

async function rows(path) {
  var r = await L.sb(path);
  return r.ok && Array.isArray(r.data) ? r.data : null;
}
function authorised(req) {
  var secret = process.env.CRON_SECRET;
  if (!secret) return false;
  var auth = (req.headers && req.headers.authorization) || '';
  if (auth === 'Bearer ' + secret) return true;
  try {
    var q = new URL(req.url || '/', 'http://x').searchParams.get('secret');
    return !!q && V.safeEqualHex(q, secret);
  } catch (e) { return false; }
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.status(405).json({ ok: false, message: 'Method not allowed' }); return;
  }
  if (!process.env.CRON_SECRET) {
    res.status(500).json({ ok: false, message: 'CRON_SECRET is not set in Vercel yet.' }); return;
  }
  if (!authorised(req)) {
    res.status(401).json({ ok: false, message: 'Unauthorised.' }); return;
  }
  if (!L.sbConfig()) {
    res.status(500).json({ ok: false, message: 'Supabase is not connected yet.' }); return;
  }
  var now = Date.now();
  var counts = { meetings: 0, confirmed: 0, queued: 0, duplicates: 0, skipped: 0 };
  try {
    var until = new Date(now + 25 * 3600000).toISOString();
    var meetings = await rows('workshop_sessions?state=in.(published,rescheduled)' +
      '&starts_at=gte.' + L.enc(new Date(now).toISOString()) +
      '&starts_at=lte.' + L.enc(until) +
      '&select=id,batch_id,title,starts_at,duration_minutes,time_zone,state,join_url,offering_id,workshop&order=starts_at.asc&limit=200');
    if (meetings === null) {
      res.status(502).json({ ok: false, message: 'Sessions table unavailable. Has the backend SQL been run?' });
      return;
    }
    // Probe reminders table once; be honest if the v2 SQL has not run.
    var probe = await L.sb('workshop_reminders?select=id&limit=1');
    if (!probe.ok) {
      res.status(502).json({ ok: false, counts: counts,
        message: 'workshop_reminders table missing. Run supabase/backend-v2-schema.sql first.' });
      return;
    }
    for (var i = 0; i < meetings.length; i++) {
      var m = meetings[i];
      var kinds = V.remindersDue(m.starts_at, now);
      if (!kinds.length || !m.batch_id) { counts.skipped++; continue; }
      counts.meetings++;
      var batchRows = await rows('workshop_batches?id=eq.' + L.enc(m.batch_id) +
        '&select=id,name,state,join_url,time_zone&limit=1');
      var batch = batchRows && batchRows.length ? batchRows[0] : null;
      if (!batch || batch.state === 'cancelled') { counts.skipped++; continue; }
      var regs = await rows('workshop_registrations?batch_id=eq.' + L.enc(m.batch_id) +
        '&status=eq.confirmed&archived=eq.false&test=eq.false' +
        '&select=id,full_name,email,reference,offering_id,workshop&limit=500') || [];
      counts.confirmed += regs.length;
      var when = new Date(m.starts_at).toLocaleString('en-IN', {
        timeZone: m.time_zone || batch.time_zone || 'Asia/Kolkata',
        weekday: 'short', day: 'numeric', month: 'short',
        hour: 'numeric', minute: '2-digit' });
      var joinUrl = m.join_url || batch.join_url || null;
      for (var j = 0; j < regs.length; j++) {
        for (var k = 0; k < kinds.length; k++) {
          var kind = kinds[k];
          var key = V.reminderKey(m.id, regs[j].id, kind);
          var ins = await L.sb('workshop_reminders?on_conflict=unique_key', {
            method: 'POST',
            headers: { 'Prefer': 'resolution=ignore-duplicates,return=representation' },
            body: { unique_key: key, kind: kind, session_id: m.id,
              registration_id: regs[j].id, scheduled_for: m.starts_at } });
          if (!ins.ok) { counts.skipped++; continue; }
          if (!Array.isArray(ins.data) || !ins.data.length) { counts.duplicates++; continue; }
          var mail = await L.queueEmail({ unique_key: key,
            template_key: 'session_reminder_' + kind,
            to_email: regs[j].email, registration_id: regs[j].id,
            subject: 'Unschool AI — ' + (kind === '1h' ? 'starting in about an hour' : 'tomorrow') +
              ': ' + (m.title || batch.name),
            body_text: 'Hello ' + regs[j].full_name + ',\n\nReminder: ' +
              (m.title || batch.name) + ' starts ' + when + ' (' +
              (m.time_zone || batch.time_zone || 'Asia/Kolkata') + ').' +
              (joinUrl ? '\nJoining link: ' + joinUrl
                : '\nJoining details are in your learner portal.') +
              '\nReference: ' + (regs[j].reference || '') +
              '\n\nUnschool AI — Learn by doing. Build what matters.' });
          if (mail.queued && !mail.duplicate) counts.queued++;
          else if (mail.duplicate) counts.duplicates++;
          else counts.skipped++;
        }
      }
    }
    res.status(200).json({ ok: true, counts: counts, email_configured: L.senderConfigured() });
  } catch (e) {
    res.status(502).json({ ok: false, counts: counts, message: 'Reminder run failed.' });
  }
};
