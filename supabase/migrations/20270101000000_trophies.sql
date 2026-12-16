-- Gaming Hub : trophées, niveaux et XP, défis hebdomadaires, récompenses
-- cosmétiques, classements. À exécuter après
-- 20261231000000_direct_conversations.sql.
--
-- Principes :
--   - Catalogues configurables : un trophée, un défi ou une récompense est
--     une ligne (`trophy_definitions`, `challenge_definitions`,
--     `cosmetic_items`). Sa condition est une mesure nommée (`metric`) et un
--     seuil : ajouter un trophée ne demande ni nouvelle fonction ni nouvelle
--     version du launcher (icône inconnue : icône générique).
--   - Tout est évalué ici, côté serveur (`sync_trophies`) : amis, groupes et
--     messages sont lus dans les tables du service ; les lancements et les
--     sessions de jeu, que seul le PC du joueur connaît, sont déclarés par le
--     launcher puis bornés (dates plausibles, pas de chevauchement, fenêtre
--     de 90 jours, rien d'avant la création du compte).
--   - Pas de doublon : une ligne par trophée débloqué, une ligne par source
--     d'XP (`xp_ledger.source` unique : « trophy:<id> »,
--     « challenge:<semaine>:<id> », « daily:login:<jour> »…). Évaluations
--     concurrentes sérialisées par un verrou consultatif par joueur.
--   - Pas d'XP infinie : les trophées et découvertes ne rapportent qu'une
--     fois, les défis une fois par semaine, l'activité régulière une fois par
--     jour et par type ; les messages comptent au plus 60 par jour, seulement
--     dans une conversation à plusieurs.
--   - Tables illisibles directement : tout passe par les fonctions
--     ci-dessous, qui appliquent la confidentialité (« Trophées » : tout le
--     monde, amis ou moi seul, plafonné par l'accès au profil ; blocage
--     respecté) et l'inscription volontaire au classement général.

/* ------------------------------------------------------------------ */
/* Catalogues                                                          */
/* ------------------------------------------------------------------ */

create table public.trophy_definitions (
  id          text primary key check (id ~ '^[a-z0-9_]{2,40}$'),
  category    text not null check (category in ('discovery', 'social', 'gaming', 'progression')),
  rarity      text not null check (rarity in ('bronze', 'silver', 'gold', 'platinum')),
  name        text not null check (char_length(name) between 1 and 60),
  description text not null check (char_length(description) between 1 and 200),
  -- Glyphe dessiné par le launcher (inconnu : glyphe générique).
  icon        text not null check (icon ~ '^[a-z0-9_]{1,30}$'),
  xp          integer not null check (xp between 0 and 5000),
  metric      text not null check (metric ~ '^[a-z_]{2,40}$'),
  threshold   integer not null check (threshold >= 1),
  -- Secret : nom et description masqués tant qu'il n'est pas débloqué.
  hidden      boolean not null default false,
  sort        integer not null default 0,
  active      boolean not null default true
);

create table public.challenge_definitions (
  id          text primary key check (id ~ '^[a-z0-9_]{2,40}$'),
  difficulty  text not null check (difficulty in ('easy', 'medium', 'hard')),
  -- Deux défis d'une même famille ne tombent jamais la même semaine.
  family      text not null check (family ~ '^[a-z_]{2,30}$'),
  name        text not null check (char_length(name) between 1 and 60),
  description text not null check (char_length(description) between 1 and 200),
  icon        text not null check (icon ~ '^[a-z0-9_]{1,30}$'),
  metric      text not null check (metric ~ '^[a-z_]{2,40}$'),
  target      integer not null check (target >= 1),
  -- Affichage de la progression : nombre, ou minutes (« 2 h 10 / 5 h »).
  unit        text not null default 'count' check (unit in ('count', 'minutes')),
  xp          integer not null check (xp between 0 and 2000),
  active      boolean not null default true
);

create table public.cosmetic_items (
  id          text primary key check (id ~ '^[a-z0-9_]{2,40}$'),
  kind        text not null check (kind in ('frame', 'badge', 'background', 'color', 'title', 'icon', 'effect')),
  name        text not null check (char_length(name) between 1 and 40),
  description text not null check (char_length(description) between 1 and 160),
  rarity      text not null check (rarity in ('bronze', 'silver', 'gold', 'platinum')),
  -- default : offert ; level : niveau atteint ; trophy : trophée obtenu ;
  -- shop : acheté avec des crédits (niveau minimal possible).
  unlock      text not null check (unlock in ('default', 'level', 'trophy', 'shop')),
  level_required  integer not null default 1 check (level_required between 1 and 99),
  trophy_required text references public.trophy_definitions (id),
  cost        integer not null default 0 check (cost between 0 and 100000),
  sort        integer not null default 0,
  active      boolean not null default true,
  check ((unlock = 'trophy') = (trophy_required is not null)),
  check ((unlock = 'shop') = (cost > 0))
);

/* ------------------------------------------------------------------ */
/* Données des joueurs                                                 */
/* ------------------------------------------------------------------ */

create table public.player_trophies (
  user_id     uuid not null references public.profiles (id) on delete cascade,
  trophy_id   text not null references public.trophy_definitions (id) on delete cascade,
  unlocked_at timestamptz not null default now(),
  primary key (user_id, trophy_id)
);
create index player_trophies_trophy on public.player_trophies (trophy_id);

-- Historique des XP : une ligne par source, jamais deux fois la même.
create table public.xp_ledger (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  source     text not null check (char_length(source) between 3 and 120),
  kind       text not null check (kind in ('trophy', 'challenge', 'daily', 'discovery')),
  amount     integer not null check (amount between 1 and 5000),
  reason     text not null check (char_length(reason) between 1 and 120),
  created_at timestamptz not null default now(),
  unique (user_id, source)
);
create index xp_ledger_user_time on public.xp_ledger (user_id, created_at desc);

-- Défis de la semaine (lundi 00:00 UTC), les mêmes pour tous.
create table public.weekly_challenges (
  week_start   date not null,
  challenge_id text not null references public.challenge_definitions (id) on delete cascade,
  slot         smallint not null,
  primary key (week_start, challenge_id)
);

create table public.challenge_progress (
  user_id      uuid not null references public.profiles (id) on delete cascade,
  week_start   date not null,
  challenge_id text not null,
  progress     integer not null default 0 check (progress >= 0),
  completed_at timestamptz,
  updated_at   timestamptz not null default now(),
  primary key (user_id, week_start, challenge_id),
  foreign key (week_start, challenge_id) references public.weekly_challenges (week_start, challenge_id) on delete cascade
);

-- Objets possédés ; `paid` : crédits dépensés (0 si gagné).
create table public.player_cosmetics (
  user_id     uuid not null references public.profiles (id) on delete cascade,
  item_id     text not null references public.cosmetic_items (id) on delete cascade,
  paid        integer not null default 0 check (paid >= 0),
  acquired_at timestamptz not null default now(),
  primary key (user_id, item_id)
);

-- Objets portés (un par emplacement).
create table public.cosmetic_loadout (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  frame      text references public.cosmetic_items (id) on delete set null,
  badge      text references public.cosmetic_items (id) on delete set null,
  background text references public.cosmetic_items (id) on delete set null,
  color      text references public.cosmetic_items (id) on delete set null,
  title      text references public.cosmetic_items (id) on delete set null,
  icon       text references public.cosmetic_items (id) on delete set null,
  effect     text references public.cosmetic_items (id) on delete set null,
  updated_at timestamptz not null default now()
);

-- Qui voit mes trophées ; présence au classement général (volontaire).
create table public.trophy_settings (
  user_id            uuid primary key references public.profiles (id) on delete cascade,
  visibility         text not null default 'friends' check (visibility in ('public', 'friends', 'private')),
  global_leaderboard boolean not null default false,
  updated_at         timestamptz not null default now()
);

-- Résumé tenu par `sync_trophies` (classements rapides).
create table public.player_progress (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  xp         integer not null default 0,
  level      integer not null default 1,
  trophies   integer not null default 0,
  challenges integer not null default 0,
  synced_at  timestamptz
);

-- Sections du Hub déjà ouvertes (trophée Explorateur, XP de découverte).
create table public.hub_discoveries (
  user_id       uuid not null references public.profiles (id) on delete cascade,
  section       text not null,
  discovered_at timestamptz not null default now(),
  primary key (user_id, section)
);

-- Jeux lancés depuis le Hub.
create table public.game_launches (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  game_key    text not null check (char_length(game_key) between 3 and 140),
  launched_at timestamptz not null default now()
);
create index game_launches_user on public.game_launches (user_id, launched_at desc);

-- Sessions de jeu mesurées par le Hub (indépendantes de la bibliothèque
-- publiée et de sa confidentialité ; jamais montrées aux autres).
create table public.play_sessions (
  user_id     uuid not null references public.profiles (id) on delete cascade,
  started_at  timestamptz not null,
  game_key    text not null check (char_length(game_key) between 3 and 140),
  minutes     integer not null check (minutes between 1 and 1440),
  reported_at timestamptz not null default now(),
  primary key (user_id, started_at)
);

-- Jeux de la bibliothèque (clés seulement), pour les trophées de collection.
create table public.trophy_library (
  user_id  uuid not null references public.profiles (id) on delete cascade,
  game_key text not null check (char_length(game_key) between 3 and 140),
  primary key (user_id, game_key)
);
create table public.trophy_reports (
  user_id     uuid primary key references public.profiles (id) on delete cascade,
  reported_at timestamptz not null default now()
);

do $$
declare
  t text;
begin
  foreach t in array array[
    'trophy_definitions', 'challenge_definitions', 'cosmetic_items', 'player_trophies', 'xp_ledger',
    'weekly_challenges', 'challenge_progress', 'player_cosmetics', 'cosmetic_loadout', 'trophy_settings',
    'player_progress', 'hub_discoveries', 'game_launches', 'play_sessions', 'trophy_library', 'trophy_reports'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end;
$$;

/* ------------------------------------------------------------------ */
/* Contenu initial (relancer la migration met les textes à jour)       */
/* ------------------------------------------------------------------ */

insert into public.trophy_definitions (id, category, rarity, name, description, icon, xp, metric, threshold, hidden, sort) values
  -- Découverte
  ('welcome',          'discovery',   'bronze',   'Bienvenue',              'Créer son compte Gaming Hub.',                                   'door',      15,  'account',            1,   false, 10),
  ('first_launch',     'discovery',   'bronze',   'Premier lancement',      'Lancer un premier jeu depuis Gaming Hub.',                       'play',      20,  'launches',           1,   false, 20),
  ('collector',        'discovery',   'bronze',   'Collectionneur',         'Avoir 5 jeux dans sa bibliothèque.',                             'stack',     20,  'library',            5,   false, 30),
  ('calling_card',     'discovery',   'bronze',   'Carte de visite',        'Donner un avatar et une description à son profil.',              'card',      15,  'profile_ready',      1,   false, 40),
  ('stylish',          'discovery',   'bronze',   'Signature',              'Porter une première récompense cosmétique.',                     'brush',     15,  'cosmetics_equipped', 1,   false, 50),
  ('explorer',         'discovery',   'silver',   'Explorateur',            'Ouvrir chacune des 10 sections du Hub.',                         'compass',   60,  'sections',           10,  false, 60),
  -- Social
  ('first_contact',    'social',      'bronze',   'Premier contact',        'Ajouter un premier ami.',                                        'handshake', 20,  'friends',            1,   false, 110),
  ('sociable',         'social',      'bronze',   'Sociable',               'Rejoindre un groupe.',                                           'group',     20,  'groups_joined',      1,   false, 120),
  ('founder',          'social',      'bronze',   'Créateur',               'Créer son premier groupe.',                                      'flag',      25,  'groups_created',     1,   false, 130),
  ('messenger',        'social',      'silver',   'Messager',               'Envoyer 100 messages dans des conversations.',                   'bubble',    60,  'messages',           100, false, 140),
  ('community',        'social',      'silver',   'Communauté',             'Écrire 20 messages dans un groupe où au moins deux autres membres participent.', 'chorus', 75, 'active_discussion', 1, false, 150),
  ('well_surrounded',  'social',      'silver',   'Bien entouré',           'Compter 10 amis.',                                               'crowd',     80,  'friends',            10,  false, 160),
  ('chatterbox',       'social',      'gold',     'Intarissable',           'Envoyer 1 000 messages dans des conversations.',                 'megaphone', 200, 'messages',           1000,false, 170),
  -- Gaming
  ('regular',          'gaming',      'silver',   'Joueur régulier',        'Jouer depuis le Hub 7 jours différents.',                        'calendar',  60,  'play_days',          7,   false, 210),
  ('multigaming',      'gaming',      'silver',   'Multigaming',            'Jouer à 5 jeux différents depuis le Hub.',                       'dice',      50,  'played_games',       5,   false, 220),
  ('warm_up',          'gaming',      'bronze',   'Échauffement',           'Cumuler 10 heures de jeu mesurées par le Hub.',                  'hourglass', 30,  'play_hours',         10,  false, 230),
  ('marathon',         'gaming',      'silver',   'Marathon',               'Jouer 4 heures d''affilée.',                                     'runner',    70,  'longest_session',    240, true,  240),
  ('no_life',          'gaming',      'gold',     'No Life',                'Cumuler 50 heures de jeu mesurées par le Hub.',                  'moon',      200, 'play_hours',         50,  false, 250),
  ('faithful',         'gaming',      'gold',     'Fidèle',                 'Jouer au même jeu 30 jours différents.',                         'heart',     220, 'same_game_days',     30,  false, 260),
  ('timeless',         'gaming',      'platinum', 'Hors du temps',          'Cumuler 250 heures de jeu mesurées par le Hub.',                 'infinity',  600, 'play_hours',         250, false, 270),
  -- Progression
  ('confirmed_collector','progression','silver',  'Collectionneur confirmé','Avoir 20 jeux dans sa bibliothèque.',                            'vault',     60,  'library',            20,  false, 310),
  ('first_challenge',  'progression', 'bronze',   'Défi relevé',            'Réussir un premier défi hebdomadaire.',                          'target',    20,  'challenges',         1,   false, 320),
  ('perfect_week',     'progression', 'silver',   'Semaine parfaite',       'Réussir tous les défis d''une même semaine.',                    'check',     100, 'perfect_weeks',      1,   false, 330),
  ('veteran',          'progression', 'silver',   'Vétéran',                'Atteindre le niveau 10.',                                        'chevrons',  100, 'level',              10,  false, 340),
  ('challenge_hunter', 'progression', 'gold',     'Chasseur de défis',      'Réussir 25 défis hebdomadaires.',                                'crosshair', 200, 'challenges',         25,  false, 350),
  ('elite',            'progression', 'gold',     'Élite',                  'Atteindre le niveau 25.',                                        'wings',     250, 'level',              25,  false, 360),
  ('legend',           'progression', 'platinum', 'Légende',                'Atteindre le niveau 50.',                                        'crown',     1000,'level',              50,  false, 370),
  ('hub_platinum',     'progression', 'platinum', 'Platine Gaming Hub',     'Débloquer tous les trophées bronze, argent et or.',              'diamond',   1000,'hub_completion',     1,   false, 380)
on conflict (id) do update set
  category = excluded.category, rarity = excluded.rarity, name = excluded.name, description = excluded.description,
  icon = excluded.icon, xp = excluded.xp, metric = excluded.metric, threshold = excluded.threshold,
  hidden = excluded.hidden, sort = excluded.sort;

insert into public.challenge_definitions (id, difficulty, family, name, description, icon, metric, target, unit, xp) values
  ('games_2',     'easy',   'variety',  'Petit tour',          'Jouer à 2 jeux différents depuis le Hub.',               'dice',      'played_games',      2,   'count',   40),
  ('play_1h',     'easy',   'playtime', 'Mise en jambes',      'Jouer pendant 1 heure.',                                 'hourglass', 'play_minutes',      60,  'minutes', 40),
  ('messages_15', 'easy',   'messages', 'Prendre des nouvelles','Envoyer 15 messages.',                                  'bubble',    'messages',          15,  'count',   40),
  ('days_2',      'easy',   'days',     'Retour en jeu',       'Jouer 2 jours différents.',                              'calendar',  'play_days',         2,   'count',   40),
  ('games_3',     'medium', 'variety',  'Touche-à-tout',       'Lancer 3 jeux différents.',                              'dice',      'played_games',      3,   'count',   100),
  ('play_5h',     'medium', 'playtime', 'Session sérieuse',    'Jouer pendant 5 heures.',                                'hourglass', 'play_minutes',      300, 'minutes', 120),
  ('friends_2',   'medium', 'friends',  'Nouvelles têtes',     'Ajouter 2 nouveaux amis.',                               'handshake', 'friends',           2,   'count',   100),
  ('messages_50', 'medium', 'messages', 'Bavard',              'Envoyer 50 messages.',                                   'bubble',    'messages',          50,  'count',   90),
  ('groups_3',    'medium', 'groups',   'Tour des groupes',    'Participer à 3 discussions de groupe.',                  'group',     'group_discussions', 3,   'count',   110),
  ('days_4',      'medium', 'days',     'Assidu',              'Jouer 4 jours différents.',                              'calendar',  'play_days',         4,   'count',   100),
  ('play_12h',    'hard',   'playtime', 'Semaine intense',     'Jouer pendant 12 heures.',                               'moon',      'play_minutes',      720, 'minutes', 220),
  ('days_6',      'hard',   'days',     'Inarrêtable',         'Jouer 6 jours différents.',                              'calendar',  'play_days',         6,   'count',   200),
  ('games_6',     'hard',   'variety',  'Grand écart',         'Jouer à 6 jeux différents.',                             'dice',      'played_games',      6,   'count',   200),
  ('trophies_3',  'hard',   'trophies', 'Chasse aux trophées', 'Débloquer 3 trophées Gaming Hub.',                       'trophy',    'trophies',          3,   'count',   200),
  ('messages_150','hard',   'messages', 'Animateur',           'Envoyer 150 messages.',                                  'megaphone', 'messages',          150, 'count',   180)
on conflict (id) do update set
  difficulty = excluded.difficulty, family = excluded.family, name = excluded.name, description = excluded.description,
  icon = excluded.icon, metric = excluded.metric, target = excluded.target, unit = excluded.unit, xp = excluded.xp;

insert into public.cosmetic_items (id, kind, name, description, rarity, unlock, level_required, trophy_required, cost, sort) values
  -- Cadres d'avatar
  ('frame_bronze',    'frame',      'Cadre bronze',        'Un liseré cuivré, pour ses premiers pas.',                    'bronze',   'level',  3,  null,             0,    10),
  ('frame_silver',    'frame',      'Cadre argent',        'Liseré argenté des joueurs confirmés.',                       'silver',   'level',  10, null,             0,    20),
  ('frame_gold',      'frame',      'Cadre or',            'Liseré doré, réservé à l''élite.',                             'gold',     'level',  25, null,             0,    30),
  ('frame_platinum',  'frame',      'Cadre platine',       'La marque des légendes.',                                     'platinum', 'trophy', 1,  'legend',         0,    40),
  ('frame_circuit',   'frame',      'Cadre circuit',       'Pistes gravées tout autour de l''avatar.',                     'silver',   'shop',   5,  null,             800,  50),
  ('frame_neon',      'frame',      'Cadre néon',          'Un tube lumineux qui souligne l''avatar.',                     'gold',     'shop',   12, null,             1500, 60),
  -- Badges (à côté du pseudo)
  ('badge_pioneer',   'badge',      'Pionnier',            'Présent depuis l''arrivée des trophées.',                     'bronze',   'trophy', 1,  'welcome',        0,    110),
  ('badge_social',    'badge',      'Âme du groupe',       'Pour celles et ceux qui animent les discussions.',            'silver',   'trophy', 1,  'community',      0,    120),
  ('badge_collector', 'badge',      'Collection',          'Vingt jeux et plus.',                                         'silver',   'trophy', 1,  'confirmed_collector', 0, 130),
  ('badge_marathon',  'badge',      'Endurance',           'Cinquante heures au compteur.',                               'gold',     'trophy', 1,  'no_life',        0,    140),
  ('badge_pad',       'badge',      'Manette',             'Le classique.',                                               'bronze',   'shop',   1,  null,             300,  150),
  ('badge_star',      'badge',      'Étoile',              'Une étoile à côté du pseudo.',                                'silver',   'shop',   4,  null,             450,  160),
  ('badge_bolt',      'badge',      'Éclair',              'Pour les plus rapides.',                                      'gold',     'shop',   8,  null,             700,  170),
  -- Fonds de profil
  ('bg_grid',         'background', 'Grille',              'Une trame fine derrière la carte de profil.',                 'bronze',   'shop',   2,  null,             500,  210),
  ('bg_carbon',       'background', 'Carbone',             'Tissage sombre et mat.',                                      'silver',   'shop',   6,  null,             700,  220),
  ('bg_aurora',       'background', 'Aurore',              'Des lueurs lentes, au niveau 15.',                            'gold',     'level',  15, null,             0,    230),
  ('bg_constellation','background', 'Constellation',       'Un ciel d''étoiles reliées.',                                 'gold',     'shop',   10, null,             1200, 240),
  -- Couleurs du profil
  ('color_cobalt',    'color',      'Cobalt',              'Bleu profond.',                                               'bronze',   'shop',   1,  null,             250,  310),
  ('color_emerald',   'color',      'Émeraude',            'Vert vif.',                                                   'bronze',   'shop',   1,  null,             250,  320),
  ('color_amber',     'color',      'Ambre',               'Orangé chaud.',                                               'bronze',   'shop',   1,  null,             250,  330),
  ('color_violet',    'color',      'Pourpre',             'Offert au niveau 5.',                                         'silver',   'level',  5,  null,             0,    340),
  ('color_pearl',     'color',      'Or blanc',            'Offert au niveau 30.',                                        'gold',     'level',  30, null,             0,    350),
  -- Titres
  ('title_rookie',    'title',      'Recrue',              'Le titre de départ.',                                         'bronze',   'default',1,  null,             0,    410),
  ('title_explorer',  'title',      'Explorateur',         'A ouvert toutes les portes du Hub.',                          'silver',   'trophy', 1,  'explorer',       0,    420),
  ('title_veteran',   'title',      'Vétéran',             'Niveau 10 atteint.',                                          'silver',   'trophy', 1,  'veteran',        0,    430),
  ('title_hunter',    'title',      'Chasseur de défis',   'Vingt-cinq défis réussis.',                                   'gold',     'trophy', 1,  'challenge_hunter',0,   440),
  ('title_legend',    'title',      'Légende',             'Niveau 50 atteint.',                                          'platinum', 'trophy', 1,  'legend',         0,    450),
  ('title_night',     'title',      'Noctambule',          'Pour les sessions qui finissent tard.',                       'silver',   'shop',   3,  null,             500,  460),
  ('title_tactician', 'title',      'Stratège',            'Toujours un coup d''avance.',                                 'silver',   'shop',   3,  null,             500,  470),
  -- Icônes de niveau
  ('icon_shield',     'icon',       'Bouclier',            'L''emblème de départ.',                                       'bronze',   'default',1,  null,             0,    510),
  ('icon_skull',      'icon',       'Crâne',               'Pour les joueurs sans pitié.',                                'silver',   'shop',   6,  null,             450,  520),
  ('icon_crown',      'icon',       'Couronne',            'Offerte au niveau 40.',                                       'gold',     'level',  40, null,             0,    530),
  -- Effets (hauts niveaux)
  ('fx_halo',         'effect',     'Halo',                'Un anneau de lumière lent autour de l''avatar, au niveau 20.', 'gold',     'level',  20, null,             0,    610),
  ('fx_prism',        'effect',     'Prisme',              'Reflets irisés, au niveau 40.',                               'platinum', 'level',  40, null,             0,    620),
  ('fx_ember',        'effect',     'Braises',             'Réservé aux détenteurs du Platine Gaming Hub.',               'platinum', 'trophy', 1,  'hub_platinum',   0,    630)
on conflict (id) do update set
  kind = excluded.kind, name = excluded.name, description = excluded.description, rarity = excluded.rarity,
  unlock = excluded.unlock, level_required = excluded.level_required, trophy_required = excluded.trophy_required,
  cost = excluded.cost, sort = excluded.sort;

/* ------------------------------------------------------------------ */
/* Calculs internes (non exposés)                                      */
/* ------------------------------------------------------------------ */

-- XP total pour atteindre `lvl` : il faut 100 XP du niveau 1 au 2, puis 50
-- de plus à chaque niveau (niveau 10 : 2 700 XP ; niveau 50 : 63 700 XP).
create or replace function public.level_floor(lvl integer)
returns integer
language sql immutable set search_path = ''
as $$
  select 100 * (greatest(lvl, 1) - 1) + 25 * (greatest(lvl, 1) - 1) * (greatest(lvl, 1) - 2);
$$;

create or replace function public.level_of(xp bigint)
returns integer
language plpgsql immutable set search_path = ''
as $$
declare
  lvl integer := 1;
begin
  while lvl < 99 and public.level_floor(lvl + 1) <= coalesce(xp, 0) loop
    lvl := lvl + 1;
  end loop;
  return lvl;
end;
$$;

create or replace function public.xp_total(uid uuid)
returns bigint
language sql stable security definer set search_path = ''
as $$
  select coalesce(sum(amount), 0)::bigint from public.xp_ledger where user_id = uid;
$$;

-- Crédits de la boutique : XP gagnée moins ce qui a été dépensé (dépenser ne
-- fait jamais perdre de niveau).
create or replace function public.credits_of(uid uuid)
returns bigint
language sql stable security definer set search_path = ''
as $$
  select public.xp_total(uid) - coalesce((select sum(paid) from public.player_cosmetics where user_id = uid), 0);
$$;

-- Ajoute des XP une seule fois par source ; vrai si elles viennent d'être ajoutées.
create or replace function public.grant_xp(uid uuid, src text, amount integer, xp_kind text, why text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  n integer;
begin
  if amount is null or amount <= 0 then return false; end if;
  insert into public.xp_ledger (user_id, source, kind, amount, reason)
  values (uid, src, xp_kind, amount, left(why, 120))
  on conflict (user_id, source) do nothing;
  get diagnostics n = row_count;
  return n > 0;
end;
$$;

-- Bornes [since, until) d'un jour UTC.
create or replace function public.utc_day_start(d date)
returns timestamptz
language sql immutable set search_path = ''
as $$
  select d::timestamp at time zone 'UTC';
$$;

-- Valeur d'une mesure pour un joueur, sur une période (toute la vie du
-- compte par défaut). Mesure inconnue : 0 (trophée jamais débloqué).
create or replace function public.trophy_metric(uid uuid, metric text, since timestamptz default null, until timestamptz default null)
returns integer
language plpgsql stable security definer set search_path = ''
as $$
declare
  lo timestamptz := coalesce(since, '-infinity'::timestamptz);
  hi timestamptz := coalesce(until, 'infinity'::timestamptz);
  v bigint := 0;
begin
  case metric
    when 'account' then
      v := 1;
    when 'profile_ready' then
      select (p.avatar_path is not null and btrim(p.bio) <> '')::integer into v from public.profiles p where p.id = uid;
    when 'launches' then
      select count(*) into v from public.game_launches l
       where l.user_id = uid and l.launched_at >= lo and l.launched_at < hi;
    when 'played_games' then
      select count(distinct k) into v from (
        select l.game_key k from public.game_launches l where l.user_id = uid and l.launched_at >= lo and l.launched_at < hi
        union
        select s.game_key from public.play_sessions s where s.user_id = uid and s.started_at >= lo and s.started_at < hi
      ) x;
    when 'play_days' then
      select count(distinct d) into v from (
        select (l.launched_at at time zone 'UTC')::date d from public.game_launches l
         where l.user_id = uid and l.launched_at >= lo and l.launched_at < hi
        union
        select (s.started_at at time zone 'UTC')::date from public.play_sessions s
         where s.user_id = uid and s.started_at >= lo and s.started_at < hi
      ) x;
    when 'same_game_days' then
      select coalesce(max(n), 0) into v from (
        select k, count(distinct d) n from (
          select l.game_key k, (l.launched_at at time zone 'UTC')::date d from public.game_launches l
           where l.user_id = uid and l.launched_at >= lo and l.launched_at < hi
          union
          select s.game_key, (s.started_at at time zone 'UTC')::date from public.play_sessions s
           where s.user_id = uid and s.started_at >= lo and s.started_at < hi
        ) x group by k
      ) y;
    when 'play_minutes' then
      select coalesce(sum(s.minutes), 0) into v from public.play_sessions s
       where s.user_id = uid and s.started_at >= lo and s.started_at < hi;
    when 'play_hours' then
      select coalesce(sum(s.minutes), 0) / 60 into v from public.play_sessions s
       where s.user_id = uid and s.started_at >= lo and s.started_at < hi;
    when 'longest_session' then
      select coalesce(max(s.minutes), 0) into v from public.play_sessions s
       where s.user_id = uid and s.started_at >= lo and s.started_at < hi;
    when 'library' then
      select count(*) into v from public.trophy_library t where t.user_id = uid;
    when 'friends' then
      select count(*) into v from public.friendships f
       where uid in (f.user_a, f.user_b) and f.created_at >= lo and f.created_at < hi;
    when 'groups_joined' then
      select count(*) into v from public.conversation_members m
        join public.conversations c on c.id = m.conversation_id and c.kind = 'group'
       where m.user_id = uid and m.joined_at >= lo and m.joined_at < hi;
    when 'groups_created' then
      select count(*) into v from public.conversations c
       where c.created_by = uid and c.kind = 'group' and c.created_at >= lo and c.created_at < hi;
    when 'messages' then
      -- 60 par jour au plus, et seulement là où quelqu'un d'autre peut lire.
      select coalesce(sum(least(n, 60)), 0) into v from (
        select (m.created_at at time zone 'UTC')::date d, count(*) n
          from public.chat_messages m
         where m.sender = uid and m.kind = 'text' and m.deleted_at is null
           and m.created_at >= lo and m.created_at < hi
           and exists (select 1 from public.conversation_members o where o.conversation_id = m.conversation_id and o.user_id <> uid)
         group by 1
      ) x;
    when 'group_discussions' then
      select count(distinct m.conversation_id) into v
        from public.chat_messages m
        join public.conversations c on c.id = m.conversation_id and c.kind = 'group'
       where m.sender = uid and m.kind = 'text' and m.deleted_at is null
         and m.created_at >= lo and m.created_at < hi
         and exists (select 1 from public.conversation_members o where o.conversation_id = m.conversation_id and o.user_id <> uid);
    when 'active_discussion' then
      select count(*) into v from (
        select m.conversation_id
          from public.chat_messages m
          join public.conversations c on c.id = m.conversation_id and c.kind = 'group'
         where m.sender = uid and m.kind = 'text' and m.deleted_at is null
           and m.created_at >= lo and m.created_at < hi
         group by m.conversation_id
        having count(*) >= 20
      ) mine
       where (select count(distinct o.sender) from public.chat_messages o
               where o.conversation_id = mine.conversation_id and o.kind = 'text'
                 and o.sender is not null and o.sender <> uid) >= 2;
    when 'sections' then
      select count(*) into v from public.hub_discoveries h where h.user_id = uid;
    when 'level' then
      v := public.level_of(public.xp_total(uid));
    when 'trophies' then
      select count(*) into v from public.player_trophies t
       where t.user_id = uid and t.unlocked_at >= lo and t.unlocked_at < hi;
    when 'challenges' then
      select count(*) into v from public.challenge_progress p
       where p.user_id = uid and p.completed_at is not null and p.completed_at >= lo and p.completed_at < hi;
    when 'perfect_weeks' then
      select count(*) into v from (
        select p.week_start from public.challenge_progress p
         where p.user_id = uid and p.completed_at is not null
         group by p.week_start
        having count(*) >= (select count(*) from public.weekly_challenges w where w.week_start = p.week_start)
      ) x;
    when 'cosmetics_equipped' then
      select (coalesce(l.frame, l.badge, l.background, l.color, l.title, l.icon, l.effect) is not null)::integer into v
        from public.cosmetic_loadout l where l.user_id = uid;
    when 'hub_completion' then
      select (not exists (
        select 1 from public.trophy_definitions d
         where d.active and d.rarity <> 'platinum'
           and not exists (select 1 from public.player_trophies t where t.user_id = uid and t.trophy_id = d.id)
      ))::integer into v;
    else
      v := 0;
  end case;
  return least(coalesce(v, 0), 2000000000)::integer;
end;
$$;

-- Défis de la semaine en cours, tirés au sort (même tirage pour tous,
-- reproductible) au premier appel de la semaine : 2 faciles, 2 moyens,
-- 1 difficile, jamais deux de la même famille.
create or replace function public.ensure_week()
returns date
language plpgsql security definer set search_path = ''
as $$
declare
  week date := date_trunc('week', now() at time zone 'UTC')::date;
  families text[] := '{}';
  level text;
  quota integer;
  picked integer;
  slot integer := 0;
  c record;
begin
  if exists (select 1 from public.weekly_challenges where week_start = week) then return week; end if;
  perform pg_advisory_xact_lock(hashtext('gh-week:' || week::text));
  if exists (select 1 from public.weekly_challenges where week_start = week) then return week; end if;
  foreach level in array array['hard', 'medium', 'easy'] loop
    quota := case level when 'hard' then 1 else 2 end;
    picked := 0;
    for c in
      select d.id, d.family from public.challenge_definitions d
       where d.active and d.difficulty = level
       order by md5(week::text || ':' || d.id)
    loop
      exit when picked >= quota;
      continue when c.family = any (families);
      slot := slot + 1;
      insert into public.weekly_challenges (week_start, challenge_id, slot) values (week, c.id, slot)
      on conflict do nothing;
      families := families || c.family;
      picked := picked + 1;
    end loop;
  end loop;
  return week;
end;
$$;

-- Trophées de `owner` visibles par l'appelant ?
create or replace function public.can_see_trophies(owner uuid)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  v text;
begin
  if me is null or owner is null then return false; end if;
  if me = owner then return true; end if;
  if public.is_blocked(me, owner) or not public.can_see(owner, 'profile') then return false; end if;
  select s.visibility into v from public.trophy_settings s where s.user_id = owner;
  v := coalesce(v, 'friends');
  return v = 'public' or (v = 'friends' and public.are_friends(me, owner));
end;
$$;

create or replace function public.loadout_json(uid uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select jsonb_build_object('frame', l.frame, 'badge', l.badge, 'background', l.background, 'color', l.color,
                               'title', l.title, 'icon', l.icon, 'effect', l.effect)
       from public.cosmetic_loadout l where l.user_id = uid),
    '{}'::jsonb);
$$;

/* ------------------------------------------------------------------ */
/* Évaluation                                                          */
/* ------------------------------------------------------------------ */

-- Évalue tout ce qui concerne le joueur connecté : XP quotidiennes, trophées,
-- défis de la semaine, récompenses gagnées. Renvoie ce qui vient d'être
-- obtenu (pour les notifications) : rien de nouveau, listes vides.
create or replace function public.sync_trophies()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  today date := (now() at time zone 'UTC')::date;
  week date;
  week_lo timestamptz;
  week_hi timestamptz;
  xp_before bigint;
  xp_after bigint;
  level_before integer;
  lvl integer;
  unlocked jsonb := '[]'::jsonb;
  completed jsonb := '[]'::jsonb;
  rewards jsonb := '[]'::jsonb;
  added jsonb;
  cache jsonb;
  t record;
  c record;
  val integer;
  n integer;
  changed boolean;
  rounds integer := 0;
  d date;
  social boolean;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  perform pg_advisory_xact_lock(hashtext('gh-trophies:' || me::text));
  insert into public.player_progress (user_id) values (me) on conflict do nothing;
  if exists (select 1 from public.player_progress where user_id = me and synced_at > now() - interval '3 seconds') then
    return jsonb_build_object('throttled', true, 'unlocked', unlocked, 'challenges', completed, 'rewards', rewards);
  end if;

  xp_before := public.xp_total(me);
  -- Niveau connu au passage précédent : une montée due à des XP gagnées
  -- entre-temps (découvertes) est aussi annoncée.
  select case when pp.synced_at is null then public.level_of(xp_before) else pp.level end
    into level_before from public.player_progress pp where pp.user_id = me;
  week := public.ensure_week();
  week_lo := public.utc_day_start(week);
  week_hi := public.utc_day_start(week + 7);

  -- Utilisation régulière : une fois par jour et par type (7 derniers jours
  -- pour le jeu et le social, sessions déclarées après coup comprises).
  perform public.grant_xp(me, 'daily:login:' || today, 10, 'daily', 'Connexion du jour');
  for d in select today - g from generate_series(0, 6) as g loop
    if public.trophy_metric(me, 'play_minutes', public.utc_day_start(d), public.utc_day_start(d + 1)) >= 15 then
      perform public.grant_xp(me, 'daily:play:' || d, 20, 'daily', 'Session de jeu du jour');
    end if;
    social := public.trophy_metric(me, 'messages', public.utc_day_start(d), public.utc_day_start(d + 1)) >= 3
              or public.trophy_metric(me, 'friends', public.utc_day_start(d), public.utc_day_start(d + 1)) >= 1;
    if social then
      perform public.grant_xp(me, 'daily:social:' || d, 10, 'daily', 'Activité sociale du jour');
    end if;
  end loop;

  -- Débloquer un trophée peut en débloquer d'autres (niveau, défis…) :
  -- quelques passes au plus, jusqu'à ce que rien ne change.
  loop
    rounds := rounds + 1;
    changed := false;
    cache := '{}'::jsonb;

    for t in
      select def.* from public.trophy_definitions def
       where def.active
         and not exists (select 1 from public.player_trophies p where p.user_id = me and p.trophy_id = def.id)
       order by def.sort
    loop
      if cache ? t.metric then
        val := (cache ->> t.metric)::integer;
      else
        val := public.trophy_metric(me, t.metric);
        cache := cache || jsonb_build_object(t.metric, val);
      end if;
      if val >= t.threshold then
        insert into public.player_trophies (user_id, trophy_id) values (me, t.id) on conflict do nothing;
        get diagnostics n = row_count;
        if n > 0 then
          perform public.grant_xp(me, 'trophy:' || t.id, t.xp, 'trophy', 'Trophée « ' || t.name || ' »');
          unlocked := unlocked || jsonb_build_array(jsonb_build_object(
            'id', t.id, 'name', t.name, 'description', t.description, 'rarity', t.rarity,
            'xp', t.xp, 'icon', t.icon, 'category', t.category));
          changed := true;
        end if;
      end if;
    end loop;

    for c in
      select def.* from public.weekly_challenges w
        join public.challenge_definitions def on def.id = w.challenge_id
       where w.week_start = week
         and not exists (select 1 from public.challenge_progress p
                          where p.user_id = me and p.week_start = week and p.challenge_id = def.id and p.completed_at is not null)
       order by w.slot
    loop
      val := public.trophy_metric(me, c.metric, week_lo, week_hi);
      insert into public.challenge_progress as p (user_id, week_start, challenge_id, progress, updated_at)
      values (me, week, c.id, least(val, c.target), now())
      on conflict (user_id, week_start, challenge_id) do update
         set progress = greatest(p.progress, excluded.progress), updated_at = now()
       where p.completed_at is null;
      if val >= c.target then
        update public.challenge_progress
           set completed_at = now(), progress = c.target
         where user_id = me and week_start = week and challenge_id = c.id and completed_at is null;
        get diagnostics n = row_count;
        if n > 0 then
          perform public.grant_xp(me, 'challenge:' || week || ':' || c.id, c.xp, 'challenge', 'Défi « ' || c.name || ' »');
          completed := completed || jsonb_build_array(jsonb_build_object(
            'id', c.id, 'name', c.name, 'description', c.description, 'difficulty', c.difficulty, 'xp', c.xp, 'icon', c.icon));
          changed := true;
        end if;
      end if;
    end loop;

    lvl := public.level_of(public.xp_total(me));
    with fresh as (
      insert into public.player_cosmetics (user_id, item_id, paid)
      select me, i.id, 0 from public.cosmetic_items i
       where i.active
         and (i.unlock = 'default'
              or (i.unlock = 'level' and i.level_required <= lvl)
              or (i.unlock = 'trophy' and exists (
                    select 1 from public.player_trophies p where p.user_id = me and p.trophy_id = i.trophy_required)))
      on conflict do nothing
      returning item_id
    )
    select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'kind', i.kind, 'rarity', i.rarity)), '[]'::jsonb)
      into added
      from fresh join public.cosmetic_items i on i.id = fresh.item_id
     where i.unlock <> 'default';
    rewards := rewards || added;

    exit when not changed or rounds >= 6;
  end loop;

  xp_after := public.xp_total(me);
  update public.player_progress
     set xp = least(xp_after, 2000000000)::integer,
         level = public.level_of(xp_after),
         trophies = (select count(*) from public.player_trophies where user_id = me),
         challenges = (select count(*) from public.challenge_progress where user_id = me and completed_at is not null),
         synced_at = now()
   where user_id = me;

  return jsonb_build_object(
    'unlocked', unlocked, 'challenges', completed, 'rewards', rewards,
    'xp_gained', xp_after - xp_before, 'level_before', level_before, 'level', public.level_of(xp_after));
end;
$$;

/* ------------------------------------------------------------------ */
/* Déclarations du launcher                                            */
/* ------------------------------------------------------------------ */

create or replace function public.valid_game_key(k text)
returns boolean
language sql immutable set search_path = ''
as $$
  select k is not null and char_length(k) between 3 and 140
     and k ~ '^(steam|epic|ubisoft|ea|xbox|rockstar|other|custom):.+$';
$$;

-- Section du Hub ouverte : une seule fois chacune, 15 XP. Vrai si nouvelle.
create or replace function public.track_discovery(section text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  label text;
  n integer;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  label := case section
    when 'home' then 'Accueil' when 'store' then 'Store' when 'friends' then 'Social'
    when 'clips' then 'Clips' when 'performance' then 'Performances' when 'mods' then 'Mods et outils'
    when 'updates' then 'Mises à jour' when 'settings' then 'Paramètres' when 'profile' then 'Profil'
    when 'trophies' then 'Trophées'
  end;
  if label is null then raise exception 'invalid_section'; end if;
  insert into public.hub_discoveries (user_id, section) values (me, section) on conflict do nothing;
  get diagnostics n = row_count;
  if n > 0 then
    perform public.grant_xp(me, 'discover:' || section, 15, 'discovery', 'Découverte : ' || label);
  end if;
  return n > 0;
end;
$$;

-- Jeu lancé depuis le Hub. Relance du même jeu dans la minute ignorée ;
-- 50 lancements par jour au plus.
create or replace function public.track_game_launch(game text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if not public.valid_game_key(game) then raise exception 'invalid_game'; end if;
  if exists (select 1 from public.game_launches where user_id = me and game_key = game and launched_at > now() - interval '1 minute') then
    return;
  end if;
  if (select count(*) from public.game_launches where user_id = me and launched_at > now() - interval '1 day') >= 50 then
    return;
  end if;
  insert into public.game_launches (user_id, game_key) values (me, game);
end;
$$;

-- Bibliothèque (clés des jeux, 2000 au plus ; nul : inchangée) et sessions
-- mesurées par le Hub ([{ key, started_at, minutes }], 500 au plus). Une
-- fois par minute. Une session n'est acceptée que si elle est plausible :
-- commencée depuis la création du compte et dans les 90 derniers jours,
-- terminée, entre 1 min et 24 h, sans chevaucher une autre session. Une
-- session déjà connue (même début) peut seulement s'allonger. Renvoie le
-- nombre de sessions acceptées.
create or replace function public.report_play(library jsonb, sessions jsonb)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  joined timestamptz;
  s record;
  ends timestamptz;
  accepted integer := 0;
  n integer;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if library is not null and (jsonb_typeof(library) <> 'array' or jsonb_array_length(library) > 2000) then
    raise exception 'too_many_games';
  end if;
  if sessions is not null and (jsonb_typeof(sessions) <> 'array' or jsonb_array_length(sessions) > 500) then
    raise exception 'too_many_sessions';
  end if;
  perform pg_advisory_xact_lock(hashtext('gh-trophies:' || me::text));
  if exists (select 1 from public.trophy_reports where user_id = me and reported_at > now() - interval '1 minute') then
    raise exception 'too_fast';
  end if;
  insert into public.trophy_reports (user_id, reported_at) values (me, now())
  on conflict (user_id) do update set reported_at = now();

  if library is not null then
    delete from public.trophy_library where user_id = me;
    insert into public.trophy_library (user_id, game_key)
    select distinct me, k from jsonb_array_elements_text(library) as k
     where public.valid_game_key(k)
    on conflict do nothing;
  end if;

  select created_at into joined from public.profiles where id = me;
  for s in
    select x.key, x.started_at, x.minutes
      from jsonb_to_recordset(coalesce(sessions, '[]'::jsonb)) as x(key text, started_at timestamptz, minutes integer)
     order by x.started_at
  loop
    continue when not public.valid_game_key(s.key) or s.started_at is null or s.minutes is null
               or s.minutes < 1 or s.minutes > 1440;
    ends := s.started_at + make_interval(mins => s.minutes);
    continue when s.started_at < greatest(joined, now() - interval '90 days') or ends > now() + interval '2 minutes';
    continue when exists (
      select 1 from public.play_sessions p
       where p.user_id = me and p.started_at <> s.started_at
         and p.started_at < ends and p.started_at + make_interval(mins => p.minutes) > s.started_at);
    insert into public.play_sessions as p (user_id, started_at, game_key, minutes)
    values (me, s.started_at, s.key, s.minutes)
    on conflict (user_id, started_at) do update
       set minutes = excluded.minutes, reported_at = now()
     where p.game_key = excluded.game_key and excluded.minutes > p.minutes;
    get diagnostics n = row_count;
    accepted := accepted + n;
  end loop;
  return accepted;
end;
$$;

/* ------------------------------------------------------------------ */
/* Lecture                                                             */
/* ------------------------------------------------------------------ */

-- Tous les trophées, avec pour le joueur connecté : date d'obtention,
-- progression (verrouillés) ; pour tous : part des joueurs qui le possèdent.
create or replace function public.trophy_catalog()
returns table (
  id text, category text, rarity text, name text, description text, icon text, xp integer,
  threshold integer, hidden boolean, sort integer, unlocked_at timestamptz, progress integer, owners_percent real
)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  me uuid := auth.uid();
  players bigint;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select greatest(count(*), 1) into players from public.profiles;
  return query
    select d.id, d.category, d.rarity,
           case when d.hidden and t.unlocked_at is null then 'Trophée secret' else d.name end,
           case when d.hidden and t.unlocked_at is null then 'Continuez à jouer pour le découvrir.' else d.description end,
           case when d.hidden and t.unlocked_at is null then 'secret' else d.icon end,
           d.xp, d.threshold, d.hidden, d.sort, t.unlocked_at,
           case when t.unlocked_at is not null then d.threshold
                when d.hidden then 0
                else least(public.trophy_metric(me, d.metric), d.threshold) end,
           (round((select count(*) from public.player_trophies o where o.trophy_id = d.id) * 1000.0 / players) / 10)::real
      from public.trophy_definitions d
      left join public.player_trophies t on t.trophy_id = d.id and t.user_id = me
     where d.active
     order by d.sort;
end;
$$;

-- Profil trophées d'un joueur (soi ou un autre, selon sa confidentialité) :
-- { visible, level, xp, level_floor, next_floor, trophies, total, by_rarity,
--   completion, challenges, loadout, unlocked: [{ id, at }], credits (soi) }.
create or replace function public.trophy_profile(target uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  p public.profiles;
  xp bigint;
  lvl integer;
  total integer;
  owned integer;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select * into p from public.profiles where id = target;
  if not found or public.is_blocked(me, target) then return null; end if;
  if not public.can_see_trophies(target) then
    return jsonb_build_object('visible', false, 'user_id', target, 'username', p.username::text);
  end if;
  xp := public.xp_total(target);
  lvl := public.level_of(xp);
  select count(*) into total from public.trophy_definitions where active;
  select count(*) into owned from public.player_trophies t
    join public.trophy_definitions d on d.id = t.trophy_id and d.active
   where t.user_id = target;
  return jsonb_build_object(
    'visible', true,
    'user_id', target,
    'username', p.username::text,
    'avatar_path', public.shown_avatar(target, p.avatar_path),
    'xp', xp,
    'level', lvl,
    'level_floor', public.level_floor(lvl),
    'next_floor', public.level_floor(lvl + 1),
    'trophies', owned,
    'total', total,
    'completion', case when total = 0 then 0 else (owned * 100) / total end,
    'by_rarity', (
      select jsonb_build_object(
        'bronze', count(*) filter (where d.rarity = 'bronze'),
        'silver', count(*) filter (where d.rarity = 'silver'),
        'gold', count(*) filter (where d.rarity = 'gold'),
        'platinum', count(*) filter (where d.rarity = 'platinum'))
        from public.player_trophies t join public.trophy_definitions d on d.id = t.trophy_id and d.active
       where t.user_id = target),
    'challenges', (select count(*) from public.challenge_progress c where c.user_id = target and c.completed_at is not null),
    'loadout', public.loadout_json(target),
    'unlocked', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.trophy_id, 'at', t.unlocked_at) order by t.unlocked_at desc)
        from public.player_trophies t join public.trophy_definitions d on d.id = t.trophy_id and d.active
       where t.user_id = target), '[]'::jsonb),
    'credits', case when me = target then public.credits_of(me) end
  );
end;
$$;

-- Défis de la semaine en cours, progression calculée à l'instant.
create or replace function public.my_challenges()
returns table (
  challenge_id text, name text, description text, difficulty text, icon text, unit text,
  target integer, xp integer, progress integer, completed_at timestamptz, week_start date, ends_at timestamptz
)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  me uuid := auth.uid();
  week date;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  week := public.ensure_week();
  return query
    select d.id, d.name, d.description, d.difficulty, d.icon, d.unit, d.target, d.xp,
           case when p.completed_at is not null then d.target
                else least(public.trophy_metric(me, d.metric, public.utc_day_start(week), public.utc_day_start(week + 7)), d.target) end,
           p.completed_at, week, public.utc_day_start(week + 7)
      from public.weekly_challenges w
      join public.challenge_definitions d on d.id = w.challenge_id
      left join public.challenge_progress p on p.user_id = me and p.week_start = w.week_start and p.challenge_id = w.challenge_id
     where w.week_start = week
     order by w.slot;
end;
$$;

-- Défis des semaines passées auxquels le joueur a pris part.
create or replace function public.challenge_history()
returns table (
  week_start date, challenge_id text, name text, difficulty text, icon text, unit text,
  target integer, xp integer, progress integer, completed_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select p.week_start, d.id, d.name, d.difficulty, d.icon, d.unit, d.target, d.xp, p.progress, p.completed_at
    from public.challenge_progress p
    join public.challenge_definitions d on d.id = p.challenge_id
   where p.user_id = auth.uid()
     and p.week_start < date_trunc('week', now() at time zone 'UTC')::date
   order by p.week_start desc, p.completed_at is null, d.xp desc
   limit 120;
$$;

-- 100 derniers gains d'XP.
create or replace function public.xp_history()
returns table (amount integer, kind text, reason text, created_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select amount, kind, reason, created_at from public.xp_ledger
   where user_id = auth.uid()
   order by created_at desc, id desc
   limit 100;
$$;

/* ------------------------------------------------------------------ */
/* Récompenses cosmétiques                                             */
/* ------------------------------------------------------------------ */

create or replace function public.cosmetic_catalog()
returns table (
  id text, kind text, name text, description text, rarity text, unlock text, level_required integer,
  trophy_required text, trophy_name text, cost integer, sort integer, owned boolean, equipped boolean
)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  me uuid := auth.uid();
  worn jsonb;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  worn := public.loadout_json(me);
  return query
    select i.id, i.kind, i.name, i.description, i.rarity, i.unlock, i.level_required, i.trophy_required,
           t.name, i.cost, i.sort,
           exists (select 1 from public.player_cosmetics o where o.user_id = me and o.item_id = i.id),
           (worn ->> i.kind) = i.id
      from public.cosmetic_items i
      left join public.trophy_definitions t on t.id = i.trophy_required
     where i.active
     order by i.sort;
end;
$$;

-- Achat avec les crédits ; renvoie le solde restant.
create or replace function public.buy_cosmetic(item text)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  i public.cosmetic_items;
  balance bigint;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  perform pg_advisory_xact_lock(hashtext('gh-trophies:' || me::text));
  select * into i from public.cosmetic_items where id = item and active;
  if not found then raise exception 'unknown_item'; end if;
  if i.unlock <> 'shop' then raise exception 'not_for_sale'; end if;
  if exists (select 1 from public.player_cosmetics where user_id = me and item_id = item) then raise exception 'already_owned'; end if;
  if public.level_of(public.xp_total(me)) < i.level_required then raise exception 'level_too_low'; end if;
  balance := public.credits_of(me);
  if balance < i.cost then raise exception 'not_enough_credits'; end if;
  insert into public.player_cosmetics (user_id, item_id, paid) values (me, item, i.cost);
  return balance - i.cost;
end;
$$;

-- Porte un objet possédé (`item` nul : retire l'objet de l'emplacement).
create or replace function public.equip_cosmetic(slot text, item text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if slot not in ('frame', 'badge', 'background', 'color', 'title', 'icon', 'effect') then raise exception 'invalid_slot'; end if;
  if item is not null and not exists (
    select 1 from public.player_cosmetics o join public.cosmetic_items i on i.id = o.item_id
     where o.user_id = me and o.item_id = item and i.kind = slot and i.active
  ) then
    raise exception 'not_owned';
  end if;
  insert into public.cosmetic_loadout (user_id) values (me) on conflict do nothing;
  execute format('update public.cosmetic_loadout set %I = $1, updated_at = now() where user_id = $2', slot) using item, me;
end;
$$;

-- Niveau et objets portés de plusieurs joueurs (listes d'amis, classement),
-- seulement pour ceux dont l'appelant peut voir les trophées.
create or replace function public.player_flair(ids uuid[])
returns table (user_id uuid, level integer, loadout jsonb)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if coalesce(array_length(ids, 1), 0) > 200 then raise exception 'too_many_players'; end if;
  return query
    select u, public.level_of(public.xp_total(u)), public.loadout_json(u)
      from unnest(ids) as u
     where public.can_see_trophies(u);
end;
$$;

/* ------------------------------------------------------------------ */
/* Classements                                                         */
/* ------------------------------------------------------------------ */

-- `scope` : 'friends' (amis qui partagent leurs trophées, et soi) ou
-- 'global' (joueurs inscrits au classement général, et soi). `period` :
-- 'week', 'month' ou 'all' (XP gagnée sur la période). 100 lignes au plus.
create or replace function public.trophy_leaderboard(scope text, period text)
returns table (
  user_id uuid, username text, avatar_path text, level integer, xp bigint, period_xp bigint,
  trophies integer, platinum integer, gold integer, completion integer, challenges integer,
  loadout jsonb, is_me boolean
)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  me uuid := auth.uid();
  since timestamptz;
  total integer;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if scope not in ('friends', 'global') then raise exception 'invalid_scope'; end if;
  since := case period
    when 'week' then public.utc_day_start(date_trunc('week', now() at time zone 'UTC')::date)
    when 'month' then public.utc_day_start(date_trunc('month', now() at time zone 'UTC')::date)
    when 'all' then '-infinity'::timestamptz
  end;
  if since is null then raise exception 'invalid_period'; end if;
  select greatest(count(*), 1) into total from public.trophy_definitions where active;
  return query
    with pool as (
      select me as uid
      union
      select case when f.user_a = me then f.user_b else f.user_a end
        from public.friendships f
       where scope = 'friends' and me in (f.user_a, f.user_b)
      union
      select s.user_id from public.trophy_settings s
       where scope = 'global' and s.global_leaderboard and s.visibility <> 'private'
    ),
    visible as (
      select uid from pool where uid = me or public.can_see_trophies(uid)
    ),
    stats as (
      select v.uid,
             public.xp_total(v.uid) as xp,
             (select coalesce(sum(l.amount), 0) from public.xp_ledger l where l.user_id = v.uid and l.created_at >= since)::bigint as period_xp,
             (select count(*) from public.player_trophies t join public.trophy_definitions d on d.id = t.trophy_id and d.active where t.user_id = v.uid)::integer as trophies,
             (select count(*) from public.player_trophies t join public.trophy_definitions d on d.id = t.trophy_id and d.active and d.rarity = 'platinum' where t.user_id = v.uid)::integer as platinum,
             (select count(*) from public.player_trophies t join public.trophy_definitions d on d.id = t.trophy_id and d.active and d.rarity = 'gold' where t.user_id = v.uid)::integer as gold,
             (select count(*) from public.challenge_progress c where c.user_id = v.uid and c.completed_at is not null)::integer as challenges
        from visible v
    )
    select s.uid, p.username::text, public.shown_avatar(s.uid, p.avatar_path), public.level_of(s.xp), s.xp, s.period_xp,
           s.trophies, s.platinum, s.gold, (s.trophies * 100) / total, s.challenges,
           public.loadout_json(s.uid), s.uid = me
      from stats s
      join public.profiles p on p.id = s.uid
     order by s.period_xp desc, s.xp desc, p.username
     limit 100;
end;
$$;

/* ------------------------------------------------------------------ */
/* Réglages                                                            */
/* ------------------------------------------------------------------ */

create or replace function public.my_trophy_settings()
returns table (visibility text, global_leaderboard boolean)
language sql stable security definer set search_path = ''
as $$
  select coalesce(s.visibility, 'friends'), coalesce(s.global_leaderboard, false)
    from (select auth.uid() as uid) me
    left join public.trophy_settings s on s.user_id = me.uid
   where me.uid is not null;
$$;

create or replace function public.update_trophy_settings(new_visibility text, join_global boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if new_visibility not in ('public', 'friends', 'private') then raise exception 'invalid_visibility'; end if;
  insert into public.trophy_settings as s (user_id, visibility, global_leaderboard, updated_at)
  values (auth.uid(), new_visibility, coalesce(join_global, false) and new_visibility <> 'private', now())
  on conflict (user_id) do update
     set visibility = excluded.visibility, global_leaderboard = excluded.global_leaderboard, updated_at = now();
end;
$$;

/* ------------------------------------------------------------------ */
/* Droits                                                              */
/* ------------------------------------------------------------------ */

do $$
declare
  fn text;
begin
  -- Internes : appelées seulement par les fonctions ci-dessus.
  foreach fn in array array[
    'xp_total(uuid)', 'credits_of(uuid)', 'grant_xp(uuid, text, integer, text, text)',
    'trophy_metric(uuid, text, timestamptz, timestamptz)', 'ensure_week()', 'can_see_trophies(uuid)',
    'loadout_json(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', fn);
  end loop;
  -- Exposées aux joueurs connectés.
  foreach fn in array array[
    'sync_trophies()', 'track_discovery(text)', 'track_game_launch(text)', 'report_play(jsonb, jsonb)',
    'trophy_catalog()', 'trophy_profile(uuid)', 'my_challenges()', 'challenge_history()', 'xp_history()',
    'cosmetic_catalog()', 'buy_cosmetic(text)', 'equip_cosmetic(text, text)', 'player_flair(uuid[])',
    'trophy_leaderboard(text, text)', 'my_trophy_settings()', 'update_trophy_settings(text, boolean)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
end;
$$;
