#!/usr/bin/env node
// Atelier FreeWorker — serveur local (127.0.0.1 uniquement), sans dépendance.
//
//  · sert l'interface (public/)
//  · parle au proxy Free Claude Code (fcc, 127.0.0.1:8082) : chat, comptes, chaîne de secours
//  · compte les tokens par fournisseur : tout ce qui passe par ici (chat + campagnes lancées
//    depuis l'Atelier) est mesuré, et l'en-tête `request-id` de fcc est rapproché de son
//    journal pour savoir quel fournisseur a VRAIMENT répondu (fcc peut basculer)
//  · lance les campagnes FreeWorker et en diffuse le journal en direct
//
//   node server.mjs            → http://127.0.0.1:8090

import http from 'node:http'
import { spawn, spawnSync } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync, openSync, readSync, closeSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, delimiter, dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { appendFileSync } from 'node:fs'
import { analyserEtEcrire, FICHIER_PLAFONDS, JOURNAL } from './plafonds.mjs'
import { REGLAGES_DEFAUT, PARALLELE_MAX, choisir, choisirVoie, apresFin, dansFenetre, prochaineOuverture } from './file.mjs'
import { historique, statistiques, estimer } from './estimation.mjs'
import { classer, QUOTAS } from './classement.mjs'
import { lireCleCloudflare, trouverCompte } from './cloudflare.mjs'
import { alibabaGratuit } from './veille.mjs'

// Où l'erreur est née (« @ plafonds.mjs:120 ») : l'entretien automatique s'en sert pour réparer.
const lieu = (e) => '@ ' + (String(e?.stack).match(/\/([\w.-]+\.mjs:\d+):\d+/)?.[1] ?? '?')

const PORT = Number(process.env.ATELIER_PORT ?? 8090)
const FCC = process.env.ATELIER_FCC ?? 'http://127.0.0.1:8082'
const FCC_CLE = 'freecc'
const ICI = dirname(fileURLToPath(import.meta.url))
const PUBLIC = join(ICI, 'public')
const DONNEES = process.env.ATELIER_DONNEES ?? join(homedir(), '.atelier-freeworker') // autre dossier = instance de test
const CAMPAGNES_DIR = join(homedir(), 'Documents', 'FreeWorker')
const FCC_LOG = join(homedir(), '.fcc', 'logs', 'server.log')
const FCC_ENV = join(homedir(), '.fcc', '.env')
const FCC_STATIC = (() => {
  const fin = ['site-packages', 'free_claude_code', 'api', 'admin_static', 'providers']
  // Windows : uv range ses outils sous %APPDATA%, avec Lib\ au lieu de lib/pythonX.Y/.
  // Un uv lancé depuis une app empaquetée (MSIX) écrit dans son AppData virtualisé, pas dans le vrai.
  if (process.platform === 'win32') {
    const paquets = join(process.env.LOCALAPPDATA ?? '', 'Packages')
    let racines = [process.env.APPDATA ?? '']
    try { racines = racines.concat(readdirSync(paquets).map((p) => join(paquets, p, 'LocalCache', 'Roaming'))) } catch {}
    return racines.map((r) => join(r, 'uv', 'tools', 'free-claude-code', 'Lib', ...fin)).find((d) => existsSync(d)) ?? null
  }
  try {
    const base = join(homedir(), '.local', 'share', 'uv', 'tools', 'free-claude-code', 'lib')
    return join(base, readdirSync(base).find((d) => d.startsWith('python')), ...fin)
  } catch { return null }
})()
mkdirSync(DONNEES, { recursive: true })
// L'app lancée depuis le Finder hérite d'un PATH minimal : on y remet node, free-workers, claude.
process.env.PATH = [join(homedir(), '.freeworker', 'node', process.platform === 'win32' ? '' : 'bin'), join(homedir(), '.local', 'bin'), ...(process.platform === 'win32' ? [] : ['/opt/homebrew/bin', '/usr/local/bin']), process.env.PATH].join(delimiter)

// ─────────────────────────── Fournisseurs gratuits mis en avant ───────────────────────────
// Identifiants = ceux de fcc. Les liens viennent du catalogue de fcc (credential_url).
// Règle (17/12/2026) : QUE du gratuit. Un fournisseur qui devient payant est enlevé d'ici.
// Carte demandée : seulement si rien ne peut être acheté sans accord (prépayé ou blocage), et en dernier (payant: true).
// Enlevés : poolside (connexion réservée à leur organisation), cerebras, mistral, huggingface, sambanova, vercel, ollama_cloud. Regolo : à enlever après ses 30 jours d'essai.
const GRATUITS = [
  { id: 'nvidia_nim', aide: 'Gros catalogue de modèles. Gratuit, limité en vitesse. Ton fournisseur principal.' },
  { id: 'kilo', aide: 'Passerelle Kilo : modèles Nemotron gratuits, avec un quota séparé de Nvidia. Marche même sans compte (200 requêtes/heure) ; avec un compte gratuit, la limite monte.' },
  { id: 'gemini', aide: 'Google AI Studio. Offre gratuite avec quota quotidien ; accepte les grosses requêtes de FreeWorker.' },
  { id: 'zai_api', action: { texte: 'Créer une nouvelle clé ↗', lien: 'https://z.ai/manage-apikey/apikey-list' }, aide: 'Z.ai (GLM). Modèles « Flash » gratuits (glm-4.7-flash, ~1 000 requêtes/jour). Compte gratuit, sans carte.' },
  { id: 'cloudflare', aide: 'Workers AI : 10 000 « neurones » gratuits par jour. Colle ensemble l\'identifiant de compte et le jeton, séparés par un espace.' },
  { id: 'alibaba_cloud', action: { texte: 'Active « Free Quota Only » pour tous les modèles ↗', lien: 'https://modelstudio.console.alibabacloud.com/ap-southeast-1/costing-balance/free-quota' }, aide: 'Les plus gros modèles (GLM 5.4, Kimi K3.1, DeepSeek V4 Pro, Qwen) : en général 1 million de tokens offerts par modèle, pendant 90 jours. ATTENTION : sans « Free Quota Only », la suite est facturée.' },
  { id: 'regolo', aide: 'NOUVEAU. Hébergé en Europe. Essai de 30 jours : 1 million de tokens par jour, sans carte, sans débit automatique à la fin. Gros modèles ouverts (DeepSeek, Qwen, GLM). Idéal pour les campagnes de nuit. Son défaut : seulement 30 jours.' },
  { id: 'publicai', aide: 'NOUVEAU. ONG suisse : Apertus 8B et 70B (EPFL/ETH), plus ALIA et SEA-LION. Compte gratuit sans carte, 2 $ de crédit offerts puis payant au token : à surveiller. Idéal pour du tri et du français.' },
  { id: 'lightning', aide: 'NOUVEAU. Beaucoup de modèles avec une seule clé, des tokens offerts à l\'inscription (une seule fois). Son défaut : demande un numéro de téléphone.' },
  { id: 'open_router', aide: 'Modèles marqués « :free » seulement. Environ 50 requêtes par jour sans recharge.' },
  { id: 'groq', aide: 'Extrêmement rapide, mais refuse les grosses requêtes de FreeWorker : idéal pour le chat.' },
  { id: 'cohere', aide: 'Clé d\'essai gratuite : 1 000 appels par mois, 20 par minute. Usage personnel seulement.' },
  { id: 'opencode_zen', aide: 'Quelques modèles gratuits, souvent épuisés dès le matin (quota partagé).' },
  { id: 'experiential', payant: true, aide: 'En dernier choix : vérifie une carte (1 $, rendu ou gardé en crédit). Ensuite 1 million de tokens gratuits par jour sur GPT-6 Luna et DeepSeek V4.1 Flash. Sans crédit, les appels s\'arrêtent : rien n\'est acheté tant que tu laisses « Auto-recharge » désactivé.' },
]
const LIENS = {
  nvidia_nim: 'https://build.nvidia.com/settings/api-keys',
  open_router: 'https://openrouter.ai/keys',
  groq: 'https://console.groq.com/keys',
  gemini: 'https://aistudio.google.com/apikey',
  cerebras: 'https://cloud.cerebras.ai',
  mistral: 'https://console.mistral.ai/',
  sambanova: 'https://cloud.sambanova.ai/apis',
  huggingface: 'https://huggingface.co/settings/tokens',
  ollama_cloud: 'https://ollama.com/settings/keys',
  opencode_zen: 'https://opencode.ai/auth',
  kilo: 'https://app.kilo.ai',
  zai_api: 'https://z.ai/manage-apikey/apikey-list',
  vercel: 'https://vercel.com/docs/ai-gateway',
  cohere: 'https://dashboard.cohere.com/api-keys',
  regolo: 'https://regolo.ai/signup',
  publicai: 'https://platform.publicai.co/',
  experiential: 'https://platform.experientiallabs.ai/settings/api-keys',
  lightning: 'https://lightning.ai/lightning-ai/model-apis/models',
  cloudflare: 'https://dash.cloudflare.com/?to=/:account/ai/workers-ai',
  alibaba_cloud: 'https://www.alibabacloud.com/help/en/model-studio/get-api-key',
}

// Fournisseurs que fcc ne connaît pas : ajoutés comme « fournisseur personnalisé » quand la clé est collée.
const PERSO = { regolo: { display_name: 'Regolo.ai', base_url: 'https://api.regolo.ai/v1' }, publicai: { display_name: 'Public AI (Apertus)', base_url: 'https://api.publicai.co/v1' } }

// ─────────────────────────── petits outils ───────────────────────────
const lireJson = (f, defaut) => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return defaut } }
const ecrireJson = (f, v) => writeFileSync(f, JSON.stringify(v, null, 2))
const jour = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const PARAMS = join(DONNEES, 'reglages.json')
const USAGE = join(DONNEES, 'usage.json')
let reglages = lireJson(PARAMS, { limites: {} })
let usage = lireJson(USAGE, {})
let usageSale = false
setInterval(() => { if (usageSale) { usageSale = false; ecrireJson(USAGE, usage) } }, 2000)

// Bilans des campagnes FreeWorker : celles lancées depuis l'Atelier ET celles lancées par Claude
// (free-workers passe par /c/<nom>/v1/… quand l'Atelier est ouvert). Tokens détaillés par modèle.
const BILANS = join(DONNEES, 'campagnes.json')
let bilans = lireJson(BILANS, {})
let bilansSales = false
setInterval(() => { if (bilansSales) { bilansSales = false; ecrireJson(BILANS, bilans) } }, 2000)
function bilan(tag, infos = {}) {
  const b = (bilans[tag] ??= { titre: tag, source: 'claude', debut: Date.now(), dernier: Date.now(), modeles: {} })
  Object.assign(b, infos)
  // On ne garde que les 60 plus récentes.
  const cles = Object.keys(bilans)
  if (cles.length > 60) for (const k of cles.sort((a, b) => bilans[a].dernier - bilans[b].dernier).slice(0, cles.length - 60)) delete bilans[k]
  bilansSales = true
  return b
}

// Une ligne par requête (heure, modèle, tokens, taille envoyée) : c'est ce que plafonds.mjs
// rapproche des saturations du proxy pour mesurer le plafond de chaque modèle.
function compter(fournisseur, modele, entree, sortie, tag = null, extra = {}) {
  try { appendFileSync(JOURNAL, JSON.stringify({ t: Date.now(), f: fournisseur, m: modele || 'inconnu', e: entree, s: sortie, rid: extra.rid ?? null, taille: extra.taille ?? null, tag }) + '\n') } catch {}
  const j = (usage[jour()] ??= {})
  const u = (j[fournisseur] ??= { entree: 0, sortie: 0, requetes: 0 })
  u.entree += entree; u.sortie += sortie; u.requetes += 1
  const m = ((u.modeles ??= {})[modele || 'inconnu'] ??= { entree: 0, sortie: 0, requetes: 0 })
  m.entree += entree; m.sortie += sortie; m.requetes += 1
  usageSale = true
  if (tag) {
    const b = bilan(tag, { dernier: Date.now() })
    const bm = (b.modeles[`${fournisseur}/${modele || 'inconnu'}`] ??= { entree: 0, sortie: 0, requetes: 0 })
    bm.entree += entree; bm.sortie += sortie; bm.requetes += 1
  }
}
// Plafonds de chaque modèle : recalculés toutes les 2 minutes à partir des deux journaux.
let plafonds = lireJson(FICHIER_PLAFONDS, { modeles: {} })
function recalculerPlafonds() { try { plafonds = analyserEtEcrire() } catch (e) { console.error('plafonds :', e.message, lieu(e)) } }
setTimeout(recalculerPlafonds, 3000)
setInterval(recalculerPlafonds, 2 * 60_000)

function lireValeurEnv(env, nom) {
  const brut = env.match(new RegExp(`^${nom}=(.*)$`, 'm'))?.[1]?.trim()
  if (!brut) return ''
  let v = brut
  if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\')
  if (v.startsWith('[')) { try { const l = JSON.parse(v); return (Array.isArray(l) ? l.find((x) => typeof x === 'string' && x) : '') ?? '' } catch { return '' } }
  return v
}

async function fcc(chemin, opts = {}) {
  const r = await fetch(FCC + chemin, {
    ...opts,
    headers: { 'content-type': 'application/json', 'x-api-key': FCC_CLE, ...(opts.headers ?? {}) },
    signal: opts.signal ?? AbortSignal.timeout(opts.timeout ?? 20_000),
  })
  const texte = await r.text()
  let json = null
  try { json = JSON.parse(texte) } catch {}
  if (!r.ok) throw Object.assign(new Error(json?.detail ?? json?.error?.message ?? texte.slice(0, 300) ?? `HTTP ${r.status}`), { status: r.status })
  return json
}

// ─────────────────────────── journal de fcc : qui a répondu, qui sature ───────────────────────────
// Lecture incrémentale : on garde la position et on ne relit que la fin ajoutée.
const parRequete = new Map() // request_id → { fournisseur, modele, statut, ok }
const evenements = []        // [{ t, fournisseur, ok, statut, raison }] des 24 dernières heures
const requetesDuJour = {}    // jour → fournisseur → nb (tout le trafic de fcc, pas seulement l'Atelier)
let logPos = 0
let logReste = ''
function suivreLog() {
  let taille
  try { taille = statSync(FCC_LOG).size } catch { return }
  if (taille < logPos) { logPos = 0; logReste = '' } // journal tourné
  if (taille === logPos) return
  const fd = openSync(FCC_LOG, 'r')
  const buf = Buffer.alloc(Math.min(taille - logPos, 8 * 1024 * 1024))
  readSync(fd, buf, 0, buf.length, logPos)
  closeSync(fd)
  logPos += buf.length
  const lignes = (logReste + buf.toString('utf8')).split('\n')
  logReste = lignes.pop()
  for (const l of lignes) {
    // Un fournisseur qui échoue puis cède la main à un secours : la requête finit « réussie »
    // (par un autre), mais l'échec de CE fournisseur doit se voir sur sa carte.
    const bascule = l.includes('Model fallback') && l.match(/"message": "Model fallback: [^"]*?from=([a-z_]+)\/(\S+) to=\S+ [^"]*?failure_kind=(\w+) status_code=(\d+)[^"]*", .*?"timestamp": ([\d.]+)/)
    if (bascule) {
      evenements.push({ t: Number(bascule[5]) * 1000, fournisseur: bascule[1], modele: bascule[2], ok: false, statut: Number(bascule[4]), raison: bascule[3] })
      continue
    }
    if (!l.includes('request.completed')) continue
    try {
      const rec = JSON.parse(l).record
      const e = rec.extra
      if (e.event !== 'request.completed' || !e.provider_id) continue
      const t = (rec.time?.timestamp ?? Date.now() / 1000) * 1000
      const ok = e.outcome === 'success'
      parRequete.set(e.request_id, { fournisseur: e.provider_id, modele: e.model, ok })
      const j = jour(new Date(t))
      const rj = (requetesDuJour[j] ??= {})
      rj[e.provider_id] = (rj[e.provider_id] ?? 0) + 1
      evenements.push({ t, fournisseur: e.provider_id, modele: e.model, ok, statut: e.status_code, raison: e.failure_reason })
    } catch {}
  }
  const limite = Date.now() - 24 * 3600_000
  while (evenements.length && evenements[0].t < limite) evenements.shift()
  if (parRequete.size > 5000) for (const k of [...parRequete.keys()].slice(0, 2000)) parRequete.delete(k)
}
suivreLog()
setInterval(suivreLog, 1500)

async function fournisseurDeRequete(requestId, modeleDemande) {
  for (let i = 0; i < 8; i++) {
    suivreLog()
    const r = parRequete.get(requestId)
    if (r) return { fournisseur: r.fournisseur, modele: r.modele }
    await new Promise((ok) => setTimeout(ok, 400))
  }
  // Pas trouvé dans le journal : on devine d'après le nom demandé (« fournisseur/modèle »).
  const m = String(modeleDemande ?? '')
  return m.includes('/') ? { fournisseur: m.split('/')[0], modele: m.split('/').slice(1).join('/') } : { fournisseur: 'inconnu', modele: m || 'inconnu' }
}

// Lit l'usage dans un flux SSE Anthropic (message_start → entrée, message_delta → sortie).
function compteurSSE() {
  let reste = ''
  const u = { entree: 0, sortie: 0 }
  return {
    u,
    nourrir(chunk) {
      const lignes = (reste + chunk).split('\n')
      reste = lignes.pop()
      for (const l of lignes) {
        if (!l.startsWith('data:')) continue
        try {
          const d = JSON.parse(l.slice(5))
          const us = d.message?.usage ?? d.usage
          if (!us) continue
          const entree = (us.input_tokens ?? 0) + (us.cache_read_input_tokens ?? 0) + (us.cache_creation_input_tokens ?? 0)
          if (entree) u.entree = Math.max(u.entree, entree)
          if (us.output_tokens) u.sortie = Math.max(u.sortie, us.output_tokens)
        } catch {}
      }
    },
  }
}

// ─────────────────────────── /v1/* : passe-plat compteur vers fcc ───────────────────────────
// Les campagnes lancées depuis l'Atelier pointent ici (proxy: 127.0.0.1:8090) : chaque
// requête de l'exécutant est comptée puis transmise telle quelle à fcc.
// Choix « Automatique » (modèles nommés claude-…) : l'ordre vient de chef/ordre.py, recalculé seul d'après les examens
// et les pannes vécues. Un modèle qui refuse est mis de côté et le suivant prend la main avant le premier mot.
const misDeCote = new Map()
function chaineAuto() {
  const o = lireJson(join(DONNEES, 'ordre.json'), {}).auto ?? []
  const sante = lireJson(join(DONNEES, 'places', 'sante.json'), {})
  const libre = (m) => (sante[m]?.repos ?? 0) * 1000 < Date.now() && (misDeCote.get(m) ?? 0) < Date.now()
  return o.filter((m) => alibabaGratuit(m) && libre(m)).slice(0, 5)
}
function ecarter(m, statut) { misDeCote.set(m, Date.now() + (statut === 413 || statut === 400 ? 60_000 : [401, 402, 403].includes(statut) ? 24 * 3600_000 : 10 * 60_000)) }
const estAuto = (m) => /^claude-/.test(m ?? '')

function passePlat(req, res, tag = null, chemin = req.url) {
  const morceaux = []
  req.on('data', (c) => morceaux.push(c))
  req.on('end', () => {
    let corps = Buffer.concat(morceaux)
    let modele = null
    let demande = null
    try { demande = JSON.parse(corps.toString('utf8')); modele = demande.model } catch {}
    const alias = modele
    const suite = estAuto(modele) && chemin.startsWith('/v1/messages') && !chemin.includes('count_tokens') ? chaineAuto() : []
    const essayer = () => {
    if (suite.length) { modele = suite.shift(); corps = Buffer.from(JSON.stringify({ ...demande, model: modele })) } else if (modele !== alias) { modele = alias; corps = Buffer.concat(morceaux) }
    if (!alibabaGratuit(modele)) return envoyer(res, 403, { type: 'error', error: { type: 'permission_error', message: HORS_QUOTA } })
    const cible = new URL(chemin, FCC)
    const entetes = { ...req.headers, host: cible.host, 'content-length': corps.length }
    delete entetes.connection
    const amont = http.request(cible, { method: req.method, headers: entetes }, (r) => {
      if (r.statusCode >= 400 && modele !== alias) { r.resume(); ecarter(modele, r.statusCode); if (!res.destroyed) essayer(); return }
      res.writeHead(r.statusCode, r.headers)
      const estMessage = chemin.startsWith('/v1/messages') && !chemin.includes('count_tokens')
      const sse = compteurSSE()
      const brut = []
      r.on('data', (c) => {
        res.write(c)
        if (estMessage) { sse.nourrir(c.toString('utf8')); if (brut.length < 64) brut.push(c) }
      })
      r.on('end', async () => {
        res.end()
        if (!estMessage || r.statusCode >= 400) return
        let { entree, sortie } = sse.u
        if (!entree && !sortie) { // réponse non diffusée : JSON complet
          try { const j = JSON.parse(Buffer.concat(brut).toString('utf8')); entree = j.usage?.input_tokens ?? 0; sortie = j.usage?.output_tokens ?? 0 } catch {}
        }
        const qui = await fournisseurDeRequete(r.headers['request-id'], modele)
        compter(qui.fournisseur, qui.modele, entree, sortie, tag, { rid: r.headers['request-id'], taille: Math.round(corps.length / 4) })
      })
    })
    // Le client a raccroché : on coupe aussi le modèle, sinon il garde une des 2 places du fournisseur.
    res.on('close', () => { if (!res.writableFinished) amont.destroy() })
    amont.on('error', (e) => { if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' }); res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: `Proxy fcc injoignable : ${e.message}` } })) })
    amont.end(corps)
    }
    essayer()
  })
}

// ─────────────────────────── chat ───────────────────────────
const SYSTEME = `Tu es l'assistant de l'« Atelier FreeWorker », qui tourne sur le Mac de l'utilisateur avec des modèles gratuits. Tu réponds en français, simplement, sans jargon inutile.

Tu as trois outils :
- lister_dossier et lire_fichier : regarder les fichiers de l'utilisateur (lecture seule).
- lancer_freeworker : confier une tâche de fabrication (écrire ou modifier des fichiers) à FreeWorker.

FreeWorker est une boucle : un modèle gratuit exécute la consigne, puis un script « juge » vérifie le résultat SUR LE DISQUE. Tant que le juge n'est pas satisfait, la boucle recommence (en renvoyant au modèle ce que le juge a affiché). L'utilisateur voit ta proposition et clique « Lancer » ou « Refuser ».

Règles pour lancer_freeworker :
1. consigne : UNE action, ZÉRO condition (jamais « si… sinon »). Nomme précisément les fichiers et l'outil à utiliser (Write pour créer, Edit pour modifier, Read pour lire). Une tâche trop grosse se découpe en plusieurs campagnes successives.
2. juge : un module JavaScript pour Node (syntaxe import, pas require) qui RELIT les fichiers dans le dossier courant et termine par process.exit(0) seulement si l'objectif est atteint, process.exit(1) sinon. Entoure les lectures d'un try/catch (fichier absent = exit 1). Affiche avec console.log ce qui manque : ce texte est renvoyé au modèle pour qu'il corrige. Le juge ne modifie jamais rien. Pour charger un module du projet : await import(new URL('./fichier.mjs', 'file://' + process.cwd() + '/'))
3. dossier : chemin absolu du projet. Si l'utilisateur n'en a pas donné, laisse vide : un dossier neuf sera créé dans ~/Documents/FreeWorker.
4. Un juge trop gentil valide un travail bâclé ; un juge trop strict fait tourner la boucle pour rien. Vérifie le RÉSULTAT attendu, pas la manière.

Exemple de juge :
import { readFileSync } from 'node:fs'
try {
  const t = readFileSync('liste.txt', 'utf8').trim().split('\\n')
  if (t.length !== 10) { console.log('liste.txt a', t.length, 'lignes au lieu de 10'); process.exit(1) }
  process.exit(0)
} catch { console.log('liste.txt est absent'); process.exit(1) }

Pour une simple question ou une discussion, réponds directement sans outil.

Chantier fragmenté (outil proposer_chantier) : quand le travail se découpe en morceaux INDÉPENDANTS (plusieurs modules, plusieurs fichiers qui ne dépendent pas les uns des autres), propose plutôt un chantier : 2 à 12 fragments, chacun avec sa consigne et son juge, comme pour lancer_freeworker. Chaque fragment travaille dans son propre sous-dossier, en même temps que les autres, sur un fournisseur gratuit différent : c'est bien plus rapide. Un fragment ne doit jamais avoir besoin du résultat d'un autre ; ce qui dépend d'un autre se fait après, dans une campagne normale. L'utilisateur voit une estimation de durée avant d'accepter.

Pour un gros chantier (long, ou qui peut attendre), rappelle que la carte FreeWorker a un bouton « Mettre en file (nuit) » : la campagne partira la nuit, quand les quotas gratuits sont neufs.`

const OUTILS = [
  {
    name: 'lancer_freeworker',
    description: "Propose à l'utilisateur de confier une tâche à FreeWorker. Il voit la consigne et le juge, puis accepte ou refuse.",
    input_schema: {
      type: 'object',
      properties: {
        titre: { type: 'string', description: 'Titre court de la tâche, en français' },
        dossier: { type: 'string', description: 'Chemin absolu du dossier de travail, ou vide pour un dossier neuf' },
        consigne: { type: 'string', description: "La consigne donnée à l'exécutant : une action, zéro condition" },
        juge: { type: 'string', description: 'Code JavaScript (module ESM) du juge : exit 0 = objectif atteint' },
        tours_max: { type: 'integer', description: 'Nombre maximal de tours (défaut 8)' },
      },
      required: ['titre', 'consigne', 'juge'],
    },
  },
  {
    name: 'proposer_chantier',
    description: "Propose un chantier fragmenté : plusieurs campagnes FreeWorker indépendantes lancées EN PARALLÈLE sur des fournisseurs gratuits différents. L'utilisateur voit les fragments et une estimation de durée, puis lance, met en file de nuit, ou refuse.",
    input_schema: {
      type: 'object',
      properties: {
        titre: { type: 'string', description: 'Titre court du chantier' },
        dossier: { type: 'string', description: 'Dossier absolu où créer les sous-dossiers des fragments, ou vide pour un dossier neuf' },
        fragments: {
          type: 'array',
          description: '2 à 12 fragments indépendants',
          items: {
            type: 'object',
            properties: {
              titre: { type: 'string' },
              consigne: { type: 'string', description: 'Une action, zéro condition ; fichiers à écrire dans le dossier courant' },
              juge: { type: 'string', description: 'Code JavaScript (module ESM) du juge : exit 0 = objectif atteint' },
              tours_max: { type: 'integer' },
            },
            required: ['titre', 'consigne', 'juge'],
          },
        },
      },
      required: ['titre', 'fragments'],
    },
  },
  {
    name: 'lister_dossier',
    description: "Liste le contenu d'un dossier de l'utilisateur (lecture seule).",
    input_schema: { type: 'object', properties: { chemin: { type: 'string' } }, required: ['chemin'] },
  },
  {
    name: 'lire_fichier',
    description: "Lit un fichier texte de l'utilisateur (lecture seule, 60 000 caractères max).",
    input_schema: { type: 'object', properties: { chemin: { type: 'string' } }, required: ['chemin'] },
  },
]

function cheminSur(p) {
  const abs = resolve(String(p ?? '').replace(/^~(?=$|\/)/, homedir()))
  if (!abs.startsWith(homedir())) throw new Error('Accès limité à ton dossier personnel.')
  return abs
}

function outilLecture(nom, entree) {
  if (nom === 'lister_dossier') {
    const d = cheminSur(entree.chemin)
    const items = readdirSync(d, { withFileTypes: true }).filter((e) => !e.name.startsWith('.')).slice(0, 300)
    return items.map((e) => (e.isDirectory() ? `${e.name}/` : e.name)).join('\n') || '(dossier vide)'
  }
  if (nom === 'lire_fichier') {
    const f = cheminSur(entree.chemin)
    const t = readFileSync(f, 'utf8')
    return t.length > 30_000 ? t.slice(0, 30_000) + `\n[…tronqué : ${t.length - 30_000} caractères omis pour économiser des tokens]` : t
  }
  throw new Error(`Outil inconnu : ${nom}`)
}

// Diffuse la réponse de fcc vers le navigateur, et compte au passage.
const HORS_QUOTA = "Ce modèle n'est pas gratuit sur ce compte (ou son quota a expiré) : appel bloqué pour ne rien payer."
async function chat(req, res, corps) {
  if (!alibabaGratuit(corps.modele)) return envoyer(res, 403, { erreur: HORS_QUOTA })
  const { messages, modele } = corps
  const demande = {
    model: modele || 'claude-opus-5',
    max_tokens: 8000,
    stream: true,
    system: SYSTEME,
    tools: OUTILS,
    messages,
  }
  let r
  try {
    for (const m of [...(estAuto(demande.model) ? chaineAuto() : []), demande.model]) {
      r = await fetch(FCC + '/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': FCC_CLE, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ ...demande, model: m }),
      })
      if (r.ok || m === demande.model) break
      ecarter(m, r.status); await r.body?.cancel()
    }
  } catch (e) {
    return envoyer(res, 502, { erreur: `Le proxy Free Claude Code ne répond pas. Ouvre l'app « Free Claude Code ». (${e.message})` })
  }
  if (!r.ok) {
    const t = await r.text()
    let msg = t
    try { msg = JSON.parse(t).error?.message ?? t } catch {}
    return envoyer(res, r.status, { erreur: msg.slice(0, 600) })
  }
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
  const sse = compteurSSE()
  const dec = new TextDecoder()
  const requestId = r.headers.get('request-id')
  let fini = false
  req.on('close', () => { fini = true })
  try {
    for await (const c of r.body) {
      const t = dec.decode(c, { stream: true })
      sse.nourrir(t)
      if (!fini) res.write(t)
    }
  } catch {}
  res.end()
  const qui = await fournisseurDeRequete(requestId, demande.model)
  compter(qui.fournisseur, qui.modele, sse.u.entree, sse.u.sortie, null, { rid: requestId, taille: Math.round(JSON.stringify(demande).length / 4) })
}

// ─────────────────────────── campagnes FreeWorker ───────────────────────────
const SORTIES = {
  0: 'Objectif atteint : le juge a validé le résultat.',
  1: 'Nombre de tours maximal atteint sans succès.',
  2: 'Escalade : plusieurs échecs de suite, il faut une décision humaine.',
  3: 'Le juge a été modifié pendant la campagne : résultat non fiable.',
  4: "Boucle stérile : plus rien ne bouge sur le disque, l'exécutant n'agit plus.",
  5: 'Écriture détectée hors du dossier isolé.',
  6: "Aucun modèle ne répond en ce moment (quota ou panne) : la campagne n'a pas démarré.",
  7: "Le juge n'arrive pas à rendre de verdict (plantage ou délai dépassé).",
  8: 'Écriture hors du périmètre autorisé.',
}
const campagnes = new Map() // id → { lignes, abonnes:Set, fin, code, dossier }

function slug(t) {
  return String(t || 'tache').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'tache'
}

// `existant` : le dossier a déjà son .free-workers.json (un projet à toi, ex. Strata) — on le lance
// tel quel, sans rien réécrire.
function lancerCampagne({ titre, dossier, consigne, juge, tours_max, existant = false, modeles = null }) {
  const d = dossier && String(dossier).trim()
    ? cheminSur(dossier)
    : join(CAMPAGNES_DIR, `${jour()}-${slug(titre)}-${Date.now().toString(36).slice(-4)}`)
  const spec = join(d, '.free-workers.json')
  if (existant) {
    if (!existsSync(spec)) throw new Error(`Pas de .free-workers.json dans ${d}.`)
    titre ||= basename(d)
  } else {
    mkdirSync(d, { recursive: true })
    if (existsSync(spec)) renameSync(spec, `${spec}.avant-atelier-${Date.now()}`)
    writeFileSync(join(d, 'juge-atelier.mjs'), String(juge))
    ecrireJson(spec, {
      prompt: String(consigne),
      judge: 'node juge-atelier.mjs',
      judgeFiles: ['juge-atelier.mjs'],
      maxIterations: Math.max(1, Math.min(Number(tours_max) || 8, 30)),
      proxy: `http://127.0.0.1:${PORT}/c/${basename(d)}`,
    })
  }
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
  bilan(basename(d), { titre: String(titre || basename(d)), source: 'atelier', debut: Date.now(), dernier: Date.now() })
  const c = { id, titre, dossier: d, lignes: [], abonnes: new Set(), fin: false, code: null, debut: Date.now() }
  campagnes.set(id, c)
  const diffuser = (type, donnees) => {
    const ev = { type, ...donnees }
    c.lignes.push(ev)
    for (const r of c.abonnes) r.write(`data: ${JSON.stringify(ev)}\n\n`)
  }
  diffuser('info', { texte: `Dossier : ${d}` })
  const env = modeles?.length ? { ...process.env, FREE_WORKERS_MODELS: JSON.stringify(modeles) } : process.env
  if (modeles?.length) diffuser('info', { texte: `Voie : ${modeles[0]}` })
  const p = spawn(process.platform === 'win32' ? 'free-workers.cmd' : 'free-workers', [], { cwd: d, env, shell: process.platform === 'win32' })
  c.process = p
  let reste = ''
  const lire = (chunk) => {
    const lignes = (reste + chunk.toString('utf8')).split('\n')
    reste = lignes.pop()
    for (const l of lignes) {
      if (!l.trim()) continue
      let j = null
      try { j = JSON.parse(l) } catch {}
      if (j?.iteration && j.model) {
        c.dernierQuota = !!j.rateLimited
        diffuser('tour', {
          tour: j.iteration,
          reussi: j.reached,
          secondes: Math.round((j.workerMs ?? 0) / 1000),
          juge: j.jugeDit ?? '',
          executant: (j.workerDit ?? '').slice(0, 400),
          quota: j.rateLimited,
        })
      } else if (j?.stop) diffuser('info', { texte: `Arrêt : ${j.stop}${j.why ? ' — ' + j.why : ''}` })
      else if (j?.bascule) diffuser('info', { texte: `Bascule de modèle : ${j.bascule} (${j.why ?? ''})` })
      else if (/sonde/.test(l)) diffuser('info', { texte: 'Vérification que les modèles gratuits répondent…' })
    }
  }
  p.stdout.on('data', lire)
  p.stderr.on('data', lire)
  p.on('error', (e) => { diffuser('info', { texte: `Impossible de lancer free-workers : ${e.message}` }); terminer(-1) })
  p.on('close', (code) => terminer(code))
  function terminer(code) {
    if (c.fin) return
    c.fin = true
    c.code = code
    bilan(basename(d), { code, secondes: Math.round((Date.now() - c.debut) / 1000), dernier: Date.now() })
    try { c.surFin?.(code, c) } catch (e) { console.error('file :', e.message, lieu(e)) }
    let fichiers = []
    try { fichiers = readdirSync(d).filter((f) => !f.startsWith('.') && f !== 'juge-atelier.mjs').slice(0, 50) } catch {}
    diffuser('fin', { code, texte: SORTIES[code] ?? `Arrêt (code ${code}).`, dossier: d, fichiers, secondes: Math.round((Date.now() - c.debut) / 1000) })
    for (const r of c.abonnes) r.end()
    c.abonnes.clear()
  }
  return c
}

const nomDe = (id) => ({ nvidia_nim: 'NVIDIA', open_router: 'OpenRouter', groq: 'Groq', gemini: 'Gemini', cerebras: 'Cerebras', mistral: 'Mistral', sambanova: 'SambaNova', huggingface: 'Hugging Face', ollama_cloud: 'Ollama Cloud', opencode_zen: 'OpenCode Zen', kilo: 'Kilo', zai_api: 'Z.ai', vercel: 'Vercel', cohere: 'Cohere' })[id] ?? id

// ─────────────────────────── file d'attente (de nuit) ───────────────────────────
const FILE = join(DONNEES, 'file.json')
let file = lireJson(FILE, { reglages: { ...REGLAGES_DEFAUT }, items: [] })
file.reglages = { ...REGLAGES_DEFAUT, ...file.reglages }
// Redémarrage de l'Atelier pendant une campagne de la file : elle repasse en attente.
// Si son processus tourne encore (il survit au redémarrage), on la laisse finir et on la surveille ;
// sinon elle repasse en attente.
const vivant = (pid) => { try { return !!pid && process.kill(pid, 0) } catch { return false } }
for (const i of file.items) if (i.etat === 'en_cours') {
  if (vivant(i.pid)) i.orphelin = true
  else Object.assign(i, { etat: 'attente', note: 'Interrompue (Atelier redémarré) : relancée au prochain créneau.', campagneId: null })
}
// Résultat d'une campagne d'après son journal (pour celles qui ont fini pendant un redémarrage).
function resultatJournal(dossier) {
  try {
    const l = readFileSync(join(dossier, '.free-workers', 'journal.jsonl'), 'utf8').trim().split('\n').map((x) => { try { return JSON.parse(x) } catch { return {} } })
    const fin = l.findLast((x) => x.stop)
    return fin?.stop === 'objectif atteint' ? 0 : 1
  } catch { return 1 }
}
function surveillerOrphelins() {
  for (const i of file.items) if (i.etat === 'en_cours' && i.orphelin && !vivant(i.pid)) {
    const code = resultatJournal(i.dossier)
    Object.assign(i, apresFin(i, { code }), { orphelin: false, message: SORTIES[code] ?? '', secondes: Math.round((Date.now() - i.debut) / 1000) })
    sauverFile()
  }
}
const sauverFile = () => ecrireJson(FILE, file)
let fileRaison = ''

// Combien de campagnes FreeWorker tournent sur ce Mac HORS de la file (Terminal, Claude, bouton Lancer) ?
function externes() {
  const deLaFile = file.items.filter((i) => i.etat === 'en_cours').length
  const atelierHorsFile = [...campagnes.values()].filter((c) => !c.fin && !c.deFile).length
  if (process.env.ATELIER_IGNORER_AUTRES === '1' || process.platform === 'win32') return atelierHorsFile
  const r = spawnSync('pgrep', ['-f', 'bin/free-workers'], { encoding: 'utf8' })
  const total = r.status === 0 ? r.stdout.trim().split('\n').filter(Boolean).length : 0
  return Math.max(atelierHorsFile, total - deLaFile)
}

// Voies capables de porter une campagne FreeWorker maintenant : l'ordre de passage, moins le Mac,
// moins ce qui est saturé, en erreur, ou trop petit pour les grosses requêtes de FreeWorker.
let voiesCache = { t: 0, voies: [], local: null }
async function voiesDisponibles() {
  if (Date.now() - voiesCache.t < 60_000) return voiesCache
  try {
    const e = await etat()
    const sante = Object.fromEntries(e.fournisseurs.map((f) => [f.id, f.sante]))
    const auto = chaineAuto()
    const chaine = auto.length ? auto : [e.chaine.principal, e.chaine.secondaire, ...e.chaine.secours].filter(Boolean)
    const voies = [...new Set(chaine)].filter((v) => {
      const f = v.split('/')[0]
      if (f === 'ollama' || v === e.chaine.local) return false
      if (sante[f] === 'erreur' || sante[f] === 'sature') return false
      const p = e.plafonds[v]
      if (p?.bloqueJusqua && p.bloqueJusqua > Date.now()) return false
      if (p?.parRequete?.refusees && (p.parRequete.refuseAuDela ?? 0) < 60_000) return false
      return true
    })
    // Tout est saturé à l'instant : on garde quand même l'ordre de passage (le proxy fera les replis)
    // plutôt que d'envoyer tout le travail sur le Mac.
    // Charge du moment : refus de quota par fournisseur sur les 10 dernières minutes (y compris ceux
    // causés par des campagnes lancées hors de l'Atelier). Les plus chargés passent en dernier.
    suivreLog()
    const refus = {}
    for (const ev of evenements) if (!ev.ok && Number(ev.statut) === 429 && ev.t > Date.now() - 600_000) refus[ev.fournisseur] = (refus[ev.fournisseur] ?? 0) + 1
    const charge = (v) => { const n = refus[v.split('/')[0]] ?? 0; return n >= 8 ? 2 : n >= 2 ? 1 : 0 }
    voies.sort((a, b) => charge(a) - charge(b) || chaine.indexOf(a) - chaine.indexOf(b))
    const repli = [...new Set(chaine)].filter((v) => v.split('/')[0] !== 'ollama' && v !== e.chaine.local)
    voiesCache = { t: Date.now(), refus, voies: voies.length ? voies : repli, local: e.chaine.local && e.local?.configure ? e.chaine.local : null }
  } catch (err) { console.error('voies :', err.message) }
  return voiesCache
}

// Garde le Mac éveillé tant que la file a du travail (sinon il s'endort avant 23 h et rien ne part).
// L'écran peut s'éteindre ; seule la mise en veille du système est empêchée.
let reveil = null
function gererReveil() {
  const travail = !file.reglages.pause && file.items.some((i) => i.etat === 'attente' || i.etat === 'en_cours')
  if (travail && !reveil) {
    // macOS : caffeinate. Windows : empêche la veille tant que ce PowerShell tourne.
    reveil = process.platform === 'darwin'
      ? spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' })
      : process.platform === 'win32'
        ? spawn('powershell', ['-NoProfile', '-Command', `$s='[DllImport("kernel32.dll")]public static extern uint SetThreadExecutionState(uint f);';$k=Add-Type -MemberDefinition $s -Name P -Namespace W -PassThru;$k::SetThreadExecutionState(0x80000001)|Out-Null;while(Get-Process -Id ${process.pid} -EA 0){Start-Sleep 30}`], { stdio: 'ignore', windowsHide: true })
        : null
    if (!reveil) return
    reveil.on('exit', () => { reveil = null })
  } else if (!travail && reveil) { reveil.kill(); reveil = null }
}

let tickEnCours = false
async function tickFile() {
  if (tickEnCours) return
  tickEnCours = true
  try {
    surveillerOrphelins()
    const r = choisir(file.items, { reglages: file.reglages, externes: externes() })
    fileRaison = r.raison ?? ''
    gererReveil()
    if (r.action !== 'lancer') return
    const { voies, local } = await voiesDisponibles()
    for (const item of r.items) {
      const occupees = file.items.filter((i) => i.etat === 'en_cours' && i.voie).map((i) => i.voie)
      const echelle = choisirVoie(voies, occupees, local)
      let c
      try {
        c = lancerCampagne({ ...(item.existant ? { dossier: item.dossier, titre: item.titre, existant: true } : item), modeles: echelle })
      } catch (e) {
        Object.assign(item, { etat: 'echouee', note: `Impossible de lancer : ${e.message}`, fin: Date.now() })
        continue
      }
      c.deFile = true
      Object.assign(item, { etat: 'en_cours', debut: Date.now(), campagneId: c.id, dossier: c.dossier, note: '', voie: echelle[0] ?? null, pid: c.process?.pid ?? null })
      c.surFin = (code) => {
        if (item.etat === 'annulee') { sauverFile(); setTimeout(tickFile, 5000); return } // retirée par toi
        const apres = apresFin(item, { code, bloqueeParQuota: c.dernierQuota })
        Object.assign(item, apres, { campagneId: c.id, secondes: Math.round((Date.now() - c.debut) / 1000), message: SORTIES[code] ?? `Arrêt (code ${code}).` })
        if (apres.etat === 'attente') voiesCache.t = 0 // quotas : on revérifie les voies avant de relancer
        sauverFile()
        statsCache.t = 0
        setTimeout(tickFile, 5000)
      }
    }
    sauverFile()
    const n = file.items.filter((i) => i.etat === 'en_cours').length
    fileRaison = `${n} campagne${n > 1 ? 's' : ''} en cours.`
  } finally { tickEnCours = false }
}
setInterval(tickFile, 30_000)
setTimeout(tickFile, 4000)

function nouvelItem(corps, chantier = null) {
  return { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), ...corps, ...(chantier ?? {}), etat: 'attente', ajoutee: Date.now(), essais: 0 }
}

function ajouterAFile(corps) {
  // Plusieurs projets existants d'un coup (ex. les modules de Strata-lab) = un chantier.
  if (Array.isArray(corps.dossiers)) {
    const dossiers = corps.dossiers.map((x) => String(x).trim()).filter(Boolean).map((x) => cheminSur(x))
    for (const d of dossiers) if (!existsSync(join(d, '.free-workers.json'))) throw Object.assign(new Error(`Ce dossier n'a pas de .free-workers.json : ${d}`), { status: 400 })
    const ch = dossiers.length > 1 ? { chantier: Date.now().toString(36), chantierTitre: corps.titre || basename(dirname(dossiers[0])) } : null
    const items = dossiers.map((d) => nouvelItem({ dossier: d, titre: basename(d), existant: true, immediat: !!corps.immediat }, ch))
    file.items.push(...items)
    sauverFile(); setTimeout(tickFile, 500)
    return { items }
  }
  const existant = !!corps.existant
  if (existant) {
    const d = cheminSur(corps.dossier)
    if (!existsSync(join(d, '.free-workers.json'))) throw Object.assign(new Error(`Ce dossier n'a pas de .free-workers.json : ${d}`), { status: 400 })
    corps = { dossier: d, titre: corps.titre || basename(d), existant: true, immediat: !!corps.immediat }
  } else {
    if (!corps.consigne || !corps.juge) throw Object.assign(new Error('Il faut une consigne et un juge.'), { status: 400 })
    if (corps.dossier && String(corps.dossier).trim()) {
      try { corps.dossier = cheminSur(corps.dossier) } catch (e) { throw Object.assign(e, { status: 400 }) }
    }
    corps = { titre: corps.titre, dossier: corps.dossier, consigne: corps.consigne, juge: corps.juge, tours_max: corps.tours_max, immediat: !!corps.immediat }
  }
  const item = nouvelItem(corps)
  file.items.push(item)
  sauverFile()
  setTimeout(tickFile, 500)
  return item
}

// Un chantier fragmenté : chaque fragment a son sous-dossier (aucun ne marche sur les fichiers d'un
// autre), sa consigne et son juge ; ils partent en même temps sur des fournisseurs différents.
function ajouterChantier(corps) {
  const fragments = Array.isArray(corps.fragments) ? corps.fragments.filter((f) => f?.consigne && f?.juge) : []
  if (fragments.length < 2) throw Object.assign(new Error('Un chantier fragmenté demande au moins 2 fragments, chacun avec une consigne et un juge.'), { status: 400 })
  if (fragments.length > 12) throw Object.assign(new Error('12 fragments au plus.'), { status: 400 })
  const base = corps.dossier && String(corps.dossier).trim()
    ? cheminSur(corps.dossier)
    : join(CAMPAGNES_DIR, `${jour()}-${slug(corps.titre)}-${Date.now().toString(36).slice(-4)}`)
  const ch = { chantier: Date.now().toString(36), chantierTitre: String(corps.titre || basename(base)), chantierDossier: base }
  const items = fragments.map((f, k) => nouvelItem({
    titre: String(f.titre || `Fragment ${k + 1}`),
    dossier: join(base, `${String(k + 1).padStart(2, '0')}-${slug(f.titre || 'fragment')}`),
    consigne: f.consigne, juge: f.juge, tours_max: f.tours_max, immediat: corps.immediat !== false,
  }, ch))
  file.items.push(...items)
  sauverFile(); setTimeout(tickFile, 500)
  return { chantier: ch.chantier, dossier: base, items, estimation: estimation(items) }
}

// Historique relu au plus toutes les 10 min (il faut parcourir le disque).
let statsCache = { t: 0, stats: null }
function stats() {
  if (!statsCache.stats || Date.now() - statsCache.t > 600_000) {
    try { statsCache = { t: Date.now(), stats: statistiques(historique(file.items.map((i) => i.dossier))) } } catch (e) { console.error('estimation :', e.message, lieu(e)) }
  }
  return statsCache.stats
}
function estimation(fragments, parallele = file.reglages.parallele) {
  // Projet existant : le juge et la consigne sont dans son .free-workers.json.
  const lus = fragments.map((f) => {
    if (!f.existant) return f
    try {
      const sp = JSON.parse(readFileSync(join(f.dossier, '.free-workers.json'), 'utf8'))
      let juge = sp.judge ?? ''
      for (const jf of sp.judgeFiles ?? []) { try { juge += '\n' + readFileSync(join(f.dossier, jf), 'utf8').slice(0, 20_000) } catch {} }
      return { consigne: sp.prompt, juge, tours_max: sp.maxIterations }
    } catch { return f }
  })
  return estimer(lus, { stats: stats(), parallele: Math.max(1, Math.min(PARALLELE_MAX, Number(parallele) || 1)) })
}

function etatFile() {
  const actifs = file.items.filter((i) => i.etat === 'attente' || i.etat === 'en_cours')
  const histo = file.items.filter((i) => !actifs.includes(i)).sort((a, b) => (b.fin ?? 0) - (a.fin ?? 0)).slice(0, 20)
  return {
    reglages: file.reglages,
    raison: fileRaison,
    dansFenetre: dansFenetre(file.reglages),
    prochaineOuverture: prochaineOuverture(file.reglages),
    eveille: !!reveil,
    estimation: (() => { const r = file.items.filter((i) => i.etat === 'attente' || i.etat === 'en_cours'); return r.length ? estimation(r) : null })(),
    items: [...actifs, ...histo].map((i) => ({ ...i, consigne: i.consigne ? String(i.consigne).slice(0, 300) : undefined, juge: undefined, bilan: bilans[basename(i.dossier ?? '')] ?? null })),
  }
}

// ─────────────────────────── état : comptes, jauges, chaîne ───────────────────────────
let cacheOpenRouter = { t: 0, v: null }
async function infosOpenRouter() {
  if (Date.now() - cacheOpenRouter.t < 60_000) return cacheOpenRouter.v
  cacheOpenRouter.t = Date.now()
  try {
    const cle = lireValeurEnv(readFileSync(FCC_ENV, 'utf8'), 'OPENROUTER_API_KEY')
    if (!cle) return (cacheOpenRouter.v = null)
    const r = await fetch('https://openrouter.ai/api/v1/key', { headers: { authorization: `Bearer ${cle}` }, signal: AbortSignal.timeout(8000) })
    const d = (await r.json()).data
    cacheOpenRouter.v = d ? { gratuit: d.is_free_tier, utilise: d.usage, limite: d.limit, reste: d.limit_remaining } : null
  } catch { cacheOpenRouter.v = null }
  return cacheOpenRouter.v
}

async function etat() {
  suivreLog()
  let config = null
  let fccOk = true
  try { config = await fcc('/admin/api/config') } catch { fccOk = false }
  let ollama = false
  try { ollama = (await fetch('http://127.0.0.1:11434/api/version', { signal: AbortSignal.timeout(1500) })).ok } catch {}
  const statuts = Object.fromEntries((config?.provider_status ?? []).map((p) => [p.provider_id, p]))
  const persos = config?.custom_providers ?? []
  const champs = Object.fromEntries((config?.fields ?? []).map((f) => [f.key, f]))
  const auj = usage[jour()] ?? {}
  const reqAuj = requetesDuJour[jour()] ?? {}
  const ilYa30min = Date.now() - 30 * 60_000
  const santeDe = (id) => {
    // Un échec reste affiché tant que le fournisseur n'a pas réussi depuis (sur 24 h) : un compte
    // qui demande un paiement ne doit pas redevenir « Prêt » juste parce que personne ne l'a appelé.
    // Un « échec » en HTTP 200 sans raison = flux coupé côté client, pas une panne du fournisseur.
    const dernier = evenements.filter((e) => e.fournisseur === id && (e.ok || e.statut >= 400 || e.raison)).at(-1)
    if (!dernier) return { sante: 'calme' }
    if (dernier.ok) return { sante: dernier.t > ilYa30min ? 'ok' : 'calme' }
    const quota = dernier.statut === 429 || /rate|quota|limit|capacity|overload/i.test(dernier.raison ?? '')
    return { sante: quota ? 'sature' : 'erreur', raison: conseil(id, dernier) }
  }
  const carte = (demande, aide) => {
    // Une fois branché, un fournisseur personnalisé porte l'identifiant donné par fcc (custom_…).
    const id = PERSO[demande] ? (persos.find((p) => p.display_name === PERSO[demande].display_name)?.provider_id ?? demande) : demande
    const s = statuts[id] ?? (PERSO[demande] ? { display_name: PERSO[demande].display_name, status: id === demande ? 'missing' : 'configured' } : {})
    const cle = s.configuration_keys?.[0]
    const n = champs[cle]?.value?.entries?.length ?? 0
    return {
      id,
      nom: s.display_name ?? id,
      aide,
      lien: LIENS[demande] ?? s.website_url,
      logo: s.logo_filename ? `/logos/${s.logo_filename}` : null,
      statut: s.status ?? 'inconnu',
      configure: s.status === 'configured',
      nbCles: n,
      tokens: auj[id] ?? { entree: 0, sortie: 0, requetes: 0 },
      requetesJour: reqAuj[id] ?? 0,
      limite: reglages.limites[id] ?? null,
      ...santeDe(id),
    }
  }
  const fournisseurs = GRATUITS.map((g) => ({ ...carte(g.id, g.aide), payant: !!g.payant, action: g.action ?? null }))
  const local = carte('ollama', 'Ton Mac (gemma4). Illimité, mais lent et ça chauffe.')
  local.configure = ollama
  local.statut = ollama ? 'configured' : 'arrete'
  const orInfo = fournisseurs.find((f) => f.id === 'open_router')?.configure ? await infosOpenRouter() : null
  if (orInfo) fournisseurs.find((f) => f.id === 'open_router').openrouter = orInfo
  let modeles = []
  try { modeles = ((await fcc('/admin/api/models')).models ?? []).filter((m) => alibabaGratuit(m)) } catch {}
  let secours = champs.MODEL_FALLBACKS?.value ?? []
  if (typeof secours === 'string') { try { secours = JSON.parse(secours) } catch { secours = secours.split(',') } }
  return {
    fcc: fccOk,
    ollama,
    consommation: consommation(),
    plafonds: plafonds.modeles ?? {},
    campagnes: Object.entries(bilans).sort((a, b) => b[1].dernier - a[1].dernier).slice(0, 20).map(([tag, b]) => ({ tag, ...b })),
    fournisseurs,
    local,
    chaine: {
      principal: champs.MODEL_OPUS?.value ?? champs.MODEL?.value ?? null,
      secondaire: champs.MODEL_SONNET?.value ?? null,
      local: champs.MODEL_HAIKU?.value ?? null,
      secours: (secours ?? []).map((s) => (typeof s === 'string' ? s : s.model)).filter((m) => m !== champs.MODEL_HAIKU?.value),
    },
    modeles,
  }
}

// Tokens par modèle : aujourd'hui, 7 derniers jours, depuis le début ; et la saturation observée.
function consommation() {
  const res = {}
  const auj = jour()
  const il7 = jour(new Date(Date.now() - 6 * 86400_000))
  for (const [j, fs] of Object.entries(usage)) {
    for (const [f, u] of Object.entries(fs)) {
      // Ce qui a été compté avant le détail par modèle reste visible, sans nom de modèle.
      const detail = Object.values(u.modeles ?? {})
      const nonNote = { entree: u.entree - detail.reduce((n, t) => n + t.entree, 0), sortie: u.sortie - detail.reduce((n, t) => n + t.sortie, 0), requetes: u.requetes - detail.reduce((n, t) => n + t.requetes, 0) }
      const parModele = Object.entries(u.modeles ?? {})
      if (nonNote.entree + nonNote.sortie > 0) parModele.push(['(modèle non noté)', nonNote])
      for (const [m, t] of parModele) {
        const r = (res[`${f}/${m}`] ??= { fournisseur: f, modele: m, aujourdhui: 0, semaine: 0, total: 0, requetes: 0 })
        const n = t.entree + t.sortie
        r.total += n; r.requetes += t.requetes
        if (j >= il7) r.semaine += n
        if (j === auj) r.aujourdhui += n
      }
    }
  }
  return Object.values(res).sort((a, b) => b.semaine - a.semaine || b.total - a.total)
}

// Ce que veut dire l'erreur d'un fournisseur, et quoi faire (constaté le 2026-12-12).
const CONSEILS = {
  gemini: { 400: "Google dit que la clé n'est pas valide : recopie-la en entier, ou crée-en une nouvelle sur aistudio.google.com/apikey.", 401: "Google refuse la clé : crée-en une nouvelle sur aistudio.google.com/apikey." },
  vercel: { 401: "Vercel refuse la clé : il faut une clé « AI Gateway » (vercel.com → ton équipe → AI Gateway → API Keys → Create key), pas un jeton de compte Vercel.", 403: "Vercel refuse ce modèle : seuls les modèles « Free Tier » sont couverts par les 5 $ offerts." },
  zai_api: { 401: "Z.ai refuse la clé (« token expired or incorrect »). Crée une clé sur z.ai/manage-apikey/apikey-list (compte international Z.ai : une clé du site chinois bigmodel.cn ne marche pas ici) et colle-la seule." },
  mistral: { 402: "L'API de Mistral n'est plus gratuite : le compte gratuit ne couvre que leur outil Vibe. Il faut un forfait payant (Pro) ou le paiement à l'usage." },
  sambanova: { 402: 'SambaNova exige d\'enregistrer une carte bancaire, même pour utiliser son offre gratuite.' },
  huggingface: { 402: 'Les petits crédits gratuits du mois sont épuisés. Ils reviennent le mois prochain (sinon : crédits payants ou abonnement PRO).' },
  ollama_cloud: { 402: "Ollama Cloud demande d'acheter des crédits ou de s'abonner pour être utilisé par une autre app." },
  opencode_go: { 400: 'OpenCode Go est un abonnement payant : ta clé ne donne pas accès à ce modèle.' },
  open_router: { 403: 'Ce modèle est payant et ta clé a une limite de 0 $ : choisis un modèle qui finit par « :free ».' },
  cerebras: { 401: 'Clé refusée : une clé Cerebras commence par « csk- ».' },
  groq: { 400: 'Requête trop grosse pour l\'offre gratuite de Groq (normal avec FreeWorker) : il sert surtout au chat.', 413: 'Requête trop grosse pour l\'offre gratuite de Groq (normal avec FreeWorker) : il sert surtout au chat.' },
}
function conseil(id, ev) {
  const c = CONSEILS[id]?.[ev.statut]
  if (c) return c
  if (ev.statut === 401) return 'Clé refusée par le fournisseur : recopie-la en entier, ou crée-en une nouvelle.'
  if (ev.statut === 402) return 'Le fournisseur demande un paiement ou des crédits pour ce compte.'
  if (ev.statut === 429) return 'Quota atteint pour le moment : le proxy passe au suivant.'
  if (ev.statut === 413) return 'Requête trop grosse pour son offre gratuite (normal avec FreeWorker) : il sert surtout au chat.'
  return ev.raison ? `${ev.raison}${ev.statut ? ` (HTTP ${ev.statut})` : ''}` : `HTTP ${ev.statut}`
}

// Le début d'une clé dit de quel fournisseur elle vient : on refuse une clé collée dans la mauvaise case.
const PREFIXES = {
  gemini: ['AIza', 'AQ.'], nvidia_nim: ['nvapi-'], groq: ['gsk_'], open_router: ['sk-or-'], cerebras: ['csk-'], huggingface: ['hf_'], opencode_zen: ['oc_', 'sk-'] }

function francais(m) {
  m = String(m)
  if (/rejected this API key/i.test(m)) return 'Le fournisseur a refusé cette clé. Vérifie que tu l\'as copiée en entier, ou crée-en une nouvelle.'
  if (/already|duplicate/i.test(m)) return 'Cette clé est déjà enregistrée.'
  if (/unavailable|could not connect|timed? ?out/i.test(m)) return 'Le fournisseur ne répond pas pour le moment. Réessaie dans un instant.'
  return m.replace(/^[A-Z_]+ Key \d+: /, '')
}

async function ajouterCle(fournisseur, cle) {
  cle = String(cle).trim()
  let compte = null
  if (fournisseur === 'cloudflare') {
    const lu = lireCleCloudflare(cle)
    cle = lu.jeton
    if (!cle) throw new Error("Il manque le jeton : colle l'identifiant de compte ET le jeton, séparés par un espace.")
    compte = lu.compte ?? await trouverCompte(cle)
    if (!compte) throw new Error("Il manque l'identifiant de compte (32 caractères, affiché à côté du jeton dans Workers AI → Use REST API) : colle-le avec le jeton, séparés par un espace.")
  }
  const attendus = PREFIXES[fournisseur]
  if (attendus && !attendus.some((p) => cle.startsWith(p))) {
    const vraiProprio = Object.entries(PREFIXES).find(([, ps]) => ps.some((p) => cle.startsWith(p)))?.[0]
    throw new Error(`Ce n'est pas une clé ${nomDe(fournisseur)} : elles commencent par « ${attendus[0]} »${vraiProprio ? `. Celle-ci ressemble à une clé ${nomDe(vraiProprio)}.` : '.'}`)
  }
  const envTexte = (() => { try { return readFileSync(FCC_ENV, 'utf8') } catch { return '' } })()
  for (const l of envTexte.split('\n')) {
    const m = l.match(/^([A-Z_]+_API_(?:KEY|TOKEN))=/)
    if (m && l.includes(cle)) throw new Error(`Cette clé est déjà enregistrée ailleurs (${m[1].replace(/_API_(KEY|TOKEN)$/, '').toLowerCase()}) : tu as sans doute collé la mauvaise clé.`)
  }
  if (PERSO[fournisseur]) {
    const corps = { values: {}, custom_provider: { action: 'create', values: { ...PERSO[fournisseur], api_keys: { revision: null, entries: [{ value: cle }] } } } }
    const r = await fcc('/admin/api/config/apply', { method: 'POST', body: JSON.stringify(corps) })
    if (r.errors?.length) throw new Error(r.errors.map((e) => francais(e.message ?? e)).join(' · '))
    const id = (await fcc('/admin/api/config')).custom_providers?.find((p) => p.display_name === PERSO[fournisseur].display_name)?.provider_id
    let test = null
    try { test = await fcc(`/admin/api/providers/${id}/test`, { method: 'POST', timeout: 60_000 }) } catch (e) { test = { ok: false, message: e.message } }
    if (test?.message) test.message = francais(test.message)
    if (test?.ok === false) { // clé refusée : on retire, pour pouvoir recoller la bonne
      await fcc('/admin/api/config/apply', { method: 'POST', body: JSON.stringify({ values: {}, custom_provider: { action: 'delete', provider_id: id } }) }).catch(() => {})
      throw new Error(`${PERSO[fournisseur].display_name} refuse cette clé. Vérifie qu'elle est copiée en entier, puis recolle-la.`)
    }
    lancerVeille(id)
    return { ok: true, test }
  }
  const config = await fcc('/admin/api/config')
  const s = config.provider_status.find((p) => p.provider_id === fournisseur)
  if (!s) throw new Error('Fournisseur inconnu du proxy.')
  const champ = config.fields.find((f) => f.key === s.configuration_keys[0])
  if (!champ || champ.type !== 'api_key_list') throw new Error("Ce fournisseur ne se configure pas avec une simple clé : passe par la page d'admin du proxy.")
  const existantes = champ.value?.entries ?? []
  const valeur = {
    revision: champ.value?.revision ?? null,
    // Kilo : la vraie clé remplace l'accès anonyme mis par défaut (« anonymous »).
    entries: [...(fournisseur === 'kilo' ? [] : existantes.map((_, i) => ({ retain: i }))), { value: cle }],
  }
  const r = await fcc('/admin/api/config/apply', { method: 'POST', body: JSON.stringify({ values: { [champ.key]: valeur, ...(compte ? { CLOUDFLARE_ACCOUNT_ID: compte } : {}) } }) })
  if (r.errors?.length) throw new Error(r.errors.map((e) => francais(e.message ?? e)).join(' · '))
  let test = null
  try { test = await fcc(`/admin/api/providers/${fournisseur}/test`, { method: 'POST', timeout: 60_000 }) } catch (e) { test = { ok: false, message: e.message } }
  if (test?.message) test.message = francais(test.message)
  // Nouveau compte branché : l'ordre conseillé est recalculé, sauf si tu as réglé l'ordre toi-même.
  if (test?.ok !== false && !reglages.ordreManuel) appliquerOrdreConseille().catch((e) => console.error('ordre conseillé :', e.message, lieu(e)))
  // Ses modèles gratuits jamais mesurés passent au benchmark, puis entrent dans l'ordre conseillé.
  if (test?.ok !== false) lancerVeille(fournisseur)
  return { ok: true, test }
}

async function changerChaine({ principal, secondaire, secours }) {
  const values = {}
  if (principal) values.MODEL_OPUS = principal
  if (secondaire) values.MODEL_SONNET = secondaire
  if (Array.isArray(secours)) {
    // Ton Mac ferme toujours la marche : jamais de panne sèche, même tous quotas épuisés.
    const config = await fcc('/admin/api/config')
    const local = config.fields.find((f) => f.key === 'MODEL_HAIKU')?.value
    const liste = [...secours.filter((m) => m && m !== local), ...(local ? [local] : [])]
    values.MODEL_FALLBACKS = liste.length ? JSON.stringify(liste.map((model) => ({ model }))) : null
  }
  const r = await fcc('/admin/api/config/apply', { method: 'POST', body: JSON.stringify({ values }) })
  if (r.errors?.length) throw new Error(r.errors.map((e) => e.message ?? e).join(' · '))
  return { ok: true }
}

// ─────────────────────────── classement (benchmark) ───────────────────────────
// Le benchmark de CE Mac s'il existe (benchmark.mjs), sinon celui livré avec l'Atelier
// (benchmark-reference.json, mesuré par l'auteur) : un nouvel utilisateur a déjà un ordre conseillé.
function resultatsBenchmark() {
  const local = lireJson(join(DONNEES, 'benchmark.json'), null)
  const ref = lireJson(join(ICI, 'benchmark-reference.json'), { resultats: [] })
  if (!local?.resultats?.length) return { ...ref, source: 'reference' }
  // Les mesures locales priment ; les modèles jamais testés ici gardent la mesure de référence.
  const vus = new Set(local.resultats.map((r) => r.modele))
  return { date: local.date, source: 'ce-mac', resultats: [...local.resultats, ...ref.resultats.filter((r) => !vus.has(r.modele))] }
}
async function classement() {
  const e = await etat()
  const disponibles = [...e.fournisseurs.filter((f) => f.configure).map((f) => f.id), ...(e.local?.configure ? ['ollama'] : [])]
  const b = resultatsBenchmark()
  const c = { date: b.date, source: b.source, disponibles, quotas: Object.fromEntries(Object.entries(QUOTAS).map(([k, v]) => [k, v.texte])), ordreManuel: !!reglages.ordreManuel, benchmark: benchmarkEnCours ? { enCours: true, lignes: benchmarkEnCours.lignes.slice(-40) } : null, ...classer(b.resultats ?? [], { disponibles }) }
  const auto = chaineAuto() // l'ordre réellement suivi (chef/ordre.py)
  if (auto.length > 1) c.conseil = { ...c.conseil, principal: auto[0], secondaire: auto[1], secours: auto.slice(1) }
  return c
}
async function appliquerOrdreConseille() {
  const c = await classement()
  if (!c.conseil.principal) throw new Error('Aucun modèle conseillé parmi tes comptes branchés.')
  // ordre.json (notre examen) prime sur le benchmark général. Pas de renvoi automatique dans le proxy : il bouche les files.
  const auto = chaineAuto()
  await changerChaine(auto.length > 1 ? { principal: auto[0], secondaire: auto[1] } : { principal: c.conseil.principal, secondaire: c.conseil.secondaire })
  reglages.ordreManuel = false
  ecrireJson(PARAMS, reglages)
  voiesCache.t = 0
  return { ok: true, conseil: c.conseil }
}
let benchmarkEnCours = null
function lancerBenchmark(modeles = []) {
  if (benchmarkEnCours) return { deja: true }
  const p = spawn(process.execPath, [join(ICI, 'benchmark.mjs'), ...modeles], { cwd: ICI, env: { ...process.env, ATELIER_URL: `http://127.0.0.1:${PORT}/c/benchmark`, ATELIER_DONNEES: DONNEES } })
  benchmarkEnCours = { lignes: [], debut: Date.now() }
  const lire = (b) => benchmarkEnCours?.lignes.push(...b.toString().split('\n').filter(Boolean))
  p.stdout.on('data', lire); p.stderr.on('data', lire)
  p.on('close', async () => {
    benchmarkEnCours = null
    if (!reglages.ordreManuel) { try { await appliquerOrdreConseille() } catch (e) { console.error('ordre conseillé :', e.message, lieu(e)) } }
  })
  return { ok: true }
}

// Veille des fournisseurs (voir veille.mjs) : une fois par semaine, et après chaque clé ajoutée.
// Au plus 6 modèles mesurés par passage, pour ne pas vider les quotas ; le reste attend le suivant.
let veilleEnCours = false
function lancerVeille(fournisseur) {
  if (process.env.ATELIER_DONNEES || veilleEnCours || benchmarkEnCours) return // instance de test : rien de lourd
  veilleEnCours = true
  const p = spawn(process.execPath, [join(ICI, 'veille.mjs'), ...(fournisseur ? [`--fournisseur=${fournisseur}`] : [])], { cwd: ICI, stdio: 'ignore', env: { ...process.env, ATELIER_URL: `http://127.0.0.1:${PORT}/c/veille`, ATELIER_DONNEES: DONNEES } })
  p.on('error', () => { veilleEnCours = false })
  p.on('close', (code) => {
    veilleEnCours = false
    const liste = code === 0 ? (lireJson(join(DONNEES, 'veille.json'), {}).aMesurer ?? []).slice(0, 6) : []
    if (liste.length) lancerBenchmark(liste)
  })
}
if (!process.env.ATELIER_DONNEES) setInterval(() => {
  const date = Date.parse(lireJson(join(DONNEES, 'veille.json'), {}).date ?? 0) || 0
  if (Date.now() - date > 7 * 24 * 3600_000) lancerVeille()
  chaqueJour()
}, 3600_000)
// Une fois par jour, sur une copie installée : nouvelles offres gratuites et nouvelle version (chef/freeworker.py daily).
// Détaché : une mise à jour redémarre ce serveur.
function chaqueJour() {
  const commande = join(homedir(), '.local', 'bin', process.platform === 'win32' ? 'freeworker.cmd' : 'freeworker')
  const trace = join(DONNEES, 'chaque-jour.json')
  if (!existsSync(commande) || Date.now() - (lireJson(trace, {}).date ?? 0) < 24 * 3600_000) return
  ecrireJson(trace, { date: Date.now() })
  const win = process.platform === 'win32'
  const p = spawn(win ? `"${commande}"` : commande, ['daily'], { detached: true, windowsHide: true, stdio: 'ignore', shell: win })
  p.on('error', () => {}); p.unref()
}

// ─────────────────────────── HTTP ───────────────────────────
function envoyer(res, code, obj) {
  if (res.headersSent) return res.end()
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(obj))
}
const lireCorps = (req) => new Promise((ok, ko) => {
  const m = []
  req.on('data', (c) => m.push(c))
  req.on('end', () => { try { ok(m.length ? JSON.parse(Buffer.concat(m).toString('utf8')) : {}) } catch (e) { ko(e) } })
})
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' }

// Garde-fou : seule une page servie par l'Atelier lui-même peut appeler /api (pas un autre site
// ouvert dans le navigateur), et seul le Mac lui-même peut se connecter (écoute sur 127.0.0.1).
function origineLocale(req) {
  const hote = req.headers.host ?? ''
  if (!/^(127\.0\.0\.1|localhost):\d+$/.test(hote)) return false
  const o = req.headers.origin
  return !o || o === `http://${hote}`
}

const serveur = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`)
  try {
    if (url.pathname.startsWith('/v1/')) return passePlat(req, res)
    // Campagne nommée : /c/<nom>/v1/… → comptée dans le bilan de <nom>, puis transmise à fcc.
    const mCamp = url.pathname.match(/^\/c\/([^/]{1,120})(\/v1\/.*)$/)
    if (mCamp) return passePlat(req, res, decodeURIComponent(mCamp[1]), mCamp[2] + url.search)
    // Sonde pour free-workers : « l'Atelier est-il ouvert ? »
    if (url.pathname === '/sante') return envoyer(res, 200, { atelier: true })
    if (url.pathname.startsWith('/api/') && !origineLocale(req)) return envoyer(res, 403, { erreur: 'Origine refusée' })

    // Écran « Nouveautés » : lit ~/.atelier-freeworker/nouveautes.json si un outil l'écrit, montré une seule fois.
    if (url.pathname === '/api/nouveautes') {
      const f = join(DONNEES, 'nouveautes.json')
      const n = lireJson(f, { nouveautes: [] })
      if (req.method === 'POST') {
        const { vus } = await lireCorps(req)
        for (const x of n.nouveautes) if (Array.isArray(vus) && vus.includes(x.id)) x.vu = true
        if (n.hub) ecrireJson(f, n)
        return envoyer(res, 200, { ok: true })
      }
      return envoyer(res, 200, { nouveautes: n.nouveautes.filter((x) => !x.vu && /^https:\/\//.test(x.lien ?? '')) })
    }
    // Discussions : gardées ici pour suivre d'une fenêtre à l'autre. Une copie plus vieille n'écrase jamais la plus récente.
    if (url.pathname === '/api/discussions') {
      const f = join(DONNEES, 'discussions.json')
      const garde = lireJson(f, { maj: 0, liste: [] })
      if (req.method !== 'POST') return envoyer(res, 200, garde)
      const { maj, liste } = await lireCorps(req)
      if (!Array.isArray(liste) || !(maj > 0)) return envoyer(res, 400, { erreur: 'Liste attendue' })
      if (maj >= garde.maj) { ecrireJson(`${f}.tmp`, { maj, liste: liste.slice(0, 100) }); renameSync(`${f}.tmp`, f) }
      return envoyer(res, 200, { ok: true })
    }
    if (url.pathname === '/api/etat') {
      return envoyer(res, 200, await etat())
    }
    if (url.pathname === '/api/chat' && req.method === 'POST') return chat(req, res, await lireCorps(req))
    if (url.pathname === '/api/outil' && req.method === 'POST') {
      const { nom, entree } = await lireCorps(req)
      try { return envoyer(res, 200, { resultat: outilLecture(nom, entree ?? {}) }) } catch (e) { return envoyer(res, 200, { erreur: e.message }) }
    }
    if (url.pathname === '/api/cle' && req.method === 'POST') {
      const { fournisseur, cle } = await lireCorps(req)
      if (!cle || String(cle).trim().length < 8) return envoyer(res, 400, { erreur: 'Clé trop courte.' })
      return envoyer(res, 200, await ajouterCle(fournisseur, cle))
    }
    if (url.pathname.startsWith('/api/tester/') && req.method === 'POST') {
      const id = url.pathname.split('/').pop()
      const t = await fcc(`/admin/api/providers/${encodeURIComponent(id)}/test`, { method: 'POST', timeout: 60_000 })
      if (t?.message) t.message = francais(t.message)
      return envoyer(res, 200, t)
    }
    if (url.pathname === '/api/limite' && req.method === 'POST') {
      const { fournisseur, limite } = await lireCorps(req)
      if (limite) reglages.limites[fournisseur] = Number(limite)
      else delete reglages.limites[fournisseur]
      ecrireJson(PARAMS, reglages)
      return envoyer(res, 200, { ok: true })
    }
    if (url.pathname === '/api/chaine' && req.method === 'POST') {
      const r = await changerChaine(await lireCorps(req))
      reglages.ordreManuel = true // tu as choisi ton ordre : l'Atelier n'y touche plus tout seul
      ecrireJson(PARAMS, reglages)
      return envoyer(res, 200, r)
    }
    if (url.pathname === '/api/classement') return envoyer(res, 200, await classement())
    if (url.pathname === '/api/classement/appliquer' && req.method === 'POST') return envoyer(res, 200, await appliquerOrdreConseille())
    if (url.pathname === '/api/benchmark' && req.method === 'POST') return envoyer(res, 200, lancerBenchmark())
    if (url.pathname === '/api/campagne' && req.method === 'POST') {
      const c = lancerCampagne(await lireCorps(req))
      return envoyer(res, 200, { id: c.id, dossier: c.dossier })
    }
    if (url.pathname === '/api/file' && req.method === 'GET') return envoyer(res, 200, etatFile())
    if (url.pathname === '/api/file' && req.method === 'POST') return envoyer(res, 200, ajouterAFile(await lireCorps(req)))
    if (url.pathname === '/api/chantier' && req.method === 'POST') return envoyer(res, 200, ajouterChantier(await lireCorps(req)))
    if (url.pathname === '/api/estimation' && req.method === 'POST') {
      const r = await lireCorps(req)
      return envoyer(res, 200, estimation(Array.isArray(r.fragments) ? r.fragments : [r], r.parallele))
    }
    if (url.pathname === '/api/voies') return envoyer(res, 200, await voiesDisponibles())
    if (url.pathname === '/api/file/reglages' && req.method === 'POST') {
      const r = await lireCorps(req)
      const hh = (v) => /^\d{1,2}:\d{2}$/.test(String(v))
      if (r.mode === 'nuit' || r.mode === 'tout_de_suite') file.reglages.mode = r.mode
      if (hh(r.debut)) file.reglages.debut = r.debut
      if (hh(r.fin)) file.reglages.fin = r.fin
      if (typeof r.pause === 'boolean') file.reglages.pause = r.pause
      if (Number(r.parallele) >= 1) file.reglages.parallele = Math.min(PARALLELE_MAX, Math.round(Number(r.parallele)))
      sauverFile(); tickFile()
      return envoyer(res, 200, etatFile())
    }
    const mFile = url.pathname.match(/^\/api\/file\/([a-z0-9]+)\/(retirer|monter|relancer)$/)
    if (mFile && req.method === 'POST') {
      const i = file.items.findIndex((x) => x.id === mFile[1])
      if (i < 0) return envoyer(res, 404, { erreur: 'Inconnue' })
      const item = file.items[i]
      if (mFile[2] === 'retirer') {
        if (item.etat === 'en_cours') {
          const c = campagnes.get(item.campagneId)
          if (c?.process && !c.fin) c.process.kill('SIGINT')
          else if (item.orphelin && vivant(item.pid)) process.kill(item.pid, 'SIGINT')
          item.etat = 'annulee'; item.fin = Date.now()
        }
        else file.items.splice(i, 1)
      } else if (mFile[2] === 'monter' && i > 0) {
        const j = file.items.slice(0, i).findLastIndex((x) => x.etat === 'attente')
        if (j >= 0) [file.items[j], file.items[i]] = [file.items[i], file.items[j]]
      } else if (mFile[2] === 'relancer') Object.assign(item, { etat: 'attente', essais: 0, pasAvant: null, note: '' })
      sauverFile(); tickFile()
      return envoyer(res, 200, etatFile())
    }
    const mFlux = url.pathname.match(/^\/api\/campagne\/([a-z0-9]+)\/flux$/)
    if (mFlux) {
      const c = campagnes.get(mFlux[1])
      if (!c) return envoyer(res, 404, { erreur: 'Campagne inconnue' })
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
      for (const ev of c.lignes) res.write(`data: ${JSON.stringify(ev)}\n\n`)
      if (c.fin) return res.end()
      c.abonnes.add(res)
      req.on('close', () => c.abonnes.delete(res))
      return
    }
    const mStop = url.pathname.match(/^\/api\/campagne\/([a-z0-9]+)\/stop$/)
    if (mStop && req.method === 'POST') {
      const c = campagnes.get(mStop[1])
      if (c?.process && !c.fin) c.process.kill('SIGINT')
      return envoyer(res, 200, { ok: true })
    }

    if (url.pathname.startsWith('/logos/') && FCC_STATIC) {
      const f = join(FCC_STATIC, basename(url.pathname))
      if (existsSync(f)) { res.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream', 'cache-control': 'max-age=86400' }); return createReadStream(f).pipe(res) }
      return envoyer(res, 404, {})
    }
    const fichier = join(PUBLIC, url.pathname === '/' ? 'index.html' : basename(url.pathname))
    if (existsSync(fichier) && statSync(fichier).isFile()) {
      res.writeHead(200, { 'content-type': TYPES[extname(fichier)] ?? 'application/octet-stream', 'cache-control': 'no-cache' })
      return createReadStream(fichier).pipe(res)
    }
    envoyer(res, 404, { erreur: 'Introuvable' })
  } catch (e) {
    envoyer(res, e.status && e.status < 600 ? e.status : 500, { erreur: e.message })
  }
})
serveur.on('error', (e) => {
  if (e.code === 'EADDRINUSE') { console.log(`L'Atelier tourne déjà sur le port ${PORT}.`); process.exit(0) }
  throw e
})
serveur.listen(PORT, '127.0.0.1', () => console.log(`Atelier FreeWorker → http://127.0.0.1:${PORT}`))
