// Web search relay (Tavily) used to look for mentions of a title on Israeli TV services.
// The user's own Tavily key travels in a header; nothing is stored here.
exports.handler = async (event) => {
  const q = ((event.queryStringParameters && event.queryStringParameters.q) || '').slice(0, 200);
  const key = event.headers['x-tavily-key'] || '';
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
