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
import { readFileSync, appendFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const SPEC_PATH = resolve(process.argv[2] ?? '.free-workers.json')
const spec = JSON.parse(readFileSync(SPEC_PATH, 'utf8'))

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
} = spec

if (!prompt || !judge) throw new Error(`${SPEC_PATH}: "prompt" et "judge" sont requis`)

const LOG = resolve(dirname(SPEC_PATH), log)
const workerConfigDir = resolve(dirname(LOG), 'worker-config')
mkdirSync(dirname(LOG), { recursive: true })
mkdirSync(workerConfigDir, { recursive: true })

const sh = (cmd) => spawnSync(cmd, { shell: true, encoding: 'utf8', timeout: 120_000 })
const note = (row) => {
  const line = JSON.stringify({ at: new Date().toISOString(), ...row })
  appendFileSync(LOG, line + '\n')
  console.log(line)
}
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000))

// Un tour d'exécutant : claude -p headless, routé vers le proxy gratuit.
// Pas de flux interactif, pas d'historique — le contexte repart propre à chaque
// tour, c'est ce qui empêche la boucle de dériver.
function runWorker(model) {
  return new Promise((done) => {
    const child = spawn(
      'claude',
      ['-p', prompt, '--dangerously-skip-permissions'],
      {
        // PAS de shell. Avec `shell: true`, Node concatène les arguments sans les
        // protéger : la consigne se fait découper aux espaces par cmd.exe et
        // l'exécutant ne reçoit que son premier mot — il répond alors « qu'est-ce
        // que tu veux que j'écrive ? ». Sans shell, Node passe les arguments
        // intacts, et `claude` se résout en `claude.exe` via le PATH.
        shell: false,
        // stdin fermé : sinon le CLI attend 3 s une entrée qui ne viendra jamais,
        // à chaque tour de boucle.
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          ANTHROPIC_BASE_URL: proxy,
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
    let out = ''
    let err = ''
    let fini = false
    const rendre = (code) => {
      if (fini) return
      fini = true
      clearTimeout(kill)
      done({ code, out, err })
    }

    // Sur Windows, `shell: true` insère un cmd.exe entre nous et le CLI :
    // child.kill() ne tue que le shell, l'exécutant survit en orphelin et garde
    // le tuyau de sortie ouvert — 'close' n'arrive jamais et la boucle attend
    // pour toujours. On tue donc l'arbre, et on rend la main sans attendre la
    // confirmation : un kill raté ne doit pas figer la boucle.
    const kill = setTimeout(() => {
      if (process.platform === 'win32') {
        spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'])
      } else {
        try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') }
      }
      err += `\n[free-workers] tour interrompu après ${timeoutSeconds}s`
      rendre(null)
    }, timeoutSeconds * 1000)

    child.stdout.on('data', (d) => (out += d))
    child.stderr.on('data', (d) => (err += d))
    child.on('close', rendre)
  })
}

let iteration = 0
let consecutiveFailures = 0
let barreau = 0 // position dans l'échelle `models`

while (maxIterations === 0 || iteration < maxIterations) {
  iteration++
  const model = models[barreau]
  const t0 = Date.now()
  const worker = await runWorker(model)
  const workerMs = Date.now() - t0

  await sleep(0.5) // attendre que le disque flush avant le juge
  const verdict = sh(judge)
  const reached = verdict.status === 0

  // Signature de quota épuisé, à distinguer d'un échec de travail : c'est la
  // mesure qui décide si l'architecture "tokens gratuits" tient sur la durée.
  const blob = `${worker.err}\n${worker.out}`
  const rateLimited = /\b429\b|rate.?limit|quota|too many requests/i.test(blob)

  note({
    iteration,
    model,
    workerMs,
    workerExit: worker.code,
    judgeExit: verdict.status,
    reached,
    rateLimited,
    workerErr: worker.err.trim().slice(0, 400) || undefined,
    // Les derniers mots de l'exécutant, seulement quand le juge refuse : c'est
    // là qu'on voit s'il prétend avoir agi, s'il a buté sur un outil, ou s'il a
    // compris la consigne de travers. Sans ça, un échec est un mur nu.
    workerDit: reached ? undefined : worker.out.trim().slice(-600) || '(silence)',
  })

  if (reached) {
    consecutiveFailures = 0
    if (mode === 'objective') {
      note({ iteration, stop: 'objectif atteint' })
      process.exit(0)
    }
    await sleep(idleSeconds)
    continue
  }

  consecutiveFailures++
  if (consecutiveFailures >= maxConsecutiveFailures) {
    note({
      iteration,
      stop: 'escalade',
      why: `${consecutiveFailures} tours sans progrès — décision humaine requise`,
    })
    process.exit(2)
  }

  // Quota tapé : descendre d'un barreau — donc changer de fournisseur — avant
  // d'attendre. Attendre sans changer, c'est parier que la congestion vienne de
  // nous ; elle vient le plus souvent des autres utilisateurs du fournisseur.
  if (rateLimited) {
    const suivant = (barreau + 1) % models.length
    note({ iteration, bascule: `${models[barreau]} → ${models[suivant]}`, why: 'quota tapé' })
    barreau = suivant
    await sleep(30)
  }
}

note({ iteration, stop: `maxIterations (${maxIterations}) atteint sans succès` })
process.exit(1)
