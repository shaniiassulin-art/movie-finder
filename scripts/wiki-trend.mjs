// "Trending again" from Wikipedia readership (free, no key): a sudden jump in readers of a film's or series' article
// usually means it blew up on social media or came back into the conversation.
// Each night: the 1,000 most-read articles of each of the last 7 days on English and Hebrew Wikipedia,
// keep the ones that are films/series in the catalogue (Wikidata's TMDB ids), then compare the last 7 days of readers
// with the same article 30–60 days earlier. Ratio ≥ 2 = trending. A title stays marked 21 days after its last spike.
// Writes data/wtrend.json: { items: { "movie:123": [lastSpikeDay, ratio, readersLast7Days] } }
import fs from 'node:fs';

const UA = { 'User-Agent': 'movie-finder nightly catalogue (github.com/shaniiassulin-art/movie-finder)' };
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = Math.floor(Date.now() / 864e5);
const cat = readJSON('data/catalog.json', { items: [] });
const keys = new Set(cat.items.map((x) => x.k)), yearOf = new Map(cat.items.map((x) => [x.k, x.y]));
const db = readJSON('data/wtrend.json', { items: {} });
const j = async (u) => { for (let t = 0; t < 3; t++) { const r = await fetch(u, { headers: UA }); if (r.ok) return r.json(); if (r.status === 404) return null; await sleep(3000); } return null; };
const ymd = (d) => { const x = new Date(d * 864e5); return [x.getUTCFullYear(), String(x.getUTCMonth() + 1).padStart(2, '0'), String(x.getUTCDate()).padStart(2, '0')]; };

// 1) most-read articles of the last 7 days
const top = { en: new Set(), he: new Set() };
for (const wiki of ['en', 'he']) for (let d = DAY - 7; d < DAY - 1; d++) {
  const [y, m, dd] = ymd(d);
  const res = await j(`https://wikimedia.org/api/rest_v1/metrics/pageviews/top/${wiki}.wikipedia/all-access/${y}/${m}/${dd}`);
  for (const a of res?.items?.[0]?.articles || []) if (!/^(Special|Wikipedia|Main_Page|File|Portal|ויקיפדיה|מיוחד|עמוד_ראשי)/.test(a.article)) top[wiki].add(a.article);
}
console.log('top articles', top.en.size, 'en,', top.he.size, 'he');

// 2) which of them are films/series we know (Wikidata: P4947 TMDB movie id, P4983 TMDB series id)
const hits = []; // [wiki, article, key]
for (const wiki of ['en', 'he']) {
  const list = [...top[wiki]];
  for (let i = 0; i < list.length; i += 50) {
    const res = await j(`https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=claims|sitelinks&sitefilter=${wiki}wiki&sites=${wiki}wiki&titles=${encodeURIComponent(list.slice(i, i + 50).join('|'))}`);
    for (const e of Object.values(res?.entities || {})) {
      const mv = e.claims?.P4947?.[0]?.mainsnak?.datavalue?.value, tv = e.claims?.P4983?.[0]?.mainsnak?.datavalue?.value;
      const k = mv ? 'movie:' + mv : tv ? 'tv:' + tv : '';
      const t = e.sitelinks?.[wiki + 'wiki']?.title;
      if (k && t && keys.has(k)) hits.push([wiki, t.replace(/ /g, '_'), k]);
    }
    await sleep(300);
  }
}
console.log('films/series among them', hits.length);

// 3) spike: readers in the last 7 days vs. the same article 30–60 days earlier
const [y1, m1, d1] = ymd(DAY - 62), [y2, m2, d2] = ymd(DAY - 2);
const best = new Map();
for (const [wiki, art, k] of hits) {
  const res = await j(`https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/${wiki}.wikipedia/all-access/user/${encodeURIComponent(art)}/daily/${y1}${m1}${d1}/${y2}${m2}${d2}`);
  const v = (res?.items || []).map((x) => x.views);
  if (v.length < 40) continue;
  const last7 = v.slice(-7).reduce((a, b) => a + b, 0), base = v.slice(0, 30).sort((a, b) => a - b)[15] * 7 || 1;
  const ratio = last7 / base;
  if (!best.has(k) || best.get(k)[0] < ratio) best.set(k, [ratio, last7, wiki, art]);
  await sleep(100);
}
let marked = 0;
for (const [k, [ratio, last7, wiki, art]] of best) {
  if (ratio >= 2 && last7 >= (wiki === 'he' ? 700 : 20000)) { db.items[k] = [DAY, Math.round(ratio * 10) / 10, last7]; marked++; console.log(' ', art, wiki, '×' + ratio.toFixed(1), last7, 'readers', yearOf.get(k) || ''); }
}
for (const k of Object.keys(db.items)) if (DAY - db.items[k][0] > 21) delete db.items[k];
db.updated = new Date().toISOString();
fs.writeFileSync('data/wtrend.json', JSON.stringify(db));
console.log('Wikipedia trend: spiking now', marked, '| marked (last 21 days)', Object.keys(db.items).length);
