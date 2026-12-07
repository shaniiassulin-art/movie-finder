// Builds data/catalog.json: every movie and series that TMDB/JustWatch lists as streamable in Israel,
// with the fields the site filters on. Also grows data/ddd.json (Does The Dog Die content warnings)
// a few hundred titles per run, most popular first. Runs daily from GitHub Actions.
import fs from 'node:fs';

const TMDB = process.env.TMDB_KEY;
const DDD = process.env.DDD_KEY || '';
const DDD_PER_RUN = +(process.env.DDD_PER_RUN || 250);
if (!TMDB) { console.error('TMDB_KEY missing'); process.exit(1); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function tmdb(path, params = {}) {
  const u = new URL('https://api.themoviedb.org/3' + path);
  const h = {};
  if (TMDB.startsWith('eyJ')) h.Authorization = 'Bearer ' + TMDB; else u.searchParams.set('api_key', TMDB);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  for (let i = 0; i < 5; i++) {
    const r = await fetch(u, { headers: h });
    if (r.status === 429) { await sleep(2000 * (i + 1)); continue; }
    if (!r.ok) throw new Error(`${r.status} ${path}`);
    return r.json();
  }
  throw new Error('rate limited ' + path);
}
async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; try { await fn(items[k], k); } catch (e) { console.warn(e.message); } } }));
}
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

const old = readJSON('data/catalog.json', { items: [] });
const oldDet = new Map(old.items.map((x) => [x.k, x]));
const items = new Map();

for (const type of ['movie', 'tv']) {
  const prov = (await tmdb(`/watch/providers/${type}`, { watch_region: 'IL' })).results || [];
  console.log(type, 'providers', prov.length);
  const jobs = [];
  for (const p of prov) {
    const first = await tmdb(`/discover/${type}`, { watch_region: 'IL', with_watch_providers: p.provider_id, with_watch_monetization_types: 'flatrate|free|ads', sort_by: 'popularity.desc', include_adult: 'false', language: 'he-IL', page: 1 });
    const pages = Math.min(first.total_pages || 1, 500);
    const add = (res) => {
      for (const r of res.results || []) {
        const k = type + ':' + r.id;
        let x = items.get(k);
        if (!x) {
          x = { k, t: r.title || r.name, o: r.original_title || r.original_name, y: +(r.release_date || r.first_air_date || '').slice(0, 4) || 0,
            v: r.vote_average || 0, n: r.vote_count || 0, pop: Math.round(r.popularity || 0), g: r.genre_ids || [], l: r.original_language, p: r.poster_path || '', s: [] };
          items.set(k, x);
        }
        if (!x.s.includes(p.provider_id)) x.s.push(p.provider_id);
      }
    };
    add(first);
    for (let pg = 2; pg <= pages; pg++) jobs.push([p, pg]);
    await pool(jobs.splice(0), 8, async ([pp, pg]) => {
      add(await tmdb(`/discover/${type}`, { watch_region: 'IL', with_watch_providers: pp.provider_id, with_watch_monetization_types: 'flatrate|free|ads', sort_by: 'popularity.desc', include_adult: 'false', language: 'he-IL', page: pg }));
    });
  }
}
console.log('titles', items.size);

// details that discover doesn't give (runtime, age rating, series status, IMDb id): only for new titles, reuse the rest
const need = [...items.values()].filter((x) => { const o = oldDet.get(x.k); if (o && o.d) { x.d = o.d; return false; } return true; });
console.log('details to fetch', need.length);
await pool(need, 10, async (x) => {
  const [type, id] = x.k.split(':');
  const d = await tmdb(`/${type}/${id}`, { append_to_response: type === 'tv' ? 'content_ratings,external_ids' : 'release_dates,external_ids' });
  let cert = '';
  if (type === 'tv') cert = ((d.content_ratings?.results || []).find((r) => r.iso_3166_1 === 'US') || {}).rating || '';
  else cert = ((d.release_dates?.results || []).find((r) => r.iso_3166_1 === 'US')?.release_dates || []).map((r) => r.certification).find(Boolean) || '';
  x.d = { rt: d.runtime || d.episode_run_time?.[0] || 0, c: cert, im: d.external_ids?.imdb_id || d.imdb_id || '', st: d.status || '', ns: d.number_of_seasons || 0, ty: d.type || '' };
});

const list = [...items.values()].sort((a, b) => b.pop - a.pop);
fs.mkdirSync('data', { recursive: true });
for (const x of list) { x.v = Math.round(x.v * 10) / 10; if (x.o === x.t) delete x.o; }
fs.writeFileSync('data/catalog.json', JSON.stringify({ updated: new Date().toISOString(), count: list.length, items: list }));
console.log('wrote catalog', list.length);

// Does The Dog Die, a slice per run (free tier: 30 requests a minute)
if (DDD) {
  const db = readJSON('data/ddd.json', { topics: [], items: {} });
  const tIdx = new Map(db.topics.map((t, i) => [t, i]));
  const topicId = (t) => { if (!tIdx.has(t)) { tIdx.set(t, db.topics.length); db.topics.push(t); } return tIdx.get(t); };
  const todo = list.filter((x) => !(x.k in db.items)).slice(0, DDD_PER_RUN);
  console.log('DDD to check', todo.length);
  let last = 0;
  const get = async (path) => {
    const w = last + 2100 - Date.now(); if (w > 0) await sleep(w); last = Date.now();
    const r = await fetch('https://www.doesthedogdie.com/api/v3' + path, { headers: { 'X-API-KEY': DDD, Accept: 'application/json' } });
    if (r.status === 429) throw new Error('limit');
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('ddd ' + r.status);
    return r.json();
  };
  const arr = (a) => (Array.isArray(a) ? a : a?.items || a?.data || a?.results || (a && a.id ? [a] : []));
  for (const x of todo) {
    try {
      const tv = x.k.startsWith('tv:');
      const ok = (it) => !it.itemTypeName || (tv ? /tv|show|series/i : /movie|film/i).test(it.itemTypeName);
      let it = x.d?.im ? arr(await get('/items?imdb=' + x.d.im)).find(ok) : null;
      if (!it) it = arr(await get('/items?tmdb=' + x.k.split(':')[1])).find(ok);
      if (!it) { db.items[x.k] = 0; continue; }
      const d = await get('/items/' + it.id);
      // keep only warnings the community confirmed (more yes than no votes), as topic numbers, to keep the file small
      db.items[x.k] = [it.id, (d?.topicItemStats || []).filter((s) => (s.yesSum || 0) > (s.noSum || 0)).map((s) => topicId(s.topicName || s.topic?.name || ''))];
    } catch (e) { console.warn('DDD stop:', e.message); break; }
  }
  db.updated = new Date().toISOString(); db.format = 'yes-only';
  fs.writeFileSync('data/ddd.json', JSON.stringify(db));
  console.log('DDD titles known', Object.keys(db.items).length);
}
