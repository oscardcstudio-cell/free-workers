"""Appels aux modèles gratuits, partagés par fw et par les campagnes de nuit.

Le proxy n'accepte que 2 demandes à la fois par fournisseur, et une demande abandonnée garde sa place. D'où, ici :
- des places communes à TOUS les scripts (verrous de fichiers, libérés même si un script meurt) ;
  une campagne (fond=True) n'en prend qu'une, l'autre reste pour le travail de jour ;
- l'attente d'une place ne compte pas dans le délai de réponse ;
- la réponse est lue au fil de l'eau : en retard ou inutile, on raccroche et la place se libère ;
- un modèle qui échoue est mis au repos, de plus en plus longtemps, au lieu d'être redemandé.

  import sys; sys.path.insert(0, 'CHEMIN/free-workers/chef'); import gratuit
  gratuit.preparer()                   démarre le proxy et l'Atelier si besoin, sans fenêtre
  modele, texte, secondes = gratuit.demander(texte, gratuit.GROS, tag='nuit-x', delai=300, fond=True)
  python3 chef/gratuit.py            état des modèles (repos, échecs)
"""
import contextlib, http.client, json, os, socket, subprocess, sys, threading, time, urllib.request
ICI = os.path.dirname(os.path.abspath(__file__)); WINDOWS = os.name == 'nt'
if WINDOWS:
    import msvcrt
    def verrou(f, attendre=True):
        """Verrou exclusif, rendu à la fermeture du fichier ; OSError s'il est pris et qu'on n'attend pas."""
        while True:
            try: f.seek(0); return msvcrt.locking(f.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError:
                if not attendre: raise
                time.sleep(.02)
else:
    import fcntl
    def verrou(f, attendre=True): fcntl.flock(f, fcntl.LOCK_EX | (0 if attendre else fcntl.LOCK_NB))
A = os.environ.get('ATELIER', 'http://127.0.0.1:8090')
D = os.path.expanduser('~/.atelier-freeworker/places'); SANTE = D + '/sante.json'
PLACES = 2      # = PROVIDER_MAX_CONCURRENCY du proxy
# Ordre de secours, examen de l'auteur du 17/12/2026 (chef/scores.json).
L35, L31, F3, H4 = ('gemini/models/' + x for x in ('gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3-flash-preview', 'gemini-4-hydrogen'))
PETIT = [L35, 'groq/openai/gpt-oss-120b', L31, F3]
GROS = [L35, L31, F3, 'cohere/command-a-reasoning-08-2025']
FORT = [H4, F3, L35]          # raisonnement : plus lent
AUTO = [L35, L31, F3]         # pour campagne.py : plusieurs fournisseurs (ordre.json)
QUOTA = {L35: 500, L31: 500}  # appels par jour observés (remise à zéro à 9 h) ; une campagne s'arrête à 60 % pour laisser la journée à fw
ORDRE = os.path.expanduser('~/.atelier-freeworker/ordre.json')
def charger():
    """L'ordre ci-dessus ne sert que de secours : ordre.py le recalcule d'après tes comptes, les mesures et les pannes vécues."""
    with contextlib.suppress(Exception):
        o = json.load(open(ORDRE)); PETIT[:], GROS[:], FORT[:], AUTO[:] = o['petit'], o['gros'], o['fort'], o.get('auto', o['gros'])
charger()

def vivant():
    try:
        with urllib.request.urlopen(A + '/api/etat', timeout=8) as f: return bool(json.loads(f.read()).get('fcc'))
    except Exception: return False

def preparer(attente=45):
    """Démarre l'Atelier et le proxy s'ils ne tournent pas (rien ne s'ouvre à l'écran), refait l'ordre une fois par jour. Faux si injoignable."""
    if not vivant():
        s = os.path.join(ICI, '..', 'atelier', 'services.cmd' if WINDOWS else 'services.sh')
        if 'ATELIER' not in os.environ and os.path.exists(s):
            subprocess.run(['cmd', '/c', s] if WINDOWS else ['bash', s], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        fin = time.time() + attente
        while not vivant():
            if time.time() > fin: return False
            time.sleep(1)
    if not os.path.exists(ORDRE) or time.time() - os.path.getmtime(ORDRE) > 24 * 3600:
        with contextlib.suppress(Exception): sys.path.insert(0, ICI); import ordre; ordre.ecrit()
    charger(); return True
_v = threading.Lock()

class Echec(RuntimeError): pass

@contextlib.contextmanager
def place(fournisseur, fond=False, attente=600, stop=None):
    """Réserve une des places du fournisseur, ou lève Echec après `attente` secondes."""
    os.makedirs(D, exist_ok=True); fin = time.time() + attente
    while True:
        for n in range(1 if fond else PLACES):
            f = open(f'{D}/{fournisseur}.{PLACES - 1 - n if not fond else 0}', 'w')
            try: verrou(f, False)
            except OSError: f.close(); continue
            try: yield
            finally: f.close()
            return
        if time.time() > fin or (stop and stop.is_set()): raise Echec(f'{fournisseur} : aucune place libre')
        time.sleep(.3)

def _sante(maj=None):
    os.makedirs(D, exist_ok=True)
    with _v, open(D + '/sante.verrou', 'w') as v:
        verrou(v)
        try: s = json.load(open(SANTE))
        except Exception: s = {}
        if maj:
            maj(s); json.dump(s, open(SANTE + '.tmp', 'w'), indent=1); os.replace(SANTE + '.tmp', SANTE)
        return s

def _jour(): return time.strftime('%F', time.gmtime(time.time() - 8 * 3600))      # les quotas Google repartent à minuit, heure du Pacifique
def trop(m):
    x = _sante().get(m, {}); return m in QUOTA and x.get('jour') == _jour() and x.get('njour', 0) >= .6 * QUOTA[m]
def repos(m): return max(0, _sante().get(m, {}).get('repos', 0) - time.time())

def _bilan(m, erreur=None, code=0):
    def maj(s):
        x = s.setdefault(m, {'ok': 0, 'ko': 0, 'suite': 0, 'repos': 0})
        x['njour'] = x.get('njour', 0) + 1 if x.get('jour') == _jour() else 1; x['jour'] = _jour()
        if not erreur: x.update(ok=x['ok'] + 1, suite=0, repos=0); return
        x['ko'] += 1; x['suite'] += 1; x['erreur'] = erreur[:160]
        if code in (401, 402, 403): x['repos'] = time.time() + 24 * 3600      # clé refusée ou payant
        elif code == 413: pass                                                # texte trop long, modèle sain
        elif code or x['suite'] >= 2: x['repos'] = time.time() + min(7200, 300 * 2 ** (x['suite'] - 1))
    _sante(maj)

def payant(m):
    """Vrai si un appel pourrait être facturé. Alibaba facture tout modèle absent de TA liste (~/.atelier-freeworker/alibaba-gratuits.json) : sans liste, tout est bloqué."""
    if m.startswith(('experiential/', 'kilo/', 'open_router/')): return not m.endswith((':free', '/free'))
    if m.startswith(('vercel/', 'opencode_go/')): return True
    if m.startswith('opencode_zen/'): return not m.endswith('-free')
    if not m.startswith('alibaba_cloud/'): return False
    try: a = json.load(open(os.path.expanduser('~/.atelier-freeworker/alibaba-gratuits.json'), encoding='utf8')); return time.strftime('%F') > a['fin'] or m.split('/', 1)[1] not in a['modeles']
    except Exception: return True

def appel(m, texte, tag='divers', delai=90, sortie=6000, stop=None):
    """Un appel à un modèle, lu au fil de l'eau. Raccroche au bout de `delai` secondes ou si `stop`."""
    if payant(m): raise Echec('bloqué : modèle payant')
    corps = {'model': m, 'max_tokens': sortie, 'stream': True, 'messages': [{'role': 'user', 'content': texte}]}
    fin, t, arret, vrai, clos = time.time() + delai, [], None, m, threading.Event()
    def veille(prise):      # raccroche à l'heure dite, même si le modèle se tait
        while not clos.wait(.25):
            if time.time() > fin or (stop and stop.is_set()):
                with contextlib.suppress(OSError): prise.shutdown(socket.SHUT_RDWR)
                return
    try:
        with contextlib.closing(http.client.HTTPConnection(A.split('//')[1], timeout=delai)) as c0:
            c0.connect(); threading.Thread(target=veille, args=(c0.sock,), daemon=True).start()
            c0.request('POST', f'/c/{tag}/v1/messages', json.dumps(corps).encode(),
                {'content-type': 'application/json', 'x-api-key': 'freecc', 'anthropic-version': '2023-06-01'})
            f = c0.getresponse()
            if f.status != 200:
                msg = f'HTTP {f.status} ' + f.read()[:120].decode('utf8', 'replace'); _bilan(m, msg, f.status); raise Echec(msg)
            reste = b''
            while True:
                c = f.read1(65536)
                if stop and stop.is_set(): raise Echec('inutile, un autre a répondu')
                if time.time() > fin: raise TimeoutError
                if not c: break
                *L, reste = (reste + c).split(b'\n')
                for l in L:
                    if not l.startswith(b'data:'): continue
                    try: d = json.loads(l[5:])
                    except ValueError: continue
                    if d.get('type') == 'message_start': vrai = d['message'].get('model') or m
                    if d.get('type') == 'error': raise Echec(str(d.get('error'))[:160])
                    x = d.get('delta') or {}
                    if x.get('type') == 'text_delta': t.append(x['text'])
                    arret = x.get('stop_reason') or arret
    except Echec as e:
        if not (stop and stop.is_set()) and not str(e).startswith('HTTP '): _bilan(m, str(e), 429 if '429' in str(e) or 'ate limit' in str(e) else 0)
        raise
    except (OSError, http.client.HTTPException) as e:
        if stop and stop.is_set(): raise Echec('inutile, un autre a répondu')
        lent = isinstance(e, TimeoutError) or time.time() > fin
        _bilan(m, 'trop lent' if lent else repr(e)); raise Echec(f'rien en {delai:.0f} s' if lent else repr(e)[:120])
    finally: clos.set()
    s = ''.join(t).strip()
    if arret == 'max_tokens' or not s: _bilan(m, 'réponse vide ou coupée'); raise Echec('réponse vide ou coupée')
    if vrai.split('/')[-1] not in m and m.split('/')[-1] not in vrai: _bilan(m, 'remplacé par ' + vrai); raise Echec('remplacé en douce par ' + vrai)
    _bilan(m); return s

def demander(texte, chaine, tag='divers', delai=300, sortie=6000, fond=False, attente=1800):
    """Essaie les modèles l'un après l'autre (jamais en parallèle), en sautant ceux au repos. Pour les campagnes."""
    err = []
    for m in chaine:
        if fond and trop(m): err.append(f'{m} : part des campagnes épuisée pour aujourd’hui'); continue
        if (r := repos(m)): err.append(f'{m} au repos {r/60:.0f} min'); continue
        try:
            with place(m.split('/')[0], fond, attente):
                t0 = time.time(); return m, appel(m, texte, tag, delai, sortie), time.time() - t0
        except Echec as e: err.append(f'{m}: {e}')
    raise Echec(' | '.join(err))

if __name__ == '__main__':
    for m, x in sorted(_sante().items()):
        r = max(0, x['repos'] - time.time()) / 60
        print(f"{m:52} aujourd'hui {x.get('njour', 0) if x.get('jour') == _jour() else 0:4}  ok {x['ok']:4}  échecs {x['ko']:4}  " + (f"au repos {r:.0f} min, {x.get('erreur', '')[:70]}" if r else 'disponible'))
