// Diagnostic: why is a title missing? Prints what TMDB (and Streaming Availability) say about Israeli availability.
const KEY = process.env.TMDB_KEY; const T = process.env.TITLE || 'Adults';
const q = async (p, o = {}) => { const u = new URL('https://api.themoviedb.org/3' + p); const bearer = KEY.length > 40;
  if (!bearer) u.searchParams.set('api_key', KEY); for (const [k, v] of Object.entries(o)) u.searchParams.set(k, v);
  return (await fetch(u, { headers: bearer ? { Authorization: 'Bearer ' + KEY } : {} })).json(); };
let hits = [];
if (/^(tv|movie):\d+$/.test(T)) hits = [T.split(':')];
else { const s = await q('/search/multi', { query: T }); hits = (s.results || []).filter((r) => r.media_type !== 'person').slice(0, 4).map((r) => [r.media_type, r.id]); }
for (const [type, id] of hits) {
  const d = await q(`/${type}/${id}`); const w = await q(`/${type}/${id}/watch/providers`);
  console.log(`${type}:${id}`, d.name || d.title, d.first_air_date || d.release_date, 'votes', d.vote_count, '| IL:', JSON.stringify(w.results?.IL || null), '| other countries:', Object.keys(w.results || {}).join(','));
  for (const c of ['US', 'GB', 'FR']) if (w.results?.[c]) console.log('   ', c, (w.results[c].flatrate || []).map((p) => p.provider_name).join(', '));
}
for (const type of ['tv', 'movie']) { const pv = await q(`/watch/providers/${type}`, { watch_region: 'IL' }); console.log(type, 'IL has Disney+:', (pv.results || []).some((p) => /disney/i.test(p.provider_name))); }
const SA = process.env.SA_KEY;
if (SA) { const r = await fetch('https://api.movieofthenight.com/v4/countries/il', { headers: { 'X-API-Key': SA } }); const j = await r.json().catch(() => ({}));
  console.log('Streaming Availability IL services:', r.status, (j.services || []).map((s) => s.id).join(',')); }
