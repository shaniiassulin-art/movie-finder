// Israeli availability that no database has: Disney+ Israel, Cellcom TV, HOT, yes, Partner TV.
// For a slice of titles each night: one web search (Tavily) restricted to those services' own sites,
// then Gemini reads ONLY the returned pages and says on which service this exact title is offered.
// Order: titles that arrived in the last 2 weeks, then never-checked titles by popularity, then checks older than 90 days.
// Writes data/il.json: { items: { "tv:123": [day, "disney,hot", "url|url"] } }
import fs from 'node:fs';

const TKEY = process.env.TAVILY_KEY, GKEY = process.env.GEMINI_KEY;
const BUDGET = +(process.env.TAVILY_PER_RUN || 25); // free plan: 1,000 searches a month, shared with opening cards
if (!TKEY) { console.log('TAVILY_KEY missing – skipping Israeli services check'); process.exit(0); }
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = Math.floor(Date.now() / 864e5);
const cat = readJSON('data/catalog.json', { items: [] });
const db = readJSON('data/il.json', { items: {} });

const SVC = {
  disney: { name: 'Disney+ Israel', domains: ['disneyplus.com'] },
  cellcom: { name: 'Cellcom TV', domains: ['cellcom.co.il', 'cellcomtv.co.il'] },
  hot: { name: 'HOT', domains: ['hot.net.il', 'hotvod.co.il', 'next.co.il'] },
  yes: { name: 'yes', domains: ['yes.co.il', 'stingtv.co.il'] },
  partner: { name: 'Partner TV', domains: ['partner.co.il', 'partnertv.co.il'] },
};
const svcOfUrl = (u) => { try { const h = new URL(u).hostname; return Object.keys(SVC).find((k) => SVC[k].domains.some((d) => h === d || h.endsWith('.' + d))) || ''; } catch { return ''; } };

const isNew = (x) => x.a && DAY - x.a <= 14;
const never = (x) => !db.items[x.k];
const stale = (x) => db.items[x.k] && DAY - db.items[x.k][0] > 90;
const ONLY = (process.env.ONLY || '').split(',').filter(Boolean);
const queue = ONLY.length ? cat.items.filter((x) => ONLY.includes(x.k)) : [...new Set([...cat.items.filter((x) => isNew(x) && never(x)), ...cat.items.filter(never), ...cat.items.filter(stale)])].slice(0, BUDGET);
console.log('titles to check', queue.length, 'never checked', cat.items.filter(never).length);

let model = '';
if (GKEY) {
  const lm = await (await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${GKEY}&pageSize=200`)).json().catch(() => ({}));
  const names = (lm.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name.replace('models/', ''));
  // Flash-Lite first: on the free tier the full Flash models allow only a few dozen requests a day
  const pick = (re) => names.filter((n) => re.test(n) && !/preview|exp|tts|image|audio|live/i.test(n)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
  model = process.env.GEMINI_MODEL || pick(/flash-lite/i) || pick(/flash/i) || '';
}

async function judge(x, results) {
  const kind = x.k.startsWith('tv') ? 'TV series' : 'movie';
  const pages = results.map((r, i) => `[${i}] ${r.url}\n${r.title}\n${String(r.content || '').slice(0, 600)}`).join('\n\n');
  const prompt = `Title: "${x.o || x.t}" (Hebrew: "${x.t}"), ${kind}, ${x.y || ''}.\nBelow are pages found on Israeli streaming/TV services' own websites.\n` +
    `For each service, answer true ONLY if one of these pages is clearly that service's page for THIS exact title (same work, not a different title with a similar name, not a news article), offered to watch in Israel. ` +
    `Disney+ counts only for pages of the Israeli site (URL locale ending in -il). When unsure, answer false. Give the indexes of the pages you relied on.\n\n${pages}`;
  const props = Object.fromEntries(Object.keys(SVC).map((k) => [k, { type: 'BOOLEAN' }]));
  const body = { contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: { temperature: 0, responseMimeType: 'application/json',
    responseSchema: { type: 'OBJECT', properties: { ...props, evidence: { type: 'ARRAY', items: { type: 'INTEGER' } } }, required: [...Object.keys(SVC), 'evidence'] } } };
  for (let t = 0; t < 3; t++) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GKEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (r.status === 429 || r.status >= 500) { await sleep(20000); continue; }
    if (!r.ok) return null;
    try { return JSON.parse((await r.json()).candidates[0].content.parts[0].text); } catch { return null; }
  }
  return null;
}

// fallback without Gemini (strict): a content page on the service's site whose title STARTS with the title's name,
// e.g. "שובר שורות - Yes" or "לצפייה במשפחת סימפסון | דיסני+", but not "ערוצים למבוגרים - HOT" for "מבוגרים"
const norm = (t) => String(t || '').toLowerCase().replace(/[‎‏⁦-⁩]/g, '').replace(/^\s*(לצפייה ב\s*|watch\s+)/, '').replace(/["'״׳:.,!?–-]/g, ' ').replace(/\s+/g, ' ').trim();
const CONTENT = { disney: /\/[a-z]{2}-il\/browse\/entity-/i, yes: /\/content\/(tv|movies|kids)\//i, hot: /\/(vod|hotvod)\//i, cellcom: /./, partner: /\/(tv|vod)\//i };
function heuristic(x, results) {
  const names = [x.t, x.o].filter(Boolean).map(norm).filter((n) => n.length >= 2);
  const out = { evidence: [] };
  results.forEach((r, i) => {
    const s = svcOfUrl(r.url); if (!s || !CONTENT[s].test(r.url)) return;
    const t = norm(r.title);
    if (names.some((n) => t === n || t.startsWith(n + ' '))) { out[s] = true; out.evidence.push(i); }
  });
  return out;
}

let done = 0;
for (const x of queue) {
  // Hebrew first: the Israeli sites (and Disney+'s he-il pages) title their pages in Hebrew, e.g. "לצפייה במשפחת סימפסון"
  const q = `לצפייה ב${x.t} ${x.o && x.o !== x.t ? x.o : ''}`.trim();
  const r = await fetch('https://api.tavily.com/search', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + TKEY },
    body: JSON.stringify({ query: q, search_depth: 'basic', max_results: 10, include_domains: Object.values(SVC).flatMap((s) => s.domains) }) });
  if (r.status === 429 || r.status === 432 || r.status === 433) { console.log('Tavily quota reached'); break; }
  if (r.status === 401 || r.status === 403) { console.log('Tavily key rejected'); break; }
  if (!r.ok) { console.log('tavily http', r.status); continue; }
  const raw = (await r.json()).results || [];
  if (process.env.DEBUG) console.log('Q:', q, '\n  ' + raw.map((p) => p.url + ' | ' + String(p.title).slice(0, 70)).join('\n  '));
  const results = raw.filter((p) => svcOfUrl(p.url));
  let v = { evidence: [] };
  if (results.length) v = (model && (await judge(x, results))) || heuristic(x, results);
  const found = Object.keys(SVC).filter((k) => v[k]);
  const urls = (v.evidence || []).map((i) => results[i]?.url).filter((u) => u && found.includes(svcOfUrl(u))).slice(0, 3);
  db.items[x.k] = [DAY, found.join(','), urls.join('|')];
  done++;
  if (found.length) console.log(x.o || x.t, '→', found.join(','));
  await sleep(model ? 4500 : 500);
}
db.updated = new Date().toISOString();
fs.writeFileSync('data/il.json', JSON.stringify(db));
const all = Object.values(db.items);
console.log('Israeli services: checked this run', done, '| total checked', all.length, '| found on at least one service', all.filter((e) => e[1]).length);
