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
// Valeur exacte, pas seulement « présente » : l'ancien motif lisait `[\` sur le format
// liste de fcc v6.19 (schéma 2) — non vide, donc jamais « absent », mais faux.
const { lireValeurEnv } = await import(resolve(import.meta.dirname, '..', 'src', 'env.mjs'))
const valeurs = {
  'sans guillemets': ['NVIDIA_NIM_API_KEY=nvapi-test', 'nvapi-test'],
  'avec guillemets': ['NVIDIA_NIM_API_KEY="nvapi-test"', 'nvapi-test'],
  'liste JSON (fcc v6.19)': ['NVIDIA_NIM_API_KEY="[\\"nvapi-test\\"]"', 'nvapi-test'],
  'liste JSON à deux clés': ['NVIDIA_NIM_API_KEY="[\\"nvapi-a\\", \\"nvapi-b\\"]"', 'nvapi-a'],
  'absente': ['AUTRE=1', ''],
}
for (const [nom, [ligne, attendu]] of Object.entries(valeurs)) {
  const lu = lireValeurEnv(`AUTRE=1\n${ligne}\n`, 'NVIDIA_NIM_API_KEY')
  if (lu !== attendu) echecs.push(`${nom} : lu ${JSON.stringify(lu)}, attendu ${JSON.stringify(attendu)}`)
}
if (echecs.length) { console.error('ÉCHEC\n - ' + echecs.join('\n - ')); process.exit(1) }
console.log('OK — clé NIM lue sans guillemets, avec guillemets et au format liste JSON')
