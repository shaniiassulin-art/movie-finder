// Diagnostic: which Gemini models answer right now, and what the quota error says
const K = process.env.GEMINI_KEY;
const lm = await (await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${K}&pageSize=200`)).json();
const names = (lm.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name.replace('models/', '')).filter((n) => /flash|gemma/i.test(n) && !/tts|image|audio|live|embed/i.test(n));
console.log('models:', names.join(', '));
for (const m of names.filter((n) => /latest|lite|gemma-3-27b|2\.5-flash$|3.*flash/i.test(n)).slice(0, 12)) {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent?key=${K}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Say OK' }] }] }) });
  const j = await r.json();
  console.log(m, r.status, r.ok ? 'OK' : (j.error?.message || '').slice(0, 300).replace(/\s+/g, ' '));
}
