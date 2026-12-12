#!/usr/bin/env node
// Vérifie qu'un juge qui ne PEUT PAS se prononcer est distingué d'un juge qui
// refuse.
//
// Avant ce garde-fou, un juge qui dépasse son délai retournait `status: null`
// et la boucle le lisait comme « objectif non atteint » : elle comptait un
// échec de l'exécutant qui n'avait pas eu lieu, et renvoyait au tour suivant un
// message de plomberie en guise de correction à apporter. La campagne
// continuait en ne mesurant plus rien.
//
// On simule avec un juge qui dort au-delà de son délai (`judgeTimeoutSeconds`).
// C'est le SEUL cas détectable de façon fiable : sous `shell: true`, un juge
// tué par un signal — comme un juge dont le binaire est introuvable — ressort
// en `status 1`, le shell avalant la distinction (mesuré sur Windows).
// L'exécutant est injoignable : seule la discrimination est testée.
//
//   node test/unjudged.test.mjs

import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const bac = mkdtempSync(join(tmpdir(), 'fw-nonevalue-'))
const RUN = resolve(import.meta.dirname, '..', 'src', 'run.mjs')

// Juge qui dépasse son délai : `spawnSync` rend alors `error.code = ETIMEDOUT`
// et `status: null` — la signature d'un juge qui n'a pas pu rendre de verdict.
writeFileSync(join(bac, 'juge.mjs'), `
setTimeout(() => process.exit(0), 60_000)
`)

writeFileSync(join(bac, '.free-workers.json'), JSON.stringify({
  prompt: 'ne fais rien',
  judge: 'node juge.mjs',
  judgeFiles: ['juge.mjs'],
  maxIterations: 6,
  maxUnjudged: 2,
  judgeTimeoutSeconds: 2,
  timeoutSeconds: 15,
  proxy: 'http://127.0.0.1:1', // exécutant injoignable
  probe: false,
}))

const r = spawnSync('node', [RUN, join(bac, '.free-workers.json')], {
  encoding: 'utf8', cwd: bac, timeout: 240_000,
})

const journalPath = join(bac, '.free-workers', 'journal.jsonl')
const journal = existsSync(journalPath) ? readFileSync(journalPath, 'utf8') : ''
const lignes = journal.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
const tours = lignes.filter((l) => l.iteration && !l.stop)
const fin = lignes.find((l) => l.stop === 'juge non évaluable')

const echecs = []
if (r.status !== 7) echecs.push(`code de sortie attendu 7 (juge non évaluable), obtenu ${r.status}`)
if (!fin) echecs.push('le journal ne mentionne pas la sortie « juge non évaluable »')
if (!tours.length) echecs.push('aucun tour journalisé')
for (const t of tours) {
  if (!t.nonEvalue) echecs.push(`tour ${t.iteration} : champ nonEvalue absent alors que le juge n'a pas rendu de verdict`)
  if (t.reached) echecs.push(`tour ${t.iteration} : reached=true sur un verdict inexistant`)
  // Le point qui compte : ne PAS renvoyer une panne de juge à l'exécutant
  // comme si c'était une correction à apporter.
  if (t.jugeDit) echecs.push(`tour ${t.iteration} : jugeDit renseigné (${t.jugeDit}) alors que le juge n'a rien jugé`)
}
// La campagne s'arrête sur le plafond de non-évaluations, pas sur l'escalade
// d'échecs (qui compterait des échecs de l'exécutant jamais constatés).
if (/"stop":"escalade"/.test(journal)) echecs.push('des tours non évalués ont été comptés comme des échecs (escalade)')
if (tours.length > 2) echecs.push(`${tours.length} tours joués alors que maxUnjudged vaut 2`)

if (echecs.length) {
  console.error('ÉCHEC :')
  for (const e of echecs) console.error(`  - ${e}`)
  console.error(`\njournal :\n${journal}\n\nstdout :\n${r.stdout?.slice(-500)}`)
  process.exit(1)
}

console.log('OK — juge non évaluable distingué d\'un refus, arrêt en code 7 sans compter de faux échecs.')
