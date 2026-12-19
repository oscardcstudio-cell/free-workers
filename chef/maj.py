"""Mise à jour : installe la dernière version publiée, seulement si ses essais passent ici, et revient à l'ancienne si elle ne démarre pas.

  freeworker update              installe la dernière version publiée
  freeworker update --auto on    le fait seul, une fois par jour, quand rien ne tourne (off par défaut)
  freeworker update --check      dit seulement s'il y en a une"""
import json, os, re, shutil, subprocess, sys, tarfile, tempfile, time, urllib.request
import gratuit
DEPOT = os.environ.get('FREEWORKER_REPO', 'oscardcstudio-cell/free-workers'); BASE = os.path.expanduser('~/.freeworker')
D = os.path.expanduser('~/.atelier-freeworker'); REGLAGE = D + '/maj.json'
ESSAIS = [[sys.executable, 'chef/test_campagne.py'], [sys.executable, 'chef/test_equipe.py'], [sys.executable, 'chef/test_lecons.py'], [sys.executable, 'chef/fw', '--help'], ['node', '--check', 'atelier/server.mjs']]
dit = lambda e, t: print(f'{e:8} {t}', flush=True)

def reglage(**k):
    try: r = json.load(open(REGLAGE, encoding='utf8'))
    except Exception: r = {}
    if k: r.update(k); os.makedirs(D, exist_ok=True); json.dump(r, open(REGLAGE, 'w', encoding='utf8'))
    return r
def lit(u, n=30_000_000):
    r = subprocess.run(['curl', '-fsSL', '--proto', '=https', '--proto-redir', '=https', '--retry', '2', '-m', '120', '--max-filesize', str(n), '--', u], capture_output=True)
    if r.returncode: raise RuntimeError('download failed: ' + r.stderr.decode('utf8', 'replace').strip()[-200:])
    return r.stdout
def version(app): return json.load(open(os.path.join(app, 'package.json'), encoding='utf8'))['version']
def nombre(v): return tuple(map(int, re.fullmatch(r'v?(\d+)\.(\d+)\.(\d+)', v).groups()))
def derniere(): return json.loads(lit(f'https://api.github.com/repos/{DEPOT}/releases/latest'))['tag_name']      # ni brouillon ni préversion

def telecharger(tag, ou):
    nombre(tag)      # refuse un nom bizarre avant de s'en servir dans une adresse
    f = os.path.join(ou, 'a.tgz'); open(f, 'wb').write(lit(f'https://codeload.github.com/{DEPOT}/tar.gz/refs/tags/{tag}'))
    with tarfile.open(f) as t: t.extractall(os.path.join(ou, 'x'), filter='data')      # « data » : rien hors du dossier
    return os.path.join(ou, 'x', os.listdir(os.path.join(ou, 'x'))[0])
def essayer(app):
    for c in ESSAIS:
        r = subprocess.run(c, cwd=app, stdin=subprocess.DEVNULL, capture_output=True, text=True, encoding='utf8', errors='replace', timeout=600, env={**os.environ, 'PYTHONUTF8': '1', 'PYTHONDONTWRITEBYTECODE': '1'})
        if r.returncode: return f'{" ".join(c[1:])}: {(r.stdout + r.stderr).strip()[-300:]}'
    return ''
def arreter():
    """Arrête notre serveur, et seulement lui (il redémarre avec le nouveau code). Le proxy reste."""
    try: pid = int(open(D + '/serveur.pid').read())
    except (OSError, ValueError): return
    cmd = ['powershell', '-NoProfile', '-Command', f'(Get-CimInstance Win32_Process -Filter "ProcessId={pid}").CommandLine'] if os.name == 'nt' else ['ps', '-p', str(pid), '-o', 'command=']
    if 'server.mjs' in subprocess.run(cmd, capture_output=True, text=True).stdout:
        os.kill(pid, 15)
        for _ in range(20):
            if not gratuit.vivant(): break
            time.sleep(.5)
def occupe():
    if os.path.isdir(D + '/equipe') and any(x != 'sans-crochets' and time.time() - os.path.getmtime(os.path.join(D, 'equipe', x)) < 6 * 3600 for x in os.listdir(D + '/equipe')): return True
    try:
        with urllib.request.urlopen(gratuit.A + '/api/file', timeout=15) as f:
            if any(i.get('etat') == 'en_cours' for i in json.loads(f.read()).get('items', [])): return True
        with urllib.request.urlopen(gratuit.A + '/api/etat', timeout=15) as f: return any(time.time() * 1000 - (c.get('dernier') or 0) < 300_000 for c in json.loads(f.read()).get('campagnes', []))
    except Exception: return False

def installer(app, neuf, demarre):
    """Échange les dossiers ; l'ancien revient si le nouveau ne démarre pas. Rend '' ou la raison."""
    vieux = app + '.old'; shutil.rmtree(vieux, ignore_errors=True); arreter()
    os.replace(app, vieux)
    try: shutil.move(neuf, app); raison = '' if demarre() else 'the new version did not start'
    except Exception as e: raison = f'{type(e).__name__}: {e}'
    if raison:
        arreter(); shutil.rmtree(app, ignore_errors=True); os.replace(vieux, app); demarre()
    return raison
def demarre():      # dans un autre processus : celui-ci a encore l'ancien code en mémoire
    return subprocess.run([sys.executable, '-c', 'import sys; sys.path.insert(0, sys.argv[1]); import gratuit; sys.exit(not gratuit.preparer(90))', os.path.join(BASE, 'app', 'chef')], stdin=subprocess.DEVNULL).returncode == 0

def main(args, seul=False):
    if args[:1] == ['--auto']:
        if args[1:] not in (['on'], ['off']): print(__doc__); return 2
        reglage(auto=args[1] == 'on'); dit('OK', f'automatic updates {args[1]}'); return 0
    app = os.path.dirname(os.path.dirname(os.path.realpath(__file__))); ici = version(app)
    tag = derniere(); reglage(vue=tag, quand=time.time())
    if nombre(tag) <= nombre(ici): dit('OK', f'version {ici} is the latest'); return 0
    if '--check' in args or (seul and not reglage().get('auto')): dit('NEW', f'version {tag} is out (here: {ici}), run: freeworker update'); return 0
    if app != os.path.realpath(os.path.join(BASE, 'app')) or os.path.exists(os.path.join(app, '.git')): dit('NOTE', f'{tag} is out. This copy was not put here by the one-line installer: update it with git pull'); return 1
    if seul and reglage().get('refusee') == tag: dit('NOTE', f'{tag} already failed here, waiting for the next one'); return 1
    if occupe(): dit('NOTE', 'free models are working, try again later'); return 1
    with tempfile.TemporaryDirectory(dir=BASE) as t:
        neuf = telecharger(tag, t); raison = '' if version(neuf) == tag.lstrip('v') else 'the version inside does not match'
        raison = raison or essayer(neuf) or installer(app, neuf, demarre)
    if raison: reglage(refusee=tag); dit('FAILED', f'{tag} not installed, {ici} is still there: {raison}'); return 1
    reglage(faite=tag); dit('OK', f'updated from {ici} to {tag} (the old one is kept in {app}.old)'); return 0
