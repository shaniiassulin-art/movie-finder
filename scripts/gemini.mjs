// Shared Gemini caller for the nightly scripts: retries when a model is overloaded (503) or rate-limited per minute,
// and falls back to the next free model, because the newest models are often overloaded and names change.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PREF = ['gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-flash-latest'];

// Gemini's free daily quota resets at midnight Pacific time. These scripts only use what is LEFT of the day:
// they run shortly before the reset and stop 5 minutes before it, so they never touch the next day's quota.
const ptNow = () => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map((x) => [x.type, x.value])); return { day: `${p.year}-${p.month}-${p.day}`, min: +p.hour * 60 + +p.minute }; };
const START_DAY = ptNow().day;
export const minutesToReset = () => 24 * 60 - ptNow().min;
const pastDeadline = () => { const n = ptNow(); return n.day !== START_DAY || n.min >= 24 * 60 - 5; };

export async function makeGemini(KEY) {
  let names = [];
  try {
    const lm = await (await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${KEY}&pageSize=200`)).json();
    names = (lm.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name.replace('models/', ''));
  } catch {}
  const models = [process.env.GEMINI_MODEL, ...PREF].filter((m, i, a) => m && names.includes(m) && a.indexOf(m) === i);
  const dead = new Set();
  let daily = false;
  // returns the parsed JSON answer, or null when every model failed; .daily tells whether the day's quota is gone
  async function ask(body) {
    if (daily) return null;
    if (pastDeadline()) { daily = true; console.log('stopping: Gemini daily quota is about to reset – leaving the new day untouched'); return null; }
    for (const m of models) {
      if (dead.has(m)) continue;
      for (let t = 0; t < 3; t++) {
        let r;
        try { r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
        catch { await sleep(5000); continue; }
        if (r.ok) {
          try { const j = await r.json(); return JSON.parse((j.candidates?.[0]?.content?.parts || []).map((p) => p.text).join('').replace(/^```json|```$/g, '').trim()); }
          catch { break; } // bad JSON from this model: try the next one
        }
        const txt = await r.text();
        if (r.status === 429 && /per ?day|PerDay|daily/i.test(txt)) { dead.add(m); break; } // this model's daily quota is used up
        if (r.status === 404 || r.status === 400 || r.status === 403) { dead.add(m); break; }
        await sleep(r.status === 429 ? 30000 : 12000 * (t + 1)); // overloaded or per-minute limit: wait and retry
      }
    }
    if (models.every((m) => dead.has(m))) daily = true;
    return null;
  }
  return { ask, models, get daily() { return daily; } };
}
