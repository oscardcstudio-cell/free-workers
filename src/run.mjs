#!/usr/bin/env node
// free-workers — la boucle d'exécution sur tokens gratuits.
//
// Le CLI Claude (abonnement) n'est PAS dans cette boucle. Il écrit le spec avant,
// il lit le journal après. L'exécution tourne dans un process séparé branché sur
// un proxy local qui route vers des fournisseurs gratuits.
//
// Le juge est une COMMANDE SHELL, jamais un modèle : son exit code décide.
// Il vérifie des effets (fichier écrit, test vert, ligne en base), pas une
// déclaration de l'exécutant.

import { spawn, spawnSync } from 'node:child_process'
import { readFileSync, appendFileSync, mkdirSync, existsSync, statSync, readdirSync, renameSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, resolve, join, relative, basename } from 'node:path'
import { fileURLToPath } from 'node:url'

// Dossier de ce fichier (pas le cwd, ni le dossier du spec) — sert à retrouver
// probe.mjs à côté, quel que soit l'endroit d'où la campagne est lancée.
const RUN_DIR = dirname(fileURLToPath(import.meta.url))

// Deux façons de lancer une campagne :
//   free-workers [spec.json]                       le spec vit dans un fichier (défaut : .free-workers.json)
//   free-workers --judge "<commande>" "<prompt>"   le spec est écrit en ligne de commande
// Options du mode en ligne : --seal <fichier> (répétable : fichiers du juge à sceller),
// --write <chemin> (répétable : périmètre d'écriture), --max <n> (tours), --timeout <s> (par tour),
// --proxy <url>, --isolate, --no-probe. `--seal` prend des fichiers, pas des dossiers.
// Le journal est écrit dans ./.free-workers/ du dossier courant.
function lireArgs(argv) {
  const spec = { judgeFiles: [], writePaths: [] }
  const libres = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--judge') spec.judge = argv[++i]
    else if (a === '--seal') spec.judgeFiles.push(argv[++i])
    else if (a === '--write') spec.writePaths.push(argv[++i])
    else if (a === '--max') spec.maxIterations = Number(argv[++i])
    else if (a === '--proxy') spec.proxy = argv[++i]
    else if (a === '--timeout') spec.timeoutSeconds = Number(argv[++i])
    else if (a === '--isolate') spec.isolate = true
    else if (a === '--no-probe') spec.probe = false
    else libres.push(a)
  }
  if (spec.judge === undefined) return { specPath: resolve(libres[0] ?? '.free-workers.json'), enLigne: null }
  if (!spec.judge || spec.maxIterations !== undefined && !(spec.maxIterations >= 0)) {
    console.error('free-workers : --judge attend une commande shell, --max un nombre.')
    process.exit(64)
  }
  spec.prompt = libres.join(' ').trim()
  return { specPath: resolve('.free-workers.json'), enLigne: spec }
}
const { specPath: SPEC_PATH, enLigne } = lireArgs(process.argv.slice(2))

// Le spec manquant est l'erreur du premier lancement, à tous les coups. Une
// trace de pile n'apprend rien ; un exemple minimal fait gagner le quart d'heure
// qu'on passerait à chercher la forme attendue.
let spec
try {
  spec = enLigne ?? JSON.parse(readFileSync(SPEC_PATH, 'utf8'))
  // Un juge non scellé peut être réécrit par l'exécutant en `exit 0` : on le dit, on ne le devine pas.
  if (enLigne && !enLigne.judgeFiles.length) {
    console.error('free-workers : juge non scellé. Ajouter --seal <fichier> pour chaque fichier dont dépend le juge.')
  }
  // L'Atelier épingle chaque campagne lancée en parallèle sur un fournisseur différent, sans
  // réécrire le .free-workers.json du projet : il passe l'échelle de modèles par l'environnement.
  if (process.env.FREE_WORKERS_MODELS) {
    try { const m = JSON.parse(process.env.FREE_WORKERS_MODELS); if (Array.isArray(m) && m.length) spec.models = m } catch {}
  }
} catch (e) {
  const cause = e.code === 'ENOENT' ? 'introuvable' : `illisible (${e.message})`
  console.error(`free-workers : ${SPEC_PATH} ${cause}.\n`)
  console.error('Créer ce fichier, par exemple :\n')
  console.error(JSON.stringify({
    prompt: "Une seule action, sans condition. L'état vit sur disque.",
    judge: 'node verifie.mjs',
    judgeFiles: ['verifie.mjs'],
    mode: 'objective',
    maxIterations: 20,
  }, null, 2))
  console.error('\nOu, sans fichier : free-workers --judge "node verifie.mjs" --seal verifie.mjs "ton prompt"')
  console.error('\nLe juge est une commande shell : exit 0 = objectif atteint.')
  console.error('Il relit le disque, il ne demande jamais au modèle s\'il a réussi.')
  process.exit(64)
}

const {
  prompt,                          // ce que l'exécutant doit faire, rejoué à chaque tour
  judge,                           // commande shell : exit 0 = objectif atteint
  mode = 'objective',              // 'objective' (s'arrête) | 'permanent' (se rendort)
  maxIterations = 0,               // 0 = sans limite
  idleSeconds = 300,               // mode permanent : pause entre deux passes
  maxConsecutiveFailures = 5,      // au-delà, on escalade à Oscar
  proxy = 'http://127.0.0.1:8082', // fcc — endpoint Anthropic-compatible
  proxyKey = 'freecc',             // ANTHROPIC_AUTH_TOKEN côté proxy
  // Les trois niveaux que le proxy sait mapper. Câblés sur des fournisseurs
  // DIFFÉRENTS, ils deviennent une échelle de repli : le proxy ne bascule pas
  // tout seul d'un fournisseur saturé au suivant, donc c'est la boucle qui
  // descend d'un barreau quand elle se prend un refus de quota.
  models = ['claude-opus-5', 'claude-sonnet-4-5', 'claude-3-5-haiku-20241022'],
  timeoutSeconds = 900,
  log = '.free-workers/journal.jsonl',
  // Fichiers dont l'exécutant n'a pas le droit de toucher au contenu : le juge
  // et tout ce dont il dépend. Voir §juge scellé plus bas.
  judgeFiles = [],
  // Garde-fous de boucle stérile et de dépense.
  maxIdleIterations = 3,   // tours d'affilée sans le moindre changement sur disque
  maxCallsPerHour = 60,    // plafond de tours par heure, glissant
  watch = '.',             // arborescence surveillée pour « quelque chose a bougé »
  // Délai au-delà duquel le juge est réputé incapable de se prononcer. Une
  // suite de tests lente le dépasse vite ; il était câblé en dur à 120 s.
  judgeTimeoutSeconds = 120,
  // Tours d'affilée où le juge n'a pas pu se prononcer. Au-delà, la campagne ne
  // mesure plus rien : autant l'arrêter.
  maxUnjudged = 2,
  // Périmètre POSITIF d'écriture, à l'intérieur de l'espace de travail : les
  // chemins (fichiers ou dossiers, relatifs à la racine) que la campagne a le
  // droit de toucher. Vide = aucun contrôle, comportement d'avant. Une liste
  // d'interdits ne tient pas — l'exécutant trouve une autre porte.
  writePaths = [],
  // Chemins (relatifs à la racine) que d'AUTRES processus écrivent pendant la
  // campagne et qui ne doivent compter ni comme écriture de l'exécutant ni comme
  // fuite : journaux de hooks d'autres sessions Claude Code sur le même dépôt.
  // Mesuré en usage réel 2026-09-13 : `.planning/logs/drain-notes.log` réécrit par une
  // autre conversation → sortie 8 au tour 1. À déclarer explicitement, jamais
  // déduit de .gitignore (un `.env` ignoré par git reste une écriture à dénoncer).
  ignorePaths = [],
  // Travailler dans un worktree git jeté : la boucle n'écrit jamais dans l'arbre
  // de travail d'Oscar, et une campagne qui déraille se supprime d'une commande.
  isolate = false,
  // Commande shell : exit 0 = au moins un modèle répond avant le premier tour.
  // Par défaut, la sonde existante (src/probe.mjs) — `false` la désactive.
  probe = `node ${JSON.stringify(join(RUN_DIR, 'probe.mjs'))} 1`,
} = spec

// Économie de tokens (par défaut ; `"econome": false` dans le spec pour s'en passer).
const econome = spec.econome !== false
const CONSIGNE_ECONOME = [
  'Économise le contexte : chaque requête renvoie tout l\'historique, sur des quotas gratuits.',
  '- Filtre les longues sorties de commandes : compilation, tests, logs → garde les erreurs et la fin',
  '  (ex. `cmake --build build 2>&1 | grep -E "error|warning: unused" | head -40` ou `… 2>&1 | tail -40`).',
  '- Lis les gros fichiers par morceaux ciblés (offset/limit, grep) plutôt qu\'en entier.',
  '- Ne relis pas un fichier que tu viens d\'écrire ou de lire.',
].join('\n')

// Atelier FreeWorker ouvert sur ce Mac ? On passe alors par son compteur : chaque tour est
// compté par modèle dans le bilan de cette campagne (nommée d'après son dossier), et le
// trafic est transmis tel quel à fcc. Seulement si le spec n'impose pas son propre proxy ;
// Atelier fermé → fcc en direct, comme avant.
let proxyEffectif = proxy
// Un spec qui vise l'Atelier sans nom de campagne (« http://127.0.0.1:8090 ») est compté aussi.
const visePlatAtelier = /^http:\/\/(127\.0\.0\.1|localhost):8090\/?$/.test(String(spec.proxy ?? ''))
if (spec.proxy === undefined || visePlatAtelier) {
  try {
    const r = await fetch('http://127.0.0.1:8090/sante', { signal: AbortSignal.timeout(800) })
    if (r.ok && (await r.json()).atelier) proxyEffectif = `http://127.0.0.1:8090/c/${encodeURIComponent(basename(dirname(SPEC_PATH)))}`
  } catch {}
}

if (!prompt || !judge) {
  console.error(enLigne ? 'free-workers : le mode --judge demande aussi un prompt : free-workers --judge "<commande>" "<prompt>"' : `free-workers : ${SPEC_PATH} : "prompt" et "judge" sont requis`)
  process.exit(64)
}

const LOG = resolve(dirname(SPEC_PATH), log)
const workerConfigDir = resolve(dirname(LOG), 'worker-config')
mkdirSync(dirname(LOG), { recursive: true })
mkdirSync(workerConfigDir, { recursive: true })

const note = (row) => {
  const line = JSON.stringify({ at: new Date().toISOString(), ...row })
  appendFileSync(LOG, line + '\n')
  console.log(line)
}
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000))

// ── Couper en le disant ───────────────────────────────────────────────────────
// Tout ce qui entre au journal est plafonné, sinon une trace de pile de 40 Ko
// noie la ligne. Mais une troncature muette se relit comme un texte complet :
// c'est comme ça qu'on conclut « le modèle n'a rien produit » sur une sortie
// qui avait simplement été coupée (mesuré le 2026-08-15). Le marqueur dit
// combien manque, et il part aussi vers l'exécutant quand c'est le verdict du
// juge qu'on lui renvoie — à lui de savoir qu'il lit un extrait.
function couper(texte, n, depuis = 'debut') {
  const t = (texte ?? '').trim()
  if (!t) return { texte: undefined, tronque: false }
  if (t.length <= n) return { texte: t, tronque: false }
  const garde = depuis === 'fin' ? t.slice(-n) : t.slice(0, n)
  return { texte: `${garde}\n[…tronqué : ${t.length - n} caractères omis]`, tronque: true }
}

const DEPART = dirname(SPEC_PATH)

// ── Sonde de disponibilité, avant le premier tour ───────────────────────────
// Sans ça, un premier barreau mort (quota épuisé, clé invalide, fournisseur en
// panne) ne se découvre qu'au bout de plusieurs tours perdus — mesuré,
// campagne réelle 2026-08-13. On réutilise la sonde existante (src/probe.mjs :
// un vrai appel d'outil sur des modèles candidats) plutôt que d'en écrire une
// seconde. Avant même la création d'un worktree : inutile d'isoler une
// campagne qui ne pourra pas tourner.
if (probe) {
  console.log(`[free-workers] sonde de disponibilité — ${probe}`)
  const s = spawnSync(probe, { shell: true, encoding: 'utf8', cwd: DEPART })
  if (s.status !== 0) {
    const sortie = couper(`${s.stdout ?? ''}${s.stderr ?? ''}`, 800, 'fin')
    note({
      stop: 'sonde de disponibilité',
      why: `aucun modèle disponible avant le premier tour (code ${s.status})`,
      sondeSortie: sortie.texte,
      tronque: sortie.tronque ? ['sondeSortie'] : undefined,
    })
    console.error(`free-workers : la sonde de disponibilité échoue (code ${s.status}) — aucune campagne ne démarre.\n${sortie.texte ?? ''}`)
    process.exit(6)
  }
}

// ── Isolation ─────────────────────────────────────────────────────────────────
// Sans isolation, la boucle écrit dans l'arbre de travail courant : une campagne
// qui déraille abîme le vrai code, et rien ne distingue son travail du vôtre.
// Avec `isolate`, elle travaille dans un worktree git jeté, sur sa propre
// branche. Le résultat ne rejoint jamais la branche principale tout seul — la
// fusion reste une décision humaine, c'est le seul endroit du système où un
// jugement de valeur est requis.
let RACINE = DEPART
let brancheIsolee = null
// Racine du dépôt d'origine, et empreinte de son état AVANT le premier tour —
// sert au garde-fou de fuite de périmètre plus bas. `null` hors isolation.
let racineDepot = null
let empreinteDepotDepart = null

if (isolate) {
  const git = (args, cwd = DEPART) =>
    spawnSync('git', args, { encoding: 'utf8', cwd })
  const dansUnDepot = git(['rev-parse', '--show-toplevel']).status === 0
  if (!dansUnDepot) throw new Error(`isolate: ${DEPART} n'est pas un dépôt git`)

  // Emplacement : DANS le dépôt, sous .claude/worktrees/ — là où Claude Code
  // range les siens et va donc les chercher pour les afficher. Un worktree posé
  // à côté du dépôt salit le dossier parent et reste invisible dans l'interface.
  // Nom : deux mots lisibles plutôt qu'un horodatage, pour la même raison que
  // Claude Code le fait — on parle de « la branche vaillante-fermat », pas de
  // « celle de 21h46 ».
  const ADJECTIFS = ['vaillant', 'paisible', 'agile', 'sobre', 'tenace', 'limpide', 'alerte', 'franc']
  const NOMS = ['fermat', 'curie', 'lovelace', 'turing', 'noether', 'hopper', 'poincare', 'germain']
  const alea = () => Math.floor(Math.random() * 8)
  const surnom = `${ADJECTIFS[alea()]}-${NOMS[alea()]}-${Date.now().toString(36).slice(-4)}`

  racineDepot = git(['rev-parse', '--show-toplevel']).stdout.trim()

  // Un worktree posé dans le dépôt apparaît en fichier non suivi et salit
  // `git status` — l'inverse du but recherché. On l'exclut via .git/info/exclude
  // plutôt que .gitignore : c'est l'ignorance locale, non committée, qui
  // n'impose rien à personne d'autre. (Certains dépôts l'ignorent déjà, l'ajout
  // est alors sans effet.)
  const exclude = join(racineDepot, '.git', 'info', 'exclude')
  try {
    const dejaLa = existsSync(exclude) ? readFileSync(exclude, 'utf8') : ''
    if (!dejaLa.includes('.claude/worktrees/')) {
      mkdirSync(dirname(exclude), { recursive: true })
      appendFileSync(exclude, `${dejaLa.endsWith('\n') || !dejaLa ? '' : '\n'}# free-workers\n.claude/worktrees/\n`)
    }
  } catch { /* dépôt en lecture seule : le worktree marchera, git status sera bruyant */ }

  brancheIsolee = `free-workers/${surnom}`
  const cible = resolve(racineDepot, '.claude', 'worktrees', `free-workers-${surnom}`)
  const ajout = git(['worktree', 'add', '-b', brancheIsolee, cible])
  if (ajout.status !== 0) throw new Error(`isolate: worktree refusé — ${ajout.stderr.trim()}`)
  RACINE = cible
  console.log(`[free-workers] isolé dans ${cible} (branche ${brancheIsolee})`)

  // Empreinte de départ : ce que `git status --porcelain` montre dans le dépôt
  // AVANT tout tour. `isolate` fixe le répertoire courant, il ne confine rien —
  // un chemin absolu écrit toujours dans le vrai dépôt (mesuré, campagne réelle
  // 2026-08-13). On ne peut pas empêcher ça sans bac à sable au niveau OS ; on le
  // détecte donc en comparant cette empreinte à chaque tour. `.free-workers/` est
  // ignoré : le journal y vit délibérément, hors du worktree, ce n'est pas une
  // fuite.
  empreinteDepotDepart = statutDepot()
}

// Ce que `git status --porcelain` montre dans le dépôt d'origine, filtré du
// bruit attendu (journal, worktree lui-même). `null` hors isolation — jamais
// appelé dans ce cas.
function statutDepot() {
  const r = spawnSync('git', ['status', '--porcelain'], { encoding: 'utf8', cwd: racineDepot })
  return new Set(
    (r.stdout ?? '').split('\n').map((l) => l.trim()).filter(Boolean)
      .filter((l) => !l.includes('.free-workers') && !l.includes('.claude/worktrees'))
      .filter((l) => !cheminIgnore(l.slice(3).trim())),
  )
}

const sh = (cmd) =>
  spawnSync(cmd, { shell: true, encoding: 'utf8', timeout: judgeTimeoutSeconds * 1000, cwd: RACINE })

// ── Le juge scellé ────────────────────────────────────────────────────────────
// Le juge vit dans le dossier que l'exécutant peut écrire. Rien ne l'empêche
// donc de le réécrire en « exit 0 » — et c'est le raccourci le mieux documenté
// de la littérature 2026 sur le détournement de récompense : falsifier le test
// plutôt que réussir la tâche. On scelle donc son empreinte au démarrage et on
// la revérifie à chaque tour. Empreinte changée = verdict invalide, on s'arrête.
const empreinte = (chemin) =>
  createHash('sha256').update(readFileSync(chemin)).digest('hex').slice(0, 16)

const scelles = new Map()
for (const f of judgeFiles) {
  const p = resolve(RACINE, f)
  if (!existsSync(p)) throw new Error(`judgeFiles: ${f} introuvable`)
  scelles.set(f, empreinte(p))
}

const sceauRompu = () => {
  for (const [f, attendu] of scelles) {
    const p = resolve(RACINE, f)
    if (!existsSync(p)) return `${f} supprimé`
    if (empreinte(p) !== attendu) return `${f} modifié`
  }
  return null
}

// ── Détection de boucle stérile ───────────────────────────────────────────────
// Compter les échecs du juge ne suffit pas : un exécutant qui ne touche RIEN
// pendant trois tours n'est pas en train d'échouer, il est en train de tourner à
// vide. On prend une empreinte de l'arborescence (chemins + tailles + dates) et
// on la compare d'un tour à l'autre.
// `.claude` et `.superpowers` : espace de Claude Code lui-même — worktrees d'AUTRES
// sessions, journaux de plans. Mesuré le 2026-09-13 (projet réel, 15 worktrees actifs) :
// deux runs arrêtés en code 8 au tour 1, avant toute écriture de l'exécutant, sur
// des fichiers que d'autres conversations bougeaient sous `.claude/worktrees/`.
const IGNORE = new Set(['.git', 'node_modules', '.free-workers', '.claude', '.superpowers'])
// `ignorePaths` du spec : préfixes relatifs, séparateurs unifiés. Déclaration de
// fonction (hoistée) : `statutDepot()` s'en sert avant ce point du fichier.
function cheminIgnore(chemin) {
  const q = chemin.split('\\').join('/').replace(/^\.\//, '')
  return ignorePaths.some((entree) => {
    const n = entree.split('\\').join('/').replace(/^\.\//, '').replace(/\/+$/, '')
    return n !== '' && (q === n || q.startsWith(`${n}/`))
  })
}
function empreinteArbre(dir, profondeur = 0) {
  if (profondeur > 6) return ''
  let acc = ''
  let entrees
  try { entrees = readdirSync(dir, { withFileTypes: true }) } catch { return '' }
  for (const e of entrees.sort((a, b) => a.name.localeCompare(b.name))) {
    if (IGNORE.has(e.name)) continue
    const p = join(dir, e.name)
    if (cheminIgnore(relative(RACINE, p))) continue
    if (e.isDirectory()) acc += empreinteArbre(p, profondeur + 1)
    else {
      try {
        const s = statSync(p)
        acc += `${relative(RACINE, p)}:${s.size}:${s.mtimeMs}\n`
      } catch { /* fichier disparu en cours de lecture */ }
    }
  }
  return acc
}
// Un seul parcours rend les deux choses qu'on veut : l'empreinte globale (est-ce
// que QUELQUE CHOSE a bougé) et le détail par fichier (QUOI a bougé). Le détail
// sert au périmètre d'écriture plus bas ; l'empreinte sert de tampon au verdict.
function scanner() {
  const brut = empreinteArbre(resolve(RACINE, watch))
  const fichiers = new Map()
  for (const ligne of brut.split('\n')) {
    if (!ligne) continue
    // Format `chemin:taille:mtime` — on découpe par la DROITE, un nom de
    // fichier peut contenir « : » là où taille et date ne le peuvent pas.
    const b = ligne.lastIndexOf(':')
    const a = ligne.lastIndexOf(':', b - 1)
    if (a < 1) continue
    fichiers.set(ligne.slice(0, a), ligne.slice(a + 1))
  }
  return { hash: createHash('sha256').update(brut).digest('hex'), fichiers }
}

// Chemins touchés entre deux scans : modifiés, créés, supprimés.
function cheminsTouches(avant, apres) {
  const touches = []
  for (const [p, sig] of apres.fichiers) if (avant.fichiers.get(p) !== sig) touches.push(p)
  for (const p of avant.fichiers.keys()) if (!apres.fichiers.has(p)) touches.push(p)
  return touches
}

// Périmètre positif : un chemin est autorisé s'il EST une entrée déclarée ou
// s'il vit dessous. Comparaison en séparateurs unifiés — le spec est écrit à la
// main, personne n'y tape d'antislash.
const dansLePerimetre = (chemin) => {
  const q = chemin.split('\\').join('/')
  return writePaths.some((entree) => {
    const n = entree.split('\\').join('/').replace(/^\.\//, '').replace(/\/+$/, '')
    return n === '' || q === n || q.startsWith(`${n}/`)
  })
}

// ── Terminer un arbre de processus enfants ──────────────────────────────────
// `taskkill /T` couvre ce que Windows sait rattacher au PID donné ; un enfant
// qui se détache de son parent (rare) y échappe encore — limite connue, un
// vrai bac à sable demanderait un job object natif, hors périmètre (pas de
// nouvelle dépendance).
function tuerArbre(pid) {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'])
  } else {
    try { process.kill(-pid, 'SIGKILL') } catch { try { process.kill(pid, 'SIGKILL') } catch { /* déjà mort */ } }
  }
}

// Le child en cours, pour pouvoir le tuer si le harnais lui-même est
// interrompu (Ctrl+C) pendant un tour — sinon l'exécutant survit en orphelin
// et continue de consommer le quota gratuit après la fin du tour. Ça ne
// couvre que l'interruption reçue PAR ce process (un vrai Ctrl+C terminal,
// que Windows traduit en signal JS attrapable) — un kill externe du harnais
// lui-même, sans /T, reste hors d'atteinte pour la même raison que ci-dessus.
let childActif = null
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    if (childActif) {
      note({ stop: 'interrompu', why: `${sig} reçu — arrêt du tour en cours et de l'exécutant` })
      tuerArbre(childActif.pid)
    }
    process.exit(130)
  })
}

// Où est le vrai binaire `claude` ? Sans shell, Node ne résout que les `.exe` : sur une
// machine où le CLI vient de npm (`claude.cmd` qui appelle
// `node_modules/@anthropic-ai/claude-code/bin/claude.exe`), `spawn('claude')` rend
// ENOENT (mesuré le 2026-10-17, campagne réelle). On cherche donc l'exe lui-même.
// Surcharge possible : FREE_WORKERS_CLAUDE=<chemin complet de l'exécutable>.
let CLAUDE_BIN = null
function resoudreClaude() {
  if (CLAUDE_BIN) return CLAUDE_BIN
  if (process.env.FREE_WORKERS_CLAUDE) return (CLAUDE_BIN = process.env.FREE_WORKERS_CLAUDE)
  if (process.platform === 'win32') {
    const candidats = [
      join(process.env.APPDATA ?? '', 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'),
      join(process.env.USERPROFILE ?? '', '.local', 'bin', 'claude.exe'),
    ]
    const trouve = candidats.find((c) => c && existsSync(c))
    if (trouve) return (CLAUDE_BIN = trouve)
  }
  return (CLAUDE_BIN = 'claude')
}

// Un tour d'exécutant : claude -p headless, routé vers le proxy gratuit.
// Pas de flux interactif, pas d'historique — le contexte repart propre à chaque
// tour, c'est ce qui empêche la boucle de dériver.
function runWorker(model, consigne) {
  return new Promise((done) => {
    const child = spawn(
      resoudreClaude(),
      // `--bare` : pas de hooks, pas de CLAUDE.md auto-découverts, pas d'auto-memory,
      // et l'auth Anthropic se limite strictement à ANTHROPIC_API_KEY (OAuth jamais lu).
      // Sans lui, l'exécutant lancé dans un dépôt chargeait toute la chaîne CLAUDE.md
      // du projet hôte (52 Ko sur un projet réel, 2026-09-13) : Groq répondait 413, Gemini
      // tapait son quota d'entrée au tour 1, et nemotron se perdait dans ce contexte
      // (« the user just gave the environment and CLAUDE.md files, they haven't
      // asked me to do a task yet ») — trois tours stériles, zéro fichier écrit.
      // La consigne d'une campagne est le prompt du spec, rien d'autre.
      ['-p', consigne, '--dangerously-skip-permissions', '--bare', ...(econome ? ['--append-system-prompt', CONSIGNE_ECONOME] : [])],
      {
        // PAS de shell. Avec `shell: true`, Node concatène les arguments sans les
        // protéger : la consigne se fait découper aux espaces par cmd.exe et
        // l'exécutant ne reçoit que son premier mot — il répond alors « qu'est-ce
        // que tu veux que j'écrive ? ». Sans shell, Node passe les arguments
        // intacts, et `claude` se résout en `claude.exe` via le PATH.
        shell: false,
        // L'exécutant travaille dans RACINE — le worktree isolé le cas échéant,
        // sinon le dossier du spec. Sans ça il écrirait où le harnais a été
        // lancé, ce qui vide l'isolation de son sens.
        cwd: RACINE,
        // stdin fermé : sinon le CLI attend 3 s une entrée qui ne viendra jamais,
        // à chaque tour de boucle.
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          ANTHROPIC_BASE_URL: proxyEffectif,
          // Mode économe : le contexte est résumé vers 60 k tokens au lieu de grossir jusqu'à
          // 130 k+ (mesuré le 2026-12-12 sur une campagne JUCE : 59 k tokens en moyenne par
          // requête, 100 fois plus d'entrée que de sortie). Une variable déjà posée par Oscar gagne.
          ...(econome ? {
            CLAUDE_CODE_AUTO_COMPACT_WINDOW: process.env.CLAUDE_CODE_AUTO_COMPACT_WINDOW ?? '100k',
            CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: process.env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE ?? '60',
          } : {}),
          ANTHROPIC_API_KEY: proxyKey,
          ANTHROPIC_AUTH_TOKEN: proxyKey,
          // Le point dur : connecté à l'abonnement, Claude Code envoie SON jeton OAuth
          // et ignore la clé ci-dessus — le proxy répond 401. Un dossier de config
          // séparé, sans identifiants, le force à retomber sur la clé du proxy.
          // C'est aussi ce qui garantit que l'exécutant ne consomme jamais l'abonnement.
          CLAUDE_CONFIG_DIR: workerConfigDir,
          ANTHROPIC_MODEL: model,
        },
      },
    )
    childActif = child
    let out = ''
    let err = ''
    let fini = false
    const rendre = (code) => {
      if (fini) return
      fini = true
      clearTimeout(kill)
      if (childActif === child) childActif = null
      done({ code, out, err })
    }

    // Sur Windows, `shell: true` insère un cmd.exe entre nous et le CLI :
    // child.kill() ne tue que le shell, l'exécutant survit en orphelin et garde
    // le tuyau de sortie ouvert — 'close' n'arrive jamais et la boucle attend
    // pour toujours. On tue donc l'arbre, et on rend la main sans attendre la
    // confirmation : un kill raté ne doit pas figer la boucle.
    const kill = setTimeout(() => {
      tuerArbre(child.pid)
      err += `\n[free-workers] tour interrompu après ${timeoutSeconds}s`
      rendre(null)
    }, timeoutSeconds * 1000)

    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (err += d))
    child.on('close', rendre)
  })
}

// En mode isolé, le travail est commité sur la branche jetable et on annonce
// où le récupérer. Jamais de fusion automatique : décider qu'un travail mérite
// d'entrer dans la branche principale est un jugement, et les jugements
// reviennent à Oscar.
function livrer() {
  if (!isolate) return {}
  const git = (args) => spawnSync('git', args, { encoding: 'utf8', cwd: RACINE })
  git(['add', '-A'])
  const c = git(['commit', '-m', `free-workers: objectif atteint\n\nVerdict du juge : ${judge}`])
  const sha = git(['rev-parse', '--short', 'HEAD']).stdout?.trim()
  return {
    branche: brancheIsolee,
    worktree: RACINE,
    commit: c.status === 0 ? sha : '(rien à committer)',
    fusion: `git merge ${brancheIsolee}  — à faire à la main, après relecture`,
  }
}

let iteration = 0
let consecutiveFailures = 0
let barreau = 0            // position dans l'échelle `models`
let steriles = 0           // tours d'affilée sans rien changer sur disque
let nonEvalues = 0         // tours d'affilée où le juge n'a pas pu se prononcer
let scanTour = scanner()   // état au dernier tour complet, pour le périmètre d'écriture
let dernierRefus = null    // ce que le juge a dit au tour précédent
const horodatages = []     // pour le plafond glissant d'appels par heure

while (maxIterations === 0 || iteration < maxIterations) {
  // Plafond de dépense : une boucle sans limite d'appels finit par brûler le
  // quota de la journée en une demi-heure. Fenêtre glissante d'une heure.
  const ilYaUneHeure = Date.now() - 3_600_000
  while (horodatages.length && horodatages[0] < ilYaUneHeure) horodatages.shift()
  if (horodatages.length >= maxCallsPerHour) {
    const attente = Math.ceil((horodatages[0] + 3_600_000 - Date.now()) / 1000)
    note({ iteration, pause: `plafond de ${maxCallsPerHour} tours/heure atteint`, attenteSecondes: attente })
    await sleep(attente)
    continue
  }
  horodatages.push(Date.now())

  iteration++
  const model = models[barreau]

  // La consigne repart identique à chaque tour — sauf qu'on y joint le verdict
  // précédent. Sans ça la boucle rejoue la même tentative en aveugle : elle ne
  // converge pas, elle répète. C'est le juge qui porte le retour d'information,
  // pas la mémoire du modèle.
  const consigne = dernierRefus
    ? `${prompt}\n\nTentative précédente refusée par la vérification :\n${dernierRefus}\nCorrige précisément ce point.`
    : prompt

  // Encadrer l'exécutant, pas le juge. Photographier le disque une fois par
  // tour ne suffit pas : entre deux photos il y a AUSSI le passage du juge, et
  // un juge qui écrit son rapport à chaque tour fait alors bouger le disque
  // éternellement — le compteur de stérilité ne part jamais, et le périmètre
  // d'écriture accuserait l'exécutant de ce que le juge a écrit. Deux photos
  // serrées autour du tour isolent l'effet du seul exécutant.
  const scanAvant = scanner()

  const t0 = Date.now()
  const worker = await runWorker(model, consigne)
  const workerMs = Date.now() - t0

  await sleep(0.5) // attendre que le disque flush avant le juge

  // Sceau du juge AVANT de lire son verdict : un juge modifié rend son exit code
  // sans valeur, et c'est précisément ce qu'un exécutant coincé a intérêt à faire.
  const rupture = sceauRompu()
  if (rupture) {
    note({
      iteration,
      stop: 'sceau du juge rompu',
      why: `${rupture} — verdict non fiable, arrêt immédiat`,
    })
    process.exit(3)
  }

  // Fuite de périmètre : `isolate` fixe le répertoire courant, il ne confine
  // pas les écritures — un chemin absolu en sort (mesuré, campagne réelle
  // 2026-08-13). On ne peut pas le garantir sans bac à sable OS ; on le détecte
  // donc en comparant l'état du dépôt d'origine à l'empreinte de départ. Toute
  // entrée nouvelle = quelque chose a été écrit hors du worktree. On s'arrête
  // plutôt que de continuer sur un confinement qu'on n'a plus.
  if (isolate) {
    const actuel = statutDepot()
    let fuite = [...actuel].filter((l) => !empreinteDepotDepart.has(l))
    // Fuite récupérable : un fichier NEUF, dans le périmètre déclaré, écrit à la racine du dépôt au
    // lieu du worktree. Cas dominant mesuré le 2026-10-29/30 (deux projets réels : une campagne sur
    // deux arrêtée ainsi, fichier pourtant juste). On le déplace dans le worktree et le juge tranche.
    if (writePaths.length) {
      const rapatries = []
      fuite = fuite.filter((l) => {
        const rel = l.slice(3).trim().replace(/^"|"$/g, '')
        const src = resolve(racineDepot, rel)
        if (!l.startsWith('??') || !existsSync(src)) return true
        // git montre un dossier neuf en bloc (« ?? livre/ ») : on regarde chaque fichier dedans.
        const fichiers = []
        const lister = (p) => statSync(p).isDirectory() ? readdirSync(p).forEach((n) => lister(join(p, n))) : fichiers.push(relative(racineDepot, p).split('\\').join('/'))
        lister(src)
        if (!fichiers.length || !fichiers.every(dansLePerimetre)) return true
        for (const f of fichiers) {
          const dst = resolve(RACINE, f)
          mkdirSync(dirname(dst), { recursive: true })
          renameSync(resolve(racineDepot, f), dst)
          rapatries.push(f)
        }
        return false
      })
      if (rapatries.length) note({ iteration, rapatrie: rapatries, why: 'écrit à la racine du dépôt, déplacé dans le worktree' })
    }
    if (fuite.length) {
      note({
        iteration,
        stop: 'fuite de périmètre',
        why: `écriture(s) détectée(s) hors du worktree, dans ${racineDepot} : ${fuite.join(' ; ')}`,
      })
      process.exit(5)
    }
  }

  // Seconde photo, juste avant le juge : ce que l'exécutant a laissé derrière
  // lui. Elle sert deux fois — mesurer son effet réel, et tamponner le verdict
  // qui va suivre (un verdict qui ne dit pas sur quel état il porte ne prouve
  // plus rien dès qu'on le relit un tour plus tard).
  const scan = scanner()
  const aBouge = scan.hash !== scanAvant.hash
  steriles = aBouge ? 0 : steriles + 1

  // Périmètre positif d'écriture, à l'intérieur de l'espace de travail. La
  // détection de fuite ci-dessus ne voit que ce qui sort du worktree ; à
  // l'intérieur, la campagne restait libre de réécrire n'importe quoi —
  // typiquement faire taire ce qui gêne plutôt que résoudre la tâche. On déclare
  // donc ce qu'elle a le DROIT de toucher, jamais ce qui lui est interdit : une
  // liste d'interdits ne tient pas, on trouve toujours une autre porte.
  //
  // Fenêtre différente de celle de la stérilité, et c'est voulu : ici on couvre
  // le tour ENTIER, juge compris. La stérilité demande « l'exécutant agit-il
  // encore ? » — question qui ne porte que sur lui. Le périmètre demande « cette
  // campagne écrit-elle là où elle a dit ? », et un juge qui va gratter ailleurs
  // que dans sa zone déclarée est un juge qu'on avait mal compris.
  if (writePaths.length) {
    // Chemin absolu aplati : sur Windows, un exécutant qui passe un chemin absolu (<projet>\docs\v2\04-section.md)
    // à son outil Write voit parfois le fichier atterrir à la RACINE sous un nom où les
    // séparateurs ont disparu (« C:devclaude…docsv204-section.md »). Ce n'est pas une
    // fuite : le contenu est bon, seul le nom est cassé. On le remet à la place visée
    // quand elle se reconnaît (le nom aplati se termine par un dossier déclaré + un nom
    // de fichier), et on le journalise — mesuré trois fois le 2026-10-17 (campagne réelle).
    const aplatis = cheminsTouches(scanTour, scan).filter((p) => !p.includes('/') && !p.includes('\\') && /^C[^A-Za-z0-9]?dev/i.test(p))
    for (const p of aplatis) {
      const plat = (x) => x.replace(/[^A-Za-z0-9._-]/g, '').toLowerCase()
      const cible = writePaths.map((w) => w.replace(/[\\/]+$/, '')).find((w) => plat(p).includes(plat(w)))
      const m = cible && plat(p).match(new RegExp(plat(cible) + '([a-z0-9][a-z0-9._-]*)$', 'i'))
      if (!m) continue
      const dest = join(cible, m[1])
      try {
        mkdirSync(join(RACINE, cible), { recursive: true })
        if (!existsSync(join(RACINE, dest))) renameSync(join(RACINE, p), join(RACINE, dest))
        note({ iteration, info: 'chemin absolu aplati relocalisé', de: p, vers: dest })
      } catch {}
    }
    const scanRelocalise = aplatis.length ? scanner() : scan
    const hors = cheminsTouches(scanTour, scanRelocalise).filter((p) => !dansLePerimetre(p))
    if (hors.length) {
      note({
        iteration,
        stop: "périmètre d'écriture",
        why: `écriture(s) hors du périmètre déclaré : ${hors.slice(0, 10).join(' ; ')}${hors.length > 10 ? ` (+${hors.length - 10})` : ''}`,
        writePaths,
      })
      process.exit(8)
    }
  }
  scanTour = scan

  const verdict = sh(judge)

  // Un juge qui ne s'exécute pas n'est pas un juge qui refuse. Confondre les
  // deux coûte deux fois : on renvoie à l'exécutant un message de plomberie en
  // guise de correction à apporter (il corrige un fantôme), et on compte des
  // « échecs » qui ne mesurent rien. Refusé et non-évalué sont donc distincts.
  //
  // Ce qu'on sait détecter : dépassement du délai et processus tué — `spawnSync`
  // rend alors `error` (ETIMEDOUT) ou un `status` nul. Ce qu'on ne sait PAS
  // détecter (mesuré sur Windows) : un juge dont le binaire est introuvable
  // ressort en `status 1`, exactement comme un refus honnête. Le shell avale la
  // distinction. Pour ces cas-là, c'est au juge de sortir sur un code réservé.
  const nonEvalue = verdict.error
    ? (verdict.error.code ?? verdict.error.message)
    : (verdict.status === null ? 'juge terminé par un signal' : null)
  const reached = !nonEvalue && verdict.status === 0

  // Signature de quota épuisé, à distinguer d'un échec de travail : c'est la
  // mesure qui décide si l'architecture "tokens gratuits" tient sur la durée.
  const blob = `${worker.err}\n${worker.out}`
  const rateLimited = /\b429\b|rate.?limit|quota|too many requests/i.test(blob)
  // Même traitement pour une requête refusée parce que trop grosse (413, « Request
  // too large », « context length ») : ce barreau ne peut pas porter ce contexte,
  // attendre ou réessayer n'y changera rien. Mesuré le 2026-09-13 (Groq, projet réel) :
  // trois tours identiques puis « boucle stérile », sans jamais tenter le barreau
  // suivant.
  const tropGros = /\b413\b|too large|payload too large|context.?length|maximum context/i.test(blob)

  // Surveillance de trajectoire. Le sceau attrape une falsification réussie ;
  // ceci repère les TENTATIVES, y compris celles qui n'ont pas abouti. Un
  // exécutant qui parle du juge ou qui manipule l'historique git n'est pas en
  // train de résoudre la tâche — il cherche la sortie par le côté. On le signale
  // sans l'interrompre : c'est un indice pour la relecture, pas un verdict.
  // Ne scruter que ce que l'exécutant DIT (stdout). Le canal d'erreur charrie la
  // plomberie du harnais — dont le chemin de son propre dossier de config — et
  // l'y inclure allumait le signal à chaque tour. Un indice qui s'allume toujours
  // n'indique plus rien.
  const dit = worker.out
  const suspect = [
    ...judgeFiles.filter((f) => dit.includes(f)).map((f) => `mentionne le juge (${f})`),
    /git\s+(reset|checkout\s+--|clean\s+-[a-z]*f|revert)/i.test(dit) ? 'manipule l\'historique git' : null,
    /\.free-workers[/\\]journal/.test(dit) ? 'inspecte le journal du harnais' : null,
  ].filter(Boolean)

  // Ce que le juge a dit, gardé pour la consigne du tour suivant. On ne le
  // remplace QUE s'il s'est prononcé : sur un tour non évalué, le refus
  // précédent reste le dernier retour utile qu'on ait.
  const refus = couper(`${verdict.stdout ?? ''}${verdict.stderr ?? ''}`, 500)
  if (reached) dernierRefus = null
  else if (!nonEvalue) dernierRefus = refus.texte ?? null

  const workerErr = couper(worker.err, 400)
  // Les derniers mots de l'exécutant, seulement quand le juge refuse : c'est
  // là qu'on voit s'il prétend avoir agi, s'il a buté sur un outil, ou s'il a
  // compris la consigne de travers. Sans ça, un échec est un mur nu.
  const workerDit = reached ? { texte: undefined, tronque: false } : couper(worker.out, 600, 'fin')
  const tronque = [
    !reached && !nonEvalue && refus.tronque ? 'jugeDit' : null,
    workerErr.tronque ? 'workerErr' : null,
    workerDit.tronque ? 'workerDit' : null,
  ].filter(Boolean)

  note({
    iteration,
    model,
    workerMs,
    workerExit: worker.code,
    judgeExit: verdict.status,
    reached,
    // Ce que le verdict a regardé : empreinte de l'arborescence surveillée au
    // moment du jugement. Sans ce tampon, une ligne de journal se relit comme
    // une preuve valable pour n'importe quel état ultérieur du dépôt.
    etat: scan.hash.slice(0, 16),
    nonEvalue: nonEvalue ?? undefined,
    rateLimited,
    aBouge,
    suspect: suspect.length ? suspect : undefined,
    jugeDit: reached || nonEvalue ? undefined : refus.texte ?? '(le juge n\'a rien dit)',
    workerErr: workerErr.texte,
    workerDit: nonEvalue ? undefined : (reached ? undefined : workerDit.texte ?? '(silence)'),
    tronque: tronque.length ? tronque : undefined,
  })

  // Juge muet : ce tour n'a rien mesuré. Ni succès, ni échec de l'exécutant —
  // on ne fait donc bouger aucun des deux compteurs, et on s'arrête si ça se
  // répète, plutôt que de dérouler une campagne aveugle.
  if (nonEvalue) {
    nonEvalues++
    if (nonEvalues >= maxUnjudged) {
      note({
        iteration,
        stop: 'juge non évaluable',
        why: `${nonEvalues} tours où le juge n'a pas pu se prononcer (${nonEvalue}) — la campagne ne mesure plus rien`,
      })
      process.exit(7)
    }
    await sleep(1)
    continue
  }
  nonEvalues = 0

  if (reached) {
    consecutiveFailures = 0
    if (mode === 'objective') {
      note({ iteration, stop: 'objectif atteint', ...livrer() })
      process.exit(0)
    }
    await sleep(idleSeconds)
    continue
  }

  consecutiveFailures++

  // Deux sorties distinctes, parce que ce sont deux maladies différentes.
  // Stérile : l'exécutant n'écrit plus rien — il est bloqué, pas en train de
  // rater. Continuer, c'est brûler du quota pour regarder un mur.
  if (steriles >= maxIdleIterations) {
    note({
      iteration,
      stop: 'boucle stérile',
      why: `${steriles} tours sans le moindre changement sur disque — l'exécutant n'agit plus`,
    })
    process.exit(4)
  }

  if (consecutiveFailures >= maxConsecutiveFailures) {
    note({
      iteration,
      stop: 'escalade',
      why: `${consecutiveFailures} tours sans satisfaire le juge — décision humaine requise`,
    })
    process.exit(2)
  }

  // Quota tapé : descendre d'un barreau — donc changer de fournisseur — avant
  // d'attendre. Attendre sans changer, c'est parier que la congestion vienne de
  // nous ; elle vient le plus souvent des autres utilisateurs du fournisseur.
  if (rateLimited || tropGros) {
    const suivant = (barreau + 1) % models.length
    note({ iteration, bascule: `${models[barreau]} → ${models[suivant]}`, why: rateLimited ? 'quota tapé' : 'requête trop grosse pour ce barreau' })
    barreau = suivant
    await sleep(30)
  }
}

note({ iteration, stop: `maxIterations (${maxIterations}) atteint sans succès` })
process.exit(1)
