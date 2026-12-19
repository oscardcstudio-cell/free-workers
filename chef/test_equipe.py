"""Juge de equipe.py, sans vrai modèle : de faux ouvriers écrivent dans de vrais dépôts git jetables."""
import os, subprocess, sys, tempfile, threading
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import equipe
T = os.path.realpath(tempfile.mkdtemp()); equipe.lecons.F = os.path.join(T, 'lecons.json'); equipe.DOSSIER = os.path.join(T, 'copies'); PY = f'"{sys.executable}" -B'
def g(d, *a): return subprocess.run(['git', '-c', 'user.name=t', '-c', 'user.email=t@t', '-C', d, *a], capture_output=True, text=True, check=True).stdout.strip()
def ecrire(d, f, s):
    os.makedirs(os.path.dirname(os.path.join(d, f)), exist_ok=True); open(os.path.join(d, f), 'w', encoding='utf8', newline='\n').write(s)
def lire(d, f): return open(os.path.join(d, f), encoding='utf8').read()
def depot(nom, **plus):
    d = os.path.join(T, nom); os.makedirs(d); g(d, 'init', '-q'); g(d, 'config', 'core.autocrlf', 'false')
    for f, s in {'a.txt': 'un\n' + 'x\n' * 8 + 'fin\n', 'b.txt': 'b\n', 'a-t-il.py': 'import sys\nsys.exit(sys.argv[2] not in open(sys.argv[1]).read())\n', '.gitignore': 'node_modules/\n', **plus}.items(): ecrire(d, f, s)
    g(d, 'add', '-A'); g(d, 'commit', '-qm', 'depart'); ecrire(d, 'node_modules/vrai.txt', 'garder'); return d
def a_t_il(f, mot): return f'{PY} a-t-il.py {f} {mot}'
def lancer(d, taches, ouvrier, juge=None, **k):
    L = []; e = equipe.Equipe(d, {'judge': juge, 'tasks': taches}, libre=True, ouvrier=ouvrier, dire=L.append, parallele=k.pop('parallele', 4))
    c = e.lancer(**k); e.lignes = '\n'.join(L)
    assert len(g(d, 'worktree', 'list').split('\n')) == 1 and not os.path.exists(e.d), 'copies non rangées'
    assert lire(d, 'node_modules/vrai.txt') == 'garder' and g(d, 'status', '--porcelain') == '', 'projet abîmé'
    return c, e
def remplace(vieux_neuf):
    def o(t, ou, rang, intact):
        v, n = vieux_neuf[t['name']]; s = lire(ou, t['fichier']) if t.get('edit') else v
        ecrire(ou, t['fichier'], s.replace(v, n, 1)); return True, 'faux 1s'
    return o
def voir(d, e, f): return g(d, 'show', f'{e.branche}:{f}')

# 1. En même temps pour de vrai, deux fichiers et deux endroits du même fichier ; projet intact tant qu'on n'applique pas.
d = depot('un'); tous = threading.Barrier(3, timeout=20); r = remplace({'p': ('un', 'PREMIER'), 'q': ('fin', 'DERNIER'), 'n': ('', 'NEUF')})
def ensemble(t, ou, rang, intact): tous.wait(); ecrire(ou, 'trace.txt', 'x'); ecrire(ou, 'b.txt', 'triche'); return r(t, ou, rang, intact)
P = [{'name': 'p', 'do': 'x', 'edit': 'a.txt:1-2', 'judge': a_t_il('a.txt', 'PREMIER')}, {'name': 'q', 'do': 'x', 'edit': 'a.txt', 'judge': a_t_il('a.txt', 'DERNIER')},
     {'name': 'n', 'do': 'x', 'create': 'src/neuf.txt', 'judge': a_t_il('src/neuf.txt', 'NEUF')}]
c, e = lancer(d, P, ensemble, juge=a_t_il('b.txt', 'b'))
assert c == 0, e.lignes
assert 'PREMIER' in voir(d, e, 'a.txt') and 'DERNIER' in voir(d, e, 'a.txt') and voir(d, e, 'src/neuf.txt') == 'NEUF' and 'PREMIER' not in lire(d, 'a.txt')
assert set(g(d, 'diff', '--name-only', 'HEAD', e.branche).split()) == {'a.txt', 'src/neuf.txt'}, 'seul le fichier annoncé est gardé'
g(d, 'merge', '-q', e.branche)

# 2. Conflit : refait par-dessus le travail des autres. Puis --apply.
d = depot('deux'); tous = threading.Barrier(2, timeout=20); vus = []
def conflit(t, ou, rang, intact):
    if len(vus) < 2: vus.append(t['name']); tous.wait()
    else: assert not intact, 'plage de lignes périmée'
    l = lire(ou, 'a.txt').split('\n'); l[0] += ' ' + t['name']; ecrire(ou, 'a.txt', '\n'.join(l)); return True, 'faux 1s'
c, e = lancer(d, [{'name': n, 'do': 'x', 'edit': 'a.txt:1-3', 'judge': a_t_il('a.txt', n)} for n in ('aaa', 'bbb')], conflit, appliquer=True)
assert c == 0 and 'REDO' in e.lignes and 'APPLIED' in e.lignes and 'aaa' in lire(d, 'a.txt') and 'bbb' in lire(d, 'a.txt'), e.lignes

# 3. Bon tout seul mais casse le projet : mis de côté et gardé sur sa branche ; l'autre passe ; ce qui en dépend ne part pas.
d = depot('trois'); r = remplace({'casse': ('b', 'CASSE'), 'bon': ('un', 'BON'), 'suite': ('fin', 'SUITE')})
c, e = lancer(d, [{'name': 'casse', 'do': 'x', 'edit': 'b.txt', 'judge': a_t_il('b.txt', 'CASSE')}, {'name': 'bon', 'do': 'x', 'edit': 'a.txt', 'judge': a_t_il('a.txt', 'BON')},
    {'name': 'suite', 'do': 'x', 'edit': 'a.txt', 'judge': a_t_il('a.txt', 'SUITE'), 'after': ['casse']}], r, juge=a_t_il('b.txt', 'b'))
assert c == 1 and e.etat == {'casse': 'ASIDE', 'bon': 'MERGED', 'suite': 'ASIDE'}, e.lignes
assert voir(d, e, 'b.txt') == 'b' and 'BON' in voir(d, e, 'a.txt') and 'CASSE' in g(d, 'show', f'{e.branche}-casse:b.txt')

# 4. « after » part du résultat précédent ; un ouvrier qui échoue ou plante ne bloque personne et ne laisse pas de branche.
d = depot('quatre')
def suite(t, ou, rang, intact):
    if t['name'] == 'deux': assert lire(ou, 'neuf.txt') == 'UN'
    ecrire(ou, t['fichier'], (lire(ou, 'neuf.txt') if t['name'] == 'deux' else '') + t['name'].upper()); return True, 'faux 1s'
c, e = lancer(d, [{'name': 'deux', 'do': 'x', 'edit': 'neuf.txt', 'judge': a_t_il('neuf.txt', 'DEUX'), 'after': ['un']}, {'name': 'un', 'do': 'x', 'create': 'neuf.txt', 'judge': a_t_il('neuf.txt', 'UN')}], suite, parallele=1)
assert c == 0 and voir(d, e, 'neuf.txt') == 'UNDEUX', e.lignes
def rate(t, ou, rang, intact):
    if t['name'] == 'plante': raise ValueError('boum')
    return False, 'rien'
c, e = lancer(d, [{'name': n, 'do': 'x', 'edit': 'a.txt', 'judge': a_t_il('a.txt', 'zzz')} for n in ('plante', 'echoue')], rate)
assert c == 1 and 'boum' in e.lignes and e.branche not in g(d, 'branch', '--list', 'freeworker/*'), e.lignes

# La même panne trois fois de suite : le reste n'est pas lancé. Un juge impossible à lancer : aucun modèle appelé.
def panne(t, ou, rang, intact): appels.append(t['name']); return False, f'erreur {rang}: dossier absent'
appels = []; c, e = lancer(d, [{'name': f't{n}', 'do': 'x', 'edit': 'a.txt', 'judge': a_t_il('a.txt', 'zzz')} for n in range(8)], panne, parallele=1)
assert c == 1 and len(appels) == 3 and len(e.etat) == 8, (appels, e.lignes)
appels = []; c, e = lancer(d, [{'name': n, 'do': 'x', 'edit': 'a.txt', 'judge': j} for n, j in (('p', 'commande-inconnue-xyz'), ('q', f'{PY} pas-la.py'))], panne)
assert c == 1 and not appels and e.lignes.count('cannot run') == 2, e.lignes

# 5. Refusé avant de commencer.
ok = {'name': 'p', 'do': 'x', 'edit': 'a.txt', 'judge': 'x'}
def refuse(taches, mot, **k):
    try: lancer(d, taches, rate, **k)
    except equipe.Refus as x: assert mot in str(x), x; return
    raise AssertionError(f'accepté : {taches}')
for mauvais in ('../dehors.txt', '/etc/hosts', '.git/config', 'src/../../x', ''): refuse([{**ok, 'edit': None, 'create': mauvais}], 'create' if not mauvais else 'outside')
refuse([{**ok, 'read': ['../x']}], 'outside'); refuse([{**ok, 'edit': 'absent.txt'}], 'last commit'); refuse([ok, ok], 'name'); refuse([{**ok, 'judge': ''}], 'judge')
refuse([{**ok, 'after': ['q']}, {**ok, 'name': 'q', 'after': ['p']}], 'circles'); refuse([{**ok, 'after': ['z']}], 'unknown'); refuse([], 'tasks')
refuse([ok], 'already fails', juge=a_t_il('a.txt', 'zzz')); assert g(d, 'worktree', 'list').count('\n') == 0
ecrire(d, 'a.txt', 'pas commité'); refuse([ok], 'uncommitted')
print('EQUIPE ALL GOOD')
