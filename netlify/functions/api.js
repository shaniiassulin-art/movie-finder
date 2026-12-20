// Server-side keys: the site's API keys live in Netlify's environment variables, never in a browser,
// so anyone with the link can use the site, and nobody can see, change or delete the keys from the site.
// Only the read-only lookups the site itself makes are allowed (this is not an open proxy), and answers are
// cached on Netlify's CDN, so two people opening the same title cost one request, not two.
//   GET /.netlify/functions/api?s=status            → which services have a server key
//   GET /.netlify/functions/api?s=<service>&p=<path> → the service's answer
const ENV = { tmdb: 'TMDB_KEY', omdb: 'OMDB_KEY', sa: 'SA_KEY', mdb: 'MDB_KEY', ddd: 'DDD_KEY', tavily: 'TAVILY_KEY' };
const key = (s) => (process.env[ENV[s]] || '').trim();

// allowed paths per service (the query string is checked too)
const ALLOW = {
  tmdb: /^\/(discover\/(movie|tv)|search\/(multi|movie|tv|keyword)|(movie|tv)\/\d{1,9}(\/(recommendations|similar|watch\/providers|keywords|release_dates|content_ratings|external_ids|videos|credits))?|genre\/(movie|tv)\/list|watch\/providers\/(movie|tv)|trending\/(all|movie|tv)\/(day|week)|configuration)(\?[\w\-.,|:%=&+]*)?$/,
  omdb: /^\/\?i=tt\d{5,10}(&plot=(full|short))?$/,
  sa: /^\/(shows\/(movie|tv)\/\d{1,9}|shows\/tt\d{5,10}|shows\/top)(\?[\w\-.,|:%=&+]*)?$/,
  mdb: /^\/tmdb\/(movie|show)\/\d{1,9}$/,
  ddd: /^\/items(\?(tmdb|imdb)=[A-Za-z0-9]{1,20}|\/\d{1,10}(\/ratings(\?topicId=\d{1,6})?)?)$/,
};
const BASE = { tmdb: 'https://api.themoviedb.org/3', omdb: 'https://www.omdbapi.com', sa: 'https://api.movieofthenight.com/v4', mdb: 'https://api.mdblist.com', ddd: 'https://www.doesthedogdie.com/api/v3' };
const TTL = { tmdb: 6 * 3600, omdb: 7 * 86400, sa: 86400, mdb: 3 * 86400, ddd: 3 * 86400 }; // how long one answer is shared

// Owner vs. friends: the owner's phone sends X-Owner (OWNER_TOKEN, given only in the owner link) and has no limits.
// Everyone else: no live dub checks (Streaming Availability keeps its 100 a day for the nightly run and the owner),
// and live Does The Dog Die checks are capped per visitor and for all friends together each day.
const OWNER = (process.env.OWNER_TOKEN || '').trim();
const isOwner = (event) => !!OWNER && (event.headers['x-owner'] || '') === OWNER;
const OWNER_ONLY = new Set(['sa']);
const CAP = { ddd: { visitor: 20, all: 100 } };
async function overCap(event, s) {
  if (!CAP[s]) return false;
  try {
    const { getStore, connectLambda } = require('@netlify/blobs');
    connectLambda(event);
    const store = getStore('quota');
    const day = new Date().toISOString().slice(0, 10);
    const vid = String(event.headers['x-visitor'] || event.headers['x-nf-client-connection-ip'] || 'anon').slice(0, 64);
    const kAll = `${s}:${day}:all`, kMe = `${s}:${day}:${vid}`;
    const [all, me] = await Promise.all([store.get(kAll), store.get(kMe)]);
    if (+all >= CAP[s].all || +me >= CAP[s].visitor) return true;
    await Promise.all([store.set(kAll, String(+all + 1 || 1)), store.set(kMe, String(+me + 1 || 1))]);
    return false;
  } catch (e) { return false; } // if counting fails, don't block
}
const json = (code, obj, extra = {}) => ({ statusCode: code, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra }, body: JSON.stringify(obj) });

exports.handler = async (event) => {
  const q = event.queryStringParameters || {};
  const s = q.s || '';
  if (s === 'status') return json(200, { ...Object.fromEntries(Object.keys(ENV).map((k) => [k, !!key(k)])), owner: isOwner(event), ownerSet: !!OWNER, ownerSent: (event.headers['x-owner'] || '').length }, { 'Cache-Control': 'no-store', 'Netlify-CDN-Cache-Control': 'no-store', Vary: 'X-Owner' });
  if (event.httpMethod !== 'GET' || !ALLOW[s]) return json(400, { error: 'service not allowed' });
  const p = q.p || '';
  if (!ALLOW[s].test(p)) return json(400, { error: 'path not allowed' });
  const k = key(s);
  if (!k) return json(401, { error: 'no server key for ' + s });
  const owner = isOwner(event);
  if (!owner && OWNER_ONLY.has(s)) return json(403, { error: 'owner only' });
  if (!owner && (await overCap(event, s))) return json(429, { error: 'friend daily limit' }, { 'Retry-After': '86400', 'X-Limit': 'friend' });

  const u = new URL(BASE[s] + (s === 'omdb' ? '/' + p.slice(1) : p));
  const headers = { Accept: 'application/json' };
  if (s === 'tmdb') { if (k.startsWith('eyJ')) headers.Authorization = 'Bearer ' + k; else u.searchParams.set('api_key', k); }
  if (s === 'omdb') u.searchParams.set('apikey', k);
  if (s === 'mdb') u.searchParams.set('apikey', k);
  if (s === 'sa') headers['X-API-Key'] = k;
  if (s === 'ddd') headers['X-API-KEY'] = k;
  try {
    let r = await fetch(u, { headers });
    if (s === 'sa' && (r.status === 401 || r.status === 403)) { // RapidAPI-style key
      const u2 = new URL('https://streaming-availability.p.rapidapi.com' + p);
      r = await fetch(u2, { headers: { 'X-RapidAPI-Key': k, 'X-RapidAPI-Host': 'streaming-availability.p.rapidapi.com' } });
    }
    const body = await r.text();
    const out = { 'Content-Type': 'application/json' };
    if (r.ok) { out['Cache-Control'] = 'public, max-age=3600'; out['Netlify-CDN-Cache-Control'] = `public, durable, s-maxage=${TTL[s]}, stale-while-revalidate=86400`; }
    else { out['Cache-Control'] = 'no-store'; const ra = r.headers.get('retry-after'); if (ra) out['Retry-After'] = ra; }
    return { statusCode: r.status, headers: out, body };
  } catch (e) {
    return json(502, { error: 'upstream unreachable' });
  }
};
