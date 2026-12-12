// Scénarios fabriqués : vérifie que plafonds.mjs déduit le bon type de plafond et le bon chiffre.
import assert from 'node:assert/strict'
import { analyser } from '../plafonds.mjs'

const T0 = Date.UTC(2026, 11, 12, 10, 0, 0)
const ligne = (t, message, extra = {}) => JSON.stringify({ text: message, record: { message, time: { timestamp: t / 1000 }, extra } })
const fini = (t, id, f, m, ok = true) => JSON.stringify({ text: '', record: { message: 'Inference request', time: { timestamp: t / 1000 }, extra: { event: 'request.completed', request_id: id, provider_id: f, model: m, outcome: ok ? 'success' : 'failure' } } })

const fcc = []
const journal = []
// Le journal de l'Atelier tourne depuis la veille : la fenêtre de 24 h du quota est entièrement couverte.
journal.push({ t: T0 - 20 * 3600_000, f: 'nvidia_nim', m: 'x', e: 100, s: 10, rid: 'veille' })
// Gemini : 10 requêtes de 9 000 tokens dans la matinée, puis 429 avec Retry-After de 14 h → plafond par jour ≈ 90 k.
for (let i = 0; i < 10; i++) {
  const t = T0 + i * 10 * 60_000
  fcc.push(fini(t, `g${i}`, 'gemini', 'gemini-3.5-flash'))
  journal.push({ t, f: 'gemini', m: 'gemini-3.5-flash', e: 8000, s: 1000, rid: `g${i}` })
}
const tSat = T0 + 2 * 3600_000
fcc.push(ligne(tSat, 'HTTP Request: POST https://generativelanguage.googleapis.com/v1beta/x "HTTP/1.1 429 Too Many Requests"', { request_id: 'gsat' }))
fcc.push(ligne(tSat, 'Provider gemini model gemini-3.5-flash deferred for 50400.0s after Retry-After', { request_id: 'gsat' }))
fcc.push(ligne(tSat, 'Model fallback: request_id=gsat from=gemini/gemini-3.5-flash to=ollama/gemma4-fw:latest candidate=2/2 failure_kind=rate_limit status_code=429', { request_id: 'gsat' }))

// Groq : 3 requêtes en 40 s (6 k chacune), puis 429 « attendre 20 s » → plafond à la minute ≈ 18 k.
for (let i = 0; i < 3; i++) {
  const t = T0 + 3 * 3600_000 + i * 15_000
  fcc.push(fini(t, `q${i}`, 'groq', 'openai/gpt-oss-120b'))
  journal.push({ t, f: 'groq', m: 'openai/gpt-oss-120b', e: 5000, s: 1000, rid: `q${i}` })
}
const tQ = T0 + 3 * 3600_000 + 45_000
fcc.push(ligne(tQ, 'HTTP Request: POST https://api.groq.com/openai/v1/chat/completions "HTTP/1.1 429 Too Many Requests"', { request_id: 'qsat' }))
fcc.push(ligne(tQ, 'Rate limited (429), attempt 1/5 failed; one provider recovery probe in 20.0s', { request_id: 'qsat' }))
fcc.push(fini(tQ + 25_000, 'qsat', 'groq', 'openai/gpt-oss-120b'))
// Groq refuse une requête de 40 k (413).
const tG = T0 + 4 * 3600_000
fcc.push(ligne(tG, 'HTTP Request: POST https://api.groq.com/openai/v1/chat/completions "HTTP/1.1 413 Payload Too Large"', { request_id: 'big' }))
fcc.push(ligne(tG, 'Model fallback: request_id=big from=groq/openai/gpt-oss-120b to=nvidia_nim/x candidate=2/3 failure_kind=invalid_request status_code=413', { request_id: 'big' }))
journal.push({ t: tG, f: 'nvidia_nim', m: 'x', e: 40000, s: 500, rid: 'big', taille: 41000 })

const r = analyser({ fccTexte: fcc.join('\n'), journalTexte: journal.map((j) => JSON.stringify(j)).join('\n'), usage: {}, maintenant: T0 + 5 * 3600_000 })
const g = r.modeles['gemini/gemini-3.5-flash']
assert.equal(g.parJour.tokens, 90000, 'Gemini : 10 × 9 k avant saturation')
assert.equal(g.parJour.requetes, 10)
assert.equal(g.parJour.sur, 'mesure')
assert.equal(g.bloqueJusqua, tSat + 50400_000, 'repart à l’heure annoncée')
assert.ok(!g.parMinute)
const q = r.modeles['groq/openai/gpt-oss-120b']
assert.equal(q.parMinute.tokens, 18000, 'Groq : 3 × 6 k dans la minute')
assert.ok(!q.parJour && !q.bloqueJusqua, 'un plafond à la minute ne bloque pas la journée')
assert.equal(q.parRequete.refusees, 1)
assert.equal(q.parRequete.refuseAuDela, 41000)
assert.equal(q.parRequete.plusGrosseAcceptee, 5000)
console.log('OK — plafond par jour (Gemini 90 k), à la minute (Groq 18 k), refus de taille (> 41 k) correctement déduits')
