#!/usr/bin/env node
// free-workers-orchestrate — un tick d'orchestration autonome.
//
// Doctrine : le CLI Claude orchestre, il n'exécute pas. Ici l'orchestrateur est
// `claude -p` sur opus, appelé LE MOINS POSSIBLE : seulement quand aucune campagne ne tourne
// et qu'une décision est due. Tout le reste est déterministe et ne coûte aucun token :
// surveiller la campagne en cours, rapatrier son résultat, journaliser, relancer.
//
// Déclenchement : une tâche planifiée appelle ce tick toutes les N minutes (voir README).
// État : tout vit sur disque dans le dépôt cible, dossier `.orchestrateur/`.
//
// Usage : free-workers-orchestrate [chemin du dépôt cible]   (défaut : dossier courant)
// Config : <cible>/.orchestrateur.json
//   { "mission": "texte lu par opus à chaque décision",
//     "fichiersMission": ["PROGRAMME.md", ...],   // lus et passés à opus (tronqués)
//     "writePaths": ["docs/"],                 // périmètre imposé aux campagnes
//     "modele": "opus", "maxDecisionsParJour": 24, "maxCaracteresContexte": 12000 }

import { spawn, spawnSync, execSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync, existsSync, appendFileSync, rmSync, openSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'

const ICI = dirname(fileURLToPath(import.meta.url))
const CIBLE = resolve(process.argv[2] ?? '.')
const CONF_PATH = join(CIBLE, '.orchestrateur.json')
const DIR = join(CIBLE, '.orchestrateur')
const JOURNAL = join(DIR, 'journal.jsonl')
const PID = join(DIR, 'campagne.pid')
const ETAT = join(DIR, 'ETAT.md')
const RUN_LOG = join(DIR, 'campagne.log')

// 0. Le dépôt cible est un clone dédié : sans pull, ce qu'Oscar change dans le dépôt vivant
// (mission, programme, notes) n'arrive jamais ici, l'empreinte ne bouge pas et la mission reste
// « fini » pour toujours (constaté le 2026-10-28 : dix jours de ticks à vide, clone en retard de
// 3 commits). Le pull passe AVANT la lecture de la config, sinon opus décide sur l'ancienne mission.
// Rebase et pas ff-only : le tick commite lui-même sa config de campagne dans le clone, et un
// ff-only refusait alors tout pull dès qu'Oscar poussait (2026-10-29 : clone 1 en avance, 13 en retard).
const pull = spawnSync('git', ['pull', '--rebase', '-q'], { cwd: CIBLE, encoding: 'utf8' })
if (pull.status !== 0) spawnSync('git', ['rebase', '--abort'], { cwd: CIBLE })

if (!existsSync(CONF_PATH)) {
  console.error(`orchestrate : ${CONF_PATH} introuvable.\n\nExemple :\n` + JSON.stringify({
    mission: 'Consolider la théorie du projet, un fichier par campagne.',
    fichiersMission: ['docs/PROGRAMME.md'],
    writePaths: ['docs/'],
    modele: 'opus', maxDecisionsParJour: 24,
  }, null, 2))
  process.exit(64)
}
const conf = Object.assign({ modele: 'opus', maxDecisionsParJour: 24, maxCaracteresContexte: 12000, fichiersMission: [], writePaths: [] },
  JSON.parse(readFileSync(CONF_PATH, 'utf8')))
mkdirSync(DIR, { recursive: true })

const note = (o) => { const l = { at: new Date().toISOString(), ...o }; appendFileSync(JOURNAL, JSON.stringify(l) + '\n'); console.log(JSON.stringify(l)) }
const journal = () => existsSync(JOURNAL) ? readFileSync(JOURNAL, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
if (pull.status !== 0) note({ tick: 'pull impossible', detail: (pull.stderr || pull.stdout || '').slice(0, 200) })
const vivant = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }

// 1. Une campagne tourne ? Alors rien à décider : zéro token, on sort.
if (existsSync(PID)) {
  const pid = Number(readFileSync(PID, 'utf8'))
  if (vivant(pid)) { note({ tick: 'campagne en cours', pid }); process.exit(0) }
  rmSync(PID)
  rapatrier()
}

// 1 bis. Mission déjà déclarée « fini » et rien n'a changé depuis (config + fichiers de mission) :
// on n'appelle pas opus pour l'entendre le redire — un tick toutes les 10 min ferait 144 appels
// par jour pour rien. Le hash change dès qu'Oscar touche la mission ou le programme.
const empreinteMission = createHash('sha1').update(readFileSync(CONF_PATH, 'utf8') + conf.fichiersMission.map((f) => { try { return readFileSync(join(CIBLE, f), 'utf8') } catch { return '' } }).join('\n')).digest('hex').slice(0, 12)
const derniereDecision = journal().filter((l) => l.tick === 'décision').at(-1)
// Le proxy gratuit (fcc-server) ne démarre pas avec la machine : éteint, toute campagne meurt à la
// sonde et opus répond « fini » (2026-10-28). Le tick le rallume, et un « fini » posé pendant la
// panne ne bloque plus une fois le proxy revenu.
const SONDE = conf.probe ?? 'node scripts/sonde-proxy.mjs'
// Une sonde qui ne rend pas la main (modèle muet) a tenu le tick 5 à 11 min : elle est coupée.
const proxyOk = () => spawnSync(SONDE, { cwd: CIBLE, shell: true, timeout: 60000 }).status === 0
// Mission finie et aucune panne à rattraper : on sort avant la sonde, qui coûte une requête
// gratuite par tick pour rien.
const dejaFini = derniereDecision?.decision === 'fini' && derniereDecision.empreinteMission === empreinteMission
const arretSurSonde = journal().filter((l) => l.tick === 'campagne terminée').at(-1)?.stop === 'sonde de disponibilité'
const sortirFini = () => { note({ tick: 'mission accomplie, en attente d\'une nouvelle mission', empreinteMission }); process.exit(0) }
if (dejaFini && !arretSurSonde) sortirFini()
let proxyRepond = proxyOk()
if (!proxyRepond && process.platform === 'win32') {
  // Par sa propre tâche planifiée : un process lancé d'ici meurt avec la tâche du tick (constaté
  // le 2026-10-29). Tâche absente → scripts/register-fcc-server.ps1.
  if (spawnSync('schtasks', ['/Run', '/TN', 'FccServer'], { stdio: 'ignore' }).status === 0) {
    note({ tick: 'proxy éteint, fcc-server relancé' })
    await new Promise((r) => setTimeout(r, 15000))
    proxyRepond = proxyOk()
  }
}
// Ici, « fini » a été posé pendant une panne : il ne bloque plus si le proxy est revenu.
if (dejaFini && !proxyRepond) sortirFini()

// 2. Plafond journalier de décisions (chaque décision = un appel opus).
const aujourdhui = new Date().toISOString().slice(0, 10)
const decisionsDuJour = journal().filter((l) => l.tick === 'décision' && l.at.startsWith(aujourdhui)).length
if (decisionsDuJour >= conf.maxDecisionsParJour) { note({ tick: 'plafond journalier atteint', decisionsDuJour }); process.exit(0) }

// 3. Décision : opus lit l'état et rend la prochaine campagne (ou « fini »).
const contexte = construireContexte()
writeFileSync(ETAT, contexte)
const consigne = `Tu es l'orchestrateur d'un programme autonome (projet dans ${CIBLE}). Tu ne fais RIEN toi-même : tu décides de la PROCHAINE campagne free-workers, exécutée par un petit modèle gratuit avec un juge shell. Lis l'état ci-dessous, puis réponds UNIQUEMENT par un bloc JSON (rien avant, rien après) de cette forme :
{"decision":"campagne","titre":"<5 mots>","pourquoi":"<1 phrase>","spec":{"prompt":"<consigne pour le petit modèle : UNE action, un fichier neuf, chemin relatif, critères mesurables>","judge":"node .orchestrateur/juge.mjs","judgeFiles":[".orchestrateur/juge.mjs"],"writePaths":${conf.writePaths.length ? JSON.stringify(conf.writePaths) : '["<chemins relatifs exacts des seuls fichiers que la campagne a le droit d\'écrire>"]'},"mode":"objective","maxIterations":12,"maxConsecutiveFailures":12,"maxIdleIterations":3,"isolate":true,"timeoutSeconds":900},"juge":"<contenu complet de juge.mjs : Node stdlib, relit le disque, exit 0 seulement si l'objectif est atteint, imprime ce qui manque sinon>"}
ou {"decision":"fini","pourquoi":"<1 phrase>"} si la mission est accomplie ou bloquée par une question humaine.
Le temps ne compte pas, la qualité oui (consigne d'Oscar) : préfère une campagne qui RELIT et AMÉLIORE un fichier déjà produit (le juge compare l'ancien et le nouveau : plus de citations exactes, moins d'affirmations sans source, une objection traitée de plus) à une nouvelle production ; donne aux campagnes jusqu'à 30 tours ; un juge exigeant vaut mieux qu'un juge pressé.
Règles : une campagne = un objectif petit (un fichier, 1500 à 4000 caractères) que le juge peut vérifier mécaniquement ; le juge normalise le texte avant de comparer (String.prototype.normalize('NFC'), casse ignorée, apostrophes et espaces insécables unifiés) et accepte un titre dès que le mot-clé y figure, sinon il refuse pour un accent ce que le modèle a bien écrit ; le juge imprime ce qui manque en termes que le petit modèle peut corriger ; le petit modèle ne sait pas éditer un gros fichier, il sait créer un fichier neuf ; le juge ne croit jamais une déclaration ; ne répète pas une campagne déjà réussie ; si la dernière a échoué, change l'angle (plus petit, plus précis) ; pas d'emojis.

=== ÉTAT ===
${contexte}`

const t0 = Date.now()
// Pas de `--bare` ici : en bare, le CLI n'utilise que ANTHROPIC_API_KEY et ignore l'abonnement
// (OAuth) — l'orchestrateur tourne sur l'abonnement d'Oscar, pas sur une clé. Il lit donc la
// chaîne CLAUDE.md du dépôt cible : garder ces fichiers courts dans un dépôt orchestré.
// Le CLI charge la chaîne CLAUDE.md du dossier courant et de ses parents : lancé dans le dépôt
// cible, opus relisait ~480 k tokens de cache par décision (mesuré le 2026-10-18). L'état est
// inliné dans la consigne, opus n'a rien à lire sur disque : on l'appelle depuis un dossier
// neutre hors de tout dépôt, il ne reste que le CLAUDE.md global de l'utilisateur.
const NEUTRE = join(tmpdir(), 'free-workers-orchestrate')
mkdirSync(NEUTRE, { recursive: true })
const r = spawnSync(resoudreClaude(), ['-p', consigne, '--model', conf.modele, '--output-format', 'json', '--dangerously-skip-permissions'],
  { cwd: NEUTRE, encoding: 'utf8', timeout: 300000, maxBuffer: 20 * 1024 * 1024, windowsHide: true })
let sortie, usage = null, isError = false
try { const j = JSON.parse(r.stdout); sortie = j.result ?? ''; usage = j.usage ?? null; isError = !!j.is_error; if (usage) usage = { in: usage.input_tokens, cache_read: usage.cache_read_input_tokens, cache_write: usage.cache_creation_input_tokens, out: usage.output_tokens, cost_usd: j.total_cost_usd } } catch { sortie = r.stdout ?? '' }
if (r.status !== 0 || isError) { note({ tick: 'décision', erreur: (sortie || r.stderr || '').slice(0, 500), usage, dureeMs: Date.now() - t0 }); process.exit(1) }
const bloc = sortie.match(/\{[\s\S]*\}/)
let decision
try { decision = JSON.parse(bloc[0]) } catch { note({ tick: 'décision', erreur: 'JSON illisible', extrait: sortie.slice(0, 300), usage }); process.exit(1) }
note({ tick: 'décision', decision: decision.decision, titre: decision.titre, pourquoi: decision.pourquoi, usage, dureeMs: Date.now() - t0, empreinteMission })

if (decision.decision !== 'campagne') process.exit(0)

// 4. Écrire le juge et le spec, lancer free-workers détaché, retenir son pid. Fin du tick.
// Le juge et le spec sont COMMITÉS avant le lancement : en `isolate`, free-workers travaille dans
// un worktree créé depuis HEAD, donc un juge non suivi par git n'y existe pas (mesuré le 2026-10-18,
// « judgeFiles: … introuvable »). D'où un chemin suivi, pas le dossier .orchestrateur/ ignoré.
// `horsDepot` (dépôts d'Oscar orchestrés depuis un clone) : juge et spec restent dans .orchestrateur/
// (exclu par .git/info/exclude), chemin absolu, rien n'est commité. Seul le commit de l'exécutant,
// fusionné après verdict du juge, part vers le dépôt d'origine.
const JUGE = conf.horsDepot ? join(DIR, 'juge.mjs').replace(/\\/g, '/') : 'scripts/juge-orchestre.mjs'
const SPEC = conf.horsDepot ? join(DIR, 'spec.json') : join(CIBLE, '.free-workers.json')
if (!conf.horsDepot) mkdirSync(join(CIBLE, 'scripts'), { recursive: true })
writeFileSync(conf.horsDepot ? JUGE : join(CIBLE, JUGE), decision.juge)
const spec = { ...decision.spec, judge: 'node ' + JUGE, judgeFiles: [JUGE], writePaths: conf.writePaths.length ? conf.writePaths : decision.spec.writePaths, log: conf.horsDepot ? join(DIR, 'campagne.jsonl') : '.orchestrateur/campagne.jsonl', probe: conf.probe ?? 'node scripts/sonde-proxy.mjs' }
if (conf.horsDepot && !(spec.writePaths?.length)) { note({ tick: 'erreur', ou: 'spec', detail: 'campagne sans writePaths refusée sur un dépôt d\'Oscar' }); process.exit(1) }
writeFileSync(SPEC, JSON.stringify(spec, null, 2))
if (!conf.horsDepot) {
  spawnSync('git', ['add', JUGE, '.free-workers.json'], { cwd: CIBLE, stdio: 'ignore' })
  const c2 = spawnSync('git', ['commit', '-q', '-m', 'orchestrateur: ' + String(decision.titre).replace(/"/g, '')], { cwd: CIBLE, encoding: 'utf8' })
  if (c2.status !== 0 && !/nothing to commit/.test(c2.stdout + c2.stderr)) { note({ tick: 'erreur', ou: 'commit du juge', detail: (c2.stderr || c2.stdout).slice(0, 300) }); process.exit(1) }
}
const out = openLog()
const enfant = spawn(process.execPath, [join(ICI, 'run.mjs'), SPEC], { cwd: CIBLE, detached: true, stdio: ['ignore', out, out], windowsHide: true })
enfant.unref()
writeFileSync(PID, String(enfant.pid))
note({ tick: 'campagne lancée', pid: enfant.pid, titre: decision.titre })

// ---------------------------------------------------------------------------
function construireContexte() {
  const parts = [`# Mission\n${conf.mission}`]
  // Sans cette ligne, opus déduisait la panne des campagnes passées et répondait « fini » alors que
  // le proxy venait de redémarrer (2026-10-29 05:36).
  parts.push(`# Proxy gratuit, sondé à l'instant\n${proxyRepond ? 'répond : les arrêts « sonde de disponibilité » passés sont des pannes réparées, pas un état actuel.' : 'ne répond pas.'}`)
  for (const f of conf.fichiersMission) {
    const p = join(CIBLE, f)
    if (existsSync(p)) parts.push(`# ${f}\n` + readFileSync(p, 'utf8').slice(0, conf.maxCaracteresFichier ?? 4000))
  }
  const derniers = journal().filter((l) => l.tick === 'décision' || l.tick === 'campagne terminée').slice(-6)
  parts.push('# Dernières campagnes (journal orchestrateur)\n' + derniers.map((l) => JSON.stringify({ at: l.at, tick: l.tick, titre: l.titre, decision: l.decision, stop: l.stop, why: l.why, fichiers: l.fichiers })).join('\n'))
  // Ce que le juge a dit aux derniers tours de la dernière campagne : c'est ce qui permet à
  // opus d'écrire un juge qui ne refuse pas pour un détail (titre, encodage) ce que le petit
  // modèle a bien produit — mesuré le 2026-10-18 : 9 tours refusés sur « section manquante :
  // ## Électricité » alors que le fichier existait.
  try {
    const l = readFileSync(join(DIR, 'campagne.jsonl'), 'utf8').trim().split('\n').slice(-3).map((x) => JSON.parse(x))
    parts.push('# Derniers tours de la dernière campagne (verdicts du juge)\n' + l.map((x) => JSON.stringify({ iteration: x.iteration, judgeExit: x.judgeExit, aBouge: x.aBouge, jugeDit: String(x.jugeDit ?? '').slice(0, 300), workerDit: String(x.workerDit ?? '').slice(0, 200), stop: x.stop, why: x.why })).join('\n'))
  } catch {}
  try { parts.push('# Arborescence des fichiers récents\n' + execSync('git log --name-only --pretty=format: -8', { cwd: CIBLE, encoding: 'utf8', shell: true }).split('\n').filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).slice(0, 40).join('\n')) } catch {}
  return parts.join('\n\n').slice(0, conf.maxCaracteresContexte)
}

function rapatrier() {
  // La campagne vient de finir : lire sa dernière ligne de journal, fusionner si réussie.
  const camp = join(CIBLE, '.orchestrateur', 'campagne.jsonl')
  let derniere = {}
  try { const l = readFileSync(camp, 'utf8').trim().split('\n'); derniere = JSON.parse(l[l.length - 1]) } catch {}
  let fichiers = []
  const branche = derniere.branche ?? derniere.branch
  // Seule une campagne que le juge a validée se fusionne (run.mjs ne donne sa branche qu'à ce cas,
  // mais la règle d'Oscar est explicite : rien n'arrive dans ses dépôts sans passer le juge).
  if (branche && derniere.stop === 'objectif atteint') {
    try {
      execSync(`git merge --no-edit ${branche}`, { cwd: CIBLE, stdio: 'ignore', shell: true })
      fichiers = execSync('git diff --name-only HEAD~1 HEAD', { cwd: CIBLE, encoding: 'utf8', shell: true }).trim().split('\n').filter(Boolean)
      try { execSync('git push -q', { cwd: CIBLE, stdio: 'ignore', shell: true }) } catch {}
    } catch (e) { derniere.fusion = 'conflit, laissée sur sa branche' }
  }
  note({ tick: 'campagne terminée', stop: derniere.stop, why: derniere.why, branche, fichiers })
}

function openLog() {
  return openSync(RUN_LOG, 'a')
}

function resoudreClaude() {
  if (process.env.FREE_WORKERS_CLAUDE) return process.env.FREE_WORKERS_CLAUDE
  if (process.platform === 'win32') {
    const c = [join(process.env.APPDATA ?? '', 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'),
      join(process.env.USERPROFILE ?? '', '.local', 'bin', 'claude.exe')].find((x) => existsSync(x))
    if (c) return c
  }
  return 'claude'
}
