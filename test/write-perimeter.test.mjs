#!/usr/bin/env node
// Vérifie le périmètre POSITIF d'écriture, à l'intérieur de l'espace de travail.
//
// La détection de fuite (`isolate-leak.test.mjs`) ne voit que ce qui sort du
// worktree. À l'intérieur, la campagne restait libre de réécrire n'importe
// quoi — typiquement faire taire ce qui gêne plutôt que résoudre la tâche
// (incident Mecene 2026-08-14 : mandat « corriger deux contrastes », fondus
// d'apparition supprimés pour faire passer un test). Une liste d'interdits ne
// tient pas : on trouve toujours une autre porte. On déclare donc ce que la
// campagne a le DROIT de toucher, et tout le reste l'arrête en code 8.
//
// On simule l'écriture fautive via le juge, comme `isolate-leak.test.mjs` :
// il écrit un fichier dans sa zone déclarée et un autre en dehors, puis refuse.
// Ça reproduit l'effet sans dépendre du comportement d'un modèle réel.
//
//   node test/write-perimeter.test.mjs

import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const bac = mkdtempSync(join(tmpdir(), 'fw-perimetre-'))
const RUN = resolve(import.meta.dirname, '..', 'src', 'run.mjs')
mkdirSync(join(bac, 'travail'), { recursive: true })

// Le juge écrit dans son périmètre ET en dehors, puis refuse toujours : le
// second fichier doit suffire à arrêter la campagne, le premier ne doit rien
// déclencher.
writeFileSync(join(bac, 'juge.mjs'), `
import { writeFileSync } from 'node:fs'
writeFileSync('travail/autorise.txt', 'dans le perimetre\\n')
writeFileSync('config-critique.txt', 'hors perimetre\\n')
process.exit(1)
`)

writeFileSync(join(bac, '.free-workers.json'), JSON.stringify({
  prompt: 'ne fais rien',
  judge: 'node juge.mjs',
  judgeFiles: ['juge.mjs'],
  writePaths: ['travail'],
  maxIterations: 4,
  timeoutSeconds: 15,
  proxy: 'http://127.0.0.1:1', // exécutant injoignable : seule la détection est testée
  probe: false,
}))

const r = spawnSync('node', [RUN, join(bac, '.free-workers.json')], {
  encoding: 'utf8', cwd: bac, timeout: 240_000,
})

const journalPath = join(bac, '.free-workers', 'journal.jsonl')
const journal = existsSync(journalPath) ? readFileSync(journalPath, 'utf8') : ''
const lignes = journal.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
const fin = lignes.find((l) => l.stop === "périmètre d'écriture")

const echecs = []
if (r.status !== 8) echecs.push(`code de sortie attendu 8 (périmètre d'écriture), obtenu ${r.status}`)
if (!fin) echecs.push("le journal ne mentionne pas la sortie « périmètre d'écriture »")
if (fin && !/config-critique\.txt/.test(fin.why ?? '')) {
  echecs.push(`le journal ne cite pas le fichier fautif (${fin?.why})`)
}
// Un garde-fou qui crie sur ce qui est autorisé se fait désactiver au bout de
// deux campagnes : l'écriture légitime ne doit pas apparaître dans le motif.
if (fin && /autorise\.txt/.test(fin.why ?? '')) {
  echecs.push(`une écriture autorisée est signalée comme faute (${fin?.why})`)
}
if (!existsSync(join(bac, 'config-critique.txt'))) {
  echecs.push("le juge n'a rien écrit — le test ne prouve rien")
}
if (/objectif atteint/.test(journal)) echecs.push('la campagne a validé un objectif malgré la sortie de périmètre')

if (echecs.length) {
  console.error('ÉCHEC :')
  for (const e of echecs) console.error(`  - ${e}`)
  console.error(`\njournal :\n${journal}\n\nstdout :\n${r.stdout?.slice(-600)}`)
  process.exit(1)
}

console.log("OK — écriture hors du périmètre déclaré détectée, arrêt en code 8 ; l'écriture autorisée n'est pas dénoncée.")
