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
