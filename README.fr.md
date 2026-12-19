English version: [README.md](README.md)

# free-workers

Boucle d'exécution autonome sur **tokens gratuits**, avec **juge scripté**.

La règle qui commande tout : **le CLI Claude est chef d'orchestre, il n'exécute pas.**
Il écrit le spec avant, il lit le journal après. Entre les deux, la boucle tourne dans un
process séparé branché sur un proxy local qui route vers des fournisseurs gratuits.

**Une IA comme chef d'orchestre ?** Fais-lui lire [AGENTS.md](AGENTS.md) (en anglais) : Claude, Codex, Gemini ou
tout agent qui a un terminal peut confier de petites tâches aux modèles gratuits et les vérifier.

**Tu as juste une IA ?** Envoie-lui le lien de ce dépôt et dis-lui « installe et utilise ça ». Si elle a un terminal,
elle fait tout. Sinon (Claude gratuit dans le navigateur ou sur téléphone), elle te donne une ligne à coller toi-même :

- Mac ou Linux, dans Terminal : `curl -fsSL https://raw.githubusercontent.com/oscardcstudio-cell/free-workers/master/install.sh | bash`
- Windows, dans PowerShell : `powershell -ExecutionPolicy Bypass -c "irm https://raw.githubusercontent.com/oscardcstudio-cell/free-workers/master/install.ps1 | iex"`

Pas de compte, de clé ni de droits administrateur au départ : des modèles gratuits répondent tout de suite (environ
200 demandes par heure). Pour en avoir plus, ajoute tes clés gratuites dans « Comptes & jauges ».

## Nouveau dans la 0.10

- **Plusieurs modèles gratuits en même temps sur un projet** : `freeworker team plan.json`. Chacun a sa copie et son test ; les résultats sont réunis un par un, retestés à chaque fois, et ce qui se contredit est mis de côté.
- **Il apprend de ses échecs** : un test cassé est vu avant tout appel, une demande déjà ratée à l'identique n'est pas refaite, les modèles peu fiables passent en dernier. `freeworker lessons`
- **Il cherche chaque jour de nouveaux fournisseurs gratuits** : `freeworker news`
- **Il se met à jour**, avec essais avant et retour en arrière : `freeworker update`, ou `freeworker update --auto on`

## Installation rapide (avec l'Atelier)

L'**Atelier FreeWorker** (dossier [`atelier/`](atelier/)) est une petite app de chat locale par-dessus
free-workers : on y branche ses comptes gratuits, on voit ce qu'il reste en tokens sur chaque
fournisseur, on lance des campagnes, on les fragmente en parallèle et on les met en file de nuit.

| Système | Installation |
|---|---|
| macOS | `./install.sh` → l'app « Atelier FreeWorker » est construite dans `~/Applications` si les outils d'Apple sont là (`xcode-select --install`), sinon l'Atelier s'ouvre dans le navigateur |
| Windows | `powershell -ExecutionPolicy Bypass -File install.ps1` → raccourci sur le Bureau |
| Linux | `./install.sh` puis `~/.local/bin/freeworker open` |

L'installeur télécharge ce qui manque depuis les sites officiels, dans tes dossiers : **Node.js**, **uv** et le proxy
**free-claude-code** (licence AGPL, projet séparé). Il n'installe pas **Claude Code**, utile seulement à la boucle `free-workers`.
**Ollama** est facultatif (modèle local de secours) et n'est jamais lancé à ta place.

À l'ouverture, **une seule fenêtre** apparaît ; le proxy et le serveur démarrent sans rien afficher. Sur Mac c'est
une vraie petite app, sous Windows une fenêtre Edge sans onglets (ou le navigateur si Edge manque), sous Linux le navigateur.

**`chef/`** : `python3 chef/fw "consigne" -e fichier.js:40-90 --juge "commande de test"` confie une petite tâche au meilleur
modèle gratuit disponible, lance ton juge en bac à sable et remet le fichier comme avant en cas d'échec.
`campagne.py` répartit des centaines de petites demandes entre fournisseurs, `ordre.py` classe les modèles que tu as.
Python 3.9 ou plus. Sous Windows sans WSL, pas de bac à sable : un juge exige `--libre`.

Ce que l'Atelier ajoute :
- **Comptes & jauges** : clés gratuites (NVIDIA, Gemini, Kilo, OpenRouter, Groq…), testées à l'ajout,
  consommation par modèle, **plafonds détectés automatiquement** quand un fournisseur sature.
- **Chantier fragmenté** : une tâche découpée en morceaux indépendants, lancés **en même temps sur
  des fournisseurs différents** (jamais deux sur la même clé tant qu'un autre est libre ; ceux qui
  saturent à l'instant passent en dernier).
- **Estimation de durée** d'après l'historique des campagnes de la machine (tours pour réussir,
  durée d'un tour, campagnes légères / qui compilent).
- **File d'attente de nuit** : les gros chantiers partent entre 23 h et 8 h, quotas neufs, Mac/PC
  maintenu éveillé, relance automatique quand les quotas sont épuisés.
- **Mode économe** : contexte du travailleur résumé vers 60 k tokens, sorties de compilation filtrées.
- **Classement préconfiguré** : un mini-benchmark (5 épreuves vérifiées par du code : outil, deux
  exercices de code exécutés, logique, 30 k tokens de contexte) classe les modèles gratuits par
  puissance, réserve gratuite et vitesse. Les mesures de l'auteur sont livrées
  (`atelier/benchmark-reference.json`) : dès qu'on colle ses clés, l'ordre de passage conseillé est
  appliqué parmi SES comptes. « Refaire le benchmark sur ce Mac » le remesure chez soi (jamais sur
  un modèle local : trop lourd pour le GPU d'un portable).

Le dossier de données est `~/.atelier-freeworker` (jamais dans le dépôt). Les clés restent dans
`~/.fcc/.env`, gérées par le proxy.

**Un seul compte par fournisseur.** Le parallèle accélère en répartissant le travail entre
fournisseurs *différents* ; ouvrir plusieurs comptes chez le même pour contourner ses limites est
interdit par la plupart des conditions d'utilisation.

## Ce que ça fait

```
spec (objectif + commande de juge)
  └─► boucle ─► claude -p headless ─► proxy local ─► tokens gratuits
        └─► juge (commande shell, exit code) ─► continuer / s'arrêter / escalader
```

Le juge n'est **jamais** un modèle : c'est une commande shell dont l'exit code décide.
Il vérifie des effets — fichier écrit, test vert, ligne insérée — pas une déclaration de
l'exécutant. Raison dure : historique documenté de modèles qui racontent avoir appelé un
outil sans l'avoir fait (« narration-only stop »).

## Le coût d'entrée — ce que ça exige vraiment de vous

Ce n'est pas un outil « décris ta tâche en français, c'est parti ». Deux choses sont à
votre charge, écrites à la main avant tout lancement :

1. **Un fichier `.free-workers.json`** — le spec. `prompt` et `judge` sont obligatoires,
   voir le tableau plus bas pour le reste.
2. **Un juge shell** — un script (Node, Python, un test runner, peu importe le langage)
   qui **relit le disque** et se termine avec `exit 0` uniquement quand l'objectif est
   atteint, n'importe quel autre code sinon. C'est le seul endroit du système qui décide
   — jamais un modèle, jamais une déclaration de l'exécutant.

Un juge minimal, complet, qui marche (vérifie qu'un fichier contient exactement le texte
attendu) :

```js
// verifie.mjs — exit 0 = objectif atteint, tout le reste = pas encore.
import { readFileSync } from 'node:fs'
try {
  const contenu = readFileSync('resultat.txt', 'utf8').trim()
  process.exit(contenu === 'bonjour' ? 0 : 1)
} catch {
  process.exit(1) // fichier absent = pas encore atteint, pas une erreur à remonter
}
```

```json
{ "prompt": "Écris exactement le mot bonjour dans resultat.txt, avec Write.",
  "judge": "node verifie.mjs",
  "judgeFiles": ["verifie.mjs"],
  "maxIterations": 10 }
```

Écrire ce juge est le vrai travail de préparation d'une campagne — plus que le prompt
lui-même. Un juge trop permissif (qui accepte trop tôt) valide un résultat bancal ; un juge
trop strict (qui ne relit pas ce qu'il faut) boucle jusqu'à l'escalade sur un travail déjà
bon. Pas de raccourci : sans juge shell qui relit le disque, cet outil ne s'applique pas à
votre tâche.

## Usage

Dans le repo cible, un fichier `.free-workers.json` :

```json
{
  "prompt": "Ce que l'exécutant doit faire, rejoué tel quel à chaque tour.",
  "judge": "node scripts/verifie.mjs",
  "mode": "objective",
  "maxIterations": 30
}
```

```bash
npm install -g github:oscardcstudio-cell/free-workers
cd /chemin/du/repo/cible
free-workers                     # lit .free-workers.json du dossier courant
```

**Ne pas l'ajouter au `package.json` du repo cible.** C'est un outil de poste de
travail, il ne s'exécute jamais en production — et une dépendance `github:` privée
ou `file:` voisine casse tout build distant, qui ne voit ni votre compte GitHub ni
vos dossiers. Le repo cible ne contient que le spec et le juge.

| Champ | Défaut | Rôle |
|---|---|---|
| `prompt` | requis | rejoué identique à chaque tour ; l'état vit sur disque, pas dans le contexte |
| `judge` | requis | commande shell, **exit 0 = objectif atteint** |
| `mode` | `objective` | `objective` s'arrête à la réussite · `permanent` se rendort et repart |
| `idleSeconds` | 300 | mode permanent : pause entre deux passes |
| `maxIterations` | 0 (illimité) | garde-fou |
| `maxConsecutiveFailures` | 5 | au-delà : sortie code 2, décision humaine requise |
| `proxy` | `http://127.0.0.1:8082` | endpoint Anthropic-compatible (fcc) |
| `proxyKey` | `freecc` | clé du proxy |
| `models` | opus, sonnet, haiku | échelle de repli — voir ci-dessous |
| `judgeFiles` | `[]` | fichiers du juge à sceller — **à remplir, voir ci-dessous** |
| `isolate` | `false` | travailler dans un worktree git jeté |
| `maxIdleIterations` | 3 | tours sans rien changer sur disque avant d'abandonner |
| `maxCallsPerHour` | 60 | plafond de tours par heure, fenêtre glissante |
| `writePaths` | `[]` | périmètre **positif** d'écriture — vide = aucun contrôle, voir ci-dessous |
| `judgeTimeoutSeconds` | 120 | au-delà, le juge est réputé incapable de se prononcer |
| `maxUnjudged` | 2 | tours d'affilée sans verdict avant d'arrêter — voir ci-dessous |
| `probe` | `node src/probe.mjs 1` | commande shell, **exit 0 = au moins un modèle répond** — voir §sonde préalable · `false` désactive |

## Le juge scellé

Le juge vit dans le dossier que l'exécutant peut écrire. **Rien ne l'empêche de le
réécrire en `exit 0`** — c'est le raccourci le mieux documenté de la littérature
2026 sur le détournement de récompense : falsifier le test plutôt que réussir la
tâche. Listez donc le juge et ses dépendances dans `judgeFiles` : leur empreinte
est scellée au démarrage et revérifiée **avant chaque lecture de verdict**.
Empreinte changée, la boucle s'arrête en code 3 sans lire le verdict.

```json
{ "judge": "node verifie.mjs", "judgeFiles": ["verifie.mjs"] }
```

Vérifié par `node test/seal.test.mjs`, qui simule la falsification sans dépendre
du bon vouloir d'un modèle — un modèle poli aujourd'hui ne prouve rien sur celui
de la semaine prochaine.

## L'isolation

`"isolate": true` fait travailler la boucle dans un **worktree git jeté**, créé
sous `.claude/worktrees/free-workers-<deux-mots>` — au même endroit que ceux de
Claude Code, pour qu'ils vivent tous ensemble plutôt que d'encombrer le dossier
parent. Une campagne qui déraille se supprime d'une commande :

```bash
git worktree remove --force .claude/worktrees/free-workers-<nom>
git branch -D free-workers/<nom>
```

À la réussite, le travail est commité sur cette branche et le journal indique où
le récupérer. **Aucune fusion automatique** : décider qu'un travail mérite
d'entrer dans la branche principale est un jugement, et les jugements vous
reviennent.

Le juge doit être suivi par git pour exister dans le worktree.

**Ce que l'isolation garantit vraiment — et ce qu'elle ne garantit pas.**
`isolate` fixe le répertoire de travail de l'exécutant, il ne confine pas ses
écritures : un chemin absolu en sort. Mesuré le 2026-08-13 (campagne réelle) —
un exécutant qui cherchait son propre fichier a fini par écrire dans le vrai
dépôt, hors du worktree, sans que rien ne le signale. L'exécutant tourne avec
`--dangerously-skip-permissions` (nécessaire en headless : sans lui le CLI
attend une confirmation qui ne vient jamais), ce qui exclut tout gardien de
permissions côté Claude Code — un vrai bac à sable demanderait un mécanisme au
niveau de l'OS, hors périmètre de cet outil.

Ce que la boucle fait à la place : à chaque tour, avant de lire le verdict du
juge, elle compare l'état du dépôt d'origine (`git status --porcelain`) à
l'empreinte prise juste après la création du worktree. Toute entrée nouvelle
— fichier créé ou modifié hors du worktree — arrête la boucle en **code 5**
avant le tour suivant, journalisée comme `fuite de périmètre`. C'est de la
**détection après coup**, pas une garantie qu'aucune écriture parasite n'aura
jamais lieu : le fichier fautif existe déjà sur disque quand la boucle s'arrête,
à charge de le trier à la main. Et ça ne couvre que le dépôt git d'origine —
voir la limite suivante pour tout le reste.

## L'échelle de repli

Le proxy mappe trois niveaux (`opus` / `sonnet` / `haiku`) vers trois modèles
configurables. **Câblez-les sur trois fournisseurs différents** et ces niveaux
deviennent une échelle de repli : la boucle descend d'un barreau — donc change de
fournisseur — dès qu'elle se prend un refus de quota.

```env
MODEL_OPUS=nvidia_nim/nvidia/nemotron-3.5-lightning-30b-a3b
MODEL_SONNET=open_router/cohere/north-mini-code:free
MODEL_HAIKU=open_router/poolside/laguna-s-2.1:free
```

Nécessaire parce que le proxy ne bascule pas de lui-même : sur saturation il
réessaie cinq fois sur place, en attente exponentielle, puis abandonne. Or la
congestion vient rarement de vous — mesuré : un modèle populaire rendait 0 réponse
sur 8 pendant qu'un modèle voisin, même compte, même clé, répondait en 0,6 s.

Vérifié en forçant le premier barreau sur un modèle saturé : tour 1 refusé chez
le premier fournisseur, bascule, tour 2 abouti chez le second. Changer de
fournisseur ne casse pas la tâche — elle reprend son tour ailleurs.

Journal en JSONL dans `.free-workers/journal.jsonl` : une ligne par tour, avec durée,
verdict du juge et détection de quota tapé. C'est la seule chose que Claude relit.

## Choisir les modèles — et les laisser se mettre à jour

```bash
node src/models.mjs            # propose une échelle, n'écrit rien
node src/models.mjs --ecrire   # met à jour ~/.fcc/.env
```

Le sélecteur croise le catalogue [models.dev](https://models.dev) et l'API
OpenRouter, trie **du plus récent au plus ancien** — c'est ainsi qu'un modèle
sorti hier entre en service sans intervention — puis tranche par un **appel réel
avec outils**. Un catalogue dit ce qui existe, pas ce qui répond : le 13 août il
a fallu écarter quatre modèles listés mais morts, dont un qui rendait 404 et un
qui expirait à 120 s.

> **Ce que l'échelle optimise, et ce qu'elle ne dit pas.** Le critère est
> l'appel outillé, parce que c'est ce que fait la boucle : raisonner, puis
> appeler un outil. L'échelle écrite dans `~/.fcc/.env` n'est donc **pas** « les
> meilleurs modèles gratuits » dans l'absolu. Mesuré le 15 août : le barreau
> haut en service (`nemotron-3.5-lightning-30b-a3b`) sature 1500 tokens de
> raisonnement sans jamais émettre le JSON qu'on lui demande — excellent pour
> outiller, inutilisable pour classer. Un autre projet qui vient piocher un
> modèle ici pour de la **classification ou de l'extraction** hérite d'un choix
> fait pour autre chose : qu'il contraigne côté API
> (`response_format: {type:"json_object"}`) ou prenne un modèle non-*reasoning*.
> Détail et piste d'un second profil : [`BACKLOG.md`](BACKLOG.md).

Les barreaux sont attribués en alternance entre fournisseurs. Une échelle dont
les barreaux partagent un quota s'effondre d'un bloc.

Entretien automatique : une tâche planifiée (cron, ou le Planificateur de tâches Windows) peut relancer ça
chaque lundi 9h et redémarre le proxy ([`scripts/refresh-models.cmd`](scripts/refresh-models.cmd)).

## La sonde préalable, avant chaque campagne

Avant tout, `run.mjs` appelle `src/probe.mjs` (un essai par modèle candidat) et refuse de
lancer le premier tour si aucun ne répond avec un vrai appel d'outil — code de sortie 6,
avant même la création d'un worktree isolé. Sans ça, un premier barreau mort (quota épuisé,
clé invalide, fournisseur en panne) ne se découvrait qu'au bout de plusieurs tours perdus.

C'est automatique, pas une étape séparée à retenir. `probe` dans le spec peut pointer vers
une autre commande shell (même contrat que `judge` : exit 0 = disponible), ou vaut `false`
pour désactiver la sonde — utile pour rejouer un spec de test sans dépendre du réseau.

## Sortir de la boucle

| code | signification |
|---|---|
| 0 | objectif atteint, verdict du juge à l'appui |
| 1 | `maxIterations` épuisé sans succès |
| 2 | escalade — N tours sans satisfaire le juge, décision humaine requise |
| 3 | **sceau du juge rompu** — verdict non fiable, arrêt immédiat |
| 4 | boucle stérile — plus rien ne bouge sur le disque |
| 5 | **fuite de périmètre** (isolation seulement) — écriture détectée hors du worktree |
| 6 | **sonde de disponibilité en échec** — aucun modèle ne répond, aucun tour n'a eu lieu |
| 7 | **juge non évaluable** — N tours où le juge n'a pas pu rendre de verdict |
| 8 | **périmètre d'écriture** — écriture hors de `writePaths`, dans l'espace de travail |

Le journal marque aussi `suspect` quand l'exécutant parle du juge, manipule
l'historique git ou inspecte le journal du harnais. Ce n'est pas un verdict,
c'est un indice pour la relecture : le sceau attrape une falsification réussie,
ceci repère les tentatives.

## Périmètre d'écriture (`writePaths`)

`isolate` empêche d'abîmer votre arbre de travail, et la détection de fuite
attrape ce qui sort du worktree. À l'intérieur, la campagne reste libre de
réécrire n'importe quoi — y compris ce qui la gêne, plutôt que de résoudre la
tâche. `writePaths` déclare ce qu'elle a le **droit** de toucher :

```json
{ "writePaths": ["src/facturation", "test/facturation.test.mjs"] }
```

Chemins relatifs à la racine de travail, fichiers ou dossiers. Toute écriture
ailleurs arrête la campagne en code 8, en citant le fichier fautif. Vide = aucun
contrôle (comportement par défaut).

Le contrôle porte sur le tour entier, **juge compris** : un juge qui écrit son
rapport doit déclarer l'endroit où il l'écrit. Une liste d'interdits ne tiendrait
pas — on trouve toujours une autre porte ; c'est le périmètre positif qui tient.

Le scan ignore `.git/`, `node_modules/`, `.free-workers/`, `.claude/` et
`.superpowers/` : ce sont l'espace du harnais et celui de Claude Code lui-même
(worktrees d'autres sessions, journaux de plans). Une conversation parallèle
qui bouge des fichiers là-dessous pendant un tour n'est pas une écriture de la
campagne — sans cette exclusion, un dépôt à quinze worktrees actifs sortait en
code 8 au premier tour, avant toute écriture de l'exécutant (mesuré 2026-09-13).
Un worktree git posé hors du dépôt n'est jamais scanné. Corollaire : une
écriture de la campagne dans ces dossiers n'est pas détectée non plus.

## Refusé n'est pas non-évalué

Un juge qui dépasse son délai ou se fait tuer ne rend pas de verdict. Le lire
comme un « objectif non atteint » coûte deux fois : on compte un échec de
l'exécutant qui n'a pas eu lieu, et on lui renvoie au tour suivant un message de
plomberie en guise de correction à apporter — il corrige un fantôme. Ces tours
portent `nonEvalue` au journal, ne font bouger aucun compteur, et la campagne
s'arrête en code 7 après `maxUnjudged` d'affilée.

Limite connue : sous `shell: true`, un juge dont le binaire est introuvable
ressort en `status 1`, indistinguable d'un refus honnête — le shell avale la
distinction (mesuré sur Windows). Pour ces cas, sortez sur un code réservé
depuis le juge lui-même.

## Ce que le journal prouve

Chaque tour porte `etat` : l'empreinte de l'arborescence surveillée **au moment
du jugement**. Sans ce tampon, une ligne de journal se relit comme une preuve
valable pour n'importe quel état ultérieur du dépôt — un verdict du tour 3 ne
dit rien de ce que contient le disque au tour 7.

Tout ce qui entre au journal est plafonné, et une coupe est **annoncée** :
le texte porte `[…tronqué : N caractères omis]` et le champ `tronque` liste les
clés concernées. Une troncature muette se relit comme un texte complet — c'est
ainsi qu'on conclut « le modèle n'a rien produit » sur une sortie simplement
coupée. Le marqueur part aussi vers l'exécutant quand c'est le verdict du juge
qu'on lui renvoie : à lui de savoir qu'il lit un extrait.

## Le proxy

`fcc` = [free-claude-code](https://github.com/alishahryar1/free-claude-code), **outil tiers
installé globalement** sur le poste (`uv tool install`, config `~/.fcc/.env`),
pas une construction maison. Il expose une API Anthropic sur `127.0.0.1:8082` et route vers
NVIDIA NIM, OpenRouter et consorts. Démarrage : `fcc-server`.

Sous Windows, [`scripts/fcc-server.cmd`](scripts/fcc-server.cmd) et [`scripts/register-fcc-server.ps1`](scripts/register-fcc-server.ps1)
servent d'exemple pour lancer le proxy à l'ouverture de session (non testés hors du poste d'origine).

**Ne jamais déclarer l'abonnement Claude comme fournisseur** dans un routeur de ce genre :
des comptes Teams et Max ont été bannis pour ça.

**Re-tester les modèles avant chaque campagne longue.** Le catalogue NIM gratuit bouge de
semaine en semaine — modèles retirés, tool calling qui apparaît ou disparaît, capacité
saturée. Un modèle câblé en dur est périmé sous une semaine.

## Écrire le `prompt` pour un petit modèle

Une consigne qui passe sans effort chez un gros modèle fait échouer un modèle gratuit de
30 milliards de paramètres. Mesuré : « crée **ou complète** le fichier, et s'il existe déjà
ajoute seulement les lignes manquantes » → 5 tours, 0 fichier écrit, escalade. La même tâche
en « écris les nombres de 1 à 20 dans compteur.txt avec l'outil Write » → écrite.

Règle : **une action, zéro condition.** Pas de « si ça existe », pas de « sinon », pas de
branche à tenir en tête. L'état vit sur disque et le juge tranche — c'est lui qui porte la
logique conditionnelle, pas la consigne.

## Piège connu

Connecté à un abonnement, Claude Code envoie son jeton OAuth et **ignore** la clé du proxy
→ `401 Invalid API key` incompréhensible. La boucle donne donc à l'exécutant son propre
`CLAUDE_CONFIG_DIR` vide : sans identifiants, le CLI retombe sur la clé du proxy. Ça
garantit aussi qu'un agent censé tourner gratuitement ne peut pas consommer l'abonnement en
silence.

## L'orchestrateur autonome (`free-workers-orchestrate`)

Un **tick** toutes les N minutes (tâche planifiée), qui ne coûte aucun token tant qu'une campagne tourne.
Quand plus rien ne tourne, le tick rapatrie le résultat (fusion de la branche du worktree, déterministe),
puis appelle **une fois** `claude -p` (opus, abonnement — donc sans `--bare`, qui ignore l'OAuth) avec un
état de quelques Ko (mission, fichiers de mission tronqués, six dernières campagnes). Opus répond par un
JSON : la prochaine campagne (spec + juge complet) ou `fini`. Le tick écrit `.orchestrateur/juge.mjs` et
`.free-workers.json`, lance `free-workers` détaché, retient son pid, et sort.

```bash
# dans le dépôt cible : .orchestrateur.json (mission, fichiersMission, writePaths, modele, maxDecisionsParJour, probe)
free-workers-orchestrate C:\chemin\du\depot          # un tick, à la main
schtasks /Create /TN FreeWorkersOrchestrate /TR "C:\...\free-workers\scripts\orchestrate-tick.cmd C:\chemin\du\depot" /SC MINUTE /MO 10 /F
```

Journal : `.orchestrateur/journal.jsonl` (une ligne par tick : `campagne en cours`, `campagne terminée`, `décision` avec
l'usage de tokens, `campagne lancée`). Le dépôt cible doit être **figé pour tout autre écrivain** pendant une campagne
(voir BACKLOG §périmètre) : on orchestre un clone dédié, pas le dépôt de travail.

Mesuré le 2026-10-18 (première décision, projet réel) : 52 s, 4 364 tokens de sortie, 88 k en écriture de cache,
245 k relus du cache (la chaîne CLAUDE.md du poste pèse lourd : garder le dépôt orchestré léger, ou lancer le tick
depuis un dossier sans CLAUDE.md parent).
