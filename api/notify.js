// POST /workshop/api/notify {email, book, consent} — ebook Notify me.
// Book-specific opt-in, deduplicated by book+email, separate from registrations.
var L = require('./_lib.js');
var BOOKS = { 'economics-of-digital-labor': 'The Economics of Digital Labor' };
module.exports = async function handler(req, res) {
  if (req.method !== 'POST') { res.status(405).json({ ok: false }); return; }
  var body = req.body || {};
  if (L.clean(body.website, 200)) { res.status(200).json({ ok: true }); return; }
  var email = L.clean(body.email, 254).toLowerCase();
  var book = L.clean(body.book, 120);
  if (!L.isEmail(email) || !BOOKS[book] || body.consent !== true) {
    res.status(400).json({ ok: false, message: 'Please enter a valid email and tick consent.' }); return;
  }
  var r = await L.sb('workshop_book_subscriptions?on_conflict=book_slug,email', {
    method: 'POST',
    headers: { 'Prefer': 'resolution=ignore-duplicates,return=representation' },
    body: { book_slug: book, email: email, consent_version: 'v1', source: 'ebook_page' }
  });
  if (!r.ok) { res.status(502).json({ ok: false, message: 'Unable to save. Please retry.' }); return; }
  var inserted = Array.isArray(r.data) && r.data.length;
  if (inserted) {
    await L.queueEmail({
      unique_key: 'book-notify:' + book + ':' + L.dedupeKey([email]),
      template_key: 'book_notify_confirmation', to_email: email,
      subject: 'Unschool AI — you are on the list for ' + BOOKS[book],
      body_text: 'Hello,\n\nWe will email you once when ' + BOOKS[book] +
        ' is available. This is separate from workshop registrations.\n\nUnschool AI'
    });
  }
  res.status(200).json({ ok: true, duplicate: !inserted });
};
