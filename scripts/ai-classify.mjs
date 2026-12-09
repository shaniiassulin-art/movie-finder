// Asks Google Gemini (free tier) about sensitive content, 20 titles per request, most popular first.
// Writes data/ai.json: { model, cats, items: { "movie:123": [day, "ynn?..."] } }  (one letter per category)
import fs from 'node:fs';
import { makeGemini } from './gemini.mjs';

const KEY = process.env.GEMINI_KEY;
const PER_RUN = +(process.env.AI_REQUESTS_PER_RUN || 400); // 10 titles per request → ~4,000 titles a night // free Flash-Lite tier: ~500 requests a day
const BATCH = 10;
if (!KEY) { console.log('GEMINI_KEY missing – skipping AI step'); process.exit(0); }

// same categories (and order) as the site's "what I don't want to see" chips
const CATS = [
  ['sexscene', 'a sex scene is shown on screen (more than kissing; explicit or clearly implied in bed)'],
  ['nudity', 'nudity: bare breasts, buttocks or genitals are shown'],
  ['assault', 'rape or sexual assault is depicted on screen (not just mentioned)'],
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
if (db.v !== 3) { db.items = {}; db.v = 3; } // answers from the first prompt version were unreliable; start over
db.cats = CATS.map((c) => c[0]);

const G = await makeGemini(KEY);
const MODEL = G.models[0];
if (!MODEL) { console.log('no Gemini model available'); process.exit(0); }
db.model = MODEL;
console.log('model', MODEL);

const isNew = (x) => x.a && DAY - x.a <= 14;
const todo = cat.items.filter((x) => !db.items[x.k] && isNew(x)).concat(cat.items.filter((x) => !db.items[x.k] && !isNew(x))).concat(cat.items.filter((x) => db.items[x.k] && DAY - db.items[x.k][0] > 90));
const queue = todo.slice(0, PER_RUN * BATCH);
console.log('titles to classify', queue.length, 'of', todo.length, 'pending');

const prompt = (rows) => `You are a careful film and TV content advisor. For each title below, answer ONLY from what you reliably know about its actual plot and content.
For every category give "y" (definitely in the title), "n" (definitely not) or "?" (not sure or you don't know the title well). When in doubt, use "?". Do not mark something "y" just because the genre usually has it.
Categories:
${CATS.map((c) => `- ${c[0]}: ${c[1]}`).join('\n')}
Titles (k | type | title | original title | year):
${rows.map((x) => `${x.k} | ${x.k.startsWith('tv:') ? 'TV series' : 'movie'} | ${x.t} | ${x.o || x.t} | ${x.y || ''}`).join('\n')}`;
const schema = { type: 'ARRAY', items: { type: 'OBJECT', properties: { k: { type: 'STRING' }, ...Object.fromEntries(CATS.map((c) => [c[0], { type: 'STRING', enum: ['y', 'n', '?'] }])) }, required: ['k', ...CATS.map((c) => c[0])] } };

// sanity check before trusting a run: a few famous titles with obvious answers
const CANARY = [
  { k: 'movie:862', t: 'Toy Story', y: 1995, expect: { sexscene: 'n', nudity: 'n', suicide: 'n', assault: 'n' } },
  { k: 'movie:597', t: 'Titanic', y: 1997, expect: { assault: 'n', death: 'y', suicide: 'n', nudity: 'y' } },
  { k: 'movie:354912', t: 'Coco', y: 2017, expect: { suicide: 'n', sexscene: 'n', nudity: 'n', assault: 'n' } },
  { k: 'movie:296096', t: 'Me Before You', y: 2016, expect: { suicide: 'y', violence: 'n', animals: 'n' } },
  { k: 'tv:2316', t: 'The Office', y: 2005, expect: { assault: 'n', suicide: 'n', violence: 'n' } },
];
{
  let wrong = 0;
  const ans = await G.ask({ contents: [{ parts: [{ text: prompt(CANARY.map((c) => ({ k: c.k, t: c.t, o: c.t, y: c.y }))) }] }], generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: schema } });
  if (ans === null) { console.log('Gemini unavailable right now (overloaded or quota) – trying again tomorrow'); process.exit(0); }
  const arr = Array.isArray(ans) ? ans : [];
  for (const c of CANARY) { const o = arr.find((x) => x.k === c.k) || {}; for (const [cat, v] of Object.entries(c.expect)) if (o[cat] !== v && o[cat] !== '?') { wrong++; console.log('canary miss', c.t, cat, o[cat]); } }
  console.log('canary wrong answers:', wrong);
  if (wrong > 1) { console.log('model answers look unreliable – not saving anything this run'); process.exit(0); }
}
let done = 0, last = 0, retries = 0;
for (let i = 0; i < queue.length; i += BATCH) {
  const rows = queue.slice(i, i + BATCH);
  const w = last + 6500 - Date.now(); if (w > 0) await sleep(w); last = Date.now();
  const arr = await G.ask({ contents: [{ parts: [{ text: prompt(rows) }] }], generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: schema } });
  if (arr === null) { if (G.daily) { console.log('daily quota reached on every model'); break; } console.warn('gemini busy, skipping a batch'); continue; }
  const ok = new Set(rows.map((x) => x.k));
  for (const o of Array.isArray(arr) ? arr : []) {
    const a = CATS.map((c) => (['y', 'n', '?'].includes(o[c[0]]) ? o[c[0]] : '')).join('');
    if (ok.has(o.k) && a.length === CATS.length) { db.items[o.k] = [DAY, a]; done++; }
  }
  if ((i / BATCH) % 25 === 0) console.log('classified', done);
}
db.updated = new Date().toISOString();
fs.writeFileSync('data/ai.json', JSON.stringify(db));
console.log('AI classified this run', done, 'total', Object.keys(db.items).length);
