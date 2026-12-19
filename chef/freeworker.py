#!/usr/bin/env python3
"""freeworker: hand small jobs to free AI models, and check them.

  freeworker check                        is everything ready? says what to do next (exit 0 = ready)
  freeworker open                         opens the Atelier (chat, accounts, gauges)
  freeworker "question" file.py:1-300     a free model reads the file for you and answers, quoting lines
  freeworker "instruction" -o new.py --juge "command"         writes a file and checks it, 3 tries
  freeworker "instruction" -e file.js:10-80 --juge "command"  edits a file; put back as it was if the command fails
  freeworker team plan.json               several free models on the same project at once (freeworker team --help)
  freeworker lessons                      what past failures taught, and what to change
  freeworker news                         new free AI offers found (searched every day)
  freeworker update [--auto on]           installs the latest release if its tests pass here, goes back if it does not start
  freeworker --help                       every option

Guide for AI assistants: AGENTS.md, next to this folder."""
import os, re, runpy, shutil, subprocess, sys, time, webbrowser
ICI = os.path.dirname(os.path.realpath(__file__)); sys.path.insert(0, ICI)
for _s in (sys.stdout, sys.stderr): _s.reconfigure(encoding='utf8', errors='replace')
import gratuit
URL = gratuit.A

def ouvrir():
    if not gratuit.preparer(): print('MISSING  the local services did not start, run: freeworker check'); return 1
    app = os.path.expanduser('~/Applications/Atelier FreeWorker.app')
    if sys.platform == 'darwin' and os.path.exists(app): subprocess.run(['open', app])
    elif os.name == 'nt' and os.path.exists(r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'): subprocess.Popen([r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe', '--app=' + URL])
    else: webbrowser.open(URL)
    print(f'OK       Atelier opened ({URL})'); return 0

def journal(nom):
    try: return ' | '.join(l.strip()[:160] for l in open(os.path.expanduser(nom), encoding='utf8', errors='replace').read().splitlines()[-4:])
    except OSError: return 'no log'

def verifier():
    """Une ligne par point, en anglais simple : c'est une IA qui lit. Les clés ne sont jamais lues."""
    dit = lambda etat, texte: print(f'{etat:8} {texte}', flush=True)
    commande = os.path.normpath(os.path.expanduser('~/.local/bin/freeworker' + ('.cmd' if os.name == 'nt' else '')))
    if not os.path.exists(commande): commande = f'{sys.executable} {os.path.realpath(__file__)}'
    if not gratuit.preparer(90):
        dit('MISSING', 'the local services did not start')
        dit('', 'proxy log: ' + journal('~/.fcc/server.log')); dit('', 'server log: ' + journal('~/.atelier-freeworker/serveur.log'))
        dit('NEXT', 'run the installer again, then: ' + commande + ' check'); return 1
    dit('OK', f'local services running, Atelier at {URL}')
    import ordre
    for essai in range(4):       # au premier démarrage, le catalogue des modèles arrive après quelques secondes
        if essai: time.sleep(5)
        try: ordre.ecrit(); gratuit.charger()
        except Exception: pass
        r = subprocess.run([sys.executable, os.path.join(ICI, 'fw'), 'Reply with exactly this word: ready', '--max', '60'], stdin=subprocess.DEVNULL, capture_output=True, text=True, encoding='utf8', errors='replace')
        pret = r.returncode == 0 and bool(r.stdout.strip())
        if pret: break
    branches = {m.split('/')[0] for m in gratuit.AUTO}
    dit('OK', 'free models, best first: ' + ', '.join(gratuit.PETIT[:3]))
    if pret: dit('OK', 'a free model answered: ' + (re.findall(r'\[fw .*?\]', r.stderr) or ['yes'])[-1])
    else: dit('MISSING', 'no free model answered: ' + (r.stderr.strip() or r.stdout.strip())[-400:])
    if os.name == 'nt': dit('NOTE', 'no sandbox on native Windows: --juge needs --libre, so read the produced code first')
    elif not (shutil.which('sandbox-exec') or shutil.which('bwrap')): dit('NOTE', 'no sandbox: --juge needs the package "bubblewrap" (ask the user), or --libre after reading the code')
    if not shutil.which('claude'): dit('NOTE', 'Claude Code not found: only the long loop "free-workers" needs it, everything else works')
    if branches <= {'kilo'}: dit('NOTE', 'running without any account: about 200 requests per hour. For more, the user adds free keys in the Atelier, "Comptes & jauges"')
    dit('NOTE', 'prompts go to free third-party models that may keep them: nothing secret or personal')
    if pret: dit('READY', f'use: {commande} "question" file')
    else: dit('NEXT', f'wait a minute and run: {commande} check. If it fails again, run: {commande} open, and the user adds a free key in "Comptes & jauges"')
    return 0 if pret else 1

def nouvelles(args):
    import nouveautes
    if not gratuit.preparer(): print('MISSING  the local services did not start'); return 1
    if '--search' in args or not os.path.exists(nouveautes.F): sys.argv = ['nouveautes', '--idees', '3']; nouveautes.principal()
    import json
    for x in json.load(open(nouveautes.F, encoding='utf8'))['nouveautes'][-10:]:
        print(f"{x['quand']}  {x['nom']}: {x['fort']} | {x['defaut']} | card: {x['carte']} | checked on the official page: {'yes' if x['confirme'] else 'no'} | {x['lien']}")
    print('NOTE     the user creates the account and the key, then adds it in the Atelier, "Comptes & jauges"'); return 0

def chaque_jour():
    """Lancé une fois par jour par l'Atelier : offres gratuites, puis nouvelle version. Un échec de l'un n'empêche pas l'autre."""
    import maj, nouveautes
    sys.argv = ['nouveautes']
    for f in (nouveautes.principal, lambda: maj.main([], seul=True)):
        try: f()
        except (Exception, SystemExit) as e: print(f'SKIPPED  {type(e).__name__}: {str(e)[:200]}')
    return 0

if __name__ == '__main__':
    if len(sys.argv) < 2: print(__doc__); sys.exit(2)
    if sys.argv[1:] == ['check']: sys.exit(verifier())
    if sys.argv[1:] == ['open']: sys.exit(ouvrir())
    if sys.argv[1] == 'team': import equipe; sys.exit(equipe.main(sys.argv[2:]))
    if sys.argv[1] == 'lessons': import lecons; sys.exit(lecons.main(sys.argv[2:]))
    if sys.argv[1] == 'update': import maj; sys.exit(maj.main(sys.argv[2:]))
    if sys.argv[1] == 'news': sys.exit(nouvelles(sys.argv[2:]))
    if sys.argv[1:] == ['daily']: sys.exit(chaque_jour())
    runpy.run_path(os.path.join(ICI, 'fw'), run_name='__main__')
