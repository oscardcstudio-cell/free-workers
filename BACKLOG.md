# BACKLOG — free-workers

Frictions rencontrées en usage réel. Une entrée = un manque constaté sur une campagne datée,
pas une idée d'amélioration en l'air.

## `maxConsecutiveFailures` (déf. 5) escalade à tort sur une campagne multi-items incrémentale [2026-08-17]

Mesuré sur campagne subvention_match (extraction 188 pages, 1 item écrit/tour, judge exit 0
seulement à 188/188) : escalade code 2 après exactement 5 tours, alors que 3 items venaient
d'être écrits (`aBouge:true` à chaque tour). Cause : `consecutiveFailures` s'incrémente sur
tout `judgeExit!==0` (`src/run.mjs:490`), sans regarder `aBouge` — sur ce genre de campagne le
juge ne peut RENDRE 0 qu'au tout dernier tour, donc le compteur grimpe en continu et le défaut
(5) déclenche systématiquement, peu importe le progrès réel. `maxIdleIterations` (déf. 3, lui
regarde `aBouge`) est le vrai détecteur de blocage pour ce pattern. Contournement appliqué :
`maxConsecutiveFailures` réglé égal à `maxIterations` pour toute campagne où le juge est
« tout ou rien » sur N items. À faire : soit documenter la règle dans le README (§Champs), soit
faire dépendre `consecutiveFailures` de `aBouge` plutôt que du seul verdict du juge.

## TRAITÉ (2026-08-17) — install globale cassée : symlink `npm link` mort

Symptôme : `free-workers --version` échouait, le bin shim existait
(`%APPDATA%\npm\free-workers`) mais semblait pointer nulle part. Root cause réelle (pas celle
supposée au départ — ni antivirus, ni nvm, ni install jamais terminé) : `npm ls -g` montrait
`free-workers@` sans version, et `node_modules\free-workers` était un **symlink `npm link`**
vers `C:\dev\claude\packages\free-workers`, dossier qui n'existe plus (repo migré en
dépendance GitHub versionnée, cf. règle anti-vendoring meta). Un `npm link` fait pendant le
développement local n'a jamais été retiré au passage en distribution GitHub — l'install
globale n'était donc jamais réellement `npm i -g github:...`, c'était un lien mort.
Fix : `npm uninstall -g free-workers` puis `npm install -g
github:oscardcstudio-cell/free-workers#v0.5.0`. Vérifié : `node_modules\free-workers` contient
maintenant le vrai code (`src/`, `scripts/`, `package.json`), plus un symlink.
Garde-fou à poser : avant tout `npm link` sur ce paquet en dev, penser à `npm unlink -g` en
fin de session — sinon la prochaine install globale silencieusement inerte.

## TRAITÉ (2026-08-14) — sonde de disponibilité absente avant la campagne

Garantie réellement obtenue : `run.mjs` appelle une **sonde** (commande shell, exit 0 = au
moins un modèle répond) AVANT le premier tour et avant même la création d'un worktree isolé.
Par défaut c'est `src/probe.mjs` (réutilisée telle quelle, pas réécrite) invoquée avec un
seul essai par modèle candidat. Échec : arrêt en **code 6**, journalisé (`stop: 'sonde de
disponibilité'`), sortie de la sonde incluse — avant que le juge n'ait jamais tourné. Le champ
`probe` du spec accepte n'importe quelle commande shell (même contrat que `judge`) ou `false`
pour désactiver — utilisé par les tests existants (`seal`, `isolate`, `isolate-leak`), qui ne
testent pas ce chemin et ne doivent pas dépendre du réseau ni de `~/.fcc/.env`. Vérifié par
`node test/probe-gate.test.mjs` (sonde simulée localement, déterministe, aucun réseau) : sonde
en échec → code 6 sans qu'aucun tour n'ait lieu ; sonde ok → le premier tour a bien lieu.

Non couvert : la sonde teste des modèles candidats NVIDIA NIM en direct (le catalogue que
`models.mjs` propose pour câbler `~/.fcc/.env`), pas nécessairement les modèles exacts
configurés dans `models` du spec — elle mesure « le fournisseur répond-il en ce moment »,
pas « ce barreau précis répond ». C'est la sonde qui existait déjà, pas une nouvelle.

## TRAITÉ (2026-08-14) — terminaison des processus enfants Windows, cas de l'interruption

Garantie réellement obtenue : un `Ctrl+C` (SIGINT/SIGTERM) reçu **par le harnais lui-même**
pendant qu'un tour tourne tue maintenant l'exécutant avant de quitter (`taskkill /PID <pid>
/T /F` sur Windows), au lieu de le laisser en orphelin consommer le quota gratuit après la fin
du tour. Le chemin de kill par timeout (`timeoutSeconds` dépassé) existait déjà et couvrait
déjà ce cas ; le trou réel était l'absence de gestionnaire SIGINT/SIGTERM — ajouté, avec le
code de kill factorisé dans une seule fonction (`tuerArbre`) utilisée aux deux endroits.

Non couvert, et non couvrable sans dépendance native : un **kill externe du harnais**
lui-même (`taskkill /PID <pid-du-harnais> /F` sans `/T`, ou un crash du process) ne laisse
aucune chance à du code JS de s'exécuter — ni SIGINT/SIGTERM ni `process.on('exit', …)`. Seul
un vrai Ctrl+C dans un terminal (que Windows traduit en signal JS attrapable) est couvert.
Pas de test automatisé pour ce point : simuler un vrai Ctrl+C terminal de façon fiable et
multiplateforme dans un test headless n'est pas praticable sans dépendance nouvelle — vérifié
par lecture de code et par le mécanisme de kill déjà éprouvé côté timeout (même fonction).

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

## Le sélecteur n'optimise qu'un critère, et il n'est écrit nulle part

`models.mjs` tranche par **appel réel avec outils**. C'est le bon critère pour ce que fait
la boucle — raisonner puis appeler un outil — mais l'échelle qu'il écrit dans `~/.fcc/.env`
est ensuite lue comme « les meilleurs modèles gratuits », sans mention de ce pour quoi ils
ont été élus. Un projet qui vient y chercher un modèle de **classification** hérite d'un
choix fait pour l'agentique sans le savoir.

Mesuré le 2026-08-15 (projet subvention_match, tri de posts Reddit → JSON, 5 posts, **N=1
par modèle** — signal, pas preuve) :

| Modèle | Durée | Sortie | Tri |
|---|---|---|---|
| `nvidia/nemotron-3.5-lightning-30b-a3b` (barreau opus en service) | 6 s, 1500 tokens **saturés** | jamais de JSON — raisonne sans converger | rate 1 des 3 attendus |
| `meta/llama-3.3-70b-instruct` | 44 s | JSON propre | correct |

Le barreau haut de l'échelle est donc **inutilisable tel quel** sur une tâche de sortie
structurée : c'est un modèle *reasoning*, il déroule et ne conclut pas. Rien dans l'outil ne
le signale.

À faire, par ordre de coût croissant : (1) une phrase dans le README, au point où `models.mjs`
est présenté, disant quel critère il optimise — c'est 90 % du bénéfice ; (2) un second profil
de sélection (`--profil classification`) qui tranche par « rend un JSON valide au premier
essai » au lieu de l'appel outillé, et écrit une seconde échelle. Piste non testée qui peut
changer le classement : `response_format: {type:"json_object"}` côté NIM.

## Améliorations captées en usage (drain 2026-08-14)
- [x] [free-workers] termination processus enfants Windows robuste (bloc défaut durable) (capté 2026-08-13, projet claude) → traité 2026-08-14, voir §TRAITÉ « terminaison des processus enfants Windows »
- [x] [free-workers] intégrer sonde modèles en health-check système pré-run (capté 2026-08-13, projet claude) → traité 2026-08-14, voir §TRAITÉ « sonde de disponibilité »
- [ ] [free-workers] clarifier isolate=git only en README ; journal en repo principal pas worktree ; état survival sur échec exécutant (capté 2026-08-13, projet subvention_match)
- [x] [free-workers] limites d'usage (spec JSON, juge shell manuel) sous-documentées. (capté 2026-08-14, projet claude) → traité 2026-08-14, README section « Le coût d'entrée » + exemple de juge minimal
- [x] [free-workers] limites réelles (spec JSON, juge shell manuel) sous-documentées (capté 2026-08-14, projet claude) → doublon de la ligne précédente, même traitement
- [x] [free-workers] README clarifié (détection hors périmètre, pas confinement faux). (capté 2026-08-14, projet claude) → déjà fait, commit 87719fa
- [x] [free-workers] README annonçait isolation inexistante (documenté honnêtement après audit) (capté 2026-08-14, projet claude) → déjà fait, commit 87719fa

## Améliorations captées en usage (drain 2026-08-14)
- [ ] [free-workers] README inapplicable documenté honnêtement (capté 2026-08-14, projet claude)
- [ ] [free-workers] BUG chemins Windows dans l'écriture des dumps raw : le chemin absolu du dossier cible (`C:\dev\...\subvention_match\.free-workers\raw\<hash>.html`) perd ses backslashes et devient un NOM DE FICHIER à la racine du repo (`devclaudeoscardcstudiosubvention_matchfree-workersraw<hash>.html`), plus un répertoire corrompu contenant un `:` littéral (`C:devclaude...raw`, encodage MSYS U+F03A) qui fait hanger `du`/`find` récursifs. Constaté le 2026-08-17 sur subvention_match (3 dumps + 1 dossier), nettoyé le 2026-08-19. Cause probable : chemin construit puis passé par une couche qui strip les `\` (double échappement JSON ou template string) avant `fs.writeFile`. Fix : path.join + vérifier existence du dossier parent, jamais de concat de string avec backslashes. (capté 2026-08-19, projet subvention_match)

## Campagne Auto-Polymarket du 2026-08-23 — 4 frictions mesurées

Contexte : juge CLV scellé (`Auto_Polymarket/scripts/clv_judge.mjs`), spec `isolate: true`,
3 tours bornés. Traces : `Auto_Polymarket/.claude/worktrees/free-workers-*`.

- [ ] **Le coût ambiant écrase la tâche, et c'est ce qui décide si le tier gratuit est jouable.** Un tour a demandé **103 778 tokens d'entrée** pour une tâche dont la charge utile pèse ~2 000 (un brief de 5 Ko + un journal). Le reste est du décor : prompt système Claude Code, schémas d'outils, listings de skills/agents, et la chaîne CLAUDE.md du repo cible (52 435 caractères ≈ 16k tokens à elle seule). Conséquences mesurées sur l'échelle : barreau Groq refuse net (`HTTP 413`, limite 8 000 tokens/min, 13× trop petit, échec en 2,9 s) ; barreau Gemini accepte mais un seul tour mange 42 % du quota minute (250 000 input/min, `HTTP 429` au tour suivant). Sur ce harnais, la question « les modèles gratuits sont-ils bons ? » ne se pose jamais : ils refusent la requête avant de raisonner. **Piste** : un mode « contexte maigre » — répertoire de travail nu, sans chaîne CLAUDE.md ni outillage projet. À 10k tokens le tour, le barreau Gemini passerait de 2 à 25 tours par minute.

- [ ] **La fuite de périmètre s'est produite pour de vrai, et le détecteur ne peut pas la distinguer du travail de l'opérateur.** Tour 3 : l'exécutant a écrit `candidate/select.mjs` **dans le dépôt d'origine**, pas dans son worktree (la copie du worktree est restée intacte, celle du dépôt est passée de `<= 0.40` à `<= 0.30`). Confirmation directe que `isolate` fixe le cwd sans confiner les écritures. Mais le même arrêt code 5 a listé trois fichiers que **j'éditais moi-même en parallèle** (`src/config.js`, `detectPrimaryStrategy.js`, `test_critical_invariants.mjs`) : l'empreinte du dépôt d'origine ne sépare pas l'échappée de l'exécutant du travail humain concurrent. Un opérateur qui code pendant sa campagne déclenche un faux code 5 à chaque tour. **Piste** : restreindre la comparaison aux chemins que l'exécutant a effectivement ouverts en écriture, ou lister l'empreinte par fichier avec l'horodatage du tour.

- [ ] **Le garde anti-stérilité est neutralisé dès que le juge écrit un fichier.** Mon juge tient un journal de campagne (il l'écrit lui-même, pour que l'exécutant ne puisse pas s'attribuer un verdict). Effet de bord : `aBouge` vaut `true` à chaque tour même quand l'exécutant n'a rien produit, donc `maxIdleIterations` ne se déclenche jamais. Deux tours sur trois ont jugé un candidat que personne n'avait modifié, sans que la boucle s'en aperçoive. **Piste** : calculer l'empreinte de stérilité **avant** de lancer le juge, ou exclure les `judgeFiles` et les fichiers écrits par la commande de juge du calcul.

- [x] **Ce qui a bien marché** : la bascule d'échelle sur quota (`claude-opus-5 → claude-sonnet-4-5 → claude-3-5-haiku`, motif `quota tapé`) a fonctionné exactement comme annoncé, sans intervention. Et le barreau bas (NVIDIA NIM) a produit une vraie règle en ~4,5 min là où les deux barreaux hauts n'avaient rien pu envoyer. Qualité de la règle : un seuil déplacé de 0.40 à 0.30, alors que le brief disait explicitement que les seuils de prix ne survivent pas hors échantillon — jugée, refusée sur les trois portes (couverture 23,8 % sous le plancher, gain −0.0136, p 0.726).

## Le juge vérifie l'effet attendu, jamais l'absence d'effets non attendus (partiellement traité)

Constaté en relisant le harnais le 2026-08-23, en transposant le relecteur de skills de
`bytedance/deer-flow` (`skills/public/skill-reviewer` + `contracts/skill_review/*.schema.json`,
MIT). Quatre manques comblés dans la même session, un cinquième reste ouvert.

**Comblé** — `writePaths` : périmètre positif d'écriture sur le disque surveillé, sortie code 8.
Reprend `forbidden_tool_actions` de leurs cas de test, retourné en positif — leur liste est une
liste d'interdits, et l'incident Mecene du 2026-08-14 a montré qu'un agent contourne une liste
d'interdits, pas un périmètre positif.

**Comblé** — refusé ≠ non-évalué (champ `nonEvalue`, code 7, `judgeTimeoutSeconds` réglable).
Reprend leur séparation `readiness` / `assurance` : « c'est bon » et « c'est prouvé à quel
point » ne se mélangent jamais, et on ne revendique jamais un niveau de preuve supérieur à ce
que la preuve établit.

**Comblé** — tampon `etat` sur chaque verdict (empreinte de l'arborescence au moment du
jugement). Reprend leur règle de liaison au `package_digest` : une preuve rattachée à un autre
digest ne prouve rien.

**Comblé** — toute troncature est annoncée (`[…tronqué : N caractères omis]` + champ `tronque`).
Reprend leur champ `truncated` obligatoire dans le snapshot. Réponse directe à la mesure du
2026-08-15 (verdict rendu sur une sortie coupée à 200 tokens).

**Corrigé au passage** — la photo du disque était prise une fois par tour, APRÈS le juge : un
juge qui écrit son rapport à chaque passage faisait bouger le disque éternellement, le compteur
de stérilité ne partait donc jamais. Deux photos serrées encadrent maintenant le seul exécutant.

**Reste ouvert** — le périmètre ne couvre que le disque surveillé. Un exécutant qui a
`DATABASE_URL`, une clé d'API ou un accès réseau produit des effets qu'aucune photo
d'arborescence ne voit. Rien de gratuit ici : il faudrait un bac à sable au niveau OS, ou
retirer les variables d'environnement sensibles de l'exécutant — piste la moins chère, non
explorée : `runWorker` lui passe aujourd'hui `process.env` en entier.

**Non repris de deer-flow, volontairement** : leur `skill-creator` est la skill Anthropic
recopiée telle quelle, leur `find-skills` un wrapper `npx skills`, et leur `bootstrap` fait
réécrire à l'agent son propre `SOUL.md` depuis le chat — l'inverse d'une règle écrite par un
humain. Le reste du dépôt (harnais superagent, 80 k étoiles héritées de la 1.x, réécriture
totale en juin 2026) ne s'applique pas ici : il n'a pas de juge scripté.

## v0.6.0 en usage réel — 2026-08-23, même campagne

- [x] **`writePaths` + détection immédiate : le gain est net.** L'évasion qui mettait trois tours à être vue est maintenant attrapée au premier (`stop: fuite de périmètre`, tour 1). L'échelle inversée (`models: ["haiku","sonnet","opus"]`) évite les deux erreurs de quota par itération : le barreau NIM répond du premier coup.
- [ ] **Mais l'exécutant écrit toujours dans le dépôt d'origine, pas dans son worktree.** Même campagne, v0.6.0 : le modèle a produit une vraie règle (`trade.side === "NO"`, pas une variante triviale) et l'a écrite dans `C:/dev/.../Auto_Polymarket/candidate/select.mjs` tandis que la copie du worktree restait intacte. `writePaths` borne l'écriture *dans* l'espace de travail ; il ne rattrape pas un chemin qui sort de l'espace de travail. Conséquence pratique : le travail utile du tour est produit **hors** de la branche jetable, donc perdu pour la campagne et déposé dans l'arbre de l'opérateur. **Piste** : quand une écriture hors périmètre est détectée et qu'elle correspond à un fichier de `writePaths`, la rapatrier dans le worktree avant d'arrêter — le tour a produit quelque chose, autant ne pas le jeter.
- [ ] **Le juge doit pouvoir dire « je ne tranche pas encore » sans coûter un tour.** Mon juge refuse d'inscrire au journal une règle déjà jugée et rend le même code de sortie qu'un vrai refus. Un `maxUnjudged` existe pour le juge incapable de se prononcer ; il manque le cas symétrique : *l'exécutant n'a rien produit de neuf*. Aujourd'hui c'est au juge de le détecter, ce qui suppose qu'il tienne une mémoire des candidats — pas à sa charge. **Piste** : un code de sortie « rien de neuf à juger » distinct, que la boucle compte comme tour stérile.

- [ ] **Le contrôle de périmètre compte les écritures du JUGE comme celles de l'exécutant.** Campagne du 2026-08-23, v0.6.0 : `writePaths: ["candidate/select.mjs"]`, et la boucle s'est arrêtée en code 8 sur `candidate/JOURNAL.md` — un fichier que **le juge** écrit à chaque verdict, jamais l'exécutant. Contournement immédiat : déclarer les sorties du juge dans `writePaths`, ce qui revient à autoriser l'exécutant à les écrire aussi, donc à affaiblir le périmètre pour une raison qui n'a rien à voir avec lui. Même classe que le garde anti-stérilité signalé plus haut : les deux confondent « le disque a bougé » avec « l'exécutant a agi ». **Piste commune aux deux** : prendre l'empreinte de l'espace de travail *avant* de lancer la commande de juge, et n'attribuer à l'exécutant que le delta antérieur.

## Améliorations captées en usage (drain 2026-09-15)
- [ ] [free-workers] documenter critère sélection (optimisé agentique seul) + gap classification + upgrade path vers sélecteur par use case (capté 2026-08-16, projet subvention_match)
- [ ] [free-workers] juge scripté insuffisant pour valeur-fausse-crédible, besoin passe juge Claude indépendant post-extraction (capté 2026-08-17, projet subvention_match)
- [ ] [free-workers] `maxConsecutiveFailures` config dangereuse pour campagnes multi-items (capté 2026-08-17, projet free-workers)
- [ ] [free-workers] scrape stocke cache local seul, ne persiste rawText DB → risque intégrité, ajouter backup automatique (capté 2026-08-17, projet subvention_match)
- [ ] [free-workers] tri pertinence posts + juge scripté (capacité demandée session précédente) (capté 2026-08-17, projet subvention_match)
- [ ] [free-workers] capacité tri pertinence posts + juge scripté (demande en attente) (capté 2026-08-17, projet subvention_match)
- [ ] [free-workers] grounding doit valider preuve du fait, pas juste existence citation (capté 2026-08-22, projet subvention_match)
- [ ] [free-workers] probe.mjs devrait refuser démarrage si clé API gratuite manquante (exit 6) (capté 2026-08-22, projet free-workers)
- [ ] [free-workers] probe.mjs devrait refuser démarrage si clé API gratuite manquante (exit 6, au lieu de blocage silencieux). (capté 2026-08-22, projet free-workers)
- [ ] [free-workers] probe.mjs devrait refuser démarrage si clé API gratuite manquante (exit 6) (capté 2026-08-22, projet free-workers)
- [ ] [fcc] intégrer Gemini/Groq/Cerebras au sélecteur ; documenter quels gratuits marchent vraiment vs faux positifs. (capté 2026-08-22, projet free-workers)
- [ ] [`fcc`] exposer mode "meilleur benchmark" aux côtés de "premier qui répond" (sélecteur trop cautéleux) (capté 2026-08-22, projet free-workers)
- [ ] [`fcc`] détecter modèles étiquetés gratuit/inaccessibles (401) et les exclure avant sonde initiale (économise tours inutiles) (capté 2026-08-22, projet free-workers)
- [ ] [free-workers] UX confusion possible (utilisateur pense "scrape = travail IA") → clarifier scope = travail LLM seulement, pas HTTP (capté 2026-08-22, projet subvention_match)
- [ ] [free-workers] catalogue modèles gratuits périme ~1 sem → besoin refresh/health-check auto (capté 2026-08-22, projet Auto_Polymarket)
- [ ] [free-workers] archive des tentatives non implementee (capté 2026-08-22, projet Auto_Polymarket)
- [ ] [free-workers] instrumenter tokens multi-jours (LangSmith candidate) (capté 2026-08-22, projet Auto_Polymarket)
- [ ] [free-workers] ajouter archive tentatives + clarifier réintégration capacités génériques post-campagne (capté 2026-08-22, projet Auto_Polymarket)
- [ ] [free-workers] archive des tentatives autonomes (zéro historique aujourd'hui) (capté 2026-08-22, projet Auto_Polymarket)
- [ ] [free-workers] phase "ouverte" vs "exécution", juge scellé mécanique (capté 2026-08-22, projet Auto_Polymarket)
- [ ] [free-workers] scan exclut `.claude/` + `.superpowers/`, test régression vérifie code sortie (capté 2026-09-13, projet upbeat-elgamal-32ac03)

## Améliorations captées en usage (drain 2026-10-13)
- [ ] [free-workers] hallucinations répétées (journal d'expériences à tenir) (capté 2026-10-12, projet _wt-10pct)
- [ ] **Pas de passage de serveurs MCP à l'exécutant.** Besoin exprimé le 2026-10-09 (projet paranoiac, Unreal Engine) : piloter l'éditeur Unreal via un MCP depuis une campagne free-workers. `claude -p` accepte `--mcp-config`, mais la boucle ne le transmet pas (aucune mention de MCP dans `src/`). Deux limites à lever avant que ça serve : un champ `mcpConfig` dans le spec, et un juge capable de lire l'état de l'éditeur (Remote Control / Python), car les `.uasset` sont binaires. À noter aussi : un MCP Unreal expose 150 à 400 outils, ce qui sature le contexte d'un modèle gratuit.

## Installation de `fcc` sur une machine neuve : `uv tool install` échoue sur le lien Python [2026-10-17]

Sur la tour (Windows 11, uv récent), `uv tool install git+https://github.com/alishahryar1/free-claude-code` échoue avec
« Missing expected target directory for Python minor version link » alors que le CPython est bien téléchargé sous
`%APPDATA%\uv\python\cpython-3.12.x-…`. Contournement : passer l'interpréteur en chemin absolu
(`--python "%APPDATA%/uv/python/cpython-3.12.14-windows-x86_64-none/python.exe"`). Le README dit seulement
« `uv tool install`, config `~/.fcc/.env` » : il manque la commande exacte d'installation, le nom du paquet, et ce
contournement. À faire : §Le proxy du README → procédure d'installation complète + sonde `fcc-server --version`.

## La sonde par défaut exige une clé NVIDIA NIM, même quand le proxy tourne sur un autre fournisseur [2026-10-17]

`src/probe.mjs` lit `NVIDIA_NIM_API_KEY` dans `~/.fcc/.env` et s'arrête net (« absent ») si elle manque — alors que fcc était
configuré et opérationnel sur OpenRouter seul (15 modèles `:free`, provider `open_router: ready`). La sonde mesure un
fournisseur précis, pas « le proxy répond-il », ce que le README annonce pourtant comme son rôle. Contournement sur la
campagne after-you : `"probe": "sh scripts/sonde-proxy.sh"` (un POST `/v1/messages` sur le proxy, exit 0 si HTTP 200).
À faire : sonde par défaut = requête au proxy configuré dans le spec, et seulement en option la sonde NIM directe.

## Le périmètre d'écriture impute à l'exécutant les écritures d'autres processus [2026-10-17]

Campagne after-you, `isolate: false`, `writePaths: ["theorie/THEORIE.md"]` : arrêt code 8 au tour 1 pour
`.beads/embeddeddolt/.../journal.idx` (base Dolt de beads, mise à jour par ses hooks git) et `notes/drive/.after-you.new`
(fichier temporaire d'un script de veille qui tourne en parallèle). Aucune de ces écritures n'est de l'exécutant. Le
contrôle compare l'arborescence avant/après le tour sans distinguer l'auteur, donc tout dépôt vivant (hooks, watchers,
bases embarquées) déclenche un faux positif. Contournement : `isolate: true` (le worktree n'a ni la base ni le watcher).
À faire : ignorer par défaut les chemins gitignorés et les dossiers `.beads/`, `.dolt/`, ou documenter noir sur blanc que
`writePaths` exige un dépôt où rien d'autre n'écrit pendant la campagne.

## Un 529 « Overloaded » du proxy n'est pas lu comme un quota : pas de descente d'échelle [2026-10-17]

Campagne after-you, barreau `opus` câblé sur `nemotron-3-ultra-550b:free` (OpenRouter) : trois tours d'affilée avec
`workerDit: "API Error: Repeated 529 Overloaded errors"`, `rateLimited: false`, `aBouge: false`, 3 s chacun — la boucle
reste sur le même barreau au lieu de descendre vers `sonnet`/`haiku`. Le détecteur de quota ne reconnaît que le 429 ;
le 529 (surcharge côté fournisseur, très fréquent sur les modèles gratuits populaires) passe pour un échec de
l'exécutant. À faire : traiter 529 / « Overloaded » / « at capacity » comme `rateLimited: true` → barreau suivant.

## La détection de « fuite de périmètre » arrête la campagne dès que l'orchestrateur touche le dépôt d'origine [2026-10-17]

Même campagne, `isolate: true` : arrêt code 5 au tour 4 pour `M PLAN.md` dans le dépôt d'origine — une modification
faite par Claude (l'orchestrateur), pas par l'exécutant. Sur un dépôt où l'orchestrateur, une tâche planifiée
(`CassetteDaily` qui commit des journaux) ou un hook écrivent pendant la campagne, le worktree ne protège de rien :
toute écriture d'autrui est imputée à l'exécutant. Contournement : lancer la campagne depuis un **clone séparé** du
dépôt (`_fw-after-you`), que personne d'autre ne touche, et rapatrier les commits à la main. À documenter dans le
README (§isolation) : « le dépôt d'origine doit être figé pendant la campagne, ou utiliser un clone dédié ».

## `writePaths` refuse le fichier temporaire que l'outil Write de l'exécutant crée à côté de la cible [2026-10-17]

Campagne after-you (clone dédié, `writePaths: ["theorie/THEORIE.md"]`) : arrêt code 8 au tour 1 pour
`theorie/THEORIE.md.new` — le fichier temporaire d'écriture atomique de l'exécutant, pas une fuite. Le tour avait
pourtant produit 14,6 Ko de `THEORIE.md` conforme au périmètre. Contournement : déclarer le dossier (`"theorie/"`).
À faire : tolérer `<cible>.new` / `<cible>.tmp` / `<cible>~` pour toute cible déclarée, ou documenter que `writePaths`
se déclare par dossier.

## Chaque relance repart d'un worktree neuf : le travail des tours précédents est perdu si l'orchestrateur ne le rapatrie pas à la main [2026-10-17]

Campagne after-you par sections : trois relances (codes 8, 5, 8 — tous des faux positifs du périmètre), trois worktrees
`free-workers-<mots>` différents, et à chaque fois les fichiers produits (6 à 7 Ko par section) restaient dans l'ancien
worktree non commité. Rapatriement manuel à chaque fois (`cp` vers la branche principale du clone + commit) avant de
relancer. À faire : à l'arrêt (quel que soit le code), commiter l'état du worktree sur sa branche `free-workers/<nom>`
et l'indiquer dans le journal ; au démarrage, proposer de repartir du dernier worktree de la même campagne.

## TRAITÉ (2026-10-18, partiel) — Un exécutant qui écrit avec un chemin absolu Windows produit un nom de fichier aplati, hors périmètre [2026-10-17]

Garantie obtenue : avant le contrôle de périmètre, `run.mjs` repère à la racine du worktree un fichier dont le nom aplati
(`C:devclaude…theoriev204-droit.md`) contient un dossier déclaré dans `writePaths`, le déplace à l'emplacement visé
(`theorie/v2/04-droit.md`) et journalise `info: 'chemin absolu aplati relocalisé'`. Non couvert : pas encore de test
dédié (à écrire : `test/flattened-path.test.mjs`) ; le cas où le nom aplati ne contient aucun dossier déclaré reste
un arrêt code 8. Reproduit 3 fois le 2026-10-17 avant correction.

Tour 3 : le modèle a passé `C:\dev\…\theorie\sections\05-pouvoir.md` à l'outil Write ; le fichier est arrivé à la racine
du worktree sous un nom où les antislashs ont disparu (`Cdevclaude…05-pouvoir.md`), donc hors `writePaths` → code 8,
alors que le contenu était bon. Contournement : la consigne exige un chemin relatif. À faire : normaliser le chemin
détecté avant de juger le périmètre, ou signaler « chemin absolu aplati » plutôt que « fuite ».

## Sous tâche planifiée Windows, `sh` n'existe pas : une sonde ou un juge en shell POSIX tue la campagne (code 6) [2026-10-18]

Orchestrateur lancé par `schtasks` (environnement cmd.exe, PATH sans Git Bash) : `probe: "sh scripts/sonde-proxy.sh"` →
« 'sh' n'est pas reconnu », sonde en échec, aucune campagne ne démarre, et le tick suivant relance une décision opus pour
rien. Même risque pour tout `judge` écrit en shell. Règle : sonde et juge en **Node** (`node scripts/x.mjs`) quand la
campagne peut être lancée hors d'un terminal Git Bash. L'orchestrateur a maintenant `node scripts/sonde-proxy.mjs` par
défaut. À faire : la sonde par défaut de `run.mjs` elle-même en Node sans dépendance NIM (voir entrée précédente).

## Améliorations captées en usage (drain manuel 2026-10-27)

- [ ] [free-workers] normaliser Unicode dans juges de comparaison, valider chemins relatifs au démarrage (capté 2026-10-18 ×6, projet _fw-after-you, free-workers, free-workers-orchestrate)
- [ ] [free-workers] documenter l'anti-pattern « appeler depuis CLAUDE.md local » (cache explosif) (capté 2026-10-18 ×4, projet _fw-after-you, free-workers, free-workers-orchestrate)
- [ ] [free-workers] ajouter support MCP (backlog, critique pour intégration Unreal) (capté 2026-10-09 ×2, projet paranoiac, philo-runner)
- [ ] [free-workers] juge versionné par défaut (pas script manuel) (capté 2026-10-18 ×2, projet _fw-after-you)
- [ ] [free-workers] sonde Node marche sous tâche Windows schedulée (capté 2026-10-18 ×2, projet _fw-after-you)
- [ ] [free-workers] `.orchestrateur/` auto-ignoré ou opacity clarifiée (capté 2026-10-18 ×2, projet _fw-after-you)
- [ ] [free-workers] une section = fichier neuf (pas édition), 30 min/tour, lectures ciblées (capté 2026-10-17, projet _fw-after-you)
- [ ] [free-workers] clarifier périmètre du worker gratuit = écriture fichier neuf, jamais édition partagée (capté 2026-10-17, projet _fw-after-you)
- [ ] [free-workers] juge versionné par défaut (pas manuel) + sonde Windows-compatible + `.orchestrateur/` auto-ignoré (capté 2026-10-18, projet _fw-after-you)
