// Classement des modèles gratuits : PUISSANCE (note du benchmark), RÉSERVE (quota gratuit annoncé ou
// mesuré) et VITESSE. En sort l'ordre de passage conseillé, préconfiguré dans l'Atelier.

// Quotas gratuits des fournisseurs (annoncés, décembre 2026 ; sources : pages des fournisseurs et
// github.com/nejib1/Free-LLM). `jour` = requêtes par jour, ordre de grandeur pour des requêtes FreeWorker.
export const QUOTAS = {
  nvidia_nim: { jour: 20000, texte: '≈ 40 requêtes/min, pas de plafond par jour annoncé', carte: false },
  kilo: { jour: 4800, texte: '200 requêtes/heure (même sans compte)', carte: false },
  zai_api: { jour: 1000, texte: '≈ 1 000 requêtes/jour sur les modèles Flash, 1 à la fois', carte: false },
  gemini: { jour: 250, texte: 'variable selon le modèle (visible dans AI Studio) ; les Pro sont payants', carte: false },
  vercel: { jour: 0, texte: '5 $ de crédit par mois, seulement avec une carte bancaire', carte: true },
  cloudflare: { jour: 50, texte: '10 000 neurones/jour : ≈ 10 grosses requêtes en gpt-oss-120b, ≈ 55 en GLM 4.7 Flash', carte: false },
  alibaba_cloud: { jour: 20, texte: 'quota offert par modèle, pendant 90 jours seulement', carte: false },
  open_router: { jour: 50, texte: '50 requêtes/jour sur les modèles :free (1 000 avec un dépôt unique de 10 $)', carte: false },
  groq: { jour: 1000, texte: '1 000 requêtes et 200 k tokens/jour, 8 k tokens/min : trop petit pour FreeWorker', carte: false, petitesRequetes: true },
  opencode_zen: { jour: 20, texte: 'quota partagé entre tous les utilisateurs, souvent vide', carte: false },
  cohere: { jour: 33, texte: '1 000 appels par mois (clé d\'essai)', carte: false },
  ollama: { jour: Infinity, texte: 'illimité (ton ordinateur), mais lent', carte: false },
}

export function reserve(fournisseur) {
  const j = QUOTAS[fournisseur]?.jour ?? 0
  if (j === Infinity) return { rang: 4, nom: 'illimitée' }
  if (j >= 3000) return { rang: 3, nom: 'très grande' }
  if (j >= 800) return { rang: 2, nom: 'grande' }
  if (j >= 150) return { rang: 1, nom: 'moyenne' }
  return { rang: 0, nom: 'petite' }
}

const POINTS = { outil: 1, code: 2, 'code+': 2, logique: 1, gros: 1 }

// Une épreuve où un AUTRE modèle a répondu (bascule silencieuse du proxy, fournisseur saturé) ne
// dit rien du modèle testé : elle n'est pas comptée. Un délai dépassé compte comme un échec.
const mesuree = (e) => e && !e.remplacePar
// Même modèle servi par plusieurs fournisseurs (Nemotron chez NVIDIA, Kilo, OpenRouter…) : même
// puissance. On les regroupe sous un nom de base.
export const base = (modele) => modele.split('/').at(-1).replace(/:free$/, '').replace(/-\d+(\.\d+)?b(-a\d+(\.\d+)?b)?(?=$|-)/g, '').replace(/-it$/, '')

// Puissance d'un modèle de base : meilleure note mesurée de chaque épreuve, sur tous ses fournisseurs.
function puissances(resultats) {
  const p = {}
  for (const r of resultats) {
    const b = (p[base(r.modele)] ??= { epreuves: {}, routes: [] })
    b.routes.push(r.modele)
    for (const [k, e] of Object.entries(r.epreuves ?? {})) {
      if (!mesuree(e)) continue
      b.epreuves[k] = Math.max(b.epreuves[k] ?? 0, e.score ?? 0)
    }
  }
  for (const b of Object.values(p)) {
    const ks = Object.keys(b.epreuves)
    b.max = ks.reduce((n, k) => n + POINTS[k], 0)
    b.score = ks.reduce((n, k) => n + b.epreuves[k], 0)
    b.complet = ks.length === 5
  }
  return p
}

export function valeur(l) {
  const v = l.latence == null ? 0 : l.latence <= 10 ? 2 : l.latence <= 25 ? 1 : 0
  return (l.score / (l.max || 7)) * 14 + Math.min(reserve(l.fournisseur).rang, 3) * 1.5 + v
}

// resultats : sortie de benchmark.mjs. Rend le classement complet et l'ordre de passage conseillé.
export function classer(resultats, { disponibles = null } = {}) {
  const ok = (r) => !disponibles || disponibles.includes(r.fournisseur)
  const P = puissances(resultats)
  const lignes = resultats.filter((r) => !r.indisponible).map((r) => {
    const b = P[base(r.modele)]
    const eps = Object.values(r.epreuves ?? {})
    const mesurees = eps.filter(mesuree).length
    const delais = eps.filter((e) => /timeout|aborted/i.test(e.erreur ?? '')).length
    const q = QUOTAS[r.fournisseur] ?? {}
    // Apte à FreeWorker : le modèle sait appeler un outil et lire ~30 k tokens, et CE fournisseur
    // accepte des requêtes de cette taille (Groq non) et ne les a pas ratées lui-même.
    const grosIci = r.epreuves?.gros
    const apte = b.epreuves.outil === 1 && b.epreuves.gros === 1 && !q.petitesRequetes && !(mesuree(grosIci) && grosIci.score === 0)
    const l = {
      modele: r.modele, fournisseur: r.fournisseur, base: base(r.modele),
      score: b.score, max: b.max, complet: b.complet, latence: r.latence, debit: r.debit,
      reserve: reserve(r.fournisseur).nom, quota: q.texte ?? '', apte,
      // Pendant le test, ce fournisseur a-t-il vraiment servi ce modèle ?
      disponible: mesurees >= 3 && delais < 4, mesurees, delais,
      epreuves: r.epreuves,
    }
    l.valeur = valeur(l)
    return l
  }).filter((l) => l.max >= 4) // trop peu mesuré pour juger
    .sort((a, b) => b.valeur - a.valeur || (a.latence ?? 999) - (b.latence ?? 999))

  const puissants = [...lignes].filter((l) => l.disponible).sort((a, b) => b.score / b.max - a.score / a.max || b.complet - a.complet || (a.latence ?? 999) - (b.latence ?? 999))
  const reserves = [...lignes].filter((l) => l.disponible && l.score / l.max >= 0.7).sort((a, b) => reserve(b.fournisseur).rang - reserve(a.fournisseur).rang || b.score - a.score)

  // Ordre de passage : seulement des modèles aptes à FreeWorker, hors ordinateur local (toujours en
  // dernier, ajouté par l'Atelier). On alterne les fournisseurs : le meilleur de chacun d'abord,
  // puis le 2e de chacun… Ainsi un fournisseur saturé ne bloque jamais plusieurs crans de suite.
  const aptes = lignes.filter((l) => l.apte && l.disponible && l.fournisseur !== 'ollama' && ok(l) && l.score / l.max >= 0.6)
  // Les fournisseurs à grosse réserve d'abord (alternés), ceux à petite réserve (Cohere : 1 000
  // appels/mois, OpenRouter : 50/jour) seulement à la fin : en tête, ils seraient vidés en minutes.
  const alterner = (ls) => {
    const parF = {}
    for (const l of ls) (parF[l.fournisseur] ??= []).push(l)
    const tete = Object.values(parF).sort((a, b) => b[0].valeur - a[0].valeur)
    const o = []
    for (let k = 0; tete.some((g) => g[k]); k++) for (const g of tete) if (g[k]) o.push(g[k].modele)
    return o
  }
  const ordre = [...alterner(aptes.filter((l) => reserve(l.fournisseur).rang >= 2)), ...alterner(aptes.filter((l) => reserve(l.fournisseur).rang < 2))]
  // Principal : rapide et abondant (il prend tout le trafic). Secondaire : le plus puissant d'un
  // AUTRE fournisseur (FreeWorker s'en sert quand le principal sature).
  const principal = aptes.filter((l) => reserve(l.fournisseur).rang >= 2 && (l.latence ?? 99) <= 25).sort((a, b) => b.valeur - a.valeur)[0]?.modele ?? ordre[0] ?? null
  const fP = principal?.split('/')[0]
  const secondaire = [...aptes].sort((a, b) => b.score / b.max - a.score / a.max || b.valeur - a.valeur).find((l) => l.fournisseur !== fP)?.modele ?? null
  const local = lignes.find((l) => l.fournisseur === 'ollama' && l.apte)?.modele ?? null
  return {
    lignes, puissants: puissants.map((l) => l.modele), reserves: reserves.map((l) => l.modele),
    conseil: { principal, secondaire, secours: [secondaire, ...ordre.filter((m) => m !== principal && m !== secondaire)].filter(Boolean).slice(0, 9), local },
  }
}
