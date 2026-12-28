#!/usr/bin/env python3
"""Ordre de passage des modèles gratuits, décidé tout seul : exactitude mesurée x fiabilité vécue sur cette machine x vitesse,
parmi les seuls fournisseurs que TU as branchés. Écrit ~/.atelier-freeworker/ordre.json, lu par gratuit.py et par l'Atelier.
  python3 chef/ordre.py      recalcule et affiche        (fw le refait tout seul une fois par jour)
Mesures, de la plus faible à la plus forte : atelier/benchmark-reference.json, ton propre benchmark (bouton de l'Atelier),
chef/scores.json, puis ~/.atelier-freeworker/scores.json si tu fais passer ton propre examen."""
import json, os, time, urllib.request
import gratuit
I = os.path.dirname(os.path.abspath(__file__)); D = os.path.expanduser('~/.atelier-freeworker'); F = D + '/ordre.json'
PETITS_SEULEMENT = ('groq/',)                          # refusent les gros textes
DERNIERS = ('swiss-ai/apertus-v1.5-70b',)              # Public AI : crédit offert une seule fois, donc après tous les autres et jamais en campagne
RARES = ('alibaba_cloud/', 'cohere/', 'open_router/')  # réserve unique ou minuscule : jamais en tête du trafic courant

def lire(f, d):
    try: return json.load(open(f, encoding='utf8'))
    except Exception: return d

def mesures():
    E = {}
    for f in (I + '/../atelier/benchmark-reference.json', D + '/benchmark.json'):
        for r in lire(f, {}).get('resultats', []):         # score sur 7 ramené aux 13 épreuves de l'examen
            if r.get('max') and r.get('latence') and not r['modele'].startswith('ollama'):
                E[r['modele']] = {'total': 13 * r['score'] / r['max'] * .85, 'sans_reponse': 0, 'mediane_s': r['latence']}
    for f in (I + '/scores.json', D + '/scores.json'): E.update(lire(f, {}).get('modeles', {}))
    return E

def branches():
    """Modèles que le proxy sert vraiment avec tes clés ; None si le proxy ne répond pas."""
    try:
        r = urllib.request.Request(gratuit.A + '/v1/models', headers={'x-api-key': 'freecc'})
        with urllib.request.urlopen(r, timeout=8) as f: return {m['id'].removeprefix('anthropic/') for m in json.loads(f.read())['data']}
    except Exception: return None

def calcule():
    S, B, L = lire(D + '/places/sante.json', {}), branches(), []
    for m, r in mesures().items():
        if gratuit.payant(m) or (B is not None and m not in B): continue
        s = S.get(m, {}); ok, ko, muet = s.get('ok', 0), s.get('ko', 0), r['sans_reponse']
        juste = (r['total'] + 1) / (15 - (0 if r.get('coupe') else muet))
        fiable = (ok + 3) / (ok + ko + 4) * (1 - muet / 26)
        if juste >= .6 and fiable >= .4: L.append({'modele': m, 'juste': round(juste, 2), 'fiable': round(fiable, 2), 's': r['mediane_s'] or 60})
    def tri(cle, filtre=lambda x: True): return [x['modele'] for x in sorted(filter(filtre, L), key=cle, reverse=True)]
    vite = lambda x: x['juste'] * x['fiable'] - min(x['s'], 60) / 100
    rare, petit = (lambda x: x['modele'].startswith(RARES)), (lambda x: x['modele'].startswith(PETITS_SEULEMENT))
    courant = tri(vite, lambda x: not rare(x) and not petit(x)) + tri(vite, lambda x: rare(x) and not petit(x))
    # un fournisseur ajouté à la main s'appelle custom_<numéro propre à la machine>
    fin = [m for d in DERNIERS for m in sorted(B or ()) if m.startswith('custom_') and m.endswith('/' + d)]
    return {'date': time.strftime('%F %H:%M'), 'petit': (tri(vite, lambda x: not rare(x)) or courant)[:5] + fin, 'gros': courant[:6] + fin, 'auto': courant,
            'fort': tri(lambda x: x['juste'] * 2 + x['fiable'] * .5 - min(x['s'], 120) / 400, lambda x: not petit(x))[:5], 'detail': sorted(L, key=lambda x: -x['juste'])}

def ecrit():
    o = calcule()
    if not o['petit']: return lire(F, {})                   # rien d'utilisable : l'ancien ordre reste
    os.makedirs(D, exist_ok=True); t = f'{F}.{os.getpid()}.tmp'
    with open(t, 'w', encoding='utf8') as f: json.dump(o, f, indent=1)
    os.replace(t, F); return o

if __name__ == '__main__':
    o = ecrit()
    if not o: raise SystemExit("Aucun modèle utilisable : ouvre l'Atelier, « Comptes & jauges », et ajoute au moins une clé gratuite.")
    for k in ('petit', 'gros', 'fort', 'auto'): print(f'{k:6}', ' > '.join(x.split('/')[-1] for x in o.get(k, [])))
