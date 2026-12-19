# Guide for the orchestrating AI

You are an AI assistant (Claude, Codex, Gemini, a local agent: any tool that can run shell commands). This repository lets you hand work to **free-tier models** and spend your own tokens only on deciding and checking. You are the conductor: you split, you write the judge, you read the result. The free models play.

Paths below are relative to this repository. The commands work from any folder.

## Setup, once

Try `~/.local/bin/freeworker check` first. If it is not there, and your user asked you to install or use FreeWorker, run (allow 5 minutes):

- macOS, Linux: `curl -fsSL https://raw.githubusercontent.com/oscardcstudio-cell/free-workers/master/install.sh | bash`
- Windows: `powershell -ExecutionPolicy Bypass -c "irm https://raw.githubusercontent.com/oscardcstudio-cell/free-workers/master/install.ps1 | iex"`

From a clone, `./install.sh` or `install.ps1` uses the clone itself. Running it again updates.

`freeworker check` prints one line per point: `OK`, `NOTE`, `MISSING`, and last `READY` or `NEXT` with what to do. It starts the proxy and the local server by itself, with nothing on screen.

It works at once without any account, on Kilo's anonymous free models (about 200 requests per hour). For more models and more speed, run `freeworker open`: the user pastes free keys in "Comptes & jauges". **Never ask for a key in the chat, never read `~/.fcc/.env`.**

If the user wants you to use it in later sessions too, offer to add this line to their instruction file (`CLAUDE.md`, `AGENTS.md`, `GEMINI.md`), and add it only if they say yes:

> For small checkable jobs and for reading long files, try `~/.local/bin/freeworker` first (guide: `~/.freeworker/app/AGENTS.md`). Nothing secret or personal goes through it.

`freeworker` is `chef/fw` plus `check` and `open`: same options. On Windows: `%USERPROFILE%\.local\bin\freeworker.cmd`.

## Choose the tool

| Work | Tool |
|---|---|
| Understand a long file or log | `freeworker "precise question" file.py:1-900` |
| Create one small checkable file | `freeworker "instruction" context.py -o new.py --juge "command"` |
| Change an existing file | `freeworker "instruction" -e file.js:120-300 --juge "command"` |
| **Several independent changes in one project** | `freeworker team plan.json` (below): they run at the same time |
| Harder reasoning | add `--fort` |
| Many similar small questions | `chef/campagne.py` (below) |
| A job that needs tools and several turns | `free-workers --judge "command" --seal judge.mjs "instruction"` (see README) |

`--juge` is a shell command that exits 0 only if the result is right. With `-e` it is mandatory: if it fails, the file goes back to what it was. On success it prints the changed lines.

## The loop

1. **Split** into pieces of one file or one function. One piece, one call.
2. **Write the judge yourself, first**, and check that it fails on the current state. Never let the worker write its own judge.
3. **Call `freeworker`** with the exact instruction and only the useful lines as context.
4. **Read the lines it changed or quoted.** A passing judge proves only what the judge tests.
5. Two failures on the same piece: cut it smaller, or do it yourself.

A call usually takes 1 to 35 seconds. Run it in the background and move on to something else.

## Several changes at once: use the team

Free models are slow one after the other. As soon as a job splits into two or more independent changes, do not run them in a row: write a plan and run the team. Each task gets its own copy of the project (git worktree) and starts on a different provider. Those that pass are merged one by one, the judges run again after each merge, and what breaks or conflicts is set aside instead of damaging the project.

```json
{
  "judge": "npm test",
  "tasks": [
    {"name": "dates", "do": "precise instruction, with expected values", "edit": "src/dates.js:10-80", "read": ["src/types.js"], "judge": "node tests/dates.test.js"},
    {"name": "export", "do": "...", "create": "src/export.js", "judge": "node tests/export.test.js", "after": ["dates"]}
  ]
}
```

1. Commit first: the copies start from the last commit. Write the judges yourself and commit them too.
2. One task = one file and its own judge, failing now, exit 0 when done. `judge` at the top is optional: it passes today and must keep passing.
3. `freeworker team plan.json` puts the result on a new branch and prints the command to read it. Read the diff, then merge. `--apply` does the merge for you.
4. Tasks printed `ASIDE` are yours: the reason is on the line.

## It learns from failures

Failures are remembered on this computer, so the same mistake is not paid twice:

- a judge that cannot run (missing command, file or option) is detected before any model is called;
- the same request that already failed starts on a stronger model with the previous error; after two failures it is refused until you change the instruction, the range or the judge (`--force` to insist);
- a model whose work is often rejected is tried last; a team stops when the same failure comes back three times.

`freeworker lessons` shows what was learned and what to change. Read it before a long campaign. Learned the hard way: give the expected values, never let the model guess them; run every judge once by hand; try 10 items before launching hundreds; run one campaign at a time; do not ask free models to find bugs by reading code, ask them to write tests that are executed.

## New offers and updates

The Atelier looks for new free providers every day (`freeworker news`). Creating an account or a key is always the user's action. `freeworker update` installs the latest release only if its tests pass on this computer, and goes back if it does not start. Ask the user before turning on `freeworker update --auto on`.

## Campaigns

```python
import os, sys; sys.path.insert(0, os.path.expanduser('~/.freeworker/app/chef'))
import campagne, gratuit
gratuit.preparer()                         # starts the services if needed, loads the model order
jobs = {'key1': 'full prompt 1', 'key2': 'full prompt 2'}
r = campagne.campagne(jobs, gratuit.AUTO, lambda key, text: text.startswith('{'), 'results.jsonl', tag='my-run', heures=6)
```

It asks several providers at once, one request at a time each. It tries 10 answers before going on, drops providers that are down or always wrong, stops at the end time, and resumes from `results.jsonl` if restarted. Run one campaign at a time.

## Do not delegate

- Secrets, personal data, private client code. Prompts go to third parties whose free offers may keep them and train on them.
- What `grep` or one command answers exactly, and any list that must be complete: small models forget items.
- Taste, design, product decisions, and any change no test can judge.
- "Find the bugs by reading this code". Measured over one night: more than 500 reports, none confirmed. Have the workers write tests and fuzzers, then **run** those.

## Rules that protect the user

- Never call the proxy directly. Go through `chef/` or the Atelier: they share the slots, count the tokens and block models that could be billed.
- Never hard-code a model name. Use `gratuit.PETIT`, `GROS`, `FORT` or `AUTO`, recomputed every day.
- Do not loosen `payant()` in `chef/gratuit.py`. Alibaba models are blocked until the user lists the ones with a free quota in `~/.atelier-freeworker/alibaba-gratuits.json`.
- Never plug a Claude subscription into the proxy, and never open several accounts with one provider.
- The judge runs in a sandbox with no network and no writing outside the current folder, the target's folder and temp folders: `sandbox-exec` on macOS, `bubblewrap` on Linux. Native Windows has none: `--juge` then needs `--libre`, so read the code before you run it, or use WSL.

## Tests

`npm test`, `npm run test:atelier`, `python3 chef/test_campagne.py` (no real model call).
