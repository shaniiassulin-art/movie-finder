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
const oldKw = old.kw || [];
// TMDB keywords that touch sensitive content; only these are kept (names in English)
const SENS = /sex|nud|naked|rape|sexual|incest|molest|pedophil|gore|blood|violen|tortur|murder|massacre|genocide|decapitat|dismember|shoot|stab|suicid|euthan|self-harm|overdos|cancer|terminal|illness|disease|dementia|alzheimer|hospice|leukemia|tumor|death|dying|dies|dead|funeral|grief|griev|mourn|tragic|tragedy|sad ending|bittersweet|animal (cruelty|death|abuse)|dog dies|death of (a )?(dog|pet|cat|horse)|child (abuse|death|murder)|abuse|kidnap|miscarr|stillb|drug|alcohol|addict|heroin|cocaine|jump scare|demon|possess|haunt/i;
const DAY = Math.floor(Date.now() / 864e5);
const oldDet = new Map(old.items.map((x) => [x.k, x]));
const kwNames = (x) => (x.w || []).map((i) => oldKw[i]).filter(Boolean);
const oldRd = old.rd || [];
const rdNames = (x) => (x.r || []).map((i) => oldRd[i]).filter(Boolean);
const items = new Map();
const pvNames = {};

for (const type of ['movie', 'tv']) {
  const prov = (await tmdb(`/watch/providers/${type}`, { watch_region: 'IL' })).results || [];
  console.log(type, 'providers', prov.length);
  const jobs = [];
  for (const p of prov) {
    pvNames[p.provider_id] = p.provider_name;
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
// also the most-voted titles that are NOT streamable in Israel (for "also outside Israel"), with no providers
const NONIL_PAGES = +(process.env.NONIL_PAGES || 150); // 20 per page → 3,000 per type
for (const type of ['movie', 'tv']) {
  const pages = Array.from({ length: NONIL_PAGES }, (_, i) => i + 1);
  await pool(pages, 8, async (pg) => {
    const res = await tmdb(`/discover/${type}`, { sort_by: 'vote_count.desc', include_adult: 'false', language: 'he-IL', page: pg });
    for (const r of res.results || []) {
      const k = type + ':' + r.id; if (items.has(k)) continue;
      items.set(k, { k, t: r.title || r.name, o: r.original_title || r.original_name, y: +(r.release_date || r.first_air_date || '').slice(0, 4) || 0,
        v: r.vote_average || 0, n: r.vote_count || 0, pop: Math.round(r.popularity || 0), g: r.genre_ids || [], l: r.original_language, p: r.poster_path || '', s: [] });
    }
  });
}
// films in cinemas now (Israel, US, UK and TMDB's worldwide list) and coming soon to Israeli cinemas:
// most are not streamable anywhere yet, so they would otherwise be missing. x.ci = 'il' (Israeli cinemas) / 'w' (elsewhere), x.cu = coming to Israeli cinemas
{
  const now = new Map(), soon = new Set();
  const grab = async (path, region, fn) => { for (let pg = 1; pg <= 15; pg++) { const r = await tmdb(path, { language: 'he-IL', page: pg, ...(region ? { region } : {}) }); for (const m of r.results || []) fn(m); if (pg >= (r.total_pages || 1)) break; } };
  for (const region of ['IL', 'US', 'GB', '']) await grab('/movie/now_playing', region, (m) => { const k = 'movie:' + m.id; if (region === 'IL' || !now.has(k)) now.set(k, [m, region === 'IL' ? 'il' : 'w']); });
  await grab('/movie/upcoming', 'IL', (m) => soon.add('movie:' + m.id));
  for (const m of (await tmdb('/movie/upcoming', { language: 'he-IL', region: 'IL', page: 2 })).results || []) soon.add('movie:' + m.id);
  let added = 0;
  const base = (m) => ({ k: 'movie:' + m.id, t: m.title, o: m.original_title, y: +(m.release_date || '').slice(0, 4) || 0, v: m.vote_average || 0, n: m.vote_count || 0,
    pop: Math.round(m.popularity || 0), g: m.genre_ids || [], l: m.original_language, p: m.poster_path || '', s: [] });
  for (const [k, [m, where]] of now) { let x = items.get(k); if (!x) { x = base(m); items.set(k, x); added++; } x.ci = where; }
  for (const k of soon) { if (now.has(k)) continue; let x = items.get(k); if (!x) { const m = await tmdb('/movie/' + k.split(':')[1], { language: 'he-IL' }); if (!m.id) continue; x = base({ ...m, genre_ids: (m.genres || []).map((g) => g.id) }); items.set(k, x); added++; } x.cu = 1; }
  console.log('cinemas: now', now.size, '(Israel', [...now.values()].filter((v) => v[1] === 'il').length + ') · coming to Israel', soon.size, '· new titles', added);
}
// Disney+ has no Israeli data on TMDB/JustWatch at all. Its Israeli catalogue follows the European one, so a title
// counts as "on Disney+" when Disney+ streams it in at least 3 of these 5 European countries (marked as estimated: x.ds).
const DZ = 337, DZ_REG = ['GB', 'IE', 'NL', 'DE', 'FR'];
let dzLogo = '';
{
  const votes = new Map(), base = new Map();
  for (const reg of DZ_REG) for (const type of ['movie', 'tv']) {
    const q = { watch_region: reg, with_watch_providers: DZ, with_watch_monetization_types: 'flatrate', sort_by: 'popularity.desc', include_adult: 'false', language: 'he-IL' };
    const first = await tmdb(`/discover/${type}`, { ...q, page: 1 });
    const res = [first];
    await pool(Array.from({ length: Math.min(first.total_pages || 1, 500) - 1 }, (_, i) => i + 2), 8, async (pg) => res.push(await tmdb(`/discover/${type}`, { ...q, page: pg })));
    for (const r of res.flatMap((x) => x.results || [])) {
      const k = type + ':' + r.id; votes.set(k, (votes.get(k) || 0) + 1);
      if (!base.has(k)) base.set(k, { k, t: r.title || r.name, o: r.original_title || r.original_name, y: +(r.release_date || r.first_air_date || '').slice(0, 4) || 0,
        v: r.vote_average || 0, n: r.vote_count || 0, pop: Math.round(r.popularity || 0), g: r.genre_ids || [], l: r.original_language, p: r.poster_path || '', s: [] });
    }
  }
  let added = 0;
  for (const [k, c] of votes) {
    if (c < 3) continue;
    let x = items.get(k); if (!x) { x = base.get(k); items.set(k, x); }
    if (!x.s.includes(DZ)) { x.s.push(DZ); x.ds = 1; added++; }
  }
  pvNames[DZ] = 'Disney Plus';
  dzLogo = ((await tmdb('/watch/providers/tv', { watch_region: 'GB' })).results || []).find((p) => p.provider_id === DZ)?.logo_path || '';
  console.log('Disney+ (estimated from Europe):', added, 'titles');
}
console.log('titles', items.size);

// details that discover doesn't give (runtime, age rating, series status, IMDb id): only for new titles, reuse the rest
// first-seen day: a title that is new to the catalogue, or that just arrived on an Israeli service, jumps the check queues
for (const x of items.values()) { const o = oldDet.get(x.k); x.a = !o ? ((old.dz || !x.ds) ? DAY : 0) : (x.s.length && !(o.s || []).length && old.dz) ? DAY : (o.a || 0); }
const need = [...items.values()].filter((x) => { const o = oldDet.get(x.k); if (o && o.d) { x.d = o.d; if (o.w) { x.kn = kwNames(o); x.kd = o.kd || 0; } if (o.r) x.rn = rdNames(o); return false; } return true; });
console.log('details to fetch', need.length);
await pool(need, 10, async (x) => {
  const [type, id] = x.k.split(':');
  const d = await tmdb(`/${type}/${id}`, { append_to_response: type === 'tv' ? 'content_ratings,external_ids,keywords' : 'release_dates,external_ids,keywords' });
  x.kn = ((d.keywords?.keywords || d.keywords?.results || []).map((k) => k.name)).filter((n) => SENS.test(n)); x.kd = DAY;
  let cert = '';
  if (type === 'tv') cert = ((d.content_ratings?.results || []).find((r) => r.iso_3166_1 === 'US') || {}).rating || '';
  else cert = ((d.release_dates?.results || []).find((r) => r.iso_3166_1 === 'US')?.release_dates || []).map((r) => r.certification).find(Boolean) || '';
  x.d = { rt: d.runtime || d.episode_run_time?.[0] || 0, c: cert, im: d.external_ids?.imdb_id || d.imdb_id || '', st: d.status || '', ns: d.number_of_seasons || 0, ty: d.type || '' };
});

// keywords: fetch for titles that never had them, and refresh about 1/14 of the rest every night
const hash = (k) => { let h = 0; for (const c of k) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); };
// rating-board content descriptors (e.g. "Violence", "Sex"), from every country TMDB has them for
const descOf = (d, type) => {
  const out = new Set();
  if (type === 'tv') for (const r of d.content_ratings?.results || []) for (const x of r.descriptors || []) out.add(String(x));
  else for (const r of d.release_dates?.results || []) for (const rd of r.release_dates || []) for (const x of rd.descriptors || []) out.add(String(x));
  return [...out];
};
const kwTodo = [...items.values()].filter((x) => x.kn === undefined || x.rn === undefined || (hash(x.k) + DAY) % 14 === 0);
console.log('keywords/descriptors to fetch', kwTodo.length);
await pool(kwTodo, 10, async (x) => {
  const [type, id] = x.k.split(':');
  const d = await tmdb(`/${type}/${id}`, { append_to_response: type === 'tv' ? 'keywords,content_ratings' : 'keywords,release_dates' });
  x.kn = ((d.keywords?.keywords || d.keywords?.results || []).map((k) => k.name)).filter((n) => SENS.test(n)); x.kd = DAY;
  x.rn = descOf(d, type);
  if (x.d) { x.d.rt = d.runtime || d.episode_run_time?.[0] || x.d.rt; x.d.st = d.status || x.d.st; x.d.ns = d.number_of_seasons || x.d.ns; }
});

const list = [...items.values()].sort((a, b) => b.pop - a.pop);
const kwIdx = new Map(), kwList = [], rdIdx = new Map(), rdList = [];
for (const x of list) {
  if (x.kn !== undefined) x.w = x.kn.map((n) => { if (!kwIdx.has(n)) { kwIdx.set(n, kwList.length); kwList.push(n); } return kwIdx.get(n); });
  delete x.kn;
  if (x.rn !== undefined) x.r = x.rn.map((n) => { if (!rdIdx.has(n)) { rdIdx.set(n, rdList.length); rdList.push(n); } return rdIdx.get(n); });
  delete x.rn;
}
fs.mkdirSync('data', { recursive: true });
for (const x of list) { x.v = Math.round(x.v * 10) / 10; if (x.o === x.t) delete x.o; }
fs.writeFileSync('data/catalog.json', JSON.stringify({ updated: new Date().toISOString(), count: list.length, dz: 1, dzLogo, pv: pvNames, kw: kwList, rd: rdList, items: list }));
console.log('wrote catalog', list.length);

// Does The Dog Die, a slice per run (free tier: 30 requests a minute)
if (DDD) {
  const db = readJSON('data/ddd.json', { topics: [], items: {} });
  const tIdx = new Map(db.topics.map((t, i) => [t, i]));
  const topicId = (t) => { if (!tIdx.has(t)) { tIdx.set(t, db.topics.length); db.topics.push(t); } return tIdx.get(t); };
  // brand-new titles first (all of them), then the unchecked backlog by popularity
  const unchecked = list.filter((x) => !(x.k in db.items));
  const recent = unchecked.filter((x) => x.a && DAY - x.a <= 14 && x.s.length).slice(0, 150); // never more than ~a month's quota share
  const fresh = [...new Set([...recent, ...unchecked])].slice(0, Math.max(recent.length, Math.ceil(DDD_PER_RUN * 0.8)));
  const stale = list.filter((x) => Array.isArray(db.items[x.k]) && DAY - (db.items[x.k][2] || 0) > 120).slice(0, Math.max(0, DDD_PER_RUN - fresh.length));
  const todo = [...fresh, ...stale];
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
      const yes = (d?.topicItemStats || []).filter((s) => (s.yesSum || 0) > (s.noSum || 0));
      // 4th field: topics that have community details (comments or severity votes), so the site shows "פרטים" only there
      const det = yes.filter((s) => (s.numComments || 0) > 0 || (s.severity?.total || 0) > 0).map((s) => topicId(s.topicName || s.topic?.name || ''));
      db.items[x.k] = [it.id, yes.map((s) => topicId(s.topicName || s.topic?.name || '')), DAY, det];
    } catch (e) { console.warn('DDD stop:', e.message); break; }
  }
  db.updated = new Date().toISOString(); db.format = 'yes-only';
  fs.writeFileSync('data/ddd.json', JSON.stringify(db));
  console.log('DDD titles known', Object.keys(db.items).length);
}
