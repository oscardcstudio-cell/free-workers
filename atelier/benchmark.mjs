#!/usr/bin/env node
// Mini-benchmark des modèles gratuits, à travers le proxy (fcc) via l'Atelier.
// 5 épreuves identiques pour tous, toutes vérifiées par du code (jamais par un modèle) :
//   1. outil      : appeler correctement un outil d'écriture de fichier (ce que fait FreeWorker)
//   2. code       : fusionner des intervalles (5 cas exécutés)
//   3. code+      : lire une durée « 1j2h30m » (7 cas exécutés)
//   4. logique    : un dénombrement à réponse exacte
//   5. gros       : retrouver une info cachée dans ~28 k tokens (FreeWorker envoie 15 à 60 k par requête)
// Usage : node benchmark.mjs [fournisseur/modele …]   (sans argument : la liste par défaut ci-dessous)
// Résultat : ~/.atelier-freeworker/benchmark.json

import vm from 'node:vm'
import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const BASE = process.env.ATELIER_URL ?? 'http://127.0.0.1:8090/c/benchmark'
const JOURNAL = join(homedir(), '.atelier-freeworker', 'requetes.jsonl')
const SORTIE = join(process.env.ATELIER_DONNEES ?? join(homedir(), '.atelier-freeworker'), 'benchmark.json')

export const CANDIDATS = [
  'nvidia_nim/nvidia/nemotron-3.5-lightning-30b-a3b', 'nvidia_nim/nvidia/nemotron-3-ultra-550b-a55b',
  'nvidia_nim/moonshotai/kimi-k3.1-pro', 'nvidia_nim/mistralai/mistral-large-4-1t-a52b',
  'nvidia_nim/minimaxai/minimax-m3.1-flash', 'nvidia_nim/z-ai/glm-5.3-flash',
  'nvidia_nim/stepfun-ai/step-5-preview', 'nvidia_nim/thinkingmachines/inkling-2-small',
  'kilo/nvidia/nemotron-3.5-lightning:free', 'kilo/nvidia/nemotron-3-ultra-550b-a55b:free', 'kilo/kilo-auto/free', 'kilo/recursive/flint-v1.1:free',
  'gemini/models/gemini-3.8-flash', 'gemini/models/gemini-3.5-flash', 'gemini/models/gemini-3.1-pro-preview', 'gemini/models/gemma-4-31b-it',
  'zai_api/glm-4.7-flash', 'zai_api/glm-5.3-flash', 'zai_api/glm-4.5-flash',
  'open_router/google/gemma-4-31b-it:free', 'open_router/recursive/flint-v1.1:free',
  'groq/openai/gpt-oss-120b', 'groq/qwen/qwen3.8-27b',
  'cohere/command-a-plus-05-2026', 'cohere/command-a-reasoning-08-2025', 'cohere/north-mini-code-1.0',
  'vercel/zai/glm-5.3-flash', 'vercel/deepseek/deepseek-v4.1-flash', 'vercel/alibaba/qwen3.8-flash', 'vercel/moonshotai/kimi-k3-fast',
]
// Jamais de modèle local (ollama/…) dans le benchmark : faire tourner un modèle de 12 milliards de
// paramètres avec 30 k tokens de contexte sature le GPU d'un portable (vu le 2026-12-12 : Mac planté).
// Pour le tester quand même, il faut le nommer ET ajouter --local.

async function appel(modele, messages, { tools, max_tokens = 4000, timeout = 150_000 } = {}) {
  const t0 = Date.now()
  const r = await fetch(`${BASE}/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': 'freecc', 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: modele, max_tokens, messages, ...(tools ? { tools } : {}) }),
    signal: AbortSignal.timeout(timeout),
  })
  const texte = await r.text()
  const secondes = (Date.now() - t0) / 1000
  const rid = r.headers.get('request-id')
  let j = null
  try { j = JSON.parse(texte) } catch {}
  if (!r.ok || !j || j.type === 'error') throw new Error(`HTTP ${r.status} ${(j?.error?.message ?? texte).slice(0, 160)}`)
  const blocs = j.content ?? []
  return {
    secondes,
    texte: blocs.filter((b) => b.type === 'text').map((b) => b.text).join('\n'),
    outils: blocs.filter((b) => b.type === 'tool_use'),
    sortie: j.usage?.output_tokens ?? 0,
    entree: j.usage?.input_tokens ?? 0,
    vraiModele: await quiARepondu(rid),
  }
}

// Le proxy peut basculer en silence sur un autre modèle quand celui demandé échoue : l'Atelier note
// dans son journal qui a VRAIMENT répondu (d'après le journal du proxy). On le relit.
async function quiARepondu(rid) {
  if (!rid) return null
  for (let k = 0; k < 8; k++) {
    try {
      const fin = readFileSync(JOURNAL, 'utf8').slice(-400_000).trim().split('\n')
      for (let i = fin.length - 1; i >= 0; i--) { const l = JSON.parse(fin[i]); if (l.rid === rid) return `${l.f}/${l.m}` }
    } catch {}
    await new Promise((ok) => setTimeout(ok, 400))
  }
  return null
}

const codeDe = (t) => (t.match(/```(?:js|javascript)?\s*\n([\s\S]*?)```/i)?.[1] ?? t).trim()
function executer(code, nom, cas) {
  const ctx = vm.createContext({})
  try { vm.runInContext(`${code}\n;globalThis.__f = typeof ${nom} === 'function' ? ${nom} : undefined`, ctx, { timeout: 2000 }) } catch { return 0 }
  if (typeof ctx.__f !== 'function') return 0
  let ok = 0
  for (const [entree, attendu] of cas) {
    try { if (JSON.stringify(vm.runInContext('__f(__x)', Object.assign(ctx, { __x: structuredClone(entree) }), { timeout: 2000 })) === JSON.stringify(attendu)) ok++ } catch {}
  }
  return ok
}

// Texte de remplissage déterministe (journal d'atelier), ~4 caractères par token.
function botteDeFoin(nbTokens) {
  const lignes = []
  const mots = ['réglage', 'filtre', 'tampon', 'tension', 'capteur', 'module', 'retour', 'gain', 'phase', 'bande', 'relais', 'pompe']
  for (let i = 0; lignes.join('\n').length < nbTokens * 4; i++) lignes.push(`[${String(i).padStart(5, '0')}] contrôle ${mots[i % 12]} ${mots[(i * 7) % 12]} : valeur ${(i * 37) % 997}, état nominal, opérateur ${['A', 'B', 'C', 'D'][i % 4]}.`)
  lignes.splice(Math.floor(lignes.length * 0.6), 0, "[note] Le code d'accès du coffre de l'atelier est 7341-KIWI.")
  return lignes.join('\n')
}

const EPREUVES = [
  { id: 'outil', points: 1, async run(m, o) {
    const r = await appel(m, [{ role: 'user', content: 'Crée le fichier notes/liste.txt contenant exactement trois lignes : pomme, poire, prune (une par ligne, rien d\'autre). Utilise l\'outil ecrire_fichier.' }], {
      ...o, tools: [{ name: 'ecrire_fichier', description: 'Écrit un fichier texte sur le disque.', input_schema: { type: 'object', properties: { chemin: { type: 'string' }, contenu: { type: 'string' } }, required: ['chemin', 'contenu'] } }] })
    const t = r.outils.find((b) => b.name === 'ecrire_fichier')
    const lignes = String(t?.input?.contenu ?? '').trim().split(/\r?\n/).map((x) => x.trim())
    return { r, score: t && String(t.input?.chemin ?? '').endsWith('liste.txt') && lignes.join(',') === 'pomme,poire,prune' ? 1 : 0 }
  } },
  { id: 'code', points: 2, async run(m, o) {
    const r = await appel(m, [{ role: 'user', content: 'Écris une fonction JavaScript nommée fusionner(intervalles) qui reçoit un tableau de paires [début, fin] (pas forcément triées) et renvoie les intervalles fusionnés quand ils se chevauchent ou se touchent, triés par début. Réponds uniquement avec le code, dans un bloc ```js.' }], o)
    const n = executer(codeDe(r.texte), 'fusionner', [
      [[[1, 3], [2, 6], [8, 10], [15, 18]], [[1, 6], [8, 10], [15, 18]]], [[[1, 4], [4, 5]], [[1, 5]]], [[], []],
      [[[5, 6], [1, 2], [2, 3]], [[1, 3], [5, 6]]], [[[1, 10], [2, 3]], [[1, 10]]]])
    return { r, score: n === 5 ? 2 : n >= 3 ? 1 : 0, detail: `${n}/5` }
  } },
  { id: 'code+', points: 2, async run(m, o) {
    const r = await appel(m, [{ role: 'user', content: 'Écris une fonction JavaScript nommée lireDuree(texte) qui convertit une durée écrite comme "1j2h30m15s" en secondes. Unités : j (jour), h, m, s ; espaces possibles entre les parties ; chaque unité est facultative mais il en faut au moins une. Tout texte invalide (vide, unité inconnue, nombre sans unité) renvoie null. Exemples : "1h30m" → 5400, "2h 5s" → 7205. Réponds uniquement avec le code, dans un bloc ```js.' }], o)
    const n = executer(codeDe(r.texte), 'lireDuree', [['1h30m', 5400], ['45s', 45], ['2h 5s', 7205], ['1j2h', 93600], ['abc', null], ['', null], ['1h 1m 1s', 3661]])
    return { r, score: n === 7 ? 2 : n >= 5 ? 1 : 0, detail: `${n}/7` }
  } },
  { id: 'logique', points: 1, async run(m, o) {
    const r = await appel(m, [{ role: 'user', content: 'Combien de nombres entiers entre 1 et 1000 (inclus) sont divisibles par 7 ou par 11, mais pas par les deux ? Réfléchis si besoin, puis termine ta réponse par une ligne « RÉPONSE : <nombre> ».' }], o)
    const v = r.texte.match(/R[ÉE]PONSE\s*:\s*\**\s*(\d+)/i)?.[1]
    return { r, score: v === '208' ? 1 : 0, detail: v ?? '?' }
  } },
  { id: 'gros', points: 1, async run(m, o) {
    const r = await appel(m, [{ role: 'user', content: `${botteDeFoin(28_000)}\n\nQuestion : quel est le code d'accès du coffre de l'atelier ? Réponds seulement par le code.` }], { ...o, max_tokens: 2000 })
    return { r, score: /7341-KIWI/i.test(r.texte) ? 1 : 0, detail: `${Math.round(r.entree / 1000)} k lus` }
  } },
]

export async function evaluer(modele, { local = modele.startsWith('ollama/') } = {}) {
  const o = { timeout: local ? 420_000 : 150_000 }
  const res = { modele, fournisseur: modele.split('/')[0], epreuves: {}, score: 0, max: 0, secondes: [], debits: [], quand: Date.now() }
  for (const e of EPREUVES) {
    res.max += e.points
    try {
      const { r, score: brut, detail } = await e.run(modele, o)
      // Remplacé par un autre modèle → la note ne compte pas pour celui-ci.
      const remplace = r.vraiModele && r.vraiModele !== modele && !r.vraiModele.endsWith('/?') ? r.vraiModele : null
      const score = remplace ? 0 : brut
      res.epreuves[e.id] = { score, detail, secondes: Math.round(r.secondes * 10) / 10, ...(remplace ? { remplacePar: remplace } : {}) }
      res.score += score
      if (remplace) { res.remplace = (res.remplace ?? 0) + 1; continue }
      if (e.id !== 'gros') res.secondes.push(r.secondes)
      if (r.sortie > 20) res.debits.push(r.sortie / r.secondes)
    } catch (err) {
      res.epreuves[e.id] = { score: 0, erreur: err.message.slice(0, 160) }
      // Le modèle n'existe pas / n'est pas accessible : inutile d'insister.
      if (e.id === 'outil' && /HTTP (400|401|402|403|404)/.test(err.message)) { res.indisponible = err.message.slice(0, 160); break }
    }
  }
  const med = (xs) => xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : null
  res.latence = med(res.secondes) && Math.round(med(res.secondes) * 10) / 10
  res.debit = med(res.debits) && Math.round(med(res.debits))
  delete res.secondes; delete res.debits
  return res
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2)
  const local = args.includes('--local')
  const liste = (args.filter((a) => !a.startsWith('--')).length ? args.filter((a) => !a.startsWith('--')) : CANDIDATS)
    .filter((m) => local || !m.startsWith('ollama/'))
  const parFournisseur = {}
  for (const m of liste) (parFournisseur[m.split('/')[0]] ??= []).push(m)
  const anciens = existsSync(SORTIE) ? JSON.parse(readFileSync(SORTIE, 'utf8')).resultats ?? [] : []
  const resultats = []
  function enregistrer() {
    const garde = anciens.filter((a) => !resultats.some((r) => r.modele === a.modele))
    mkdirSync(join(SORTIE, '..'), { recursive: true })
    writeFileSync(SORTIE, JSON.stringify({ date: new Date().toISOString(), resultats: [...garde, ...resultats] }, null, 2))
  }
  // Un fournisseur à la fois par modèle (pas de rafale sur une même clé), tous les fournisseurs en parallèle.
  await Promise.all(Object.values(parFournisseur).map(async (ms) => {
    for (const m of ms) {
      const r = await evaluer(m)
      resultats.push(r)
      enregistrer() // au fur et à mesure : un plantage ne fait pas tout perdre
      const e = Object.entries(r.epreuves).map(([k, v]) => `${k}:${v.erreur ? 'ERR' : v.remplacePar ? 'REMPLACÉ' : v.score}`).join(' ')
      console.log(`${String(r.score).padStart(2)}/${r.max}  ${m.padEnd(52)} ${r.latence ?? '-'} s  ${r.debit ?? '-'} tok/s  ${r.indisponible ? 'INDISPONIBLE ' + r.indisponible.slice(0, 60) : e}`)
    }
  }))
  enregistrer()
  console.log(`→ ${SORTIE}`)
}
