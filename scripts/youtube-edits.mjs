// How much fan "edits" of a title are watched: YouTube (Shorts mirror most TikTok edits).
// For a slice of titles each night: search "<title> edit" (short videos), keep the results that really are edits
// of this title, and add up their views. Free quota: 10,000 units a day, a search costs 100 → about 95 titles a night.
// Order: titles in the Israeli catalogue by popularity that were never checked, then checks older than 60 days.
// Writes data/yt.json: { items: { "movie:123": [day, views, editsCounted] } }
import fs from 'node:fs';

const KEY = process.env.YOUTUBE_KEY;
if (!KEY) { console.log('YOUTUBE_KEY missing – skipping YouTube edits'); process.exit(0); }
const PER_RUN = +(process.env.YT_PER_RUN || 95);
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const DAY = Math.floor(Date.now() / 864e5);
const cat = readJSON('data/catalog.json', { items: [] });
const db = readJSON('data/yt.json', { items: {} });
const ONLY = (process.env.ONLY || '').split(',').filter(Boolean);

const never = (x) => !db.items[x.k], stale = (x) => db.items[x.k] && DAY - db.items[x.k][0] > 60;
const pool = cat.items.filter((x) => x.s.length || x.n > 2000); // streamable in Israel, or famous anyway
const queue = ONLY.length ? cat.items.filter((x) => ONLY.includes(x.k)) : [...new Set([...pool.filter(never), ...pool.filter(stale)])].slice(0, PER_RUN);
console.log('titles to check', queue.length, '| never checked', pool.filter(never).length);

const norm = (t) => String(t || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, 'and').replace(/[^a-z0-9֐-׿]+/g, ' ').trim();
const EDIT = /\bedits?\b|\bfmv\b|velocity|אדיט/i;
const get = async (path) => { const r = await fetch('https://www.googleapis.com/youtube/v3/' + path + '&key=' + KEY); const j = await r.json(); if (!r.ok) throw new Error(j.error?.errors?.[0]?.reason || 'http ' + r.status); return j; };

let done = 0;
for (const x of queue) {
  // long titles are edited under their short name: "The Lord of the Rings: The Fellowship of the Ring" → "The Lord of the Rings"
  const full = x.o || x.t, name = full.length > 22 && /[:–-]/.test(full) ? full.split(/\s*[:–]\s*|\s+-\s+/)[0] : full;
  let s;
  try { s = await get(`search?part=snippet&type=video&videoDuration=short&maxResults=25&q=${encodeURIComponent(name + ' edit')}`); }
  catch (e) { console.log('stop:', e.message); break; }
  const names = [norm(name), norm(x.o), norm(x.t)].filter((n) => n.length >= 3);
  const keep = (s.items || []).filter((v) => { const t = norm(v.snippet.title) + ' ' + norm(v.snippet.description); return EDIT.test(v.snippet.title + ' ' + v.snippet.description) && names.some((n) => (' ' + t + ' ').includes(' ' + n + ' ')); });
  let views = 0;
  if (keep.length) {
    try { const st = await get(`videos?part=statistics&id=${keep.map((v) => v.id.videoId).join(',')}`); for (const v of st.items || []) views += +(v.statistics?.viewCount || 0); }
    catch (e) { console.log('stop:', e.message); break; }
  }
  db.items[x.k] = [DAY, views, keep.length];
  done++;
  if (ONLY.length || views > 5e6) console.log(name, '→', (views / 1e6).toFixed(1) + 'M views in', keep.length, 'edits');
}
db.updated = new Date().toISOString();
fs.writeFileSync('data/yt.json', JSON.stringify(db));
const all = Object.values(db.items);
console.log('YouTube edits: checked this run', done, '| total checked', all.length, '| over 5M edit views', all.filter((e) => e[1] > 5e6).length);
