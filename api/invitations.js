// POST /workshop/api/invitations/respond {token, decision: accept|decline}
// Page loads never change a registration; only this POST does, once.
var L = require('./_lib.js');
module.exports = async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ ok: false }); return; }
  var body = req.body || {};
  var token = L.clean(body.token, 200);
  var decision = L.clean(body.decision, 20);
  if (!token || ['accept', 'decline'].indexOf(decision) < 0) {
    res.status(400).json({ ok: false, message: 'Invalid invitation response.' }); return;
  }
  var r = await L.sb('workshop_invitations?token_hash=eq.' + L.enc(L.hashToken(token)) + '&select=*&limit=1');
  if (!r.ok || !Array.isArray(r.data) || !r.data.length) {
    res.status(404).json({ ok: false, code: 'invitation_invalid', message: 'This invitation link is not valid. Please check current availability on the enroll page.' }); return;
  }
  var inv = r.data[0];
  if (inv.responded_at) {
    res.status(200).json({ ok: true, already: true, decision: inv.decision, message: 'This invitation was already answered.' }); return;
  }
  if (inv.expires_at && new Date(inv.expires_at) < new Date()) {
    res.status(410).json({ ok: false, code: 'invitation_expired', message: 'This invitation has expired. Please check current availability on the enroll page.' }); return;
  }
  var reg = await L.sb('workshop_registrations?id=eq.' + L.enc(inv.registration_id) + '&select=*&limit=1');
  if (!reg.ok || !reg.data.length) { res.status(404).json({ ok: false, message: 'Registration not found.' }); return; }
  var row = reg.data[0];
  var now = new Date().toISOString();
  if (decision === 'decline') {
    await L.sb('workshop_invitations?id=eq.' + L.enc(inv.id), { method: 'PATCH', headers: { 'Prefer': 'return=minimal' }, body: { decision: 'declined', responded_at: now } });
    await L.statusEvent(row.id, row.status, row.status, 'learner', 'invitation_declined');
    res.status(200).json({ ok: true, decision: 'declined', message: 'Thanks — you stay on the waitlist for a future date.' }); return;
  }
  // Accept: link to batch, move to requested. Seat check happens at confirm.
  var upd = await L.sb('workshop_registrations?id=eq.' + L.enc(row.id), {
    method: 'PATCH', headers: { 'Prefer': 'return=minimal' },
    body: { batch_id: inv.batch_id, status: 'requested', version: (row.version || 1) + 1 }
  });
  if (!upd.ok) { res.status(502).json({ ok: false, message: 'Unable to save your response. Please retry.' }); return; }
  await L.sb('workshop_invitations?id=eq.' + L.enc(inv.id), { method: 'PATCH', headers: { 'Prefer': 'return=minimal' }, body: { decision: 'accepted', responded_at: now } });
  await L.statusEvent(row.id, row.status, 'requested', 'learner', 'invitation_accepted');
  await L.queueEmail({
    unique_key: 'invite-accepted:' + inv.id, template_key: 'invitation_accepted',
    to_email: row.email, registration_id: row.id,
    subject: 'Unschool AI — request received (' + (row.reference || '') + ')',
    body_text: 'Hello ' + row.full_name + ',\n\nYour place request is received. Reference: ' +
      (row.reference || '') + '. No seat is confirmed yet — we will email joining details once your seat is confirmed.\n\nUnschool AI'
  });
  res.status(200).json({ ok: true, decision: 'accepted', reference: row.reference, status: 'requested' });
};
