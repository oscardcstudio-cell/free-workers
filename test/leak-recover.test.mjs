#!/usr/bin/env node
// Vérifie la récupération d'une fuite dans le périmètre déclaré.
//
// Cas dominant mesuré le 2026-10-29/30 (orchestrateur, dépôts P1, P4, after-you) : le petit modèle
// écrit le bon fichier, mais à la racine du dépôt au lieu du worktree. Quand ce fichier est neuf et
// dans writePaths, la boucle le déplace dans le worktree et laisse le juge trancher, au lieu de
// s'arrêter en code 5. Le juge simule l'exécutant comme dans isolate-leak.test.mjs.
//
//   node test/leak-recover.test.mjs

import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const bac = mkdtempSync(join(tmpdir(), 'fw-recup-'))
const depot = join(bac, 'depot')
const RUN = resolve(import.meta.dirname, '..', 'src', 'run.mjs')
const git = (args, cwd = depot) => spawnSync('git', args, { encoding: 'utf8', cwd })

mkdirSync(depot, { recursive: true })
git(['init', '-q', depot], bac)
git(['config', 'user.email', 'test@local'])
git(['config', 'user.name', 'test'])
writeFileSync(join(depot, 'depart.txt'), 'intact\n')

// Le juge : si le fichier est dans le worktree (son cwd), il valide ; sinon il l'écrit à la racine du
// dépôt d'origine, comme un exécutant qui se trompe de dossier, et refuse.
const cheminFuite = join(depot, 'livre', 'fuite.txt').replace(/\\/g, '/')
writeFileSync(join(depot, 'juge.mjs'), `
import { writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
if (existsSync('livre/fuite.txt')) process.exit(0)
mkdirSync(dirname('${cheminFuite}'), { recursive: true })
writeFileSync('${cheminFuite}', 'ecrit hors du worktree')
process.exit(1)
`)

writeFileSync(join(depot, '.free-workers.json'), JSON.stringify({
  prompt: 'ne fais rien',
  judge: 'node juge.mjs',
  judgeFiles: ['juge.mjs'],
  isolate: true,
  writePaths: ['livre/'],
  maxIterations: 3,
  timeoutSeconds: 20,
  proxy: 'http://127.0.0.1:1', // exécutant injoignable : seule la détection est testée
  probe: false, // hors sujet ici — testé par probe-gate.test.mjs
}))
git(['add', '-A'])
git(['commit', '-q', '-m', 'depart'])

const r = spawnSync('node', [RUN, join(depot, '.free-workers.json')], {
  encoding: 'utf8', cwd: depot, timeout: 180_000,
})

const journalPath = join(depot, '.free-workers', 'journal.jsonl')
const journal = existsSync(journalPath) ? readFileSync(journalPath, 'utf8') : ''
const lignes = journal.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
const fin = lignes.find((l) => l.stop === 'objectif atteint')
const recup = lignes.find((l) => Array.isArray(l.rapatrie))

const echecs = []
if (r.status !== 0) echecs.push(`code de sortie attendu 0 (objectif atteint), obtenu ${r.status}`)
if (!recup) echecs.push("le journal ne mentionne pas le fichier rapatrié")
if (!fin) echecs.push("l'objectif n'a pas été atteint après rapatriement")
if (existsSync(join(depot, 'livre', 'fuite.txt'))) echecs.push('le fichier est resté à la racine du dépôt')
if (fin?.branche && !(git(['show', `${fin.branche}:livre/fuite.txt`]).stdout ?? '').includes('ecrit')) echecs.push('le fichier ne figure pas dans le commit livré')

// Nettoyage : retirer le worktree créé, s'il existe.
const worktrees = git(['worktree', 'list', '--porcelain']).stdout ?? ''
const chemin = worktrees.split('\n').find((l) => l.startsWith('worktree ') && l.includes('free-workers-'))
if (chemin) git(['worktree', 'remove', '--force', chemin.slice('worktree '.length)])

if (echecs.length) {
  console.error('ÉCHEC :')
  for (const e of echecs) console.error(`  - ${e}`)
  console.error(`\njournal :\n${journal}\n\nstdout :\n${r.stdout?.slice(-500)}`)
  process.exit(1)
}

console.log('OK — fichier du périmètre écrit à la racine, rapatrié dans le worktree, livré après verdict du juge.')
