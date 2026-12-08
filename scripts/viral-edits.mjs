// "Viral in social-media edits": titles that appear on MDBList user lists about TikTok/Instagram edits.
// No platform publishes edit counts, so this counts how many such lists (weighted by their likes) include a title.
// Writes data/viral.json: { items: { "movie:123": score 1..100 }, lists: [[name, user, likes, size]] }
import fs from 'node:fs';

const KEY = process.env.MDB_KEY;
if (!KEY) { console.log('MDB_KEY missing – skipping viral edits'); process.exit(0); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (path) => {
  for (let t = 0; t < 3; t++) {
    const r = await fetch(`https://api.mdblist.com${path}${path.includes('?') ? '&' : '?'}apikey=${KEY}`);
    if (r.status === 429) { await sleep(10000); continue; }
    if (!r.ok) throw new Error('http ' + r.status + ' ' + path.split('?')[0]);
    return r.json();
  }
  throw new Error('rate limited');
};

const QUERIES = ['tiktok', 'tik tok', 'tiktok edits', 'edits', 'edit', 'fancam', 'viral tiktok', 'booktok', 'instagram edits', 'velocity edit'];
const ABOUT = /tik ?tok|\bedits?\b|fan ?cams?|velocity|instagram|reels/i;
const NOT = /edition|edited by|director'?s cut|extended/i;
const found = new Map();
for (const q of QUERIES) {
  let res; try { res = await api(`/lists/search?query=${encodeURIComponent(q)}`); } catch (e) { console.log('search failed', q, e.message); continue; }
  if (process.env.DEBUG) console.log('Q', q, JSON.stringify(res).slice(0, 700));
  for (const l of Array.isArray(res) ? res : res.lists || []) if (ABOUT.test(l.name) && !NOT.test(l.name) && (l.items || 0) >= 5) found.set(l.id, l);
  await sleep(300);
}
const lists = [...found.values()].sort((a, b) => (b.likes || 0) - (a.likes || 0)).slice(0, 40);
console.log('lists found', found.size, 'using', lists.length);
for (const l of lists) console.log(`  ${l.likes || 0}♥  ${l.items} titles  ${l.name}  (${l.user_name || ''})`);

const score = new Map();
for (const l of lists) {
  let it; try { it = await api(`/lists/${l.id}/items?limit=1000`); } catch (e) { console.log('items failed', l.name, e.message); continue; }
  const w = 1 + Math.log10(1 + (l.likes || 0)); // a popular list counts more, but no list dominates
  const rows = [...(it.movies || []).map((x) => ['movie', x]), ...(it.shows || []).map((x) => ['tv', x])];
  for (const [type, x] of rows) {
    const id = x.tmdb_id || x.ids?.tmdb || x.id; if (!id) continue;
    const k = type + ':' + id; score.set(k, (score.get(k) || 0) + w);
  }
  await sleep(300);
}
const max = Math.max(1, ...score.values());
const items = {};
for (const [k, v] of score) items[k] = Math.max(1, Math.round((v / max) * 100));
fs.writeFileSync('data/viral.json', JSON.stringify({ updated: new Date().toISOString(), items, lists: lists.map((l) => [l.name, l.user_name || '', l.likes || 0, l.items || 0]) }));
const top = [...score.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k]) => k);
console.log('titles marked', Object.keys(items).length, '| top:', top.join(' '));
