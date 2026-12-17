// Hebrew dubbing & subtitles, read from the streaming services themselves via the Streaming Availability API.
// Walks each service's Israeli catalogue page by page (most popular first), a slice per night, and starts over
// when a service is finished, so every title is re-checked about once a week.
// Writes data/dub.json: { items: { "movie:123": [day, "netflix,prime", "netflix"] } }  (dubbed on, subtitled on)
import fs from 'node:fs';

const KEY = process.env.SA_KEY;
const BUDGET = +(process.env.SA_PER_RUN || 80); // free plan: 100 requests a day; leaves a few for opening cards
if (!KEY) { console.log('SA_KEY missing – skipping dub step'); process.exit(0); }
const SERVICES = ['netflix', 'prime', 'apple', 'hbo'];
const HOSTS = [
  { u: 'https://api.movieofthenight.com/v4', h: { 'X-API-Key': KEY } },
  { u: 'https://streaming-availability.p.rapidapi.com', h: { 'X-RapidAPI-Key': KEY, 'X-RapidAPI-Host': 'streaming-availability.p.rapidapi.com' } },
];
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = Math.floor(Date.now() / 864e5);
const db = readJSON('data/dub.json', { state: {}, items: {} });
db.state ||= {};

let host = null, used = 0;
async function get(path) {
  for (const H of host ? [host] : HOSTS) {
    used++;
    const r = await fetch(H.u + path, { headers: H.h });
    if (r.status === 401 || r.status === 403) continue;
    if (r.status === 429) { if (!H.waited) { H.waited = 1; used--; await sleep(65000); return get(path); } throw new Error('quota'); }
    H.waited = 0;
    if (!r.ok) throw new Error('http ' + r.status);
    host = H; return r.json();
  }
  throw new Error('key');
}
const keyOf = (s) => { const t = String(s.tmdbId || ''); if (t.includes('/')) { const [a, b] = t.split('/'); return (a === 'tv' ? 'tv' : 'movie') + ':' + b; } return t ? (s.showType === 'series' ? 'tv' : 'movie') + ':' + t : ''; };

// 0) the official Top 10 of each service in Israel, saved for the site's "הטופ 10 בישראל" button (4 requests),
//    so the button needs no key in the browser and does not compete with this script for the daily quota
{
  const map = {}; let ok = 0;
  for (const [id, name] of [['netflix', 'Netflix'], ['prime', 'Prime Video'], ['apple', 'Apple TV'], ['hbo', 'HBO Max']]) {
    try { const j = await get(`/shows/top?country=il&service=${id}`); if (!Array.isArray(j)) continue; ok++;
      j.forEach((x, i) => { const k = keyOf(x); if (k) (map[k] ||= []).push({ svc: name, rank: i + 1, title: x.title, year: x.releaseYear || x.firstAirYear || '' }); }); }
    catch (e) { console.log('top 10', id, e.message); if (e.message === 'quota' || e.message === 'key') break; }
  }
  if (ok) fs.writeFileSync('data/top10.json', JSON.stringify({ updated: new Date().toISOString(), map }));
  console.log('top 10 lists saved', ok);
}

// 1) titles that arrived this fortnight on a covered service: checked one by one right away (1 request each)
const svcOf = (name) => /netflix/i.test(name) ? 'netflix' : /amazon|prime/i.test(name) ? 'prime' : /apple/i.test(name) ? 'apple' : /hbo|^max$/i.test(name) ? 'hbo' : '';
const cat = readJSON('data/catalog.json', { items: [], pv: {} });
const fresh = cat.items.filter((x) => x.a && DAY - x.a <= 14 && !db.items[x.k] && x.s.some((i) => svcOf(cat.pv?.[i] || '')));
const FRESH_MAX = Math.min(fresh.length, Math.floor(BUDGET * 0.6));
console.log('new titles on covered services', fresh.length, 'checking now', FRESH_MAX);
let n = 0;
for (const x of fresh.slice(0, FRESH_MAX)) {
  const [type, id] = x.k.split(':');
  let s;
  try { s = await get(`/shows/${type}/${id}?country=il&output_language=en`); }
  catch (e) { if (/http 404/.test(e.message)) { db.items[x.k] = [DAY, '', '']; continue; } console.log('stop:', e.message); break; }
  const dub = new Set(), sub = new Set();
  for (const o of s.streamingOptions?.il || []) {
    const sid = o.service?.id; if (!sid) continue;
    if ((o.audios || []).some((a) => a.language === 'heb')) dub.add(sid);
    if ((o.subtitles || []).some((t) => t.locale?.language === 'heb')) sub.add(sid);
  }
  db.items[x.k] = [DAY, [...dub].join(','), [...sub].join(',')]; n++;
  await sleep(7000);
}

// 2) the rest of the budget: walk the services' catalogues so everything is re-checked in rotation
const jobs = SERVICES.flatMap((svc) => ['movie', 'series'].map((type) => svc + ':' + type));
outer: while (used < BUDGET) {
  // the job that is furthest behind goes next
  const job = jobs.map((j) => [j, db.state[j] || { cursor: '', cycle: 0, pages: 0 }]).sort((a, b) => (a[1].cycle - b[1].cycle) || ((a[1].pages || 0) - (b[1].pages || 0)))[0];
  const [svc, type] = job[0].split(':');
  const stt = job[1];
  let res;
  try {
    res = await get(`/shows/search/filters?country=il&catalogs=${svc}&show_type=${type}&order_by=popularity_1year&order_direction=desc&output_language=en${stt.cursor ? '&cursor=' + encodeURIComponent(stt.cursor) : ''}`);
  } catch (e) { console.log('stop:', e.message); break outer; }
  for (const s of res.shows || []) {
    const k = keyOf(s); if (!k) continue;
    const dub = new Set(), sub = new Set();
    for (const o of s.streamingOptions?.il || []) {
      const id = o.service?.id || svc;
      if ((o.audios || []).some((a) => a.language === 'heb')) dub.add(id);
      if ((o.subtitles || []).some((x) => x.locale?.language === 'heb')) sub.add(id);
    }
    db.items[k] = [DAY, [...dub].join(','), [...sub].join(',')]; n++;
  }
  db.state[job[0]] = res.hasMore && res.nextCursor ? { cursor: res.nextCursor, cycle: stt.cycle, pages: (stt.pages || 0) + 1 } : { cursor: '', cycle: stt.cycle + 1, pages: 0 };
  await sleep(7000); // stay well under the per-minute limit
}
db.updated = new Date().toISOString();
fs.writeFileSync('data/dub.json', JSON.stringify(db));
console.log('dub: requests', used, 'titles updated', n, 'known', Object.keys(db.items).length);
