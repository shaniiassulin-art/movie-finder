// Relays Does The Dog Die API calls so the browser doesn't hit their CORS block.
// Only the two lookups the site uses are allowed, so this can't be used as an open proxy.
const ALLOWED = /^\/items(\?(tmdb|imdb)=[A-Za-z0-9]{1,20}|\/\d{1,10}(\/ratings(\?topicId=\d{1,6})?)?)$/;

exports.handler = async (event) => {
  const path = (event.queryStringParameters && event.queryStringParameters.path) || '';
  const key = event.headers['x-api-key'] || '';
  if (!ALLOWED.test(path)) return { statusCode: 400, body: JSON.stringify({ error: 'path not allowed' }) };
  if (!key) return { statusCode: 401, body: JSON.stringify({ error: 'missing key' }) };
  try {
    const r = await fetch('https://www.doesthedogdie.com/api/v3' + path, {
      headers: { 'X-API-KEY': key, Accept: 'application/json' },
    });
    const body = await r.text();
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
    const ra = r.headers.get('retry-after');
    if (ra) headers['Retry-After'] = ra;
    return { statusCode: r.status, headers, body };
  } catch (e) {
    return { statusCode: 502, body: JSON.stringify({ error: 'upstream unreachable' }) };
  }
};
