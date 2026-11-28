// Netlify serverless function: forwards requests to Google Gemini using YOUR key,
// stored as the environment variable GEMINI_API_KEY (never in the website or app code).
// It never limits normal visitors; it only rejects requests that are clearly not from SaralSetu.
// Nothing from the request body is logged or stored.
const reply = (statusCode, message) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'x-saralsetu': '1' },
  body: JSON.stringify({ error: { message } }),
});

const MODEL_OK = /^gemini-[\d.]+-flash[a-z0-9.\-]*$/i; // Flash / Flash-Lite / TTS only, so costly Pro models can't be used through your key
const MAX_BYTES = 5.8e6;

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return reply(405, 'Method not allowed');
  const key = process.env.GEMINI_API_KEY;
  if (!key) return reply(500, 'Server is missing GEMINI_API_KEY.');

  // 1) Only accept calls coming from this same website/app (blocks other sites copying your endpoint)
  const h = event.headers || {};
  const origin = h.origin || '';
  const host = h['x-forwarded-host'] || h.host || '';
  if (origin) {
    let oh = '';
    try { oh = new URL(origin).host; } catch (e) {}
    if (oh !== host) return reply(403, 'Not allowed from this origin.');
  }

  // 2) Only the Flash models SaralSetu uses
  const model = (event.queryStringParameters || {}).model || '';
  if (!MODEL_OK.test(model)) return reply(400, 'Invalid model name.');

  // 3) Only requests shaped like SaralSetu's: text and images, nothing else
  let raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : (event.body || '');
  if (Buffer.byteLength(raw) > MAX_BYTES) return reply(413, 'Request too large.');
  let req;
  try { req = JSON.parse(raw); } catch (e) { return reply(400, 'Bad request.'); }
  if (!Array.isArray(req.contents) || req.contents.length !== 1) return reply(400, 'Bad request.');
  for (const c of req.contents) {
    if (!c || !Array.isArray(c.parts) || c.parts.length === 0 || c.parts.length > 60) return reply(400, 'Bad request.');
    for (const p of c.parts) {
      const img = p && (p.inline_data || p.inlineData);
      const okText = typeof (p && p.text) === 'string' && p.text.length <= 30000;
      const okImg = img && typeof img.mime_type === 'string' && /^image\//.test(img.mime_type || img.mimeType || 'image/');
      if (!okText && !okImg) return reply(400, 'Bad request.');
    }
  }
  const body = JSON.stringify({ contents: req.contents, generationConfig: req.generationConfig }); // drops tools, system prompts and anything else

  try {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body }
    );
    return { statusCode: r.status, headers: { 'Content-Type': 'application/json', 'x-saralsetu': '1' }, body: await r.text() };
  } catch (e) {
    return reply(502, 'Could not reach Gemini. Please try again.');
  }
};
