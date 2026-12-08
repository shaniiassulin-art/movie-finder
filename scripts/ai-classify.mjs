// Asks Google Gemini (free tier) about sensitive content, 20 titles per request, most popular first.
// Writes data/ai.json: { model, cats, items: { "movie:123": [day, "ynn?..."] } }  (one letter per category)
import fs from 'node:fs';

const KEY = process.env.GEMINI_KEY;
const PER_RUN = +(process.env.AI_REQUESTS_PER_RUN || 400); // free Flash-Lite tier: ~500 requests a day
const BATCH = 20;
if (!KEY) { console.log('GEMINI_KEY missing – skipping AI step'); process.exit(0); }

// same categories (and order) as the site's "what I don't want to see" chips
const CATS = [
  ['sex', 'explicit or prolonged sex scenes, or nudity'],
  ['assault', 'rape or sexual assault shown or clearly depicted'],
  ['violence', 'graphic violence, gore, torture or a lot of blood'],
  ['death', 'a main character / protagonist / central love interest dies'],
  ['illness', 'any character dies of an illness (terminal illness, cancer death, etc.)'],
  ['grief', 'the ending is sad or tragic'],
  ['suicide', 'suicide, suicide attempt, self-harm or euthanasia / assisted suicide'],
  ['kids', 'a child or baby dies, or child abuse is shown'],
  ['animals', 'an animal (pet, dog, horse...) dies or is hurt'],
  ['drugs', 'significant drug use or alcohol abuse'],
  ['scary', 'horror: jump scares, demons, ghosts, possession'],
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const DAY = Math.floor(Date.now() / 864e5);

const cat = readJSON('data/catalog.json', { items: [] });
const db = readJSON('data/ai.json', { items: {} });
db.cats = CATS.map((c) => c[0]);

// pick the newest free Flash-Lite model this key can use (model names change often)
const lm = await (await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${KEY}&pageSize=200`)).json();
const names = (lm.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name.replace('models/', ''));
const pick = (re) => names.filter((n) => re.test(n) && !/preview|exp|tts|image|audio|live/i.test(n)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
const MODEL = process.env.GEMINI_MODEL || pick(/flash-lite/i) || pick(/flash/i);
if (!MODEL) { console.log('no Gemini model available', JSON.stringify(lm).slice(0, 300)); process.exit(0); }
db.model = MODEL;
console.log('model', MODEL);

const todo = cat.items.filter((x) => !db.items[x.k]).concat(cat.items.filter((x) => db.items[x.k] && DAY - db.items[x.k][0] > 90));
const queue = todo.slice(0, PER_RUN * BATCH);
console.log('titles to classify', queue.length, 'of', todo.length, 'pending');

const prompt = (rows) => `You are a careful film and TV content advisor. For each title below, answer from what you reliably know about its actual content.
For every category answer "y" (yes, it is in the title), "n" (no) or "?" (you are not sure / don't know the title well). Never guess: use "?" when unsure.
Categories (in this order): ${CATS.map((c, i) => `${i + 1}. ${c[0]} = ${c[1]}`).join('; ')}.
Return ONLY a JSON array, one object per title, like {"k":"movie:123","a":"ynn?nnynnnn"} where "a" has exactly ${CATS.length} letters in the category order.
Titles (k | type | title | original title | year):
${rows.map((x) => `${x.k} | ${x.k.startsWith('tv:') ? 'TV series' : 'movie'} | ${x.t} | ${x.o || x.t} | ${x.y || ''}`).join('\n')}`;

let done = 0, last = 0, retries = 0;
for (let i = 0; i < queue.length; i += BATCH) {
  const rows = queue.slice(i, i + BATCH);
  const w = last + 6500 - Date.now(); if (w > 0) await sleep(w); last = Date.now();
  let r;
  try {
    r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${KEY}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt(rows) }] }], generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: { type: 'ARRAY', items: { type: 'OBJECT', properties: { k: { type: 'STRING' }, a: { type: 'STRING' } }, required: ['k', 'a'] } } } }),
    });
  } catch (e) { console.warn('network', e.message); continue; }
  if (r.status === 429) {
    const body = await r.text();
    if (/per ?day|PerDay|daily/i.test(body)) { console.log('daily quota reached'); break; }
    await sleep(30000); i -= BATCH; continue;
  }
  if (r.status >= 500) { retries = (retries || 0) + 1; if (retries <= 4) { await sleep(20000 * retries); i -= BATCH; continue; } retries = 0; console.warn('gemini busy, skipping a batch'); continue; }
  retries = 0;
  if (!r.ok) { console.warn('gemini', r.status, (await r.text()).slice(0, 200)); if (r.status >= 400 && r.status < 500) break; continue; }
  const j = await r.json();
  const text = j.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '';
  let arr = [];
  try { arr = JSON.parse(text.replace(/^```json|```$/g, '').trim()); } catch { console.warn('bad JSON'); continue; }
  const ok = new Set(rows.map((x) => x.k));
  for (const o of Array.isArray(arr) ? arr : []) {
    const a = String(o.a || '').toLowerCase().replace(/[^yn?]/g, '');
    if (ok.has(o.k) && a.length === CATS.length) { db.items[o.k] = [DAY, a]; done++; }
  }
  if ((i / BATCH) % 25 === 0) console.log('classified', done);
}
db.updated = new Date().toISOString();
fs.writeFileSync('data/ai.json', JSON.stringify(db));
console.log('AI classified this run', done, 'total', Object.keys(db.items).length);
