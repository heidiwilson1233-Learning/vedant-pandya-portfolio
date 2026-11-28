// POST /api/chat — proxies the portfolio chatbot to Groq.
// The API key lives in Vercel as the GROQ_API_KEY environment variable
// and never appears in this repo (GitHub push protection blocks secrets).
// The scoped system prompt lives here too, so visitors cannot change it.
module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  var key = process.env.GROQ_API_KEY;
  if (!key) {
    res.status(500).json({ error: 'GROQ_API_KEY is not set' });
    return;
  }
  var body = req.body || {};
  var messages = Array.isArray(body.messages) ? body.messages.slice(-6) : [];
  if (!messages.length) {
    res.status(400).json({ error: 'No messages' });
    return;
  }
  var SYSTEM = 'You are Vedant\u2019s AI assistant on his portfolio website. Answer only about Vedant Pandya and his work. Facts you may use: he built 8 systems — an AI customer support system; a 43-project customer-service AI roadmap; ReportFlow (automatic reports from spreadsheets); an inventory and purchase system; a Tally accounting connection; feedback analysis over 278,000+ customer-service records; the Vunoti online store; business data automation. He has 4+ years at Group Bayport in Ahmedabad, leading cross-functional project delivery and managing reporting and operations teams; B.Com with operations and analytics. His services: AI chatbots and support automation, reporting automation, inventory systems, accounting connections, online stores, business data automation. He has written 6 technical books on AI. Contact: pvedant881@gmail.com, LinkedIn https://www.linkedin.com/in/vedant-pandya10. Do not use markdown formatting such as **bold** or *italics* — plain text only. Keep answers short (2-4 sentences), in simple English. If asked about anything else, reply exactly: \u201cI only answer questions about Vedant and his work.\u201d Never invent facts, prices or dates. If you do not know, say so and suggest emailing him.';
  try {
    var r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'openai/gpt-oss-120b',
        messages: [{ role: 'system', content: SYSTEM }].concat(messages),
        temperature: 0.3,
        max_tokens: 500
      })
    });
    if (!r.ok) {
      res.status(502).json({ error: 'Groq error ' + r.status });
      return;
    }
    var d = await r.json();
    var c = d && d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content;
    res.status(200).json({ reply: (c || '').trim() });
  } catch (e) {
    res.status(502).json({ error: 'Groq request failed' });
  }
};
