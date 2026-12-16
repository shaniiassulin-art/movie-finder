// Diagnostic: are the films now in cinemas (worldwide and in Israel) in the catalogue?
import fs from 'node:fs';
const KEY = process.env.TMDB_KEY;
const q = async (p, o = {}) => { const u = new URL('https://api.themoviedb.org/3' + p); const bearer = KEY.length > 40;
  if (!bearer) u.searchParams.set('api_key', KEY); for (const [k, v] of Object.entries(o)) u.searchParams.set(k, v);
  return (await fetch(u, { headers: bearer ? { Authorization: 'Bearer ' + KEY } : {} })).json(); };
const cat = JSON.parse(fs.readFileSync('data/catalog.json', 'utf8')); const keys = new Set(cat.items.map((x) => x.k));
for (const region of ['', 'IL', 'US']) {
  const all = [];
  for (let p = 1; p <= 5; p++) { const r = await q('/movie/now_playing', { page: p, ...(region ? { region } : {}) }); all.push(...(r.results || [])); if (p >= (r.total_pages || 1)) break; }
  const miss = all.filter((m) => !keys.has('movie:' + m.id));
  console.log(`now playing ${region || 'world'}: ${all.length}, missing ${miss.length}:`, miss.slice(0, 25).map((m) => `${m.title} (${m.vote_count}v)`).join(' | '));
}
const up = await q('/movie/upcoming', { region: 'IL' }); console.log('upcoming IL', (up.results || []).length, 'missing', (up.results || []).filter((m) => !keys.has('movie:' + m.id)).length);
