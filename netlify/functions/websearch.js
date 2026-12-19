// Web search relay (Tavily) used to look for mentions of a title on Israeli TV services.
// Uses the visitor's own Tavily key (header) or the site's server key (TAVILY_KEY in Netlify).
exports.handler = async (event) => {
  const q = ((event.queryStringParameters && event.queryStringParameters.q) || '').slice(0, 200);
  // the visitor's own key, or the site's key kept in Netlify's environment (never sent to the browser)
  const own = event.headers['x-tavily-key'] || '';
  const OWNER = (process.env.OWNER_TOKEN || '').trim();
  const isOwner = !!OWNER && (event.headers['x-owner'] || '') === OWNER;
  // the site's key is only for the owner's phone (friends see what the nightly check found)
  const key = own || (isOwner ? (process.env.TAVILY_KEY || '').trim() : '');
  const domains = ((event.queryStringParameters && event.queryStringParameters.d) || '').split(',').map((x) => x.trim()).filter((x) => /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(x)).slice(0, 20);
  if (!q.trim()) return { statusCode: 400, body: JSON.stringify({ error: 'missing query' }) };
  if (!key) return { statusCode: 401, body: JSON.stringify({ error: 'missing key' }) };
  try {
    const r = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ api_key: key, query: q, search_depth: 'basic', max_results: 10, ...(domains.length ? { include_domains: domains } : {}) }),
    });
    const body = await r.text();
    return { statusCode: r.status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body };
  } catch (e) {
    return { statusCode: 502, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'upstream unreachable' }) };
  }
};
