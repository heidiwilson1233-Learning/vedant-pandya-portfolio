// GET /workshop/api/content?type=page|exercise|book — published content only.
var L = require('./_lib.js');
module.exports = async function handler(req, res) {
  if (req.method !== 'GET') { res.status(405).json({ ok: false }); return; }
  var type = L.clean((req.query || {}).type, 30) || 'page';
  if (['page', 'exercise', 'book', 'faq'].indexOf(type) < 0) {
    res.status(400).json({ ok: false, message: 'Unknown content type.' }); return;
  }
  var r = await L.sb('workshop_content?type=eq.' + L.enc(type) +
    '&state=eq.published&select=slug,title,body,meta,revision,updated_at&order=slug.asc');
  if (!r.ok) { res.status(200).json({ ok: true, source: 'static', items: [] }); return; }
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ ok: true, source: 'database', items: r.data || [] });
};
