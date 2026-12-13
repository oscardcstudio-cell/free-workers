#!/usr/bin/env node
// Les dossiers de Claude Code (`.claude/`, `.superpowers/`) ne comptent pas comme
// écritures de la campagne : d'autres sessions y travaillent en parallèle, et un
// périmètre qui les voit arrête la boucle en code 8 avant le premier tour utile
// (mesuré en usage réel 2026-09-13). Même harnais que write-perimeter.test.mjs : le juge
// simule l'écriture, mais ici seulement dans ces dossiers — la boucle ne doit PAS
// sortir en 8.
//
//   node test/ignore-claude-dirs.test.mjs
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const bac = mkdtempSync(join(tmpdir(), 'fw-ignore-claude-'))
const RUN = resolve(import.meta.dirname, '..', 'src', 'run.mjs')
mkdirSync(join(bac, 'travail'), { recursive: true })
mkdirSync(join(bac, '.claude', 'worktrees', 'autre-session'), { recursive: true })
mkdirSync(join(bac, '.superpowers'), { recursive: true })

mkdirSync(join(bac, 'journaux', 'hooks'), { recursive: true })

// Troisième cas : un chemin que le spec déclare bruyant (`ignorePaths`) — le
// journal d'un hook d'une autre session, réécrit à chaque tour.
writeFileSync(join(bac, 'juge.mjs'), `
import { writeFileSync } from 'node:fs'
writeFileSync('.claude/worktrees/autre-session/fichier.txt', String(Date.now()) + '\n')
writeFileSync('.superpowers/progress.md', String(Date.now()) + '\n')
writeFileSync('journaux/hooks/drain.log', String(Date.now()) + '\n')
process.exit(1)
`)
writeFileSync(join(bac, '.free-workers.json'), JSON.stringify({
  prompt: 'ne fais rien', judge: 'node juge.mjs', judgeFiles: ['juge.mjs'],
  writePaths: ['travail'], ignorePaths: ['journaux/hooks'], maxIterations: 3, timeoutSeconds: 15,
  proxy: 'http://127.0.0.1:1', probe: false,
}))

const r = spawnSync('node', [RUN, join(bac, '.free-workers.json')], { encoding: 'utf8', cwd: bac, timeout: 240_000 })
const journalPath = join(bac, '.free-workers', 'journal.jsonl')
const journal = existsSync(journalPath) ? readFileSync(journalPath, 'utf8') : ''
const echecs = []
if (r.status === 8) echecs.push('sortie 8 sur des écritures sous .claude/ et .superpowers/ — elles doivent être ignorées')
if (/périmètre d'écriture/.test(journal)) echecs.push("le journal mentionne « périmètre d'écriture »")
if (echecs.length) { console.error('ÉCHEC\n - ' + echecs.join('\n - ')); console.error(r.stderr?.slice(-800)); process.exit(1) }
console.log(`OK — code ${r.status}, .claude/ et .superpowers/ ignorés par le périmètre`)
