#!/usr/bin/env node
// Sonde de disponibilité — à relancer AVANT toute campagne longue.
//
// Sur un tier gratuit, un modèle n'est pas « disponible » ou « mort » une fois
// pour toutes : la capacité est partagée entre tous les utilisateurs du
// fournisseur, et un modèle populaire peut répondre en 1 s le matin et refuser
// toute requête l'après-midi. Un modèle nommé en dur dans une config est donc
// une bombe à retardement — d'où cette sonde.
//
// Elle vérifie ce qui compte vraiment pour du travail d'agent : le modèle
// émet-il un VRAI appel d'outil, et en combien de temps.
//
//   node src/probe.mjs [nb_essais_par_modele]

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const ESSAIS = Number(process.argv[2] ?? 3)
const ENDPOINT = 'https://integrate.api.nvidia.com/v1/chat/completions'

const env = readFileSync(join(homedir(), '.fcc', '.env'), 'utf8')
// Guillemets optionnels : fcc v6.2 réécrit ~/.fcc/.env sans guillemets (constaté le
// 2026-09-13, sonde en échec « clé absente » sur une clé bien présente). Même règle
// que `cle()` dans models.mjs.
const key = env.match(/^NVIDIA_NIM_API_KEY="?([^"\n]+)"?/m)?.[1]
if (!key) throw new Error('NVIDIA_NIM_API_KEY absent de ~/.fcc/.env')

// Candidats plausibles pour du travail d'agent : assez gros, et connus pour
// gérer les outils. La sonde tranche, pas cette liste.
const CANDIDATS = [
  'nvidia/nemotron-3-super-120b-a12b',
  'nvidia/nemotron-3-ultra-550b-a55b',
  'nvidia/nemotron-3-nano-30b-a3b',
  'nvidia/nemotron-3.5-lightning-30b-a3b',
  'nvidia/llama-3.3-nemotron-super-49b-v1.5',
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'z-ai/glm-5.2',
  'minimaxai/minimax-m3',
]

const OUTIL = [{
  type: 'function',
  function: {
    name: 'write_file',
    description: 'Write text to a file',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string' }, content: { type: 'string' } },
      required: ['path', 'content'],
    },
  },
}]

const pause = (ms) => new Promise((r) => setTimeout(r, ms))

async function essai(model) {
  const t0 = Date.now()
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: "Write 'x' to a.txt with the tool." }],
        tools: OUTIL,
        tool_choice: 'auto',
        max_tokens: 120,
        temperature: 0,
      }),
      signal: AbortSignal.timeout(45_000),
    })
    const ms = Date.now() - t0
    if (!res.ok) return { verdict: `HTTP${res.status}`, ms }
    const json = await res.json()
    const appel = json.choices?.[0]?.message?.tool_calls?.length > 0
    return { verdict: appel ? 'outil' : 'sans-outil', ms }
  } catch (e) {
    return { verdict: e.name === 'TimeoutError' ? 'timeout' : e.name, ms: Date.now() - t0 }
  }
}

const bilan = []
for (const model of CANDIDATS) {
  const essais = []
  for (let i = 0; i < ESSAIS; i++) {
    essais.push(await essai(model))
    await pause(4000) // ne pas être soi-même la cause de la congestion
  }
  const bons = essais.filter((e) => e.verdict === 'outil')
  const moyenne = bons.length ? Math.round(bons.reduce((s, e) => s + e.ms, 0) / bons.length) : null
  bilan.push({ model, sur: ESSAIS, outil: bons.length, msMoyen: moyenne, detail: essais.map((e) => e.verdict) })
  console.log(
    `${bons.length}/${ESSAIS} outil  ${(moyenne ? `${(moyenne / 1000).toFixed(1)}s` : '  —  ').padStart(6)}  ` +
    `${model.padEnd(42)} ${essais.map((e) => e.verdict).join(' ')}`,
  )
}

const retenus = bilan.filter((b) => b.outil === b.sur).sort((a, b) => a.msMoyen - b.msMoyen)
console.log('')
if (!retenus.length) {
  console.log('Aucun modèle fiable en ce moment — ne pas lancer de campagne longue.')
  process.exit(1)
}
console.log('À câbler dans ~/.fcc/.env (du plus rapide au plus lent) :')
console.log(`MODEL_OPUS=nvidia_nim/${retenus[0].model}`)
console.log(`MODEL_SONNET=nvidia_nim/${retenus[0].model}`)
console.log(`MODEL_HAIKU=nvidia_nim/${retenus[retenus.length - 1].model}`)
