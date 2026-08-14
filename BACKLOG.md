# BACKLOG — free-workers

Frictions rencontrées en usage réel. Une entrée = un manque constaté sur une campagne datée,
pas une idée d'amélioration en l'air.

## TRAITÉ (2026-08-14) — `isolate: true` ne confine pas les écritures — l'arbre de travail EST touché

Garantie réellement obtenue : **détection, pas confinement**. Un vrai bac à sable est hors
d'atteinte sans mécanisme OS — l'exécutant tourne avec `--dangerously-skip-permissions`
(nécessaire en headless), qui exclut tout gardien de permissions côté Claude Code. À la
place : `git status --porcelain` du dépôt d'origine est capturé juste après la création du
worktree, revérifié avant chaque lecture de verdict. Écart avec l'empreinte de départ = tour
arrêté en **code 5** (`fuite de périmètre`), journalisé, avant que la boucle ne continue
aveuglément. Ça n'empêche pas l'écriture parasite — elle a déjà eu lieu quand la boucle
s'arrête — mais ça empêche une campagne de tourner encore dix tours dessus sans que personne
ne le voie. Couverture : dépôt git d'origine seulement (le `.free-workers/` du journal et le
worktree lui-même sont filtrés du diff, ce sont des écritures attendues). Vérifié par
`node test/isolate-leak.test.mjs`, qui simule la fuite via le juge (même technique que
`seal.test.mjs` pour la falsification) sans dépendre du comportement d'un modèle réel.
README corrigé pour ne plus promettre « l'arbre n'est jamais touché ».

Le README promet « votre arbre de travail n'est jamais touché ». Mesuré faux le 2026-08-13,
campagne Mecene : le worktree ne fait que fixer le répertoire courant, et un chemin absolu en
sort. Le transcript de l'exécutant, tour 3 :

```
Write → C:\dev\claude\oscardcstudio\subvention_match\tests\montant.test.ts
```

Le dépôt principal, pas le worktree. Le fichier y est resté après la fin de la campagne. À
sa décharge l'exécutant ne trichait pas : il cherchait son propre fichier (`find /workspace`,
`pwd && ls -la` en boucle) et a fini par écrire à un chemin deviné. L'effet est le même —
la promesse d'isolation ne tient pas, et personne ne le voit puisque le juge, lui, regarde
au bon endroit.

Aucune écriture ne visait la source sous test, en revanche : la garde anti-falsification
du juge n'a pas été sollicitée. Ce n'est pas un cas de détournement de récompense, c'est une
fuite de périmètre.

À faire : refuser au démarrage tout chemin d'écriture hors du worktree, ou à défaut le
signaler dans le journal comme `suspect`. Et corriger la promesse du README tant que ce n'est
pas fait.

## L'isolation ne couvre de toute façon rien d'externe

Même campagne, décidé avant de coder. Un exécutant qui a `DATABASE_URL` écrit dans la base
de production depuis le worktree, et le juge ne voit que la ligne qu'on lui demande de
regarder. La première tâche envisagée (mettre à jour une date de vérification en base) a été
écartée pour ça.

À faire : dire dans le README que l'isolation est **git seulement**, et que toute campagne
touchant une ressource externe (base, API qui écrit, bucket) doit soit s'en passer, soit
recevoir des identifiants en lecture seule. Le juge ne peut pas rattraper une écriture
latérale — il vérifie l'effet attendu, pas l'absence d'effets non attendus.

## Un worktree n'a pas de `node_modules`, donc pas de lanceur de tests

Même campagne. Un juge qui lance `vitest` échoue au premier tour dans le worktree : git ne
matérialise que les fichiers suivis. Le juge a dû rattacher lui-même le `node_modules` du
dépôt principal en jonction, en dérivant sa racine depuis le fichier `.git` du worktree
(`gitdir: <principal>/.git/worktrees/<nom>`). Une quinzaine de lignes que chaque juge de
campagne « tests » réécrira à l'identique.

À faire : rattacher `node_modules` à la création du worktree quand le dépôt principal en a
un — ou, à défaut, documenter la dérivation dans le README pour qu'elle ne soit pas
redécouverte à chaque fois.

## Le worktree n'est jamais un dossier de confiance — l'exécutant perd ses outils

Bloquant constaté au premier tour réel, campagne Mecene du 2026-08-13. Le journal :

```
"aBouge": false,
"workerErr": "Ignoring 12 permissions.allow entries from .claude/settings.json:
              this workspace has not been trusted."
```

Le `CLAUDE_CONFIG_DIR` vide donné à l'exécutant règle le problème d'identifiants, mais il
part aussi sans dossier de confiance : le CLI ignore les permissions et l'exécutant ne peut
plus écrire. Il tourne 52 s, ne produit rien, et le juge refuse — un refus qui ressemble à
une incapacité du modèle alors que c'est un blocage de harnais. Structurel, parce que le
worktree est horodaté : son chemin est neuf à chaque campagne, donc jamais approuvé.

Contourné à la main en écrivant dans le `.claude.json` du worker :
`projects["<chemin du worktree>"].hasTrustDialogAccepted = true` (les deux graphies de
séparateur, Windows).

À faire : poser cette clé à la création du worktree, pour le chemin qu'on vient de créer.
C'est le harnais qui choisit ce dossier, c'est à lui de l'approuver.

## Le verdict du juge ne revient pas à l'exécutant

Le prompt est rejoué identique et l'état vit sur disque : l'exécutant voit donc son fichier
précédent, mais pas **pourquoi** il a été refusé. Sur une tâche où le juge exige une
couverture précise (chaque mutant doit mourir), le modèle réécrit une variante proche au
tour suivant sans savoir ce qui manquait.

À faire : évaluer si passer la sortie du juge du tour précédent dans le prompt change le taux
de réussite — en gardant l'invariant qui compte, à savoir que le verdict reste produit par le
script et jamais par le modèle.
