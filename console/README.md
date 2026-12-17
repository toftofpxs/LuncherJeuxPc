# Gaming Hub · Developer Console

Console web privée d'administration de Gaming Hub : supervision en temps réel,
joueurs et sanctions, rôles, GH Coins, trophées, badges et boutique,
signalements, journaux, santé des services, audit et réglages globaux.

Elle est indépendante de l'application de bureau, mais travaille sur **les
mêmes données** (le projet Supabase du Hub) : aucune seconde base de joueurs,
aucune donnée simulée.

## Architecture

```
Navigateur, sur le PC de l'administrateur (http://localhost:5190)
   │  HTTPS, jeton de session console (sessionStorage), jamais de clé Supabase
   ▼
Fonction Edge admin-api (Deno)                supabase/functions/admin-api
   │  connexion PostgreSQL avec le rôle gh_console (CONSOLE_DB_URL)
   ▼
console.call(fonction, empreinte du jeton, …)   supabase/migrations/20270104000000_developer_console.sql
   │  vérifie la session (inactivité 15 min, durée 12 h), fixe l'administrateur,
   │  puis exécute console.api_<fonction> qui vérifie sa permission
   ▼
Tables du Hub (profils, présence, GH Coins, trophées…) + schéma console
```

- **Permissions côté serveur.** Chaque fonction `console.api_*` commence par
  `console.need('<permission>')`. Le rôle `gh_console` ne peut exécuter que
  `console.call` et les fonctions de connexion : sans session valide, rien
  n'est lisible. L'interface masque seulement ce que le serveur refuserait.
- **Comptes d'administration séparés** (`console.admin_accounts`) : un compte
  joueur ne donne aucun accès à la console, et aucun joueur ne peut s'attribuer
  un rôle. Mot de passe PBKDF2-SHA256 (600 000 itérations), **2FA TOTP
  obligatoire** (secret chiffré AES-256-GCM avec `CONSOLE_TOTP_KEY`, code
  rejouable refusé), verrouillage après 5 échecs (compte) ou 20 (adresse IP),
  jeton de session de 32 octets dont seule l'empreinte SHA-256 est stockée,
  déconnexion après 15 min d'inactivité.
- **Rôles** : Super Admin, Admin, Moderator, Support, Developer, et rôles
  personnalisés. Un administrateur ne peut accorder que des permissions qu'il
  possède ; le dernier Super Admin ne peut pas être retiré.
- **Temps réel** : des déclencheurs écrivent les événements réels
  (inscription, connexion, groupe créé, trophée, GH Coins, achat, profil,
  erreur, signalement) dans `console.activity_events` ; la console les reçoit
  par un flux SSE servi par `admin-api`.
- **Audit inaltérable** : chaque action sensible écrit dans
  `console.audit_log`, chaînée par empreintes SHA-256 ; modification,
  suppression et vidage sont refusés par déclencheur. « Vérifier l'intégrité »
  recalcule la chaîne.
- **GH Coins tracés** : un solde ne change que par une ligne du registre
  (`kind = 'admin'`) qui garde l'administrateur, le motif, l'ancien et le
  nouveau solde. Une correction est une écriture inverse liée à l'originale.

## Confidentialité des conversations

**L'administration de Gaming Hub ne donne aucun droit de lecture sur les
conversations privées, les photos ou les fichiers des utilisateurs** — y
compris pour un Super Admin.

C'est garanti par les privilèges PostgreSQL, pas par l'interface : le rôle
propriétaire des fonctions de la console (`gh_console_api`) n'a **aucun
privilège** sur le texte des messages, les GIF, stickers, réponses, noms et
images des groupes, chemins des pièces jointes, `storage.objects`, ni sur les
anciennes tables de messages et réactions. Il ne lit que des métadonnées
(nombre de messages, de groupes, de membres, d'images, volume stocké, erreurs
techniques). Les tests le vérifient (`permission denied`).

Seule exception, encadrée : les messages qu'un joueur **choisit lui-même de
joindre** à un signalement (dix au plus, reçus de la personne signalée) sont
copiés dans le dossier. Leur consultation demande la permission
`reports.evidence`, un motif écrit, n'est possible que sur un signalement
ouvert, et est inscrite au journal d'audit.

Les journaux sont nettoyés à l'écriture (`console.scrub_text`,
`console.scrub_meta`) : jetons, mots de passe, clés et en-têtes
d'autorisation sont masqués, les adresses e-mail abrégées.

## Mise en place

1. **Migration** : exécuter `supabase/migrations/20270104000000_developer_console.sql`
   (après les précédentes), ou `supabase db push --remote`.
2. **Mot de passe du rôle `gh_console`** (SQL Editor) :
   ```sql
   alter role gh_console with login password '<mot de passe long et aléatoire>';
   ```
3. **Secrets de la fonction** (Project Settings › Edge Functions › Secrets,
   ou `supabase secrets set`) :
   - `CONSOLE_DB_URL` : chaîne du pooler en mode transaction avec ce rôle,
     `postgresql://gh_console.<ref du projet>:<mot de passe>@<hôte du pooler>:6543/postgres`
   - `CONSOLE_TOTP_KEY` : 32 octets aléatoires en base64,
     `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`
     (ne plus la changer ensuite : les 2FA enregistrées en dépendent)
   - `CONSOLE_ORIGINS` : `http://localhost:5190` (seule adresse autorisée à
     appeler la fonction)
4. **Déployer la fonction** :
   ```
   supabase functions deploy admin-api --no-verify-jwt
   ```
   (`--no-verify-jwt` : la console n'utilise pas les sessions Supabase des
   joueurs, elle a sa propre authentification.)
5. **Premier Super Admin**, uniquement côté serveur :
   ```
   npm run console:hash-password
   ```
   calcule sur votre PC l'empreinte du mot de passe (il ne quitte pas la
   machine), puis dans SQL Editor :
   ```sql
   select console.bootstrap_super_admin('vous@exemple.fr', 'Votre nom', '<empreinte>');
   ```
   Cette fonction n'est exécutable que par le propriétaire de la base et
   refuse de servir une seconde fois. À la première connexion, la console
   demande d'enregistrer la 2FA (QR code).
6. **Accès** : la console **n'est pas publiée en ligne**. Elle se lance sur le
   PC de l'administrateur avec `npm run console:dev`, puis
   `http://localhost:5190`. Aucun lien public n'existe ; la fonction
   `admin-api` refuse les requêtes venant d'une autre adresse (CORS), et
   un compte avec 2FA reste exigé.

Les autres administrateurs sont créés depuis **Roles & Permissions** : la
console génère un mot de passe provisoire (à changer à la première connexion)
et la 2FA est obligatoire.

## Développement

```
npm run console:dev        # http://localhost:5190
npm run console:build      # vérification TypeScript + build dans web/console
npm run test:db            # inclut console.test.mjs et admin-api.test.mjs
```

`console/public/config.js` contient l'adresse publique du projet Supabase
(aucun secret).

## Côté Hub

- `hub_heartbeat` (signe de vie) renvoie l'état du compte : suspendu, banni ou
  sessions fermées depuis la console → le Hub ferme la session et affiche le
  motif. Les bannissements et suspensions sont aussi appliqués dans Supabase
  Auth (connexion refusée).
- `hub_status` publie maintenance, annonces, fonctionnalités et versions
  minimale et conseillée, affichées en bandeau. Une fonctionnalité coupée
  (boutique, messagerie, création de groupes) est aussi **refusée par le
  serveur**.
- `cosmetic_art` : symbole et couleur des badges créés depuis la console.
- `report_player` : signalement depuis le profil d'un joueur.
- `report_client_log` : erreurs du launcher, nettoyées, dans les journaux.
