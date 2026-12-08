// Diagnostic: why is a title missing? Prints what TMDB says about its Israeli availability.
const KEY = process.env.TMDB_KEY; const [type, id] = (process.env.TITLE || 'tv:152603').split(':');
const q = async (p, o = {}) => { const u = new URL('https://api.themoviedb.org/3' + p); const bearer = KEY.length > 40;
  if (!bearer) u.searchParams.set('api_key', KEY); for (const [k, v] of Object.entries(o)) u.searchParams.set(k, v);
  return (await fetch(u, { headers: bearer ? { Authorization: 'Bearer ' + KEY } : {} })).json(); };
const d = await q(`/${type}/${id}`); console.log('title:', d.name || d.title, d.first_air_date || d.release_date, 'votes', d.vote_count, 'pop', d.popularity);
const w = await q(`/${type}/${id}/watch/providers`); console.log('IL providers:', JSON.stringify(w.results?.IL || null));
console.log('countries with providers:', Object.keys(w.results || {}).length, Object.keys(w.results || {}).join(','));
const pv = await q(`/watch/providers/${type}`, { watch_region: 'IL' }); console.log('IL provider list:', (pv.results || []).map((p) => p.provider_id + '=' + p.provider_name).join(' | '));
