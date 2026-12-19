import assert from 'node:assert/strict'
import { gratuitEtUtile, aMesurer, parPriorite, sitesDe } from '../veille.mjs'
import { lireCleCloudflare } from '../cloudflare.mjs'
assert(gratuitEtUtile('kilo/z-ai/glm-5.3:free'))
assert(!gratuitEtUtile('kilo/z-ai/glm-5.3'), 'payant chez Kilo')
assert(!gratuitEtUtile('vercel/openai/gpt-6'), 'fournisseur hors table')
assert(!gratuitEtUtile('nvidia_nim/nvidia/nemotron-3.5-embed-8b'))
assert(!gratuitEtUtile('open_router/liquid/lfm-3-1.7b:free'))
assert(gratuitEtUtile('nvidia_nim/nvidia/nemotron-3.5-super-vl-120b-a12b'))
assert(!gratuitEtUtile('cloudflare/@cf/zai-org/glm-5.3-flash'), 'payant chez Cloudflare')
assert(gratuitEtUtile('cloudflare/@cf/openai/gpt-oss-120b'))
const m = ['groq/openai/gpt-oss-120b', 'groq/qwen/qwen3.8-27b']
const J = 24 * 3600_000
assert.deepEqual(aMesurer(m, [{ modele: m[0], quand: 0, epreuves: { a: { score: 1 } } }], 9 * J), [m[1]])
assert.equal(aMesurer(m, [{ modele: m[0], quand: 0, epreuves: { a: { remplacePar: 'x' } } }], 9 * J).length, 2)
assert.equal(aMesurer(m, [{ modele: m[0], quand: 8 * J, epreuves: { a: { remplacePar: 'x' } } }], 9 * J).length, 1)
assert.deepEqual(sitesDe('| [**Truc**](https://console.truc.ai/k) | [x](https://github.com/a) [T2](https://truc.ai)'), { 'truc.ai': 'Truc' })
assert.deepEqual(parPriorite(['groq/a-2.5', 'groq/a-3.8-27b', 'kilo/b-5.3:free']), ['groq/a-3.8-27b', 'kilo/b-5.3:free', 'groq/a-2.5'])
const id = 'a'.repeat(32), jeton = 'J'.repeat(40)
assert.deepEqual(lireCleCloudflare(`${id} ${jeton}`), { compte: id, jeton })
assert.deepEqual(lireCleCloudflare(`${jeton}:${id}`), { compte: id, jeton })
assert.deepEqual(lireCleCloudflare(jeton), { compte: null, jeton })
console.log('veille : tout est bon')
