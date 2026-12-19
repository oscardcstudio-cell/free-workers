"""Une campagne sur plusieurs fournisseurs gratuits à la fois : une demande à la fois par fournisseur, reprise après coupure,
essai de 10 réponses avant de continuer, heure de fin, fournisseurs en panne ou toujours faux écartés. Juge : test_campagne.py

  import sys; sys.path.insert(0, 'CHEMIN/free-workers/chef'); import campagne, gratuit; gratuit.preparer()
  r = campagne.campagne({'cle': 'consigne'}, gratuit.AUTO, lambda cle, texte: True, 'resultats.jsonl', tag='nuit-x', heures=6)
"""
import contextlib, json, os, sys, threading, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gratuit

def campagne(jobs, modeles, juge, fichier, tag='campagne', heures=6, delai=300, sortie=6000):
    fin, v, faits, rates, arret = time.time() + heures * 3600, threading.Lock(), {}, [], [None]
    with contextlib.suppress(FileNotFoundError), open(fichier, encoding='utf8') as f:
        for l in f:
            with contextlib.suppress(ValueError, KeyError, TypeError): d = json.loads(l); faits[d['cle']] = d['texte']
    reste = [k for k in jobs if k not in faits]                 # à prendre ; un travail pris n'y est plus
    essayes, faux, en_cours = {k: set() for k in reste}, dict.fromkeys(reste, 0), [0]
    par = {}
    for m in modeles: par.setdefault(m.split('/')[0], []).append(m)
    actifs, recues = set(par), []                               # recues : (fournisseur, bonne) des premières réponses

    def trier():        # sous verrou : ce que plus aucun fournisseur actif ne peut essayer est raté
        for k in [k for k in reste if faux[k] >= 3 or (actifs and actifs <= essayes[k])]: reste.remove(k); rates.append(k)

    def fil(f):
        pannes = suite = 0
        while True:
            with v:
                trier()
                if arret[0] or f not in actifs or not (reste or en_cours[0]): return
                if time.time() >= fin: arret[0] = 'heure de fin' if reste else None; return
                k = next((k for k in reste if f not in essayes[k]), None)
                if k is not None: reste.remove(k); en_cours[0] += 1
            if k is None: time.sleep(.05); continue             # un travail en cours ailleurs peut revenir
            texte = None
            try: m, texte, s = gratuit.demander(jobs[k], par[f], tag, min(delai, max(5, fin - time.time())), sortie, fond=True, attente=60)
            except Exception: pass                              # une panne : le travail n'y est pour rien
            bon = False
            if texte is not None:
                with contextlib.suppress(Exception): bon = bool(juge(k, texte))
            with v:
                en_cours[0] -= 1
                if texte is None:
                    reste.append(k); pannes += 1
                    if pannes >= 2: actifs.discard(f)
                    continue
                pannes = 0; recues.append((f, bon))
                if bon:
                    suite = 0; faits[k] = texte
                    with open(fichier, 'a', encoding='utf8') as o: o.write(json.dumps({'cle': k, 'modele': m, 'texte': texte, 's': round(s, 1)}, ensure_ascii=False) + '\n')
                else:
                    suite += 1; faux[k] += 1; essayes[k].add(f); reste.append(k)
                    if suite >= 5: actifs.discard(f)
                if len(recues) == 10:
                    for g in list(actifs):                      # chacun est jugé sur ses réponses : un mauvais n'arrête pas les bons
                        n = [b for h, b in recues if h == g]
                        if len(n) >= 2 and sum(n) < .7 * len(n): actifs.discard(g)
                    if not any(b for g, b in recues if g in actifs): arret[0] = f'essai : {sum(b for _, b in recues)} bonnes sur 10'

    fils = [threading.Thread(target=fil, args=(f,), daemon=True) for f in par]
    for t in fils: t.start()
    for t in fils: t.join()
    if reste and not arret[0]: arret[0] = 'plus aucun fournisseur'
    return {'faits': faits, 'rates': rates, 'arret': arret[0]}
