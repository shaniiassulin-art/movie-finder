// Translation to Hebrew from the server (the free translators often refuse requests straight from phones).
// Answers are cached on Netlify's CDN for a month, so the same text is translated once for everyone.
exports.handler = async (event) => {
  const q = String((event.queryStringParameters || {}).q || '').slice(0, 1500);
  const out = (code, obj, cache) => ({ statusCode: code, headers: { 'Content-Type': 'application/json', 'Cache-Control': cache ? 'public, max-age=86400' : 'no-store', ...(cache ? { 'Netlify-CDN-Cache-Control': 'public, durable, s-maxage=2592000' } : {}) }, body: JSON.stringify(obj) });
  if (!q.trim()) return out(400, { error: 'empty' });
  let t = '';
  try {
    const r = await fetch('https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=iw&dt=t&q=' + encodeURIComponent(q));
    if (r.ok) { const j = await r.json(); t = (j[0] || []).map((x) => x[0]).join(''); }
  } catch {}
  if (!t) try {
    const r = await fetch('https://api.mymemory.translated.net/get?langpair=en|he&q=' + encodeURIComponent(q.slice(0, 480)));
    const j = await r.json(); if (j.responseStatus == 200) t = j.responseData?.translatedText || '';
  } catch {}
  return t ? out(200, { t }, true) : out(502, { error: 'no translation' });
};
