# Guide for the orchestrating AI

You are an AI assistant (Claude, Codex, Gemini, a local agent: any tool that can run shell commands). This repository lets you hand work to **free-tier models** and spend your own tokens only on deciding and checking. You are the conductor: you split, you write the judge, you read the result. The free models play.

Paths below are relative to this repository. The commands work from any folder.

## Setup, once

1. The user runs `./installer-mac.sh` (macOS) or `installer-windows.ps1` (Windows), or installs by hand (see README, Installation).
2. The user opens the Atelier, "Comptes & jauges", and pastes at least one free key. **Never ask for a key in the chat, never read `~/.fcc/.env`.**
3. Check: `python3 chef/ordre.py` prints the models you can use, best first. It only lists providers the user has plugged in.

`chef/` needs Python 3.9+ and no package. It starts the proxy and the local server by itself, with nothing on screen.

## Choose the tool

| Work | Tool |
|---|---|
| Understand a long file or log | `chef/fw "precise question" file.py:1-900` |
| Create one small checkable file | `chef/fw "instruction" context.py -o new.py --juge "command"` |
| Change an existing file | `chef/fw "instruction" -e file.js:120-300 --juge "command"` |
| Harder reasoning | add `--fort` |
| Many similar small questions | `chef/campagne.py` (below) |
| A job that needs tools and several turns | `free-workers --judge "command" --seal judge.mjs "instruction"` (see README) |

`--juge` is a shell command that exits 0 only if the result is right. With `-e` it is mandatory: if it fails, the file goes back to what it was. On success `fw` prints the changed lines.

On Windows, write `python chef\fw …`.

## The loop

1. **Split** into pieces of one file or one function. One piece, one call.
2. **Write the judge yourself, first**, and check that it fails on the current state. Never let the worker write its own judge.
3. **Call `fw`** with the exact instruction and only the useful lines as context.
4. **Read the lines it changed or quoted.** A passing judge proves only what the judge tests.
5. Two failures on the same piece: cut it smaller, or do it yourself.

A call usually takes 1 to 35 seconds. Run it in the background and move on to something else.

## Campaigns

```python
import sys; sys.path.insert(0, 'PATH/free-workers/chef')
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
