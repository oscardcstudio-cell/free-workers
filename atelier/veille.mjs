#!/usr/bin/env node
// Veille des fournisseurs gratuits. Lancée chaque semaine par l'Atelier, et après chaque clé ajoutée.
//   1. fait un vrai petit appel chez chaque fournisseur branché (un test de clé ne prouve pas que c'est gratuit)
//   2. repère les modèles gratuits jamais mesurés : l'Atelier les passe ensuite au benchmark
//   3. compare le catalogue du proxy et une liste publique à la dernière fois
// Les fournisseurs inconnus sont seulement SIGNALÉS : jamais branchés tout seuls, car tes textes partiraient chez eux.
// Usage : node veille.mjs [--fournisseur=id] [--sans-appel]     Résultat : ~/.atelier-freeworker/veille.json
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { appel } from './benchmark.mjs'

const DONNEES = process.env.ATELIER_DONNEES ?? join(homedir(), '.atelier-freeworker')
const FCC = process.env.FCC_URL ?? 'http://127.0.0.1:8082'
const LISTE = 'https://raw.githubusercontent.com/amardeeplakshkar/awesome-free-llm-apis/main/README.md'
const JOUR = 24 * 3600_000

// Modèles réellement gratuits chez chaque fournisseur. Absent de cette table = jamais mesuré tout seul.
// Alibaba facture tout ce qui n'a pas de quota gratuit : seule la liste recopiée de la console est permise.
// Ta liste à toi : ~/.atelier-freeworker/alibaba-gratuits.json (modèle de fichier : ./alibaba-gratuits.json). Sans elle, tout Alibaba est bloqué.
const ALIBABA = [join(DONNEES, 'alibaba-gratuits.json'), new URL('./alibaba-gratuits.json', import.meta.url)].reduce((a, f) => {
  try { return a ?? JSON.parse(readFileSync(f, 'utf8')) } catch { return a }
}, null) ?? { fin: '', modeles: [] }
export function alibabaGratuit(id, jour = new Date().toISOString().slice(0, 10)) {
  // Experiential : seuls les modèles « :free » ne touchent pas au crédit du compte.
  if (/^(anthropic\/)?experiential\//.test(id ?? '')) return id.endsWith(':free')
  return !/^(anthropic\/)?alibaba_cloud\//.test(id ?? '') || (jour <= ALIBABA.fin && ALIBABA.modeles.includes(id.replace(/^(anthropic\/)?alibaba_cloud\//, '')))
}
const GRATUIT = {
  nvidia_nim: () => true,
  groq: () => true,
  cohere: (m) => /command-a|north/.test(m),
  kilo: (m) => m.endsWith(':free'),
  open_router: (m) => m.endsWith(':free'),
  opencode_zen: (m) => m.endsWith('-free'),
  zai_api: (m) => /flash/.test(m),
  gemini: (m) => /flash|gemma/.test(m),
  // Réservés à l'offre payante de Cloudflare (page tarifs, 16/12/2026) : Kimi, GLM 5.x, DeepSeek V4.
  cloudflare: (m) => /gpt-oss-120b|glm-4\.7|gemma-4|nemotron-3|qwen3\.8|llama-4/.test(m),
  experiential: (m) => m.endsWith(':free') && !/decisions|clef|uncensored/.test(m),
  alibaba_cloud: (m) => alibabaGratuit('alibaba_cloud/' + m),
}
const PAS_UN_CHAT = /embed|guard|whisper|tts|audio|live|image|transcribe|translate|translation|vision|rerank|ocr|pii|decider|decision|topic|orpheus|calibration|toolcall|computer-use|robotics|nano|allam|aya|-lite|r7b|-\d(\.\d)?b\b|e[24]b|\(no thinking\)|\/~|latest|omni/i

export function gratuitEtUtile(id) {
  const i = id.indexOf('/')
  const f = id.slice(0, i)
  return !!GRATUIT[f]?.(id.slice(i + 1)) && !PAS_UN_CHAT.test(id)
}
// Jamais mesuré, ou mesuré seulement à travers un remplaçant (fournisseur saturé) il y a plus de 6 jours.
export function aMesurer(modeles, resultats, maintenant = Date.now()) {
  const vus = new Map(resultats.map((r) => [r.modele, r]))
  return modeles.filter(gratuitEtUtile).filter((m) => {
    const r = vus.get(m)
    if (!r) return true
    const e = Object.values(r.epreuves ?? {})
    return e.length > 0 && e.every((x) => x.remplacePar) && maintenant - (r.quand ?? 0) > 6 * JOUR
  })
}
// Un modèle de chaque fournisseur à tour de rôle, les versions les plus récentes d'abord.
export function parPriorite(modeles) {
  const files = Object.values(Object.groupBy(modeles, (m) => m.split('/')[0]))
  for (const f of files) f.sort((a, b) => version(b) - version(a))
  const sortie = []
  for (let i = 0; files.some((f) => f[i]); i++) for (const f of files) if (f[i]) sortie.push(f[i])
  return sortie
}
const version = (m) => Math.max(0, ...[...m.matchAll(/(?:^|[-/a-z])(\d{1,2}(?:\.\d+)?)(?=[-:]|$)/g)].map((x) => Number(x[1])).filter((n) => n < 10))
// Sites cités dans la liste publique (un par domaine).
export function sitesDe(md) {
  const s = {}
  for (const [, nom, url] of md.matchAll(/\[([^\]\n]{2,60})\]\((https?:\/\/[^)\s]+)\)/g)) {
    let h
    try { h = new URL(url).hostname.replace(/^(www|api|console|dashboard|app|docs|platform|cloud|build)\./, '') } catch { continue }
    if (!/github|shields\.io|star-history|twitter|^x\.com|discord/.test(h)) s[h] ??= nom.replace(/[*`]/g, '').trim()
  }
  return s
}

const lire = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return d } }
const admin = async (chemin) => {
  const r = await fetch(FCC + chemin, { headers: { 'x-api-key': 'freecc' }, signal: AbortSignal.timeout(20_000) })
  if (!r.ok) throw new Error(`proxy : HTTP ${r.status}`)
  return r.json()
}

async function verifier(f, modeles, resultats) {
  const siens = modeles.filter((m) => m.startsWith(f + '/'))
  const chat = siens.filter((m) => !PAS_UN_CHAT.test(m))
  // De préférence un modèle qui a déjà vraiment répondu au benchmark.
  const connu = resultats.filter((r) => r.fournisseur === f && r.score > 0 && chat.includes(r.modele)).sort((a, b) => b.score - a.score)[0]?.modele
  const choix = connu ?? chat.find((m) => gratuitEtUtile(m) && /flash|lightning|gpt-oss|plus/.test(m)) ?? chat.find(gratuitEtUtile) ?? chat.find((m) => /small|flash|mini|gpt-oss/.test(m)) ?? chat[0]
  if (!choix) return { etat: 'aucun modèle listé' }
  try {
    const r = await appel(choix, [{ role: 'user', content: 'Réponds seulement : ok' }], { max_tokens: 300, timeout: 60_000 })
    if (!r.vraiModele) return { etat: 'inconnu', modele: choix }
    return r.vraiModele === choix ? { etat: 'ok', modele: choix, secondes: r.secondes } : { etat: 'refusé', modele: choix, remplacePar: r.vraiModele }
  } catch (e) { return { etat: 'erreur', modele: choix, raison: e.message.slice(0, 120) } }
}

async function principal() {
  const seul = process.argv.find((a) => a.startsWith('--fournisseur='))?.split('=')[1]
  const sortie = join(DONNEES, 'veille.json')
  const avant = lire(sortie, {})
  const config = await admin('/admin/api/config')
  const modeles = (await admin('/admin/api/models')).models ?? []
  const branches = config.provider_status.filter((p) => p.kind === 'remote' && p.status === 'configured').map((p) => p.provider_id).filter((f) => !seul || f === seul)
  const resultats = lire(join(DONNEES, 'benchmark.json'), {}).resultats ?? []
  const etats = { ...avant.etats }
  if (!process.argv.includes('--sans-appel')) await Promise.all(branches.map(async (f) => { etats[f] = { ...await verifier(f, modeles, resultats), quand: Date.now() } }))
  const restent = parPriorite(aMesurer(modeles, resultats).filter((m) => branches.includes(m.split('/')[0]) && etats[m.split('/')[0]]?.etat !== 'aucun modèle listé'))
  const v = { ...avant, date: seul ? avant.date : new Date().toISOString(), etats, aMesurer: restent }
  if (!seul) {
    const catalogue = config.provider_status.map((p) => p.provider_id)
    v.nouveauxDansLeProxy = avant.catalogue ? catalogue.filter((c) => !avant.catalogue.includes(c)) : []
    v.catalogue = catalogue
    try {
      const r = await fetch(LISTE, { signal: AbortSignal.timeout(20_000) })
      const sites = r.ok ? sitesDe(await r.text()) : {}
      if (Object.keys(sites).length < 5) throw new Error('liste publique vide ou illisible')
      v.nouveauxSites = avant.sites ? Object.entries(sites).filter(([h]) => !avant.sites[h]).map(([h, n]) => `${n} (${h})`) : []
      v.sites = sites; delete v.erreurListe
    } catch (e) { v.erreurListe = e.message; v.nouveauxSites = [] }
  }
  mkdirSync(DONNEES, { recursive: true })
  writeFileSync(sortie, JSON.stringify(v, null, 2))
  for (const f of branches) console.log(`${f.padEnd(14)} ${etats[f]?.etat}  ${etats[f]?.modele ?? ''}  ${etats[f]?.raison ?? etats[f]?.remplacePar ?? ''}`)
  console.log(`À mesurer (${restent.length}) : ${restent.join(', ') || 'rien'}`)
  if (!seul) console.log(`Proxy, nouveaux : ${v.nouveauxDansLeProxy.join(', ') || 'aucun'}\nListe publique (${Object.keys(v.sites ?? {}).length} sites), nouveaux : ${v.erreurListe ?? (v.nouveauxSites.join(', ') || 'aucun')}`)
}
if (import.meta.url === `file://${process.argv[1]}`) await principal()
