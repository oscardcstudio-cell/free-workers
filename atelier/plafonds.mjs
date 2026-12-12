#!/usr/bin/env node
// Plafonds — déduit, modèle par modèle, combien un fournisseur gratuit encaisse avant de saturer.
//
// Sources :
//  · le journal du proxy fcc (~/.fcc/logs/server.log) : qui a saturé (HTTP 429), qui a refusé une
//    requête trop grosse (HTTP 413), et le Retry-After du fournisseur (« deferred for 47847s ») qui
//    dit si c'est un plafond À LA MINUTE (repart dans quelques secondes) ou PAR JOUR (repart dans
//    des heures) ;
//  · le journal de l'Atelier (~/.atelier-freeworker/requetes.jsonl) : les tokens de chaque requête,
//    avec l'heure, le modèle qui a vraiment répondu et la taille de ce qui a été envoyé.
//
// Pour chaque saturation, on additionne ce que ce modèle a consommé dans la fenêtre du quota
// (les 60 s d'avant pour un plafond à la minute ; depuis la dernière remise à zéro pour un plafond
// par jour) : c'est le plafond observé. Plusieurs saturations → on garde la plus haute mesure.
//
// Lancé seul : `node plafonds.mjs` écrit ~/.atelier-freeworker/plafonds.json et affiche le bilan.
// L'Atelier l'appelle aussi tout seul toutes les 2 minutes.

import { existsSync, openSync, readSync, closeSync, statSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const DONNEES = process.env.ATELIER_DONNEES ?? join(homedir(), '.atelier-freeworker')
export const FICHIER_PLAFONDS = join(DONNEES, 'plafonds.json')
export const JOURNAL = join(DONNEES, 'requetes.jsonl')
const FCC_LOG = join(homedir(), '.fcc', 'logs', 'server.log')
const USAGE = join(DONNEES, 'usage.json')

const HOTES = {
  'api.groq.com': 'groq', 'integrate.api.nvidia.com': 'nvidia_nim', 'openrouter.ai': 'open_router',
  'api.cerebras.ai': 'cerebras', 'api.sambanova.ai': 'sambanova', 'generativelanguage.googleapis.com': 'gemini',
  'api.mistral.ai': 'mistral', 'router.huggingface.co': 'huggingface', 'ollama.com': 'ollama_cloud',
  'localhost:11434': 'ollama', '127.0.0.1:11434': 'ollama',
  // opencode.ai sert deux fournisseurs (zen, go) : on se fie aux autres lignes de la requête.
}
const MINUTE = 60_000
const JOUR = 24 * 3600_000

// Fin du fichier seulement (les vieux mois ne servent à rien et le journal grossit).
function lireFin(f, max = 60 * 1024 * 1024) {
  if (!existsSync(f)) return ''
  const taille = statSync(f).size
  const debut = Math.max(0, taille - max)
  const fd = openSync(f, 'r')
  const buf = Buffer.alloc(taille - debut)
  readSync(fd, buf, 0, buf.length, debut)
  closeSync(fd)
  const s = buf.toString('utf8')
  return debut ? s.slice(s.indexOf('\n') + 1) : s
}

// ─── 1. Ce que dit le proxy ───
export function lireEvenementsFcc(texte = lireFin(FCC_LOG)) {
  const parReq = new Map() // request_id → { t, http: [{fournisseur, statut, t}], essais: [{f, m, statut, genre}], delais: [{f, m, s}], fin: {f, m, ok} }
  const delaisLibres = []   // « Provider X model Y deferred for Ns » (peut venir sans request_id)
  const req = (id) => { let r = parReq.get(id); if (!r) parReq.set(id, (r = { http: [], essais: [], delais: [], sonde: null })); return r }
  for (const l of texte.split('\n')) {
    if (!l.includes('"record"')) continue
    let rec
    try { rec = JSON.parse(l).record } catch { continue }
    const m = rec.message ?? ''
    const t = (rec.time?.timestamp ?? 0) * 1000
    const id = rec.extra?.request_id
    if (rec.extra?.event === 'request.completed') {
      if (id && rec.extra.provider_id) { const r = req(id); r.t ??= t; r.fin = { f: rec.extra.provider_id, m: rec.extra.model, ok: rec.extra.outcome === 'success', t } }
      continue
    }
    let x
    if ((x = m.match(/^HTTP Request: POST https?:\/\/([^/]+)\/\S* "HTTP\/[\d.]+ (\d{3})/))) {
      if (id) { const r = req(id); r.t ??= t; r.http.push({ fournisseur: HOTES[x[1]] ?? null, hote: x[1], statut: Number(x[2]), t }) }
    } else if ((x = m.match(/Model fallback: .*?from=(\S+?)\/(\S+) to=\S+ .*?failure_kind=(\S+) status_code=(\d+)/))) {
      if (id) req(id).essais.push({ f: x[1], m: x[2], genre: x[3], statut: Number(x[4]), t })
    } else if ((x = m.match(/Provider (\S+) model (\S+) deferred for ([\d.]+)s/))) {
      const d = { f: x[1], m: x[2], s: Number(x[3]), t }
      if (id) req(id).delais.push(d); else delaisLibres.push(d)
    } else if ((x = m.match(/Rate limited \(429\).*?probe in ([\d.]+)s/))) {
      if (id) req(id).sonde = Number(x[1])
    } else if ((x = m.match(/^([A-Z_]+)_ERROR: request_id=(\S+) exc_type=(\w+) http_status=(\d+)/))) {
      req(x[2]).essais.push({ f: x[1].toLowerCase(), m: null, genre: x[3], statut: Number(x[4]), t })
    }
  }

  // Une saturation = un 429 d'un fournisseur ; un refus de taille = un 413.
  const saturations = []
  const tropGros = []
  for (const [id, r] of parReq) {
    const vus = new Set()
    const ajouter = (f, m, statut, t, delai) => {
      if (!f) return
      const cle = `${f}/${m ?? '?'}/${statut}`
      if (vus.has(cle)) return
      vus.add(cle)
      const ev = { id, f, m: m ?? null, t }
      if (statut === 429) saturations.push({ ...ev, delai })
      else if (statut === 413) tropGros.push(ev)
    }
    const modeleDe = (f) => r.essais.find((e) => e.f === f && e.m)?.m ?? r.delais.find((d) => d.f === f)?.m ?? (r.fin?.f === f ? r.fin.m : null)
    const delaiDe = (f) => r.delais.find((d) => d.f === f)?.s ?? (r.sonde ?? null)
    for (const e of r.essais) if (e.statut === 429 || e.statut === 413) ajouter(e.f, e.m ?? modeleDe(e.f), e.statut, e.t, delaiDe(e.f))
    for (const h of r.http) if (h.statut === 429 || h.statut === 413) {
      const f = h.fournisseur ?? r.essais.find((e) => e.statut === h.statut)?.f ?? r.delais[0]?.f
      ajouter(f, modeleDe(f), h.statut, h.t, delaiDe(f))
    }
    for (const d of r.delais) ajouter(d.f, d.m, 429, d.t, d.s)
  }
  for (const d of delaisLibres) saturations.push({ id: null, f: d.f, m: d.m, t: d.t, delai: d.s })

  // Requêtes réussies par modèle (tout le trafic du proxy, même hors Atelier) : sert à compter
  // les requêtes dans une fenêtre, et à savoir si le journal de l'Atelier a tout vu.
  const succes = []
  for (const [id, r] of parReq) if (r.fin?.ok) succes.push({ id, f: r.fin.f, m: r.fin.m, t: r.fin.t })
  return { saturations, tropGros, succes }
}

// ─── 2. Ce que l'Atelier a compté ───
export function lireJournal(texte = lireFin(JOURNAL, 30 * 1024 * 1024)) {
  const lignes = []
  for (const l of texte.split('\n')) { if (l) try { lignes.push(JSON.parse(l)) } catch {} }
  return lignes
}

const fmt = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + ' M' : n >= 1e3 ? (n / 1e3).toFixed(1) + ' k' : String(Math.round(n)))
const heure = (t) => new Date(t).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

// ─── 3. Analyse ───
export function analyser({ fccTexte, journalTexte, usage, maintenant = Date.now() } = {}) {
  const { saturations, tropGros, succes } = lireEvenementsFcc(fccTexte)
  const journal = lireJournal(journalTexte)
  usage ??= (() => { try { return JSON.parse(readFileSync(USAGE, 'utf8')) } catch { return {} } })()
  const debutJournal = journal.length ? journal[0].t : Infinity
  const parId = new Map(journal.filter((j) => j.rid).map((j) => [j.rid, j]))
  const memeModele = (f, m) => (j) => j.f === f && (!m || j.m === m)
  const tokensEntre = (f, m, de, a) => journal.filter((j) => j.t > de && j.t <= a && memeModele(f, m)(j)).reduce((n, j) => n + (j.e ?? 0) + (j.s ?? 0), 0)
  const requetesEntre = (f, m, de, a) => succes.filter((s) => s.t > de && s.t <= a && memeModele(f, m)(s)).length
  const vusParAtelier = (f, m, de, a) => journal.filter((j) => j.t > de && j.t <= a && memeModele(f, m)(j)).length
  const jourDe = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

  const res = {}
  const fiche = (f, m) => (res[`${f}/${m ?? '?'}`] ??= { fournisseur: f, modele: m ?? '?', observations: [], tropGros: [] })

  for (const s of saturations) {
    // Plafond à la minute ou par jour ? Le Retry-After du fournisseur le dit ; sans lui, on regarde
    // si le modèle a de nouveau répondu dans les 10 minutes.
    let type
    let raison
    if (s.delai != null) { type = s.delai >= 3600 ? 'jour' : 'minute'; raison = `le fournisseur a dit d'attendre ${s.delai >= 3600 ? Math.round(s.delai / 3600) + ' h' : Math.round(s.delai) + ' s'}` }
    else {
      const repart = succes.some((x) => x.t > s.t && x.t < s.t + 10 * MINUTE && memeModele(s.f, s.m)(x))
      type = repart ? 'minute' : 'inconnu'
      raison = repart ? 'il a répondu de nouveau quelques minutes après' : 'pas de délai annoncé'
    }
    const remise = s.delai != null ? s.t + s.delai * 1000 : null
    const fenetre = type === 'minute' ? [s.t - MINUTE, s.t] : [remise ? remise - JOUR : s.t - JOUR, s.t]
    let tokens = tokensEntre(s.f, s.m, ...fenetre)
    let complet = fenetre[0] >= debutJournal && requetesEntre(s.f, s.m, ...fenetre) <= vusParAtelier(s.f, s.m, ...fenetre)
    // Avant que le journal détaillé existe : on retombe sur le total du jour compté par l'Atelier.
    if (fenetre[0] < debutJournal && type !== 'minute') {
      const u = usage[jourDe(s.t)]?.[s.f]
      const avant = s.m && u?.modeles?.[s.m] ? u.modeles[s.m] : u
      if (avant) tokens = Math.max(tokens, (avant.entree ?? 0) + (avant.sortie ?? 0))
      complet = false
    }
    fiche(s.f, s.m).observations.push({ t: s.t, type, raison, tokens, requetes: requetesEntre(s.f, s.m, ...fenetre), remise, complet })
  }

  for (const g of tropGros) {
    const j = g.id ? parId.get(g.id) : null
    fiche(g.f, g.m).tropGros.push({ t: g.t, taille: j?.taille ?? null })
  }

  for (const r of Object.values(res)) {
    const obs = r.observations.filter((o) => o.type !== 'inconnu')
    for (const type of ['minute', 'jour']) {
      const o = obs.filter((x) => x.type === type)
      if (!o.length) continue
      const max = o.reduce((a, b) => (b.tokens > a.tokens ? b : a))
      r[type === 'jour' ? 'parJour' : 'parMinute'] = {
        tokens: max.tokens,
        requetes: Math.max(...o.map((x) => x.requetes)),
        fois: o.length,
        sur: max.complet ? 'mesure' : 'estimation',
        derniere: Math.max(...o.map((x) => x.t)),
        // Saturé dès la première requête : le quota était déjà vide (consommé ailleurs, ou partagé
        // entre tous les utilisateurs du modèle gratuit). Le chiffre ne dit alors rien du plafond.
        desLePremierCoup: max.tokens === 0 && max.requetes === 0,
      }
    }
    // Plafond par jour encore actif : quand repart-il ?
    const remises = r.observations.filter((o) => o.type === 'jour').map((o) => o.remise).filter(Boolean).sort((a, b) => b - a)
    if (remises[0] && remises[0] > maintenant) r.bloqueJusqua = remises[0]
    if (r.parJour) {
      // Remise à zéro : l'heure annoncée par le fournisseur, de 24 h en 24 h ; sinon fenêtre glissante.
      let depuis = maintenant - JOUR
      if (remises[0]) { depuis = remises[0]; while (depuis > maintenant) depuis -= JOUR }
      r.parJour.consommeDepuisRemise = tokensEntre(r.fournisseur, r.modele === '?' ? null : r.modele, depuis, maintenant)
      r.parJour.remise = depuis
    }
    if (r.tropGros.length) {
      const tailles = r.tropGros.map((x) => x.taille).filter(Boolean)
      const acceptees = journal.filter(memeModele(r.fournisseur, r.modele === '?' ? null : r.modele)).map((j) => j.e ?? 0)
      r.parRequete = {
        refusees: r.tropGros.length,
        refuseAuDela: tailles.length ? Math.min(...tailles) : null,
        plusGrosseAcceptee: acceptees.length ? Math.max(...acceptees) : null,
      }
    }
    delete r.tropGros
    r.observations = r.observations.slice(-20)
  }
  return { analyseLe: maintenant, debutJournal: Number.isFinite(debutJournal) ? debutJournal : null, modeles: res }
}

export function analyserEtEcrire() {
  const r = analyser()
  mkdirSync(DONNEES, { recursive: true })
  writeFileSync(FICHIER_PLAFONDS, JSON.stringify(r, null, 2))
  return r
}

// ─── Lancé à la main : bilan lisible ───
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const r = analyserEtEcrire()
  const lignes = Object.values(r.modeles)
  console.log(`Plafonds des modèles gratuits — analyse du ${heure(r.analyseLe)}`)
  console.log(r.debutJournal ? `Tokens détaillés comptés depuis le ${heure(r.debutJournal)}.\n` : 'Pas encore de tokens détaillés : les chiffres sont des estimations.\n')
  if (!lignes.length) console.log('Aucun modèle n\'a encore saturé : pas de plafond à mesurer pour l\'instant.')
  for (const m of lignes) {
    console.log(`■ ${m.fournisseur} / ${m.modele}`)
    if (m.parJour?.desLePremierCoup) console.log('  Par jour   : saturé dès la première requête — quota déjà vide, plafond pas mesurable')
    else if (m.parJour) console.log(`  Par jour   : ≈ ${fmt(m.parJour.tokens)} tokens, ${m.parJour.requetes} requêtes (${m.parJour.sur}, vu ${m.parJour.fois} fois)`)
    if (m.parMinute) console.log(`  Par minute : ≈ ${fmt(m.parMinute.tokens)} tokens, ${m.parMinute.requetes} requêtes (${m.parMinute.sur}, vu ${m.parMinute.fois} fois)`)
    if (m.bloqueJusqua) console.log(`  Bloqué jusqu'au ${heure(m.bloqueJusqua)}`)
    if (m.parRequete) console.log(`  Requêtes trop grosses refusées : ${m.parRequete.refusees}${m.parRequete.refuseAuDela ? ` (dès ≈ ${fmt(m.parRequete.refuseAuDela)} tokens)` : ''}${m.parRequete.plusGrosseAcceptee ? `, plus grosse acceptée ≈ ${fmt(m.parRequete.plusGrosseAcceptee)}` : ''}`)
    const inconnues = m.observations.filter((o) => o.type === 'inconnu').length
    if (inconnues) console.log(`  ${inconnues} saturation(s) sans délai annoncé : type de plafond inconnu`)
  }
}
