# Service en ligne du Gaming Hub (Supabase)

Comptes, profils publics, présence, amis et messagerie privée. Le reste du Hub (bibliothèque,
statistiques, réglages) reste dans la base SQLite locale et ne dépend pas de ce
service.

## Mise en place (une fois)

1. Créer un projet sur [supabase.com](https://supabase.com) (offre gratuite).
2. **SQL Editor** : exécuter, dans l'ordre, chaque fichier de `migrations/`
   (une nouvelle requête par fichier, contenu entier collé) :
   `20261213000000_friends.sql` (amis), puis `20261214000000_messages.sql`
   (messagerie).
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
- Avatars : bucket public `avatars`, chacun n'écrit que dans son dossier
  (`<id>/…`), 512 Ko au plus, PNG / JPEG / WebP.

## Tests

`npm run test:db` exécute la migration sur un vrai PostgreSQL (PGlite, sans
Docker) avec des substituts des schémas de Supabase, puis vérifie les règles
(64 cas : unicité du pseudo, RLS, demandes, présence, mode invisible,
messages, pagination, accusés de lecture, canal de saisie, limite de débit…).
