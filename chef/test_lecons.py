"""Juge de lecons.py, de son usage par fw, et de maj.py. Aucun appel réel."""
import importlib.machinery, importlib.util, os, subprocess, sys, tempfile
ICI = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, ICI); T = os.path.realpath(tempfile.mkdtemp())
import lecons as L, maj; L.F = os.path.join(T, 'l.json')
assert L.test_casse(L.CASSE + '\nsh: fuzz: command not found', 'a.py') and L.test_casse("python: can't open file 'test_a.py'", 'neuf.py')
assert L.test_casse("'fuzz' is not recognized as an internal or external command,\noperable program or batch file.", 'a.py')
assert not L.test_casse("ModuleNotFoundError: No module named 'neuf'", 'src/neuf.py') and not L.test_casse('AssertionError: 3 != 4', 'a.py')
for _ in range(6): L.note_modele('x/nul', False); L.note_modele('x/bon', True)
assert L.faibles() == {'x/nul'}

# fw : un faux modèle qui se trompe, puis la même demande.
l = importlib.machinery.SourceFileLoader('fw_module', os.path.join(ICI, 'fw')); fw = importlib.util.module_from_spec(importlib.util.spec_from_loader('fw_module', l)); sys.dont_write_bytecode = True; l.exec_module(fw)
appels = []; rep = ['FAUX']
def demander(texte, tok, reste, fort, essai=0): appels.append((texte, fort)); return 'x/faux', f'```\n{rep[0]}\n```', 1
fw.demander = demander; fw.gratuit.preparer = lambda *a: True; fw.entree_donnee = lambda: False; os.chdir(T)
open('voir.py', 'w').write("import sys\nassert 'BON' in open('neuf.txt').read(), 'attendu BON'\n"); juge = f'"{sys.executable}" voir.py'
def lancer(*plus, j=juge):
    if os.path.exists('neuf.txt'): os.remove('neuf.txt')
    sys.argv = ['fw', 'ecris', '-o', 'neuf.txt', '--juge', j, '--libre', *plus]; n = len(appels)
    try: fw.main(); r = 'OK'
    except SystemExit as e: r = str(e.code)
    return r, len(appels) - n
r, n = lancer(); assert n == 3 and 'refusé' in r, (r, n)
assert not appels[0][1]
r, n = lancer(); assert n == 3 and appels[-3][1] and 'attendu BON' in appels[-3][0], 'la 2e fois : modèle fort, erreur rappelée'
r, n = lancer(); assert n == 0 and 'déjà échoué 2 fois' in r, r
rep[0] = 'BON'; r, n = lancer('--force'); assert (r, n) == ('OK', 1), r
r, n = lancer(); assert (r, n) == ('OK', 1), 'une réussite efface le blocage'
r, n = lancer(j='mode-qui-nexiste-pas-xyz'); assert n == 0 and 'ne peut pas tourner' in r, r
assert L.tout()['causes'] == {'values': 2, 'broken judge': 1}, L.tout()['causes']

# maj : échange, et retour à l'ancienne version.
assert maj.nombre('v0.10.0') > maj.nombre('0.9.1')
for mauvais in ('v1.0', '../x', 'v1.0.0;x'):
    try: maj.nombre(mauvais); raise SystemExit('accepté ' + mauvais)
    except AttributeError: pass
maj.arreter = lambda: None; app = os.path.join(T, 'app')
def pose(d, v): os.makedirs(d); open(os.path.join(d, 'package.json'), 'w').write('{"version": "%s"}' % v)
pose(app, '1.0.0'); pose(T + '/n1', '2.0.0'); pose(T + '/n2', '3.0.0')
assert maj.installer(app, T + '/n1', lambda: True) == '' and maj.version(app) == '2.0.0' and maj.version(app + '.old') == '1.0.0'
assert 'did not start' in maj.installer(app, T + '/n2', lambda: maj.version(app) != '3.0.0') and maj.version(app) == '2.0.0'
print('LECONS ALL GOOD')
