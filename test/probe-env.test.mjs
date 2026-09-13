#!/usr/bin/env node
// La sonde lit la clé NIM dans ~/.fcc/.env avec ou sans guillemets (fcc v6.2 écrit sans).
//   node test/probe-env.test.mjs
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const PROBE = resolve(import.meta.dirname, '..', 'src', 'probe.mjs')
const cas = { 'sans guillemets': 'NVIDIA_NIM_API_KEY=nvapi-test\n', 'avec guillemets': 'NVIDIA_NIM_API_KEY="nvapi-test"\n' }
const echecs = []
for (const [nom, contenu] of Object.entries(cas)) {
  const home = mkdtempSync(join(tmpdir(), 'fw-probe-env-'))
  mkdirSync(join(home, '.fcc'))
  writeFileSync(join(home, '.fcc', '.env'), `AUTRE=1\n${contenu}`)
  const r = spawnSync('node', [PROBE, '0'], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home }, timeout: 30_000 })
  if (/SyntaxError/.test(r.stderr)) echecs.push(`${nom} : la sonde ne charge pas (SyntaxError)`)
  else if (/absent de/.test(r.stderr)) echecs.push(`${nom} : clé lue comme absente`)
}
if (echecs.length) { console.error('ÉCHEC\n - ' + echecs.join('\n - ')); process.exit(1) }
console.log('OK — clé NIM lue avec et sans guillemets')
