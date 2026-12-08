// TikTok edits, reached through the web-search index (TikTok has no public search API).
// Searches tiktok.com for "<title> edit" and counts the distinct TikTok pages that really are edits of this title;
// TikTok "discover" pages often state a total view count, which is kept too.
// Budget: it shares the free search quota with the Israeli-services check, so it only runs on CANDIDATES:
// titles named by edit articles, or with some (but not decisive) YouTube edit views. Re-checked after 60 days.
// Writes data/tt.json: { items: { "movie:123": [day, editPages, statedViews] } }
import fs from 'node:fs';

const TKEY = process.env.TAVILY_KEY;
if (!TKEY) { console.log('TAVILY_KEY missing – skipping TikTok edits'); process.exit(0); }
const PER_RUN = +(process.env.TT_PER_RUN || 8);
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const DAY = Math.floor(Date.now() / 864e5);
const cat = readJSON('data/catalog.json', { items: [] });
const db = readJSON('data/tt.json', { items: {} });
const yt = readJSON('data/yt.json', { items: {} }).items, vir = readJSON('data/viral.json', { items: {} }).items;
const ONLY = (process.env.ONLY || '').split(',').filter(Boolean);

const due = (x) => !db.items[x.k] || DAY - db.items[x.k][0] > 60;
const cand = (x) => vir[x.k] || (yt[x.k] && yt[x.k][1] >= 2e6);
const queue = ONLY.length ? cat.items.filter((x) => ONLY.includes(x.k)) : cat.items.filter((x) => cand(x) && due(x)).slice(0, PER_RUN);
console.log('titles to check', queue.length);

const norm = (t) => String(t || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, 'and').replace(/[^a-z0-9֐-׿#]+/g, ' ').trim();
const EDIT = /\bedits?\b|#\w*edit\b|\bfmv\b|velocity|אדיט/i;
const parseViews = (t) => { const m = /([\d.,]+)\s*([KMB])\s*views/i.exec(t || ''); if (!m) return 0; return parseFloat(m[1].replace(/,/g, '')) * { K: 1e3, M: 1e6, B: 1e9 }[m[2].toUpperCase()]; };

let done = 0;
for (const x of queue) {
  const full = x.o || x.t, name = full.length > 22 && /[:–-]/.test(full) ? full.split(/\s*[:–]\s*|\s+-\s+/)[0] : full;
  const r = await fetch('https://api.tavily.com/search', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + TKEY },
    body: JSON.stringify({ query: name + ' edit', search_depth: 'basic', max_results: 20, include_domains: ['tiktok.com'] }) });
  if (r.status === 429 || r.status === 432 || r.status === 433) { console.log('Tavily quota reached'); break; }
  if (!r.ok) { console.log('tavily', r.status); continue; }
  const res = (await r.json()).results || [];
  const names = [norm(name), norm(x.o), norm(x.t)].filter((n) => n.length >= 3);
  const nospace = names.map((n) => n.replace(/\s+/g, ''));
  const keep = res.filter((p) => { const t = norm(p.title + ' ' + p.content + ' ' + p.url.replace(/[-_/]/g, ' ')); const flat = t.replace(/\s+/g, '');
    return EDIT.test(p.title + ' ' + p.content + ' ' + p.url) && (names.some((n) => (' ' + t + ' ').includes(' ' + n + ' ')) || nospace.some((n) => n.length >= 6 && flat.includes(n))); });
  const views = Math.max(0, ...keep.map((p) => parseViews(p.content) + 0));
  db.items[x.k] = [DAY, keep.length, Math.round(views)];
  done++;
  if (process.env.DEBUG) console.log(name, '→', keep.length, 'edit pages of', res.length, views ? '| stated ' + (views / 1e6).toFixed(1) + 'M views' : '', '\n  ' + keep.slice(0, 5).map((p) => p.url + ' | ' + String(p.content).slice(0, 90).replace(/\s+/g, ' ')).join('\n  '));
}
db.updated = new Date().toISOString();
fs.writeFileSync('data/tt.json', JSON.stringify(db));
console.log('TikTok edits: checked this run', done, '| total', Object.keys(db.items).length);
