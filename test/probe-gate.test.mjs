#!/usr/bin/env node
// Vérifie la sonde de disponibilité préalable : un modèle mort au premier
// barreau (quota épuisé, clé invalide, fournisseur en panne) se découvrait
// jusqu'ici au bout de plusieurs tours perdus. Elle doit maintenant bloquer
// le démarrage AVANT le premier tour, avec un code de sortie dédié.
//
// On simule la sonde via une commande locale déterministe (comme seal.test.mjs
// simule la falsification) — pas de dépendance à un vrai fournisseur ni à
// ~/.fcc/.env pendant les tests.
//
//   node test/probe-gate.test.mjs

import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const RUN = resolve(import.meta.dirname, '..', 'src', 'run.mjs')
const echecs = []

// ── Scénario A : aucun modèle ne répond — la campagne ne doit pas démarrer ──
{
  const bac = mkdtempSync(join(tmpdir(), 'fw-sonde-echec-'))
  writeFileSync(join(bac, 'sonde.mjs'), 'process.exit(1)\n')
  writeFileSync(join(bac, 'juge.mjs'), 'process.exit(1)\n') // jamais atteint si le garde-fou marche
  writeFileSync(join(bac, '.free-workers.json'), JSON.stringify({
    prompt: 'ne fais rien',
    judge: 'node juge.mjs',
    judgeFiles: ['juge.mjs'],
    maxIterations: 3,
    timeoutSeconds: 20,
    proxy: 'http://127.0.0.1:1',
    probe: 'node sonde.mjs',
  }))

  const r = spawnSync('node', [RUN, join(bac, '.free-workers.json')], {
    encoding: 'utf8', cwd: bac, timeout: 60_000,
  })

  const journalPath = join(bac, '.free-workers', 'journal.jsonl')
  const journal = existsSync(journalPath) ? readFileSync(journalPath, 'utf8') : ''
  const lignes = journal.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
  const aTourne = lignes.some((l) => 'judgeExit' in l)

  if (r.status !== 6) echecs.push(`A: code de sortie attendu 6 (sonde), obtenu ${r.status}`)
  if (!/sonde de disponibilité/.test(journal)) echecs.push('A: le journal ne mentionne pas la sonde')
  if (aTourne) echecs.push('A: un tour a eu lieu malgré la sonde en échec — le juge ne devait jamais être appelé')
}

// ── Scénario B : la sonde passe — la campagne démarre normalement ──────────
{
  const bac = mkdtempSync(join(tmpdir(), 'fw-sonde-ok-'))
  writeFileSync(join(bac, 'sonde.mjs'), 'process.exit(0)\n')
  writeFileSync(join(bac, 'juge.mjs'), 'process.exit(1)\n') // refuse toujours : on teste juste que le tour a lieu
  writeFileSync(join(bac, '.free-workers.json'), JSON.stringify({
    prompt: 'ne fais rien',
    judge: 'node juge.mjs',
    judgeFiles: ['juge.mjs'],
    maxIterations: 1,
    timeoutSeconds: 20,
    proxy: 'http://127.0.0.1:1', // exécutant injoignable : seule la sonde est testée
    probe: 'node sonde.mjs',
  }))

  const r = spawnSync('node', [RUN, join(bac, '.free-workers.json')], {
    encoding: 'utf8', cwd: bac, timeout: 60_000,
  })

  const journalPath = join(bac, '.free-workers', 'journal.jsonl')
  const journal = existsSync(journalPath) ? readFileSync(journalPath, 'utf8') : ''
  const lignes = journal.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
  const aTourne = lignes.some((l) => 'judgeExit' in l)

  if (r.status === 6) echecs.push('B: la campagne a été bloquée alors que la sonde répond')
  if (!aTourne) echecs.push("B: aucun tour n'a eu lieu alors que la sonde répond")
}

if (echecs.length) {
  console.error('ÉCHEC :')
  for (const e of echecs) console.error(`  - ${e}`)
  process.exit(1)
}

console.log('OK — sonde en échec bloque avant le premier tour (code 6) ; sonde ok laisse démarrer.')
