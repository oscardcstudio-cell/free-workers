> Hiérarchie : hérite de C:\dev\claude\CLAUDE.md et C:\dev\claude\oscardcstudio\CLAUDE.md

# CLAUDE.md — free-workers

Boucle d'exécution autonome sur tokens gratuits, juge scripté. Ce fichier = règles pour
travailler **sur** l'outil. Le mode d'emploi pour l'utiliser vit dans [`README.md`](README.md),
les frictions mesurées dans [`BACKLOG.md`](BACKLOG.md).

## Invariants (lire en premier, ne jamais négocier)

- **Le CLI Claude orchestre, il n'exécute pas.** Il écrit le spec avant, lit le journal après.
  Toute proposition qui le remet en exécutant est hors sujet — Oscar l'a énoncé neuf fois.
- **Le juge n'est jamais un modèle.** C'est une commande shell dont l'exit code décide, et il
  vérifie un effet sur disque, pas une déclaration. Raison : historique documenté de modèles
  qui racontent avoir appelé un outil sans l'avoir fait.
- **Le sceau du juge ne bouge pas.** Le juge vit dans un dossier que l'exécutant peut écrire :
  son empreinte est prise au départ et revérifiée à chaque tour. Empreinte cassée = sortie 3,
  arrêt immédiat, verdict non fiable. Ne jamais assouplir ce contrôle « pour débloquer ».
- **Jamais déclarer l'abonnement Claude comme fournisseur** dans le proxy. Des comptes Teams
  et Max ont été bannis pour ça.
- **Aucune fusion automatique** du travail d'une campagne vers la branche principale. Décider
  qu'un travail mérite d'entrer est un jugement humain.

## Ce qui casse en vrai (mesuré, pas supposé)

- `isolate: true` fixe le répertoire courant, **il ne confine pas les écritures** — un chemin
  absolu en sort, et `--dangerously-skip-permissions` (nécessaire en headless) exclut tout
  gardien côté Claude Code. Corrigé le 2026-08-14 : détection (pas confinement) — le dépôt
  d'origine est comparé à son empreinte de départ avant chaque verdict, écart = arrêt code 5.
  Détail et transcript dans [`BACKLOG.md`](BACKLOG.md).
- L'isolation est **git seulement**. Un exécutant qui a `DATABASE_URL` écrit en prod et le juge
  ne le voit pas : il vérifie l'effet attendu, jamais l'absence d'effets non attendus. Réponse
  partielle depuis le 2026-08-23 : `writePaths` déclare le périmètre **positif** d'écriture sur
  disque (sortie code 8). Ça ne couvre que le disque surveillé — un effet réseau ou base reste
  invisible. Une liste d'interdits ne remplacera jamais le périmètre positif : l'exécutant
  trouve une autre porte, c'est mesuré (incident Mecene 2026-08-14).
- **Refusé n'est pas non-évalué.** Un juge qui dépasse son délai ou se fait tuer ne rend pas de
  verdict : le lire comme un échec compte une faute que l'exécutant n'a pas commise et lui
  renvoie un message de plomberie comme correction à apporter. Séparé le 2026-08-23 (champ
  `nonEvalue`, sortie code 7). Limite mesurée : sous `shell: true`, un juge dont le binaire est
  introuvable ressort en `status 1` — indistinguable d'un refus honnête, le shell avale la
  distinction. Ne pas prétendre le détecter.
- **Un verdict sans tampon ne prouve rien.** Chaque tour porte `etat`, l'empreinte de
  l'arborescence au moment du jugement — sinon une ligne de journal se relit comme valable pour
  n'importe quel état ultérieur. Même raison que le sceau du juge, appliquée au verdict.
- **Toute coupe est annoncée** (`[…tronqué : N caractères omis]` + champ `tronque`). Une
  troncature muette se relit comme un texte complet : c'est comme ça qu'on a conclu « le modèle
  n'a rien produit » sur une sortie coupée, le 2026-08-15.
- Un worktree neuf n'est **jamais un dossier de confiance** ni pourvu de `node_modules` — les
  deux bloquent au premier tour et ressemblent à une incapacité du modèle.
- Le catalogue de modèles gratuits **se périme en une semaine**. Un modèle câblé en dur est
  mort avant la campagne suivante. Corrigé le 2026-08-14 : `run.mjs` appelle `src/probe.mjs`
  avant le premier tour et refuse de démarrer si aucun modèle ne répond (code de sortie 6).
- Un `Ctrl+C` reçu par le harnais pendant un tour tue maintenant l'exécutant (`taskkill /T
  /F`), corrigé le 2026-08-14. Un kill EXTERNE du harnais lui-même (sans `/T`) reste hors
  d'atteinte sans bac à sable natif — aucun code JS ne peut s'exécuter dans ce cas.

## Écrire une consigne pour un petit modèle

**Une action, zéro condition.** Pas de « si ça existe », pas de « sinon ». Mesuré : une
consigne à une seule branche conditionnelle → 5 tours, 0 fichier écrit. L'état vit sur disque
et la logique conditionnelle appartient au juge, pas à la consigne.

**Un modèle *reasoning* ne rend pas de sortie structurée parce qu'on la lui demande.** Mesuré
le 2026-08-15 sur `nemotron-3.5-lightning-30b-a3b`, barreau haut de l'échelle en service :
consigne « retourne UNIQUEMENT un JSON, pas d'explication », 1500 tokens saturés de
raisonnement, jamais de JSON émis. Ces modèles sont élus par `models.mjs` sur leur capacité à
**appeler un outil**, pas à conclure en texte contraint — voir [`BACKLOG.md`](BACKLOG.md)
§« Le sélecteur n'optimise qu'un critère ». Sur une tâche de classification ou d'extraction :
contraindre côté API (`response_format: {type:"json_object"}` chez NIM et les endpoints
OpenAI-compatibles) plutôt que côté prompt, ou prendre un modèle non-*reasoning*.

**Ne jamais conclure qu'un modèle échoue sur une sortie tronquée.** Même mesure, premier
essai à `max_tokens: 200` : le modèle avait été coupé en plein raisonnement et l'extracteur a
« trouvé » un JSON qui était le gabarit recopié depuis le prompt. Faux positif dans les deux
sens. Vérifier `usage.completion_tokens` contre la limite demandée avant tout verdict.

## Travailler sur le code

- `npm test` avant tout commit — `test/seal.test.mjs` (sceau), `test/isolate.test.mjs`,
  `test/isolate-leak.test.mjs`, `test/probe-gate.test.mjs` (sonde préalable),
  `test/unjudged.test.mjs` (juge non évaluable), `test/write-perimeter.test.mjs` (périmètre
  d'écriture) et `test/verdict-stamp.test.mjs` (stérilité, tampon, troncature). Toute modif de
  `src/run.mjs` qui touche le sceau, l'isolation, la sonde ou les codes de sortie exige un test
  qui échoue sans le correctif — vérifier ce point en stashant le correctif, pas en le supposant.
  **Et lire le résultat du stash comme un aiguillage, pas comme une formalité** : test rouge =
  il a des dents, on garde. Test vert alors que le défaut est bel et bien revenu = le test n'est
  pas en cause, c'est le harnais qui n'a aucun garde-fou pour ce cas — écrire la règle manquante
  avant d'écrire un autre test. (Repris de `blocking-io-guard` §5 chez bytedance/deer-flow, qui
  en fait une étape numérotée obligatoire plutôt qu'une bonne intention.)
- Codes de sortie = contrat public documenté dans le README (0 succès · 1 épuisé · 2 escalade ·
  3 sceau rompu · 4 stérile · 5 fuite de périmètre · 6 sonde en échec · 7 juge non évaluable ·
  8 périmètre d'écriture). Les changer casse les appelants — bump majeur. En ajouter un nouveau
  reste une addition, pas cassant.
- **Un faux exécutant ne se simule pas par un `claude` bidon en tête de PATH sur Windows** : un
  shim `.cmd` marche en `spawnSync` mais pend indéfiniment avec `spawn` async (mesuré le
  2026-08-23). Les tests simulent l'écriture fautive via le **juge**, qui est une vraie commande
  shell — c'est ce que font `isolate-leak` et `write-perimeter`.
- Toute friction rencontrée en usage réel va dans [`BACKLOG.md`](BACKLOG.md), une entrée =
  un manque constaté sur une campagne datée, avec la trace. Pas d'idée en l'air.
- Le paquet est consommé en dépendance versionnée (`github:oscardcstudio-cell/free-workers#tag`).
  Bump `package.json` + tag avant qu'un projet consommateur puisse voir un correctif.

## Tâches = Beads
Les tâches restantes vivent dans Beads (`bd ready`, `bd list`), pas dans un fichier de notes. Une tâche finie : `bd close <id>`.
