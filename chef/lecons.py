"""Mémoire des échecs : une erreur déjà vue n'est pas refaite. Tout reste sur cet ordinateur, aucun appel de modèle.

- Un test qui ne peut pas tourner (commande absente, fichier de test introuvable) est vu AVANT d'appeler un modèle.
- La même demande (consigne, fichier, test) qui a déjà échoué : l'erreur est rappelée au modèle, et un modèle plus fort commence.
  Échouée deux fois : refusée tant que rien ne change (--force pour passer).
- Un modèle dont le travail est trop souvent refusé par les tests passe en dernier, pendant 14 jours.

  freeworker lessons            ce qui a été appris, et quoi changer      freeworker lessons --forget   repart de zéro"""
import contextlib, hashlib, json, os, re, sys, time
import gratuit
F = os.path.expanduser('~/.atelier-freeworker/lecons.json'); JOUR = 86400
CASSE = 'JUDGE NOT RUNNABLE'      # écrit par fw.juger quand le système ne trouve pas la commande

def tout(maj=None):
    os.makedirs(os.path.dirname(F), exist_ok=True)
    with open(F + '.verrou', 'w') as v:
        gratuit.verrou(v)
        try: s = json.load(open(F, encoding='utf8'))
        except Exception: s = {}
        for k in ('taches', 'modeles', 'juges', 'causes'): s.setdefault(k, {})
        if maj:
            maj(s); vieux = time.time() - 30 * JOUR
            for k in ('taches', 'juges'): s[k] = {a: b for a, b in s[k].items() if b['quand'] > vieux}
            with open(F + '.tmp', 'w', encoding='utf8') as f: json.dump(s, f, ensure_ascii=False, indent=1)
            os.replace(F + '.tmp', F)
        return s

def cle(*morceaux): return hashlib.sha256('\0'.join(map(str, morceaux)).encode('utf8', 'replace')).hexdigest()[:20]

def test_casse(msg, fichier):
    """Raison si le test ne peut pas tourner, quoi que fasse le modèle. '' sinon. Un fichier manquant que la tâche doit créer est normal."""
    nom = os.path.splitext(os.path.basename(fichier))[0]
    for l in msg.splitlines():
        if l.startswith(CASSE) or re.search(r'is not recognized as an internal|pas reconnu en tant que commande', l): return msg.strip()[-300:]      # cmd.exe rend 1, pas 9009
        if re.search(r"can't open file|Cannot find module|No module named|unrecognized arguments|[Uu]nknown option|[Mm]issing script", l) and not re.search(r'(?<![\w-])' + re.escape(nom) + r'(?![\w-])', l): return l.strip()[-300:]
    return ''

def cause(msg):
    """Famille d'échec, pour en tirer un conseil."""
    for nom, motif in (('timeout', r'dépassé \d+ s'), ('format', r'bloc|block|introuvable|not found in'), ('syntax', r'SyntaxError|IndentationError|Unexpected token'), ('values', r'assert|expected|attendu|!==|not equal')):
        if re.search(motif, msg or '', re.I): return nom
    return 'other'

CONSEILS = {'timeout': 'the judge is too slow: give a shorter one, for this file only', 'format': 'the answer did not fit the file: give a smaller range of lines, one function',
    'syntax': 'the code was cut or broken: ask for less at once', 'values': 'the result was wrong: write the expected values and one example in the instruction, never let the model guess them',
    'other': 'cut the work into smaller pieces, or do this one yourself', 'broken judge': 'run the judge yourself once before delegating: the command, the mode or the file does not exist'}

def echecs(c): x = tout()['taches'].get(c); return x if x and x['quand'] > time.time() - 7 * JOUR else {'n': 0, 'msg': ''}
def sain(juge): return cle(juge) in tout()['juges']
def note_cause(nom):
    def maj(s): s['causes'][nom] = s['causes'].get(nom, 0) + 1
    tout(maj)
def note_tache(c, ok, msg='', juge=''):
    def maj(s):
        if ok: s['taches'].pop(c, None); s['juges'][cle(juge)] = {'quand': time.time()}; return
        s['taches'][c] = {'n': s['taches'].get(c, {}).get('n', 0) + 1, 'msg': msg.strip()[-400:], 'quand': time.time()}
        k = cause(msg); s['causes'][k] = s['causes'].get(k, 0) + 1
    with contextlib.suppress(OSError): tout(maj)
def note_modele(m, ok):
    def maj(s):
        x = s['modeles'].setdefault(m, {'ok': 0, 'ko': 0}); x['ok' if ok else 'ko'] += 1; x['quand'] = time.time()
        if x['ok'] + x['ko'] > 40: x.update(ok=x['ok'] / 2, ko=x['ko'] / 2)      # le passé récent compte plus
    with contextlib.suppress(OSError): tout(maj)
def faibles():
    return {m for m, x in tout()['modeles'].items() if x['ok'] + x['ko'] >= 6 and x['ok'] < .35 * (x['ok'] + x['ko']) and x['quand'] > time.time() - 14 * JOUR}

def main(args):
    if '--forget' in args:
        with contextlib.suppress(FileNotFoundError): os.remove(F)
        print('OK       forgotten'); return 0
    s = tout(); bas = faibles()
    for k, n in sorted(s['causes'].items(), key=lambda x: -x[1]): print(f'{n:4} x    {k}: {CONSEILS.get(k, "")}')
    for m, x in sorted(s['modeles'].items(), key=lambda t: -t[1]['ok'] / (t[1]['ok'] + t[1]['ko'])): print(f"MODEL    {m}: {x['ok'] / (x['ok'] + x['ko']):.0%} of its work accepted" + (' (tried last for now)' if m in bas else ''))
    n = sum(x['n'] >= 2 for x in s['taches'].values()); print(f'NOTE     {n} request(s) blocked until something changes' if n else 'OK       no request blocked'); return 0
if __name__ == '__main__': sys.exit(main(sys.argv[1:]))
