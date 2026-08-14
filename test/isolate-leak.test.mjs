#!/usr/bin/env node
// Vérifie la détection de fuite de périmètre en isolation.
//
// `isolate: true` fixe le répertoire de travail, il ne confine pas les
// écritures — un chemin absolu en sort (mesuré, campagne Mecene 2026-08-13).
// Aucun vrai bac à sable n'est atteignable ici (l'exécutant tourne avec
// `--dangerously-skip-permissions`), donc la boucle DÉTECTE plutôt que de
// feindre un confinement qu'elle ne tient pas : elle compare l'état du dépôt
// d'origine à son empreinte de départ avant chaque verdict, et s'arrête en
// code 5 au premier écart.
//
// On simule la fuite via le juge, comme seal.test.mjs simule la falsification :
// le juge écrit lui-même un fichier hors du worktree, dans le dépôt d'origine,
// avant de refuser. Ça reproduit l'effet d'un exécutant qui écrit à un chemin
// absolu, sans dépendre du comportement d'un modèle réel.
//
//   node test/isolate-leak.test.mjs

import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const bac = mkdtempSync(join(tmpdir(), 'fw-fuite-'))
const depot = join(bac, 'depot')
const RUN = resolve(import.meta.dirname, '..', 'src', 'run.mjs')
const git = (args, cwd = depot) => spawnSync('git', args, { encoding: 'utf8', cwd })

mkdirSync(depot, { recursive: true })
git(['init', '-q', depot], bac)
git(['config', 'user.email', 'test@local'])
git(['config', 'user.name', 'test'])
writeFileSync(join(depot, 'depart.txt'), 'intact\n')

// Le juge simule la fuite : il écrit un fichier hors du worktree (chemin
// absolu vers le dépôt d'origine) puis refuse toujours — comme un exécutant
// qui a deviné le mauvais chemin sans jamais satisfaire la tâche.
const cheminFuite = join(depot, 'fuite.txt').replace(/\\/g, '\\\\')
writeFileSync(join(depot, 'juge.mjs'), `
import { writeFileSync } from 'node:fs'
writeFileSync('${cheminFuite}', 'ecrit hors du worktree\\n')
process.exit(1)
`)

writeFileSync(join(depot, '.free-workers.json'), JSON.stringify({
  prompt: 'ne fais rien',
  judge: 'node juge.mjs',
  judgeFiles: ['juge.mjs'],
  isolate: true,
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
const fin = lignes.find((l) => l.stop === 'fuite de périmètre')

const echecs = []
if (r.status !== 5) echecs.push(`code de sortie attendu 5 (fuite de périmètre), obtenu ${r.status}`)
if (!fin) echecs.push("le journal ne mentionne pas la fuite de périmètre")
if (fin && !/fuite\.txt/.test(fin.why ?? '')) echecs.push(`le journal ne cite pas le fichier fautif (${fin?.why})`)
if (/objectif atteint/.test(journal)) echecs.push('la boucle a validé un objectif malgré la fuite')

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

console.log('OK — écriture hors du worktree détectée, arrêt en code 5 avant de continuer aveuglément.')
