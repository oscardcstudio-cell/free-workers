// File d'attente de campagnes FreeWorker : on dépose, l'Atelier lance une par une, de préférence la
// nuit (quotas journaliers neufs, personne d'autre ne consomme), et retente plus tard quand aucun
// modèle gratuit ne répond. Les décisions sont des fonctions pures (testées dans test/file.test.mjs).

export const REGLAGES_DEFAUT = { mode: 'nuit', debut: '23:00', fin: '08:00', pause: false, parallele: 3 }
export const PARALLELE_MAX = 6
export const ATTENTE_QUOTA_MIN = 30 // minutes avant de retenter une campagne bloquée par les quotas
export const ESSAIS_MAX = 6

const minutes = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return (h || 0) * 60 + (m || 0) }

// Sommes-nous dans les heures où la file a le droit de lancer ?
export function dansFenetre(reglages, d = new Date()) {
  if (reglages.mode !== 'nuit') return true
  const m = d.getHours() * 60 + d.getMinutes()
  const a = minutes(reglages.debut)
  const b = minutes(reglages.fin)
  return a <= b ? m >= a && m < b : m >= a || m < b // fenêtre qui passe minuit
}

// Prochaine ouverture de la fenêtre (pour dire « départ à 23:00 »).
export function prochaineOuverture(reglages, d = new Date()) {
  const o = new Date(d)
  o.setHours(Math.floor(minutes(reglages.debut) / 60), minutes(reglages.debut) % 60, 0, 0)
  if (o <= d) o.setDate(o.getDate() + 1)
  return o.getTime()
}

const heure = (t) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })

// Que faire maintenant ? → { action: 'lancer', items:[…] } ou { action: 'attendre', raison }
// externes : campagnes FreeWorker lancées hors de la file (Terminal, Claude…) qui tournent déjà.
// Un fragment `immediat` (« Lancer en parallèle » depuis le chat) n'attend pas la nuit.
export function choisir(items, { reglages, maintenant = Date.now(), externes = 0 }) {
  const enAttente = items.filter((i) => i.etat === 'attente')
  const n = items.filter((i) => i.etat === 'en_cours').length
  if (!enAttente.length) return { action: 'attendre', raison: n ? `${n} campagne${n > 1 ? 's' : ''} en cours, plus rien en attente.` : 'File vide.' }
  if (reglages.pause) return { action: 'attendre', raison: 'File en pause.' }
  const max = Math.max(1, Math.min(PARALLELE_MAX, Number(reglages.parallele) || 1))
  const enCours = items.filter((i) => i.etat === 'en_cours').length
  const libres = max - enCours - externes
  if (libres <= 0) {
    return { action: 'attendre', raison: enCours
      ? `${enCours} campagne${enCours > 1 ? 's' : ''} de la file en cours (${max} en même temps au plus).`
      : `${externes} campagne${externes > 1 ? 's' : ''} FreeWorker tourne${externes > 1 ? 'nt' : ''} déjà sur ce Mac hors de la file : on attend une place (${max} en même temps au plus).` }
  }
  const nuit = dansFenetre(reglages, new Date(maintenant))
  const permis = enAttente.filter((i) => i.immediat || nuit)
  if (!permis.length) return { action: 'attendre', raison: `Départ à ${reglages.debut} (mode nuit).` }
  const prets = permis.filter((i) => !i.pasAvant || i.pasAvant <= maintenant)
  if (prets.length) return { action: 'lancer', items: prets.slice(0, libres), item: prets[0] }
  const reprise = Math.min(...permis.map((i) => i.pasAvant))
  return { action: 'attendre', raison: `Quotas gratuits épuisés : nouvel essai à ${heure(reprise)}.` }
}

// Choisit la voie (fournisseur/modèle) d'une campagne qui part : celle dont le FOURNISSEUR est le
// moins occupé (deux campagnes sur la même clé se partagent son quota à la minute), puis l'ordre de
// passage. Rend l'échelle complète : la voie choisie d'abord, puis les autres en changeant de
// fournisseur le plus tôt possible, et le Mac en tout dernier recours.
export function choisirVoie(voies, occupees = [], local = null) {
  if (!voies.length) return local ? [local] : []
  const fournisseur = (v) => v.split('/')[0]
  const charge = (v) => occupees.filter((o) => fournisseur(o) === fournisseur(v)).length
  const meme = (v) => occupees.filter((o) => o === v).length
  const choisie = [...voies].sort((a, b) => charge(a) - charge(b) || meme(a) - meme(b) || voies.indexOf(a) - voies.indexOf(b))[0]
  const reste = voies.filter((v) => v !== choisie)
  const autres = [...reste.filter((v) => fournisseur(v) !== fournisseur(choisie)), ...reste.filter((v) => fournisseur(v) === fournisseur(choisie))]
  return [choisie, ...autres.slice(0, 4), ...(local ? [local] : [])]
}

// Une campagne de la file vient de finir : que devient-elle ?
// Code 6 = aucun modèle ne répond ; un arrêt sur refus de quota → on la remet en file pour plus tard.
export function apresFin(item, { code, bloqueeParQuota = false, maintenant = Date.now() }) {
  const quota = code === 6 || (code !== 0 && bloqueeParQuota)
  const essais = (item.essais ?? 0) + 1
  if (quota && essais < ESSAIS_MAX) {
    return { ...item, etat: 'attente', essais, code, pasAvant: maintenant + ATTENTE_QUOTA_MIN * 60_000, note: `Quotas épuisés : relance prévue (essai ${essais + 1}/${ESSAIS_MAX}).` }
  }
  return { ...item, etat: code === 0 ? 'finie' : 'echouee', essais, code, fin: maintenant, pasAvant: null }
}
