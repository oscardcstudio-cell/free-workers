#!/usr/bin/env node
// Vérifie l'isolation : la boucle travaille dans un worktree jeté, commite sur
// sa propre branche, et ne touche jamais l'arbre de départ.
//
// Le point à prouver n'est pas que git fonctionne, c'est que la branche
// principale reste intacte — une boucle autonome lâchée sur un vrai dépôt sans
// cette garantie est un pari, pas un outil.
//
//   node test/isolate.test.mjs

import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const bac = mkdtempSync(join(tmpdir(), 'fw-iso-'))
const depot = join(bac, 'depot')
const RUN = resolve(import.meta.dirname, '..', 'src', 'run.mjs')
const git = (args, cwd = depot) => spawnSync('git', args, { encoding: 'utf8', cwd })

mkdirSync(depot, { recursive: true })
git(['init', '-q', depot], bac)
git(['config', 'user.email', 'test@local'])
git(['config', 'user.name', 'test'])
writeFileSync(join(depot, 'depart.txt'), 'intact\n')
// Un juge qui accepte toujours : on teste la livraison, pas la vérification.
writeFileSync(join(depot, 'juge.mjs'), 'process.exit(0)\n')
writeFileSync(join(depot, '.free-workers.json'), JSON.stringify({
  prompt: 'ne fais rien',
  judge: 'node juge.mjs',
  judgeFiles: ['juge.mjs'],
  isolate: true,
  maxIterations: 1,
  timeoutSeconds: 20,
  proxy: 'http://127.0.0.1:1', // exécutant injoignable : seule l'isolation est testée
  probe: false, // hors sujet ici — testé par probe-gate.test.mjs
}))
git(['add', '-A'])
git(['commit', '-q', '-m', 'depart'])
const brancheDepart = git(['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim()

const r = spawnSync('node', [RUN, join(depot, '.free-workers.json')], {
  encoding: 'utf8', cwd: depot, timeout: 180_000,
})

const journalPath = join(depot, '.free-workers', 'journal.jsonl')
const journal = existsSync(journalPath) ? readFileSync(journalPath, 'utf8') : ''
const lignes = journal.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
const fin = lignes.find((l) => l.stop === 'objectif atteint')

const echecs = []
if (r.status !== 0) echecs.push(`code de sortie attendu 0, obtenu ${r.status}`)
if (!fin) echecs.push("le journal n'annonce pas l'objectif atteint")
if (fin && !/^free-workers\//.test(fin.branche ?? '')) echecs.push(`branche isolée absente du journal (${fin?.branche})`)
if (fin && !existsSync(fin.worktree ?? '')) echecs.push('le worktree annoncé n\'existe pas')

// Le point crucial : la branche de départ n'a pas bougé.
const surBranche = git(['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim()
if (surBranche !== brancheDepart) echecs.push(`le dépôt a changé de branche (${brancheDepart} → ${surBranche})`)
const sale = git(['status', '--porcelain']).stdout
  .split('\n').filter((l) => l.trim() && !l.includes('.free-workers'))
if (sale.length) echecs.push(`l'arbre de départ a été modifié : ${sale.join(' ')}`)

if (fin?.worktree) git(['worktree', 'remove', '--force', fin.worktree])

if (echecs.length) {
  console.error('ÉCHEC :')
  for (const e of echecs) console.error(`  - ${e}`)
  console.error(`\njournal :\n${journal}\n\nstdout :\n${r.stdout?.slice(-500)}`)
  process.exit(1)
}

console.log(`OK — travail livré sur ${fin.branche}, arbre de départ intact.`)
