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
   détaillée, blocage, succès complets, sessions, vitrine), puis
   `20261218000000_email_tokens.sql` (e-mails de compte avec Resend), puis
   `20261219000000_email_tokens_fk.sql` (correctif), puis
   `20261220000000_onboarding.sql` (guide de bienvenue : progression par compte), puis
   `20261221000000_social_onboarding.sql` (guide du Social, état indépendant), puis
   `20261222000000_groups.sql` (groupes de discussion : groupes, membres,
   invitations, bucket privé `chat-media`), puis
   `20261223000000_group_roles.sql` (membres et rôles, historique du groupe), puis
   `20261224000000_group_messaging.sql` (messages de groupe en temps réel), puis
   `20261225000000_group_images.sql` (images dans les messages de groupe), puis
   `20261226000000_group_gifs.sql` (GIF dans les messages de groupe), puis
   `20261227000000_group_stickers.sql` (stickers et favoris), puis
   `20261228000000_group_reactions_replies.sql` (réactions et réponses), puis
   `20261229000000_group_organization.sql` (sourdine, épinglage, archives, recherche), puis
   `20261230000000_group_hardening.sql` (index et politiques RLS optimisées), puis
   `20261231000000_direct_conversations.sql` (messages privés dans le modèle commun :
   images, GIF, stickers, réactions, réponses ; anciens messages repris), puis
   `20270101000000_trophies.sql` (trophées, niveaux et XP, défis hebdomadaires,
   récompenses cosmétiques, classements), puis
   `20270102000000_wrapped.sql` (Gaming Wrapped : bilans mensuels par compte et par PC), puis
   `20270103000000_gh_coins.sql` (GH Coins et Gaming Hub Store), puis
   `20270104000000_developer_console.sql` (Developer Console : administration,
   sanctions, signalements, journaux, maintenance et annonces ; mise en place
   dans `console/README.md`).
   Depuis la CLI liée au projet : `supabase db push --remote` (historique des
   migrations tenu à jour).
3. **Authentication › Sign In / Providers › Email** : laisser « Email »
   activé et **« Confirm email » activé** : un compte reste non vérifié (connexion
   refusée) tant que le lien reçu n'a pas été ouvert. Les e-mails sont envoyés
   par la fonction `auth-email` : voir « E-mails de compte » ci-dessous.
4. **Authentication › Policies** (mots de passe) : longueur minimale 8 et
   **« Leaked password protection » activé** (refuse les mots de passe ayant
   fuité, via HaveIBeenPwned).
5. **Project Settings › API** : relever l'*URL du projet* et la clé
   **anon / publishable**. Ne jamais utiliser la clé `service_role` dans
   l'application.
6. Dans l'application :
   - en développement : copier `.env.example` en `.env.local` et y mettre ces
     deux valeurs ;
   - pour les releases : GitHub › Settings › Secrets and variables › Actions ›
     **Variables** : `SUPABASE_URL` et `SUPABASE_ANON_KEY`.

## E-mails de compte

Vérification de l'adresse à l'inscription (et renvoi), mot de passe oublié,
changement d'adresse. Les comptes restent ceux de Supabase Auth ; Supabase
n'envoie plus ses e-mails lui-même : il appelle la fonction Edge
`auth-email` (*Send Email Hook*), qui crée son propre jeton et envoie un
e-mail aux couleurs du Hub, **par Gmail** (SMTP, sans nom de domaine) ou
**par Resend** (SDK officiel, domaine vérifié). Gmail est utilisé dès que
`SMTP_USER` est défini ; pour passer à Resend plus tard, supprimer
`SMTP_USER` et `SMTP_PASSWORD` et définir `RESEND_API_KEY` et `EMAIL_FROM`. Le lien ouvre la page
publique `web/auth/` (GitHub Pages) ; seule la fonction `auth-email`
confirme l'adresse, change le mot de passe ou l'adresse.

| Lien | Validité | Après usage |
| --- | --- | --- |
| Vérification de l'adresse | 24 h | compte activé |
| Mot de passe oublié | 1 h | mot de passe changé, toutes les sessions fermées |
| Changement d'adresse (envoyé à la nouvelle) | 1 h | adresse du compte remplacée |

1. **Service d'envoi**, au choix :
   - **Gmail (sans domaine)** : sur le compte Google qui enverra (de préférence
     une adresse dédiée, ex. `gaminghub.xxx@gmail.com`), activer la
     validation en 2 étapes, puis créer un mot de passe d'application sur
     <https://myaccount.google.com/apppasswords> (nom : « Gaming Hub »). Les
     e-mails partent de cette adresse ; environ 500 par jour au plus.
   - **Resend** : *Domains* › ajouter et vérifier votre domaine
     (enregistrements DNS SPF / DKIM) ; *API Keys* › créer une clé
     « Sending access ». Sans domaine vérifié, Resend n'envoie qu'à l'adresse
     du propriétaire du compte Resend.
2. **GitHub Pages** : *Settings › Pages › Source* : « GitHub Actions ». Le
   workflow `.github/workflows/pages.yml` publie `web/` à chaque
   modification (ou *Actions › Pages › Run workflow*) et y inscrit l'adresse
   de `auth-email` à partir de la variable `SUPABASE_URL`. Page :
   `https://toftofpxs.github.io/LuncherJeuxPc/auth/`, logo des e-mails :
   `…/LuncherJeuxPc/logo.png`. La page n'autorise les appels qu'à
   `*.supabase.co` (CSP) : avec un domaine Supabase personnalisé, adapter
   `connect-src` dans `web/auth/index.html`.
3. **Déployer la fonction** (CLI Supabase, elle a trois fichiers) :
   `supabase functions deploy auth-email --no-verify-jwt`
   (« Verify JWT » désactivé : le hook est signé, et la page n'a pas de
   session ; toutes les vérifications sont dans la fonction).
4. **Authentication › Hooks › Send Email Hook** : type HTTPS, URL
   `https://<projet>.supabase.co/functions/v1/auth-email`, « Generate
   secret » et copier le secret (`v1,whsec_…`).
5. **Edge Functions › Secrets** (ou `supabase secrets set --env-file
   supabase/functions/.env`, modèle : `functions/.env.example`) :
   Gmail : `SMTP_USER` (l'adresse Gmail) et `SMTP_PASSWORD` (mot de passe
   d'application) ; ou Resend : `RESEND_API_KEY` et `EMAIL_FROM`
   (ex. `Gaming Hub <no-reply@mondomaine.fr>`). Puis
   `SEND_EMAIL_HOOK_SECRET` (secret de l'étape 4), `AUTH_PAGE_URL`
   (`https://toftofpxs.github.io/LuncherJeuxPc/auth/`), facultatif
   `EMAIL_LOGO_URL`.
6. **Authentication › Providers › Email** : « Secure email change »
   désactivé (le lien part vers la nouvelle adresse seulement ; l'ancienne
   reste active jusqu'à confirmation). **Authentication › Rate Limits** :
   la limite d'e-mails peut rester par défaut, la fonction applique la sienne.
7. Essai : créer un compte dans le Hub, ouvrir le lien reçu, se connecter ;
   « Mot de passe oublié ? » ; « Adresse e-mail » dans la carte du compte.
   Journaux : *Edge Functions › auth-email › Logs* (jamais de jeton ni de mot
   de passe dedans).

Tant que le hook n'est pas activé, Supabase envoie ses propres e-mails (non
personnalisés) ; une fois activé sans secrets, l'inscription échoue avec
« L'envoi d'e-mails n'est pas encore configuré ».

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

### Facultatif : GIF dans les discussions (GIPHY)

Sans cette étape, le bouton « GIF » des groupes affiche « Les GIF ne sont pas
encore disponibles » ; le reste de la messagerie fonctionne.

1. Créer une clé API sur <https://developers.giphy.com/dashboard/> (type
   « API », gratuite).
2. **Edge Functions › Secrets** : ajouter `GIPHY_API_KEY` avec cette clé
   (`supabase secrets set GIPHY_API_KEY=…`). Elle reste sur le serveur.
3. Déployer la fonction `gif-search` (« Verify JWT » activé) :
   `supabase functions deploy gif-search`.
4. Seul l'identifiant GIPHY du GIF est enregistré avec le message ; le
   launcher affiche le GIF depuis media.giphy.com, avec la mention
   « Powered by GIPHY » dans le sélecteur.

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
- E-mails de compte (`email_tokens`, illisible par les clients ; envoi par
  Gmail en SMTP sur le port 465 chiffré, ou par Resend) : jeton de
  32 octets aléatoires (`crypto.getRandomValues`), seule son empreinte
  SHA-256 est stockée ; expiration (24 h ou 1 h), un seul usage (verrou de
  ligne), tout nouveau lien ou toute utilisation annule les précédents du
  même usage ; un e-mail par minute et 5 par heure par compte et par usage,
  10 par heure vers une même adresse. Le hook n'accepte que les requêtes
  signées par Supabase (Standard Webhooks, 5 min de tolérance). Un mot de
  passe oublié répond toujours « envoyé » (adresse inconnue, limite atteinte
  ou envoi échoué). Un envoi réussi ne vérifie rien : seule l'ouverture du
  lien (puis un clic) confirme l'adresse. Le mot de passe d'application
  Gmail, la clé Resend et la clé `service_role` ne quittent jamais la
  fonction Edge.
- Developer Console (`console/README.md`) : comptes d'administration séparés
  des comptes joueurs (2FA obligatoire), permissions vérifiées par la base à
  chaque appel, audit chaîné et inaltérable. Aucun rôle d'administration ne
  peut lire le contenu des conversations, les images ni les fichiers : le
  rôle de la console n'a aucun privilège sur ces colonnes et tables.
- Avatars et bannières : bucket public `avatars`, chacun n'écrit que dans son dossier
  (`<id>/…`), 512 Ko au plus, PNG / JPEG / WebP.

## Tests

`npm run test:auth-email` (inclus dans `npm run test:db`) teste la
migration des e-mails et la logique de `auth-email` (hook signé, jetons,
expiration, usage unique, limites, page, modèles) avec des substituts de
l'envoi et de l'API d'administration, plus le choix Gmail / Resend : 80 cas.

`npm run test:db` exécute la migration sur un vrai PostgreSQL (PGlite, sans
Docker) avec des substituts des schémas de Supabase, puis vérifie les règles
(170 cas : unicité du pseudo, RLS, demandes, présence, mode invisible,
messages, pagination, accusés de lecture, canal de saisie, limite de débit,
jeu en cours, compte Steam lié, partie rejoignable, profil, confidentialité
champ par champ, blocage, demandes et messages fermés, sessions, succès,
jeux Steam confirmés, vitrine…).

## Trophées, niveaux et défis

Migration `20270101000000_trophies.sql`. Rien ne se débloque côté launcher :
`sync_trophies` (appelée par le Hub toutes les 3 minutes, au retour au premier
plan et après une action) évalue tout sur le serveur.

- **Ajouter un trophée, un défi ou une récompense** : une ligne dans
  `trophy_definitions`, `challenge_definitions` ou `cosmetic_items` (SQL
  Editor). Condition = une mesure (`metric`) et un seuil. Mesures disponibles
  (voir `trophy_metric`) : `account`, `profile_ready`, `launches`,
  `played_games`, `play_days`, `same_game_days`, `play_minutes`,
  `play_hours`, `longest_session`, `library`, `friends`, `groups_joined`,
  `groups_created`, `messages`, `group_discussions`, `active_discussion`,
  `sections`, `level`, `trophies`, `challenges`, `perfect_weeks`,
  `cosmetics_equipped`, `hub_completion`. Retirer : `active = false` (jamais
  supprimer une ligne déjà obtenue). Une icône inconnue du launcher s'affiche
  avec le glyphe générique ; un objet cosmétique nouveau, avec un aperçu neutre.
- **Données déclarées par le launcher** (seul le PC les connaît) : lancements
  depuis le Hub, sessions mesurées, clés des jeux de la bibliothèque, sections
  ouvertes. Elles sont bornées par le serveur (sessions terminées, 1 min–24 h,
  sans chevauchement, dans les 90 jours et après la création du compte ; une
  déclaration par minute ; 50 lancements par jour) et ne sont jamais montrées
  aux autres joueurs. Elles restent déclaratives : un PC modifié peut
  inventer des sessions plausibles ; les plafonds ci-dessus en limitent la
  portée (trophées une seule fois, XP de jeu une fois par jour).
- **XP** : une ligne par source dans `xp_ledger` (`trophy:<id>`,
  `challenge:<semaine>:<id>`, `discover:<section>`, `daily:<type>:<jour>`),
  jamais deux fois la même. Niveau = fonction de l'XP totale ; crédits =
  XP − dépenses.
- **Confidentialité** : « Trophées » (tout le monde, amis par défaut, moi
  seul), plafonné par l'accès au profil ; blocage respecté ; classement
  général sur inscription volontaire.
- Tests : `node supabase/tests/trophies.test.mjs` (inclus dans `npm run test:db`).

## Gaming Wrapped

Migration `20270102000000_wrapped.sql`. Le temps de jeu n'est connu que du PC
(sessions chronométrées par le Hub, relevés du temps fourni par Steam ou
AMD Software) : chaque PC calcule ses **agrégats mensuels** en heure locale et
les dépose sur le compte, un par PC (identifiant aléatoire) et par mois.

- **Additifs** : minutes par jeu, par jour, par heure et par jour de semaine,
  sessions, lancements, record de session. Le launcher additionne les PC d'un
  compte et construit le bilan annuel à partir des douze mois ; le temps
  rapporté par la plateforme (identique d'un PC à l'autre) n'est compté qu'une
  fois.
- **Rien n'est perdu** : un mois déjà déposé n'est jamais remplacé par une
  version plus pauvre (historique local effacé, Hub réinstallé).
- **Fonctions** : `save_wrapped(device_id, reports)` (36 mois par appel, 8 PC
  et 600 bilans par compte, mois futurs refusés, minutes bornées à la durée
  d'un mois, 96 Ko par bilan), `my_wrapped()`, `clear_wrapped(device_id)`.
- **Confidentialité** : bilans lisibles et effaçables par leur seul
  propriétaire ; aucune session individuelle n'est envoyée ; la sauvegarde en
  ligne peut être coupée depuis la page (section Données).
- Tests : `node supabase/tests/wrapped.test.mjs` (inclus dans `npm run test:db`).
