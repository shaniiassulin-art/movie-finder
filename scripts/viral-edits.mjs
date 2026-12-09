// "Viral in social-media edits" (TikTok / Instagram / YouTube Shorts fan edits).
// No platform publishes edit counts, so once a week: web search (Tavily) for articles and lists about edit-famous titles,
// Gemini reads ONLY those pages and pulls out the titles they name as popular for edits, and a title's score is the
// number of different pages that name it. Titles stay marked for 120 days after the last page that named them.
// Writes data/viral.json: { items: { "movie:123": [score 1..100, lastSeenDay, pages] }, checked: day }
import fs from 'node:fs';

const TKEY = process.env.TAVILY_KEY, GKEY = process.env.GEMINI_KEY;
if (!TKEY || !GKEY) { console.log('TAVILY_KEY / GEMINI_KEY missing – skipping viral edits'); process.exit(0); }
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = Math.floor(Date.now() / 864e5);
// TOPIC=rec: the same method for titles TikTok users RECOMMEND ("TikTok made me watch it"), written to data/ttrec.json
const REC = process.env.TOPIC === 'rec';
const OUT = REC ? 'data/ttrec.json' : 'data/viral.json';
const db = readJSON(OUT, { items: {}, checked: 0 });
if (!db.checked) db.items = {}; // drop anything from an older format
if (!process.env.FORCE && DAY - (db.checked || 0) < 7) { console.log('viral edits: checked', DAY - db.checked, 'days ago, next check in a few days'); process.exit(0); }
const cat = readJSON('data/catalog.json', { items: [] });

const QUERIES = REC ? [
  'movies TikTok made me watch', 'TV shows TikTok made me watch', 'most recommended movies on TikTok', 'series everyone on TikTok is recommending',
  'viral TikTok movie recommendations list', 'shows that went viral on TikTok', 'סרטים שטיקטוק גרם לי לראות', 'סדרות מומלצות בטיקטוק',
] : [
  'movies with the most viral TikTok edits', 'TV shows popular for TikTok edits', 'best movie edits on TikTok list',
  'movies that went viral on TikTok edits this year', 'iconic movie scenes TikTok edits trend', 'Instagram reels movie edits trending films',
  'series characters fan edits viral TikTok', 'סרטים ויראליים בטיקטוק אדיטים',
];
const pages = new Map();
for (const q of QUERIES) {
  const r = await fetch('https://api.tavily.com/search', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + TKEY },
    body: JSON.stringify({ query: q, search_depth: 'basic', max_results: 8, include_raw_content: true }) });
  if (!r.ok) { console.log('tavily', r.status); if (r.status === 429 || r.status === 432 || r.status === 433) break; continue; }
  for (const p of (await r.json()).results || []) if (!pages.has(p.url)) pages.set(p.url, p);
}
console.log('pages', pages.size);

let model = '';
{
  const lm = await (await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${GKEY}&pageSize=200`)).json().catch(() => ({}));
  const names = (lm.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name.replace('models/', ''));
  // Flash-Lite first: on the free tier the full Flash models allow only a few dozen requests a day
  const pick = (re) => names.filter((n) => re.test(n) && !/preview|exp|tts|image|audio|live/i.test(n)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
  model = process.env.GEMINI_MODEL || pick(/flash-lite/i) || pick(/flash/i) || '';
}
async function extract(p) {
  const text = String(p.raw_content || p.content || '').slice(0, 12000);
  const prompt = REC
    ? `The page below comes from a web search about movies and TV shows that TikTok users widely recommend ("TikTok made me watch it", viral recommendations).\n` +
      `List ONLY the movies and TV shows this page itself names as recommended, viral or blown up on TikTok. ` +
      `Do not add titles from your own knowledge. If the page is not about this, return an empty list.\n\nURL: ${p.url}\nTITLE: ${p.title}\n\n${text}`
    : `The page below comes from a web search about movies and TV shows that are popular for fan "edits" on TikTok/Instagram/YouTube Shorts.\n` +
    `List ONLY the movies and TV shows this page itself names as popular, viral or trending for edits (or whose scenes/characters are widely used in edits). ` +
    `Do not add titles from your own knowledge. If the page is not about this, return an empty list.\n\nURL: ${p.url}\nTITLE: ${p.title}\n\n${text}`;
  const body = { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0, responseMimeType: 'application/json',
    responseSchema: { type: 'ARRAY', items: { type: 'OBJECT', properties: { title: { type: 'STRING' }, year: { type: 'INTEGER' }, kind: { type: 'STRING', enum: ['movie', 'tv'] } }, required: ['title', 'kind'] } } } };
  for (let t = 0; t < 3; t++) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GKEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (r.status === 429 || r.status >= 500) { await sleep(20000); continue; }
    if (!r.ok) return [];
    try { return JSON.parse((await r.json()).candidates[0].content.parts[0].text); } catch { return []; }
  }
  return null;
}

// match a named title to the catalogue: same name (original or Hebrew), same kind, year within 1 when given; the most popular wins
const norm = (t) => String(t || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, 'and').replace(/[^a-z0-9֐-׿]+/g, ' ').replace(/^the /, '').trim();
const byName = new Map();
for (const x of cat.items) for (const n of new Set([norm(x.o || x.t), norm(x.t)])) { if (!n) continue; if (!byName.has(n)) byName.set(n, []); byName.get(n).push(x); }
const match = (e) => (byName.get(norm(e.title)) || []).filter((x) => x.k.startsWith(e.kind === 'tv' ? 'tv:' : 'movie:') && (!e.year || !x.y || Math.abs(x.y - e.year) <= 1)).sort((a, b) => b.pop - a.pop)[0];

const hits = new Map(); let unmatched = 0, quota = false;
for (const p of pages.values()) {
  const list = await extract(p);
  if (list === null) { console.log('Gemini quota reached'); quota = true; break; }
  const seen = new Set();
  for (const e of list) { const x = match(e); if (!x) { unmatched++; continue; } if (!seen.has(x.k)) { seen.add(x.k); hits.set(x.k, (hits.get(x.k) || 0) + 1); } }
  await sleep(4500);
}
// merge with earlier weeks, forget titles no page has named for 120 days
for (const [k, n] of hits) { const old = db.items[k]; db.items[k] = [0, DAY, Math.max(n, old ? old[2] : 0)]; }
for (const k of Object.keys(db.items)) if (DAY - db.items[k][1] > 120) delete db.items[k];
const max = Math.max(1, ...Object.values(db.items).map((e) => e[2]));
for (const e of Object.values(db.items)) e[0] = Math.max(1, Math.round((e[2] / max) * 100));
if (!quota) db.checked = DAY;
db.updated = new Date().toISOString();
fs.writeFileSync(OUT, JSON.stringify(db));
const nameOf = (k) => { const x = cat.items.find((y) => y.k === k); return x ? x.o || x.t : k; };
const top = Object.entries(db.items).sort((a, b) => b[1][2] - a[1][2]).slice(0, 25).map(([k, e]) => nameOf(k) + '×' + e[2]);
console.log(REC ? 'TikTok recommended:' : 'viral edits:', 'titles found this run', hits.size, '| not in catalogue', unmatched, '| marked', Object.keys(db.items).length, '\n  top:', top.join(', '));
