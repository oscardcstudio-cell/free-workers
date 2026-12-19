// Estimation de durée d'après l'expérience : on relit les journaux FreeWorker déjà écrits sur ce Mac
// (.free-workers/journal.jsonl), on en tire combien de tours il faut d'habitude pour réussir et
// combien dure un tour, puis on simule la répartition des fragments sur N voies en parallèle.

import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

// Juge qui compile / lance des tests = campagne « lourde » (tours de plusieurs minutes).
const LOURD = /cmake|clang|g\+\+|gcc|xcodebuild|make\b|cargo|swift build|npm (run )?test|pytest|juce|\.cpp\b/i

export function estLourd(texte) { return LOURD.test(String(texte ?? '')) }

const quantile = (xs, q) => {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))]
}

// Un journal peut contenir plusieurs lancements (tours renumérotés depuis 1) : chacun compte comme
// une campagne. Rend [{ tours, reussi, termine, secParTour:[...], modeles:{nom:[s…]}, lourd, fin }].
export function lireJournal(texte, juge = '') {
  const lignes = String(texte).trim().split('\n').map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
  const lancements = []
  for (const l of lignes) {
    if (l.iteration === 1 && 'workerMs' in l) lancements.push([])
    lancements.at(-1)?.push(l)
  }
  return lancements.map((lot) => {
    const run = lot.filter((l) => l.iteration && l.model && 'workerMs' in l)
    const secs = []
    const modeles = {}
    run.forEach((t, i) => {
      const prec = i > 0 ? Date.parse(run[i - 1].at) : null
      const s = prec ? (Date.parse(t.at) - prec) / 1000 : t.workerMs / 1000 + 5
      if (!(s > 0 && s < 4 * 3600)) return
      if (!t.reached && t.workerMs < 5000) return // l'API a refusé tout de suite : pas un vrai tour de travail
      secs.push(s)
      ;(modeles[t.model] ??= []).push(s)
    })
    const reussi = run.some((t) => t.reached)
    const fin = run.length ? Date.parse(run.at(-1).at) : null
    return { tours: run.length, reussi, termine: reussi || lot.some((l) => l.stop), secParTour: secs, modeles, lourd: estLourd(juge), fin: Number.isNaN(fin) ? null : fin }
  })
}

// Cherche les journaux dans les dossiers habituels (profondeur limitée, sans node_modules).
export function chercherJournaux(racines = [join(homedir(), 'Documents', 'FreeWorker'), join(homedir(), 'Desktop'), join(homedir(), 'Documents', 'Claude')], profondeur = 4, extra = []) {
  const trouves = new Set()
  const visiter = (d, n) => {
    if (n < 0) return
    let entrees
    try { entrees = readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of entrees) {
      if (!e.isDirectory()) continue
      if (e.name === '.free-workers') { const j = join(d, e.name, 'journal.jsonl'); if (existsSync(j)) trouves.add(d); continue }
      if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === 'Library') continue
      visiter(join(d, e.name), n - 1)
    }
  }
  for (const r of racines) visiter(r, profondeur)
  for (const d of extra) if (d && existsSync(join(d, '.free-workers', 'journal.jsonl'))) trouves.add(d)
  return [...trouves]
}

// Texte du juge d'un dossier (commande + fichiers du juge), pour classer léger / lourd.
function texteJuge(dossier) {
  try {
    const spec = JSON.parse(readFileSync(join(dossier, '.free-workers.json'), 'utf8'))
    let t = `${spec.judge ?? ''}\n${spec.prompt ?? ''}`
    for (const f of spec.judgeFiles ?? []) { try { t += '\n' + readFileSync(join(dossier, f), 'utf8').slice(0, 20_000) } catch {} }
    return t
  } catch { return '' }
}

export function historique(extra = []) {
  const campagnes = []
  for (const d of chercherJournaux(undefined, 4, extra)) {
    try {
      for (const c of lireJournal(readFileSync(join(d, '.free-workers', 'journal.jsonl'), 'utf8'), texteJuge(d))) campagnes.push({ dossier: d, ...c })
    } catch {}
  }
  return campagnes
}

// Statistiques par classe (léger / lourd) : tours pour réussir, secondes par tour, taux de réussite.
export function statistiques(campagnes) {
  const classe = (lourd) => {
    const toutes = campagnes.filter((c) => c.lourd === lourd)
    const cs = toutes.filter((c) => c.termine) // une campagne encore en cours ne dit rien de sa réussite
    const toursOk = cs.filter((c) => c.reussi).map((c) => c.tours)
    const secs = toutes.flatMap((c) => c.secParTour)
    const parModele = {}
    for (const c of toutes) for (const [m, s] of Object.entries(c.modeles)) (parModele[m] ??= []).push(...s)
    return {
      campagnes: cs.length,
      reussies: toursOk.length,
      tours: { p25: quantile(toursOk, 0.25), p50: quantile(toursOk, 0.5), p75: quantile(toursOk, 0.75) },
      secParTour: { p25: quantile(secs, 0.25), p50: quantile(secs, 0.5), p75: quantile(secs, 0.75) },
      parModele: Object.fromEntries(Object.entries(parModele).filter(([, s]) => s.length >= 2).map(([m, s]) => [m, quantile(s, 0.5)])),
    }
  }
  return { leger: classe(false), lourd: classe(true), total: campagnes.length }
}

// Valeurs prudentes quand l'historique est trop maigre (moins de 3 campagnes réussies).
const A_PRIORI = {
  leger: { tours: { p25: 1, p50: 2, p75: 4 }, secParTour: { p25: 30, p50: 60, p75: 120 } },
  lourd: { tours: { p25: 3, p50: 6, p75: 12 }, secParTour: { p25: 240, p50: 420, p75: 600 } },
}

// Répartit des durées sur k voies (le plus long d'abord, sur la voie la moins chargée) → durée totale.
export function repartir(durees, k) {
  const voies = Array(Math.max(1, k)).fill(0)
  for (const d of [...durees].sort((a, b) => b - a)) { voies.sort((a, b) => a - b); voies[0] += d }
  return Math.max(...voies)
}

// fragments : [{ consigne, juge, tours_max, voie? }] ; parallele : nombre de voies simultanées.
export function estimer(fragments, { stats, parallele = 1 }) {
  const lignes = fragments.map((f) => {
    const lourd = estLourd(`${f.juge ?? ''}\n${f.consigne ?? ''}`) || !!f.lourd
    const st = stats?.[lourd ? 'lourd' : 'leger']
    const fiable = st && st.reussies >= 3
    const base = fiable ? st : A_PRIORI[lourd ? 'lourd' : 'leger']
    const max = Number(f.tours_max) || (lourd ? 15 : 8)
    const sec = (fiable && f.voie && st.parModele[f.voie]) || base.secParTour.p50
    const t = (q) => Math.min(base.tours[q], max)
    return {
      lourd, fiable,
      bas: t('p25') * (base.secParTour.p25 ?? sec),
      milieu: t('p50') * sec,
      haut: t('p75') * (base.secParTour.p75 ?? sec),
    }
  })
  const k = Math.min(parallele, fragments.length) || 1
  const st = stats ?? {}
  const n = (c) => st[c]?.campagnes ?? 0
  return {
    secondes: Math.round(repartir(lignes.map((l) => l.milieu), k)),
    min: Math.round(repartir(lignes.map((l) => l.bas), k)),
    max: Math.round(repartir(lignes.map((l) => l.haut), k)),
    seul: Math.round(lignes.reduce((s, l) => s + l.milieu, 0)), // même travail sans parallèle
    parallele: k,
    lourds: lignes.filter((l) => l.lourd).length,
    base: { leger: n('leger'), lourd: n('lourd'), fiable: lignes.every((l) => l.fiable) },
    tauxReussite: (() => {
      const c = (st.leger?.campagnes ?? 0) + (st.lourd?.campagnes ?? 0)
      return c ? ((st.leger?.reussies ?? 0) + (st.lourd?.reussies ?? 0)) / c : null
    })(),
  }
}
