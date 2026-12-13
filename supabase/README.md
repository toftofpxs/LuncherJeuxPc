# Service en ligne du Gaming Hub (Supabase)

Comptes, profils joueurs, présence, amis, messagerie privée et jeu en cours. Le reste du Hub (bibliothèque,
statistiques, réglages) reste dans la base SQLite locale et ne dépend pas de ce
service.

## Mise en place (une fois)

1. Créer un projet sur [supabase.com](https://supabase.com) (offre gratuite).
2. **SQL Editor** : exécuter, dans l'ordre, chaque fichier de `migrations/`
   (une nouvelle requête par fichier, contenu entier collé) :
   `20261213000000_friends.sql` (amis), puis `20261214000000_messages.sql`
   (messagerie), puis `20261215000000_activity.sql` (jeu en cours, Steam), puis
   `20261216000000_profiles.sql` (profil joueur : bannière, description,
   bibliothèque publiée), puis `20261217000000_privacy.sql` (confidentialité
   détaillée, blocage, succès complets, sessions, vitrine).
3. **Authentication › Sign In / Providers › Email** : laisser « Email »
   activé. Choisir pour la confirmation d'adresse :
   - activée (recommandé) : le joueur clique sur le lien reçu, puis se
     connecte dans le Hub. Dans **Authentication › URL Configuration**, mettre
     comme *Site URL* une page publique (par exemple la page des releases
     GitHub) : c'est là qu'arrive le lien une fois l'adresse confirmée ;
   - désactivée : le compte est ouvert tout de suite (pratique pour tester).
4. **Authentication › Policies** (mots de passe) : longueur minimale 8.
5. **Project Settings › API** : relever l'*URL du projet* et la clé
   **anon / publishable**. Ne jamais utiliser la clé `service_role` dans
   l'application.
6. Dans l'application :
   - en développement : copier `.env.example` en `.env.local` et y mettre ces
     deux valeurs ;
   - pour les releases : GitHub › Settings › Secrets and variables › Actions ›
     **Variables** : `SUPABASE_URL` et `SUPABASE_ANON_KEY`.

### Facultatif : « Rejoindre la partie » pour les jeux Steam

Sans cette étape, les amis voient le jeu lancé et sa plateforme, mais aucun
bouton « Rejoindre » n'apparaît.

1. Obtenir une clé Steam Web API sur <https://steamcommunity.com/dev/apikey>
   (compte Steam requis, nom de domaine libre).
2. **Edge Functions › Secrets** : ajouter `STEAM_WEB_API_KEY` avec cette clé.
   Elle reste sur le serveur ; l'application ne la voit jamais.
3. **Edge Functions › Deploy a new function › Via Editor** : nom
   `steam-presence`, coller le contenu de `functions/steam-presence/index.ts`,
   déployer (laisser « Verify JWT » activé). `SUPABASE_URL` et
   `SUPABASE_SERVICE_ROLE_KEY` sont fournis automatiquement à la fonction.
   En ligne de commande : `supabase functions deploy steam-presence`.
4. Chaque joueur lie son compte Steam dans la page Amis (« Jeu en cours ») et
   met « Détails des jeux » en **Public** dans la confidentialité de son profil
   Steam : c'est la seule façon pour Steam de publier son salon ou son serveur.

### Facultatif : jeux possédés sur Steam (profil)

Avec la même clé `STEAM_WEB_API_KEY`, la fonction `steam-library` relève
les jeux possédés sur le compte Steam lié (Steam Web API, `GetOwnedGames`) :
le profil les marque « ✓ Steam » (possession confirmée) et affiche aussi ceux
qui ne sont pas installés sur le PC.

1. **Edge Functions › Deploy a new function › Via Editor** : nom
   `steam-library`, coller le contenu de `functions/steam-library/index.ts`,
   déployer (« Verify JWT » activé). En ligne de commande :
   `supabase functions deploy steam-library`.
2. Le joueur doit avoir lié son compte Steam et mis « Détails des jeux » en
   **Public** sur Steam ; sinon Steam ne renvoie rien et rien n'est affiché.
   Une interrogation par heure et par joueur au plus (le Hub la demande une
   fois par jour).

Epic, Xbox, EA et Ubisoft n'offrent pas d'API publique pour les launchers
tiers : pour eux, seuls les jeux détectés sur le PC apparaissent.

Sans ces valeurs, la page Amis indique que le service n'est pas configuré ;
aucun joueur n'est simulé.

## Sécurité

- Mots de passe : gérés par Supabase Auth (hachés, jamais vus par le Hub ni
  stockés sur le PC). Le Hub ne garde que la session (jetons renouvelés).
- Les clients n'ont qu'un accès en **lecture**, filtré par RLS :
  profils publics (pseudo, identifiant, avatar), et pour le reste seulement ce
  qui concerne le joueur (ses demandes, ses amitiés, la présence de ses amis).
- Toute écriture passe par des fonctions SQL `SECURITY DEFINER` qui vérifient
  l'appelant (`auth.uid()`) : envoyer, accepter, refuser, annuler une demande,
  retirer un ami, changer de statut ou de profil.
- Messages : lisibles par les deux participants seulement (RLS) ; envoi
  réservé aux amis, 2000 caractères au plus, 15 messages par 10 s. Après une
  amitié retirée, l'historique reste lisible mais plus rien ne peut être envoyé.
- Indicateur de saisie : canal Realtime privé `typing:<id1>:<id2>`, autorisé
  aux deux amis seulement (règles sur `realtime.messages`), rien n'est stocké.
- Jeu en cours : la table `presence` n'est lisible que par son propriétaire ;
  les amis lisent `friend_presence`, copie tenue par un déclencheur où un
  joueur Invisible apparaît hors ligne, sans jeu. Le compte Steam lié
  (`steam_links`) n'est lisible par aucun client ; seule la fonction
  `steam-presence` (clé `service_role`, côté serveur) le lit, pour relever un
  salon ou serveur rejoignable (gardé 3 minutes, et seulement pour le jeu
  annoncé).
- Confidentialité (`privacy_settings`, illisible directement) : pour chaque
  partie du profil (accès au profil, avatar et bannière, description,
  bibliothèque, temps de jeu, activité récente, historique, succès,
  statistiques, statut en ligne, jeu en cours), tout le monde, amis ou moi
  seul ; l'accès au profil plafonne tout le contenu. Demandes d'ami : tout le
  monde, amis d'amis ou personne ; messages : amis ou personne. Appliqué par le
  serveur (`can_see`) : le profil brut d'un autre n'est plus lisible, et
  bibliothèque, succès et sessions ne se lisent que par `player_library`,
  `player_achievements` et `player_sessions`, qui masquent champ par champ.
  Changement appliqué immédiatement (présence des amis comprise).
- Blocage (`blocks`) : retire l'amitié et les demandes ; le joueur bloqué ne
  vous trouve plus, ne voit plus votre profil (introuvable, sans dire
  pourquoi), ne peut plus vous écrire ni vous ajouter.
- Publication : `publish_library_v2` (jeux et sessions, une fois par minute,
  2000 jeux, 500 sessions) puis `publish_achievements` (par paquets, 20 000
  succès, dans les 5 minutes) ; images en HTTPS. Bibliothèque « moi seul » :
  rien n'est publié et ce qui l'était est effacé. Les jeux Steam possédés
  (`steam_owned`) ne sont écrits que par la fonction `steam-library`.
- Avatars et bannières : bucket public `avatars`, chacun n'écrit que dans son dossier
  (`<id>/…`), 512 Ko au plus, PNG / JPEG / WebP.

## Tests

`npm run test:db` exécute la migration sur un vrai PostgreSQL (PGlite, sans
Docker) avec des substituts des schémas de Supabase, puis vérifie les règles
(170 cas : unicité du pseudo, RLS, demandes, présence, mode invisible,
messages, pagination, accusés de lecture, canal de saisie, limite de débit,
jeu en cours, compte Steam lié, partie rejoignable, profil, confidentialité
champ par champ, blocage, demandes et messages fermés, sessions, succès,
jeux Steam confirmés, vitrine…).
