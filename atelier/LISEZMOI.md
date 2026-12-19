# Atelier FreeWorker

Une petite app de chat qui tourne sur des modèles **gratuits**, et qui peut confier des
tâches à FreeWorker.

## Ouvrir l'app

Double-clique sur **Atelier FreeWorker** dans ton dossier `Applications` (celui de ton compte,
`~/Applications`). Tu peux la glisser dans le Dock.

Une seule fenêtre s'ouvre, sans navigateur ni Ollama. Le proxy et le serveur démarrent en arrière-plan
(`services.sh`). Fermer la fenêtre ne les arrête pas : une campagne en cours continue.

Tu discutais avant dans Chrome ? Menu **Atelier FreeWorker → Récupérer les discussions de Chrome**, une seule fois.

## Ajouter des comptes gratuits

1. Clique sur **Comptes & jauges** en bas à gauche.
2. Sur la carte d'un fournisseur, clique sur **Ouvre la page du fournisseur**, crée un compte
   gratuit, puis une « clé API ».
3. Colle la clé dans la carte et clique sur **Ajouter**. La clé est testée tout de suite.
4. Dans **Ordre de passage**, ajoute un modèle de ce nouveau compte en « secours ». Quand un
   fournisseur sature, le suivant prend le relais. Ton Mac (gemma4) reste toujours en dernier.

Tu peux mettre plusieurs clés (plusieurs comptes) pour un même fournisseur avec **+ Autre clé**.

## Les jauges

- **Requêtes aujourd'hui** : tout ce qui est passé par le proxy, Atelier ou pas.
- **Tokens comptés** : ce qui est passé par l'Atelier (chat et campagnes lancées d'ici).
- La plupart des fournisseurs ne disent pas ce qu'il reste. Mets **ta limite par jour** et la
  jauge se vide au fil de la journée. Pour OpenRouter, le crédit restant est lu en vrai.
- Le point à côté du nom : plein = répond, rayé = saturé (quota), pointillé = erreur.

## FreeWorker depuis le chat

Demande de fabriquer quelque chose (« crée un fichier… », « corrige… dans tel dossier »).
Le chat prépare une carte FreeWorker : la consigne, le dossier, et le script qui vérifiera le
résultat. Tu cliques **Lancer** ou **Refuser**, et tu suis les tours en direct.
Sans dossier précisé, le travail se fait dans `Documents/FreeWorker/`.

## Bon à savoir

- Le « cerveau » gratuit est moins fort que Claude : parfait pour les petites tâches, moins
  fiable pour découper un gros projet.
- Ce que tu écris part chez les fournisseurs gratuits : pas d'infos sensibles.
- Ne jamais ajouter ton abonnement Claude comme fournisseur dans le proxy (risque de bannissement).

## Fichiers

- Code : le dossier `atelier/` du dépôt
- Données (compteurs, limites, journal) : `~/.atelier-freeworker/`
- Les discussions sont gardées par le serveur, dans ce même dossier de données.

## Plafonds détectés automatiquement

Le script `plafonds.mjs` mesure le plafond de chaque modèle gratuit. L'Atelier le relance tout seul toutes les 2 minutes ; tu peux aussi le lancer à la main pour un bilan dans le Terminal :

```
node atelier/plafonds.mjs
```

Comment il s'y prend : quand un fournisseur sature (erreur 429), le proxy note combien de temps il faut attendre. Quelques secondes → plafond **à la minute** ; des heures → plafond **par jour**. Le script additionne alors les tokens que ce modèle avait consommés dans cette fenêtre (journal `~/.atelier-freeworker/requetes.jsonl`) et retient ce chiffre comme plafond. Il note aussi les modèles qui refusent les requêtes trop grosses (erreur 413).

Résultat dans **Comptes & jauges** → « Qui a consommé combien » (colonnes *Plafond détecté* et *Reste*), et dans la jauge de chaque carte quand tu n'as pas fixé de limite à la main. Les chiffres deviennent précis après la première vraie saturation de chaque modèle ; avant, rien n'est inventé (« — »).

Test : `node test/plafonds.test.mjs`.

## Fournisseurs (vérifiés le 16 décembre 2026)

Gratuits, sans carte : **NVIDIA**, **Kilo** (marche même sans compte), **Gemini**, **Z.ai** (GLM Flash), **OpenRouter** (modèles `:free`, ~50 requêtes/jour), **Groq** (chat seulement : refuse les grosses requêtes de FreeWorker), **Cohere** (1 000 appels/mois), **OpenCode Zen** (souvent épuisé).

Ajoutés d'après leur documentation, pas encore essayés avec une vraie clé : **Cloudflare** (10 000 neurones/jour ; coller l'identifiant de compte et le jeton ensemble) et **Alibaba** (quota offert 90 jours, activer « Free Quota Only »).

Marqués « carte ou payant » dans l'Atelier : Vercel (carte exigée pour les 5 $/mois), Cerebras, SambaNova, Mistral, Ollama Cloud, Hugging Face.

**Veille automatique** (`veille.mjs`) : chaque semaine, et après chaque clé ajoutée, l'Atelier fait un vrai petit appel chez chaque fournisseur branché, passe au benchmark jusqu'à 6 modèles gratuits jamais mesurés, recalcule l'ordre conseillé (sauf ordre manuel) et note les nouveaux fournisseurs d'une liste publique. Résultat : `~/.atelier-freeworker/veille.json`. Les fournisseurs inconnus sont signalés, jamais branchés tout seuls. Test : `node test/veille.test.mjs`.

L'Atelier refuse une clé collée dans la mauvaise case et affiche sur chaque carte la vraie raison d'un échec.

## Mode économe (activé par défaut)

Le plus gros gaspillage mesuré : chaque requête renvoie TOUT le contexte. Sur une campagne JUCE, 59 k tokens en moyenne par requête (jusqu'à 134 k), pour 100 fois moins de tokens produits.

- **FreeWorker** (dans `src/run.mjs`) : le travailleur résume son contexte vers 60 k tokens au lieu de le laisser grossir, et reçoit la consigne de filtrer les longues sorties (compilation, logs) et de lire les gros fichiers par morceaux. Pour s'en passer sur une campagne : `"econome": false` dans le `.free-workers.json`.
- **Chat de l'Atelier** : les anciens résultats d'outils (fichiers lus il y a plusieurs échanges) sont abrégés avant d'être renvoyés ; les 4 derniers messages restent intacts.
- **Campagnes récentes** : chaque campagne affiche ses tokens par requête, avec une alerte au-delà de 40 k.

## File d'attente (de nuit)

Bouton **File d'attente** à gauche. Les campagnes y partent **une par une**, par défaut **de 23:00 à 08:00** (réglable, ou « Tout de suite »).
- Depuis le chat : sur une carte FreeWorker, **Mettre en file (nuit)** au lieu de Lancer.
- Pour un projet déjà préparé (avec son `.free-workers.json`) : colle son chemin en bas de l'écran.
- Si plus aucun modèle gratuit ne répond (quotas épuisés), la campagne est remise en file et retentée 30 min plus tard (6 essais au plus).
- Si une autre campagne FreeWorker tourne déjà sur le Mac, la file attend qu'elle finisse.
- Tant qu'il y a du travail en file, le Mac est empêché de se mettre en veille (`caffeinate`) ; l'écran peut s'éteindre. Laisse-le **branché et capot ouvert** : capot fermé, un Mac s'endort quand même.
- La file est gardée dans `~/.atelier-freeworker/file.json` ; si l'Atelier redémarre pendant une campagne, elle repart au créneau suivant.

## Classement des modèles et ordre préconfiguré

Section **Classement des modèles gratuits** dans « Comptes & jauges ».

- `benchmark.mjs` fait passer à chaque modèle 5 épreuves vérifiées par du code : appeler un outil, deux exercices de code exécutés, une question de logique à réponse exacte, retrouver une info dans ~30 k tokens. Il vérifie aussi QUI a répondu (le proxy peut basculer en silence sur un autre modèle : la note ne compte alors pas).
- `classement.mjs` combine **puissance** (note), **réserve** (quota gratuit annoncé par le fournisseur) et **vitesse**. L'ordre de passage conseillé ne garde que les modèles **aptes à FreeWorker** (outil + gros contexte) et **alterne les fournisseurs**, pour qu'un fournisseur saturé ne bloque jamais plusieurs crans de suite.
- **Préconfiguré** : `benchmark-reference.json` (mesuré par l'auteur) est livré avec l'Atelier. Un nouvel utilisateur qui colle ses clés obtient tout de suite l'ordre conseillé parmi SES comptes.
- L'ordre se recalcule tout seul quand tu ajoutes un compte ou refais le benchmark, **sauf** si tu as enregistré ton propre ordre (bouton « Revenir à l'ordre conseillé » pour repasser en automatique).
- « Refaire le benchmark sur ce Mac » relance les mesures (≈ 20 à 40 min, ça consomme un peu de chaque quota).
