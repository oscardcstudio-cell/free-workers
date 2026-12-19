#!/usr/bin/env python3
"""freeworker team: several free models work on the SAME project at the same time.

  freeworker team plan.json                    results go to a new branch, your files are not touched
  freeworker team plan.json --apply            then brings that branch into your current branch (fast-forward only)

plan.json (paths are relative to the root of the git repository):
  {
    "judge": "npm test",                       optional: passes today and must keep passing after each merge
    "tasks": [
      {"name": "dates", "do": "precise instruction", "edit": "src/dates.js:10-80",
       "read": ["src/types.js"], "judge": "node tests/dates.test.js"},
      {"name": "export", "do": "...", "create": "src/export.js", "judge": "...", "after": ["dates"], "strong": true}
    ]
  }
One task = one file, edited ("edit") or new ("create"), with its own judge: a command that fails now and exits 0 when done.
"after": wait for these tasks and start from their result. "strong": better reasoning, slower.

Each task works in its own copy (git worktree). Those that pass are merged one by one; after each merge the judges run
again, and a merge that breaks something is undone. A task that conflicts is redone once on top of the others, then set aside.

Options: --project DIR  --parallel N (default: one per free provider, 2 to 6)  --max SECONDS per task (600)
         --judge-max SECONDS (300)  --libre (judges without sandbox, needed on native Windows: read the code first)
Commit your work first: the copies start from the last commit. Exit: 0 all merged, 1 some set aside, 2 nothing started."""
import argparse, contextlib, importlib.machinery, importlib.util, json, os, re, shutil, signal, subprocess, sys, threading, time
ICI = os.path.dirname(os.path.realpath(__file__)); sys.path.insert(0, ICI)
import gratuit, lecons
_l = importlib.machinery.SourceFileLoader('fw_module', os.path.join(ICI, 'fw')); _s = importlib.util.spec_from_loader('fw_module', _l)
fw = importlib.util.module_from_spec(_s); _b, sys.dont_write_bytecode = sys.dont_write_bytecode, True; _l.exec_module(fw); sys.dont_write_bytecode = _b
DOSSIER = os.path.expanduser('~/.atelier-freeworker/equipe')

class Refus(Exception): pass          # plan ou projet inutilisable : rien n'a commencé

def git(ou, *args, rate=False):
    """Identité et réglages à nous : ni signature, ni crochets du projet. Lève si git échoue, sauf rate=True."""
    r = subprocess.run(['git', '-c', 'user.name=FreeWorker', '-c', 'user.email=freeworker@localhost', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=' + os.path.join(DOSSIER, 'sans-crochets'), '-C', ou, *args],
        capture_output=True, text=True, encoding='utf8', errors='replace', stdin=subprocess.DEVNULL)
    if r.returncode and not rate: raise RuntimeError(f'git {args[0]}: {(r.stderr or r.stdout).strip()[-300:]}')
    return r if rate else r.stdout.strip()

def chemin(p, racine):
    """Un chemin du plan : relatif, dans le projet (liens suivis), hors de .git."""
    f = fw.plage(p)[0] if isinstance(p, str) and p else ''
    f = re.sub(r':\d+-\d+$', '', f).replace('\\', '/')
    r, vrai = os.path.realpath(racine), os.path.realpath(os.path.join(racine, f))
    if not f or os.path.isabs(f) or not vrai.startswith(r + os.sep) or '.git' in f.lower().split('/') or '..' in f.split('/'): raise Refus(f'path outside the project: {p!r}')
    return os.path.normpath(f).replace('\\', '/')

def verifier_plan(plan, racine):
    T = plan.get('tasks') if isinstance(plan, dict) else None
    if not isinstance(T, list) or not T or not all(isinstance(t, dict) for t in T): raise Refus('the plan needs "tasks": a list of objects')
    suivis, noms, crees = set(git(racine, '-c', 'core.quotePath=false', 'ls-files').split('\n')), set(), set()
    for t in T:
        n = t.get('name')
        if not isinstance(n, str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{0,39}', n) or n.lower() in noms: raise Refus(f'each task needs its own "name" (letters, digits, - and _): {n!r}')
        noms.add(n.lower())
        for c in ('do', 'judge'):
            if not isinstance(t.get(c), str) or not t[c].strip(): raise Refus(f'{n}: "{c}" is missing')
        if bool(t.get('edit')) == bool(t.get('create')): raise Refus(f'{n}: give "edit" or "create", one of them')
        t['fichier'] = f = chemin(t.get('edit') or t['create'], racine)
        if t.get('create'):
            if os.path.lexists(os.path.join(racine, f)) or f in crees: raise Refus(f'{n}: {f} already exists or is created twice')
            crees.add(f)
        for k in ('read', 'after'):
            if not isinstance(t.setdefault(k, []), list): raise Refus(f'{n}: "{k}" is a list')
    par = {t['name']: t for t in T}
    def avant(t, vus=()):       # tout ce qui doit être fini avant t
        if t['name'] in vus: raise Refus(f'{t["name"]}: "after" goes round in circles')
        for a in t['after']:
            if a not in par: raise Refus(f'{t["name"]}: unknown task in "after": {a!r}')
        return set(t['after']).union(*(avant(par[a], (*vus, t['name'])) for a in t['after']))
    for t in T:
        dispo = suivis | {par[a]['fichier'] for a in avant(t)}
        for p in ([t['edit']] if t.get('edit') else []) + t['read']:
            if chemin(p, racine) not in dispo: raise Refus(f'{t["name"]}: {p} is not in the last commit (commit it, or add the task that creates it to "after")')
    return T

class Equipe:
    def __init__(self, racine, plan, parallele=0, maxi=600, juge_max=300, libre=False, ouvrier=None, dire=print):
        r = git(racine, 'rev-parse', '--show-toplevel', rate=True)
        if r.returncode: raise Refus('the project must be a git repository with at least one commit')
        self.racine = os.path.realpath(r.stdout.strip()); self.libre, self.maxi, self.juge_max, self.ouvrier = libre, maxi, juge_max, ouvrier or self.modele
        r = git(self.racine, 'rev-parse', 'HEAD', rate=True)
        if r.returncode: raise Refus('the project must be a git repository with at least one commit')
        self.base = self.tete = r.stdout.strip()
        if git(self.racine, 'status', '--porcelain', '--untracked-files=no'): raise Refus('uncommitted changes: commit them first, the copies start from the last commit')
        self.taches, self.juge = verifier_plan(plan, self.racine), plan.get('judge')
        f = {m.split('/')[0] for m in gratuit.PETIT + gratuit.GROS}
        self.n = min(6, parallele or max(2, len(f)), len(self.taches)); self.places = threading.Semaphore(self.n)
        self.id = time.strftime('%m%d-%H%M%S-') + os.urandom(2).hex(); self.branche = 'freeworker/' + self.id
        self.d = os.path.join(DOSSIER, self.id); self.etat, self.reunies, self.gardees, self.enfants, self.rates = {}, [], [], set(), []
        self.v_git, self.v_fusion, self.v_dire, self.finie, self.dire = threading.Lock(), threading.Lock(), threading.Lock(), {t['name']: threading.Event() for t in self.taches}, dire

    def pareil(self):      # une nuit, 74 fois la même erreur : on s'arrête à 3
        return len(self.rates) >= 3 and not self.reunies and len(set(self.rates[-3:])) == 1

    def dit(self, etat, texte):
        with self.v_dire: self.dire(f'{etat:8} {texte}')

    def copie(self, nom, depart, branche=None):
        ou = os.path.join(self.d, nom)
        with self.v_git: git(self.racine, 'worktree', 'add', '-q', *(['-b', branche] if branche else ['--detach']), ou, depart)
        for lien in ('node_modules', '.venv', 'venv'):      # dépendances installées, hors de git : partagées, jamais commitées
            if os.path.isdir(os.path.join(self.racine, lien)) and not os.path.lexists(os.path.join(ou, lien)):
                with contextlib.suppress(OSError): os.symlink(os.path.join(self.racine, lien), os.path.join(ou, lien), target_is_directory=True)
        return ou

    def jeter(self, ou):
        for lien in ('node_modules', '.venv', 'venv'):      # le lien d'abord, pour ne jamais effacer les vraies dépendances
            if os.path.islink(os.path.join(ou, lien)): os.unlink(os.path.join(ou, lien))
        with self.v_git: git(self.racine, 'worktree', 'remove', '--force', ou, rate=True)

    def modele(self, t, ou, rang, plage_ok):
        """Un modèle gratuit fait la tâche dans la copie `ou`, par fw. Rend (réussi, message)."""
        a = [sys.executable, os.path.join(ICI, 'fw'), t['do'], *t['read'], '--juge', t['judge'], '--max', str(self.maxi)]
        a += ['-e', t['edit'] if plage_ok else t['fichier']] if t.get('edit') else ['-o', t['fichier']]
        a += ['--fort'] * bool(t.get('strong')) + ['--libre'] * self.libre
        p = subprocess.Popen(a, cwd=ou, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding='utf8', errors='replace', env={**os.environ, 'FREEWORKER_RANG': str(rang)})
        self.enfants.add(p)
        try: s = p.communicate()[0]
        finally: self.enfants.discard(p)
        info = re.findall(r'\[fw (\S+ \d+s)', s)
        return p.returncode == 0, info[-1] if p.returncode == 0 and info else s.strip()[-400:]

    def juger(self, cmd, ou, fichier='.'):
        return fw.juger(cmd, os.path.join(ou, fichier), self.libre, ou, self.juge_max)

    def reunir(self, t, commit):
        """Ajoute un travail à la branche commune, rejoue les juges, annule tout si l'un casse. Rend '' ou la raison."""
        with self.v_fusion:
            git(self.commun, 'reset', '-q', '--hard', self.tete); raison = ''
            if git(self.commun, 'cherry-pick', commit, rate=True).returncode:
                git(self.commun, 'cherry-pick', '--abort', rate=True); raison = 'conflicts with work already merged'
            else:
                juges = [(t['name'], t['judge'], t['fichier'])] + [('project', self.juge, '.')] * bool(self.juge) + [(x['name'], x['judge'], x['fichier']) for x in self.reunies]
                for qui, cmd, f in juges:
                    git(self.commun, 'reset', '-q', '--hard')       # un juge a pu toucher à des fichiers
                    ok, msg = self.juger(cmd, self.commun, f)
                    if not ok: raison = f'once merged, the judge of "{qui}" fails: {msg.strip()[-300:]}'; break
            if raison: git(self.commun, 'reset', '-q', '--hard', self.tete); return raison
            self.tete = git(self.commun, 'rev-parse', 'HEAD'); self.reunies.append(t); return ''

    def tache(self, t, rang):
        nom, raison, commit = t['name'], '', None
        try:
            for a in t['after']: self.finie[a].wait()
            rates = [a for a in t['after'] if self.etat.get(a) != 'MERGED']
            if rates: self.etat[nom] = 'ASIDE'; self.dit('ASIDE', f'{nom}: not started, it needs {", ".join(rates)}'); return
            with self.places:
                if self.pareil(): raison = 'not started, the same failure keeps coming back: fix it first'; return
                for essai in range(2):
                    with self.v_fusion: depart = self.tete if essai or t['after'] else self.base
                    ou = self.copie(f'{nom}-{essai}', depart)
                    try:
                        ok, msg = self.juger(t['judge'], ou, t['fichier']) if not essai else (False, ''); casse = '' if ok else lecons.test_casse(msg, t['fichier'])
                        if casse: lecons.note_cause('broken judge'); raison = 'its judge cannot run, no model called: ' + casse; break
                        if ok: self.dit('NOTE', f'{nom}: its judge already passes before any work, so it proves little')
                        git(ou, 'reset', '-q', '--hard')
                        os.makedirs(os.path.dirname(os.path.join(ou, t['fichier'])), exist_ok=True)
                        intact = depart == self.base or not git(ou, 'diff', '--name-only', self.base, depart, '--', t['fichier'])
                        self.dit('START' if not essai else 'REDO', f'{nom}: {t["fichier"]}' + (f' ({raison.splitlines()[0][:150]})' if essai else ''))
                        ok, msg = self.ouvrier(t, ou, rang + essai, intact)
                        if not ok: self.rates.append(re.sub(r'\d+', '#', msg.replace(nom, '').replace(t['fichier'], '').strip().split('\n')[-1])); raison = 'no free model passed its judge: ' + msg; break
                        git(ou, 'add', '-f', '--', t['fichier'])       # seulement le fichier annoncé, rien de ce que le juge a pu écrire
                        if git(ou, 'diff', '--cached', '--quiet', rate=True).returncode == 0: raison = 'nothing was changed'; break
                        git(ou, 'commit', '-q', '-m', f'{nom}: {t["do"].strip().splitlines()[0][:100]}', '-m', f'Written by a free model ({msg})')
                        commit = git(ou, 'rev-parse', 'HEAD'); raison = self.reunir(t, commit)
                    finally: self.jeter(ou)
                    if not raison: self.etat[nom] = 'MERGED'; self.dit('MERGED', f'{nom}: {t["fichier"]} [{msg}]'); return
            if commit:      # travail bon tout seul mais pas avec les autres : gardé, pas perdu
                b = f'{self.branche}-{nom}'; git(self.racine, 'branch', b, commit); self.gardees.append(b); raison += f'\n         kept on branch {b}'
        except Exception as e: raison = f'{type(e).__name__}: {e}'
        finally:
            if nom not in self.etat: self.etat[nom] = 'ASIDE'; self.dit('ASIDE', f'{nom}: {raison or "stopped"}')
            self.finie[nom].set()

    def lancer(self, appliquer=False):
        os.makedirs(self.d, exist_ok=True); t0 = time.time()
        try:
            self.commun = self.copie('_commun', self.base, self.branche)
            if self.juge:
                ok, msg = self.juger(self.juge, self.commun)
                if not ok: raise Refus('the "judge" of the project already fails before any work (a file missing from the last commit?): ' + msg.strip()[-400:])
            self.dit('TEAM', f'{len(self.taches)} tasks, {self.n} at the same time')
            fils = [threading.Thread(target=self.tache, args=(t, k), daemon=True) for k, t in enumerate(self.taches)]
            for f in fils: f.start()
            for f in fils:
                while f.is_alive(): f.join(.5)
            git(self.commun, 'reset', '-q', '--hard', self.tete)
        finally:
            for p in list(self.enfants):
                with contextlib.suppress(OSError): p.terminate()
            if os.path.isdir(self.d):
                for n in os.listdir(self.d): self.jeter(os.path.join(self.d, n))
                shutil.rmtree(self.d, ignore_errors=True)
            with self.v_git: git(self.racine, 'worktree', 'prune', rate=True)
            if not self.reunies: git(self.racine, 'branch', '-D', self.branche, rate=True)
        n = len(self.reunies); self.dit('DONE', f'{n} of {len(self.taches)} merged in {time.time() - t0:.0f} s')
        if n and appliquer:
            r = git(self.racine, 'merge', '--ff-only', self.branche, rate=True) if git(self.racine, 'rev-parse', 'HEAD') == self.base else None
            if r and not r.returncode: git(self.racine, 'branch', '-d', self.branche, rate=True); self.dit('APPLIED', f'to your current branch. Read it: git diff {self.base[:10]} HEAD')
            else: appliquer = False; self.dit('NOTE', 'not applied, your project changed in the meantime')
        if n and not appliquer: self.dit('NEXT', f'read it: git diff {self.base[:10]} {self.branche}   then bring it in: git merge {self.branche}')
        return 0 if n == len(self.taches) else 1

def main(argv=None):
    p = argparse.ArgumentParser(prog='freeworker team', description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('plan'); p.add_argument('--project', default='.'); p.add_argument('--parallel', type=int, default=0); p.add_argument('--max', type=int, default=600)
    p.add_argument('--judge-max', type=int, default=300); p.add_argument('--libre', action='store_true'); p.add_argument('--apply', action='store_true')
    a = p.parse_args(argv)
    for s in (sys.stdout, sys.stderr): s.reconfigure(encoding='utf8', errors='replace', line_buffering=True)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))       # arrêté : les copies sont quand même rangées
    try:
        if a.parallel < 0: raise Refus('--parallel must be positive')
        if not a.libre and not (shutil.which('sandbox-exec') or shutil.which('bwrap')): raise Refus(fw.SANS_BAC)
        try: plan = json.load(open(a.plan, encoding='utf8'))
        except (OSError, ValueError) as e: raise Refus(f'plan unreadable: {e}')
        gratuit.charger(); e = Equipe(a.project, plan, a.parallel, a.max, a.judge_max, a.libre)
        if not gratuit.preparer(): raise Refus('the local services did not start, run: freeworker check')
        return e.lancer(a.apply)
    except Refus as e: print(f'STOPPED  {e}'); return 2

if __name__ == '__main__': sys.exit(main())
