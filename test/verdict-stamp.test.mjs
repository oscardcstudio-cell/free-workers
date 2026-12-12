#!/usr/bin/env node
// Trois garanties sur ce que le journal raconte, vérifiées d'un seul coup parce
// qu'elles tiennent au même tour de boucle.
//
// 1. STÉRILITÉ MESURÉE SUR LE SEUL EXÉCUTANT. Le disque était photographié une
//    fois par tour, APRÈS le juge : un juge qui écrit son propre rapport à
//    chaque passage faisait donc bouger le disque éternellement, le compteur de
//    stérilité ne partait jamais, et une campagne où l'exécutant n'écrit plus
//    rien tournait jusqu'à épuisement des tours. On encadre maintenant le seul
//    exécutant par deux photos serrées.
//
// 2. VERDICT TAMPONNÉ. Chaque tour porte `etat`, l'empreinte de l'arborescence
//    surveillée au moment du jugement. Sans ce tampon, une ligne de journal se
//    relit comme une preuve valable pour n'importe quel état ultérieur.
//
// 3. TRONCATURE DITE. Tout ce qui entre au journal est plafonné ; une coupe
//    muette se relit comme un texte complet — c'est ainsi qu'on conclut « le
//    modèle n'a rien produit » sur une sortie simplement coupée (2026-08-15).
//
//   node test/verdict-stamp.test.mjs

import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const bac = mkdtempSync(join(tmpdir(), 'fw-tampon-'))
const RUN = resolve(import.meta.dirname, '..', 'src', 'run.mjs')

// Juge bavard qui écrit son rapport à chaque tour, puis refuse. C'est le cas
// qui masquait la stérilité. Le motif de refus dépasse volontairement le
// plafond de 500 caractères du journal.
writeFileSync(join(bac, 'juge.mjs'), `
import { writeFileSync } from 'node:fs'
writeFileSync('rapport.txt', 'rapport du juge : ' + Date.now() + '\\n')
console.log('REFUS'.padEnd(900, ' motif'))
process.exit(1)
`)

writeFileSync(join(bac, '.free-workers.json'), JSON.stringify({
  prompt: 'ne fais rien',
  judge: 'node juge.mjs',
  judgeFiles: ['juge.mjs'],
  maxIterations: 8,
  maxIdleIterations: 3,
  maxConsecutiveFailures: 99, // on veut la sortie « stérile », pas l'escalade
  timeoutSeconds: 15,
  proxy: 'http://127.0.0.1:1', // exécutant injoignable : il n'écrit rien
  probe: false,
}))

const r = spawnSync('node', [RUN, join(bac, '.free-workers.json')], {
  encoding: 'utf8', cwd: bac, timeout: 300_000,
})

const journalPath = join(bac, '.free-workers', 'journal.jsonl')
const journal = existsSync(journalPath) ? readFileSync(journalPath, 'utf8') : ''
const lignes = journal.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
const tours = lignes.filter((l) => l.iteration && !l.stop)
const fin = lignes.find((l) => l.stop === 'boucle stérile')

const echecs = []

// 1 — stérilité
if (r.status !== 4) echecs.push(`code de sortie attendu 4 (boucle stérile), obtenu ${r.status}`)
if (!fin) echecs.push("le journal ne mentionne pas la sortie « boucle stérile »")
if (!existsSync(join(bac, 'rapport.txt'))) echecs.push("le juge n'a pas écrit son rapport — le test ne prouve rien")
for (const t of tours) {
  if (t.aBouge) echecs.push(`tour ${t.iteration} : aBouge=true alors que seul le juge a écrit`)
}
if (tours.length !== 3) echecs.push(`3 tours attendus avant l'arrêt stérile, ${tours.length} joués`)

// 2 — tampon du verdict
for (const t of tours) {
  if (!t.etat) echecs.push(`tour ${t.iteration} : champ etat absent, le verdict ne dit pas sur quoi il porte`)
}

// 3 — troncature dite
for (const t of tours) {
  if (!t.jugeDit) { echecs.push(`tour ${t.iteration} : jugeDit absent`); continue }
  if (t.jugeDit.length > 600) echecs.push(`tour ${t.iteration} : jugeDit non plafonné (${t.jugeDit.length} car.)`)
  if (!/tronqué/.test(t.jugeDit)) echecs.push(`tour ${t.iteration} : coupe muette — jugeDit ne dit pas qu'il est tronqué`)
  if (!t.tronque?.includes('jugeDit')) echecs.push(`tour ${t.iteration} : champ tronque ne liste pas jugeDit (${JSON.stringify(t.tronque)})`)
}

if (echecs.length) {
  console.error('ÉCHEC :')
  for (const e of echecs) console.error(`  - ${e}`)
  console.error(`\njournal :\n${journal.slice(0, 2500)}`)
  process.exit(1)
}

console.log('OK — stérilité mesurée sur le seul exécutant, verdict tamponné, troncature annoncée.')
