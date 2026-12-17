-- Gaming Hub : GH Coins (monnaie virtuelle gratuite), Gaming Hub Store,
-- collections, inventaire et personnalisation du profil. À exécuter après
-- 20270102000000_wrapped.sql.
--
-- Principes :
--   - Une seule boutique : elle remplace les « crédits » (XP − dépenses) de
--     la migration des trophées. L'XP ne sert plus qu'à la progression ; les
--     GH Coins sont une monnaie à part, tenue dans un registre.
--   - Rien n'est perdu : les objets déjà achetés avec des crédits restent
--     possédés (`player_cosmetics`, inchangée) ; les trophées et défis déjà
--     obtenus rapportent leurs GH Coins rétroactivement (même source que pour
--     un nouveau déblocage, donc jamais deux fois).
--   - Solde tenu côté serveur : `coin_wallets.balance` (jamais négatif,
--     contrainte) et `coin_ledger`, une ligne par mouvement avec le solde
--     après opération ; `source` unique par compte (« trophy:<id> »,
--     « challenge:<semaine>:<id> », « event:<id> », « purchase:<objet> »…) :
--     une récompense ne peut pas être versée deux fois, un objet pas acheté
--     deux fois. Aucune écriture directe : tables illisibles, fonctions
--     internes non exposées.
--   - Achat atomique : une seule fonction, une seule transaction (objet
--     ajouté, solde débité sous condition, ligne du registre) ; solde
--     insuffisant, objet déjà possédé, hors période : tout est annulé.
--   - Un objet retiré de la boutique (inactif ou période terminée) reste dans
--     l'inventaire de ceux qui le possèdent, et peut toujours être porté. La
--     suppression d'un objet possédé est refusée (clé étrangère « restrict »).
--   - XP (progression), GH Coins (monnaie), trophées (accomplissements),
--     inventaire (`player_cosmetics`) et équipement (`cosmetic_loadout`)
--     restent séparés.

/* ------------------------------------------------------------------ */
/* Raretés                                                             */
/* ------------------------------------------------------------------ */

-- Trophées : rareté « légendaire » en plus (250 GH Coins).
do $$
declare
  c record;
begin
  for c in
    select conname from pg_constraint
     where conrelid = 'public.trophy_definitions'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) like '%rarity%'
  loop
    execute format('alter table public.trophy_definitions drop constraint %I', c.conname);
  end loop;
end;
$$;
alter table public.trophy_definitions
  add constraint trophy_definitions_rarity_check check (rarity in ('bronze', 'silver', 'gold', 'platinum', 'legendary'));

-- Objets : raretés de boutique (commun, rare, épique, légendaire), trois
-- nouveaux emplacements (bannière, avatar, thème) et objets d'événement.
do $$
declare
  c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.cosmetic_items'::regclass and contype = 'c' loop
    execute format('alter table public.cosmetic_items drop constraint %I', c.conname);
  end loop;
end;
$$;

update public.cosmetic_items set rarity = case rarity
  when 'bronze' then 'common' when 'silver' then 'rare' when 'gold' then 'epic' when 'platinum' then 'legendary' else rarity end;

/* ------------------------------------------------------------------ */
/* Collections et catalogue                                            */
/* ------------------------------------------------------------------ */

create table public.cosmetic_collections (
  id          text primary key check (id ~ '^[a-z0-9_]{2,40}$'),
  name        text not null check (char_length(name) between 1 and 40),
  tagline     text not null check (char_length(tagline) between 1 and 80),
  description text not null check (char_length(description) between 1 and 240),
  -- Couleur d'accent de la vitrine de la collection.
  accent      text not null check (accent ~ '^#[0-9a-fA-F]{6}$'),
  -- Collection temporaire : ses objets ne sont en vente que pendant la période.
  starts_at   timestamptz,
  ends_at     timestamptz,
  sort        integer not null default 0,
  active      boolean not null default true,
  check (ends_at is null or starts_at is null or ends_at > starts_at)
);

alter table public.cosmetic_items
  add column collection      text references public.cosmetic_collections (id) on delete set null,
  -- Fenêtre de vente (nulle : toujours) ; hors fenêtre, l'objet n'est plus
  -- vendu mais reste à ceux qui le possèdent.
  add column available_from  timestamptz,
  add column available_until timestamptz,
  -- Date de mise en boutique (« Nouveautés ») ; nulle : catalogue d'origine.
  add column released_at     timestamptz,
  add column featured        boolean not null default false;

alter table public.cosmetic_items
  add constraint cosmetic_items_id_check          check (id ~ '^[a-z0-9_]{2,40}$'),
  add constraint cosmetic_items_kind_check        check (kind in ('frame', 'badge', 'background', 'color', 'title', 'icon', 'effect', 'banner', 'avatar', 'theme')),
  add constraint cosmetic_items_name_check        check (char_length(name) between 1 and 40),
  add constraint cosmetic_items_description_check check (char_length(description) between 1 and 160),
  add constraint cosmetic_items_rarity_check      check (rarity in ('common', 'rare', 'epic', 'legendary')),
  -- event : offert par un événement (`reward_campaigns.reward_item`).
  add constraint cosmetic_items_unlock_check      check (unlock in ('default', 'level', 'trophy', 'shop', 'event')),
  add constraint cosmetic_items_level_check       check (level_required between 1 and 99),
  add constraint cosmetic_items_cost_check        check (cost between 0 and 100000),
  add constraint cosmetic_items_trophy_check      check ((unlock = 'trophy') = (trophy_required is not null)),
  add constraint cosmetic_items_shop_check        check ((unlock = 'shop') = (cost > 0)),
  add constraint cosmetic_items_window_check      check (available_until is null or available_from is null or available_until > available_from);

-- Un objet possédé ne peut plus être supprimé du catalogue (le retirer :
-- `active = false` ou fin de période).
alter table public.player_cosmetics drop constraint if exists player_cosmetics_item_id_fkey;
alter table public.player_cosmetics
  add constraint player_cosmetics_item_id_fkey foreign key (item_id) references public.cosmetic_items (id) on delete restrict;

-- Nouveaux emplacements et trophées mis en avant (3 au plus).
alter table public.cosmetic_loadout
  add column banner text references public.cosmetic_items (id) on delete set null,
  add column avatar text references public.cosmetic_items (id) on delete set null,
  add column theme  text references public.cosmetic_items (id) on delete set null,
  add column featured_trophies text[] not null default '{}' check (cardinality(featured_trophies) <= 3);

/* ------------------------------------------------------------------ */
/* GH Coins                                                            */
/* ------------------------------------------------------------------ */

create table public.coin_wallets (
  user_id    uuid primary key references public.profiles (id) on delete cascade,
  balance    bigint not null default 0 check (balance >= 0),
  earned     bigint not null default 0 check (earned >= 0),
  spent      bigint not null default 0 check (spent >= 0),
  updated_at timestamptz not null default now(),
  check (balance = earned - spent)
);

-- Registre : une ligne par mouvement, jamais deux fois la même source.
create table public.coin_ledger (
  id            bigint generated always as identity primary key,
  user_id       uuid not null references public.profiles (id) on delete cascade,
  source        text not null check (char_length(source) between 3 and 120),
  kind          text not null check (kind in ('trophy', 'challenge', 'season', 'event', 'community', 'special', 'purchase')),
  -- Gain (> 0) ou dépense (< 0, achats seulement).
  amount        integer not null check (amount <> 0 and amount between -100000 and 100000),
  balance_after bigint not null check (balance_after >= 0),
  reason        text not null check (char_length(reason) between 1 and 120),
  item_id       text references public.cosmetic_items (id) on delete restrict,
  created_at    timestamptz not null default now(),
  unique (user_id, source),
  check ((kind = 'purchase') = (amount < 0))
);
create index coin_ledger_user on public.coin_ledger (user_id, id desc);

-- GH Coins d'un défi hebdomadaire (selon sa difficulté).
alter table public.challenge_definitions
  add column coins integer not null default 0 check (coins between 0 and 1000);
update public.challenge_definitions set coins = case difficulty when 'easy' then 15 when 'medium' then 35 else 75 end;

-- Défis saisonniers, événements, objectifs communautaires, récompenses
-- spéciales : une ligne chacun, évaluée par `sync_trophies`.
--   - season / event : `metric` du joueur sur [starts_at, ends_at) ≥ `threshold` ;
--   - community : la même mesure, additionnée sur tous les joueurs, atteint
--     `community_target`, et le joueur y a contribué (≥ `threshold`) ;
--   - special : `metric` nulle, versée à chaque compte actif pendant la période.
-- Les récompenses à mesure se réclament jusqu'à 14 jours après la fin.
create table public.reward_campaigns (
  id               text primary key check (id ~ '^[a-z0-9_]{2,40}$'),
  kind             text not null check (kind in ('season', 'event', 'community', 'special')),
  name             text not null check (char_length(name) between 1 and 60),
  description      text not null check (char_length(description) between 1 and 200),
  icon             text not null check (icon ~ '^[a-z0-9_]{1,30}$'),
  coins            integer not null check (coins between 1 and 5000),
  metric           text check (metric ~ '^[a-z_]{2,40}$'),
  threshold        integer not null default 1 check (threshold >= 1),
  unit             text not null default 'count' check (unit in ('count', 'minutes')),
  community_target bigint check (community_target is null or community_target >= 1),
  reward_item      text references public.cosmetic_items (id) on delete restrict,
  collection       text references public.cosmetic_collections (id) on delete set null,
  starts_at        timestamptz not null,
  ends_at          timestamptz not null,
  sort             integer not null default 0,
  active           boolean not null default true,
  check (ends_at > starts_at),
  check ((kind = 'community') = (community_target is not null)),
  check (kind = 'special' or metric is not null)
);

do $$
declare
  t text;
begin
  foreach t in array array['cosmetic_collections', 'coin_wallets', 'coin_ledger', 'reward_campaigns'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end;
$$;

/* ------------------------------------------------------------------ */
/* Contenu (relancer la migration met les textes à jour)               */
/* ------------------------------------------------------------------ */

insert into public.cosmetic_collections (id, name, tagline, description, accent, starts_at, ends_at, sort) values
  ('cyberpunk', 'Cyberpunk',     'Chrome, pluie acide et lignes de code.',          'Circuits gravés, glitchs maîtrisés et jaune signalétique : pour les joueurs qui vivent la nuit.',                     '#f5e663', null, null, 10),
  ('neon',      'Neon',          'Tout ce qui brille après minuit.',                'Tubes lumineux, roses électriques et violets profonds, pensés pour les profils qui se remarquent.',                  '#ff4fd8', null, null, 20),
  ('space',     'Space',         'Au-delà de la dernière planète.',                 'Nébuleuses, orbites et poussière d''étoiles : une collection calme et vaste.',                                       '#7c8cff', null, null, 30),
  ('racing',    'Racing',        'Pneus chauds, drapeau à damier.',                 'Asphalte, damiers et rouge des stands pour les amateurs de vitesse.',                                                '#ff4b3e', null, null, 40),
  ('winter',    'Winter',        'Édition limitée, jusqu''au 15 janvier.',          'Givre, aurores et flocons : une collection de saison, en vente pendant l''hiver seulement.',                          '#9fe3ff', '2026-12-01T00:00:00Z', '2027-01-15T00:00:00Z', 50),
  ('halloween', 'Halloween',     'Revient chaque automne.',                         'Citrouilles, spectres et chauves-souris : la collection d''octobre.',                                                '#ff8a1f', '2027-10-15T00:00:00Z', '2027-11-03T00:00:00Z', 60),
  ('legends',   'Édition Légende','Les pièces les plus rares du Hub.',              'Des objets légendaires, réservés aux joueurs confirmés (niveau 10 et plus) qui ont patiemment réuni leurs GH Coins.', '#ffb547', null, null, 70)
on conflict (id) do update set
  name = excluded.name, tagline = excluded.tagline, description = excluded.description, accent = excluded.accent,
  starts_at = excluded.starts_at, ends_at = excluded.ends_at, sort = excluded.sort;

-- Catalogue complet : objets d'origine (raretés et prix revus, `released_at`
-- nul) et nouveautés du Gaming Hub Store.
insert into public.cosmetic_items
  (id, kind, name, description, rarity, unlock, level_required, trophy_required, cost, collection, available_from, available_until, released_at, featured, sort) values
  -- Cadres d'avatar
  ('frame_bronze',      'frame',      'Cadre bronze',        'Un liseré cuivré, pour ses premiers pas.',                         'common',    'level',  3,  null,      0,    null,        null, null, null, false, 10),
  ('frame_silver',      'frame',      'Cadre argent',        'Liseré argenté des joueurs confirmés.',                            'rare',      'level',  10, null,      0,    null,        null, null, null, false, 20),
  ('frame_gold',        'frame',      'Cadre or',            'Liseré doré, réservé à l''élite.',                                  'epic',      'level',  25, null,      0,    null,        null, null, null, false, 30),
  ('frame_platinum',    'frame',      'Cadre platine',       'La marque des légendes.',                                          'legendary', 'trophy', 1,  'legend',  0,    null,        null, null, null, false, 40),
  ('frame_circuit',     'frame',      'Cadre circuit',       'Pistes gravées tout autour de l''avatar.',                          'rare',      'shop',   1,  null,      400,  'cyberpunk', null, null, null, false, 50),
  ('frame_neon',        'frame',      'Cadre néon',          'Un tube lumineux qui souligne l''avatar.',                          'epic',      'shop',   1,  null,      850,  'neon',      null, null, null, false, 60),
  ('frame_glitch',      'frame',      'Cadre glitch',        'Deux contours décalés, cyan et magenta, comme un signal brouillé.', 'rare',      'shop',   1,  null,      450,  'cyberpunk', null, null, '2026-12-17T00:00:00Z', false, 61),
  ('frame_orbit',       'frame',      'Orbite',              'Un satellite fait lentement le tour de l''avatar.',                 'epic',      'shop',   1,  null,      1000, 'space',     null, null, '2026-12-17T00:00:00Z', false, 62),
  ('frame_checker',     'frame',      'Damier',              'Le drapeau de l''arrivée, en couronne.',                            'rare',      'shop',   1,  null,      400,  'racing',    null, null, '2026-12-17T00:00:00Z', false, 63),
  ('frame_frost',       'frame',      'Givre',               'Un anneau de glace aux reflets bleutés.',                          'epic',      'shop',   1,  null,      900,  'winter',    '2026-12-01T00:00:00Z', '2027-01-15T00:00:00Z', '2026-12-17T00:00:00Z', true, 64),
  ('frame_sovereign',   'frame',      'Cadre souverain',     'Double anneau d''or ciselé, pour les profils d''exception.',         'legendary', 'shop',   10, null,      2400, 'legends',   null, null, '2026-12-17T00:00:00Z', false, 65),
  -- Badges (à côté du pseudo)
  ('badge_pioneer',     'badge',      'Pionnier',            'Présent depuis l''arrivée des trophées.',                          'common',    'trophy', 1,  'welcome', 0,    null,        null, null, null, false, 110),
  ('badge_social',      'badge',      'Âme du groupe',       'Pour celles et ceux qui animent les discussions.',                 'rare',      'trophy', 1,  'community', 0,  null,        null, null, null, false, 120),
  ('badge_collector',   'badge',      'Collection',          'Vingt jeux et plus.',                                              'rare',      'trophy', 1,  'confirmed_collector', 0, null, null, null, null, false, 130),
  ('badge_marathon',    'badge',      'Endurance',           'Cinquante heures au compteur.',                                    'epic',      'trophy', 1,  'no_life', 0,    null,        null, null, null, false, 140),
  ('badge_pad',         'badge',      'Manette',             'Le classique.',                                                    'common',    'shop',   1,  null,      150,  null,        null, null, null, false, 150),
  ('badge_star',        'badge',      'Étoile',              'Une étoile à côté du pseudo.',                                     'rare',      'shop',   1,  null,      300,  null,        null, null, null, false, 160),
  ('badge_bolt',        'badge',      'Éclair',              'Pour les plus rapides.',                                           'epic',      'shop',   1,  null,      600,  null,        null, null, null, false, 170),
  ('badge_chip',        'badge',      'Puce',                'Un processeur miniature, toujours en surcadence.',                 'rare',      'shop',   1,  null,      300,  'cyberpunk', null, null, '2026-12-17T00:00:00Z', false, 171),
  ('badge_planet',      'badge',      'Planète',             'Une planète et son anneau.',                                       'rare',      'shop',   1,  null,      300,  'space',     null, null, '2026-12-17T00:00:00Z', false, 172),
  ('badge_flag',        'badge',      'Drapeau',             'Le damier des vainqueurs.',                                        'common',    'shop',   1,  null,      150,  'racing',    null, null, '2026-12-17T00:00:00Z', false, 173),
  ('badge_snowflake',   'badge',      'Flocon',              'Six branches, aucune pareille.',                                   'common',    'shop',   1,  null,      150,  'winter',    '2026-12-01T00:00:00Z', '2027-01-15T00:00:00Z', '2026-12-17T00:00:00Z', false, 174),
  ('badge_bat',         'badge',      'Chauve-souris',       'Elle ne sort qu''en octobre.',                                     'common',    'shop',   1,  null,      150,  'halloween', '2027-10-15T00:00:00Z', '2027-11-03T00:00:00Z', '2027-10-15T00:00:00Z', false, 175),
  ('badge_gem',         'badge',      'Gemme',               'Une pierre taillée qui capte la lumière.',                         'legendary', 'shop',   10, null,      1800, 'legends',   null, null, '2026-12-17T00:00:00Z', false, 176),
  -- Fonds de profil
  ('bg_grid',           'background', 'Grille',              'Une trame fine derrière la carte de profil.',                      'common',    'shop',   1,  null,      200,  null,        null, null, null, false, 210),
  ('bg_carbon',         'background', 'Carbone',             'Tissage sombre et mat.',                                           'rare',      'shop',   1,  null,      400,  null,        null, null, null, false, 220),
  ('bg_aurora',         'background', 'Aurore',              'Des lueurs lentes, au niveau 15.',                                 'epic',      'level',  15, null,      0,    null,        null, null, null, false, 230),
  ('bg_constellation',  'background', 'Constellation',       'Un ciel d''étoiles reliées.',                                      'epic',      'shop',   1,  null,      800,  'space',     null, null, null, false, 240),
  ('bg_synthwave',      'background', 'Synthwave',           'Un soleil couchant sur une grille rose et violette.',              'epic',      'shop',   1,  null,      800,  'neon',      null, null, '2026-12-17T00:00:00Z', false, 241),
  ('bg_starfield',      'background', 'Champ d''étoiles',    'Des étoiles fines, à perte de vue.',                               'rare',      'shop',   1,  null,      450,  'space',     null, null, '2026-12-17T00:00:00Z', false, 242),
  ('bg_asphalt',        'background', 'Asphalte',            'Le grain de la piste et ses lignes blanches.',                     'common',    'shop',   1,  null,      200,  'racing',    null, null, '2026-12-17T00:00:00Z', false, 243),
  ('bg_snowfall',       'background', 'Chute de neige',      'Des flocons qui tombent sans bruit derrière le profil.',           'rare',      'shop',   1,  null,      500,  'winter',    '2026-12-01T00:00:00Z', '2027-01-15T00:00:00Z', '2026-12-17T00:00:00Z', false, 244),
  -- Couleurs du profil
  ('color_cobalt',      'color',      'Cobalt',              'Bleu profond.',                                                    'common',    'shop',   1,  null,      120,  null,        null, null, null, false, 310),
  ('color_emerald',     'color',      'Émeraude',            'Vert vif.',                                                        'common',    'shop',   1,  null,      120,  null,        null, null, null, false, 320),
  ('color_amber',       'color',      'Ambre',               'Orangé chaud.',                                                    'common',    'shop',   1,  null,      120,  null,        null, null, null, false, 330),
  ('color_violet',      'color',      'Pourpre',             'Offert au niveau 5.',                                              'rare',      'level',  5,  null,      0,    null,        null, null, null, false, 340),
  ('color_pearl',       'color',      'Or blanc',            'Offert au niveau 30.',                                             'epic',      'level',  30, null,      0,    null,        null, null, null, false, 350),
  ('color_neon_pink',   'color',      'Rose néon',           'Le rose des enseignes.',                                           'common',    'shop',   1,  null,      120,  'neon',      null, null, '2026-12-17T00:00:00Z', false, 360),
  ('color_cyan',        'color',      'Cyan',                'Le bleu des écrans de contrôle.',                                  'common',    'shop',   1,  null,      120,  'cyberpunk', null, null, '2026-12-17T00:00:00Z', false, 361),
  -- Titres
  ('title_rookie',      'title',      'Recrue',              'Le titre de départ.',                                              'common',    'default',1,  null,      0,    null,        null, null, null, false, 410),
  ('title_explorer',    'title',      'Explorateur',         'A ouvert toutes les portes du Hub.',                               'rare',      'trophy', 1,  'explorer', 0,   null,        null, null, null, false, 420),
  ('title_veteran',     'title',      'Vétéran',             'Niveau 10 atteint.',                                               'rare',      'trophy', 1,  'veteran', 0,    null,        null, null, null, false, 430),
  ('title_hunter',      'title',      'Chasseur de défis',   'Vingt-cinq défis réussis.',                                        'epic',      'trophy', 1,  'challenge_hunter', 0, null,   null, null, null, false, 440),
  ('title_legend',      'title',      'Légende',             'Niveau 50 atteint.',                                               'legendary', 'trophy', 1,  'legend',  0,    null,        null, null, null, false, 450),
  ('title_night',       'title',      'Noctambule',          'Pour les sessions qui finissent tard.',                            'rare',      'shop',   1,  null,      350,  null,        null, null, null, false, 460),
  ('title_tactician',   'title',      'Stratège',            'Toujours un coup d''avance.',                                      'rare',      'shop',   1,  null,      350,  null,        null, null, null, false, 470),
  ('title_netrunner',   'title',      'Netrunner',           'Entre dans les systèmes, ressort sans trace.',                     'rare',      'shop',   1,  null,      350,  'cyberpunk', null, null, '2026-12-17T00:00:00Z', false, 471),
  ('title_neon',        'title',      'Enfant des néons',    'A grandi sous les enseignes.',                                     'rare',      'shop',   1,  null,      350,  'neon',      null, null, '2026-12-17T00:00:00Z', false, 472),
  ('title_stargazer',   'title',      'Voyageur stellaire',  'Toujours un œil vers les étoiles.',                                'rare',      'shop',   1,  null,      350,  'space',     null, null, '2026-12-17T00:00:00Z', false, 473),
  ('title_pilot',       'title',      'Pilote d''élite',     'Freine tard, accélère tôt.',                                       'rare',      'shop',   1,  null,      350,  'racing',    null, null, '2026-12-17T00:00:00Z', false, 474),
  ('title_frost',       'title',      'Cœur de glace',       'Imperturbable, même en prolongations.',                            'rare',      'shop',   1,  null,      350,  'winter',    '2026-12-01T00:00:00Z', '2027-01-15T00:00:00Z', '2026-12-17T00:00:00Z', false, 475),
  ('title_collector',   'title',      'Collectionneur',      'Pour ceux qui veulent tout avoir.',                                'epic',      'shop',   1,  null,      900,  null,        null, null, '2026-12-17T00:00:00Z', false, 476),
  ('title_mythic',      'title',      'Mythique',            'Le titre le plus rare du Gaming Hub Store.',                       'legendary', 'shop',   10, null,      2500, 'legends',   null, null, '2026-12-17T00:00:00Z', true,  477),
  ('title_festive',     'title',      'Esprit festif',       'Offert aux joueurs du Festival d''hiver.',                         'epic',      'event',  1,  null,      0,    'winter',    null, null, '2026-12-17T00:00:00Z', false, 478),
  -- Icônes de niveau
  ('icon_shield',       'icon',       'Bouclier',            'L''emblème de départ.',                                            'common',    'default',1,  null,      0,    null,        null, null, null, false, 510),
  ('icon_skull',        'icon',       'Crâne',               'Pour les joueurs sans pitié.',                                     'rare',      'shop',   1,  null,      350,  null,        null, null, null, false, 520),
  ('icon_crown',        'icon',       'Couronne',            'Offerte au niveau 40.',                                            'epic',      'level',  40, null,      0,    null,        null, null, null, false, 530),
  -- Effets
  ('fx_halo',           'effect',     'Halo',                'Un anneau de lumière lent autour de l''avatar, au niveau 20.',      'epic',      'level',  20, null,      0,    null,        null, null, null, false, 610),
  ('fx_prism',          'effect',     'Prisme',              'Reflets irisés, au niveau 40.',                                    'legendary', 'level',  40, null,      0,    null,        null, null, null, false, 620),
  ('fx_ember',          'effect',     'Braises',             'Réservé aux détenteurs du Platine Gaming Hub.',                    'legendary', 'trophy', 1,  'hub_platinum', 0, null,       null, null, null, false, 630),
  ('fx_pulse',          'effect',     'Pulsation',           'L''avatar respire au rythme d''un néon.',                           'rare',      'shop',   1,  null,      600,  'neon',      null, null, '2026-12-17T00:00:00Z', false, 640),
  ('fx_glitch',         'effect',     'Glitch',              'De brèves interférences cyan et magenta.',                         'epic',      'shop',   1,  null,      1100, 'cyberpunk', null, null, '2026-12-17T00:00:00Z', false, 641),
  ('fx_snow',           'effect',     'Flocons',             'Quelques flocons tournent autour de l''avatar.',                   'epic',      'shop',   1,  null,      1000, 'winter',    '2026-12-01T00:00:00Z', '2027-01-15T00:00:00Z', '2026-12-17T00:00:00Z', false, 642),
  ('fx_comet',          'effect',     'Comète',              'Une traînée de lumière en orbite permanente.',                     'legendary', 'shop',   10, null,      2000, 'space',     null, null, '2026-12-17T00:00:00Z', false, 643),
  -- Bannières de profil
  ('banner_dusk',       'banner',     'Crépuscule',          'Un dégradé de fin de journée, du corail au bleu nuit.',            'common',    'shop',   1,  null,      150,  null,        null, null, '2026-12-17T00:00:00Z', false, 710),
  ('banner_tide',       'banner',     'Marée haute',         'Des vagues superposées, turquoise et marine.',                     'common',    'shop',   1,  null,      150,  null,        null, null, '2026-12-17T00:00:00Z', false, 711),
  ('banner_cyber_grid', 'banner',     'Grille cyber',        'Une ville en fil de fer sous une lumière jaune.',                  'rare',      'shop',   1,  null,      400,  'cyberpunk', null, null, '2026-12-17T00:00:00Z', false, 712),
  ('banner_neon_rain',  'banner',     'Pluie de néons',      'Des traits de lumière qui tombent en diagonale.',                  'epic',      'shop',   1,  null,      900,  'neon',      null, null, '2026-12-17T00:00:00Z', true,  713),
  ('banner_nebula',     'banner',     'Nébuleuse',           'Des nuages de gaz violets et bleus, piqués d''étoiles.',            'epic',      'shop',   1,  null,      900,  'space',     null, null, '2026-12-17T00:00:00Z', false, 714),
  ('banner_finish',     'banner',     'Ligne d''arrivée',    'Damier, bande rouge et vitesse.',                                  'rare',      'shop',   1,  null,      400,  'racing',    null, null, '2026-12-17T00:00:00Z', false, 715),
  ('banner_northern',   'banner',     'Aurore boréale',      'Des voiles verts et bleus au-dessus d''un horizon enneigé.',        'epic',      'shop',   1,  null,      850,  'winter',    '2026-12-01T00:00:00Z', '2027-01-15T00:00:00Z', '2026-12-17T00:00:00Z', true, 716),
  ('banner_pumpkin',    'banner',     'Nuit des citrouilles','Une lune orange sur un champ de citrouilles.',                     'rare',      'shop',   1,  null,      400,  'halloween', '2027-10-15T00:00:00Z', '2027-11-03T00:00:00Z', '2027-10-15T00:00:00Z', false, 717),
  ('banner_pantheon',   'banner',     'Panthéon',            'Colonnes de lumière dorée : la bannière de l''Édition Légende.',    'legendary', 'shop',   10, null,      2000, 'legends',   null, null, '2026-12-17T00:00:00Z', true,  718),
  -- Avatars illustrés (remplacent la photo sur le profil)
  ('avatar_fox',        'avatar',     'Renard',              'Un renard géométrique, malin et discret.',                         'common',    'shop',   1,  null,      200,  null,        null, null, '2026-12-17T00:00:00Z', false, 810),
  ('avatar_android',    'avatar',     'Androïde',            'Visière lumineuse et circuits apparents.',                         'rare',      'shop',   1,  null,      450,  'cyberpunk', null, null, '2026-12-17T00:00:00Z', false, 811),
  ('avatar_astronaut',  'avatar',     'Astronaute',          'Casque, visière dorée et reflet d''étoiles.',                      'epic',      'shop',   1,  null,      950,  'space',     null, null, '2026-12-17T00:00:00Z', true,  812),
  ('avatar_racer',      'avatar',     'Pilote',              'Casque intégral aux couleurs de l''écurie.',                       'rare',      'shop',   1,  null,      450,  'racing',    null, null, '2026-12-17T00:00:00Z', false, 813),
  ('avatar_yeti',       'avatar',     'Yéti',                'Une boule de poils très sympathique.',                             'rare',      'shop',   1,  null,      450,  'winter',    '2026-12-01T00:00:00Z', '2027-01-15T00:00:00Z', '2026-12-17T00:00:00Z', false, 814),
  ('avatar_ghost',      'avatar',     'Spectre',             'Il apparaît en octobre et disparaît sans prévenir.',               'rare',      'shop',   1,  null,      450,  'halloween', '2027-10-15T00:00:00Z', '2027-11-03T00:00:00Z', '2027-10-15T00:00:00Z', false, 815),
  ('avatar_phoenix',    'avatar',     'Phénix',              'Renaît de chaque défaite, plus lumineux qu''avant.',                'legendary', 'shop',   10, null,      2200, 'legends',   null, null, '2026-12-17T00:00:00Z', false, 816),
  -- Thèmes de profil
  ('theme_midnight',    'theme',      'Minuit',              'Bleu nuit et argent : sobre et élégant.',                          'common',    'shop',   1,  null,      250,  null,        null, null, '2026-12-17T00:00:00Z', false, 910),
  ('theme_cyberpunk',   'theme',      'Cyberpunk',           'Jaune signalétique, cyan et noir profond.',                        'epic',      'shop',   1,  null,      1000, 'cyberpunk', null, null, '2026-12-17T00:00:00Z', true,  911),
  ('theme_neon',        'theme',      'Néon',                'Rose électrique et violet sur fond d''encre.',                      'epic',      'shop',   1,  null,      1000, 'neon',      null, null, '2026-12-17T00:00:00Z', false, 912),
  ('theme_deep_space',  'theme',      'Espace profond',      'Indigo, poussière d''étoiles et halo lunaire.',                     'epic',      'shop',   1,  null,      1000, 'space',     null, null, '2026-12-17T00:00:00Z', false, 913),
  ('theme_pitlane',     'theme',      'Stand',               'Rouge course, carbone et blanc piste.',                            'rare',      'shop',   1,  null,      500,  'racing',    null, null, '2026-12-17T00:00:00Z', false, 914),
  ('theme_glacier',     'theme',      'Glacier',             'Bleu glacier et blanc neige.',                                     'rare',      'shop',   1,  null,      600,  'winter',    '2026-12-01T00:00:00Z', '2027-01-15T00:00:00Z', '2026-12-17T00:00:00Z', false, 915),
  ('theme_gold',        'theme',      'Édition or',          'Noir laqué et or : le thème de l''Édition Légende.',                'legendary', 'shop',   10, null,      2500, 'legends',   null, null, '2026-12-17T00:00:00Z', false, 916)
on conflict (id) do update set
  kind = excluded.kind, name = excluded.name, description = excluded.description, rarity = excluded.rarity,
  unlock = excluded.unlock, level_required = excluded.level_required, trophy_required = excluded.trophy_required,
  cost = excluded.cost, collection = excluded.collection, available_from = excluded.available_from,
  available_until = excluded.available_until, released_at = excluded.released_at, featured = excluded.featured,
  sort = excluded.sort;

-- Nouveaux trophées : boutique et rareté légendaire.
insert into public.trophy_definitions (id, category, rarity, name, description, icon, xp, metric, threshold, hidden, sort) values
  ('first_purchase', 'progression', 'bronze',    'Première emplette',  'Acheter un premier objet dans le Gaming Hub Store.', 'coin',  20,   'store_purchases', 1,  false, 390),
  ('curator',        'progression', 'gold',      'Conservateur',       'Acheter 15 objets dans le Gaming Hub Store.',        'coin',  200,  'store_purchases', 15, false, 395),
  ('living_legend',  'progression', 'legendary', 'Légende vivante',    'Atteindre le niveau 75.',                            'crown', 3000, 'level',           75, false, 400)
on conflict (id) do update set
  category = excluded.category, rarity = excluded.rarity, name = excluded.name, description = excluded.description,
  icon = excluded.icon, xp = excluded.xp, metric = excluded.metric, threshold = excluded.threshold,
  hidden = excluded.hidden, sort = excluded.sort;

insert into public.reward_campaigns (id, kind, name, description, icon, coins, metric, threshold, unit, community_target, reward_item, collection, starts_at, ends_at, sort) values
  ('store_launch',     'special',   'Ouverture du Gaming Hub Store', 'Un cadeau de bienvenue pour l''ouverture de la boutique.',                                  'sparkle',   150, null,              1,    'count',   null,  null,            null,     '2026-12-17T00:00:00Z', '2027-02-01T00:00:00Z', 10),
  ('season_1_play',    'season',    'Saison 1 · Hiver',              'Jouer 20 heures depuis le Hub pendant la saison.',                                         'hourglass', 400, 'play_minutes',    1200, 'minutes', null,  null,            null,     '2026-12-01T00:00:00Z', '2027-03-01T00:00:00Z', 20),
  ('season_1_social',  'season',    'Saison 1 · Esprit d''équipe',   'Envoyer 200 messages dans des conversations pendant la saison.',                           'bubble',    150, 'messages',        200,  'count',   null,  null,            null,     '2026-12-01T00:00:00Z', '2027-03-01T00:00:00Z', 30),
  ('season_1_trophies','season',    'Saison 1 · Chasseur',           'Débloquer 5 trophées pendant la saison.',                                                  'trophy',    200, 'trophies',        5,    'count',   null,  null,            null,     '2026-12-01T00:00:00Z', '2027-03-01T00:00:00Z', 40),
  ('winter_festival',  'event',     'Festival d''hiver',             'Jouer 7 jours différents pendant le festival. Récompense : le titre « Esprit festif ».',   'calendar',  200, 'play_days',       7,    'count',   null,  'title_festive', 'winter', '2026-12-15T00:00:00Z', '2027-01-06T00:00:00Z', 50),
  ('community_winter', 'community', 'Objectif communautaire : 1 000 heures', 'Tous ensemble, cumuler 1 000 heures de jeu sur le Hub cet hiver. Chaque joueur qui a joué au moins 1 heure est récompensé.', 'crowd', 250, 'play_minutes', 60, 'minutes', 60000, null, 'winter', '2026-12-15T00:00:00Z', '2027-01-31T00:00:00Z', 60)
on conflict (id) do update set
  kind = excluded.kind, name = excluded.name, description = excluded.description, icon = excluded.icon, coins = excluded.coins,
  metric = excluded.metric, threshold = excluded.threshold, unit = excluded.unit, community_target = excluded.community_target,
  reward_item = excluded.reward_item, collection = excluded.collection, starts_at = excluded.starts_at,
  ends_at = excluded.ends_at, sort = excluded.sort;

/* ------------------------------------------------------------------ */
/* Calculs internes (non exposés)                                      */
/* ------------------------------------------------------------------ */

-- GH Coins d'un trophée selon sa rareté.
create or replace function public.trophy_coins(rarity text)
returns integer
language sql immutable set search_path = ''
as $$
  select case rarity
    when 'bronze' then 10 when 'silver' then 25 when 'gold' then 50 when 'platinum' then 100 when 'legendary' then 250 else 0 end;
$$;

create or replace function public.ensure_wallet(uid uuid)
returns void
language sql security definer set search_path = ''
as $$
  insert into public.coin_wallets (user_id) values (uid) on conflict do nothing;
$$;

-- Verse des GH Coins une seule fois par source ; vrai s'ils viennent d'être
-- versés. Le registre est écrit d'abord (conflit : rien ne change), puis le
-- portefeuille, verrouillé par la mise à jour.
create or replace function public.grant_coins(uid uuid, src text, amount integer, coin_kind text, why text)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  entry bigint;
  bal bigint;
begin
  if amount is null or amount <= 0 or coin_kind = 'purchase' then return false; end if;
  perform public.ensure_wallet(uid);
  insert into public.coin_ledger (user_id, source, kind, amount, balance_after, reason)
  values (uid, src, coin_kind, amount, 0, left(why, 120))
  on conflict (user_id, source) do nothing
  returning id into entry;
  if entry is null then return false; end if;
  update public.coin_wallets
     set balance = balance + amount, earned = earned + amount, updated_at = now()
   where user_id = uid
  returning balance into bal;
  update public.coin_ledger set balance_after = bal where id = entry;
  return true;
end;
$$;

-- Total d'une mesure sur tous les joueurs (objectifs communautaires).
create or replace function public.community_metric(metric text, since timestamptz, until timestamptz)
returns bigint
language plpgsql stable security definer set search_path = ''
as $$
declare
  v bigint := 0;
begin
  case metric
    when 'play_minutes' then
      select coalesce(sum(s.minutes), 0) into v from public.play_sessions s where s.started_at >= since and s.started_at < until;
    when 'launches' then
      select count(*) into v from public.game_launches l where l.launched_at >= since and l.launched_at < until;
    when 'trophies' then
      select count(*) into v from public.player_trophies t where t.unlocked_at >= since and t.unlocked_at < until;
    when 'challenges' then
      select count(*) into v from public.challenge_progress p where p.completed_at >= since and p.completed_at < until;
    else
      v := 0;
  end case;
  return coalesce(v, 0);
end;
$$;

-- Objet en vente à l'instant ?
create or replace function public.on_sale(i public.cosmetic_items)
returns boolean
language sql stable set search_path = ''
as $$
  select i.active and i.unlock = 'shop'
     and (i.available_from is null or i.available_from <= now())
     and (i.available_until is null or now() < i.available_until)
     and (i.collection is null or exists (
       select 1 from public.cosmetic_collections c where c.id = i.collection and c.active));
$$;

-- Mesures : celles de la migration des trophées, plus les achats en
-- boutique ; « hub_completion » ne compte que bronze, argent et or.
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
      select (coalesce(l.frame, l.badge, l.background, l.color, l.title, l.icon, l.effect, l.banner, l.avatar, l.theme) is not null)::integer into v
        from public.cosmetic_loadout l where l.user_id = uid;
    when 'store_purchases' then
      select count(*) into v from public.player_cosmetics o
       where o.user_id = uid and o.paid > 0 and o.acquired_at >= lo and o.acquired_at < hi;
    when 'hub_completion' then
      select (not exists (
        select 1 from public.trophy_definitions d
         where d.active and d.rarity in ('bronze', 'silver', 'gold')
           and not exists (select 1 from public.player_trophies t where t.user_id = uid and t.trophy_id = d.id)
      ))::integer into v;
    else
      v := 0;
  end case;
  return least(coalesce(v, 0), 2000000000)::integer;
end;
$$;

create or replace function public.loadout_json(uid uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select jsonb_build_object('frame', l.frame, 'badge', l.badge, 'background', l.background, 'color', l.color,
                               'title', l.title, 'icon', l.icon, 'effect', l.effect, 'banner', l.banner,
                               'avatar', l.avatar, 'theme', l.theme, 'featured', to_jsonb(l.featured_trophies))
       from public.cosmetic_loadout l where l.user_id = uid),
    '{}'::jsonb);
$$;

/* ------------------------------------------------------------------ */
/* Évaluation : XP, trophées, défis, puis GH Coins                     */
/* ------------------------------------------------------------------ */

-- Comme dans la migration des trophées, plus : GH Coins de chaque trophée
-- (selon la rareté) et de chaque défi ; rattrapage des trophées et défis
-- obtenus avant les GH Coins ; défis saisonniers, événements, objectifs
-- communautaires et récompenses spéciales. Renvoie aussi `coins` (gains de
-- ce passage), `coins_gained` et `coins_balance`.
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
  coins jsonb := '[]'::jsonb;
  coins_total bigint := 0;
  added jsonb;
  cache jsonb;
  t record;
  c record;
  k record;
  val integer;
  amount integer;
  n integer;
  changed boolean;
  rounds integer := 0;
  d date;
  social boolean;
  eligible boolean;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  perform pg_advisory_xact_lock(hashtext('gh-trophies:' || me::text));
  insert into public.player_progress (user_id) values (me) on conflict do nothing;
  if exists (select 1 from public.player_progress where user_id = me and synced_at > now() - interval '3 seconds') then
    return jsonb_build_object('throttled', true, 'unlocked', unlocked, 'challenges', completed, 'rewards', rewards, 'coins', coins);
  end if;
  perform public.ensure_wallet(me);

  xp_before := public.xp_total(me);
  select case when pp.synced_at is null then public.level_of(xp_before) else pp.level end
    into level_before from public.player_progress pp where pp.user_id = me;
  week := public.ensure_week();
  week_lo := public.utc_day_start(week);
  week_hi := public.utc_day_start(week + 7);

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
          amount := public.trophy_coins(t.rarity);
          if public.grant_coins(me, 'trophy:' || t.id, amount, 'trophy', 'Trophée « ' || t.name || ' »') then
            coins := coins || jsonb_build_array(jsonb_build_object('kind', 'trophy', 'amount', amount, 'reason', 'Trophée « ' || t.name || ' »'));
            coins_total := coins_total + amount;
          else
            amount := 0;
          end if;
          unlocked := unlocked || jsonb_build_array(jsonb_build_object(
            'id', t.id, 'name', t.name, 'description', t.description, 'rarity', t.rarity,
            'xp', t.xp, 'coins', amount, 'icon', t.icon, 'category', t.category));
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
          amount := c.coins;
          if public.grant_coins(me, 'challenge:' || week || ':' || c.id, amount, 'challenge', 'Défi « ' || c.name || ' »') then
            coins := coins || jsonb_build_array(jsonb_build_object('kind', 'challenge', 'amount', amount, 'reason', 'Défi « ' || c.name || ' »'));
            coins_total := coins_total + amount;
          else
            amount := 0;
          end if;
          completed := completed || jsonb_build_array(jsonb_build_object(
            'id', c.id, 'name', c.name, 'description', c.description, 'difficulty', c.difficulty,
            'xp', c.xp, 'coins', amount, 'icon', c.icon));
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

  -- Rattrapage : trophées et défis obtenus avant les GH Coins (ou dont le
  -- versement a manqué). Même source qu'au déblocage : jamais deux fois.
  for t in
    select d.id, d.name, d.rarity from public.player_trophies p
      join public.trophy_definitions d on d.id = p.trophy_id
     where p.user_id = me
       and not exists (select 1 from public.coin_ledger l where l.user_id = me and l.source = 'trophy:' || d.id)
  loop
    amount := public.trophy_coins(t.rarity);
    if public.grant_coins(me, 'trophy:' || t.id, amount, 'trophy', 'Trophée « ' || t.name || ' »') then
      coins := coins || jsonb_build_array(jsonb_build_object('kind', 'trophy', 'amount', amount, 'reason', 'Trophée « ' || t.name || ' »', 'retro', true));
      coins_total := coins_total + amount;
    end if;
  end loop;
  for c in
    select p.week_start, d.id, d.name, d.coins from public.challenge_progress p
      join public.challenge_definitions d on d.id = p.challenge_id
     where p.user_id = me and p.completed_at is not null and d.coins > 0
       and not exists (select 1 from public.coin_ledger l where l.user_id = me and l.source = 'challenge:' || p.week_start || ':' || d.id)
  loop
    if public.grant_coins(me, 'challenge:' || c.week_start || ':' || c.id, c.coins, 'challenge', 'Défi « ' || c.name || ' »') then
      coins := coins || jsonb_build_array(jsonb_build_object('kind', 'challenge', 'amount', c.coins, 'reason', 'Défi « ' || c.name || ' »', 'retro', true));
      coins_total := coins_total + c.coins;
    end if;
  end loop;

  -- Saisons, événements, objectifs communautaires, récompenses spéciales.
  for k in
    select r.* from public.reward_campaigns r
     where r.active and r.starts_at <= now()
       and now() < r.ends_at + case when r.metric is null then interval '0' else interval '14 days' end
       and not exists (select 1 from public.coin_ledger l where l.user_id = me and l.source = r.kind || ':' || r.id)
     order by r.sort
  loop
    if k.metric is null then
      eligible := true;
    else
      eligible := public.trophy_metric(me, k.metric, k.starts_at, k.ends_at) >= k.threshold;
      if eligible and k.kind = 'community' then
        eligible := public.community_metric(k.metric, k.starts_at, k.ends_at) >= k.community_target;
      end if;
    end if;
    continue when not eligible;
    if public.grant_coins(me, k.kind || ':' || k.id, k.coins, k.kind, k.name) then
      coins := coins || jsonb_build_array(jsonb_build_object('kind', k.kind, 'amount', k.coins, 'reason', k.name, 'icon', k.icon));
      coins_total := coins_total + k.coins;
      if k.reward_item is not null then
        insert into public.player_cosmetics (user_id, item_id, paid) values (me, k.reward_item, 0) on conflict do nothing;
        get diagnostics n = row_count;
        if n > 0 then
          rewards := rewards || coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'kind', i.kind, 'rarity', i.rarity))
                                            from public.cosmetic_items i where i.id = k.reward_item), '[]'::jsonb);
        end if;
      end if;
    end if;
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
    'xp_gained', xp_after - xp_before, 'level_before', level_before, 'level', public.level_of(xp_after),
    'coins', coins, 'coins_gained', coins_total,
    'coins_balance', (select w.balance from public.coin_wallets w where w.user_id = me));
end;
$$;

/* ------------------------------------------------------------------ */
/* Profil, défis                                                       */
/* ------------------------------------------------------------------ */

-- Comme avant ; `coins` (soi seulement) remplace les crédits. `credits`
-- reste renseigné (même valeur) pour les versions précédentes du launcher.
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
  wallet bigint;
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
  if me = target then
    select coalesce((select w.balance from public.coin_wallets w where w.user_id = me), 0) into wallet;
  end if;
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
        'platinum', count(*) filter (where d.rarity = 'platinum'),
        'legendary', count(*) filter (where d.rarity = 'legendary'))
        from public.player_trophies t join public.trophy_definitions d on d.id = t.trophy_id and d.active
       where t.user_id = target),
    'challenges', (select count(*) from public.challenge_progress c where c.user_id = target and c.completed_at is not null),
    'loadout', public.loadout_json(target),
    'unlocked', coalesce((
      select jsonb_agg(jsonb_build_object('id', t.trophy_id, 'at', t.unlocked_at) order by t.unlocked_at desc)
        from public.player_trophies t join public.trophy_definitions d on d.id = t.trophy_id and d.active
       where t.user_id = target), '[]'::jsonb),
    'coins', wallet,
    'credits', wallet
  );
end;
$$;

-- Défis de la semaine, avec leurs GH Coins.
drop function if exists public.my_challenges();
create function public.my_challenges()
returns table (
  challenge_id text, name text, description text, difficulty text, icon text, unit text,
  target integer, xp integer, progress integer, completed_at timestamptz, week_start date, ends_at timestamptz, coins integer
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
           p.completed_at, week, public.utc_day_start(week + 7), d.coins
      from public.weekly_challenges w
      join public.challenge_definitions d on d.id = w.challenge_id
      left join public.challenge_progress p on p.user_id = me and p.week_start = w.week_start and p.challenge_id = w.challenge_id
     where w.week_start = week
     order by w.slot;
end;
$$;

/* ------------------------------------------------------------------ */
/* Boutique                                                            */
/* ------------------------------------------------------------------ */

-- Portefeuille du joueur connecté.
create or replace function public.my_wallet()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  w public.coin_wallets;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select * into w from public.coin_wallets where user_id = me;
  return jsonb_build_object('balance', coalesce(w.balance, 0), 'earned', coalesce(w.earned, 0), 'spent', coalesce(w.spent, 0));
end;
$$;

-- Catalogue de la boutique et inventaire : objets actifs, plus ceux que le
-- joueur possède même s'ils ont été retirés. `on_sale` : achetable à
-- l'instant (hors niveau et solde) ; `popularity` : achats des 30 derniers
-- jours, tous joueurs confondus.
create or replace function public.store_catalog()
returns table (
  id text, kind text, name text, description text, rarity text, unlock text, level_required integer,
  trophy_required text, trophy_name text, cost integer, collection text, available_from timestamptz,
  available_until timestamptz, released_at timestamptz, featured boolean, sort integer, popularity integer,
  on_sale boolean, owned boolean, acquired_at timestamptz, paid integer, equipped boolean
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
           t.name, i.cost, i.collection, i.available_from, i.available_until, i.released_at, i.featured, i.sort,
           (select count(*) from public.player_cosmetics o where o.item_id = i.id and o.paid > 0
               and o.acquired_at > now() - interval '30 days')::integer,
           public.on_sale(i),
           o.user_id is not null, o.acquired_at, o.paid,
           (worn ->> i.kind) = i.id
      from public.cosmetic_items i
      left join public.trophy_definitions t on t.id = i.trophy_required
      left join public.player_cosmetics o on o.item_id = i.id and o.user_id = me
     where i.active or o.user_id is not null
     order by i.sort;
end;
$$;

create or replace function public.store_collections()
returns table (
  id text, name text, tagline text, description text, accent text, starts_at timestamptz, ends_at timestamptz,
  items integer, owned integer, sort integer
)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  return query
    select c.id, c.name, c.tagline, c.description, c.accent, c.starts_at, c.ends_at,
           (select count(*) from public.cosmetic_items i where i.collection = c.id and i.active)::integer,
           (select count(*) from public.cosmetic_items i join public.player_cosmetics o on o.item_id = i.id and o.user_id = me
             where i.collection = c.id)::integer,
           c.sort
      from public.cosmetic_collections c
     where c.active
     order by c.sort;
end;
$$;

-- Achat avec les GH Coins ; renvoie le solde restant. Tout ou rien.
create or replace function public.buy_cosmetic(item text)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  i public.cosmetic_items;
  bal bigint;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  perform pg_advisory_xact_lock(hashtext('gh-trophies:' || me::text));
  select * into i from public.cosmetic_items where id = item;
  if not found or not i.active then raise exception 'unknown_item'; end if;
  if i.unlock <> 'shop' then raise exception 'not_for_sale'; end if;
  if not public.on_sale(i) then raise exception 'not_available'; end if;
  if exists (select 1 from public.player_cosmetics where user_id = me and item_id = item) then raise exception 'already_owned'; end if;
  if public.level_of(public.xp_total(me)) < i.level_required then raise exception 'level_too_low'; end if;
  perform public.ensure_wallet(me);
  update public.coin_wallets
     set balance = balance - i.cost, spent = spent + i.cost, updated_at = now()
   where user_id = me and balance >= i.cost
  returning balance into bal;
  if not found then raise exception 'not_enough_coins'; end if;
  insert into public.player_cosmetics (user_id, item_id, paid) values (me, item, i.cost);
  insert into public.coin_ledger (user_id, source, kind, amount, balance_after, reason, item_id)
  values (me, 'purchase:' || item, 'purchase', -i.cost, bal, left('Achat : ' || i.name, 120), item);
  return bal;
end;
$$;

-- Porte un objet possédé (`item` nul : vide l'emplacement). Un objet retiré
-- de la boutique reste portable.
create or replace function public.equip_cosmetic(slot text, item text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if slot not in ('frame', 'badge', 'background', 'color', 'title', 'icon', 'effect', 'banner', 'avatar', 'theme') then
    raise exception 'invalid_slot';
  end if;
  if item is not null and not exists (
    select 1 from public.player_cosmetics o join public.cosmetic_items i on i.id = o.item_id
     where o.user_id = me and o.item_id = item and i.kind = slot
  ) then
    raise exception 'not_owned';
  end if;
  insert into public.cosmetic_loadout (user_id) values (me) on conflict do nothing;
  execute format('update public.cosmetic_loadout set %I = $1, updated_at = now() where user_id = $2', slot) using item, me;
end;
$$;

-- Enregistre la personnalisation en une fois (éditeur de profil) : les
-- emplacements présents dans `changes` (valeur nulle : vidé) et `featured`
-- (trophées mis en avant, 3 au plus, obtenus). Tout est vérifié avant
-- d'écrire quoi que ce soit.
create or replace function public.save_loadout(changes jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  key text;
  item text;
  picks text[];
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if changes is null or jsonb_typeof(changes) <> 'object' then raise exception 'invalid_loadout'; end if;
  for key in select jsonb_object_keys(changes) loop
    if key = 'featured' then
      if jsonb_typeof(changes -> key) <> 'array' or jsonb_array_length(changes -> key) > 3 then raise exception 'too_many_featured'; end if;
      select coalesce(array_agg(distinct v), '{}') into picks from jsonb_array_elements_text(changes -> key) v;
      if exists (
        select 1 from unnest(picks) p
         where not exists (select 1 from public.player_trophies t where t.user_id = me and t.trophy_id = p)
      ) then
        raise exception 'trophy_not_owned';
      end if;
    elsif key in ('frame', 'badge', 'background', 'color', 'title', 'icon', 'effect', 'banner', 'avatar', 'theme') then
      item := changes ->> key;
      if item is not null and not exists (
        select 1 from public.player_cosmetics o join public.cosmetic_items i on i.id = o.item_id
         where o.user_id = me and o.item_id = item and i.kind = key
      ) then
        raise exception 'not_owned';
      end if;
    else
      raise exception 'invalid_slot';
    end if;
  end loop;

  insert into public.cosmetic_loadout (user_id) values (me) on conflict do nothing;
  for key in select jsonb_object_keys(changes) loop
    if key = 'featured' then
      -- Ordre choisi conservé, doublons retirés.
      select coalesce(array_agg(v order by o), '{}') into picks
        from (select distinct on (v) v, o from jsonb_array_elements_text(changes -> 'featured') with ordinality as x(v, o) order by v, o) s;
      update public.cosmetic_loadout set featured_trophies = picks, updated_at = now() where user_id = me;
    else
      execute format('update public.cosmetic_loadout set %I = $1, updated_at = now() where user_id = $2', key)
        using changes ->> key, me;
    end if;
  end loop;
  return public.loadout_json(me);
end;
$$;

-- Historique des GH Coins, du plus récent au plus ancien, par pages de
-- `page_size` (100 au plus) ; `before` : identifiant de la dernière ligne lue.
create or replace function public.coin_history(before bigint default null, page_size integer default 50)
returns table (id bigint, kind text, amount integer, balance_after bigint, reason text, item_id text, created_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select l.id, l.kind, l.amount, l.balance_after, l.reason, l.item_id, l.created_at
    from public.coin_ledger l
   where l.user_id = auth.uid() and (before is null or l.id < before)
   order by l.id desc
   limit least(greatest(coalesce(page_size, 50), 1), 100);
$$;

-- Défis saisonniers, événements, objectifs communautaires et récompenses
-- spéciales : en cours, à venir (60 jours) et terminés depuis peu, avec la
-- progression du joueur et celle de la communauté.
create or replace function public.coin_campaigns()
returns table (
  id text, kind text, name text, description text, icon text, coins integer, unit text, threshold integer,
  progress integer, community_target bigint, community_progress bigint, reward_item text, reward_item_name text,
  collection text, starts_at timestamptz, ends_at timestamptz, claimed_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  return query
    select r.id, r.kind, r.name, r.description, r.icon, r.coins, r.unit, r.threshold,
           case when r.metric is null or r.starts_at > now() then 0
                else least(public.trophy_metric(me, r.metric, r.starts_at, r.ends_at), r.threshold) end,
           r.community_target,
           case when r.kind = 'community' and r.starts_at <= now() then public.community_metric(r.metric, r.starts_at, r.ends_at) end,
           r.reward_item, i.name, r.collection, r.starts_at, r.ends_at, l.created_at
      from public.reward_campaigns r
      left join public.cosmetic_items i on i.id = r.reward_item
      left join public.coin_ledger l on l.user_id = me and l.source = r.kind || ':' || r.id
     where r.active
       and r.starts_at < now() + interval '60 days'
       and (r.ends_at > now() - interval '14 days' or l.id is not null)
     order by (r.ends_at < now()), r.sort;
end;
$$;

/* ------------------------------------------------------------------ */
/* Ancien système de crédits                                           */
/* ------------------------------------------------------------------ */

-- Les crédits (XP − dépenses) ne servent plus : la boutique utilise les
-- GH Coins. `player_cosmetics.paid` garde le prix payé à l'époque.
drop function if exists public.credits_of(uuid);

/* ------------------------------------------------------------------ */
/* Droits                                                              */
/* ------------------------------------------------------------------ */

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'trophy_coins(text)', 'ensure_wallet(uuid)', 'grant_coins(uuid, text, integer, text, text)',
    'community_metric(text, timestamptz, timestamptz)', 'on_sale(public.cosmetic_items)',
    'trophy_metric(uuid, text, timestamptz, timestamptz)', 'loadout_json(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', fn);
  end loop;
  foreach fn in array array[
    'sync_trophies()', 'trophy_profile(uuid)', 'my_challenges()', 'my_wallet()', 'store_catalog()',
    'store_collections()', 'buy_cosmetic(text)', 'equip_cosmetic(text, text)', 'save_loadout(jsonb)',
    'coin_history(bigint, integer)', 'coin_campaigns()'
  ] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
end;
$$;
