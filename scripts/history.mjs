// Per-title update history: compares the data this run produced with the last committed version (git HEAD)
// and records what changed for each title. Runs at the end of every data workflow, just before the commit.
// Writes data/history.json: { items: { "movie:123": [[day, code, detail], ...newest first] } }
//   codes: new · svc+ / svc- (service ids) · ddd (topics found) · ai (estimate) · dub (dubbed services)
//          il (Israeli services found) · viral / ttrec / trend (+ marked, - unmarked) · kw (sensitive keywords/descriptors changed)
import fs from 'node:fs';
import { execSync } from 'node:child_process';

const DAY = Math.floor(Date.now() / 864e5);
const cur = (f) => { try { return JSON.parse(fs.readFileSync('data/' + f, 'utf8')); } catch { return null; } };
const old = (f) => { try { return JSON.parse(execSync(`git show ${process.env.OLD_REF || 'HEAD'}:data/${f}`, { maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'ignore'] }).toString()); } catch { return null; } };
const hist = cur('history.json') || { items: {} };
const TOUCHED = new Set(); // what THIS run recorded, for the site-wide log
const add = (k, code, detail = '') => {
  TOUCHED.add(k + '|' + code);
  const h = (hist.items[k] ||= []);
  if (h.length && h[0][0] === DAY && h[0][1] === code) h[0] = [DAY, code, detail]; else h.unshift([DAY, code, detail]);
};
let n = 0;
const each = (f, fn) => { const a = cur(f), b = old(f); if (!a) return; fn(a.items || {}, (b && b.items) || null); };

// catalogue: new titles, services, sensitive keywords / rating descriptors
{
  const a = cur('catalog.json'), b = old('catalog.json');
  if (a && b) {
    const prev = new Map(b.items.map((x) => [x.k, x]));
    for (const x of a.items) {
      const o = prev.get(x.k);
      if (!o) { add(x.k, 'new', x.s.join(',') + (x.ci ? ';' + x.ci : '')); n++; continue; }
      const plus = x.s.filter((i) => !o.s.includes(i)), minus = o.s.filter((i) => !x.s.includes(i));
      if (plus.length) { add(x.k, 'svc+', plus.join(',')); n++; }
      if (minus.length) { add(x.k, 'svc-', minus.join(',')); n++; }
      const set = (y, kw, rd) => new Set([...(y.w || []).map((i) => kw[i]), ...(y.r || []).map((i) => rd[i])]);
      if (o.kd && x.kd) { const A = set(x, a.kw, a.rd), B = set(o, b.kw, b.rd); const pl = [...A].filter((t) => !B.has(t)), mi = [...B].filter((t) => !A.has(t));
        if (pl.length || mi.length) { add(x.k, 'kw', pl.join('|') + ';' + mi.join('|')); n++; } }
      if (x.ci !== o.ci) { add(x.k, 'cine', (o.ci || '') + '>' + (x.ci || '')); n++; }
    }
  }
}
// titles that left the catalogue (no longer on any service / no longer in cinemas)
const gone = [];
{ const a = cur('catalog.json'), b = old('catalog.json'); if (a && b) { const now = new Set(a.items.map((x) => x.k)); for (const x of b.items) if (!now.has(x.k)) { add(x.k, 'gone', x.t); gone.push([x.k, x.t]); n++; } } }
// Does The Dog Die: first check or re-check (detail = number of topics people flagged)
{
  const a = cur('ddd.json'), b = old('ddd.json');
  if (a) {
    const prev = (b && b.items) || {};
    for (const [k, v] of Object.entries(a.items || {})) { const o = prev[k]; if (!(k in prev) || (o && v && o[2] !== v[2])) { add(k, 'ddd', v ? [...new Set(v[1])].map((i) => a.topics[i]).join('|') : '-'); n++; } } // 0 = not on Does The Dog Die
  }
}
each('ai.json', (a, b) => { if (!b) return; for (const [k, v] of Object.entries(a)) if (!b[k] || b[k][1] !== v[1]) { add(k, 'ai', (b[k] ? b[k][1] : '') + '>' + v[1]); n++; } });
each('dub.json', (a, b) => { if (!b) return; for (const [k, v] of Object.entries(a)) if (!b[k] || b[k][1] !== v[1]) { add(k, 'dub', (b[k] ? b[k][1] || '-' : '') + '>' + (v[1] || '-')); n++; } });
each('il.json', (a, b) => { if (!b) return; for (const [k, v] of Object.entries(a)) if (!b[k] || b[k][1] !== v[1]) { add(k, 'il', (b[k] ? b[k][1] || '-' : '') + '>' + (v[1] || '-')); n++; } });
for (const [f, code] of [['viral.json', 'viral'], ['ttrec.json', 'ttrec'], ['wtrend.json', 'trend']]) each(f, (a, b) => {
  if (!b) return;
  for (const k of Object.keys(a)) if (!b[k]) { add(k, code + '+'); n++; }
  for (const k of Object.keys(b)) if (!a[k]) { add(k, code + '-'); n++; }
});
// keep it small: a year, 30 events per title
for (const [k, h] of Object.entries(hist.items)) { const t = h.filter((e) => DAY - e[0] <= 365).slice(0, 30); if (t.length) hist.items[k] = t; else delete hist.items[k]; }
hist.updated = new Date().toISOString();
fs.writeFileSync('data/history.json', JSON.stringify(hist));

// site-wide log: one entry per data run – what this run changed, with up to 40 example titles per kind of change
const log = cur('sitelog.json') || { runs: [] };
const per = {};
for (const [k, h] of Object.entries(hist.items)) { const seen = new Set(); for (const e of h) if (e[0] === DAY && TOUCHED.has(k + '|' + e[1]) && !seen.has(e[1])) { seen.add(e[1]); (per[e[1]] ||= []).push([k, e[2]]); } }
const run = { t: new Date().toISOString(), run: process.env.RUN_NAME || 'update', counts: Object.fromEntries(Object.entries(per).map(([c, l]) => [c, l.length])),
  ex: Object.fromEntries(Object.entries(per).map(([c, l]) => [c, l.slice(0, 40)])), gone: gone.slice(0, 40) };
if (Object.keys(run.counts).length || gone.length) log.runs.unshift(run);
log.runs = log.runs.filter((r) => Date.now() - Date.parse(r.t) < 120 * 864e5).slice(0, 200);
fs.writeFileSync('data/sitelog.json', JSON.stringify(log));
console.log('history: events recorded', n, '| titles with history', Object.keys(hist.items).length);
