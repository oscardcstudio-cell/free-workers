# free-workers

Boucle d'exécution autonome sur **tokens gratuits**, avec **juge scripté**.

La règle qui commande tout : **le CLI Claude est chef d'orchestre, il n'exécute pas.**
Il écrit le spec avant, il lit le journal après. Entre les deux, la boucle tourne dans un
process séparé branché sur un proxy local qui route vers des fournisseurs gratuits.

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
npx free-workers .free-workers.json
```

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

Journal en JSONL dans `.free-workers/journal.jsonl` : une ligne par tour, avec durée,
verdict du juge et détection de quota tapé. C'est la seule chose que Claude relit.

## Le proxy

`fcc` = [free-claude-code](https://github.com/alishahryar1/free-claude-code), **outil tiers
installé globalement** sur la machine d'Oscar (`uv tool install`, config `~/.fcc/.env`),
pas une construction maison. Il expose une API Anthropic sur `127.0.0.1:8082` et route vers
NVIDIA NIM, OpenRouter et consorts. Démarrage : `fcc-server`.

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
