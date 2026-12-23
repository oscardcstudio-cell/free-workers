// Une mission déjà « fini » ne doit ni sonder le proxy ni appeler de modèle : le tick tourne
// toutes les 30 min, chaque sonde est une requête sur un quota gratuit.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'orchestrate.mjs')

function tick(dernierArret) {
  const d = mkdtempSync(join(tmpdir(), 'fw-fini-'))
  const conf = JSON.stringify({ mission: 'm', probe: 'node sonde.mjs' })
  writeFileSync(join(d, '.orchestrateur.json'), conf)
  writeFileSync(join(d, 'sonde.mjs'), "import { writeFileSync } from 'node:fs'\nwriteFileSync('sondé', '1')\n")
  mkdirSync(join(d, '.orchestrateur'))
  const empreinteMission = createHash('sha1').update(conf).digest('hex').slice(0, 12)
  const lignes = [{ tick: 'campagne terminée', stop: dernierArret }, { tick: 'décision', decision: 'fini', empreinteMission }]
  writeFileSync(join(d, '.orchestrateur', 'journal.jsonl'), lignes.map((l) => JSON.stringify(l)).join('\n') + '\n')
  // FREE_WORKERS_CLAUDE : un test ne doit jamais atteindre un vrai modèle.
  const r = spawnSync(process.execPath, [SCRIPT, d], { encoding: 'utf8', timeout: 60000, env: { ...process.env, FREE_WORKERS_CLAUDE: process.execPath } })
  return { r, sonde: existsSync(join(d, 'sondé')), journal: readFileSync(join(d, '.orchestrateur', 'journal.jsonl'), 'utf8') }
}

test('mission finie : aucune sonde', () => {
  const { r, sonde, journal } = tick('objectif atteint')
  assert.equal(r.status, 0, r.stderr)
  assert.match(journal, /mission accomplie/)
  assert.equal(sonde, false)
})

test('« fini » posé pendant une panne : la sonde repart', () => {
  assert.equal(tick('sonde de disponibilité').sonde, true)
})
