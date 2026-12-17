# Gaming Hub – Progression et prochaines étapes

## Ce qui a été fait

### Phase 1 – Maquette d’interface launcher PS5-inspired
Nous avons mis en place une première version fonctionnelle de l’interface utilisateur du launcher, inspirée de la capture PlayStation 5 fournie dans le cahier des charges.

Inclut :
- arrière-plan dynamique avec image du jeu sélectionné
- voile sombre et effets visuels immersifs
- navigation par catégories (ALL, RACING, ACTION, ROLEPLAYING, SPORTS, FPS, ADVENTURE, STRATEGY, FAVORITES)
- carrousel horizontal de jeux avec mise en avant du jeu actif
- interface premium sombre, centrée et pleine largeur
- zone utilisateur / système / profil
- actions inférieures : OPTIONS, DETAILS, PLAY
- structure prête pour une expérience TV / écran large

### Stack technique mise en place
- React + TypeScript
- Vite
- Tailwind CSS
- structure projet initialisée et prête pour évoluer vers une app desktop Tauri / Rust

### Vérifications effectuées
- installation des dépendances terminée
- build de production validé
- lint validé
- serveur de développement lancé et accessible localement

## Résultat visuel
La maquette actuelle donne l’impression d’un launcher principal de jeux PC en plein écran, avec une identité visuelle proche de celle cherchée :
- premium
- minimaliste
- immersif
- orienté manette / téléviseur

### Phase 2 – Application desktop, détection et lancement (12/11/2026)
Le projet est maintenant une application Tauri 2 : l'interface React parle à un backend Rust.

Commandes :
- `npm run app:dev` : lance l'application desktop (bibliothèque réelle)
- `npm run dev` : interface seule dans le navigateur, avec une bibliothèque de démo
- `npm run app:build` : génère l'installeur Windows
- `cargo test --manifest-path src-tauri/Cargo.toml` : tests du backend
- `cargo test --manifest-path src-tauri/Cargo.toml -- --ignored --nocapture prints_detected_games` : affiche ce que le scan détecte sur la machine

Architecture :
- `src-tauri/src/scanners/` : détection (Steam, Epic, Xbox / Game Pass, Ubisoft Connect, EA) + dédoublonnage
- `src-tauri/src/db.rs` : stockage SQLite (`%APPDATA%\com.gaminghub.launcher\library.db`)
- `src-tauri/src/launcher.rs` : lancement (URI de plateforme ou exécutable), validation des chemins
- `src-tauri/src/metadata.rs` : métadonnées Steam (description, éditeur, année, genres), mises en cache en base
- `src-tauri/src/commands.rs` : API exposée à l'interface
- `src/services/libraryService.ts` : seul point de contact UI ↔ backend (avec repli démo hors Tauri)
- `src/hooks/useLibrary.ts`, `src/lib/gamePresentation.ts`, `src/types/game.ts` : état, catégories / artworks, types

État des étapes :
- Étape 2 (logique métier) : faite
- Étape 3 (détection) : faite. Vérifiée sur cette machine pour Steam, Epic, Xbox et Ubisoft. Le scanner EA n'a pas pu être testé (aucun jeu EA installé)
- Étape 4 (métadonnées) : partielle. Steam uniquement ; les jeux Epic / Xbox / Ubisoft / EA n'ont ni jaquette ni genre
- Étape 5 (lancement) : codée (anti double lancement de 15 s, erreurs affichées dans le bandeau), mais aucun jeu n'a encore été lancé pour de vrai
- Étape 6 : favoris, filtres par catégorie, tri par « joué récemment », ajout manuel d'un .exe : faits. Recherche et vue bibliothèque complète : à faire
- Étape 7 (Tauri) : faite

### Phase 3 – Refonte de l'interface façon accueil de console (12/11/2026)
- rangée de tuiles en haut à gauche, le jeu actif agrandi et calé sur le 2e emplacement (la rangée glisse par `transform`)
- visuel du jeu en plein écran avec fondu enchaîné, logo ou titre + description + bouton Jouer en bas à gauche
- toute l'interface est en `rem`, la taille de base suit la fenêtre (`src/index.css`) : mêmes proportions de 1280×720 à la TV, aucun défilement
- onglets de catégories (seules celles qui contiennent un jeu sont affichées), recherche (icône loupe, `/` ou Ctrl+F)
- navigation clavier, molette et manette (`src/hooks/useGamepad.ts` : croix / stick, A pour jouer, Y pour favori)
- interface passée en français

### Visuels des jeux hors Steam (12/11/2026)
- Epic : jaquettes officielles lues dans le cache local du launcher (`ProgramData\Epic\EpicGamesLauncher\Data\Catalog\catcache.bin`)
- Xbox : logo et écran de démarrage embarqués dans le jeu, servis par le protocole asset de Tauri (limité aux dossiers `XboxGames`)
- toutes plateformes : recherche du jeu par titre exact sur le Steam Store, qui donne visuels, description et genres quand il y existe (colonne `steam_appid`)
- le nom doit correspondre exactement, à un suffixe d'édition d'une ou deux lettres près (« Rainbow Six Siege X » installé, « Rainbow Six Siege » sur Steam) ; un chiffre final n'est jamais toléré (ce serait une suite)
- le bandeau de la fiche Steam (`header_url`) sert de visuel de secours : les jeux récents n'ont plus de jaquette à l'ancienne adresse (ex. Forza Horizon 6)
- limite connue : un jeu absent de Steam n'a ni description ni genre (Fortnite, Valorant, Rocket League, Roblox ont une image mais restent hors catégories)
- le schéma SQLite est versionné (`PRAGMA user_version`, voir `migrate` dans `db.rs`) ; monter la version relance la recherche de métadonnées pour tous les jeux

### Temps de jeu et succès (12/11/2026)
- Steam : temps de jeu, dernière session et succès lus dans les fichiers locaux du client (`scanners/steam_stats.rs`), pour le compte utilisé le plus récemment. Steam ne détaille qu'une partie des succès (les derniers débloqués et quelques verrouillés), mais donne le total exact
- autres plateformes : aucune donnée locale. Le launcher mesure lui-même le temps (`tracker.rs`) en surveillant les processus du dossier du jeu après un lancement depuis l'application. Non testé en conditions réelles ; ne peut pas fonctionner pour un jeu dont le processus vit hors de son dossier d'installation (ex. Valorant, installé côté Riot)
- pas de succès hors Steam (Xbox, Epic, Ubisoft exigent une connexion à leur compte en ligne)
- affichage : temps de jeu sous le nom de la plateforme, bouton trophée « débloqués / total » qui ouvre un panneau latéral (`components/AchievementsPanel.tsx`)

### Rockstar, Microsoft Store et AMD Adrenalin (12/11/2026)
- Rockstar Games Launcher (`scanners/rockstar.rs`) : jeux lus dans `HKLM\SOFTWARE\WOW6432Node\Rockstar Games\<jeu>\InstallFolder`, lancés via `Play<Jeu>.exe` s'il existe (passe par le launcher Rockstar), sinon l'exécutable principal. Lancement non testé
- Microsoft Store (`scanners/xbox.rs`) : tous les paquets dont la racine contient un MicrosoftGame.config (Among Us, Minecraft…), en plus du dossier `XboxGames`. Les paquets « coquille » (`*PlaceholderStub*.exe`) sont écartés. Visuels locaux servis depuis `WindowsApps` (scope ajouté dans `tauri.conf.json`)
- AMD Software: Adrenalin (`scanners/amd.rs`) : `%LOCALAPPDATA%\AMD\CN\gmdb.blb` (JSON) donne pour chaque jeu le temps de jeu mesuré par le pilote, la dernière session et le FPS moyen, toutes plateformes confondues. Association par identifiant Steam / Ubisoft, chemin d'exécutable, paquet Store ou titre
- temps de jeu affiché = le plus grand des trois compteurs (plateforme, AMD, launcher), jamais leur somme : ils mesurent les mêmes sessions
- recherche Steam : les suffixes d'édition connus (« The Complete Edition », « Definitive Edition »…) sont tolérés (GTA IV)

### Évolution « centre de contrôle » — Phase 1 : Game Center (12/11/2026)
Cahier des charges en 4 phases (Game Center → Paramètres → Gestion système → Expérience avancée), une phase à la fois.

Fait :
- second écran sous l'accueil (molette, ↓, croix bas de la manette ; Échap / B pour remonter), fond assombri selon la profondeur de défilement, onglets ← / →
- Vue d'ensemble : développeur, éditeur, genres, date de sortie, plateforme, taille sur le disque, version, dernier lancement, temps de jeu, dossier d'installation (bouton d'ouverture)
- Actualités : annonces officielles Steam uniquement (`news.rs`, flux `steam_community_announcements`), cache SQLite 3 h, contenu en cache affiché si hors ligne
- Mises à jour : version installée et date de dernière mise à jour (selon la plateforme), notes de patch repérées par l'étiquette `patchnotes` ou le titre, dépliables
- Activité : temps de jeu, dernière session, lancements, FPS moyen, historique des sessions lancées depuis le Hub (table `sessions`, durée mesurée par `tracker.rs`), jeux récemment joués
- tailles : fournies par Steam / Epic, sinon calculées en arrière-plan (`sizes.rs`)
- schéma SQLite v6

Limites connues :
- pas d'actualités pour un jeu absent de Steam (Fortnite, Valorant, Rocket League, Minecraft, Roblox)
- version et date de mise à jour : Steam (numéro de build), Epic, Xbox, Rockstar ; rien pour Ubisoft / EA ; date de mise à jour uniquement pour Steam
- l'historique des sessions ne contient que les parties lancées depuis le Hub
- Valorant : taille Epic de 0,1 Go (le jeu réel est installé par Riot ailleurs)
- Médias (captures) et DLC : non faits, prévus plus tard

### Phase 2 : Paramètres, Apparence, Profil (12/11/2026)
- page Paramètres (engrenage) : catégories Profil, Apparence, Bibliothèque, Système, Confidentialité. Seules les catégories réellement fonctionnelles sont listées ; Stockage, Performances, Notifications, Audio, Manettes viendront avec leur phase
- page Profil (avatar) : bannière, avatar et statut, pseudo, description, statistiques (jeux, temps total, favoris), jeu le plus joué, derniers jeux, favoris ; un clic sur un jeu y ramène
- préférences et profil centralisés dans `src/settings/store.ts`, persistés dans la table SQLite `settings` (clés `preferences` et `profile`, JSON) ; stockage du navigateur en mode démo
- images du profil copiées dans `%APPDATA%\com.gaminghub.launcher\profile\`, servies par le protocole asset
- thème clair : toutes les couleurs d'`App.css` passent par des variables (`--ink`, `--paper`, `--surface`, `--fg`, `--bg`, `--accent`)
- apparence : thème, couleur d'accent (8), fond (visuel / assombri / uni), animations (complètes / réduites / aucune), transitions, effets visuels, taille des jaquettes
- bibliothèque : analyse au démarrage, ordre des jeux (dernière utilisation, nom, temps de jeu, date d'ajout), masquer un jeu sans le désinstaller (menu « ⋯ », colonne `hidden`, schéma v7) et liste pour le réafficher
- confidentialité : dossier des données, effacement de l'historique des sessions, remise à zéro des statistiques du Hub (avec confirmation)
- clavier / manette sur les pages : Échap / B pour revenir, ↑ / ↓ pour changer de catégorie

### Phase 3 : Manette, Stockage, Performances, Notifications (12/11/2026)
- molette : au-dessus de la rangée de jeux, elle fait défiler uniquement les jeux (écouteur `wheel` natif non passif) ; ailleurs, elle descend vers le Game Center
- navigation spatiale (`src/lib/spatialNav.ts`) commune au clavier (flèches) et à la manette : toute l'interface est atteignable (barre du haut, rangée, actions, Game Center, pages, menus, panneaux, boîtes de dialogue). Zones prioritaires : dialogue > menu > panneau > page / accueil. On entre dans une barre d'onglets par l'onglet actif, sous la rangée on arrive sur « Jouer », un long contenu défile avant de sauter à l'élément suivant
- manette (`src/hooks/useGamepad.ts`) : A valider, B retour (même chemin qu'Échap), Y favori, X options du jeu, LB / RB onglets de l'écran courant (catégories, sections du Game Center, catégories des Paramètres), Menu Paramètres, Affichage notifications, stick droit défilement
- symboles de boutons (`PadGlyph.tsx`) : Xbox, PlayStation (dessinés en SVG) ou génériques, détectés via `Gamepad.id` (054c = Sony, 045e / XInput = Microsoft), forçables dans Paramètres › Manette ; barre d'aide contextuelle en bas à droite quand la manette est le dernier périphérique utilisé
- catégories : Récents (joués depuis 30 jours), Simulation, Détente, Indé, MMO, Free-to-play, Accès anticipé, et une catégorie par plateforme ; onglets défilants. Les jeux sans fiche Steam (Valorant, Fortnite, Rocket League, Roblox, Minecraft) n'ont pas de genre : ils restent dans Jeux, Récents et leur plateforme
- Stockage : disques (`sysinfo`), espace libre, part occupée par les jeux du Hub, jeux par disque triés par taille
- Performances : processeur (total, par thread, fréquence), mémoire, carte graphique (charge et mémoire vidéo via les compteurs PDH « GPU Engine » / « GPU Adapter Memory », nom et VRAM depuis le registre), jeux en cours (processeur / mémoire), FPS moyens AMD. Températures : compteur « Thermal Zone Information » si présent (absent sur ce PC, donc masqué). Pas de FPS en direct (nécessiterait une injection)
- notifications (table `notifications`, schéma v8) : nouveau jeu détecté, version installée changée, nouvelle annonce / note de patch Steam des favoris et jeux récents (table `news_seen`, la première vérification ne fait que mémoriser), fin de session ≥ 2 min. Cloche avec badge, panneau, tout marquer comme lu, effacer (avec confirmation), réglages par type et bannière

### Correctifs lancement et visuels Microsoft Store (12/11/2026)
- jeux hors Steam qui ne se lançaient pas quand le launcher de leur plateforme était fermé : `open` 5.4 passe par un PowerShell éphémère dont le `Start-Process` abandonne le démarrage du launcher (Epic) tout en renvoyant un succès. Les URI de lancement, liens et dossiers passent désormais par `explorer.exe` (`launcher::shell_open`), `open` en secours. `launch_game` ne bloque plus le thread principal
- Epic : un jeu en cours de mise à jour (manifest déplacé dans `Manifests\Pending`, `bIsIncompleteInstall`) n'est plus considéré comme désinstallé, tant que son exécutable est sur le disque ; sa version installée est conservée jusqu'à la fin de la mise à jour
- jeux Xbox / Microsoft Store absents de Steam : fiche du catalogue public du Store (`msstore.rs`, recherche par famille de paquet tirée de l'URI `shell:AppsFolder\…`) : jaquette (BoxArt), fond (SuperHeroArt), description, éditeur, développeur, date, genres. Schéma v9 : nouvelle recherche pour ces jeux (Minecraft ×2, Roblox)

Plan des phases suivantes :
- Phase 4 : collections (catégories manuelles, utiles pour les jeux sans genre), audio, raccourcis, démarrage avec Windows, « Reprendre votre partie »

Reste à faire en priorité :
- choix manuel du visuel / de la fiche pour les jeux non reconnus (ou source type SteamGridDB / IGDB, clé API à fournir)
- clavier virtuel pour saisir du texte à la manette (recherche, pseudo)

Démarrage avec Windows et accueil animé (12/11/2026) :
- `startup.rs` : inscription dans `HKCU\…\CurrentVersion\Run` (valeur « Gaming Hub », `"<exe>" --autostart`), refusée en version de développement (elle a besoin du serveur Vite). Lancé avec `--autostart`, le Hub n'ouvre que la fenêtre « prompt » (392×172, sans bordure, au-dessus des autres, en bas à droite de la zone de travail) ; la fenêtre principale (`create: false` dans tauri.conf.json, créée par `open_main`) n'apparaît que sur « Oui », « Non » quitte l'application. Préférence `autostartPrompt` (lue par le backend au démarrage) pour ouvrir directement sans question. Bouton « Tester » dans Paramètres › Système
- correctifs après essai de la version installée : « Oui » figeait la fenêtre (écran noir et carré blanc) car créer une fenêtre depuis une commande synchrone bloque sous Windows (WebView2) → `autostart_answer` / `test_autostart_prompt` asynchrones ; fond sombre des fenêtres dès leur création ; une seule instance (`tauri-plugin-single-instance`, une relance ramène la fenêtre existante) ; molette de la rangée qui ne marchait plus depuis l'animation d'accueil (écouteur attaché avant le montage de la rangée → ref callback)
- désinstallation : Paramètres › Système › Désinstaller (confirmation), lance `uninstall.exe` posé par l'installateur NSIS puis ferme le Hub ; à défaut (dev, .msi), ouvre « Applications installées ». Hook NSIS (`src-tauri/windows/hooks.nsh`) qui retire l'entrée « Lancer avec Windows » à la désinstallation ; installateur en français
- `WelcomeIntro.tsx` : avatar, « Bon retour, » et pseudo lettre par lettre, puis l'écran s'efface et la rangée de jeux (montée à ce moment-là) joue sa cascade. Passable par clic, touche ou bouton ; préférence `welcomeIntro`, ignorée si les animations sont désactivées

Plein écran (12/11/2026) : réglage Paramètres › Apparence › Plein écran (préférence `fullscreen`, rétablie au démarrage), F11 pour basculer, réglage resynchronisé si la fenêtre quitte le plein écran autrement (`src/hooks/useFullscreen.ts`, permissions `core:window:allow-set-fullscreen` / `allow-is-fullscreen`).

## Plan d'origine (référence)

### Étape 2 – Intégration de la logique métier
Mettre en place la structure du projet selon l’architecture demandée :
- interface utilisateur
- logique métier
- détection de jeux
- lancement de jeux
- gestion des métadonnées / artworks
- stockage local SQLite
- configuration / paramètres

### Étape 3 – Détection automatique des jeux
Ajouter un système de scan des jeux installés depuis :
- Steam
- Epic Games
- Ubisoft Connect
- EA App
- Xbox / Game Pass
- jeux indépendants

Objectifs :
- identifier correctement les jeux
- éviter les doublons
- récupérer les chemins d’installation
- associer chaque jeu à sa plateforme

### Étape 4 – Métadonnées et artworks
Mettre en place la récupération des infos :
- nom du jeu
- couverture
- artwork panoramique
- description
- genre
- éditeur
- année de sortie

Ajouter :
- cache local
- gestion des images
- source de métadonnées configurable

### Étape 5 – Lancement des jeux
Implémenter le déclenchement des exécutables selon la plateforme :
- Steam
- Epic
- Ubisoft
- EA
- Xbox / Game Pass
- exécutables indépendants

Ajouter :
- validation des chemins
- gestion d’erreurs
- prévention des doubles lancements

### Étape 6 – Bibliothèque + favoris + historique
Créer les modules suivants :
- bibliothèque complète
- jeux récents
- favoris
- filtres catégories
- tri et recherche

### Étape 7 – Préparation à l’export desktop Tauri
Préparer le projet pour passer en application Windows desktop avec Tauri 2 et Rust, en gardant une séparation claire entre :
- UI React
- logique de données
- accès système
- lancer de jeux

## Priorité immédiate
Tester le lancement réel sur chaque plateforme, puis compléter les métadonnées des jeux hors Steam : c'est ce qui manque le plus visuellement (cartes sans jaquette, catégories vides pour ces jeux).

### Version 0.1.2 – Mises à jour des jeux et navigation horizontale (13/11/2026)
- `src-tauri/src/updates.rs` : état des mises à jour lu localement (aucune requête réseau, aucun fichier modifié). Steam : `StateFlags`, `buildid` / `TargetBuildID`, octets téléchargés / installés de `appmanifest_*.acf`. Epic : seulement une mise à jour déjà prise en charge (`Manifests\Pending`, `bIsIncompleteInstall`). Xbox / Store, Ubisoft, EA, Rockstar, jeux manuels : « Vérification indisponible »
- demande au launcher officiel (`request_game_update`) : Steam `steam://open/downloads`, Epic `com.epicgames.launcher://store/library`, Store `ms-windows-store://downloadsandupdates`, Ubisoft `uplay://`, EA / Rockstar via leur exécutable (registre). Une demande par version (10 min), une ouverture de launcher par minute, « Intervention nécessaire » si rien n'a démarré après 20 min. « Terminé » uniquement quand le manifest du launcher le confirme
- table `update_state` (schéma v10) ; notifications `update` dédoublonnées par version (disponible, démarrée, terminée, échouée, fin de vague)
- centre « Mises à jour » (icône dans la barre du haut, badge), filtres, Paramètres › Bibliothèque › Mises à jour (recherche manuelle, au démarrage, périodique, mise à jour automatique globale et par plateforme : Steam seulement)
- navigation : rangées `[data-hscroll]` (catégories, sections du Game Center, filtres) parcourues dans l'ordre du document (corrige les derniers onglets inaccessibles au clavier), élément focalisé / actif centré, molette convertie en défilement horizontal ; rangée de jeux centrée sur le jeu actif en CSS (`container-type` + `cqw`)

### Version 0.1.3 – Lancement Epic et jeu en cours (13/11/2026)
- numéro de version tenu à jour à chaque changement, dans `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` et `package.json` (0.1.0 → 0.1.2 pour les mises à jour et la navigation, 0.1.3 ici)
- correctif : Fortnite (et toute URI de lancement) ouvrait l'Explorateur de fichiers au lieu du jeu. `explorer.exe <uri>` ne transmet plus l'URI à son application sur les Windows 11 récents (build 26300) ; `launcher::shell_open` appelle désormais `ShellExecuteW` (API Windows officielle, `windows-sys`)
- jeu en cours d'exécution : `get_running_games` (processus dans le dossier du jeu, lancé depuis le Hub ou non, rapporteurs de plantage ignorés), relevé toutes les 5 s quand la fenêtre est visible et juste après un lancement. « Jouer » devient « En cours d'exécution » (pastille verte) et un second lancement est refusé

### Version 0.1.4 – Instant Replay intégré (14/11/2026)
Remplace l'Instant Replay d'AMD Adrenalin, sans dépendre de lui. Module `src-tauri/src/replay/`, réglages dans Paramètres › Instant Replay.

Architecture :
- capture : FFmpeg `ddagrab` (Desktop Duplication, images gardées sur le GPU en textures D3D11) → encodeur matériel AMF `h264_amf` / `hevc_amf` (puce VCN) sans copie CPU ; flux MPEG-TS sur la sortie standard de FFmpeg
- tampon circulaire **en mémoire** dans Rust (`ring.rs`) : le flux est rangé par GOP, une image clé par seconde. Rien n'est écrit sur le disque avant une sauvegarde (2 min à 35 Mb/s ≈ 525 Mo de RAM)
- sauvegarde : copie des pointeurs des GOP voulus (début calé sur l'image clé précédente, ≤ 1 s de plus), puis remux `-c copy` vers MP4 par un pipe — aucun réencodage. On attend au plus 400 ms que l'image du moment de l'appui sorte de l'encodeur ; la copie s'arrête avant la dernière image incomplète
- audio (`audio.rs`) : WASAPI en Rust, bouclage de la sortie par défaut + micro facultatif, convertis par Windows en 48 kHz stéréo. Chaque paquet est placé à sa position QPC ; silences et trous complétés. Vidéo et audio partagent la même origine T0 (horloge murale passée à FFmpeg dans `setpts`), donc pas de dérive due au pipe
- chaîne de repli (`ffmpeg.rs::plans`) : AMF zéro copie → redimension GPU (`vpp_amf`, `scale_d3d11` si présents) → copie CPU + AMF → x264 logiciel. Le premier pipeline qui produit une image clé en moins de 10 s est retenu ; le libellé est affiché dans les Paramètres
- déclencheurs (`input.rs`) : raccourci global `RegisterHotKey` (défaut Alt+F10, conflit signalé) et combinaison manette lue par XInput en arrière-plan (défaut View + RB)
- notification (`toast.rs`) : petite fenêtre en haut à droite, `WS_EX_NOACTIVATE` (ne vole jamais le focus du jeu), `WDA_EXCLUDEFROMCAPTURE` (absente des clips suivants)
- démarrage automatique quand un jeu de la bibliothèque tourne (relevé toutes les 3 s), arrêt ~9 s après sa fermeture ; relance automatique si FFmpeg s'arrête (changement de définition…), avec délai croissant
- FFmpeg tué par Windows si le Hub se ferme (objet « job ») ; commandes Tauri asynchrones, aucun travail sur le fil principal
- FFmpeg n'est pas fourni avec l'installeur : bouton « Installer FFmpeg » (build essentials gyan.dev, ~110 Mo, extrait avec `tar.exe` de Windows dans le dossier de données), ou `ffmpeg.exe` dans le PATH

Mesures et vérification :
- chaque clip est chronométré : appui → prise en compte, attente de la dernière image, assemblage, appui → fichier MP4 complet. Affiché dans la notification et dans Paramètres › Instant Replay, journalisé dans `replay-log.jsonl` (dossier de données)
- chaque MP4 est relu en arrière-plan par ffprobe : première image clé, durées audio / vidéo, décalage de début audio / vidéo, cadence réelle

Tests : `cargo test replay` (17 tests : découpage TS, PTS, coupe sur image clé et image complète, plafond mémoire, placement audio, raccourcis, pipelines).

Non vérifié sur la machine : le pipeline complet n'a pas pu être exécuté pendant le développement (lancement de FFmpeg bloqué dans l'environnement de travail). Les options FFmpeg dont la syntaxe n'est pas garantie (`vpp_amf`, `scale_d3d11`) ont un repli automatique. À faire au premier essai : installer FFmpeg depuis les Paramètres, lancer un jeu, faire 3 clips (15 s, 1 min, 2 min) et relever les temps affichés.

Limites connues :
- plein écran exclusif « ancien » (DX9 / certains DX11) : Desktop Duplication peut ne rien voir ; le plein écran fenêtré et la plupart des jeux récents fonctionnent
- manettes PlayStation : seulement via Steam Input ou DS4Windows (XInput)
- capture de l'écran entier (pas d'une fenêtre) ; l'écran se choisit par numéro DXGI

### Version 0.1.5 – Détection des jeux Xbox installés sur un autre disque (14/11/2026)
- correctif : Minecraft for Windows (Bedrock) n'était pas reconnu comme « en cours », donc l'Instant Replay ne démarrait pas. Windows enregistre le jeu dans `C:\Program Files\WindowsApps\…` mais il s'exécute depuis le dossier choisi dans l'app Xbox (ici `D:\…\Minecraft for Windows\Content\Minecraft.Windows.exe`)
- `tracker::Target::matches` : si le processus n'est pas dans le dossier enregistré, le nom de l'exécutable suffit, sauf pour les noms génériques (`game.exe`, `launcher.exe`, `javaw.exe`…). Vaut aussi pour le temps de jeu et l'indicateur « En cours d'exécution »
- vérifié sur la machine pendant une partie : `prints_running_games` renvoie `xbox:Microsoft.MinecraftUWP`

### Version 0.1.6 – Instant Replay : démarrage manuel, HEVC GPU, sauvegarde rapide (14/11/2026)
Premier essai réel (Minecraft, 0.1.5) : 2 clips valides, son synchronisé (-1 ms), mais assemblage de 11,6 s et 14,8 s, un clip de 74 s pour 30 s demandées, 42 i/s, et l'enregistrement démarrait tout seul avec le jeu.

Mesures faites sur la machine (RX 6650 XT, FFmpeg 9.0.2) et corrections :
- **démarrage manuel par défaut** : mode « Manuel » (rien ne tourne tant qu'on ne l'active pas), raccourci Alt+F9 pour démarrer / arrêter (notification), bouton Démarrer / Arrêter dans les Paramètres. Les modes « Pendant les jeux » et « Toujours » restent proposés. Les réglages de la 0.1.4 sont migrés (`revision`)
- **une seule image clé en 74 s** : AMF ignore `-g`. Ajout de `-force_key_frames expr:gte(t,n_forced*1)` et `-forced_idr 1` → une image clé par seconde (vérifié par ffprobe). Les clips ont la durée demandée et le tampon est de nouveau vidé. Garde-fou dans `ring.rs` : un GOP qui dépasse le plafond mémoire est abandonné
- **42 i/s** : `h264_amf` refuse les textures D3D11 BGRA de la capture (« SubmitInput() failed with error 18 », `vpp_amf`, `scale_d3d11` et `hwmap=derive_device=amf` échouent aussi) ; l'app retombait sur la copie CPU (~45 i/s). `hevc_amf` les accepte : 59 i/s en 1440p60 sans copie CPU. **HEVC devient le format par défaut**
- redimensionnement sur le GPU par `gfxcapture` (Windows Graphics Capture, `width` / `height`), vérifié en 1080p ; pipelines `vpp_amf` / `scale_d3d11` retirés
- **assemblage lent** : FFmpeg lit un pipe ~10× plus lentement qu'un fichier sous Windows (20 s de vidéo : 1,6 s par pipe, 0,16 s depuis un fichier, dont 36 ms de travail réel). Le tampon est maintenant écrit dans un fichier temporaire (`replay-<pid>.ts`, dossier de données, supprimé ensuite) puis remuxé

À mesurer au prochain essai : temps « appui → fichier prêt » affiché par le Hub avec ces corrections.

### Version 0.1.7 – Instant Replay : cadence régulière (14/11/2026)
Essai réel 0.1.6 (Minecraft, Alt+F10) : **appui → MP4 prêt en 389 ms** (prise en compte 1 ms, attente de la dernière image 143 ms, assemblage 245 ms ; 11,8 s en 0.1.5). Fichier valide, HEVC, une image clé par seconde, audio -10 ms.

Défaut restant : 45,2 i/s. Analyse ffprobe du clip : 437 intervalles normaux (17 ms) mais 174 doublons (0 ms) et 274 trous (33–67 ms) — la capture reçoit ses images par à-coups quand le jeu occupe le GPU.
- correctif : `-fps_mode cfr -r <fps>` au lieu de `passthrough`. Mesuré jeu lancé, 6 s : `passthrough` 57,2 i/s (27 doublons, 30 trous) ; `cfr` 60,0 i/s, 0 doublon, 0 trou
- `gfxcapture` n'émet une image qu'au changement d'écran (4,5 i/s sur un écran fixe) : `cfr` complète aussi ce cas (redimensionnement 1080p / 720p)
- limite : sous charge GPU maximale, une image manquée est remplacée par la précédente (cadence constante, mais mouvement moins fluide). Limiter les FPS du jeu un peu sous ceux de l'écran (ex. 160 sur un 165 Hz) laisse de la marge à la capture

### Version 0.1.8 – Galerie des clips (14/11/2026)
Page « Clips » (icône pellicule dans la barre du haut, ou Paramètres › Instant Replay › Galerie des clips) qui affiche toutes les vidéos du dossier des clips, y compris celles déposées à la main (anciens enregistrements AMD Adrenalin).
- `src-tauri/src/replay/gallery.rs` : lecture du dossier et de ses sous-dossiers directs (mp4, mkv, mov, webm), nom du jeu déduit du sous-dossier ou du nom de fichier (formats Adrenalin `Jeu_2026.05.10-00.01` et Hub `Jeu 2026-11-14 01-49-25`), rapproché de la bibliothèque (titre, nom de l'exécutable, appid Steam) et d'une petite table de noms de processus (AC2 → Assetto Corsa Competizione, FiveM)
- miniatures et informations (durée, définition, format) calculées par FFmpeg / ffprobe en arrière-plan, en priorité processeur basse, une vidéo à la fois, mises en cache dans `clip-thumbs` (dossier de données) ; mesuré : 0,54 s pour une vidéo de 20 Go en 1440p. La page se met à jour au fil du calcul et après chaque nouveau clip (événement `clips-updated`)
- lecteur intégré (WebView2, protocole asset ouvert à l'exécution sur le dossier des clips seulement) : ←/→ ±5 s, Maj+←/→ vidéo précédente / suivante, Espace pause, Échap ou B ferme la vidéo puis la page. Si la lecture échoue : bouton « Ouvrir dans le lecteur de Windows ». Sur cette machine : 39 vidéos H.264 1440p, 1 HEVC ; extension HEVC de Windows installée
- actions : lecteur Windows, afficher dans l'Explorateur, supprimer (corbeille de Windows, après confirmation). Les commandes refusent tout chemin hors du dossier des clips
- filtres par jeu (nombre de vidéos), total : nombre, taille, durée
- tests : `cargo test gallery` (dates retirées des noms, rapprochement avec la bibliothèque) ; `cargo test -- --ignored --nocapture prints_clip_labels` affiche les noms attribués au vrai dossier

### Version 0.1.9 – Correctif du lecteur de la galerie (14/11/2026)
- le lecteur s'affichait dans la page au lieu de couvrir la fenêtre : il défilait avec la grille, passait sous la barre du haut et ses boutons étaient cachés. Cause : `.page` a une animation d'entrée avec `transform`, ce qui fait d'elle le repère des éléments `position: fixed` qu'elle contient
- le lecteur et la confirmation de suppression sont maintenant rendus par un portail React dans `.shell` (au-dessus de la barre du haut, thème conservé)
- la vidéo est calée en absolu dans son cadre (`object-fit: contain`) : une vidéo 1440p ne peut plus pousser la barre des boutons hors de l'écran
- le focus passe sur la vidéo à l'ouverture (clavier et manette n'agissent plus sur la grille derrière)

### Version 0.1.10 – Gaming Hub Store : interface (étape 2 / 7) (14/11/2026)
Module Store complet côté interface, sur un **catalogue de démonstration** (`src/data/storeDemo.ts`) : titres et visuels Steam réels, mais prix, réductions, notes, offres et historiques **fictifs**. Un badge « Données de démonstration » reste affiché tant que ce catalogue est utilisé. Les API seront branchées aux étapes suivantes sans toucher aux composants.

Intégration (audit) :
- entrée « Store » dans la barre du haut, vue `store` (`settingsSections.ts`) ; navigation spatiale existante réutilisée (`.store__nav` ajouté aux barres d'onglets, rangées `data-hscroll`), pas de système parallèle
- nouveau dans `spatialNav.refineTarget` : un bloc `data-nav-entry="<sélecteur>"` s'ouvre toujours sur son action principale (mise en avant du Store → « Voir le jeu »)
- manette : LB / RB sections, A ouvrir, Y wishlist du jeu focalisé (attribut `data-store-game`), B ferme la fiche puis le Store ; clavier : `/` ou Ctrl+F ouvre la recherche du Store
- Instant Replay, clips, bibliothèque et paramètres non modifiés

Fichiers :
- `src/types/store.ts` : types indépendants des fournisseurs (jeu, prix, offre par édition, historique, requête, wishlist)
- `src/services/storeService.ts` : interface `StoreService`, seule source de données des pages ; implémentation de démo (latence simulée, annulation par `AbortSignal`, wishlist en `localStorage`)
- `src/hooks/useStore.ts` : requêtes avec cache mémoire (5 min, affichage immédiat puis rafraîchissement), annulation des requêtes obsolètes, `useDebounced` (300 ms), `useOnline`, wishlist partagée
- `src/lib/storePresentation.ts` : formatage des prix (`Intl`, devise toujours affichée), recherche approximative (une faute par mot de 4 lettres, deux dès 8, lettres inversées tolérées), filtres et tris, association avec la bibliothèque (`findInLibrary` : identifiant Steam, sinon titre normalisé identique, jamais approximatif)
- `src/components/store/` : `StorePage` (sections gardées montées : filtres, saisie et défilement conservés), `StoreHome` (mise en avant tournante + 8 carrousels, vides masqués), `StoreBrowse` (Découvrir par genre, Promotions, Recherche avec filtres), `StoreWishlist`, `StoreGamePage` (fiche, galerie, comparateur par édition, historique, configuration, avis attribués), `PriceHistory` (escalier, infobulle, vue tableau), `store.css`
- états gérés : squelettes de chargement, aucun résultat, erreur, hors ligne, données en cache ; images en `loading="lazy"` avec repli dégradé + initiales ; pagination par lots de 24

Vérifié : `npm run build` et `npm run lint` sans erreur ; rendu contrôlé par captures (Edge headless, 1920×1080) ; navigation clavier testée (entrée dans la mise en avant, carrousels, ouverture d'une fiche, retour sur la carte d'origine, recherche « eldn rign » → Elden Ring).

Prochaines étapes (plan d'intégration) :
- étape 3 – backend `src-tauri/src/store/` (`providers/catalog.rs`, `providers/prices.rs`, `search.rs`, `details.rs`, `deals.rs`, `wishlist.rs`, `cache.rs`) ; tables `store_games`, `store_offers`, `wishlist`, `price_alerts`, `store_cache` via `migrate` de `db.rs` (schéma v11) ; `storeService` passe sur `invoke` en mode desktop, la démo reste pour `npm run dev`
- étape 4 – catalogue : API Steam Store (`appdetails`, `storesearch`, listes featured / specials, `cc=fr&l=french`)
- étape 5 – prix : IsThereAnyDeal (clé API côté Rust uniquement, hors dépôt) et/ou CheapShark, à valider selon leurs conditions d'utilisation ; éditions jamais mélangées, aucune offre non vérifiée affichée
- étape 6 – alertes de prix : vérification périodique dans le backend (respect des limites de fréquence), notifications via la table `notifications` existante
- étape 7 – tests Rust, puis version 0.2.0

### Version 0.1.11 – Store : backend Rust et catalogue Steam (étapes 3 et 4 / 7) (14/11/2026)
Dans l'application, le Store affiche maintenant de **vraies données Steam** (France, euros, français). Le badge « Données de démonstration » disparaît ; la démo reste utilisée par `npm run dev` dans le navigateur.

Backend `src-tauri/src/store/` :
- `model.rs` : types normalisés, miroir de `src/types/store.ts`
- `providers/steam.rs` : API JSON publiques du Steam Store, sans clé ni analyse de pages web — `featuredcategories` / `featured` (offres, nouveautés, meilleures ventes, prochaines sorties, à la une), `storesearch`, `appdetails` (fiche, éditions, configuration, Metacritic, recommandations) et `appdetails?filters=price_overview` (prix de 50 jeux en une requête)
- `catalog.rs` : catalogue local (tous les jeux vus dans les listes, recherches et fiches), filtres, tris et recherche approximative portés en Rust
- `cache.rs` : cache des réponses avec date d'expiration ; une entrée expirée sert de repli hors ligne (signalé à l'écran)
- `wishlist.rs` : wishlist et prix cibles en base
- commandes `store_home`, `store_facets`, `store_search`, `store_details`, `store_games`, `store_wishlist(_add/_remove/_set_target)`, toutes hors du fil principal ; le verrou de la base n'est jamais tenu pendant un appel réseau

SQLite, schéma v11 (aucune table existante modifiée) : `store_games`, `store_offers` (clé boutique + édition), `wishlist`, `price_alerts`, `store_cache`.

Règles appliquées :
- DLC, bandes-son et matériel (Steam Deck, Steam Frame…) écartés grâce au type de la fiche, lue avant affichage (5 requêtes en parallèle)
- jamais de prix inventé : un jeu « à 0 € » des listes reste sans prix tant que sa fiche ne dit pas qu'il est gratuit ; le prix d'origine des éditions n'est pas reconstitué
- éditions séparées : Standard (`price_overview`) et autres éditions de la fiche (`package_groups`), chacune avec son lien
- une offre qui n'est plus en vente est supprimée à la mise à jour suivante
- bandes-annonces non affichées : Steam ne fournit plus que des flux HLS / DASH, que WebView2 ne lit pas directement
- avis : note Metacritic et nombre de recommandations Steam, avec leur source (le point d'accès des avis Steam ne répond pas)
- fiches complétées en arrière-plan à 1 fiche / 1,6 s (limite Steam ≈ 200 / 5 min) ; listes 30 min, fiches 12 h, recherches 1 h, prix de la wishlist 1 h
- la wishlist gardée par le navigateur dans la version 0.1.10 est reprise une fois dans la base

Interface : nouveaux champs `headerUrl` (repli des visuels : grand visuel → capture 1920×1080 → bandeau officiel), note sans score (`score: null`), configuration en paires ordonnées.

Mesures (base vide, connexion réelle) : premier accueil 4,3 s (≈ 60 fiches lues), puis 0,4 s depuis le cache. Recherche « eldn rign » → ELDEN RING.

Tests : `cargo test store` (dates françaises, éditions, configuration, prix jamais inventés, recherche approximative, filtres, fusion liste / fiche, remplacement des offres, wishlist) ; `cargo test -- --ignored --nocapture prints_live_store` fait le parcours complet sur le vrai Steam.

Reste : étape 5 (comparateur multi-boutiques et historique via IsThereAnyDeal ; clé déjà en place dans `%APPDATA%\com.gaminghub.launcher\itad-key.txt`, vérifiée), étape 6 (alertes de prix et notifications), étape 7 (finition, 0.2.0).

### Version 0.1.12 – Store : comparateur de prix multi-boutiques (étape 5 / 7) (14/11/2026)
Prix de toutes les boutiques autorisées suivies par **IsThereAnyDeal** (API officielle v2, France, euros), en plus de Steam.

- `src-tauri/src/store/providers/itad.rs` : correspondance Steam ↔ ITAD par lots (`/lookup/id/shop/61/v1`, `/lookup/shop/61/id/v1`), offres actuelles (`/games/prices/v3`), plus bas historique avec boutique et date (`/games/historylow/v1`), historique (`/games/history/v2`), promotions populaires (`/deals/v2?sort=-trending`, jeux seulement, sans contenu adulte)
- clé API lue côté Rust uniquement : `%APPDATA%\com.gaminghub.launcher\itad-key.txt` ou variable `GAMINGHUB_ITAD_KEY`, relue à chaque usage ; jamais envoyée à l'interface, jamais dans une URL journalisée (les erreurs ne citent que le code de réponse). Sans clé : prix Steam seuls, rien ne casse
- `src-tauri/src/store/prices.rs` : actualisation des offres (1 h), résumé « meilleur prix » (édition Standard uniquement), historique du meilleur prix sur 12 mois (12 h), promotions du moment (1 h), prix courants groupés pour la wishlist (Steam par lot puis toutes boutiques)
- historique : ITAD ne renvoie que les changements de prix ; on demande 2 ans d'événements et on les rejoue boutique par boutique pour connaître l'état au début de la fenêtre de 12 mois, puis on garde le meilleur prix de chaque jour (`itad::best_price_series`, testé)
- l'offre Steam vient toujours de l'API Steam (celle d'ITAD est écartée, pas de doublon) ; les autres éditions (Deluxe…) restent celles de la fiche Steam, séparées
- un prix moins cher d'une autre boutique, vérifié depuis moins de 6 h, n'est pas écrasé par un prix Steam plus élevé venu d'une liste ; au-delà, le prix le plus récent l'emporte (`catalog::prefer_price`, testé)
- accueil : « Meilleures promotions » vient d'ITAD (toutes boutiques, ordre de popularité) ; page Promotions : ~150 promotions toutes boutiques ajoutées au catalogue quand le jeu existe sur Steam
- interface : attribution des sources sous le comparateur et l'historique (liens Steam / IsThereAnyDeal), liste d'offres repliée au-delà de 6 par édition, jeu offert (−100 %) affiché « Gratuit » et non « 0,00 € »

Vérifié sur la vraie API (ELDEN RING, base en mémoire) : 14 boutiques pour l'édition Standard + 2 éditions Steam séparées, meilleur prix 52,61 € (WinGameStore) = prix affiché, plus bas historique 27,99 € (GameBillet, 03/01/2024), 9 points d'historique, fiche complète en 0,76 s ; 182 jeux en promotion dans le catalogue.

Tests : 78 (`cargo test`), dont rejeu de l'historique, analyse des offres, choix de la meilleure offre sans mélanger les éditions, priorité des prix ; `cargo test -- --ignored --nocapture prints_live_store` pour le parcours réel.

Reste : étape 6 (alertes de prix : vérification périodique et notifications), étape 7 (finition, 0.2.0).

### Version 0.2.0 – Gaming Hub Store (étape 7 / 7, finition) (14/11/2026)
Le Store est livré : découverte (accueil, Découvrir, Promotions, Recherche), fiches complètes, comparateur multi-boutiques, historique des prix et wishlist avec prix cibles, sur données réelles (Steam + IsThereAnyDeal) dans l'application et sur données de démonstration dans le navigateur.

**Étape 6 (alertes de prix) reportée à la demande** : aucune vérification périodique ni notification. Les prix de la wishlist sont actualisés à chaque visite (au plus une fois par heure) et la wishlist signale les jeux dont le prix cible est atteint (badge, filtre, compteur). Les textes qui promettaient une notification ont été corrigés (« la wishlist signale… », « Retirer le prix cible », badge « Cible : … »). Ce qui est prêt pour plus tard : table `price_alerts` (colonnes `last_price`, `alerted_price`, `alerted_at`), `prices::refresh_current` (prix groupés Steam puis toutes boutiques), table `notifications` existante.

Finition :
- correctif `useStoreRequest` : après un « Réessayer », toutes les requêtes suivantes ignoraient le cache ; le rechargement forcé ne vaut plus que pour la clé concernée
- vérifications : `npm run build`, `npm run lint` (0 avertissement), `cargo test` (78 tests, 0 échec), `cargo clippy` (0 avertissement sur tout le projet) ; rendu contrôlé par captures (fiche, comparateur, historique, wishlist)
- non-régression : aucune table existante modifiée (schéma v11 n'ajoute que les tables du Store), Instant Replay, clips, bibliothèque, paramètres et navigation spatiale inchangés (seuls ajouts : `.store__nav` dans les barres d'onglets et la règle `data-nav-entry`)

Limites connues :
- catalogue limité aux jeux présents sur Steam (les exclusivités Epic, par exemple, n'ont pas de fiche) ; les promotions d'IsThereAnyDeal sans équivalent Steam sont ignorées
- pas de bande-annonce (Steam ne fournit plus que des flux HLS / DASH) ; pas d'avis Steam détaillés (point d'accès muet), seulement Metacritic et le nombre de recommandations
- premier chargement de l'accueil ≈ 4–5 s sur base vide (lecture des fiches pour écarter DLC et matériel), puis cache
- à tester par l'utilisateur dans l'application installée (`npm run app:build`) : le parcours complet a été vérifié par test d'intégration réel, pas dans la fenêtre de l'application

### Version 0.2.1 – Clavier virtuel manette et jeux connus dans le Store (14/11/2026)

**Clavier virtuel** (`src/components/VirtualKeyboard.tsx`, `src/lib/textFields.ts`) :
- A sur n'importe quel champ de texte (recherche de l'accueil et du Store, pseudo, description, prix min / max, prix cible) ouvre le clavier ; il écrit dans le vrai champ (événement `input` natif), donc la page réagit comme à une frappe (recherche différée, filtres)
- dispositions : AZERTY + chiffres, accents (é è ê à ç œ « » …), symboles ; pavé numérique pour les champs `inputMode="decimal"` (prix)
- manette : A touche, X effacer, Y espace, LB / RB curseur, LT majuscule (deux appuis : verrouillage), Menu valider (= Entrée dans le champ), B fermer ; barre d'aide dédiée
- navigation spatiale existante : `.vkeyboard` devient la zone prioritaire de `navRoots` ; à l'ouverture le focus va sur « a » (« 5 » sur le pavé), à la fermeture il revient au champ ; le clavier se referme si la page change
- clavier physique pendant l'ouverture : la frappe va dans le champ (les raccourcis comme `/` ne se déclenchent pas)
- vérifié avec une manette Xbox simulée (Edge headless) : Store › Recherche, A, saisie « eld » par déplacements, LT, X, Menu → recherche lancée, focus sur Elden Ring ; B referme et rend le focus au champ

**Store : jeux connus du moment** (`providers/steam.rs`) — nouveaux services publics du Steam Store (sans clé, ceux qu'utilise le site Steam lui-même) :
- `IStoreQueryService/Query` trié par popularité : jeux sortis les plus en vue (« Tendances du moment » : Call of Duty: Modern Warfare 4, EA FC 27, AION 2, Football Manager 27…) et jeux à venir (« Les plus attendus » : Fable, METRO 2039, FINAL FANTASY VII REVELATION, Tomb Raider…)
- « Sorties récentes à ne pas manquer » : les populaires sortis depuis moins de 120 jours (sans répéter ceux déjà visibles dans les tendances)
- `IStoreTopSellersService/GetWeeklyTopSellers` : « Meilleures ventes » de la semaine en France
- `ISteamChartsService/GetMostPlayedGames` + `IStoreBrowseService/GetItems` : « Les plus joués » (pic de joueurs)
- ces services donnent le type (jeu / DLC / matériel : seuls les jeux sont gardés, sans lire la fiche), le prix en France (vérifié en euros, sinon pas de prix), la date exacte (une date vague « 2027 » n'est pas affichée) et les **visuels exacts** (jaquette `library_capsule`, grand visuel `library_hero`) : fini les jaquettes manquantes des jeux récents ; une adresse exacte n'est plus remplacée par une adresse reconstituée (`catalog::keep_exact_art`)
- mise en avant : meilleures ventes, tendances et jeux attendus entrelacés (PUBG, AION 2, Dawn of War IV, CoD MW4, FF VII Revelation, Phantom Blade Zero)
- les anciennes listes « à la une » / « nouveautés » de Steam (surtout de petits jeux) sont retirées ; les offres Steam restent le repli des promotions sans IsThereAnyDeal
- accueil depuis le cache en 10 ms (plus de lecture de fiches pour filtrer DLC et matériel)

Tests : 81 (`cargo test`), dont analyse des éléments du Store (matériel et DLC écartés, devise vérifiée, date vague ignorée, visuels exacts), entrelacement de la mise en avant.

### Version 0.2.2 – Retour haptique de la manette (14/11/2026)
Petites vibrations dans l'interface quand on navigue à la manette, désactivables et réglables dans **Paramètres › Manette › Vibrations** (activées par défaut, intensité « Moyenne »).

- `src-tauri/src/haptics.rs` : commande `pad_rumble` → `XInputSetState` sur les 4 emplacements XInput (manettes Xbox ; PlayStation via Steam Input ou DS4Windows), arrêt programmé après la durée (≤ 400 ms) ; une impulsion remplace la précédente (compteur de génération : l'arrêt d'une ancienne ne coupe pas la nouvelle). Hors application (`npm run dev`) : API Gamepad `vibrationActuator.playEffect('dual-rumble')`
- `src/lib/haptics.ts` : une impulsion par événement — déplacement (petit « tic », moteur aigu), bord atteint (petite secousse, moteur grave), validation / action (A, Y, X), retour (B), changement d'onglet (LB / RB, Menu, Affichage) ; 35 ms minimum entre deux impulsions
- la navigation renvoie désormais son issue (`move`, `scroll`, `edge`) : pas de vibration quand le contenu défile, et une seule secousse quand on reste appuyé contre un bord (pas une par répétition du stick)
- réglages : interrupteur, 5 intensités (très légère ×0,3 → maximale ×1) avec aperçu immédiat à chaque changement, bouton « Tester » (validation puis bord)
- vérifié avec une manette Xbox simulée dont le moteur enregistre chaque impulsion : déplacement 0 / 22 % / 24 ms, bord 39 / 11 % / 70 ms une seule fois sur 10 répétitions puis de nouveau après une pause, A 24 / 39 % / 45 ms, RB et Menu 8 / 32 % / 32 ms, aperçus « Maximale » 35 / 55 % et « Très légère » 11 / 17 %, aucune impulsion une fois désactivé

À vérifier avec une vraie manette dans l'application : le ressenti des intensités (les valeurs se règlent dans `PULSES`, `src/lib/haptics.ts`).

### Version 0.2.3 – Retour haptique : correctif et diagnostic (14/11/2026)
Premier essai : aucune vibration sur la manette Xbox ni sur la DualSense (PS5). Constats sur la machine : les deux manettes sont appairées en **Bluetooth** (« Xbox Wireless Controller » BLE, « DualSense Wireless Controller ») ; au moment du diagnostic, aucun emplacement XInput n'était connecté (code 1167). Une DualSense en Bluetooth n'est pas une manette XInput (sauf via DS4Windows / Steam Input, dont le pilote ViGEm est installé ici) : la commande XInput ne pouvait pas l'atteindre, et l'échec n'était signalé nulle part.
- `pad_rumble` renvoie les emplacements XInput qui ont reçu la vibration ; s'il n'y en a aucun, l'interface passe par l'API Gamepad du moteur web (`vibrationActuator.playEffect('dual-rumble')`, essayée sur chaque manette connectée), qui pilote aussi certaines manettes Sony directement
- Paramètres › Manette › Tester affiche le résultat : « manette XInput n° … », « envoyée à <nom de la manette> par le moteur de l'application », ou la raison de l'échec (manette éteinte, DualSense sans DS4Windows / Steam Input)
- diagnostic machine : `cargo test --manifest-path src-tauri/Cargo.toml -- --ignored --nocapture xinput_diagnostic` liste les 4 emplacements XInput et fait vibrer 1 s ceux qui sont branchés

### Version 0.2.4 – Vibrations de la manette PS5 (DualSense) en direct (14/11/2026)
Précision de l'utilisateur : les deux manettes sont **branchées par câble**. Constat sur la machine : la DualSense est bien présente en USB (`VID_054C&PID_0CE6`, interface HID `MI_03`), mais ce n'est pas une manette XInput ; aucune manette Xbox n'apparaissait en USB au moment du test (aucun périphérique `VID_045E`, aucun emplacement XInput connecté : câble de charge seule, ou manette débranchée à ce moment-là).
- `src-tauri/src/haptics/dualsense.rs` : vibrations de la DualSense (et DualSense Edge) par HID, sans DS4Windows ni Steam Input — recherche des interfaces HID (SetupAPI), ouverture de celle qui accepte des rapports de sortie, rapport USB `0x02` ou Bluetooth `0x31` (+ CRC32), drapeaux de « vibration compatible » des anciens et des récents micrologiciels (format du pilote Linux `hid-playstation`) ; voyants et barre lumineuse non modifiés ; poignées gardées ouvertes, nouvelle recherche au plus toutes les 2 s, réouverture si la manette est débranchée
- `pad_rumble` agit à la fois sur les manettes XInput et les DualSense, et renvoie lesquelles ont reçu l'impulsion ; « Tester » l'affiche (« manette Xbox (XInput n° 1) », « manette DualSense (PS5) »)
- fonctions de `windows-sys` déjà utilisé (modules SetupAPI, HID, fichiers, E/S activés) : aucune nouvelle dépendance
- vérifié sur la machine : DualSense USB trouvée et ouverte (rapport de sortie de 48 octets), commande de vibration acceptée (`cargo test -- --ignored --nocapture dualsense_diagnostic`) ; tests de la mise en forme des rapports USB / Bluetooth et du CRC32

### Version 0.2.5 – Game Performance Analyzer (14/11/2026)
Nouvelle page **Performances** (icône jauge de la barre du haut, onglet « Performances » de la fiche de chaque jeu, Paramètres › Performances) : chaque jeu lancé depuis le Hub est mesuré pendant la partie, puis un rapport, un diagnostic et des recommandations graphiques sont générés à sa fermeture. Les six phases du cahier des charges sont en place ; tout reste sur le PC.

**Architecture** (`src-tauri/src/perf/`, moteur indépendant de l'interface)
- `mod.rs` : une analyse à la fois, dans son propre fil. Démarrée par `launch_game` (si « Analyse automatique » est activée) ou à la main (`perf_start` / `perf_stop`) ; attend le processus du jeu (même reconnaissance que `tracker`), un relevé par seconde (processus relevés une seconde sur deux), clôture ≈ 8 s après la disparition du jeu. Rien ne tourne quand aucun jeu n'est analysé ; PresentMon est rattaché à l'objet « job » du Hub (tué si le Hub se ferme). Événements `perf-state`, `perf-tick`, `perf-session-ended`
- `presentmon.rs` + `frames.rs` : images par PresentMon (application console officielle d'Intel, ETW, aucune injection), CSV lu sur la sortie standard, colonnes repérées par leur nom (formats 1.x et 2.x). Chaîne d'échange principale seule, images hors focus et pauses > 10 s exclues des statistiques. PresentMon n'est **pas** embarqué : téléchargé depuis GitHub sur demande (Configuration PC). Windows réserve ETW au groupe « Utilisateurs du journal de performances » : bouton d'autorisation (UAC), sinon la session continue sans FPS et le dit
- `adlx.rs` : AMD ADLX par appels directs à `amdadlx64.dll` (tables de fonctions C, positions tirées des en-têtes du SDK) : charge, température, point chaud, fréquence, puissance, VRAM. Sans ADLX : compteurs PDH de Windows (charge, VRAM) et le reste à `None`
- `hardware.rs` : profil détecté, jamais codé en dur (processeur, carte de l'écran principal et pilote, RAM et sa fréquence par WMI, écran), enregistré dans `settings` (`hardware_profile`) et actualisable
- `analysis.rs` : FPS moyens / min / max, 1 % et 0,1 % low, événements (chute de FPS, saccades, micro-freeze ≥ 100 ms, freeze ≥ 500 ms, freezes répétés, temps d'image irrégulier, saturation GPU / CPU / un cœur, VRAM ≥ 92 %, RAM ≥ 90 %, température, baisse de fréquence GPU), chacun avec heure, durée, gravité, mesures de l'instant, ce qui est **mesuré** (`detected`) et, séparément, une **hypothèse** quand les mesures en suggèrent une. Note de fluidité sur 100 (absente sans images mesurées), facteur limitant
- `advisor.rs` : recommandations selon le facteur limitant et le matériel (jamais « tout au minimum » : planchers par réglage, textures conservées si la VRAM a de la marge). Fichier modifié seulement pour les jeux Unreal Engine (`[ScalabilityGroups]` de `GameUserSettings.ini`), sur validation, jeu fermé, après copie dans `perf-backups/` ; « Restaurer » remet la copie. Les autres jeux : instructions à appliquer dans le jeu
- `store.rs` : tables `perf_sessions` (résumé en colonnes, rapport et courbes en JSON) et `perf_optimizations` (schéma 12)

**Interface** (`src/components/perf/`, `src/types/perf.ts`, `src/services/perfService.ts`, `src/hooks/usePerf.ts`)
- cinq sections (LB / RB) : Performance Live, Rapports, Optimisations, Historique (évolution, comparaison de deux sessions, effet de la dernière optimisation, jeux à problèmes), Configuration PC
- graphiques SVG maison, un axe par graphique, curseur partagé, marqueurs d'événements ; couleurs de séries validées (daltonisme) pour les deux thèmes
- mode démo (navigateur) : aucune donnée simulée, la page le dit
- nouvelle préférence `perfAuto`, notification `performance` (« Rapports de performance »)

**Au passage** : la carte graphique affichée était parfois une ancienne carte restée dans le registre (RX 7600 au lieu de la RX 6650 XT sur cette machine) ; `system.rs` et le profil choisissent désormais la carte de l'écran principal.

**Vérifié** : 103 tests (`cargo test`), dont lecture des CSV PresentMon 1.x / 2.x, statistiques d'images, détection des événements sur sessions synthétiques, recommandations, réécriture du fichier Unreal, stockage. Sur la machine : `cargo test -- --ignored --nocapture adlx_live` (RX 6650 XT : charge, 47 °C, 21 W, VRAM) et `hardware_live` (5800X, 32 Go DDR4 3600, 2560 × 1440 à 165 Hz).

**Non vérifié** : PresentMon n'a pas pu être exécuté pendant le développement et le compte n'est pas dans le groupe requis : la capture réelle des images, la boucle de session sur un vrai jeu et le rendu des écrans avec des données restent à valider en jouant. Limites connues : température du processeur indisponible sans pilote noyau (jamais estimée) ; réglage actuel du jeu connu uniquement pour les jeux Unreal ; certains jeux Unreal ignorent ou réécrivent `GameUserSettings.ini`.

### Version 0.2.6 – Note de fluidité plus juste, temps de jeu corrigeable (15/11/2026)
Retour de l'utilisateur : Fortnite, qui tourne autour de 300 FPS, obtenait 32/100 ; et les temps de jeu Epic affichés étaient loin du réel (83 h 49 pour Fortnite, 133 h 19 pour Rocket League).

**Note de fluidité** — trois causes, constatées sur la session Fortnite enregistrée :
- l'entrée en partie (≈ 5 s quasi figées) comptait comme une dizaine de freezes. `FrameStats` attend désormais 6 s avant de compter chaque seconde et écarte les **chargements** : sur 3 s, plus de la moitié du temps passée figée en au moins deux images longues (un freeze isolé, même long, reste un freeze), plus 2 s de marge de chaque côté. Le rapport l'indique (« Chargements écartés »)
- PresentMon livre les images **par paquets** : une seconde en reçoit deux fois trop, la suivante aucune. Les FPS de chaque seconde sont maintenant calculés d'après la durée des images, plus d'après leur nombre (fausses chutes de FPS supprimées)
- la note comparait le 1 % low à la moyenne : à 257 FPS de moyenne, un 1 % low à 54 coûtait 24 points. Elle juge maintenant des valeurs **absolues** (moyenne et 1 % low sous 60, freezes, chutes) ; une chute de FPS ne compte que si elle descend sous la fréquence de l'écran
- les rapports déjà enregistrés sont mis à jour au démarrage (`perf_score_version`), accrocs situés dans un chargement retirés d'après les courbes : Fortnite 35 → 79, Assetto Corsa EVO 20 → 30 (le 1 % low d'origine, lui, ne peut pas être recalculé)

**Temps de jeu** : Epic Games ne garde pas le temps de jeu sur le PC (vérifié : il l'affiche depuis ses serveurs ; le cache du launcher ne contient que le code de la page). Le Hub n'en voyait que la part mesurée par AMD Software (18 h 28 pour Fortnite) ou par lui-même. Nouveau : **Game Center › Activité › Corriger le temps de jeu** (heures, minutes ; utilisable au clavier virtuel). La valeur saisie sert de point de départ, puis le temps mesuré ensuite par le Hub, AMD Software ou la plateforme s'y ajoute (`manual_minutes` et points de référence, schéma 13) ; « Revenir au calcul automatique » annule. Le temps est affiché à la minute près (« 83 h 49 »).

Vérifié : 107 tests, dont chargement écarté mais freeze isolé conservé, jeu à 300 FPS noté ≥ 95, temps corrigé qui continue de s'incrémenter (et survit à la remise à zéro des statistiques). Aperçu des nouvelles notes calculé sur une copie de la base (`cargo test --lib preview_rescore -- --ignored --nocapture`).

### Version 0.2.7 – Vibrations plus fortes, Mods et outils (15/11/2026)
**Vibrations** (`src/lib/haptics.ts`) : impulsions plus fortes et plus longues (déplacement 40 ms au lieu de 24, bord 100 ms, validation 65 ms), échelle d'intensité relevée (« Moyenne » ×0,8 au lieu de ×0,7) et plancher moteur : toute impulsion non nulle part de 22 % de puissance, en dessous un moteur de manette démarre à peine.

**Mods et outils** — nouvelle page (icône pièce de puzzle de la barre du haut, LB / RB entre les outils), et raccourci « Ouvrir … / Gérer les mods » sur la fiche des jeux concernés. `src-tauri/src/mods.rs`, `src/components/mods/`.
- détection sur le PC, sans chemin codé en dur : Content Manager par le lien `acmanager://` inscrit dans le registre ; BeamMP dans `%APPDATA%\BeamMP-Launcher` ; FiveM dans `%LOCALAPPDATA%\FiveM`, avec le dossier de GTA V lu dans `CitizenFX.ini` ; jeux rapprochés de la bibliothèque (Assetto Corsa, BeamNG.drive ; GTA V Legacy si présent)
- **« Lancer avec … »** : le bouton Jouer d'Assetto Corsa ouvre Content Manager, celui de BeamNG.drive ouvre BeamMP (préférence `launchVia`, par jeu) ; temps de jeu et analyse des performances suivent toujours le processus du jeu
- **Content Manager** : voitures et circuits installés (396 voitures dont 216 mods, 32 circuits dont 11 mods sur cette machine), filtre Mods / Officiels / Tout, recherche par nom, marque, pays ou auteur, configurations des circuits, dossier de chaque élément. Officiel = préfixe `ks_` ou liste des contenus Kunos d'origine ; fichiers `ui_*.json` mal formés lus de façon tolérante. Installation et suppression restent dans Content Manager
- **BeamMP / BeamNG.drive** : mods du jeu lus dans `mods/db.json` (nom, origine — manuel, dépôt, serveur BeamMP —, type, taille, date) ; activation / désactivation écrite dans ce fichier, jeu fermé obligatoire, copie `db.json.gaminghub-backup` avant chaque écriture, prise en compte au lancement suivant ; mods de serveurs BeamMP non modifiables (gérés par BeamMP), nombre en cache
- **FiveM** : serveurs enregistrés (préférence `fivemServers`) et « Rejoindre » direct (`FiveM.exe +connect`, adresse vérifiée : `ip:port`, nom d'hôte ou `cfx.re/join/…`, rien qui puisse passer pour une option) ; build et dossier de GTA V utilisés ; « Vider le cache » (cache, server-cache, server-cache-priv) après confirmation, FiveM fermé

Vérifié : 111 tests, dont lecture des lignes de commande du registre, des `ui_*.json` mal formés, de `db.json` et bascule d'un mod (refusée pour un mod de serveur), validation des adresses FiveM. Sur la machine : `cargo test --lib mods_live -- --ignored --nocapture` détecte les trois outils et le contenu. Non vérifié en conditions réelles : ressenti des nouvelles vibrations, prise en compte par BeamNG.drive d'un mod désactivé depuis le Hub (le fichier ne contient aujourd'hui que BeamMP), connexion FiveM par `+connect`.

### Version 0.2.8 – Rangée de l'accueil triée par dernier lancement (15/11/2026)
L'ordre « Dernière utilisation » (`src/App.tsx`, `SORTERS.recent`) trie désormais lui-même par `lastPlayed` décroissant (jamais lancés à la fin, puis par nom) au lieu de dépendre de l'ordre renvoyé par la base : le jeu qu'on vient de lancer passe en tête de la rangée, et la sélection le suit. Ce tri s'applique quand Paramètres → « Ordre des jeux » vaut « Dernière utilisation » (la valeur par défaut).

### Version 0.2.9 – Accueil remis sur « Dernière utilisation » (15/11/2026)
La préférence d'ordre de la rangée est renommée `sort` → `homeOrder` (`src/settings/types.ts`) : l'ancienne valeur enregistrée (« Date d'ajout » sur cette machine) est ignorée et l'accueil repart sur « Dernière utilisation ». Le dernier jeu lancé passe donc en tête. Le choix reste modifiable dans Paramètres → Affichage → Ordre des jeux.

### Version 0.2.10 – Personnalisation avancée et Dynamic Game Atmosphere (17/11/2026)
Gaming Hub devient un environnement personnalisable : profil enrichi, thèmes, fonds d'écran, ambiance visuelle et sonore propre à chaque jeu, sons d'interface, presets. Tout est construit sur l'existant (store de paramètres, `Backdrop`, `ConfirmDialog`, contrôles, navigation spatiale) : aucune fonctionnalité retirée.

**Architecture**
- `src/settings/` : le store centralisé gère maintenant 5 clés persistées (liste blanche Rust `SETTING_KEYS`) : `preferences`, `profile`, `atmospheres` (réglages par jeu), `presets`, `palettes` (cache des couleurs extraites). Nouveaux champs ajoutés « à plat » (la fusion existante complète les anciennes sauvegardes) ; `backdrop: 'dimmed'` migre vers « visuel du jeu » avec luminosité 50 %. Export / import JSON, réinitialisation de la personnalisation seule
- `src/customization/` : `themes.ts` (7 thèmes, variables CSS du shell, remplace `shellAppearance` d'`App.tsx`), `wallpapers.ts` (12 fonds générés en CSS, 4 catégories, 5 animés), `palette.ts` (extraction des couleurs dominantes), `atmosphere.ts` (fond, couleurs et son du jeu sélectionné), `avatars.ts`, `viewTransition.ts`
- `src/audio/` : `engine.ts` (un seul `AudioContext`, bus effets / musique, réverbération partagée, limiteur, déblocage au premier geste), `sfx.ts` (14 sons × 5 packs, synthétisés puis pré-rendus en tampons ; priorités, écart minimal par son, 4 voix max), `music.ts` (8 ambiances originales générées en temps réel, fondu enchaîné de 2,5 s, fichiers importés via `<audio>`), `useAudio.ts` (chef d'orchestre et sons par délégation : un seul écouteur de clic et de focus pour toute l'interface)
- `src-tauri/src/customization.rs` : `import_media` / `list_media` / `delete_media` (fonds et musiques copiés dans `%APPDATA%\com.gaminghub.launcher\wallpapers|audio`, ajoutés au scope asset), `read_image_bytes` (octets d'une image https ou locale autorisée, pour l'analyse des couleurs sans restriction d'origine), `export_config` / `import_config` (.json uniquement), `quit_app` (`AppHandle::exit`). Permission `core:window:allow-minimize`
- CSS : rayons, flous, opacité des panneaux et couleur de sélection des feuilles existantes passent par des variables (`--radius-scale`, `--pill`, `--blur-scale`, `--panel-alpha`, `--select`, `--button`) ; nouvelles règles dans `src/components/custom/custom.css`. `--accent`, `--select`, `--glow-1/2`, `--bg` déclarées avec `@property` : les couleurs glissent d'un jeu à l'autre

**Fonctionnalités**
- Paramètres réorganisés : Profil, Apparence, Fonds d'écran, Dynamic Game Atmosphere, Audio et sons, Animations, Presets, puis les sections existantes (« Système » devient « Préférences générales »)
- Profil : 8 avatars prédéfinis, photo importée, statut personnalisé (+ suggestions), couleur du profil (anneau, bannière). Page Profil : jeux installés, jeux dans la bibliothèque (masqués compris), heures jouées, dernier jeu lancé, clips enregistrés, favoris. **Quitter Gaming Hub** (Profil et Paramètres › Profil) : confirmation Annuler / Réduire / Quitter, son de fermeture, fermeture native Tauri
- Apparence : 7 thèmes avec aperçu dessiné (Dark Gaming, PlayStation Inspired, Midnight Blue, Cyberpunk, AMOLED Black, Light Mode, Custom), couleurs principale / sélection / boutons, opacité des panneaux, verre, flou, arrondi, style de navigation (souligné, pastille, minimal), aperçu en direct ; changement de thème en fondu (View Transitions)
- Fonds d'écran : source (jeu sélectionné, fond global, uni), bibliothèque de presets, import image / GIF / vidéo MP4-WEBM, liste et suppression des fonds importés, flou, luminosité, opacité, dégradé de lisibilité, fonds animés et profondeur
- Dynamic Game Atmosphere : le fond change dès la sélection d'une jaquette (fondu + léger glissement dans le sens du déplacement, lent mouvement de caméra) ; accent, contours, lueurs et dégradés tirés du visuel (image réduite à 64×36, familles de teintes pondérées par saturation, mise en cache mémoire + SQLite, analyse différée de 180 ms et une à la fois) ; ambiance sonore déduite du jeu (titre, genres : course → électro automobile, horreur → sombre, Red Dead → western, God of War → nordique, Minecraft → calme…) et changée après 0,9 s de sélection stable. Interrupteur global ; comportement pendant une partie (tout garder / visuel seul / désactiver)
- « ⋯ › Personnaliser l'ambiance » sur chaque jeu (et liste dans Paramètres) : activer / désactiver, plusieurs fonds (visuels du jeu dont `library_hero` Steam, presets, imports) avec alternance, couleurs auto ou imposée, ambiance (auto, aucune, 8 styles, fichier importé), volume, écoute, restauration automatique
- Audio : sons d'interface, musique globale (selon le pack), volumes général / effets / musique / ambiances, 5 packs (Classic Gaming, PlayStation Inspired, Futuristic, Minimal, Cyberpunk), écoute de chaque son, réinitialisation. Musique coupée quand la fenêtre est masquée
- Animations : complètes / réduites / désactivées, transitions, micro-interactions (survol, pression), effets visuels, fonds animés
- Presets : 5 presets de départ (My Gaming Setup, Cyberpunk Mode, Midnight Mode, PlayStation Experience, Minimal Mode), créer, renommer, mettre à jour, supprimer, activer en un clic ; export / import de toute la configuration
- Manette et clavier : curseurs réglables avec ←/→ (croix ou stick), flèches actives dans les fenêtres modales, B / Échap ferment les fenêtres

**Vérifié** : `tsc`, `oxlint`, `vite build`, 113 tests Rust (dont 2 nouveaux). En mode démo dans Edge headless (piloté par le protocole DevTools) : rendu de chaque nouvelle section, changement de couleur d'accent selon la jaquette sélectionnée, fond par jeu, thème Cyberpunk + navigation pastille, page Profil et fenêtre Quitter, aucune erreur console ; rendu des 14 sons des 5 packs et enchaînement des 8 ambiances sans erreur ; extraction de palette sur une image de test.

**Non vérifié** : rien n'a été écouté (environnement sans sortie audio) — le niveau et l'agrément des sons et ambiances sont à juger à l'oreille ; l'application desktop n'a pas été lancée : `quit_app`, la réduction, l'import de fichiers, la lecture des fonds vidéo et `read_image_bytes` sur les visuels Steam / Xbox réels restent à essayer ; navigation complète à la manette dans les nouvelles fenêtres non testée sur une vraie manette.

### Version 0.2.11 – Quick Menu façon console (02/12/2026)
Menu rapide inspiré du Quick Menu de la PS5, ouvert par la touche PS, la touche Xbox, un raccourci clavier global (défaut Ctrl+Shift+Space) ou le bouton manette de la barre du haut ; par-dessus le jeu en cours, ou par-dessus le Hub. Paramètres › Quick Menu pour le configurer.

**Architecture**
- `src-tauri/src/quickmenu/` : `mod.rs` (réglages `quick_menu` en base, ouverture / fermeture, contexte du jeu en cours, actions, commandes), `window.rs` (fenêtre `quick-menu` transparente, toujours au-dessus, absente d'Alt+Tab et des clips, placée sur l'écran du jeu, focus pris à l'ouverture puis rendu à la fenêtre d'origine), `hotkey.rs` (`RegisterHotKey`, conflit signalé), `pad.rs` (XInput lu en arrière-plan, touche Xbox via `XInputGetStateEx`, navigation avec répétition envoyée à la fenêtre), `hid.rs` (DualSense / DualShock 4 en HID, USB et Bluetooth : touche PS, boutons, batterie DualSense), `media.rs` (contrôles multimédias de Windows : Spotify, navigateurs, lecteurs), `audio.rs` (volume général, volume par application du jeu et du lecteur), `power.rs` (mode d'alimentation « Performances optimales » de Windows)
- réutilisation : reconnaissance des processus des jeux (`tracker::running_processes`, même logique que `running_ids`), états des mises à jour (`updates`), octets Steam (`updates::steam_transfer`), notifications, profil, thème (`shellAppearance`), navigation spatiale, `ConfirmDialog`, champ de raccourci de l'Instant Replay, bibliothèque et lancement
- interface : `src/components/quickmenu/` (`QuickMenu`, `QuickMenuNavigation`, `QuickMenuGame`, `QuickMenuProfile`, `QuickMenuMusic`, `QuickMenuDownloads`, `QuickMenuSettings`, `QuickMenuPower`, `QuickMenuConfig`), logique dans `src/hooks/` (`useQuickMenuGame`, `useMediaPlayer`, `useQuickMenuDownloads`, `useQuickMenuNav`, `usePolling`), `src/services/quickMenuService.ts` (démo hors Tauri : `?quick-menu&section=music`), `src/services/socialService.ts` (fournisseur d'amis / messages à brancher plus tard), `src/types/quickMenu.ts`
- la fenêtre du menu n'écrit jamais les préférences du Hub (dernière section mémorisée côté Rust) ; elle relit les réglages à chaque ouverture

**Fonctionnalités**
- Jeu en cours : visuel, plateforme, durée de session (démarrage du processus), statut (« Ne répond pas » d'après Windows), Revenir au jeu, Infos du jeu (Game Center), Paramètres du jeu (menu « ⋯ »), Fermer le jeu (confirmation, fermeture normale `WM_CLOSE`, puis « Forcer la fermeture » si le jeu tourne encore après 8 s). Sans jeu : derniers jeux joués, lancement direct
- Profil et amis : avatar, statut, connexion Internet, notifications du Hub (tout marquer comme lu), amis / messages / invitations : architecture prête, état vide affiché tant qu'aucun service en ligne n'est relié
- Musique : titre, artiste, album, pochette, lecteur, lecture / pause (aussi Y / Triangle partout dans le menu), précédent, suivant, progression (recherche si le lecteur l'accepte), volume du lecteur (ou volume général)
- Téléchargements : en cours (pourcentage, taille, vitesse et temps restant mesurés sur le manifest Steam, jamais inventés), en attente, mises à jour disponibles, historique ; Mettre à jour / ouvrir le launcher, file Steam. Pause / reprise / annulation : impossibles depuis une autre application, c'est dit dans le menu
- Paramètres rapides : volume général et du jeu (+ muet), mode performances, plein écran du Hub, manettes connectées (type, connexion, batterie), Connecter une manette (Bluetooth), raccourcis, tous les paramètres
- Gestion : accueil du Hub, réduire, fermer le jeu, redémarrer, quitter (confirmations)
- navigation : manette (croix / stick, A / Croix, B / Rond, LB / RB), clavier (flèches, Entrée, Échap, Page préc. / suiv.), souris ; B / Échap revient à l'icône de la section puis ferme le menu ; on entre dans la barre par l'icône active
- plein écran exclusif : détecté (`SHQueryUserNotificationState`) ; Windows réduit alors le jeu, le menu le signale et « Revenir au jeu » le restaure. En plein écran fenêtré, le menu s'affiche par-dessus le jeu sans le réduire

**Vérifié** : `tsc`, `oxlint`, `vite build`, 123 tests Rust (10 nouveaux : décodage des rapports DualSense / DualShock 4 USB et Bluetooth, navigation et répétition, vitesse de téléchargement, noms des lecteurs, réglages). Application desktop lancée (`GAMING_HUB_CAPTURE_OVERLAY=1 npm run app:dev` rend la fenêtre visible aux captures d'écran, version de développement seulement) : Ctrl+Shift+Space ouvre le menu au premier plan par-dessus une autre application (Bloc-notes) et par-dessus le Hub, flou acrylique, navigation au clavier, section mémorisée, Échap puis Échap rend le focus à la fenêtre d'origine, le raccourci referme le menu, « Accueil du Hub » et « Raccourcis du menu » ramènent le Hub sur la bonne page ; volume Windows, état du mode d'alimentation, absence de lecture multimédia et alerte Xbox Game Bar lus réellement. Rendu des six sections en mode démo (Edge headless).

**Non vérifié** : aucune manette n'était branchée (touche Xbox via `XInputGetStateEx`, touche PS en HID et navigation à la manette à essayer pour de vrai) ; aucun jeu réel lancé (la base de cette machine contient un seul jeu, jamais joué) : retour au jeu, fermeture, volume du jeu, comportement en plein écran exclusif à essayer ; aucune musique jouée (pochette, commandes, recherche) ; aucun téléchargement Steam en cours (vitesse) ; bascule du mode performances non déclenchée (réglage système).

### Version 0.2.12 – Silence, nouveaux jeux en tête, Quick Menu stable (11/12/2026)

- **Musique et ambiances sonores des jeux supprimées** : plus de musique d'ambiance générée ni d'ambiance sonore par jeu (module `audio/music.ts` retiré, réglages et volumes correspondants enlevés des paramètres, des presets et de la fenêtre « Personnaliser l'ambiance »). Les sons d'interface et la partie visuelle de Dynamic Game Atmosphere (fonds, couleurs) restent. « Pendant une partie » : « Garder le visuel » ou « Désactiver » (l'ancien « Tout garder » est converti).
- **Jeux récemment installés en tête** (tri « Dernière utilisation ») : un jeu ajouté après la première analyse et pas encore lancé passe devant pendant 14 jours. Un jeu réinstallé (connu mais désinstallé) reprend une date d'ajout récente (`db::sync_detected`).
- **Succès** : la pastille « 0 / 44 » ne se coupe plus sur deux lignes ; jauge bornée à 100 %.
- **Quick Menu** : effet acrylique natif de Windows retiré (il apparaissait d'un coup, sans fondu, et clignotait avec les changements de focus) ainsi que son réglage ; le voile sombre en fondu reste. Fermeture attendue 200 ms pour que la fenêtre soit masquée après la fin de l'animation.

**Vérifié** : `tsc`, `oxlint`, `vite build`, 124 tests Rust (1 nouveau : un jeu réinstallé est daté de nouveau).

**Non vérifié** : ouverture du Quick Menu dans l'application desktop par-dessus un jeu (rendu sans acrylique), tri réel avec Deathloop.

### Version 0.2.13 – PC NVIDIA, jeux hors launchers, visuels nets (11/12/2026)

- **Jeux repérés par le logiciel de la carte graphique** (`scanners/nvidia.rs`, `scanners::graphics_software_games`) : la liste des jeux de NVIDIA App / GeForce Experience (`%LOCALAPPDATA%\NVIDIA\NvBackend\journalBS.main.xml`, lecture tolérante car le format n'est pas documenté) et celle d'AMD Software (`gmdb.blb`, jusqu'ici utilisée pour les heures seulement) ajoutent les jeux installés hors des launchers reconnus (Riot, Battle.net, GOG, jeux autonomes). Nouvelle plateforme `other` (« Autres jeux », lancement par l'exécutable). Écartés : jeux déjà trouvés (même dossier, sous-dossier ou titre), launchers, paquets WindowsApps, exécutables absents, jeux ajoutés à la main.
- **Capteurs NVIDIA** (`perf/nvml.rs`) : charge, température, fréquence, puissance et mémoire vidéo par NVML (`nvml.dll` du pilote GeForce), équivalent d'ADLX pour AMD ; compteurs Windows sinon.
- **Temps de jeu et FPS sur tout PC** : les jeux lancés hors du Hub (Steam, raccourci, NVIDIA App…) sont repérés toutes les 20 s (`tracker::spawn_discovery`), leur session est chronométrée et analysée (analyse automatique). NVIDIA n'enregistre ni heures ni FPS : sur un PC sans AMD Software, ce sont ces mesures qui comptent. FPS moyen affiché : celui d'AMD, sinon la moyenne des analyses du Hub pondérée par leur durée.
- **Visuels nets et bien cadrés** (`lib/imageFit.ts`, `components/BackdropImage.tsx`) : le fond essaie les images de la plus nette à la plus sûre (`library_hero_2x.jpg` en tête) et adapte le cadrage à la taille réelle de celle qui charge : plein écran si le format et la définition le permettent, bannière panoramique (visuels « hero » de Steam en 3:1) affichée en entier sur toute la largeur et fondue vers le bas, image trop petite ou verticale utilisée seulement en ambiance floutée. Plus d'agrandissement ×2,3 rogné (Rainbow Six Siege). « Personnaliser l'ambiance » propose les captures d'écran Steam en 1920 × 1080 au lieu des petites bannières.

**Vérifié** : `tsc`, `oxlint`, `vite build`, 127 tests Rust (3 nouveaux : lecture du journal NVIDIA, jeux ajoutés depuis NVIDIA / AMD sans doublons ni launchers). Rendu en mode démo (Edge headless, 2560 × 1440) avec le visuel « hero » de Rainbow Six Siege : bannière entière et nette, sans erreur. Cadrage calculé pour les tailles réelles des visuels Steam.

**Non vérifié** : aucun PC NVIDIA disponible : format réel de `journalBS.main.xml` (diagnostic : `cargo test nvidia_live -- --ignored --nocapture`), capteurs NVML (`cargo test nvml_live -- --ignored --nocapture`). Détection des jeux lancés hors du Hub et ajout des jeux d'AMD Software sur cette machine dans l'application desktop.

### Version 0.2.14 – Plus de logiciels pris pour des jeux (11/12/2026)

- AMD Software liste tout programme qui utilise la carte graphique (Excel, Word, Python, Lecteur Windows Media, Cinema 4D, processus de FiveM…) : ils apparaissaient dans « Autres jeux » depuis la 0.2.13. Ne sont désormais repris de sa liste que les programmes dont AMD a mesuré des FPS (ce qu'il ne fait que pour les jeux), hors des dossiers de logiciels (`AppData`, Office, Windows, Python, Adobe, Maxon, Blender, NVIDIA). Les entrées déjà ajoutées disparaissent à la prochaine analyse de la bibliothèque.

**Vérifié** : 127 tests Rust (cas d'Excel ajouté au test), analyse réelle de ce PC : plus aucun logiciel détecté, tous les jeux viennent de leur launcher.

### Version 0.2.15 – Téléchargement depuis GitHub et mises à jour automatiques (11/12/2026)

- **Release automatique** (`.github/workflows/release.yml`) : à chaque push sur `main` dont la version n'a pas encore de release, GitHub Actions compile l'installeur Windows (NSIS), le signe pour les mises à jour et publie la release `vX.Y.Z` avec `latest.json` et une copie au nom fixe `GamingHub-Setup.exe`. Un push sans changement de version ne publie rien.
- **Mises à jour dans le Hub** (`tauri-plugin-updater`, `tauri-plugin-process`, `components/UpdatePrompt.tsx`) : vérification 8 s après le démarrage puis toutes les 6 h ; fenêtre « Mise à jour disponible » (Plus tard / Mettre à jour maintenant, progression), installation silencieuse puis redémarrage. Signature vérifiée avec la clé publique de `tauri.conf.json` ; la clé privée reste hors du dépôt (secret GitHub `TAURI_SIGNING_PRIVATE_KEY`, `*.key` ignoré).
- Installeur NSIS seul (`bundle.targets`), artefacts de mise à jour activés (`createUpdaterArtifacts`).
- **README** réécrit : lien de téléchargement direct, installation (SmartScreen), fonctionnalités, publication d'une version.

**Vérifié** : `tsc`, `oxlint`, compilation locale de l'installeur signé (installeur + `.sig` produits).

**Non vérifié** : premier passage du workflow sur GitHub (nécessite le secret), mise à jour réelle d'un Hub installé (possible à partir de la deuxième release publiée).

### Version 0.2.16 – Paramètres › Mises à jour du Hub (11/12/2026)

- **Nouvelle section « Mises à jour du Hub »** (`custom/HubUpdateSettings.tsx`) : version installée, bouton Rechercher (recherche aussi à l'ouverture de la section), notes de la nouvelle version, « Installer et redémarrer » avec progression, réglage « Rechercher automatiquement », lien vers les releases GitHub.
- **Notification à chaque nouvelle version** (`hub_update.rs`) : recherche 15 s après le démarrage puis toutes les 6 h (version installée seulement, pas en développement) ; notification « Gaming Hub X est disponible » (type `hub_update`, une seule par version, texte tiré du message de la release), qui ouvre la section ci-dessus. Remplace la fenêtre automatique de la 0.2.15.

**Vérifié** : `tsc`, `oxlint`, compilation Rust, tests.

**Non vérifié** : recherche réelle contre GitHub (première release pas encore publiée).

### Version 0.2.17 – Visuels des jeux tenus à jour (13/12/2026)

- **Jeux Epic** (`db.rs`, `upsert_detected`) : à chaque scan, la jaquette et le fond viennent du catalogue local d'Epic, que le launcher met à jour (Fortnite gardait l'image de l'ancienne saison : la première image enregistrée n'était jamais remplacée).
- **Autres jeux** (`metadata.rs`) : les métadonnées sont revérifiées chaque semaine (colonne `metadata_at`, schéma v14), et les visuels Steam sont pris à leur adresse exacte (`IStoreBrowseService/GetItems`), qui change quand le jeu renouvelle ses visuels. Les jeux Steam en profitent aussi. Échec réseau : les visuels connus restent en place.

**Vérifié** : compilation Rust, 127 tests, cache Epic de ce PC (Fortnite : visuels C8S1), réponse de l'API Steam (adresses versionnées).

**Non vérifié** : affichage dans l'app installée (au prochain scan).

### Version 0.2.18 – Système d'amis, étape 1 (13/12/2026)

- **Service en ligne** (Supabase, `supabase/migrations/20261213000000_friends.sql`, guide dans `supabase/README.md`) : profils publics (pseudo unique insensible à la casse, identifiant Gaming Hub `GH-1234-5678`, avatar), présence (statut choisi + signe de vie), demandes et amitiés. Mots de passe gérés par Supabase Auth (hachés, jamais stockés par le Hub). Clients en lecture seule filtrée par RLS ; toutes les écritures passent par des fonctions SQL qui vérifient l'appelant. Graphe d'amis des autres joueurs privé, présence visible des seuls amis.
- **Client** (`services/friendsService.ts`, `hooks/useFriends.ts`) : inscription, connexion, déconnexion, session renouvelée ; signe de vie toutes les 60 s depuis la fenêtre principale (hors ligne après 150 s sans signe, ou tout de suite à la fermeture / déconnexion) ; temps réel (demandes, amitiés, statuts) + relecture toutes les 45 s.
- **Page Amis** (`components/friends/`, bouton dans la barre du haut avec pastille des demandes reçues) : mon profil (avatar, pseudo, identifiant copiable, statut En ligne / Absent / Occupé / Invisible, modification du pseudo et de l'avatar recadré 256 px), liste d'amis groupée En ligne / Hors ligne (« vu il y a… »), demandes reçues (Accepter / Refuser) et envoyées (Annuler), recherche par pseudo ou identifiant avec action selon la relation. Retirer un ami demande confirmation. LB / RB changent de section. Annonce à chaque nouvelle demande reçue.
- **Quick Menu** : le fournisseur social par défaut devient le compte Gaming Hub (amis, statuts, demandes à accepter).
- Configuration : `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` (`.env.local`, variables du dépôt pour les releases). Sans elles, la page l'indique ; aucun joueur simulé. SQLite local inchangé.

**Vérifié** : `tsc`, `oxlint`, build Vite, `npm run test:db` (39 cas sur PostgreSQL réel via PGlite : unicité du pseudo, RLS, demandes, refus, annulation, demande croisée, présence, invisible, avatars) — ce test a révélé et fait corriger une comparaison de pseudo sensible à la casse.

**Non vérifié** : contre un vrai projet Supabase (pas encore créé) : inscription, e-mail de confirmation, temps réel, envoi d'avatar ; affichage dans l'app installée.

### Version 0.2.19 – Messagerie privée, étape 2 (14/12/2026)

- **Base distante** (`supabase/migrations/20261214000000_messages.sql`, à exécuter dans Supabase après celle des amis) : table `messages` (2000 caractères au plus), lisible par les deux participants seulement (RLS). Envoi par `send_message`, réservé aux amis, limité à 15 messages / 10 s, idempotent (identifiant choisi par le client : un renvoi après coupure ne crée pas de doublon). `my_conversations` (dernier message, non lus, statut), `conversation_messages` (historique par pages de 50), `mark_conversation_read` (accusés de lecture). Ancienne amitié : historique lisible, envoi impossible.
- **Temps réel** : nouveaux messages et accusés de lecture (Realtime filtré par RLS) ; indicateur de saisie sur un canal privé propre à la paire d'amis (règles sur `realtime.messages`), sans rien stocker.
- **Client** (`services/chatService.ts`, `hooks/useChat.ts`) : affichage immédiat de l'envoi (« Envoi… » puis « Envoyé » / « Lu à … »), échec avec Réessayer / Supprimer ; après une coupure (réseau, veille), relecture des conversations et des fils ouverts et nouvel essai automatique des envois interrompus ; bandeau « Reconnexion… ».
- **Section Messages** de la page Amis (`components/friends/ChatPanel.tsx`) : liste des conversations (avatar, pseudo, statut, aperçu du dernier message, heure, non lus) puis les amis sans conversation ; fil avec séparateurs de jour, messages regroupés par auteur, heure de chaque message, messages plus anciens au défilement ; champ de saisie (Entrée envoie, Maj + Entrée passe à la ligne) et bouton d'envoi. Bouton « Message » sur chaque ami.
- **Notifications** : nouveau type « Messages et demandes d'amis » (réglage dans Paramètres › Notifications ; commande `push_social_notification`), une notification par série de messages non lus et par demande reçue ; l'ouvrir mène à la conversation ou aux demandes. La pastille du bouton Amis compte demandes et messages non lus.
- **Quick Menu** : derniers messages des conversations et envoi par le fournisseur social.

**Vérifié** : `tsc`, `oxlint`, build Vite, `cargo check`, `npm run test:db` (64 cas, dont 25 pour la messagerie : non-amis refusés, RLS, idempotence, pagination sans trou, accusés de lecture, canal de saisie, limite de débit, lecture seule après fin d'amitié).

**Non vérifié** : contre le projet Supabase réel (migration à exécuter) : temps réel, canal privé de saisie, reconnexion ; affichage dans l'app.

### Version 0.2.20 – Jeu en cours, notifications sociales et Quick Menu Amis, étapes 3 à 5 (13/12/2026)

- **Base distante** (`supabase/migrations/20261215000000_activity.sql`, à exécuter après les deux autres) : jeu en cours dans la présence (`set_activity` : nom, plateforme, identifiant), effacé à la déconnexion. Correction de confidentialité : la présence brute n'est plus lisible que par son propriétaire ; les amis lisent `friend_presence`, tenue par un déclencheur, où un joueur Invisible est hors ligne et sans jeu (avant, un ami pouvait lire le vrai statut d'un joueur Invisible). Compte Steam lié (`link_steam`, `steam_links` illisible par les clients).
- **Partager mon jeu en cours** (`social/activityPublisher.ts`, réglage dans la page Amis) : toutes les 20 s, le jeu de la bibliothèque dont un processus tourne est annoncé aux amis.
- **Rejoindre la partie** (`social/joinAdapters.ts`, un adaptateur par plateforme) :
  - Steam : bouton seulement si Steam a signalé un salon ou un serveur il y a moins de 3 min (fonction Edge `supabase/functions/steam-presence`, clé Steam Web API côté serveur, compte Steam lié et « Détails des jeux » publics) et si le jeu est installé ici ; ouverture par les URI officielles `steam://joinlobby` / `steam://connect` (`social.rs`, valeurs vérifiées).
  - Epic Games et Xbox : pas d'accès possible pour un launcher tiers aux sessions, seulement une indication (invitation dans le jeu, l'app Xbox ou la Game Bar). Autres plateformes : rien.
- **Page Amis** : jeu, plateforme et durée sous chaque ami, Rejoindre ou indication ; carte « Jeu en cours » (partage, compte Steam détecté sur ce PC via `loginusers.vdf`, Lier / Délier, état de la présence Steam).
- **Notifications sociales** (`social/socialEvents.ts`, `social/socialNotifications.ts`) : ami en ligne, hors ligne (désactivée par défaut), lance un jeu, message, demande reçue, demande acceptée. Chacune a son réglage dans Paramètres › Notifications › Social. Elles sont conservées dans le centre de notifications (lu / non lu, clic vers la conversation, les demandes ou la liste d'amis).
- **Fenêtre flottante** (`social.rs`, `components/SocialToast.tsx`) : en haut à droite pendant 5 s quand le Hub n'est pas au premier plan. Elle ne prend pas le focus, est invisible des captures et s'ouvre dans le Hub au clic. Elle n'apparaît pas au-dessus d'un jeu en plein écran exclusif (limite de Windows).
- **Quick Menu › Amis** (`quickmenu/QuickMenuSocial.tsx`, nouvelle section, les autres sont inchangées) :
  - Amis en ligne avec leur jeu, nombre d'amis connectés.
  - Profil d'un ami : statut, identifiant, jeu, Rejoindre ou indication.
  - Conversation rapide : derniers messages, réponses en un appui, saisie libre.
  - Messages récents, demandes (Accepter / Refuser, Gérer).
  - Activité sociale récente avec Tout marquer comme lu.
  - Pastille : demandes reçues + conversations non lues.
  - La section Profil devient « Profil et notifications » et montre le jeu des amis.

**Vérifié** :
- `tsc`, `oxlint`, build Vite.
- `cargo test` : 129 tests, dont la lecture de `loginusers.vdf` et la validation des URI Steam.
- `npm run test:db` : 85 cas. Les nouveaux couvrent la présence brute illisible par les amis, l'Invisible sans jeu, l'activité effacée à la déconnexion, la partie Steam gardée seulement pour le jeu annoncé et le lien Steam privé.

**Non vérifié** :
- Contre le projet Supabase réel : migration 3 à exécuter, temps réel de `friend_presence`.
- Fonction `steam-presence` : non déployée, clé Steam à fournir.
- Rejoindre une vraie partie Steam.
- Affichage de la fenêtre flottante au-dessus d'un jeu.
- Section Amis du Quick Menu dans l'app installée.

### Version 0.2.21 – Correctif : gel du Hub après la connexion au compte (13/12/2026)

- La fenêtre de notification sociale était créée à l'avance par une commande synchrone (`prewarm_social_toast`), donc sur le thread principal : sous Windows, cela bloque l'application (le Hub s'affichait puis ne répondait plus, visible en ouvrant l'onglet Amis). La commande, et `open_social_target` qui peut ouvrir la fenêtre principale, sont désormais asynchrones.

**Vérifié** : `cargo check`, `cargo test`.

**Non vérifié** : dans l'app installée, avec un compte connecté.

### Version 0.2.22 – Profil joueur Gaming Hub (13/12/2026)

- **Base distante** (`supabase/migrations/20261216000000_profiles.sql`, à exécuter après les trois autres) :
  - description (300 caractères), bannière et couleur sur le profil ;
  - visibilité de la bibliothèque : tous, amis (par défaut) ou moi seul ;
  - bibliothèque publiée (`library_games`, derniers succès `library_achievements`) par `publish_library` ;
  - fiche complète par `player_profile` : relation, statut et jeu (amis seulement), nombre d'amis, de jeux, temps de jeu et succès selon la visibilité.
- **Publication** (`social/librarySnapshot.ts`, `social/libraryPublisher.ts`) :
  - jeux détectés (sans les jeux masqués), temps de jeu et succès quand la plateforme les fournit, visuels distants seulement ;
  - un temps à 0 reste « inconnu », rien n'est déduit ;
  - envoi 20 s après la connexion puis toutes les 15 min si quelque chose a changé ; rien en « Moi seul ».
- **Page de profil** (`components/friends/PlayerProfilePage.tsx`) :
  - en-tête : bannière, avatar, statut, jeu en cours, identifiant, date d'inscription, description ;
  - compteurs : amis, jeux, temps de jeu, succès ;
  - actions selon la relation : Message, Rejoindre, Ajouter, Accepter / Refuser, Annuler ;
  - cinq sections (LB / RB) : Vue d'ensemble, Bibliothèque (tri récents / temps / nom), Activité (dernières parties et succès datés), Succès et trophées (progression par jeu), Statistiques (plateformes, jeux les plus joués) ;
  - un jeu aussi installé sur ce PC s'ouvre dans la bibliothèque.
  - Pour soi, la bibliothèque est lue sur le PC. Si celle d'un joueur n'est pas visible ou jamais publiée, la page le dit.
- **Édition** (`components/friends/ProfileEditor.tsx`) : pseudo, avatar, bannière recadrée 1500 × 500, description, couleur, visibilité.
- **Accès au profil** :
  - avatar et pseudo de chaque ligne de la page Amis (amis, demandes, recherche) ;
  - « Voir mon profil » ;
  - en-tête de conversation ;
  - « Profil Gaming Hub » dans la page Profil ;
  - « Voir le profil » dans le Quick Menu ;
  - lien `profile/<id>` pour les notifications.
- Profil local (page Profil, Paramètres › Profil) inchangé.

**Vérifié** :
- `tsc`, `oxlint`, build Vite, `cargo check`.
- `npm run test:db` : 114 cas, dont 29 nouveaux (visibilité tous / amis / moi seul, statut réservé aux amis, rien d'inventé avant publication, publication refusée en « moi seul » ou trop rapprochée, succès d'un jeu absent ignorés, images non HTTPS refusées, relations).

**Non vérifié** :
- Contre le projet Supabase réel (migration 4 à exécuter).
- Affichage de la page et envoi de la bannière dans l'app.

### Version 0.2.23 – Profil joueur : mise en page refaite (14/12/2026)

- La page de profil a sa propre mise en page (`player.css`) au lieu de reprendre les styles de la page Profil, des statistiques et des filtres, qui se contrariaient. Corrigé : le pseudo passait sous la barre du haut, les onglets étaient rognés à mi-hauteur, et les textes des jeux étaient coupés (« Xbox / Microsoft Store · 4… »).
- En-tête : bannière plein cadre qui commence sous la barre du haut et se fond dans la page, avatar, pseudo, statut ou jeu en cours, identifiant, date d'inscription, description, actions.
- Compteurs et onglets propres au profil. Les onglets passent à la ligne au lieu de défiler.
- Tuiles de la bibliothèque : plateforme (nom court) et chiffres (temps, succès) sur deux lignes.
- Animations d'entrée : bannière, identité, compteurs en cascade, onglets, contenu de chaque section, tuiles en cascade. Elles respectent le réglage « Animations réduites / désactivées ».

**Vérifié** : `tsc`, `oxlint`, build Vite.

**Non vérifié** : rendu dans l'app (compte connecté nécessaire).

### Version 0.2.24 – Profil : bibliothèque, succès, comparaison, confidentialité et vitrine (14/12/2026)

- **Bouton Retour** visible en haut du profil (et de la comparaison), avec le rappel « Échap / B ».
- **Bibliothèque** : filtres Tous / Joués récemment / Les plus joués et par plateforme ; date du dernier lancement ; origine de chaque jeu (installé, détecté, possédé sur le compte Steam) et badge « ✓ Steam » quand la possession est confirmée par la Steam Web API (nouvelle fonction Edge `steam-library`, compte Steam lié, détails des jeux publics). Epic, Xbox, EA et Ubisoft : signalés sans API publique, seuls les jeux détectés apparaissent.
- **Activité** : sessions lancées depuis le Hub (nouvelle commande `get_recent_sessions`, 180 jours), dernières parties, succès datés, temps de jeu enregistré sur 7 et 30 jours.
- **Succès et trophées** : totaux, progression globale, jeux à 100 %, par plateforme d'origine (Steam ; trophées PlayStation, Gamerscore Xbox et Epic indiqués indisponibles), plus rares (rareté mondiale `flAchieved` lue dans le cache Steam), derniers débloqués, progression par jeu. Tous les succès connus sont publiés (débloqués ou non).
- **Comparer les trophées** (profil d'un ami) : vue globale côte à côte (jeux, temps de jeu, succès par plateforme, progression, jeux à 100 %, favoris, jeux en commun), succès de chacun, et comparaison d'un jeu précis avec les succès que l'un a et pas l'autre mis en évidence. Les systèmes de récompenses ne sont jamais additionnés entre plateformes.
- **Confidentialité** (bouton sur son profil) : tout le monde / amis / moi seul pour l'accès au profil, l'avatar et la bannière, la description, la bibliothèque, le temps de jeu, l'activité récente, l'historique, les succès, les statistiques, le statut en ligne et le jeu en cours ; qui peut envoyer une demande d'ami (tout le monde, amis d'amis, personne) et des messages. Appliqué par le serveur (migration `20261217000000_privacy.sql`) : les données non partagées ne quittent jamais le serveur.
- **Blocage** : bouton « Bloquer » sur un profil (avec confirmation), liste des joueurs bloqués dans Confidentialité. Profil restreint, profil introuvable et joueur bloqué ont chacun leur page.
- **Vitrine** : favoris, top 5 des plus joués, meilleures performances (FPS), jeux à 100 %, derniers succès, succès les plus rares ; ordre et affichage choisis par le joueur. Statistiques : temps de jeu par période (7, 30, 180 jours), jeux terminés, performances.

**Vérifié** : `npm run test:db` (170 cas), `cargo test`, `tsc`, `oxlint`, build Vite.

**À faire côté service** : exécuter `20261217000000_privacy.sql` dans le SQL Editor ; facultatif, déployer la fonction `steam-library`.

**Non vérifié** : rendu dans l'app (compte connecté nécessaire), fonction `steam-library` contre la vraie Steam Web API.

### Version 0.2.25 – E-mails de compte avec Resend : vérification, mot de passe oublié, changement d'adresse (14/12/2026)

- **Vérification de l'adresse** : à l'inscription, un e-mail est envoyé avec Resend ; le compte reste non vérifié (connexion refusée par Supabase Auth) tant que le lien n'est pas ouvert. Dans le Hub : état « Vérifiez votre adresse e-mail » après l'inscription, « Adresse e-mail non vérifiée » à la connexion, bouton « Renvoyer l'e-mail » avec compte à rebours d'une minute.
- **Mot de passe oublié ?** sur la page de connexion : lien valable 1 heure, utilisable une fois ; nouveau mot de passe choisi sur la page publique ; toutes les sessions fermées. Réponse identique que l'adresse ait un compte ou non.
- **Changement d'adresse** (bouton « Adresse e-mail » de la carte du compte) : lien envoyé à la nouvelle adresse, changement appliqué seulement après confirmation ; « J'ai confirmé », « Renvoyer le lien ».
- **Fonction Edge `auth-email`** (Send Email Hook de Supabase Auth, SDK officiel Resend 6.44) : signature du hook vérifiée, jetons de 32 octets aléatoires dont seule l'empreinte SHA-256 est stockée (migration `20261218000000_email_tokens.sql`), expiration, usage unique, anciens liens annulés, limites (1/min, 5/h par compte, 10/h par adresse), nouvelle tentative et annulation du lien si Resend échoue. Clé Resend et clé service_role uniquement côté serveur.
- **Modèles d'e-mails** sombres et responsives aux couleurs du Hub (logo, bouton, lien en clair, pied de page), en HTML et texte, pour les trois usages.
- **Page publique** `web/auth/` (GitHub Pages, workflow `pages.yml`) : confirmation, nouveau mot de passe, lien expiré, déjà utilisé, remplacé, invalide, adresse déjà prise, service indisponible. Jeton dans le fragment de l'URL, retiré de la barre d'adresse, CSP stricte.

**Vérifié** : `npm run test:db` (170 + 70 cas : hook signé, jetons, expiration, usage unique, limites, échec d'envoi, réinitialisation, changement d'adresse, modèles), `tsc`, `oxlint`, build Vite, aucune clé dans le bundle ; page publique et e-mails rendus dans Edge (bureau et 375 px) contre la vraie logique de la fonction.

**À faire côté service** : voir `supabase/README.md` › « E-mails de compte avec Resend » (domaine Resend, migration, déploiement, hook, secrets, GitHub Pages).

**Non vérifié** : contre le vrai projet Supabase et le vrai Resend (clés et déploiement nécessaires), réception dans de vraies boîtes mail, rendu dans l'app.

**Complément – envoi par Gmail sans nom de domaine** : la fonction `auth-email` envoie par SMTP Gmail (nodemailer 10.6.7, port 465 chiffré, mot de passe d'application) dès que `SMTP_USER` est défini, sinon par Resend. Erreurs d'identifiants traitées comme définitives, coupures et limites temporaires réessayées. Vérifié : 80 cas (`npm run test:auth-email`), envoi nodemailer réel contre un serveur SMTP local chiffré (message, authentification, mauvais mot de passe → EAUTH 535). Non vérifié : depuis Supabase vers le vrai Gmail.

### Version 0.2.26 – Quick Menu : amis connectés ; fenêtre de mise à jour au lancement ; notes de version en français (14/12/2026)

- Barre du Quick Menu : l'icône Amis affiche le nombre d'amis connectés (pastille verte et nombre, mis à jour en direct par la présence) ; plus rien quand aucun ami n'est en ligne ou hors connexion.
- Messages non lus et demandes d'ami reçues : petit point rouge en haut à droite de l'icône (ils étaient auparavant comptés dans ce nombre).
- Lecteur d'écran : « Amis (2 connectés, nouveautés) ».
- **Fenêtre « Mise à jour disponible » au lancement** (après l'intro) : version proposée, nouveautés, « Installer maintenant » (progression, puis redémarrage automatique) ou « Plus tard » (reproposée au prochain lancement). Pilotable à la manette ; respecte « Rechercher automatiquement ». Installation commune avec Paramètres › Mises à jour du Hub (`hubUpdateService`).
- **Notes de version en français et discrètes** : fichier `RELEASE_NOTES.md` (« Nouvelle fonctionnalité : … »), publié par le workflow de release à la place du message de commit ; le Hub n'affiche que les notes, sans les instructions de téléchargement.
- Fenêtres modales : l'élément marqué `data-autofocus` reçoit bien le focus en priorité.

**Vérifié** : `tsc`, `oxlint`, build Vite.

**Vérifié aussi** : extraction des notes (script du workflow et découpage côté Hub) sur le vrai `RELEASE_NOTES.md`.

**Non vérifié** : rendu dans le Quick Menu de l'app (compte connecté avec des amis en ligne nécessaire) ; la fenêtre de mise à jour n'apparaîtra qu'à partir de la version suivante (le Hub en 0.2.26 la montrera pour la 0.2.27).

### Version 0.2.27 – FPS mesurés automatiquement sur NVIDIA / Intel ; textes FPS corrigés (14/12/2026)

- **PresentMon installé tout seul** au démarrage (15 s après) sur les cartes autres qu'AMD, quand « Analyse automatique » est activée et qu'il manque. Échec (hors ligne) : nouvel essai au prochain démarrage.
- **Jeux lancés hors du Hub** (Steam, raccourci…) : surveillance toutes les 20 s ; un jeu de la bibliothèque qui tourne sans analyse en cours est analysé automatiquement (une fois par lancement du jeu ; une analyse arrêtée à la main ne redémarre pas).
- **Fenêtre « Activer la mesure des FPS »** (une fois par lancement, jamais par-dessus une autre fenêtre) : sur carte non AMD sans l'autorisation Windows (groupe « Utilisateurs du journal de performances »), propose Autoriser (UAC, puis fermer et rouvrir la session), Plus tard ou Ne plus demander (préférence `fpsAccessPrompt`).
- **Textes** : « Aucun FPS mesuré (relevé par AMD Software) » remplacé — profil d'un autre joueur : « Aucun FPS mesuré pour l'instant » ; son propre profil : comment ils sont mesurés. Fiche de jeu, Statistiques et Performances : « mesuré par le Hub ou AMD Software », jeux lancés hors du Hub inclus.

**Vérifié** : `cargo check`, `cargo test` (129), `tsc`, `oxlint`, build Vite.

**Non vérifié** : sur un vrai PC NVIDIA (installation automatique, demande d'autorisation, mesure d'un jeu lancé depuis Steam).

### Version 0.2.28 – Guide de bienvenue « Get Started » (14/12/2026)

- **Guide plein écran en 7 étapes** (`src/components/onboarding/`) : Bienvenue, Bibliothèque, Accueil, Votre expérience, Overlay, Personnalisation, « Votre univers gaming est prêt ». Fond sombre avec mur de jaquettes du joueur en perspective, lumière teintée par étape, fondu enchaîné entre étapes, indicateur de progression cliquable, « Passer le guide ».
- **Démonstrations manipulables, sur la vraie bibliothèque** (jamais de faux jeux : emplacements neutres si elle est vide) : filtre par plateforme avec le nombre de jeux détectés, mini-accueil où l'on sélectionne un jeu, onglets Performances / Statistiques (chiffres réels) / Infos des jeux / Clips, overlay qui s'ouvre au-dessus d'un jeu avec ses 7 sections et le raccourci configuré, choix du thème appliqué réellement.
- **Clavier et manette** : flèches / croix (navigation spatiale dans le guide), Entrée / A, Échap / B / LB = précédent, RB / Start / Page suiv. = suivant, focus piégé dans le guide ; barre d'aide manette.
- **Déclenchement** : à la première connexion d'un compte (après vérification de l'e-mail), après l'animation d'accueil, si le guide n'a jamais été terminé. Reprise à la dernière étape vue. Les invites de mise à jour et d'accès FPS attendent la fin du guide. À la fin : retour sur l'accueil, jeu sélectionné.
- **Sauvegarde** : table Supabase `onboarding` (migration `20261220000000_onboarding.sql`, RPC `my_onboarding` / `save_onboarding`, lisible par le joueur seul) + copie locale renvoyée au serveur si l'envoi échoue. Tous les comptes, y compris ceux ouverts avant cette version, voient le guide une fois (état remis à zéro sur le serveur). Dans le doute (serveur injoignable, migration absente), le guide ne s'ouvre pas tout seul.
- **Paramètres › Préférences générales › Revoir le guide de bienvenue** (ne change pas l'état enregistré).

**Vérifié** : `tsc`, `oxlint`, build Vite, `npm run test:db` (9 nouveaux tests du guide), parcours complet dans le navigateur (mode démo, 1600×900 et 1100×1000 : rendu, clavier, fin du guide).

**Non vérifié** : migration pas encore appliquée sur Supabase ; ouverture automatique avec un vrai nouveau compte ; manette physique.

### Version 0.2.29 – Guide de découverte du Social, univers Gaming / Social (14/12/2026)

- **Guide Social en 7 étapes** (`src/components/onboarding/SocialGuide.tsx`, `SocialDemos.tsx`, `social.css`) : bienvenue (« Le gaming, c'est aussi le partage. »), profil, amis, messages, présence, notifications, « Vous êtes maintenant connecté à votre communauté » avec « Accéder au Social » et « Retour à mon espace Gaming ». Fond : constellation de joueurs reliés et de bulles de discussion.
- **Démonstrations fictives et isolées** (aucun appel au service, aucune donnée du compte) : profil fictif dont on change la couleur et que l'on voit « comme vous / un ami / un autre joueur » ; recherche qui se tape toute seule, « Ajouter », demande reçue à accepter ou refuser ; conversation avec réponses rapides, indicateur « écrit… » et réponse ; statut (En ligne, Absent, Occupé, Invisible) et jeu en cours vus côté ami ; notifications qui arrivent, cloche et compteur.
- **Coque commune des guides** (`GuideShell.tsx`) : le guide Gaming l'utilise aussi (même rendu). Les champs de démonstration gardent ←/→ et Entrée ; Échap en sort.
- **États indépendants** : colonnes `social_*` dans `onboarding` (migration `20261221000000_social_onboarding.sql`, RPC `my_social_onboarding` / `save_social_onboarding`), service `onboardingService.status/save('gaming' | 'social', …)`. Terminer l'un ne termine jamais l'autre.
- **Déclenchement** : première visite de l'espace Social avec un compte connecté, une fois l'état du guide Gaming connu et aucun guide ouvert (à la toute première connexion, le guide Gaming passe d'abord). Jamais relancé ensuite. « Passer le guide » laisse là où l'on était.
- **Revoir le guide** : bouton dans l'en-tête de l'espace Social, et Paramètres › Préférences générales › Guides de découverte (Gaming et Social).
- **Univers Gaming / Social** : la page Amis porte l'étiquette « Social » ; passer de l'accueil au Social (et retour) fait traverser l'écran par un voile lumineux portant le nom de l'univers (`UniverseTransition`, désactivé si les animations ou transitions sont coupées). Aucun état n'est perdu.

**Vérifié** : `tsc`, `oxlint`, build Vite, `npm run test:db` (7 nouveaux tests : états indépendants), parcours complet des deux guides dans le navigateur (mode démo).

**Non vérifié** : ouverture automatique avec un vrai compte ; manette physique. (Migration appliquée sur Supabase le 14/12/2026, avec celle de la 0.2.30.)

### Version 0.2.30 – Groupes de discussion, phase 1 : groupes, membres et invitations (14/12/2026)

Première étape de la messagerie de groupe (9 phases prévues). Les messages privés restent sur leur système actuel ; les groupes reposent sur un modèle « conversation » commun qui pourra les accueillir plus tard.

- **Migration `20261222000000_groups.sql`** : tables `conversations` (`kind = 'group'`, nom, image, dernière activité), `conversation_members` (rôle `admin` / `member`), `group_invitations` (en attente, acceptée, refusée, annulée ; historique gardé). Lecture par RLS (membres seulement), écritures uniquement par RPC : `create_group`, `invite_to_group`, `cancel_group_invitation`, `respond_group_invitation`, `update_group`, `leave_group`, `delete_group`, `my_groups`, `group_members`, `group_pending_invitations`, `my_group_invitations`.
- **Invitations à accepter** : seuls des amis non bloqués peuvent être invités ; nouveau réglage de confidentialité « Invitations de groupe » (Amis / Personne, qui retire aussi les invitations en attente) ; un blocage annule les invitations entre les deux joueurs.
- **Protections côté serveur** : nom de 1 à 40 caractères (espaces nettoyés, sans caractères de contrôle) ; 50 membres et invitations en attente au plus ; 60 invitations par heure ; 24 h d'attente après un refus ; 30 invitations en attente au plus par joueur ; 10 groupes créés par jour et 100 groupes au plus par joueur.
- **Rôles** : le créateur est administrateur (renommer, changer l'image, inviter, annuler une invitation, supprimer le groupe). Si le dernier administrateur part, le membre le plus ancien le devient ; si le dernier membre part, le groupe est supprimé.
- **Image du groupe** : bucket privé `chat-media` (5 Mio, PNG / JPEG / WebP / GIF, pas de SVG), dossier `<groupe>/group/`, écriture par les administrateurs, lecture par les membres et les invités, liens signés d'une heure mis en cache. L'image est réduite à 256 px en WebP dans le launcher (métadonnées retirées).
- **Temps réel** : groupes, membres et invitations publiés par Realtime (filtrés par RLS) ; chaque événement déclenche une relecture, relancée aussi à la reconnexion.
- **Interface (Social › Messages)** : recherche de conversation, filtres Tous / Privés / Groupes, bouton « Créer un groupe », invitations reçues (Rejoindre / Refuser), groupes triés par activité avec les conversations privées. Fenêtre de création : nom, image avec aperçu, choix multiple d'amis avec recherche (sans accents) et puces. Vue du groupe : en-tête (image, nom, membres, invitations en attente), accueil du groupe, panneau d'informations repliable (membres et administrateurs, invitations en attente, modifier, inviter, quitter, supprimer avec confirmation).
- **Notifications** : nouvelle catégorie « Groupes » (invitation reçue, ami qui rejoint un groupe où vous l'avez invité), cible `groups/<id>` ; les invitations comptent dans le badge Messages et celui du Social.
- **Fichiers** : `src/services/groupService.ts`, `src/hooks/useGroups.ts`, `src/components/friends/groups/` (`GroupAvatar`, `GroupDialogs`, `GroupView`, `groupFormat`, `groups.css`), `ChatPanel.tsx`.

**Vérifié** : `tsc`, `oxlint` (aucun avertissement), build Vite, `npm run test:db` (48 nouveaux tests : création, nettoyage du nom, non-amis et invitations fermées écartés, RLS, rôles, refus et délai, annulation, blocage, réglage de confidentialité, départs et promotion, suppression en cascade, limites, droits sur les médias).

**Appliqué sur Supabase (14/12/2026)** : migrations 0221 (guide Social) et 0222 (groupes), en une seule transaction ; vérifié ensuite : fonctions, RLS, publication Realtime, bucket privé `chat-media` (5 Mio) et ses 3 règles, réglage `group_invites`.

**Non vérifié** : parcours dans l'application avec de vrais comptes (création, invitation, temps réel, envoi de l'image du groupe).

### Version 0.2.31 – Groupes de discussion, phase 2 : membres, rôles et historique (14/12/2026)

- **Migration `20261223000000_group_roles.sql`** : table `chat_messages` (messages de groupe : `text` ou `system`, 4000 caractères au plus, horodatage `clock_timestamp()` pour garder l'ordre des événements d'une même opération, index de pagination). Lecture par RLS (membres actuels seulement, historique complet), aucune écriture directe ; publiée en Realtime (RLS vérifiée à chaque événement : un membre retiré ne reçoit plus rien). Pour l'instant, seuls des messages système y sont écrits ; l'envoi de texte vient avec la phase 3.
- **Historique du groupe** (journal interne `log_group_event`, inaccessible aux clients) : création, arrivée (« invité par »), départ, retrait, nomination ou retrait d'administrateur (y compris la promotion automatique), nouveau nom, image changée ou retirée. `create_group`, `respond_group_invitation`, `update_group` et `leave_group` l'alimentent ; `group_messages` le lit par pages, avec les pseudos du moment (« Joueur supprimé » sinon).
- **Rôles** : `remove_member` et `set_member_role` (administrateurs). Le fondateur, tant qu'il est administrateur, ne peut être ni retiré ni rétrogradé par un autre ; il reste toujours au moins un administrateur ; on peut renoncer à son propre rôle s'il reste un autre administrateur ; retirer un membre annule ses invitations en attente.
- **Interface** : au centre de la vue du groupe, le fil des événements (accueil du groupe au début de l'historique, séparateurs par jour, icône par type d'événement, pages plus anciennes au défilement, `content-visibility` pour les longs historiques) et un encart indiquant que la discussion arrive. Panneau Membres : badge « Fondateur », menu « … » par membre (Nommer administrateur, Retirer le rôle d'administrateur, Retirer du groupe avec confirmation, Ne plus être administrateur).
- **Notifications « Groupes »** : vous avez été retiré d'un groupe (ou il a été supprimé), vous êtes nommé administrateur. Rien n'est signalé quand c'est vous qui partez ou supprimez.
- **Code partagé** : dates de la messagerie dans `src/components/friends/chatDates.ts` (conversations privées et groupes) ; fil du groupe dans `groups/GroupFeed.tsx`.

**Vérifié** : `tsc`, `oxlint` (aucun avertissement), build Vite, `npm run test:db` (24 nouveaux tests : historique ordonné et pseudos, lecture et écriture interdites aux non-membres, journal interne inaccessible, rôles et protections du fondateur et du dernier administrateur, retrait puis accès coupé, nom et image, départ avec promotion automatique, pagination sans trou ni doublon).

**Appliqué sur Supabase (14/12/2026)** par `supabase db push` (historique des migrations réparé : les dix précédentes marquées appliquées).

**Non vérifié** : parcours dans l'application avec de vrais comptes.

### Version 0.2.32 – Groupes de discussion, phase 3 : messagerie en temps réel (14/12/2026)

- **Migration `20261224000000_group_messaging.sql`** :
  - `send_group_message` (membres ; texte nettoyé, 1 à 4000 caractères ; idempotent par `client_id` ; 15 messages / 10 s au plus ; ses propres messages comptent comme lus) ;
  - `edit_group_message` et `delete_group_message` (ses propres messages texte seulement ; suppression « douce » : le texte est effacé en base, la place reste avec « Message supprimé ») ;
  - `mark_group_read` et colonne `conversation_members.last_read_at` ; `my_groups` renvoie maintenant les non lus (messages texte des autres, plafonnés à 100) et le dernier message (aperçu) ; `group_messages` renvoie aussi `edited_at` / `deleted_at` ;
  - ordre garanti : `next_message_time` donne à chaque message une heure strictement postérieure au précédent du groupe (événements d'une même opération, horloge peu précise) ;
  - temps réel : modifications et suppressions publiées (`replica identity full`), RLS vérifiée à chaque événement ; indicateur de saisie sur un canal privé `group-typing:<groupe>` réservé aux membres, rien n'est enregistré.
- **Launcher** :
  - un seul abonnement aux messages de tous mes groupes : un message reçu s'ajoute sans requête (auteur pris dans la liste des membres), met à jour l'aperçu, l'ordre des conversations et le compteur de non lus ;
  - envoi affiché aussitôt (« Envoi… » puis « Envoyé »), échec avec « Réessayer » / « Supprimer », nouvel essai automatique à la reconnexion sans doublon ; modification et suppression affichées aussitôt et annulées si le serveur refuse ;
  - fil : messages regroupés par auteur (moins de 7 min), avatar cliquable vers le profil, séparateurs de jour, séparateur « Nouveaux messages » et ouverture au premier non lu, messages système intercalés, pages plus anciennes au défilement ;
  - saisie : Entrée envoie, Maj + Entrée passe à la ligne, ↑ dans un champ vide modifie son dernier message ; modification en place (Entrée enregistre, Échap annule) ; suppression avec confirmation ; « X est en train d'écrire… », « X et Y écrivent… », « Plusieurs membres écrivent… » ;
  - liste : dernier message (« Vous : … », « Kira : … »), pastille de non lus ; badges Messages et Social incluant les groupes ;
  - notification « Groupes » d'un nouveau message (hors groupe affiché), une fois toutes les 30 s par groupe au plus, avec le nombre de messages en attente.

**Vérifié** : `tsc`, `oxlint` (aucun avertissement), build Vite, `npm run test:db` (29 nouveaux tests : envoi, nettoyage, idempotence, identifiant d'un autre refusé, non-membre et ancien membre refusés, non lus et lecture, aperçu, modification et suppression par l'auteur seulement, texte effacé en base, message système non modifiable, anti-spam, canal de saisie ; suite relancée plusieurs fois pour l'ordre des événements).

**Appliqué sur Supabase (14/12/2026)** par `supabase db push`.

**Non vérifié** : parcours dans l'application avec de vrais comptes (deux fenêtres, temps réel, saisie, reconnexion).

### Version 0.2.33 – Groupes de discussion, phase 4 : images (14/12/2026)

- **Migration `20261225000000_group_images.sql`** :
  - table `message_attachments` (métadonnées seulement : chemin, type, dimensions, taille, ordre) ; les fichiers restent dans le bucket privé `chat-media`, dossier `<groupe>/m/` ; lecture réservée aux membres (RLS) ;
  - `send_group_message` accepte jusqu'à 4 images (texte facultatif) et vérifie chacune côté serveur : fichier réellement déposé par l'expéditeur dans le dossier du groupe, type (PNG, JPEG, WebP, GIF) et taille (5 Mo) relus dans le stockage, image jamais rattachée à un autre message, dimensions valides ; 20 images par minute au plus ;
  - stockage : dépôt dans `m/` réservé aux membres, suppression à l'auteur (encore membre) ou à un administrateur ; `delete_group_message` renvoie les fichiers à effacer ;
  - `group_messages` et le temps réel renvoient les images ; `my_groups` donne le nombre d'images du dernier message (aperçu).
- **Launcher** :
  - joindre des images par le bouton, en collant (Ctrl + V) ou par glisser-déposer sur le fil (zone de dépôt), 4 par message ; plateau d'aperçus avec retrait ;
  - préparation sur l'appareil : réduction à 2048 px, réencodage WebP (métadonnées EXIF / GPS retirées), qualité abaissée sous 5 Mo ; GIF animés gardés tels quels ;
  - envoi affiché aussitôt avec les aperçus locaux ; images déjà déposées gardées pour « Réessayer », effacées par « Supprimer » ;
  - grille dans le message (1 à 4 images, proportions réservées, chargement différé), liens signés d'une heure mis en cache et renouvelés si expirés ;
  - visionneuse plein écran : ← / →, Échap, clic à côté, légende, **téléchargement** (« Enregistrer sous » dans l'application via la commande `save_chat_image`, téléchargement du navigateur en mode web) ;
  - suppression d'un message : images effacées du stockage ; aperçu « 📷 Image » / « 📷 N images » dans la liste ;
  - fenêtre principale : `dragDropEnabled: false` pour que la page reçoive les fichiers déposés (aucune autre fonction n'utilisait le dépôt natif).

**Vérifié** : `tsc`, `oxlint`, `cargo check`, build Vite, `npm run test:db` (29 nouveaux tests : image d'un autre, d'un autre groupe ou hors du dossier refusée, type et taille relus dans le stockage, réutilisation refusée, 4 par message, 20 par minute, message image seule, non-membre, droits de suppression dans le stockage).

**Appliqué sur Supabase (14/12/2026)** par `supabase db push` (table, fonction d’envoi à 4 paramètres, règles du stockage et limites vérifiées en lecture).

**Non vérifié** : parcours dans l'application avec de vrais comptes (dépôt réel dans le stockage, glisser-déposer dans la fenêtre Tauri, téléchargement).

### Version 0.2.34 – Groupes de discussion, phase 5 : GIF (15/12/2026)

- **Fonction Edge `gif-search`** (GIPHY, clé `GIPHY_API_KEY` côté serveur) : tendances et recherche, réservées aux joueurs connectés, 40 requêtes par minute et par joueur, classement pg-13 sans clips ; renvoie une liste réduite (identifiant, titre, dimensions, aperçu WebP sur media*.giphy.com sans paramètres de suivi) ; erreurs « non configuré », « GIPHY injoignable / saturé ». Logique dans `handler.ts`, testée sans réseau.
- **Migration `20261226000000_group_gifs.sql`** : colonne `chat_messages.gif` (identifiant GIPHY, dimensions, titre ; aucune adresse, aucun fichier) vérifiée par `is_valid_gif` et une contrainte ; `send_group_message` accepte `gif_choice` (GIF seul, titre nettoyé) ; un GIF ne se modifie pas, sa suppression efface la référence ; `my_groups` signale un dernier message GIF.
- **Launcher** : bouton « GIF » dans la saisie, sélecteur (tendances gardées 5 min, recherche après 350 ms, défilement infini, mention « Powered by GIPHY », Échap / clic à côté pour fermer) ; un clic envoie le GIF aussitôt (affichage immédiat, « Réessayer » en cas d'échec) ; dans le fil, GIF de 200 px de haut, ouvert en grand dans la visionneuse (version originale, téléchargement) ; aperçu « GIF » dans la liste. Les adresses sont toujours déduites de l'identifiant : un joueur ne peut pas faire afficher une adresse de son choix aux autres.

**Vérifié** : `tsc`, `oxlint`, build Vite, `npm run test:db` (19 nouveaux tests en base : envoi, titre nettoyé, identifiant douteux, adresse refusée, dimensions, GIF avec texte ou images refusé, non-membre, insertion directe bloquée par la contrainte, non modifiable, suppression ; 28 tests de la fonction : accès, clé jamais renvoyée, paramètres GIPHY, nettoyage, filtrage des adresses, pannes, limite par joueur).

**Appliqué sur Supabase (15/12/2026)** : migration par `supabase db push` (colonne, fonction d’envoi à 5 paramètres et `is_valid_gif` vérifiées), fonction `gif-search` déployée (appel sans jeton refusé : 401).

**À faire** : enregistrer le secret `GIPHY_API_KEY`.

**Non vérifié** : appels réels à GIPHY (pas encore de clé), parcours dans l'application.

### Version 0.2.35 – Groupes de discussion, phase 6 : stickers et emojis (15/12/2026)

- **Migration `20261227000000_group_stickers.sql`** :
  - catalogue `stickers` (24 stickers en 3 collections : Classiques, Émotions, En partie), lisible par tous, non modifiable par les joueurs ; un sticker retiré (`active = false`) ne s'envoie plus mais reste affiché dans l'historique ;
  - colonne `chat_messages.sticker` (clé étrangère vers le catalogue), sticker seul (contrainte) ; `send_group_message` accepte `sticker_choice` ; non modifiable, effacé à la suppression ; `my_groups` renvoie le dernier sticker ;
  - favoris `sticker_favorites` : `set_sticker_favorite` / `my_sticker_favorites`, 40 par joueur, visibles par lui seul.
- **Launcher** :
  - stickers originaux dessinés en SVG (`StickerArt`, données dans `src/social/stickers.ts`, identiques au catalogue en base : vérifié par les tests) ;
  - sélecteur Emojis / Stickers dans la saisie : emojis par catégorie (8), recherche en français, récents (sur l'appareil) ; un clic insère l'emoji au curseur ; stickers : favoris (étoile au survol, enregistrés sur le compte), récents, collections, recherche ; un clic envoie le sticker ;
  - message de 1 à 3 emojis affiché en grand ; sticker affiché en 136 px ; aperçu « Sticker « GG » » dans la liste ; notifications d'un message sans texte : « Sticker … », « GIF » ou « 📷 Image ».

**Vérifié** : `tsc`, `oxlint`, build Vite, `npm run test:db` (25 nouveaux tests : catalogue identique au launcher, catalogue non modifiable, envoi, sticker inconnu ou retiré refusé, sticker avec texte ou GIF refusé, non-membre, contrainte, non modifiable, suppression, favoris : ordre, doublons, retrait, privés, écriture directe refusée, limite de 40) ; planche des 24 stickers rendue et vérifiée à l'œil (Edge sans interface).

**Appliqué sur Supabase (15/12/2026)** par `supabase db push` (24 stickers actifs, fonction d’envoi à 6 paramètres, fonctions des favoris vérifiées).

**Non vérifié** : parcours dans l'application.

### Version 0.2.36 – Groupes de discussion, phase 7 : réactions et réponses (15/12/2026)

- **Migration `20261228000000_group_reactions_replies.sql`** :
  - réactions : table `message_reactions` (lecture par les membres, écriture par `toggle_group_reaction` seulement) ; emoji vérifié par `is_reaction_emoji` (court, sans lettres, chiffres, espaces ni balises) ; 10 emojis par joueur et par message, 20 emojis différents par message, 60 changements par minute ; pas de réaction sur un événement ni un message supprimé ; résumé `reactions` dans chaque message (`emoji`, `count`, `mine`, 12 premiers pseudos) ; `group_message_reactions` pour relire quelques messages ; table publiée en temps réel ; supprimer un message retire ses réactions ;
  - réponses : `chat_messages.reply_to` (même groupe, pas un événement), extrait `reply` relu à chaque lecture (auteur, 140 premiers caractères, image / GIF / sticker, supprimé) ; `send_group_message` accepte `reply_to_id`.
- **Launcher** :
  - au survol d'un message : ☺ (8 réactions rapides et « + » pour tous les emojis), ↩ Répondre, ✎ et × pour les siens ;
  - pastilles sous le message (nombre, mise en avant de la mienne, qui a réagi au survol), clic pour ajouter ou retirer ; affichage immédiat, annulé si le serveur refuse ; réactions des autres reçues en direct (rafales regroupées, une relecture ciblée) ;
  - réponse : bandeau « Réponse à … » au-dessus de la saisie (× ou Échap), fonctionne aussi avec images, GIF et stickers ; extrait cliquable au-dessus du message qui ramène au message cité (en remontant l'historique au besoin, 10 pages au plus) et le met en évidence ; l'extrait suit les modifications et suppressions en direct.

**Vérifié** : `tsc`, `oxlint`, build Vite, `npm run test:db` (35 nouveaux tests : ajout, retrait, compteur partagé, « mine » par joueur, emojis composés, 7 refus d'emojis invalides, non-membre, lecture et écriture directes, événement, limites par joueur et par minute, relecture ciblée ; réponses : extrait, avec sticker, à un sticker, suit la modification, autre groupe / inconnu / événement refusés, extrait coupé, message cité supprimé ; suppression : réactions retirées).

**Appliqué sur Supabase (15/12/2026)** par `supabase db push` (fonction d’envoi à 7 paramètres, colonne `reply_to`, réactions publiées en temps réel : vérifiés).

**Non vérifié** : parcours dans l'application (survol, temps réel à deux comptes).

### Version 0.2.37 – Groupes de discussion, phase 8 : notifications et organisation (15/12/2026)

- **Migration `20261229000000_group_organization.sql`** :
  - réglages par joueur dans `conversation_prefs` (lisibles par lui seul ; les lignes de `conversation_members` étant visibles des autres membres, elles n'ont pas été utilisées) ; effacés quand il quitte le groupe ;
  - `mute_group` (1 min à 7 jours, ou jusqu'à réactivation ; 0 réactive), `pin_group` (5 au plus ; épingler sort des archives), `archive_group` (archiver désépingle) ; déclencheur : un message d'un autre membre sort le groupe des archives, sauf sourdine ;
  - `search_group_messages` : texte des messages non supprimés, sans casse, `%` et `_` pris littéralement, 2 à 100 caractères, 30 par page ;
  - `my_groups` renvoie `muted_until` (seulement si encore en cours), `pinned_at`, `archived_at`.
- **Launcher** :
  - menu ⋯ sur chaque groupe (liste, au survol, et en-tête du groupe) : épingler / désépingler, archiver / sortir des archives, notifications (1 h, 8 h, 24 h, jusqu'à réactivation, réactiver) ; appliqué aussitôt, annulé si refusé ;
  - liste : groupes épinglés en tête (📌), 🔕 et pastille grise pour un groupe en sourdine, filtre « Archivés » (affiché s'il y en a, avec ses non lus) ; badges Messages / Social sans les groupes en sourdine ni archivés ;
  - plus de notification de message pour un groupe en sourdine (les invitations et changements de rôle restent notifiés) ; un nouveau message sort le groupe des archives aussi sur l'appareil ;
  - recherche (loupe dans l'en-tête) : panneau à droite, extrait avec le mot surligné, « Plus de résultats » ; un clic remonte l'historique jusqu'au message (40 pages au plus) et le met en évidence.

**Vérifié** : `tsc`, `oxlint`, build Vite, `npm run test:db` (35 nouveaux tests : sourdine 1 h / illimitée / réactivation / expirée, durées refusées, non-membre ; réglages invisibles des autres et non modifiables directement ; épinglage, limite de 5 ; archives, retour sur message d'un autre mais pas sur le sien ni en sourdine ; réglages effacés au départ ; recherche : casse, ordre, messages supprimés exclus, caractères spéciaux, longueur, non-membre, page suivante).

**À appliquer sur Supabase** : `20261229000000_group_organization.sql`.

**Non vérifié** : parcours dans l'application.

### Version 0.2.38 – Groupes de discussion, phase 9 : sécurité, tests et optimisation (15/12/2026)

- **Audit de la base de production** (`supabase db advisors` et requêtes en lecture seule) :
  - RLS active sur toutes les tables publiques ; aucune écriture directe possible pour `anon` ni `authenticated` (tout passe par les fonctions, qui vérifient membre, rôle, blocage et limites côté serveur) ;
  - toutes les fonctions SECURITY DEFINER fixent `search_path` ; `anon` n'exécute que `username_available` (vérification du pseudo à l'inscription) ;
  - bucket `chat-media` privé (liens signés), politiques Storage et Realtime (saisie) en place ; clé GIPHY uniquement côté serveur.
- **Migration `20261230000000_group_hardening.sql`** (aucune règle d'accès modifiée) :
  - index sur les 7 clés étrangères non couvertes (pièces jointes, réactions, ajouts de membres, favoris, stickers, blocages, demandes d'amis) ;
  - politiques de `sticker_favorites` et `conversation_prefs` avec `(select auth.uid())`, évalué une fois par requête ;
  - clé primaire sur `reaction_events`.
- **Tests** : vérifications globales du schéma (fonctions privilégiées accessibles à `anon`, écritures directes, RLS, `search_path`, clés primaires, clés étrangères indexées, politiques) ; pagination testée avec des curseurs exacts (le test passait une `Date` JS qui perdait les microsecondes et échouait parfois ; l'application transmet le texte ISO et n'était pas concernée).
- **Reste à faire dans le tableau de bord** : Authentication › activer « Leaked password protection ».

**Vérifié** : `npm run test:db` (6 passages sans échec), et sans la migration les nouveaux tests signalent bien chaque problème relevé par l'audit.


### Version 0.2.39 – Phase 10 : messages privés dans le modèle commun des conversations (15/12/2026)

- **Migration `20261231000000_direct_conversations.sql`** :
  - conversation `kind = 'direct'` à deux membres, une par paire (`direct_key`), ouverte par `open_direct` (amis seulement, sans blocage) ;
  - écrire et déposer une image exigent l'amitié, aucun blocage et que l'ami accepte les messages ; réagir exige l'amitié ; l'historique reste lisible après une amitié retirée ; pas de nom, d'image, d'invitation, de rôle ni de départ (`leave_group` → `not_a_group`) ; compte supprimé → conversation effacée ;
  - limites de groupes (10 créations / 24 h, 100 groupes) : les conversations privées ne comptent pas ;
  - `my_chats` : groupes et conversations privées (ami, statut selon sa confidentialité, `partner_read_at` pour l'accusé « Lu ») ; `my_groups` ne renvoie plus que les groupes ;
  - reprise des anciens messages (`messages`) : mêmes identifiants et dates, lu / non lu conservé ; la table reste en archive ;
  - anciennes versions du launcher : `send_message`, `conversation_messages`, `my_conversations`, `mark_conversation_read` réécrites sur le nouveau modèle (une image, un GIF ou un sticker y apparaissent décrits). Seule perte pour elles : les messages privés n'arrivent plus en temps réel (visibles à la réouverture).
- **Launcher** :
  - les conversations privées s'affichent avec la vue des groupes : images, GIF, stickers, emojis, réactions, réponses, modification, suppression, recherche, épingler / archiver / sourdine, indicateur « écrit… » ; en-tête avec l'avatar et le statut de l'ami, « Voir le profil », accusé « Envoyé » / « Lu à … » ; ancien ami : lecture seule ;
  - une seule liste (Tous / Privés / Groupes / Archivés), « Amis sans conversation » à part ; une conversation privée n'est créée qu'en écrivant à un ami (ou en l'ouvrant), jamais d'office ;
  - `useChat` devient une lecture « par ami » de `useGroups` (menu rapide, badges, liens « Envoyer un message », notifications « X vous a écrit ») ; `socialService` passe aussi sur le nouveau modèle ; l'ancienne vue des messages privés est retirée.

**Vérifié** : `tsc`, `oxlint`, build Vite, `npm run test:db` (44 nouveaux tests : ouverture et unicité, non-ami, messages texte / GIF / sticker / réponse / réaction / recherche, accusé de lecture, tiers sans accès, saisie, anciennes versions dans les deux sens, actions de groupe refusées, épinglage et sourdine, messages fermés, image refusée, ancien ami, blocage, compte supprimé ; reprise des anciens messages sur une base séparée : conversations, identifiants, non lus, accusé, anciennes fonctions). Non vérifié en conditions réelles : l'affichage dans l'application (à tester après la mise à jour).

### Version 0.2.40 – Messagerie : zone de saisie visible dès l’ouverture (15/12/2026)

- Onglet **Messages** : la carte de profil (statut, « Voir mon profil »…) n’y est plus affichée ; la liste et la conversation prennent sa place, la zone de saisie est visible sans défiler. La carte reste sur les autres onglets.

**Vérifié** : `tsc`, `oxlint`, build Vite. Non vérifié en conditions réelles : le rendu à l’écran (à tester après la mise à jour).


### Version 0.2.41 – Phase 11 : trophées, niveaux, défis hebdomadaires et récompenses (16/12/2026)

- **Migration `20270101000000_trophies.sql`** (à exécuter après `20261231000000_direct_conversations.sql`) :
  - catalogues configurables : `trophy_definitions` (28 trophées bronze / argent / or / platine en 4 catégories), `challenge_definitions` (15 défis faciles / moyens / difficiles), `cosmetic_items` (35 récompenses : cadres, badges, fonds, couleurs, titres, icônes de niveau, effets). Une condition = une mesure nommée + un seuil : ajouter un trophée, un défi ou une récompense = une ligne, sans nouvelle fonction ni version du launcher ;
  - tout est évalué par le serveur (`sync_trophies`) : amis, groupes, messages lus dans les tables existantes ; lancements (`track_game_launch`), sessions et clés des jeux (`report_play`) et sections ouvertes (`track_discovery`) déclarés par le launcher puis bornés (sessions terminées, 1 min–24 h, sans chevauchement, 90 jours, pas avant la création du compte ; une déclaration par minute ; 50 lancements par jour) ;
  - anti-doublons et anti-abus : une ligne par trophée, `xp_ledger.source` unique (trophée, défi par semaine, découverte, activité quotidienne par jour et par type), verrou consultatif par joueur ; messages comptés 60 par jour au plus et seulement dans une conversation à plusieurs ;
  - niveaux : 100 XP du niveau 1 au 2, puis +50 par niveau (niveau 10 : 2 700 XP, niveau 50 : 63 700 XP) ; crédits de boutique = XP gagnée − dépenses (dépenser ne fait pas perdre de niveau) ;
  - défis : 5 par semaine (2 faciles, 2 moyens, 1 difficile, familles distinctes), même tirage pour tous, renouvelés le lundi 0 h UTC ; progression calculée en direct ; historique ;
  - confidentialité : réglage « Trophées » (tout le monde / amis par défaut / moi seul), plafonné par l'accès au profil, blocage respecté ; classement général sur inscription volontaire ; tables illisibles directement, fonctions internes non exposées.
- **Launcher** :
  - nouvelle page **Trophées** (icône coupe dans la barre du haut, LB/RB) : en-tête (avatar encadré, badge, titre, niveau, barre d'XP, compteurs par rareté), Vue d'ensemble (bientôt à portée, derniers, plus rares, défis, historique des XP), Trophées (collection, silhouettes verrouillées, secrets masqués, détail avec part des joueurs), Défis (progression, temps restant, historique), Récompenses (boutique et collection, porter / retirer, confidentialité), Classement (amis ou général, semaine / mois / toujours, comparer) ;
  - médailles, glyphes et récompenses dessinés (SVG / CSS, aucune image) ; une silhouette par rareté ;
  - annonce animée à l'obtention (trophée, défi, niveau), son de trophée réglable, fenêtre flottante par-dessus le jeu quand le Hub est en arrière-plan, entrée dans le centre de notifications ; plusieurs d'un coup : deux annonces puis un récapitulatif. Réglages dans Notifications › Trophées ;
  - profil d'un joueur : section « Trophées Hub », niveau et badge à côté du pseudo, cadre et effet autour de l'avatar ; comparaison : onglet « Trophées Hub » ; profil local : accès aux trophées.

**Vérifié** : `tsc`, `oxlint`, build Vite, `npm run test:db` (nouveau `trophies.test.mjs` : niveaux, droits, déblocages, doublons, limites des messages, sessions plausibles, découvertes, trophées secrets, rareté, tirage et réussite des défis, historique, achats et équipement, confidentialité, blocage, classements, ajout d'un trophée par simple ligne). Non vérifié en conditions réelles : l'affichage et les annonces dans l'application, et la migration sur le projet Supabase (à exécuter puis tester après la mise à jour).


### Version 0.2.42 – Phase 12 : Gaming Wrapped, bilans mensuels et annuels (16/12/2026)

- **Données réelles uniquement** :
  - sessions chronométrées par le Hub (lancées depuis le Hub, Steam ou un raccourci), lues en entier (`wrapped_history`) et découpées heure par heure en heure locale : une session à cheval sur minuit ou sur deux mois est comptée là où elle a été jouée ;
  - temps joué Hub fermé : premier relevé de chaque mois du temps fourni par Steam ou AMD Software (table locale `playtime_marks`, schéma 15) ; l'écart entre deux relevés, moins le temps mesuré par le Hub sur la même fenêtre, est ajouté au total et au classement des jeux, sans détail horaire ;
  - succès datés par la plateforme, trophées Gaming Hub obtenus, jeux ajoutés à la bibliothèque (hors import initial), clips et captures d'écran (Steam, Xbox Game Bar, dossier des clips : `list_screenshots`) ;
  - aucune statistique de performance ou de progression inventée : la « progression » d'un jeu est le nombre de succès débloqués, quand la plateforme les date.
- **Migration `20270102000000_wrapped.sql`** : agrégats mensuels additifs par compte et par PC ; fusion des PC dans le launcher (temps des plateformes compté une fois) ; un mois en ligne n'est jamais remplacé par une version plus pauvre ; sauvegarde en ligne désactivable et effaçable.
- **Page Gaming Wrapped** (icône dans la barre du haut, LB/RB) : Mon Wrapped (bilan à la une, mois en cours, année, prochain Wrapped), Historique (mensuels et annuels), Évolution (temps par mois, vue tableau, années), Comparer (deux mois ou années, écarts), Données (couverture et confidentialité). Premier Wrapped : jauge des 30 minutes nécessaires.
- **Présentation plein écran** : intro, temps total (comparaison, équivalence), mois par mois (année), jeu n°1, Top 5, univers (genres et plateformes, année), habitudes (profil, heure et jour favoris), records (session la plus longue, meilleure journée, série de jours, records personnels battus, succès, trophées, nouveaux jeux), moments forts (clip en lecture, captures, sélection manuelle), conclusion. Couleurs tirées des visuels des jeux, chiffres animés, transitions, navigation ← → / LB RB / A / B, quitter à tout moment.
- **Partage** : cartes Temps de jeu, Jeu n°1, Top 5 et Récap complet en carré, 9:16 et paysage (canvas pleine définition, logo Gaming Hub discret) ; télécharger, copier l'image, copier le texte, envoyer à un ami en message privé.
- **Annonce** au début de chaque mois (et en janvier pour l'année) : notification « Ton Gaming Wrapped est prêt », pastille sur l'icône ; réglage Notifications › Trophées › Gaming Wrapped.
- **Couverture affichée** : part mesurée par le Hub, part rapportée par les plateformes, plateformes au temps inconnu Hub fermé, PC réunis.

**Vérifié** : `tsc`, `oxlint`, build Vite, `cargo test` (relevés mensuels), `npm run test:db` (nouveau `wrapped.test.mjs` : dépôt, remplacement, bornes, PC, confidentialité, effacement), calculs testés sur un historique fabriqué (découpage à minuit et entre deux mois, temps hors du Hub, fusion de deux PC, records, découvertes). Non vérifié en conditions réelles : le rendu de la présentation et des images dans l'application, et la migration sur le projet Supabase (à exécuter).


### Version 0.2.43 – Phase 13 : centre de configuration des manettes (16/12/2026)

- **Paramètres › Manette** devient un centre complet (onglets Test, Boutons, Sticks, Gâchettes, Profils, Réglages) : manette détectée (nom, type, USB / Bluetooth / sans fil, batterie quand elle est connue), choix de la manette s'il y en a plusieurs, profil modifié, état réel du remapping en jeu.
- **Remapping réellement appliqué** (`src-tauri/src/controller`) : la manette physique (XInput, ou DualSense / DualShock 4 lues en HID) est transformée par le profil et présentée aux jeux sous forme de manette Xbox 360 virtuelle (pilote ViGEmBus, crate `vigem-client`, sans DLL). Lecture à 2 ms pendant un remapping ; vibrations des jeux renvoyées à la manette Xbox ou DualSense ; touche PS recopiée, touche Xbox non (Windows et Steam la voient déjà).
- **Pas de doublon inutile** : un profil neutre ne crée aucune manette virtuelle ; la manette virtuelle du Hub est exclue de ses propres lectures (Quick Menu, vibrations de l'interface, moteur) ; avertissements Doubles entrées (HidHide, détecté mais non piloté) et Steam Input.
- **Profils** (SQLite, schéma 16, table `controller_profiles`) : profil global, un profil par jeu appliqué automatiquement (jeux suivis par le Hub, réévalué toutes les 2 s), profil par défaut, favoris, dupliquer, renommer, supprimer, réinitialiser ; bibliothèque filtrable (personnels, par jeu, Xbox, PlayStation, favoris) ; export / import `.ghpad.json` (format versionné, jeu retrouvé par fiche Steam ou titre, champs auteur / description prévus pour le partage entre joueurs).
- **Réglages** : réaffectation de chaque bouton (y compris pavé tactile et bouton micro des manettes Sony), « appuyez sur la touche souhaitée », conflits et actions perdues signalés, raccourcis (A/B, gâchettes ↔ tranches, LT/RT), annulation (bouton et Ctrl+Z), enregistrement automatique ; sticks : zones mortes intérieure et extérieure radiales, sensibilité, courbe linéaire / exponentielle / libre, inversion et échelle par axe, sticks intervertis ; gâchettes : zone morte, pression maximale, sensibilité, seuil d'activation.
- **Test** : photo de la manette (Xbox ou DualSense) avec des zones interactives qui s'allument, positions des sticks avec zones mortes et sortie transmise au jeu, jauges de pression, valeurs des axes, bouton bloqué (> 8 s), dérive des sticks avec zone morte conseillée applicable en un clic ; mode test qui empêche la manette de naviguer dans le Hub (maintenir B / Rond pour sortir). Manettes génériques : test seulement.

**Vérifié** : `cargo test` (27 tests du module : transformations, profils, base, format portable, décodage HID étendu), `npm run test:controller` (12 tests : réaffectation, conflits, courbes identiques au moteur, dérive, bouton bloqué, bibliothèque), `tsc`, `oxlint`, build Vite. Sur ce PC (ViGEmBus 1.21) : manette virtuelle relue par XInput, profil A → B / LT ↔ RT relu tel qu'un jeu le voit, et moteur complet avec une manette « physique » simulée (tests `--ignored` : `virtual_pad_end_to_end`, `profile_reaches_xinput`, `engine_remaps_a_physical_pad`). Non vérifié : avec une vraie manette Xbox, DualSense ou DualShock 4 (aucune branchée pendant le développement), dans un vrai jeu, le renvoi des vibrations, et le rendu de la page dans l'application.

### Version 0.2.44 – Nouvelle fenêtre « Mise à jour disponible » (17/12/2026)

- La fenêtre affichée au lancement quand une nouvelle version du Hub est publiée est redessinée : icône du Hub, titre, « Gaming Hub vX.Y.Z » en couleur d'accent, nouveautés regroupées par catégorie avec une puce de couleur (bleu : Nouvelle fonctionnalité, violet : Amélioration, turquoise : Correction) et le détail de chaque note en dessous, fond légèrement strié, séparateur puis boutons « Plus tard » (contour) et « Mettre à jour maintenant » (plein). La progression du téléchargement s'affiche dans la carte pendant l'installation.
- `HubUpdateCard` (affichage seul) est séparé de `HubUpdatePrompt` (recherche de la mise à jour) ; `groupNotes` (`hubUpdateService.ts`) regroupe les notes de RELEASE_NOTES.md par catégorie ; `Modal` accepte un élément au-dessus du titre (`lead`). La fenêtre « Activer la mesure des FPS », qui partageait les anciens styles, est inchangée.

**Vérifié** : `tsc`, `oxlint`, build Vite, rendu de la carte (thèmes sombre et clair, installation en cours) capturé dans Edge. Non vérifié : l'apparition réelle de la fenêtre au lancement avec une vraie mise à jour publiée.

### Version 0.2.45 – GH Coins et Gaming Hub Store (17/12/2026)

- Nouvelle monnaie virtuelle GH Coins (GHC), gratuite, gagnée uniquement en progressant : trophées (Bronze 10, Argent 25, Or 50, Platine 100, Légendaire 250, une seule fois par compte), défis hebdomadaires (15/35/75), défis de saison, événements, objectifs communautaires et récompenses spéciales. Les trophées et défis déjà obtenus sont payés rétroactivement. Les anciens « crédits » (XP − dépenses) sont remplacés ; les objets déjà achetés restent possédés.
- Serveur (migration `20270103000000_gh_coins.sql`, sans suppression de données) : portefeuille `coin_wallets` (solde ≥ 0, solde = gagné − dépensé), journal `coin_ledger` unique par source (aucune récompense deux fois), achats atomiques `buy_cosmetic` (refus si solde insuffisant, déjà possédé, niveau trop bas, hors vente), `save_loadout` validé, `coin_history`, `store_catalog`, `store_collections`, `coin_campaigns`. Tables fermées au client ; tout passe par des fonctions SECURITY DEFINER. Raretés d'objets Commun/Rare/Épique/Légendaire, rareté de trophée Légendaire, collections Cyberpunk/Neon/Space/Racing/Halloween/Winter (limitées dans le temps, objets retirés conservés dans l'inventaire).
- Interface : pastille GH Coins dans la barre du haut, notification animée des gains, page « Gaming Hub Store » (Boutique, Collections, Personnaliser, Mon inventaire, Gagner, Historique) avec fiche d'objet, essai avant achat et confirmation, éditeur de profil avec aperçu en direct (bannière, avatar, cadre, fond, titre, effets, couleur, thème, 3 trophées favoris), profil joueur habillé selon les réglages de confidentialité.

**Vérifié** : `tsc`, `oxlint`, build Vite, `npm run test:db` (nouvelle suite coins : 76 vérifications — barème, unicité, rétroactivité, campagnes, achats, double achat, solde insuffisant, annulation atomique, inventaire, équipement, multi-session, confidentialité ; trophées/XP/niveaux/profils toujours verts). Non vérifié : rendu réel dans l'application, navigation à la manette dans la boutique, migration sur le projet Supabase.

### Version 0.2.46 – Correctifs d'affichage du Gaming Hub Store (17/12/2026)

- Migration `20270103000000_gh_coins.sql` appliquée sur le projet Supabase de production (87 objets, 7 collections, 6 campagnes ; les 8 objets déjà possédés sont conservés).
- La bannière choisie dans l'éditeur ou essayée depuis la boutique s'affiche enfin sur la carte de profil : le dégradé par défaut de `.pcard__banner` passait après le style de la bannière et l'écrasait ; il ne s'applique plus qu'en l'absence de bannière (`:not(.gh-banner)`).
- Les badges sont centrés dans leur aperçu (fiche d'objet, vignettes) : ils étaient posés sur une ligne de texte, donc remontés.

**Vérifié** : `tsc`, `oxlint`, build Vite, rendu de la carte (bannière « Ligne d'arrivée ») et des aperçus de badge capturé dans Edge. Non vérifié : dans l'application elle-même.

### Version 0.2.47 – Guides du Hub et du Social mis à jour (17/12/2026)

- **Guide de bienvenue Gaming** : nouvelle étape « Progression » (huit étapes au lieu de sept), avec une démonstration à onglets : trophées du Bronze au Légendaire et leurs GH Coins, niveau et défis de la semaine, solde et objets du Gaming Hub Store (vrais visuels et prix du catalogue), Gaming Wrapped (temps de jeu et jeu le plus joué réels, sinon des tirets). Étape Personnalisation : la manette et ses profils par jeu sont cités.
- **Guide du Social** : l'étape Profil cite les objets du Gaming Hub Store et les trophées favoris ; la démonstration de profil essaie trois bannières du Store, montre le niveau, un titre et trois trophées mis en avant. Nouvelle étape « Progression » avec un classement fictif entre amis (semaine, mois, depuis toujours) où « Vous » est mis en avant, et le rappel du classement général facultatif et des réglages de visibilité.
- Les étapes enregistrées restent compatibles (le serveur accepte jusqu'à 30 étapes).

**Vérifié** : `tsc`, `oxlint`, build Vite, rendu des démonstrations (quatre onglets Progression, classement, bannière « Ligne d'arrivée » sur le profil) capturé dans Edge. Non vérifié : le parcours complet des guides dans l'application et à la manette.

### Version 0.2.48 – Quick Menu : messages lisibles, clavier virtuel, pastilles du dock (17/12/2026)

- **Messages envoyés illisibles dans le Quick Menu** : les bulles « moi » avaient un fond `var(--accent)` et un texte blanc forcé ; la couleur d'accent par défaut étant le blanc, elles apparaissaient comme des bulles blanches vides. Le fond mêle maintenant l'accent à la surface (`color-mix`) et le texte suit le thème : lisible quelle que soit la couleur d'accent, en thème sombre comme clair.
- **Clavier virtuel dans le Quick Menu** : A sur un champ de texte (message à un ami…) ouvre le clavier virtuel du Hub, affiché dans le menu ; la navigation reste confinée au clavier, la première touche est sélectionnée d'emblée. Raccourcis : X effacer, Y espace, LB/RB curseur, Select majuscule, Start ou « OK » envoie le message (soumission du formulaire), B ferme le clavier sans quitter la conversation. Barre d'aide adaptée. `VirtualKeyboard` accepte un conteneur (`container`) ; `useQuickMenuNav` gagne `onTextField` et `onPadButton`.
- **Deux ronds verts sur l'avatar du dock** : le compteur de notifications non lues de la section Profil utilisait le même point vert que le nombre d'amis en ligne, collé à la pastille de statut de l'avatar. Le point vert est réservé aux amis en ligne ; les autres compteurs (notifications, mises à jour) deviennent une pastille rouge numérotée en haut à droite de l'icône.

**Vérifié** : `tsc`, `oxlint`, build Vite, rendu des bulles (accent blanc) et du clavier dans le Quick Menu capturé dans Edge. Non vérifié : la saisie à la manette dans le vrai Quick Menu en jeu.

### Version 0.2.49 – Quick Menu : musique à la manette, section Performances, jeu en pause (17/12/2026)

- **Musique à la manette**, depuis n'importe quelle section du Quick Menu : LT / RT passent au morceau précédent / suivant, le stick droit (↑ / ↓, maintien = répétition) règle par pas de 5 % le volume du lecteur dans le mélangeur de Windows (Spotify, navigateur…), sinon le volume général ; Y met en pause comme avant. Une notification confirme (« Spotify : 45 % », « Morceau suivant »). `quickmenu/pad.rs` lit désormais les gâchettes (appui au-delà de 60 %, relâché sous 30 %) et le stick droit (événements `stick` `rs_up` / `rs_down`) ; la fusion des manettes garde aussi le stick droit et les gâchettes. Barre d'aide complétée.
- **Nouvelle section « Performances »** dans le dock (entre Musique et Téléchargements) : FPS en grand, moyenne et minimum de la dernière minute, temps d'image, courbe des FPS, saccades et gels, jauges du processeur (charge, température, fréquence, cœur le plus chargé) et de la carte graphique (charge, température et point chaud, fréquence, consommation, mémoire vidéo), mémoire du système et du jeu. Mêmes mesures que la page Performances (`perf_status`) ; sans analyse en cours : « Mesurer ce jeu » ou « Ouvrir Performances ». La couleur des jauges suit la température, pas la charge (une carte graphique à 95 % est normale en jeu).
- **Le jeu ne bouge plus derrière le menu** (nouveau réglage Paramètres › Quick Menu › Pendant le menu, « Mettre en pause » par défaut) :
  - *Mettre en pause* : les processus du jeu au premier plan (reconnu dans la bibliothèque, jamais le Hub ni un lanceur) sont suspendus à l'ouverture (`NtSuspendProcess`) et repris à la fermeture, avant de lui rendre le focus ; jamais quand un anti-triche tourne (Easy Anti-Cheat, BattlEye, Vanguard, FACEIT, EA AntiCheat, PunkBuster) ni en plein écran exclusif. Reprise garantie à chaque fermeture, avant « Fermer le jeu », à la sortie du Hub et en cas de plantage (crochet de panique). Le menu affiche « Jeu en pause », ou « Jeu non suspendu (anti-triche) ». Un jeu suspendu n'est pas signalé « ne répond plus ».
  - *Bloquer la manette* : la manette virtuelle du Hub (remapping actif) envoie un état neutre tant que le menu est ouvert (aussi en mode pause).
  - *Laisser tourner* : comportement d'avant.
- Guide de bienvenue : la démonstration de l'overlay cite la musique à la manette et la section Performances.

**Vérifié** : `cargo check`, `cargo test` (nouveau test gâchettes et stick droit), `tsc`, `oxlint`, build Vite, rendu de la section Performances avec des mesures simulées capturé dans Edge. Non vérifié : en jeu réel (suspension et reprise du jeu, gâchettes et stick droit lus pendant le menu, volume de Spotify).

### Version 0.2.50 – E-mails de compte : moins de spam, pop-up « pensez aux courriers indésirables » (17/12/2026)

- **Pop-up après chaque envoi d'e-mail de compte** (`friends/EmailSentDialog.tsx`) : inscription, renvoi de la vérification, mot de passe oublié, changement d'adresse (envoi et renvoi). Elle rappelle l'adresse et prévient que l'e-mail peut arriver dans les courriers indésirables, et conseille de le marquer « Non spam » pour que les suivants arrivent en boîte de réception. Fermeture par « Compris », Échap / B ou clic à l'extérieur.
- **E-mails moins « suspects » pour les filtres** (fonction `auth-email`, à redéployer) : plus de texte caché (aperçu `display:none`), plus de « merci de ne pas y répondre » ; `Reply-To` vers l'adresse d'envoi réelle ; en-têtes `X-Entity-Ref-ID` (pas de regroupement en conversation), `Auto-Submitted` et `X-Auto-Response-Suppress`.
- Limite connue : l'envoi part d'une adresse Gmail gratuite avec des liens vers github.io ; seul un nom de domaine à soi (Resend + SPF / DKIM / DMARC, déjà prévu dans `mail-config.ts`) garantit la boîte de réception.

**Vérifié** : `npm run test:auth-email`, `tsc`. Non vérifié : arrivée réelle en boîte de réception après redéploiement.


### Version 0.2.51 – Developer Console : administration centrale de Gaming Hub (17/12/2026)

- **Console web privée** (`console/`, lancée seulement en local : `npm run console:dev`, http://localhost:5190, aucun lien public) : Overview (indicateurs, services, alertes, tendances, heures d'activité, usage des fonctionnalités, plateformes, métadonnées de messagerie), Live Activity (flux SSE et joueurs en ligne), Users (recherche, filtres, fiche, avertissement / suspension / bannissement / réactivation, déconnexion forcée, réinitialisations, GH Coins, trophées et objets), Roles & Permissions (matrice, rôles personnalisés, comptes d'administration), Economy (registre complet, ajustements et corrections tracés), Trophies, Badges, Store, Reports, Logs (filtres, export), Monitoring (sondes et latences), Audit (chaîne vérifiable), Settings (fonctionnalités, maintenance, annonces, événements, versions). Interface sombre dense, React + Vite, sans secret.
- **Backend** (`20270104000000_developer_console.sql`, fonction Edge `admin-api`) : authentification séparée des comptes joueurs (PBKDF2, 2FA TOTP obligatoire, verrouillage, sessions de 15 min d'inactivité), permissions vérifiées par la base à chaque appel (`console.call` → `console.need`), premier Super Admin créé uniquement par SQL. Audit chaîné SHA-256 et inaltérable ; GH Coins modifiés seulement par une ligne de registre `admin` (ancien et nouveau solde, motif, administrateur) ; journaux nettoyés des jetons, mots de passe et e-mails.
- **Confidentialité garantie par les privilèges PostgreSQL** : le rôle de la console ne peut lire ni le texte des messages, ni les GIF / stickers, ni les images, pièces jointes, noms de groupes ou fichiers ; seulement des métadonnées. Exception encadrée : les messages qu'un joueur joint lui-même à un signalement (permission dédiée, motif écrit, audit).
- **Côté Hub** : `hub_heartbeat` (version, système, état du compte → fermeture de session et motif si suspendu, banni ou déconnecté), bandeaux maintenance / version minimale / annonces (`HubNotices`), badges créés depuis la console (`cosmetic_art`), bouton « Signaler » sur le profil d'un joueur (messages reçus à joindre au choix), erreurs du launcher remontées (`report_client_log`), corrections « Correction Gaming Hub » dans l'historique des GH Coins. Fonctionnalités coupées (boutique, messagerie, création de groupes) refusées par le serveur.
- Mise en place : `console/README.md` (migration, rôle `gh_console`, secrets `CONSOLE_DB_URL`, `CONSOLE_TOTP_KEY`, `CONSOLE_ORIGINS`, déploiement `admin-api --no-verify-jwt`, premier Super Admin).

**Vérifié** : `console.test.mjs` et `admin-api.test.mjs` (ajoutés à `npm run test:db`), tests hub, coins, wrapped, manette ; `tsc` du Hub et de la console, build de la console. Déployé : migration et fonction `admin-api` sur Supabase (connexion vérifiée). Échec préexistant, sans lien : `trophies.test.mjs` « récompense de niveau annoncée (Pourpre, niveau 5) ».


### Version 0.2.52 – Developer Console : connexion corrigée, téléchargements du Hub ; fenêtre de signalement (17/12/2026)

- **admin-api** : les paramètres JSON sont transmis en texte (`$n::text::jsonb`) ; le pilote `postgres` les réencodait sinon en chaîne JSON (`cannot delete from scalar`), ce qui bloquait l'ouverture de la console après la 2FA. Erreurs 500 consignées dans le journal de la fonction (type et message seulement). Redéployée.
- **Console** : en cas d'échec après la vérification du code, message et retour à l'écran de connexion (plus de boucle). Script `console:hash-password` : questions visibles, saisie masquée, fermeture automatique.
- **Console › Overview** : panneau « Téléchargements du Hub (GitHub) » (`pages/Downloads.tsx`) : installations par le lien de téléchargement (`GamingHub-Setup.exe`), mises à jour téléchargées (installateurs versionnés), vérifications de mise à jour (`latest.json`), détail par version ; API publique de GitHub, mise en cache 10 min.
- **Hub** : fenêtre « Signaler » rendue à la racine du document (les cartes du profil passaient par-dessus), hauteur limitée à l'écran.

**Vérifié** : `admin-api.test.mjs`, `tsc` du Hub et de la console ; connexion à la fonction en ligne (401 attendu sans session).


### Version 0.2.53 – Annonces, maintenance et fonctionnalités appliquées en direct (17/12/2026)

- **Migration `20270105000000_hub_status_realtime.sql`** (appliquée en production) : toute modification des annonces ou des réglages publiés (`announcements`, `platform_config`) envoie un signal Realtime *broadcast* `changed` sur le canal public `hub-status`, **sans aucune donnée** (les tables restent illisibles : l'adresse de l'administrateur auteur n'est jamais exposée). `hub_status()` renvoie aussi `next_change_at`, la prochaine heure où l'état change tout seul (annonce ou maintenance programmée qui commence ou se termine).
- **Hub** (`hubStatusService`) : écoute du canal `hub-status` → relecture immédiate de l'état (et des visuels de badges) ; relecture pile à `next_change_at`, au retour de la connexion, au retour sur la fenêtre et à chaque reconnexion du temps réel ; relecture toutes les 5 minutes gardée en filet de sécurité.

**Vérifié** : `console.test.mjs` (signal envoyé à chaque changement, vide, annonce programmée invisible avant l'heure, échéance annoncée), tests hub, coins, wrapped, `tsc`. Non vérifié : réception du signal dans le Hub installé (dépend de l'accès public aux canaux Realtime, activé par défaut).


### Version 0.2.54 – Réouverture du Hub après une mise à jour ; surveillance des fonctions facultatives (17/12/2026)

- **Réouverture après mise à jour** : l'installateur relance le Hub avec les arguments de la session précédente. Un Hub démarré avec Windows revenait donc avec `--autostart` et n'ouvrait que la petite question « Envie de jouer aujourd'hui ? » (ou rien de visible) : le joueur devait relancer le Hub à la main. Le premier lancement d'une nouvelle version (`startup::first_run_of_version`, clé `last_run_version`) ouvre désormais toujours le Hub. Effectif pour les mises à jour faites à partir de cette version.
- **Developer Console › Monitoring** : les fonctions facultatives (`steam-presence`, `steam-library`, `gif-search`) absentes du projet (404) sont « Non déployé » au lieu d'« Indisponible », sans alerte ni « Erreur technique » répétée dans le flux d'activité. `admin-api` redéployée.

**Vérifié** : `cargo test` (premier lancement de chaque version détecté une seule fois), `cargo check`, `admin-api.test.mjs`, `tsc` de la console. Non vérifié : mise à jour réelle sur un PC démarré avec Windows.


### Version 0.2.55 – Developer Console : gestion de l'XP et des niveaux (17/12/2026)

- **Migration `20270106000000_console_xp.sql`** (appliquée en production) : type `admin` dans `xp_ledger` (montant positif ou négatif, ±2 000 000) ; permission `progress.adjust` (« Progression : modifier l'XP et le niveau »), ajoutée au rôle Admin ; `console.api_xp_adjust` : ajouter, retirer, fixer le total d'XP ou fixer le niveau (1 à 99, total exact de `level_floor`), verrou par joueur, total jamais négatif, niveau recalculé (`refresh_progress`), audit `xp.<mode>` (avant / après). Le joueur voit « Ajustement de l'équipe Gaming Hub » ; le motif de l'administrateur reste dans l'audit.
- **Console › fiche joueur** : bouton « Modifier l'XP / le niveau » (raccourcis Max et 1, aperçu du niveau et de l'XP obtenus), historique d'XP signé (ajustements négatifs, badge « console »).
- **Hub** : historique d'XP compatible avec les ajustements (icône bouclier, montant négatif possible).

**Vérifié** : `console.test.mjs` (13 cas XP : permissions, niveau 99, retour au niveau 10, ajout, total négatif refusé, niveau 100 refusé, audit, historique du joueur sans motif interne, écriture directe refusée), tests hub, coins, wrapped, `tsc` du Hub et de la console. Échec préexistant inchangé : `trophies.test.mjs` « récompense de niveau annoncée ».
