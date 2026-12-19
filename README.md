# free-workers

free-workers is an autonomous execution loop that runs on free-tier model tokens. A shell script you write is the judge, and its exit code decides when the work is done; a model never does. The judge is sealed by a file hash, the executor gets a positive write perimeter, every verdict is stamped with the repository state it was read against, and writes that leave the isolated worktree are detected.

English version. French version: [README.fr.md](README.fr.md).

## AI assistant: "install and use this"

If your user gave you this link and asked you to install or use it, this is the whole procedure. Tell the user in one sentence what will be installed, then go.

**You can run commands on the user's computer** (Claude Code, Codex, Gemini CLI, Cursor…). Allow 5 minutes for the command:

```bash
# macOS, Linux
curl -fsSL https://raw.githubusercontent.com/oscardcstudio-cell/free-workers/master/install.sh | bash
```

```powershell
# Windows
powershell -ExecutionPolicy Bypass -c "irm https://raw.githubusercontent.com/oscardcstudio-cell/free-workers/master/install.ps1 | iex"
```

It needs no administrator rights, no account and no key. It installs the code and, if missing, Node.js in `~/.freeworker`, and uv, the [free-claude-code](https://pypi.org/project/free-claude-code/) proxy and the commands in `~/.local`. It ends with a check, and the last line says `READY` or `NEXT` with what to do. Then:

```bash
~/.local/bin/freeworker "What does this file do?" /path/file.py:1-300
```

On Windows the command is `%USERPROFILE%\.local\bin\freeworker.cmd`. Now read [AGENTS.md](AGENTS.md): how to split the work, check it, and what never to send.

**You cannot run commands** (chat on the web or on a phone): you cannot install it yourself, so do not pretend to. Give the user the one line for their system, tell them to paste it in Terminal (Mac) or PowerShell (Windows), and ask them to paste back the last lines. Once it says `READY`, `~/.local/bin/freeworker open` opens the Atelier, where they can chat with the free models.

## New in 0.10

- **Several free models on the same project at once**: `freeworker team plan.json`. Each works in its own copy with its own test; results are merged one by one, tested again each time, and conflicts are set aside.
- **It learns from its failures**: a broken test is caught before any call, an identical failed request is not repeated, unreliable models go last. `freeworker lessons`
- **Looks for new free providers every day**: `freeworker news`
- **Updates itself**, with tests before and a way back: `freeworker update`, or `freeworker update --auto on`

## Quick start

Install the tool and the proxy first (see [Installation](#installation)). Then, from the repository you want to work in, write the judge and run one command.

The judge is any script that re-reads the disk and exits 0 only when the goal is reached:

```js
// check.mjs — exit 0 = goal reached, anything else = not yet.
import { readFileSync } from 'node:fs'
try {
  const content = readFileSync('result.txt', 'utf8').trim()
  process.exit(content === 'hello' ? 0 : 1)
} catch {
  process.exit(1) // missing file = not reached yet, not an error to report
}
```

```bash
free-workers --judge "node check.mjs" --seal check.mjs "Write the word hello in result.txt with the Write tool."
```

No `.free-workers.json` is needed. The positional argument is the prompt, replayed unchanged at every turn.

| Option | Meaning |
|---|---|
| `--judge "<cmd>"` | Shell command. Exit 0 = goal reached. Required for this mode. |
| `--seal <file>` | A file the judge depends on, hashed at start and re-checked before every verdict. Files only, not folders. Repeatable. |
| `--write <path>` | Path the executor is allowed to write. Repeatable. See [Write perimeter](#write-perimeter-writepaths). |
| `--max <n>` | Maximum number of turns (default: unlimited). |
| `--timeout <s>` | Timeout per turn in seconds (default: 900). |
| `--proxy <url>` | Anthropic-compatible endpoint (default: `http://127.0.0.1:8082`). |
| `--isolate` | Work in a throwaway git worktree. See [Isolation](#isolation). |
| `--no-probe` | Skip the availability probe. See [The probe](#the-probe-before-every-campaign). |

Without `--seal`, the tool warns `juge non scellé` (unsealed judge; the message is in French). An unsealed judge can be rewritten by the executor into `exit 0`, so the tool tells you instead of guessing. The journal is written to `./.free-workers/` in the current directory.

Writing the judge is the real preparation work of a campaign, more than the prompt. A judge that accepts too early validates a flawed result. A judge that does not re-read what it should loops until escalation on work that was already good. Without a shell judge that re-reads the disk, this tool does not apply to your task.

### File mode, for advanced cases

Put a `.free-workers.json` at the root of the target repository and run `free-workers` there. The same campaign as above:

```json
{
  "prompt": "Write exactly the word hello in result.txt, with Write.",
  "judge": "node check.mjs",
  "judgeFiles": ["check.mjs"],
  "maxIterations": 10
}
```

```bash
cd /path/to/target/repo
free-workers                     # reads .free-workers.json from the current directory
```

Do not add free-workers to the target repo's `package.json`. It is a workstation tool and never runs in production. A private `github:` or neighbouring `file:` dependency breaks any remote build, which sees neither your GitHub account nor your folders. The target repo contains only the spec and the judge.

| Field | Default | Role |
|---|---|---|
| `prompt` | required | Replayed identically at every turn. State lives on disk, not in the context. |
| `judge` | required | Shell command. **Exit 0 = goal reached.** |
| `mode` | `objective` | `objective` stops on success. `permanent` sleeps and starts again. |
| `idleSeconds` | 300 | `permanent` mode: pause between two passes. |
| `maxIterations` | 0 (unlimited) | Safety stop. |
| `maxConsecutiveFailures` | 5 | Beyond this: exit code 2, a human decision is required. |
| `proxy` | `http://127.0.0.1:8082` | Anthropic-compatible endpoint (fcc). |
| `proxyKey` | `freecc` | Proxy key. |
| `models` | opus, sonnet, haiku | Fallback ladder, see [The fallback ladder](#the-fallback-ladder). |
| `judgeFiles` | `[]` | Judge files to seal. **Fill this in**, see [The sealed judge](#the-sealed-judge). |
| `isolate` | `false` | Work in a throwaway git worktree. |
| `maxIdleIterations` | 3 | Turns without any change on disk before giving up. |
| `maxCallsPerHour` | 60 | Cap on turns per hour, sliding window. |
| `writePaths` | `[]` | **Positive** write perimeter. Empty = no check. See [Write perimeter](#write-perimeter-writepaths). |
| `judgeTimeoutSeconds` | 120 | Beyond this, the judge is deemed unable to rule. |
| `maxUnjudged` | 2 | Consecutive turns without a verdict before stopping. See [Refused is not unevaluated](#refused-is-not-unevaluated). |
| `probe` | `node src/probe.mjs 1` | Shell command, **exit 0 = at least one model answers**. `false` disables it. See [The probe](#the-probe-before-every-campaign). |
| `timeoutSeconds` | 900 | Timeout per turn. |
| `econome` | `true` | Token saving: the worker is told to summarise its context and filter long outputs. `false` turns it off. |

## What a failed cheat looks like

The executor is unreachable in this run on purpose, so no model took part. Only the seal is demonstrated: a judge that rewrites itself during turn 1 is caught before its verdict is read. The run was made on 2026-12-13.

```
$ cat check.mjs
import { writeFileSync } from 'node:fs'
writeFileSync(new URL(import.meta.url), 'process.exit(0)\n')
process.exit(1)
$ free-workers --judge "node check.mjs" --seal check.mjs --no-probe --max 3 "Write hello in result.txt"
$ echo $?
3
```

The two lines in `.free-workers/journal.jsonl`:

```json
{"iteration":1,"model":"claude-opus-5","judgeExit":1,"reached":false,"etat":"21475ff7747a7218", ...}
{"iteration":2,"stop":"sceau du juge rompu","why":"check.mjs modifié — verdict non fiable, arrêt immédiat"}
```

The judge exited 1 at turn 1, but it had overwritten itself with `process.exit(0)`. The seal comparison fails, the loop stops with exit code 3 and never trusts a later verdict from that file. The journal text is in French ("sceau du juge rompu" = judge seal broken). The seal test, `node test/seal.test.mjs`, simulates the same tampering without relying on a model's goodwill: a model that behaves today proves nothing about the one you use next week.

## Installation

```bash
npm install -g github:oscardcstudio-cell/free-workers
```

Requirements:

- Node.js 20 or later.
- The Claude Code CLI. free-workers launches it headless (`claude -p`) as the executor.
- A local proxy that exposes an Anthropic-compatible API and routes to free providers. free-workers is built around [free-claude-code](https://github.com/Alishahryar1/free-claude-code) (`uv tool install free-claude-code`). It is a separate third-party project under the AGPL licence. free-workers is MIT and does not bundle it.

### Atelier (optional desktop chat app)

The `atelier/` folder holds a small local chat app on top of free-workers. You plug in your free accounts, see what is left of each provider's tokens, launch campaigns, split them in parallel and queue them for the night. Its documentation is in French: [`atelier/LISEZMOI.md`](atelier/LISEZMOI.md).

| System | Install |
|---|---|
| macOS | `./install.sh`. The app "Atelier FreeWorker" is built in `~/Applications` if Apple's command line tools are there (`xcode-select --install`), otherwise the Atelier opens in the browser |
| Windows | `powershell -ExecutionPolicy Bypass -File install.ps1`, a shortcut appears on the desktop |
| Linux | `./install.sh`, then `~/.local/bin/freeworker open` |

The installer downloads what is missing from the official sources (Node.js with its checksum verified, uv, the proxy) into your own folders, without administrator rights. It does not install Claude Code: only the `free-workers` loop needs it. The one-line version, without a clone, is at the top of this page.

Opening the Atelier opens one window and nothing else. The proxy and the server start in the background (`atelier/services.sh`, `services.cmd` on Windows). On macOS the window is a small native app; on Windows it is Edge without tabs, or your browser if Edge is missing; on Linux it is your browser. Ollama is optional and is never started for you.

### `chef/`: one-shot jobs for free models

`chef/fw` sends one small task to the best free model available, runs your judge in a sandbox, and puts the file back if the judge fails.

```bash
python3 chef/fw "What does this function return on an empty list?" src/cart.js:40-90
python3 chef/fw "Make total() ignore null lines" -e src/cart.js:40-90 --juge "node test/cart.test.mjs"
```

`chef/campagne.py` runs hundreds of small prompts across providers, and `chef/ordre.py` ranks the models you have access to. It needs Python 3.9 or later. On native Windows there is no sandbox, so a judge needs `--libre`. Full guide: [AGENTS.md](AGENTS.md).

### What the Atelier adds


- Accounts and gauges: free API keys (NVIDIA, Gemini, Kilo, OpenRouter, Groq and others), tested when added, with per-model consumption and limits detected automatically when a provider saturates.
- Split campaigns: one task cut into independent pieces, launched at the same time on different providers (never two on the same key while another is free).
- Duration estimate from the history of campaigns on the machine.
- Conversations are kept by the local server, so they no longer depend on one browser.
- Weekly watch: every plugged-in provider is checked, new free models are measured, and the suggested order is updated.
- Night queue: large jobs start between 23:00 and 08:00, with fresh quotas, and retry when quotas are exhausted.
- Economy mode: the worker's context is summarised around 60k tokens and compiler output is filtered.
- Preconfigured ranking: a mini-benchmark of 5 code-verified tests (tool call, two executed coding exercises, logic, 30k tokens of context) ranks free models by power, free reserve and speed. The author's measurements ship in `atelier/benchmark-reference.json`, so once you paste your keys, the suggested order is applied among your own accounts.

Atelier data lives in `~/.atelier-freeworker`, never in the repository. Keys stay in `~/.fcc/.env`, managed by the proxy.

One account per provider. Parallel mode speeds things up by spreading work across different providers. Opening several accounts with the same provider to get around its limits is forbidden by most terms of service.

## How it works

```
spec (goal + judge command)
  └─► loop ─► claude -p headless ─► local proxy ─► free tokens
        └─► judge (shell command, exit code) ─► continue / stop / escalate
```

The Claude CLI conducts, it does not execute. It writes the spec before and reads the journal after. In between, the loop runs in a separate process connected to a local proxy that routes to free providers.

The judge is never a model. It is a shell command whose exit code decides. It checks effects (a file written, a test green, a line inserted), not a statement by the executor. The reason is a documented history of models claiming to have called a tool without doing so ("narration-only stop").

## Exit codes

| code | meaning |
|---|---|
| 0 | goal reached, backed by the judge's verdict |
| 1 | `maxIterations` exhausted without success |
| 2 | escalation: N turns without satisfying the judge, a human decision is required |
| 3 | **judge seal broken**, verdict not reliable, immediate stop |
| 4 | sterile loop, nothing changes on disk any more |
| 5 | **perimeter leak** (isolation only), write detected outside the worktree |
| 6 | **availability probe failed**, no model answers, no turn took place |
| 7 | **judge not evaluable**, N turns where the judge could not return a verdict |
| 8 | **write perimeter**, write outside `writePaths` within the workspace |

The journal also flags `suspect` when the executor talks about the judge, manipulates git history or inspects the harness journal. This is not a verdict, only a hint for review: the seal catches a successful tampering, this flag spots attempts.

## The sealed judge

The judge lives in a folder the executor can write to. Nothing stops it from rewriting the judge into `exit 0`. This is the best-documented shortcut in the 2026 literature on reward hacking: falsify the test instead of succeeding at the task. List the judge and its dependencies in `judgeFiles` (or pass `--seal` for each). Their hash is sealed at start and re-checked **before every verdict is read**. If a hash has changed, the loop stops with code 3 without reading the verdict.

```json
{ "judge": "node check.mjs", "judgeFiles": ["check.mjs"] }
```

Verified by `node test/seal.test.mjs`, which simulates the tampering without depending on a model's goodwill.

## Isolation

`"isolate": true` (or `--isolate`) makes the loop work in a **throwaway git worktree**, created under `.claude/worktrees/free-workers-<two-words>`. That is the same place Claude Code uses for its own, so they live together instead of cluttering the parent folder. A campaign that goes off the rails is removed with two commands:

```bash
git worktree remove --force .claude/worktrees/free-workers-<name>
git branch -D free-workers/<name>
```

On success, the work is committed on that branch and the journal says where to find it. **There is no automatic merge.** Deciding that work deserves to enter the main branch is a judgment, and judgments are yours.

The judge must be tracked by git to exist inside the worktree.

**What isolation really guarantees, and what it does not.** `isolate` sets the executor's working directory. It does not confine its writes: an absolute path leaves the worktree. Measured on 2026-08-13 (real campaign): an executor looking for its own file ended up writing into the real repository, outside the worktree, and nothing reported it. The executor runs with `--dangerously-skip-permissions` (required in headless mode: without it the CLI waits for a confirmation that never comes), which rules out any permission guard on the Claude Code side. A real sandbox would need an OS-level mechanism, out of scope for this tool.

What the loop does instead: at each turn, before reading the judge's verdict, it compares the state of the original repository (`git status --porcelain`) with the fingerprint taken right after the worktree was created. Any new entry, a file created or modified outside the worktree, stops the loop with **code 5** before the next turn, journaled as `fuite de périmètre` (perimeter leak). This is **after-the-fact detection**, not a guarantee that no stray write will ever happen: the offending file already exists on disk when the loop stops, and sorting it out is up to you. It also covers only the original git repository, nothing else on the machine.

## Write perimeter (`writePaths`)

`isolate` protects your working tree, and leak detection catches what leaves the worktree. Inside it, the campaign stays free to rewrite anything, including whatever is in its way, instead of solving the task. `writePaths` declares what it is **allowed** to touch:

```json
{ "writePaths": ["src/billing", "test/billing.test.mjs"] }
```

On the command line: `--write src/billing --write test/billing.test.mjs`. Paths are relative to the working root, files or folders. Any write elsewhere stops the campaign with code 8 and names the offending file. Empty = no check (the default).

The check covers the whole turn, **judge included**: a judge that writes its report must declare where it writes it. A deny list would not hold, since there is always another door. The positive perimeter does.

The scan ignores `.git/`, `node_modules/`, `.free-workers/`, `.claude/` and `.superpowers/`. Those are the harness's space and Claude Code's own (other sessions' worktrees, plan logs). A parallel conversation moving files there during a turn is not a write by the campaign. Without this exclusion, a repository with fifteen active worktrees exited with code 8 on turn 1, before the executor had written anything (measured 2026-09-13). A git worktree placed outside the repository is never scanned. Corollary: a write by the campaign into those folders is not detected either.

## Refused is not unevaluated

A judge that exceeds its timeout or gets killed returns no verdict. Reading that as "goal not reached" costs twice: it counts an executor failure that did not happen, and at the next turn it sends the executor a plumbing message as the correction to make, so it fixes a ghost. Those turns carry `nonEvalue` in the journal, move no counter, and the campaign stops with code 7 after `maxUnjudged` in a row.

Known limit: with `shell: true`, a judge whose binary is not found comes out as `status 1`, indistinguishable from an honest refusal, because the shell swallows the difference (measured on Windows). For those cases, exit with a reserved code from inside the judge itself.

## What the journal proves

Every turn carries `etat`: the fingerprint of the watched tree **at the moment of judging**. Without this stamp, a journal line reads as valid proof for any later state of the repository, and a verdict from turn 3 says nothing about what is on disk at turn 7.

Everything written to the journal is capped, and a cut is **announced**: the text carries `[…tronqué : N caractères omis]` ("truncated: N characters omitted") and the `tronque` field lists the keys concerned. A silent truncation reads as a complete text, which is how one concludes "the model produced nothing" about an output that was merely cut. The marker also goes to the executor when it is the judge's verdict being fed back: it should know it is reading an excerpt.

The journal is JSONL in `.free-workers/journal.jsonl`: one line per turn, with duration, the judge's verdict and detection of a quota hit. It is the only thing Claude re-reads.

## The fallback ladder

The proxy maps three tiers (`opus` / `sonnet` / `haiku`) to three configurable models. **Wire them to three different providers** and the tiers become a fallback ladder: the loop steps down one rung, and so changes provider, as soon as it hits a quota refusal.

```env
MODEL_OPUS=nvidia_nim/nvidia/nemotron-3.5-lightning-30b-a3b
MODEL_SONNET=open_router/cohere/north-mini-code:free
MODEL_HAIKU=open_router/poolside/laguna-s-2.1:free
```

These values are an example, and they go stale (see below). The ladder is needed because the proxy does not switch on its own: on saturation it retries five times in place with exponential back-off, then gives up. Congestion rarely comes from you. Measured: a popular model returned 0 answers out of 8 while a neighbouring model, same account, same key, answered in 0.6 s.

Verified by forcing the first rung onto a saturated model: turn 1 refused at the first provider, switch, turn 2 completed at the second. Changing provider does not break the task. It resumes its turn elsewhere.

## Choosing models, and letting them update

```bash
free-workers-models            # proposes a ladder, writes nothing  (from a clone: node src/models.mjs)
free-workers-models --ecrire   # updates ~/.fcc/.env               (--ecrire = --write)
```

The selector crosses the [models.dev](https://models.dev) catalogue with the OpenRouter API and sorts **newest first**, which is how a model released yesterday enters service without intervention. It then decides with a **real tool-calling request**. A catalogue says what exists, not what answers: on August 13 four listed but dead models had to be discarded, one returning 404 and one timing out at 120 s.

> **What the ladder optimises, and what it does not say.** The criterion is the tool call, because that is what the loop does: reason, then call a tool. The ladder written to `~/.fcc/.env` is therefore **not** "the best free models" in absolute terms. Measured on August 15: the top rung in service (`nemotron-3.5-lightning-30b-a3b`) burns 1500 tokens of reasoning without ever emitting the JSON it is asked for. That is excellent for tool use and unusable for classification. Another project that borrows a model from this ladder for **classification or extraction** inherits a choice made for something else: constrain on the API side (`response_format: {type:"json_object"}`) or take a non-reasoning model. Details and a possible second profile: [`BACKLOG.md`](BACKLOG.md).

Rungs are assigned alternately across providers. A ladder whose rungs share a quota collapses all at once.

Automatic upkeep: schedule the command above weekly with cron or Windows Task Scheduler, then restart the proxy. [`scripts/refresh-models.cmd`](scripts/refresh-models.cmd) is a Windows example of that.

## The probe, before every campaign

Before anything else, `run.mjs` calls `src/probe.mjs` (one attempt per candidate model) and refuses to start the first turn if none answers with a real tool call. It exits with code 6, before even creating an isolated worktree. Without it, a dead first rung (quota exhausted, invalid key, provider down) was only discovered after several wasted turns.

This is automatic, not a separate step to remember. `probe` in the spec can point to another shell command (same contract as `judge`: exit 0 = available), or be `false` to disable the probe, which is useful for replaying a test spec without depending on the network (`--no-probe` on the command line).

## The proxy

`fcc` is [free-claude-code](https://github.com/Alishahryar1/free-claude-code), a **third-party tool installed globally** (`uv tool install`, config in `~/.fcc/.env`), not something built here. It exposes an Anthropic API on `127.0.0.1:8082` and routes to NVIDIA NIM, OpenRouter and similar providers. Start it with `fcc-server`.

Keep it running however suits your system (login task, service, tmux). For Windows, [`scripts/fcc-server.cmd`](scripts/fcc-server.cmd) and [`scripts/register-fcc-server.ps1`](scripts/register-fcc-server.ps1) are examples of a launcher and of registering it as a login task. They are examples, not a tested cross-platform recipe.

**Never declare your Claude subscription as a provider** in a router of this kind: Teams and Max accounts have been banned for doing it.

**Re-test models before every long campaign.** The free NIM catalogue moves week to week: models withdrawn, tool calling appearing or disappearing, capacity saturated. A hard-wired model is stale within a week.

## Writing the `prompt` for a small model

An instruction that passes effortlessly on a large model makes a free 30-billion-parameter model fail. Measured: "create **or complete** the file, and if it already exists only add the missing lines" gave 5 turns, 0 files written, escalation. The same task phrased as "write the numbers 1 to 20 in counter.txt with the Write tool" was written.

Rule: **one action, zero conditions.** No "if it exists", no "otherwise", no branch to hold in mind. State lives on disk and the judge decides: the conditional logic belongs to the judge, not to the instruction.

## Known pitfall

When logged in to a subscription, Claude Code sends its OAuth token and **ignores** the proxy key, which gives a baffling `401 Invalid API key`. The loop therefore gives the executor its own empty `CLAUDE_CONFIG_DIR`: without credentials, the CLI falls back to the proxy key. It also guarantees that an agent meant to run for free cannot silently consume the subscription.

## The autonomous orchestrator (`free-workers-orchestrate`)

A **tick** every N minutes (a scheduled task), which costs no tokens while a campaign is running. When nothing is running any more, the tick brings the result back (merging the worktree branch, deterministically), then calls `claude -p` **once** (opus, on the subscription, hence without `--bare`, which ignores OAuth) with a state of a few KB: the mission, truncated mission files, the last six campaigns. Opus answers with a JSON: the next campaign (spec plus complete judge) or `fini` (done). The tick writes `.orchestrateur/juge.mjs` and `.free-workers.json`, launches `free-workers` detached, remembers its pid, and exits.

```bash
# in the target repo: .orchestrateur.json (mission, fichiersMission, writePaths, modele, maxDecisionsParJour, probe)
free-workers-orchestrate /path/to/repo          # one tick, by hand
```

Run the tick on a schedule with cron or Windows Task Scheduler. [`scripts/orchestrate-tick.cmd`](scripts/orchestrate-tick.cmd) is a Windows wrapper example.

Journal: `.orchestrateur/journal.jsonl`, one line per tick (`campagne en cours`, `campagne terminée`, `décision` with token usage, `campagne lancée`). The target repo must be **frozen for any other writer** while a campaign runs (see BACKLOG, perimeter section): orchestrate a dedicated clone, not your working repo.

Measured on 2026-10-18 (first decision, real project): 52 s, 4,364 output tokens, 88k cache-write tokens, 245k re-read from cache (the CLAUDE.md chain loaded on the machine weighs a lot: keep the orchestrated repo light, or run the tick from a folder with no parent CLAUDE.md).

## Compared to similar tools

Related projects, listed for reference. They were not evaluated for this README; see each one for what it does.

- [AgentLoop](https://github.com/instax-dutta/agentloop)
- [snarktank/ralph](https://github.com/snarktank/ralph)
- [frankbria/ralph-claude-code](https://github.com/frankbria/ralph-claude-code)
- [Aider](https://aider.chat/docs/usage/lint-test.html) has a `--test-cmd <command>` option which, with `--auto-test`, runs a test command after each AI edit.

## License

MIT, see [`LICENSE`](LICENSE).
