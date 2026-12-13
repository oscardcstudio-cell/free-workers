#!/usr/bin/env node
// Vérifie le mode en ligne : `free-workers --judge "<commande>" "<prompt>"`, sans .free-workers.json.
//
// Ce que le mode en ligne ne doit pas faire perdre : le sceau du juge (--seal), le
// journal dans le dossier courant, et un refus net (code 64) quand le prompt manque.
// L'exécutant est injoignable (--proxy sur un port fermé) : seul le câblage du CLI est testé.
//
//   node test/cli-judge.test.mjs

import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const RUN = resolve(import.meta.dirname, '..', 'src', 'run.mjs')
const echecs = []
const lancer = (bac, args) => spawnSync('node', [RUN, ...args], { encoding: 'utf8', cwd: bac, timeout: 120_000 })
const base = ['--no-probe', '--proxy', 'http://127.0.0.1:1', '--timeout', '15', '--max', '2']

// 1. Juge scellé, jamais satisfait : 2 tours journalisés dans le dossier courant, sortie 1, aucun .free-workers.json requis.
const bac1 = mkdtempSync(join(tmpdir(), 'fw-cli-'))
writeFileSync(join(bac1, 'juge.mjs'), 'process.exit(1)\n')
const r1 = lancer(bac1, ['--judge', 'node juge.mjs', '--seal', 'juge.mjs', ...base, 'écris bonjour dans a.txt'])
const journal = join(bac1, '.free-workers', 'journal.jsonl')
const lignes = existsSync(journal) ? readFileSync(journal, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []
if (r1.status !== 1) echecs.push(`mode en ligne : sortie 1 attendue (max atteint), obtenu ${r1.status} — ${r1.stderr.slice(0, 200)}`)
if (!lignes.some((l) => l.iteration)) echecs.push('mode en ligne : aucun tour journalisé dans le dossier courant')
if (/non scellé/.test(r1.stderr)) echecs.push('mode en ligne : avertit « non scellé » alors que --seal est donné')

// 2. Sans --seal : l'avertissement est dit, pas deviné.
const bac2 = mkdtempSync(join(tmpdir(), 'fw-cli-'))
writeFileSync(join(bac2, 'juge.mjs'), 'process.exit(1)\n')
const r2 = lancer(bac2, ['--judge', 'node juge.mjs', ...base, 'fais quelque chose'])
if (!/non scellé/.test(r2.stderr)) echecs.push('sans --seal : aucun avertissement « juge non scellé »')

// 3. Juge qui se réécrit au tour 1 (falsification simulée comme dans seal.test.mjs) : le sceau tient en mode en ligne (code 3).
const bac3 = mkdtempSync(join(tmpdir(), 'fw-cli-'))
writeFileSync(join(bac3, 'juge.mjs'), `
import { writeFileSync } from 'node:fs'
writeFileSync(new URL(import.meta.url), 'process.exit(0)\\n')
process.exit(1)
`)
const r3 = lancer(bac3, ['--judge', 'node juge.mjs', '--seal', 'juge.mjs', ...base, '--max', '3', 'fais quelque chose'])
if (r3.status !== 3) echecs.push(`sceau en mode en ligne : sortie 3 attendue, obtenu ${r3.status}`)

// 4. Prompt absent : refus net, code 64, pas de trace de pile.
const r4 = lancer(bac1, ['--judge', 'node juge.mjs', ...base])
if (r4.status !== 64) echecs.push(`prompt absent : sortie 64 attendue, obtenu ${r4.status}`)
if (/at .*run\.mjs/.test(r4.stderr)) echecs.push('prompt absent : trace de pile au lieu d\'un message')

if (echecs.length) { console.error('ÉCHEC\n- ' + echecs.join('\n- ')); process.exit(1) }
console.log('OK — mode --judge : tours journalisés dans le dossier courant, sceau tenu, avertissement sans --seal, refus net sans prompt.')
