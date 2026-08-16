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
  ne le voit pas : il vérifie l'effet attendu, jamais l'absence d'effets non attendus.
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
  `test/isolate-leak.test.mjs` et `test/probe-gate.test.mjs` (sonde préalable). Toute modif de
  `src/run.mjs` qui touche le sceau, l'isolation, la sonde ou les codes de sortie exige un test
  qui échoue sans le correctif.
- Codes de sortie = contrat public documenté dans le README (0 succès · 1 épuisé · 2 escalade ·
  3 sceau rompu · 4 stérile · 5 fuite de périmètre · 6 sonde en échec). Les changer casse les
  appelants — bump majeur. En ajouter un nouveau (comme le 6) reste une addition, pas cassant.
- Toute friction rencontrée en usage réel va dans [`BACKLOG.md`](BACKLOG.md), une entrée =
  un manque constaté sur une campagne datée, avec la trace. Pas d'idée en l'air.
- Le paquet est consommé en dépendance versionnée (`github:oscardcstudio-cell/free-workers#tag`).
  Bump `package.json` + tag avant qu'un projet consommateur puisse voir un correctif.
