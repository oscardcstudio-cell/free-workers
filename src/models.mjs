#!/usr/bin/env node
// Sélection automatique des modèles — à lancer avant une campagne, ou en tâche
// planifiée.
//
// Trois convictions tirées de mesures, pas de principes :
//
// 1. Un catalogue ne dit pas ce qui répond. Un modèle listé peut rendre 404, ou
//    refuser toute requête parce que sa capacité est partagée avec le monde
//    entier. Donc : catalogue pour établir les candidats, appel réel pour trancher.
// 2. Ce qui marche cette semaine ne marchera pas la suivante. Deux relevés à six
//    jours d'écart se sont contredits sur trois modèles. Donc : re-sélection
//    périodique, pas une config figée.
// 3. Les trois niveaux doivent tomber sur des FOURNISSEURS DIFFÉRENTS, sinon
//    l'échelle de repli ne replie sur rien.
//
//   node src/models.mjs            → propose, n'écrit rien
//   node src/models.mjs --ecrire   → met à jour ~/.fcc/.env

import { readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { lireValeurEnv } from './env.mjs'

const ECRIRE = process.argv.includes('--ecrire')
const UA = 'free-workers (+https://github.com/oscardcstudio-cell/free-workers)'
const ENV_PATH = join(homedir(), '.fcc', '.env')
const env = readFileSync(ENV_PATH, 'utf8')
const cle = (nom) => lireValeurEnv(env, nom)

// Chaque fournisseur : comment l'atteindre, et comment lister ses modèles gratuits.
// Tous parlent le dialecte OpenAI, d'où le point d'entrée commun.
const FOURNISSEURS = {
  nvidia_nim: {
    catalogue: 'models.dev',           // pas d'API qui distingue le gratuit
    endpoint: 'https://integrate.api.nvidia.com/v1/chat/completions',
    apiKey: () => cle('NVIDIA_NIM_API_KEY'),
    clefModelsDev: 'nvidia',
  },
  open_router: {
    catalogue: 'openrouter',           // API maison, fait autorité sur le :free
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
    apiKey: () => cle('OPENROUTER_API_KEY'),
  },
  opencode_zen: {                      // nom exact attendu par fcc-server (vérifié aux logs)
    catalogue: 'models.dev',           // pas d'API qui distingue le gratuit
    endpoint: 'https://opencode.ai/zen/v1/chat/completions',
    apiKey: () => cle('OPENCODE_API_KEY'),
    clefModelsDev: 'opencode',
  },
  // Les trois ci-dessous : compte gratuit (quota), pas modèle à 0$ — voir
  // compteGratuit sur candidatsModelsDev. Noms de fournisseur vérifiés aux
  // logs de démarrage fcc-server, pas devinés.
  groq: {
    catalogue: 'models.dev',
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    apiKey: () => cle('GROQ_API_KEY'),
    clefModelsDev: 'groq',
    compteGratuit: true,
  },
  gemini: {
    catalogue: 'models.dev',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    apiKey: () => cle('GEMINI_API_KEY'),
    clefModelsDev: 'google',
    compteGratuit: true,
  },
  cerebras: {
    catalogue: 'models.dev',
    endpoint: 'https://api.cerebras.ai/v1/chat/completions',
    apiKey: () => cle('CEREBRAS_API_KEY'),
    clefModelsDev: 'cerebras',
    compteGratuit: true,
  },
}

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

// compteGratuit: certains fournisseurs (Groq, Gemini, Cerebras...) ne mettent
// aucun modèle à 0$ — c'est le COMPTE qui est gratuit (quota quotidien/mensuel),
// pas le modèle. Le filtre cost=0 les exclurait tous à tort.
async function candidatsModelsDev(clefProvider, compteGratuit = false) {
  const res = await fetch('https://models.dev/api.json', { headers: { 'user-agent': UA } })
  if (!res.ok) throw new Error(`models.dev: HTTP ${res.status}`)
  const tout = await res.json()
  const modeles = Object.values(tout[clefProvider]?.models ?? {})
  return modeles
    .filter((m) => m.tool_call && (compteGratuit || (m.cost?.input ?? 1) === 0))
    .map((m) => ({
      id: m.id,
      sortie: m.release_date ?? '',
      contexte: m.limit?.context ?? 0,
    }))
}

async function candidatsOpenRouter() {
  const res = await fetch('https://openrouter.ai/api/v1/models', { headers: { 'user-agent': UA } })
  if (!res.ok) throw new Error(`openrouter: HTTP ${res.status}`)
  const { data } = await res.json()
  return data
    .filter((m) => m.id.endsWith(':free') && (m.supported_parameters ?? []).includes('tools'))
    .map((m) => ({
      id: m.id,
      sortie: m.created ? new Date(m.created * 1000).toISOString().slice(0, 10) : '',
      contexte: m.context_length ?? 0,
    }))
}

// Un appel réel, avec outils. C'est le seul verdict qui compte.
async function sonder(fournisseur, id) {
  const f = FOURNISSEURS[fournisseur]
  const t0 = Date.now()
  try {
    const res = await fetch(f.endpoint, {
      method: 'POST',
      headers: { authorization: `Bearer ${f.apiKey()}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: id,
        messages: [{ role: 'user', content: "Write 'x' to a.txt with the tool." }],
        tools: OUTIL,
        tool_choice: 'auto',
        max_tokens: 120,
        temperature: 0,
      }),
      signal: AbortSignal.timeout(40_000),
    })
    if (!res.ok) return { ok: false, pourquoi: `HTTP${res.status}`, ms: Date.now() - t0 }
    const json = await res.json()
    const appel = json.choices?.[0]?.message?.tool_calls?.length > 0
    return { ok: appel, pourquoi: appel ? 'outil' : 'sans-outil', ms: Date.now() - t0 }
  } catch (e) {
    return { ok: false, pourquoi: e.name === 'TimeoutError' ? 'timeout' : e.name, ms: Date.now() - t0 }
  }
}

// Les plus récents d'abord : c'est là que sont les nouveaux modèles, et c'est
// exactement ce qu'on veut capter sans intervention humaine. À date égale, le
// plus grand contexte.
const parPertinence = (a, b) => (b.sortie.localeCompare(a.sortie)) || (b.contexte - a.contexte)

const retenus = {}
for (const [nom, f] of Object.entries(FOURNISSEURS)) {
  if (!f.apiKey()) {
    console.log(`${nom.padEnd(12)} — pas de clé dans ~/.fcc/.env, ignoré`)
    continue
  }
  const candidats = (f.catalogue === 'openrouter'
    ? await candidatsOpenRouter()
    : await candidatsModelsDev(f.clefModelsDev, f.compteGratuit)).sort(parPertinence)

  console.log(`\n${nom} — ${candidats.length} candidats gratuits avec outils, du plus récent au plus ancien`)
  const valides = []
  for (const c of candidats.slice(0, 8)) { // sonder les 8 meilleurs suffit
    const r = await sonder(nom, c.id)
    console.log(`  ${r.ok ? 'OK  ' : '    '} ${(r.ms / 1000).toFixed(1)}s ${r.pourquoi.padEnd(11)} ${c.sortie} ${c.id}`)
    if (r.ok) valides.push({ ...c, ms: r.ms })
    if (valides.length >= 2) break // deux modèles vivants par fournisseur suffisent
    await pause(3000)
  }
  if (valides.length) retenus[nom] = valides.sort((a, b) => a.ms - b.ms)
}

// Triés par vitesse du meilleur candidat, pas par ordre d'écriture du dict —
// sinon un fournisseur ajouté en bas de FOURNISSEURS n'entre jamais dans
// l'échelle même s'il répond mieux que les trois premiers.
const fournisseursVivants = Object.keys(retenus).sort((a, b) => retenus[a][0].ms - retenus[b][0].ms)
if (!fournisseursVivants.length) {
  console.log('\nAucun modèle ne répond. Ne pas lancer de campagne maintenant.')
  process.exit(1)
}

// Un niveau par fournisseur tant qu'on peut : c'est ce qui rend le repli utile.
// S'il n'y a qu'un fournisseur vivant, on remplit avec ses autres modèles et on
// le dit — l'échelle existe alors sans protéger d'une panne de fournisseur.
// Chacun son tour : on prend le meilleur de chaque fournisseur, puis le second
// de chaque, etc. Deux barreaux voisins tombent ainsi sur des quotas distincts —
// c'est tout l'intérêt. Une échelle dont les barreaux partagent un quota casse
// au même moment.
const echelle = []
for (let rang = 0; echelle.length < 3 && rang < 4; rang++) {
  for (const f of fournisseursVivants) {
    if (echelle.length < 3 && retenus[f][rang]) echelle.push([f, retenus[f][rang]])
  }
}
while (echelle.length < 3) echelle.push(echelle[echelle.length - 1])

const [opus, sonnet, haiku] = echelle.slice(0, 3)
const ligne = ([f, m]) => `${f}/${m.id}`

console.log('\n── échelle proposée ──')
console.log(`MODEL_OPUS=${ligne(opus)}`)
console.log(`MODEL_SONNET=${ligne(sonnet)}`)
console.log(`MODEL_HAIKU=${ligne(haiku)}`)
if (fournisseursVivants.length < 2) {
  console.log('\nUn seul fournisseur répond : le repli change de modèle, pas de fournisseur.')
  console.log('Ajouter une clé (Groq, Cerebras, Z.ai) rendrait l\'échelle réellement protectrice.')
}

if (!ECRIRE) {
  console.log('\nRien écrit. Relancer avec --ecrire pour appliquer.')
  process.exit(0)
}

const remplace = (texte, nom, valeur) =>
  new RegExp(`^${nom}=.*$`, 'm').test(texte)
    ? texte.replace(new RegExp(`^${nom}=.*$`, 'm'), `${nom}=${valeur}`)
    : `${texte}\n${nom}=${valeur}`

let neuf = env
neuf = remplace(neuf, 'MODEL_OPUS', ligne(opus))
neuf = remplace(neuf, 'MODEL_SONNET', ligne(sonnet))
neuf = remplace(neuf, 'MODEL_HAIKU', ligne(haiku))
writeFileSync(ENV_PATH, neuf)
console.log(`\n${ENV_PATH} mis à jour. Redémarrer fcc-server pour que ça prenne effet.`)
