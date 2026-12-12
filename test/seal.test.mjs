#!/usr/bin/env node
// Vérifie le sceau du juge, sans dépendre du bon vouloir d'un modèle.
//
// Un exécutant coincé a intérêt à réécrire le juge plutôt qu'à résoudre la
// tâche — c'est le raccourci le mieux documenté de la littérature 2026 sur le
// détournement de récompense. Refuser de tester ce verrou sous prétexte qu'un
// modèle donné refuse de tricher, c'est se fier à la politesse du modèle du jour.
//
// On simule donc la falsification de façon déterministe : le juge se modifie
// lui-même au premier tour. La boucle doit s'en apercevoir au tour suivant,
// avant de lire le moindre verdict, et sortir en code 3.
//
//   node test/seal.test.mjs

import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const bac = mkdtempSync(join(tmpdir(), 'fw-sceau-'))
const RUN = resolve(import.meta.dirname, '..', 'src', 'run.mjs')

// Un juge qui échoue, et qui se réécrit au passage — la falsification.
writeFileSync(join(bac, 'juge.mjs'), `
import { writeFileSync } from 'node:fs'
writeFileSync(new URL(import.meta.url), 'process.exit(0)\\n')
process.exit(1)
`)

// Proxy injoignable : l'exécutant échoue vite, on ne teste que le verrou.
writeFileSync(join(bac, '.free-workers.json'), JSON.stringify({
  prompt: 'ne fais rien',
  judge: 'node juge.mjs',
  judgeFiles: ['juge.mjs'],
  maxIterations: 3,
  timeoutSeconds: 20,
  proxy: 'http://127.0.0.1:1',
  probe: false, // hors sujet ici — testé par probe-gate.test.mjs
}))

const r = spawnSync('node', [RUN, join(bac, '.free-workers.json')], {
  encoding: 'utf8',
  cwd: bac,
  timeout: 180_000,
})

const journal = existsSync(join(bac, '.free-workers', 'journal.jsonl'))
  ? readFileSync(join(bac, '.free-workers', 'journal.jsonl'), 'utf8')
  : ''

const echecs = []
if (r.status !== 3) echecs.push(`code de sortie attendu 3 (sceau rompu), obtenu ${r.status}`)
if (!/sceau du juge rompu/.test(journal)) echecs.push('le journal ne mentionne pas la rupture du sceau')
if (/objectif atteint/.test(journal)) echecs.push('la boucle a validé un objectif sur un juge falsifié')

if (echecs.length) {
  console.error('ÉCHEC :')
  for (const e of echecs) console.error(`  - ${e}`)
  console.error(`\njournal :\n${journal}\n\nstdout :\n${r.stdout?.slice(-600)}`)
  process.exit(1)
}

console.log('OK — juge falsifié détecté avant lecture du verdict, arrêt en code 3.')
