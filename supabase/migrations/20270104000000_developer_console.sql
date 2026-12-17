-- Gaming Hub : Developer Console (administration centrale). À exécuter après
-- 20270103000000_gh_coins.sql.
--
-- Principes :
--   - Aucune seconde base d'utilisateurs : la console lit et administre les
--     tables du Hub. Ses propres données (comptes administrateurs, rôles,
--     sessions, audit, journaux, activité) sont dans le schéma `console`,
--     jamais exposé à l'API publique (PostgREST n'expose que `public`).
--   - Deux rôles PostgreSQL :
--       gh_console      : rôle de connexion de la fonction Edge `admin-api`.
--                         Il ne peut exécuter que `console.call` (point
--                         d'entrée unique, session et permission vérifiées
--                         ici, dans la base) et les étapes de connexion.
--       gh_console_api  : propriétaire (NOLOGIN) des fonctions de la console.
--                         Ses privilèges sont listés un par un à la fin de
--                         ce fichier.
--   - Confidentialité : gh_console_api n'a AUCUN droit sur le contenu privé
--     (texte, GIF, stickers et données système des messages, chemins des
--     pièces jointes, fichiers du stockage, anciens messages privés,
--     invitations, réactions). Il ne lit que des colonnes de métadonnées
--     (identifiant, conversation, auteur, date, nombre de pièces jointes,
--     taille, type). Ce n'est pas une règle d'interface : PostgreSQL refuse
--     la lecture, quel que soit le code qui la demande, Super Admin compris.
--   - Signalements : le joueur qui signale peut joindre, avec son accord,
--     jusqu'à 10 messages qu'il a lui-même reçus de la personne signalée ;
--     le serveur en fait une copie figée. Seule cette copie peut être
--     consultée, par permission dédiée, avec justification, journalisée
--     dans l'audit. Aucune consultation générale des conversations.
--   - Audit : une ligne par action, chaînée par empreinte SHA-256 ;
--     modification et suppression refusées par déclencheur.

create extension if not exists citext with schema extensions;

create schema if not exists console;
revoke all on schema console from public;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'gh_console_api') then
    create role gh_console_api nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'gh_console') then
    -- Connexion activée à l'installation (README : ALTER ROLE … LOGIN PASSWORD).
    create role gh_console nologin;
  end if;
end;
$$;
-- Le propriétaire de la migration peut attribuer ses fonctions à gh_console_api.
grant gh_console_api to current_user;
grant usage on schema console to gh_console_api, gh_console;
grant create on schema console to gh_console_api;
grant usage on schema public to gh_console_api;
grant usage on schema extensions to gh_console_api;

/* ------------------------------------------------------------------ */
/* Évolutions des tables du Hub                                        */
/* ------------------------------------------------------------------ */

-- GH Coins : opérations administratives (ajout, retrait, solde corrigé,
-- annulation d'une opération), toujours tracées dans le registre.
do $$
declare
  c record;
begin
  for c in select conname from pg_constraint where conrelid = 'public.coin_ledger'::regclass and contype = 'c'
             and (pg_get_constraintdef(oid) like '%kind%' or pg_get_constraintdef(oid) like '%amount%') loop
    execute format('alter table public.coin_ledger drop constraint %I', c.conname);
  end loop;
  for c in select conname from pg_constraint where conrelid = 'public.coin_wallets'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) like '%earned - spent%' loop
    execute format('alter table public.coin_wallets drop constraint %I', c.conname);
  end loop;
end;
$$;

alter table public.coin_wallets add column if not exists adjusted bigint not null default 0;
alter table public.coin_wallets add constraint coin_wallets_ledger_check check (balance = earned - spent + adjusted);

alter table public.coin_ledger
  add column if not exists balance_before bigint,
  add column if not exists admin_id uuid,
  add column if not exists admin_email text,
  add column if not exists reverses bigint references public.coin_ledger (id) on delete restrict;
alter table public.coin_ledger
  add constraint coin_ledger_kind_check check (kind in ('trophy', 'challenge', 'season', 'event', 'community', 'special', 'purchase', 'admin')),
  add constraint coin_ledger_amount_check check (amount <> 0 and amount between -1000000 and 1000000),
  add constraint coin_ledger_sign_check check (
    (kind = 'purchase' and amount < 0) or kind = 'admin' or (kind not in ('purchase', 'admin') and amount > 0)),
  add constraint coin_ledger_admin_check check ((kind = 'admin') = (admin_id is not null));
create unique index if not exists coin_ledger_reverses on public.coin_ledger (reverses) where reverses is not null;
create index if not exists coin_ledger_time on public.coin_ledger (created_at desc);

-- Trophées : GH Coins propres au trophée (nul : selon la rareté).
alter table public.trophy_definitions
  add column if not exists coins integer check (coins is null or coins between 0 and 5000),
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

-- Objets : visuel paramétrable (badges créés depuis la console) :
-- { "glyph": "<glyphe du launcher>", "color": "#rrggbb" }.
alter table public.cosmetic_items
  add column if not exists art jsonb check (art is null or (jsonb_typeof(art) = 'object' and pg_column_size(art) < 400)),
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();

/* ------------------------------------------------------------------ */
/* Configuration de la plateforme (lue par l'application desktop)      */
/* ------------------------------------------------------------------ */

create table public.platform_config (
  key        text primary key check (key in ('features', 'maintenance', 'versions')),
  value      jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by text
);
insert into public.platform_config (key, value) values
  ('features', '{"store": true, "groups": true, "messaging": true, "trophies": true, "wrapped": true, "gifs": true, "leaderboard": true}'),
  ('maintenance', '{"active": false, "message": "", "starts_at": null, "ends_at": null, "scheduled": false}'),
  ('versions', '{"minimum": null, "recommended": null}')
on conflict (key) do nothing;

create table public.announcements (
  id         uuid primary key default gen_random_uuid(),
  title      text not null check (char_length(title) between 1 and 80),
  body       text not null check (char_length(body) between 1 and 600),
  level      text not null default 'info' check (level in ('info', 'event', 'warning', 'critical')),
  starts_at  timestamptz not null default now(),
  ends_at    timestamptz,
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  created_by text,
  check (ends_at is null or ends_at > starts_at)
);

/* ------------------------------------------------------------------ */
/* Signalements                                                        */
/* ------------------------------------------------------------------ */

create table public.user_reports (
  id             uuid primary key default gen_random_uuid(),
  reporter       uuid references public.profiles (id) on delete set null,
  target         uuid references public.profiles (id) on delete set null,
  category       text not null check (category in ('harassment', 'spam', 'cheating', 'inappropriate_profile', 'impersonation', 'hate', 'other')),
  context        text not null default 'profile' check (context in ('profile', 'message', 'group')),
  description    text not null default '' check (char_length(description) <= 1000),
  has_evidence   boolean not null default false,
  status         text not null default 'open' check (status in ('open', 'in_review', 'resolved', 'dismissed')),
  priority       text not null default 'normal' check (priority in ('low', 'normal', 'high')),
  assigned_to    uuid,
  assigned_email text,
  resolution     text check (resolution is null or char_length(resolution) <= 1000),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index user_reports_status on public.user_reports (status, created_at desc);
create index user_reports_target on public.user_reports (target, created_at desc);
create index user_reports_reporter on public.user_reports (reporter, created_at desc);

-- Copie figée des messages joints par le joueur qui signale (jamais une
-- référence vers la conversation). Effacée 90 jours après.
create table public.report_evidence (
  report_id  uuid primary key references public.user_reports (id) on delete cascade,
  items      jsonb not null,
  expires_at timestamptz not null default now() + interval '90 days'
);

alter table public.platform_config enable row level security;
alter table public.announcements   enable row level security;
alter table public.user_reports    enable row level security;
alter table public.report_evidence enable row level security;
revoke all on public.platform_config, public.announcements, public.user_reports, public.report_evidence from anon, authenticated;

/* ------------------------------------------------------------------ */
/* Tables de la console                                                */
/* ------------------------------------------------------------------ */

create table console.admin_roles (
  id          text primary key check (id ~ '^[a-z0-9_]{2,40}$'),
  name        text not null check (char_length(name) between 1 and 40),
  description text not null default '' check (char_length(description) <= 200),
  permissions text[] not null default '{}',
  system      boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table console.admin_accounts (
  id                    uuid primary key default gen_random_uuid(),
  email                 extensions.citext not null unique check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  display_name          text not null check (char_length(display_name) between 1 and 60),
  role_id               text not null references console.admin_roles (id) on delete restrict,
  -- « pbkdf2-sha256$<itérations>$<sel>$<empreinte> », calculé par admin-api.
  password_hash         text not null check (password_hash like 'pbkdf2-sha256$%'),
  must_change_password  boolean not null default true,
  -- Secret TOTP chiffré (AES-GCM) par admin-api, jamais en clair ici.
  totp_secret           text,
  totp_pending          text,
  totp_enabled          boolean not null default false,
  totp_last_step        bigint not null default 0,
  disabled              boolean not null default false,
  failed_attempts       integer not null default 0,
  locked_until          timestamptz,
  created_at            timestamptz not null default now(),
  created_by            uuid,
  last_login_at         timestamptz,
  password_changed_at   timestamptz
);

create table console.admin_sessions (
  id           uuid primary key default gen_random_uuid(),
  account_id   uuid not null references console.admin_accounts (id) on delete cascade,
  -- SHA-256 du jeton (le jeton lui-même n'est jamais stocké).
  token_hash   text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  -- password : mot de passe à changer ; enroll : 2FA à configurer ;
  -- mfa : code à saisir ; active : session ouverte.
  stage        text not null check (stage in ('password', 'enroll', 'mfa', 'active')),
  mfa_failures integer not null default 0,
  ip           text,
  user_agent   text,
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at   timestamptz not null,
  revoked_at   timestamptz
);
create index admin_sessions_account on console.admin_sessions (account_id, created_at desc);

create table console.login_attempts (
  id    bigint generated always as identity primary key,
  email text not null,
  ip    text,
  ok    boolean not null,
  at    timestamptz not null default now()
);
create index login_attempts_ip on console.login_attempts (ip, at desc);
create index login_attempts_email on console.login_attempts (email, at desc);

create table console.audit_log (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default clock_timestamp(),
  actor_id    uuid,
  actor_email text,
  action      text not null,
  target_type text,
  target_id   text,
  reason      text,
  details     jsonb not null default '{}',
  ip          text,
  prev_hash   text not null,
  hash        text not null
);
create index audit_log_actor on console.audit_log (actor_id, id desc);
create index audit_log_action on console.audit_log (action, id desc);
create index audit_log_target on console.audit_log (target_type, target_id, id desc);

create or replace function console.audit_immutable()
returns trigger
language plpgsql
as $$
begin
  raise exception 'audit_log_immutable';
end;
$$;
create trigger audit_log_no_update before update or delete on console.audit_log
  for each row execute function console.audit_immutable();
create trigger audit_log_no_truncate before truncate on console.audit_log
  for each statement execute function console.audit_immutable();

create table console.service_logs (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default clock_timestamp(),
  level      text not null check (level in ('info', 'success', 'warning', 'error', 'critical')),
  service    text not null check (service ~ '^[a-z0-9_-]{2,40}$'),
  event      text not null check (char_length(event) between 1 and 80),
  message    text not null check (char_length(message) between 1 and 1000),
  request_id text check (request_id is null or char_length(request_id) <= 80),
  user_id    uuid,
  meta       jsonb not null default '{}'
);
create index service_logs_time on console.service_logs (at desc);
create index service_logs_service on console.service_logs (service, at desc);
create index service_logs_level on console.service_logs (level, at desc);

create table console.activity_events (
  id      bigint generated always as identity primary key,
  at      timestamptz not null default clock_timestamp(),
  kind    text not null,
  user_id uuid,
  data    jsonb not null default '{}'
);
create index activity_events_time on console.activity_events (at desc);

-- Sessions de présence (connexion du launcher → dernier signe de vie).
create table console.presence_sessions (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  started_at  timestamptz not null default now(),
  last_seen   timestamptz not null default now(),
  ended_at    timestamptz,
  app_version text,
  os          text
);
create index presence_sessions_open on console.presence_sessions (user_id) where ended_at is null;
create index presence_sessions_time on console.presence_sessions (started_at desc);
create index presence_sessions_range on console.presence_sessions (last_seen desc);

-- Version de l'application et système, déclarés par le launcher.
create table console.client_info (
  user_id     uuid primary key references public.profiles (id) on delete cascade,
  app_version text check (app_version is null or app_version ~ '^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,4}$'),
  os          text check (os is null or char_length(os) <= 40),
  updated_at  timestamptz not null default now()
);

create table console.account_sanctions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  -- warning : avertissement ; suspension : temporaire ; ban : définitif.
  kind        text not null check (kind in ('warning', 'suspension', 'ban')),
  reason      text not null check (char_length(reason) between 3 and 500),
  starts_at   timestamptz not null default now(),
  ends_at     timestamptz,
  created_by  uuid,
  created_email text,
  created_at  timestamptz not null default now(),
  lifted_at   timestamptz,
  lifted_by   uuid,
  lift_reason text,
  check (kind <> 'suspension' or ends_at is not null),
  check (kind <> 'ban' or ends_at is null)
);
create index account_sanctions_user on console.account_sanctions (user_id, created_at desc);

create table console.account_flags (
  user_id             uuid primary key references public.profiles (id) on delete cascade,
  sessions_revoked_at timestamptz
);

create table console.trophy_revocations (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  trophy_id  text not null references public.trophy_definitions (id) on delete cascade,
  revoked_at timestamptz not null default now(),
  primary key (user_id, trophy_id)
);

create table console.health_checks (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  service    text not null,
  ok         boolean not null,
  latency_ms integer,
  detail     text
);
create index health_checks_time on console.health_checks (service, at desc);

create table console.housekeeping (
  id     boolean primary key default true check (id),
  ran_at timestamptz not null default '-infinity'
);
insert into console.housekeeping default values on conflict do nothing;

/* ------------------------------------------------------------------ */
/* Rôles par défaut                                                    */
/* ------------------------------------------------------------------ */

create or replace function console.permission_catalog()
returns text[]
language sql immutable
as $$
  select array[
    'overview.view', 'live.view',
    'users.view', 'users.email', 'users.sanction', 'users.sessions', 'users.reset',
    'roles.manage', 'admins.manage',
    'economy.view', 'economy.adjust',
    'trophies.view', 'trophies.manage', 'trophies.grant',
    'badges.manage', 'store.view', 'store.manage',
    'reports.view', 'reports.manage', 'reports.evidence',
    'logs.view', 'logs.export', 'monitoring.view', 'audit.view',
    'settings.view', 'settings.manage'
  ];
$$;

insert into console.admin_roles (id, name, description, permissions, system) values
  ('super_admin', 'Super Admin', 'Accès complet à la console.', array['*'], true),
  ('admin', 'Admin', 'Utilisateurs, économie, récompenses, boutique et configuration.',
    array['overview.view', 'live.view', 'users.view', 'users.email', 'users.sanction', 'users.sessions', 'users.reset',
          'economy.view', 'economy.adjust', 'trophies.view', 'trophies.manage', 'trophies.grant', 'badges.manage',
          'store.view', 'store.manage', 'reports.view', 'reports.manage', 'logs.view', 'monitoring.view',
          'audit.view', 'settings.view', 'settings.manage'], false),
  ('moderator', 'Modérateur', 'Signalements et sanctions.',
    array['overview.view', 'live.view', 'users.view', 'users.sanction', 'users.sessions',
          'reports.view', 'reports.manage', 'reports.evidence', 'trophies.view', 'economy.view'], false),
  ('support', 'Support', 'Consultation et assistance aux joueurs.',
    array['overview.view', 'live.view', 'users.view', 'users.email', 'users.sessions', 'economy.view',
          'trophies.view', 'store.view', 'reports.view', 'monitoring.view'], false),
  ('developer', 'Développeur', 'Journaux, diagnostics et statistiques techniques.',
    array['overview.view', 'live.view', 'logs.view', 'logs.export', 'monitoring.view', 'settings.view', 'store.view', 'trophies.view'], false)
on conflict (id) do nothing;

/* ------------------------------------------------------------------ */
/* Nettoyage des données sensibles des journaux                        */
/* ------------------------------------------------------------------ */

-- Retire jetons, JWT, en-têtes d'autorisation et masque les adresses.
create or replace function console.scrub_text(t text)
returns text
language sql immutable set search_path = ''
as $$
  select left(
    regexp_replace(
      regexp_replace(
        regexp_replace(
          regexp_replace(coalesce(t, ''), 'eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]+', '[jwt]', 'g'),
          '(?i)(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}', '\1 [masqué]', 'g'),
        '(?i)(password|passwd|secret|token|api[_-]?key|apikey|authorization|cookie)(["'']?\s*[:=]\s*["'']?)[^\s,;"''&}]+', '\1\2[masqué]', 'g'),
      '([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})', '\1***@\2', 'g'),
    1000);
$$;

create or replace function console.scrub_meta(m jsonb)
returns jsonb
language plpgsql immutable set search_path = ''
as $$
declare
  out jsonb := '{}'::jsonb;
  k text;
  v jsonb;
begin
  if m is null or jsonb_typeof(m) <> 'object' then return '{}'::jsonb; end if;
  for k, v in select * from jsonb_each(m) loop
    continue when k ~* '(pass|secret|token|key|authorization|cookie|jwt|body|content|message_text|attachment|path)';
    if jsonb_typeof(v) = 'string' then
      out := out || jsonb_build_object(left(k, 40), console.scrub_text(v #>> '{}'));
    elsif jsonb_typeof(v) in ('number', 'boolean', 'null') then
      out := out || jsonb_build_object(left(k, 40), v);
    end if;
  end loop;
  return out;
end;
$$;

create or replace function console.write_log(p_service text, p_level text, p_event text, p_message text,
                                              p_request_id text default null, p_user uuid default null, p_meta jsonb default '{}')
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  insert into console.service_logs (level, service, event, message, request_id, user_id, meta)
  values (
    case when p_level in ('info', 'success', 'warning', 'error', 'critical') then p_level else 'info' end,
    case when p_service ~ '^[a-z0-9_-]{2,40}$' then p_service else 'unknown' end,
    left(coalesce(nullif(btrim(p_event), ''), 'event'), 80),
    coalesce(nullif(console.scrub_text(p_message), ''), '(vide)'),
    left(p_request_id, 80), p_user, console.scrub_meta(p_meta));
end;
$$;

-- Journal des fonctions Edge (clé service_role, côté serveur uniquement).
create or replace function public.write_service_log(service text, level text, event text, message text,
                                                    request_id text default null, user_id uuid default null, meta jsonb default '{}')
returns void
language sql security definer set search_path = ''
as $$
  select console.write_log(service, level, event, message, request_id, user_id, meta);
$$;
revoke all on function public.write_service_log(text, text, text, text, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.write_service_log(text, text, text, text, text, uuid, jsonb) to service_role;

-- Erreurs techniques du launcher : 30 par heure et par compte au plus.
create or replace function public.report_client_log(level text, event text, message text, meta jsonb default '{}')
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if level not in ('info', 'warning', 'error', 'critical') then raise exception 'invalid_level'; end if;
  if (select count(*) from console.service_logs l
       where l.service = 'client' and l.user_id = auth.uid() and l.at > now() - interval '1 hour') >= 30 then
    return;
  end if;
  perform console.write_log('client', level, event, message, null, auth.uid(), meta);
end;
$$;
revoke all on function public.report_client_log(text, text, text, jsonb) from public, anon;
grant execute on function public.report_client_log(text, text, text, jsonb) to authenticated;

/* ------------------------------------------------------------------ */
/* Événements en temps réel (déclenchés par les vraies actions)        */
/* ------------------------------------------------------------------ */

create or replace function console.emit(p_kind text, p_user uuid, p_data jsonb default '{}')
returns void
language sql security definer set search_path = ''
as $$
  insert into console.activity_events (kind, user_id, data) values (p_kind, p_user, coalesce(p_data, '{}'::jsonb));
$$;

create or replace function console.on_profile()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  changed text[] := '{}';
begin
  if tg_op = 'INSERT' then
    perform console.emit('signup', new.id, '{}');
    return null;
  end if;
  if new.username is distinct from old.username then changed := changed || 'pseudo'; end if;
  if new.avatar_path is distinct from old.avatar_path then changed := changed || 'avatar'; end if;
  if new.banner_path is distinct from old.banner_path then changed := changed || 'bannière'; end if;
  if new.bio is distinct from old.bio then changed := changed || 'description'; end if;
  if new.accent_color is distinct from old.accent_color then changed := changed || 'couleur'; end if;
  if cardinality(changed) > 0 then
    perform console.emit('profile_updated', new.id, jsonb_build_object('fields', to_jsonb(changed)));
  end if;
  return null;
end;
$$;
create trigger console_profile_events after insert or update on public.profiles
  for each row execute function console.on_profile();

-- Connexion, déconnexion, jeu lancé ; sessions de présence. Une session
-- reste ouverte tant que le launcher envoie un signe de vie (toutes les
-- 60 s ; 150 s sans signe : terminée à son dernier signe).
create or replace function console.on_presence()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  ci record;
  n integer;
begin
  if tg_op = 'UPDATE' and new.last_seen is null and old.last_seen is not null then
    update console.presence_sessions set ended_at = now(), last_seen = now()
     where user_id = new.user_id and ended_at is null;
    get diagnostics n = row_count;
    if n > 0 then perform console.emit('logout', new.user_id, '{}'); end if;
  elsif new.last_seen is not null and (tg_op = 'INSERT' or new.last_seen is distinct from old.last_seen) then
    update console.presence_sessions set last_seen = new.last_seen
     where user_id = new.user_id and ended_at is null and last_seen > now() - interval '150 seconds';
    get diagnostics n = row_count;
    if n = 0 then
      update console.presence_sessions set ended_at = last_seen where user_id = new.user_id and ended_at is null;
      select c.app_version, c.os into ci from console.client_info c where c.user_id = new.user_id;
      insert into console.presence_sessions (user_id, started_at, last_seen, app_version, os)
      values (new.user_id, now(), new.last_seen, ci.app_version, ci.os);
      perform console.emit('login', new.user_id, jsonb_build_object('version', ci.app_version, 'os', ci.os));
    end if;
  end if;
  if new.activity_game is not null
     and new.activity_game is distinct from (case when tg_op = 'UPDATE' then old.activity_game end) then
    perform console.emit('game_started', new.user_id,
      jsonb_build_object('game', new.activity_game, 'platform', new.activity_platform));
  end if;
  return null;
end;
$$;
create trigger console_presence_events after insert or update on public.presence
  for each row execute function console.on_presence();

create or replace function console.on_conversation()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.kind = 'group' then
    perform console.emit('group_created', new.created_by, jsonb_build_object('group', new.id));
  end if;
  return null;
end;
$$;
create trigger console_conversation_events after insert on public.conversations
  for each row execute function console.on_conversation();

-- Un trophée retiré par la console ne se redébloque pas tout seul.
create or replace function console.guard_trophy()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from console.trophy_revocations r where r.user_id = new.user_id and r.trophy_id = new.trophy_id) then
    return null;
  end if;
  return new;
end;
$$;
create trigger console_trophy_guard before insert on public.player_trophies
  for each row execute function console.guard_trophy();

create or replace function console.on_trophy()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform console.emit('trophy_unlocked', new.user_id, jsonb_build_object('trophy', new.trophy_id,
    'name', (select d.name from public.trophy_definitions d where d.id = new.trophy_id)));
  return null;
end;
$$;
create trigger console_trophy_events after insert on public.player_trophies
  for each row execute function console.on_trophy();

create or replace function console.on_coins()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.kind = 'purchase' then
    perform console.emit('purchase', new.user_id, jsonb_build_object('item', new.item_id, 'amount', -new.amount));
  else
    perform console.emit('coins', new.user_id, jsonb_build_object('kind', new.kind, 'amount', new.amount, 'reason', new.reason));
  end if;
  return null;
end;
$$;
create trigger console_coin_events after insert on public.coin_ledger
  for each row execute function console.on_coins();

create or replace function console.on_log()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.level in ('error', 'critical') then
    perform console.emit('error', new.user_id, jsonb_build_object('service', new.service, 'event', new.event, 'level', new.level, 'log', new.id));
  end if;
  return null;
end;
$$;
create trigger console_log_events after insert on console.service_logs
  for each row execute function console.on_log();

create or replace function console.on_report()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform console.emit('report', new.reporter, jsonb_build_object('report', new.id, 'category', new.category));
  return null;
end;
$$;
create trigger console_report_events after insert on public.user_reports
  for each row execute function console.on_report();

/* ------------------------------------------------------------------ */
/* Fonctions appelées par l'application desktop                        */
/* ------------------------------------------------------------------ */

-- Sanction en cours (suspension ou bannissement), sinon rien.
create or replace function console.active_sanction(uid uuid)
returns console.account_sanctions
language sql stable security definer set search_path = ''
as $$
  select s.* from console.account_sanctions s
   where s.user_id = uid and s.kind in ('suspension', 'ban') and s.lifted_at is null
     and s.starts_at <= now() and (s.ends_at is null or s.ends_at > now())
   order by s.ends_at desc nulls first
   limit 1;
$$;

-- Comme `heartbeat`, plus la version du launcher et le système ; renvoie
-- l'état du compte : sessions fermées par la console, suspension en cours.
create or replace function public.hub_heartbeat(new_status text default null, app_version text default null, os text default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  s console.account_sanctions;
  iat bigint;
  revoked timestamptz;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  s := console.active_sanction(me);
  if s.id is not null then
    update public.presence set last_seen = null where user_id = me;
    return jsonb_build_object('state', 'suspended', 'kind', s.kind, 'until', s.ends_at, 'reason', s.reason);
  end if;
  begin
    iat := (current_setting('request.jwt.claims', true)::jsonb ->> 'iat')::bigint;
  exception when others then
    iat := null;
  end;
  select f.sessions_revoked_at into revoked from console.account_flags f where f.user_id = me;
  if revoked is not null and (iat is null or to_timestamp(iat) < revoked) then
    update public.presence set last_seen = null where user_id = me;
    return jsonb_build_object('state', 'revoked');
  end if;
  insert into console.client_info (user_id, app_version, os, updated_at)
  values (me,
          case when app_version ~ '^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,4}$' then app_version end,
          left(nullif(btrim(os), ''), 40), now())
  on conflict (user_id) do update set app_version = excluded.app_version, os = excluded.os, updated_at = now();
  perform public.heartbeat(new_status);
  return jsonb_build_object('state', 'ok');
end;
$$;
revoke all on function public.hub_heartbeat(text, text, text) from public, anon;
grant execute on function public.hub_heartbeat(text, text, text) to authenticated;

-- Maintenance, fonctionnalités et annonces en cours (aussi sans compte).
create or replace function public.hub_status()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'maintenance', (select value from public.platform_config where key = 'maintenance'),
    'features', (select value from public.platform_config where key = 'features'),
    'versions', (select value from public.platform_config where key = 'versions'),
    'announcements', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'body', a.body, 'level', a.level,
                                          'starts_at', a.starts_at, 'ends_at', a.ends_at) order by a.starts_at desc)
        from public.announcements a
       where a.active and a.starts_at <= now() and (a.ends_at is null or a.ends_at > now())), '[]'::jsonb));
$$;
revoke all on function public.hub_status() from public;
grant execute on function public.hub_status() to anon, authenticated;

-- Visuels des objets créés depuis la console (badges notamment).
create or replace function public.cosmetic_art()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_object_agg(i.id, i.art), '{}'::jsonb) from public.cosmetic_items i where i.art is not null;
$$;
revoke all on function public.cosmetic_art() from public, anon;
grant execute on function public.cosmetic_art() to authenticated;

-- Signaler un joueur. `message_ids` : jusqu'à 10 messages reçus de lui par
-- l'appelant, dans une conversation dont l'appelant est membre ; le serveur
-- en garde une copie figée (texte seulement). 10 signalements par jour.
create or replace function public.report_player(target uuid, category text, description text default '',
                                                context text default 'profile', message_ids uuid[] default '{}')
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  rid uuid;
  items jsonb;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if target is null or target = me or not exists (select 1 from public.profiles p where p.id = target) then
    raise exception 'invalid_target';
  end if;
  if category not in ('harassment', 'spam', 'cheating', 'inappropriate_profile', 'impersonation', 'hate', 'other') then
    raise exception 'invalid_category';
  end if;
  if context not in ('profile', 'message', 'group') then raise exception 'invalid_context'; end if;
  if char_length(coalesce(description, '')) > 1000 then raise exception 'description_too_long'; end if;
  if cardinality(coalesce(message_ids, '{}')) > 10 then raise exception 'too_many_messages'; end if;
  if (select count(*) from public.user_reports r where r.reporter = me and r.created_at > now() - interval '1 day') >= 10 then
    raise exception 'rate_limited';
  end if;

  if cardinality(coalesce(message_ids, '{}')) > 0 then
    select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'sent_at', m.created_at, 'text', m.body,
                                                 'gif', m.gif is not null, 'sticker', m.sticker is not null,
                                                 'images', m.attachment_count) order by m.created_at), '[]'::jsonb)
      into items
      from public.chat_messages m
     where m.id = any (message_ids) and m.sender = target and m.kind = 'text'
       and exists (select 1 from public.conversation_members cm where cm.conversation_id = m.conversation_id and cm.user_id = me);
    if jsonb_array_length(items) <> cardinality(message_ids) then raise exception 'invalid_messages'; end if;
  end if;

  insert into public.user_reports (reporter, target, category, context, description, has_evidence)
  values (me, target, category, context, coalesce(btrim(description), ''), items is not null)
  returning id into rid;
  if items is not null then
    insert into public.report_evidence (report_id, items) values (rid, items);
  end if;
  return rid;
end;
$$;
revoke all on function public.report_player(uuid, text, text, text, uuid[]) from public, anon;
grant execute on function public.report_player(uuid, text, text, text, uuid[]) to authenticated;

-- Fermeture : l'ancien `heartbeat` refuse aussi un compte suspendu.
create or replace function public.heartbeat(new_status text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if new_status is not null and new_status not in ('online', 'away', 'busy', 'invisible') then
    raise exception 'invalid_status';
  end if;
  if (console.active_sanction(auth.uid())).id is not null then
    raise exception 'account_suspended';
  end if;
  insert into public.presence (user_id, status, last_seen)
  values (auth.uid(), coalesce(new_status, 'online'), now())
  on conflict (user_id) do update
    set last_seen = now(), status = coalesce(new_status, public.presence.status);
end;
$$;

/* ------------------------------------------------------------------ */
/* Accès privilégiés (propriétaire de la migration), réduits au strict */
/* nécessaire et exposés à gh_console_api seulement.                   */
/* ------------------------------------------------------------------ */

-- Annuaire des comptes : adresse, dates ; jamais le mot de passe haché ni
-- les métadonnées.
create or replace function console.auth_directory()
returns table (id uuid, email text, created_at timestamptz, last_sign_in_at timestamptz,
               email_confirmed_at timestamptz, banned_until timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  return query execute
    'select u.id, u.email::text, u.created_at, u.last_sign_in_at, u.email_confirmed_at, u.banned_until from auth.users u';
exception when undefined_column or undefined_table then
  return query select u.id, null::text, null::timestamptz, null::timestamptz, null::timestamptz, null::timestamptz
                 from public.profiles u;
end;
$$;

-- Bannissement côté Supabase Auth (connexion et renouvellement refusés)
-- et fermeture des sessions. Vrai si appliqué.
create or replace function console.auth_enforce(uid uuid, banned_until timestamptz, close_sessions boolean)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  execute 'update auth.users set banned_until = $1 where id = $2' using banned_until, uid;
  if close_sessions then
    execute 'delete from auth.sessions where user_id = $1' using uid;
  end if;
  return true;
exception when others then
  perform console.write_log('admin-api', 'error', 'auth_enforce_failed', 'Application côté Supabase Auth impossible : ' || sqlerrm, null, uid);
  return false;
end;
$$;

create or replace function console.auth_close_sessions(uid uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
begin
  execute 'delete from auth.sessions where user_id = $1' using uid;
  return true;
exception when others then
  perform console.write_log('admin-api', 'warning', 'auth_sessions_failed', 'Fermeture des sessions Supabase Auth impossible : ' || sqlerrm, null, uid);
  return false;
end;
$$;

-- Stockage : volume par bucket (nombre et octets), jamais les noms de fichiers.
create or replace function console.storage_usage()
returns table (bucket text, files bigint, bytes bigint)
language plpgsql stable security definer set search_path = ''
as $$
begin
  return query execute
    'select o.bucket_id::text, count(*), coalesce(sum((o.metadata ->> ''size'')::bigint), 0)::bigint
       from storage.objects o group by o.bucket_id';
exception when others then
  return;
end;
$$;

revoke all on function console.auth_directory(), console.auth_enforce(uuid, timestamptz, boolean),
                       console.auth_close_sessions(uuid), console.storage_usage() from public;
grant execute on function console.auth_directory(), console.auth_enforce(uuid, timestamptz, boolean),
                          console.auth_close_sessions(uuid), console.storage_usage() to gh_console_api;

/* ------------------------------------------------------------------ */
/* Évaluation des trophées : GH Coins propres à un trophée (console)    */
/* ------------------------------------------------------------------ */

-- Identique à 20270103000000_gh_coins.sql, sauf : un trophée dont `coins` est
-- renseigné (console) rapporte ce montant au lieu de celui de sa rareté.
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
          amount := coalesce(t.coins, public.trophy_coins(t.rarity));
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
    select d.id, d.name, d.rarity, d.coins from public.player_trophies p
      join public.trophy_definitions d on d.id = p.trophy_id
     where p.user_id = me
       and not exists (select 1 from public.coin_ledger l where l.user_id = me and l.source = 'trophy:' || d.id)
  loop
    amount := coalesce(t.coins, public.trophy_coins(t.rarity));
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
/* Contexte d'appel, permissions, audit                                */
/* ------------------------------------------------------------------ */

create or replace function console.has(p_perm text)
returns boolean
language sql stable set search_path = ''
as $$
  select coalesce(current_setting('console.perms', true), '') <> ''
     and (('*' = any (string_to_array(current_setting('console.perms', true), ',')))
          or p_perm = any (string_to_array(current_setting('console.perms', true), ',')));
$$;

create or replace function console.need(p_perm text)
returns void
language plpgsql stable set search_path = ''
as $$
begin
  if not console.has(p_perm) then raise exception 'forbidden' using detail = p_perm; end if;
end;
$$;

create or replace function console.need_any(p_perms text[])
returns void
language plpgsql stable set search_path = ''
as $$
declare
  p text;
begin
  foreach p in array p_perms loop
    if console.has(p) then return; end if;
  end loop;
  raise exception 'forbidden' using detail = array_to_string(p_perms, ' | ');
end;
$$;

create or replace function console.actor()
returns uuid
language sql stable set search_path = ''
as $$
  select nullif(current_setting('console.actor_id', true), '')::uuid;
$$;

create or replace function console.reason(p jsonb)
returns text
language plpgsql immutable set search_path = ''
as $$
declare
  r text := btrim(coalesce(p ->> 'reason', ''));
begin
  if char_length(r) < 3 then raise exception 'reason_required'; end if;
  return left(r, 500);
end;
$$;

-- Ajoute une ligne d'audit chaînée (empreinte de la précédente).
create or replace function console.audit(p_action text, p_target_type text, p_target_id text,
                                         p_reason text default null, p_details jsonb default '{}',
                                         p_actor uuid default null, p_actor_email text default null)
returns void
language plpgsql set search_path = ''
as $$
declare
  prev text;
  rec_at timestamptz := clock_timestamp();
  actor uuid := coalesce(p_actor, console.actor());
  email text := coalesce(p_actor_email, nullif(current_setting('console.actor_email', true), ''));
  ip text := nullif(current_setting('console.ip', true), '');
  payload text;
begin
  perform pg_advisory_xact_lock(hashtext('gh-console-audit'));
  select a.hash into prev from console.audit_log a order by a.id desc limit 1;
  prev := coalesce(prev, repeat('0', 64));
  payload := concat_ws('|', prev, to_char(rec_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'), actor, email,
                       p_action, p_target_type, p_target_id, p_reason, coalesce(p_details, '{}')::text, ip);
  insert into console.audit_log (at, actor_id, actor_email, action, target_type, target_id, reason, details, ip, prev_hash, hash)
  values (rec_at, actor, email, p_action, p_target_type, p_target_id, p_reason, coalesce(p_details, '{}'), ip, prev,
          encode(sha256(convert_to(payload, 'UTF8')), 'hex'));
end;
$$;

create or replace function console.user_card(uid uuid)
returns jsonb
language sql stable set search_path = ''
as $$
  select case when uid is null then null else coalesce(
    (select jsonb_build_object('id', p.id, 'username', p.username, 'hub_id', p.hub_id, 'avatar_path', p.avatar_path)
       from public.profiles p where p.id = uid),
    jsonb_build_object('id', uid, 'username', null, 'deleted', true)) end;
$$;

/* ------------------------------------------------------------------ */
/* Connexion des administrateurs                                       */
/* ------------------------------------------------------------------ */
-- Le mot de passe et le code TOTP sont vérifiés par admin-api (PBKDF2,
-- AES-GCM : les clés restent dans ses secrets) ; la base décide de tout le
-- reste : limites, verrouillage, étapes, sessions, expiration.

create or replace function console.auth_lookup(p_email text, p_ip text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  a console.admin_accounts;
begin
  if (select count(*) from console.login_attempts l where l.ip = p_ip and not l.ok and l.at > now() - interval '15 minutes') >= 20
     or (select count(*) from console.login_attempts l where l.email = lower(p_email) and not l.ok and l.at > now() - interval '15 minutes') >= 5 then
    return jsonb_build_object('status', 'locked');
  end if;
  select * into a from console.admin_accounts where lower(email::text) = lower(btrim(p_email));
  if a.id is null then return jsonb_build_object('status', 'unknown'); end if;
  if a.locked_until is not null and a.locked_until > now() then
    return jsonb_build_object('status', 'locked');
  end if;
  return jsonb_build_object('status', 'ok', 'account', a.id, 'hash', a.password_hash);
end;
$$;

create or replace function console.auth_password_result(p_email text, p_account uuid, p_ok boolean,
                                                        p_ip text, p_ua text, p_token_hash text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  a console.admin_accounts;
  next_stage text;
begin
  insert into console.login_attempts (email, ip, ok) values (lower(left(coalesce(p_email, ''), 200)), left(p_ip, 80), coalesce(p_ok, false));
  delete from console.login_attempts where at < now() - interval '30 days';
  select * into a from console.admin_accounts where id = p_account for update;
  if not coalesce(p_ok, false) or a.id is null then
    if a.id is not null then
      update console.admin_accounts
         set failed_attempts = failed_attempts + 1,
             locked_until = case when failed_attempts + 1 >= 5 then now() + interval '15 minutes' else locked_until end
       where id = a.id;
      perform console.audit('admin.login_failed', 'admin', a.id::text, null, jsonb_build_object('step', 'password'), a.id, a.email::text);
    end if;
    perform console.write_log('admin-api', 'warning', 'login_failed', 'Échec de connexion à la console', null, null,
                              jsonb_build_object('ip', p_ip));
    return jsonb_build_object('status', 'invalid');
  end if;
  if a.disabled then
    perform console.audit('admin.login_refused', 'admin', a.id::text, null, jsonb_build_object('why', 'disabled'), a.id, a.email::text);
    return jsonb_build_object('status', 'invalid');
  end if;
  update console.admin_accounts set failed_attempts = 0, locked_until = null where id = a.id;
  next_stage := case when a.must_change_password then 'password' when not a.totp_enabled then 'enroll' else 'mfa' end;
  insert into console.admin_sessions (account_id, token_hash, stage, ip, user_agent, expires_at)
  values (a.id, p_token_hash, next_stage, left(p_ip, 80), left(p_ua, 300), now() + interval '10 minutes');
  return jsonb_build_object('status', 'ok', 'stage', next_stage, 'email', a.email, 'name', a.display_name);
end;
$$;

-- Session en cours de connexion (avant la 2FA).
create or replace function console.auth_pending(p_token_hash text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s console.admin_sessions;
  a console.admin_accounts;
begin
  select * into s from console.admin_sessions
   where token_hash = p_token_hash and stage <> 'active' and revoked_at is null and expires_at > now();
  if s.id is null then return jsonb_build_object('status', 'expired'); end if;
  select * into a from console.admin_accounts where id = s.account_id;
  if a.disabled then return jsonb_build_object('status', 'expired'); end if;
  return jsonb_build_object('status', 'ok', 'stage', s.stage, 'account', a.id, 'email', a.email,
                            'secret', a.totp_secret, 'pending', a.totp_pending, 'last_step', a.totp_last_step);
end;
$$;

create or replace function console.auth_set_password(p_token_hash text, p_hash text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s console.admin_sessions;
  a console.admin_accounts;
  next_stage text;
begin
  select * into s from console.admin_sessions
   where token_hash = p_token_hash and stage = 'password' and revoked_at is null and expires_at > now() for update;
  if s.id is null then return jsonb_build_object('status', 'expired'); end if;
  if p_hash is null or p_hash not like 'pbkdf2-sha256$%' then raise exception 'invalid_hash'; end if;
  update console.admin_accounts set password_hash = p_hash, must_change_password = false, password_changed_at = now()
   where id = s.account_id returning * into a;
  next_stage := case when a.totp_enabled then 'mfa' else 'enroll' end;
  update console.admin_sessions set stage = next_stage, expires_at = now() + interval '10 minutes' where id = s.id;
  perform console.audit('admin.password_changed', 'admin', a.id::text, null, '{}', a.id, a.email::text);
  return jsonb_build_object('status', 'ok', 'stage', next_stage);
end;
$$;

create or replace function console.auth_enroll_begin(p_token_hash text, p_encrypted_secret text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s console.admin_sessions;
begin
  select * into s from console.admin_sessions
   where token_hash = p_token_hash and stage = 'enroll' and revoked_at is null and expires_at > now();
  if s.id is null then return jsonb_build_object('status', 'expired'); end if;
  update console.admin_accounts set totp_pending = p_encrypted_secret where id = s.account_id;
  return jsonb_build_object('status', 'ok');
end;
$$;

-- Résultat du code TOTP (vérifié par admin-api). Un même pas de temps n'est
-- jamais accepté deux fois ; 5 échecs ferment la tentative.
create or replace function console.auth_mfa_result(p_token_hash text, p_ok boolean, p_step bigint)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s console.admin_sessions;
  a console.admin_accounts;
begin
  select * into s from console.admin_sessions
   where token_hash = p_token_hash and stage in ('enroll', 'mfa') and revoked_at is null and expires_at > now() for update;
  if s.id is null then return jsonb_build_object('status', 'expired'); end if;
  select * into a from console.admin_accounts where id = s.account_id for update;
  if not coalesce(p_ok, false) or p_step is null or p_step <= a.totp_last_step then
    update console.admin_sessions
       set mfa_failures = mfa_failures + 1,
           revoked_at = case when mfa_failures + 1 >= 5 then now() end
     where id = s.id;
    insert into console.login_attempts (email, ip, ok) values (lower(a.email::text), s.ip, false);
    perform console.audit('admin.login_failed', 'admin', a.id::text, null, jsonb_build_object('step', s.stage), a.id, a.email::text);
    return jsonb_build_object('status', case when s.mfa_failures + 1 >= 5 then 'expired' else 'invalid' end);
  end if;
  if s.stage = 'enroll' then
    if a.totp_pending is null then return jsonb_build_object('status', 'expired'); end if;
    update console.admin_accounts set totp_secret = totp_pending, totp_pending = null, totp_enabled = true where id = a.id;
    perform console.audit('admin.mfa_enrolled', 'admin', a.id::text, null, '{}', a.id, a.email::text);
  end if;
  update console.admin_accounts set totp_last_step = p_step, last_login_at = now() where id = a.id;
  update console.admin_sessions
     set stage = 'active', last_seen_at = now(), expires_at = now() + interval '12 hours'
   where id = s.id;
  perform set_config('console.ip', coalesce(s.ip, ''), true);
  perform console.audit('admin.login', 'admin', a.id::text, null, jsonb_build_object('user_agent', s.user_agent), a.id, a.email::text);
  return jsonb_build_object('status', 'ok', 'stage', 'active');
end;
$$;

create or replace function console.auth_logout(p_token_hash text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s console.admin_sessions;
  a console.admin_accounts;
begin
  update console.admin_sessions set revoked_at = now()
   where token_hash = p_token_hash and revoked_at is null returning * into s;
  if s.id is not null and s.stage = 'active' then
    select * into a from console.admin_accounts where id = s.account_id;
    perform console.audit('admin.logout', 'admin', a.id::text, null, '{}', a.id, a.email::text);
  end if;
end;
$$;

/* ------------------------------------------------------------------ */
/* Point d'entrée unique                                               */
/* ------------------------------------------------------------------ */
-- Vérifie la session (active, non révoquée, 15 min d'inactivité, 12 h au
-- plus), fixe le contexte (permissions du rôle, auteur, IP), puis appelle
-- `console.api_<p_fn>`. Chaque fonction exige elle-même sa permission.
-- `_passive` (flux temps réel, rafraîchissements automatiques) ne
-- prolonge pas la session : seule une action de l'administrateur le fait.

create or replace function console.call(p_fn text, p_token_hash text, p_args jsonb, p_ip text, p_ua text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s console.admin_sessions;
  a console.admin_accounts;
  r console.admin_roles;
  result jsonb;
begin
  if p_fn !~ '^[a-z][a-z0-9_]{1,40}$'
     or not exists (select 1 from pg_proc pr join pg_namespace n on n.oid = pr.pronamespace
                     where n.nspname = 'console' and pr.proname = 'api_' || p_fn) then
    raise exception 'unknown_function';
  end if;
  select * into s from console.admin_sessions where token_hash = p_token_hash for update;
  if s.id is null or s.revoked_at is not null or s.stage <> 'active' then raise exception 'session_invalid'; end if;
  if s.expires_at <= now() or s.last_seen_at < now() - interval '15 minutes' then
    -- Pas d'exception ici : la fermeture doit être enregistrée.
    update console.admin_sessions set revoked_at = now() where id = s.id;
    return jsonb_build_object('_error', 'session_expired');
  end if;
  select * into a from console.admin_accounts where id = s.account_id;
  if a.disabled then
    update console.admin_sessions set revoked_at = now() where id = s.id;
    return jsonb_build_object('_error', 'session_invalid');
  end if;
  select * into r from console.admin_roles where id = a.role_id;
  if not coalesce((p_args ->> '_passive')::boolean, false) then
    update console.admin_sessions set last_seen_at = now() where id = s.id;
  end if;

  perform set_config('console.actor_id', a.id::text, true);
  perform set_config('console.actor_email', a.email::text, true);
  perform set_config('console.role', r.id, true);
  perform set_config('console.session_id', s.id::text, true);
  perform set_config('console.perms', array_to_string(r.permissions, ','), true);
  perform set_config('console.ip', coalesce(left(p_ip, 80), ''), true);

  execute format('select console.%I($1)', 'api_' || p_fn) into result using coalesce(p_args, '{}'::jsonb) - '_passive';
  return coalesce(result, 'null'::jsonb);
end;
$$;

/* ------------------------------------------------------------------ */
/* Création du premier Super Admin (SQL Editor seulement)              */
/* ------------------------------------------------------------------ */
-- Jamais exposée à la console ni à l'application : seul le propriétaire de
-- la base peut l'exécuter, et seulement tant qu'aucun compte n'existe.
-- Empreinte : `node console/scripts/hash-password.mjs` (sur votre PC).
create or replace function console.bootstrap_super_admin(p_email text, p_name text, p_password_hash text)
returns uuid
language plpgsql set search_path = ''
as $$
declare
  v_id uuid;
begin
  if exists (select 1 from console.admin_accounts) then raise exception 'already_bootstrapped'; end if;
  if p_password_hash not like 'pbkdf2-sha256$%' then raise exception 'invalid_hash'; end if;
  insert into console.admin_accounts (email, display_name, role_id, password_hash, must_change_password)
  values (p_email, p_name, 'super_admin', p_password_hash, false)
  returning admin_accounts.id into v_id;
  perform console.audit('admin.bootstrap', 'admin', v_id::text, 'Création du premier Super Admin', '{}', null, 'sql-editor');
  return v_id;
end;
$$;
revoke all on function console.bootstrap_super_admin(text, text, text) from public;

/* ------------------------------------------------------------------ */
/* API : session                                                        */
/* ------------------------------------------------------------------ */

create or replace function console.api_me(p jsonb)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', a.id, 'email', a.email, 'name', a.display_name, 'role', r.id, 'role_name', r.name,
    'permissions', case when '*' = any (r.permissions) then to_jsonb(console.permission_catalog()) else to_jsonb(r.permissions) end,
    'super', '*' = any (r.permissions),
    'session_expires_at', (select s.expires_at from console.admin_sessions s where s.id = current_setting('console.session_id')::uuid),
    'idle_minutes', 15)
  from console.admin_accounts a join console.admin_roles r on r.id = a.role_id
  where a.id = console.actor();
$$;

/* ------------------------------------------------------------------ */
/* API : Overview                                                       */
/* ------------------------------------------------------------------ */

create or replace function console.online_cutoff()
returns timestamptz
language sql stable set search_path = ''
as $$ select now() - interval '150 seconds'; $$;

create or replace function console.api_overview(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  day_start timestamptz := date_trunc('day', now());
  result jsonb;
begin
  perform console.need('overview.view');
  select jsonb_build_object(
    'accounts', (select count(*) from public.profiles),
    'signups_24h', (select count(*) from public.profiles where created_at > now() - interval '24 hours'),
    'online', (select count(*) from public.presence where last_seen > console.online_cutoff()),
    'open_sessions', (select count(*) from console.presence_sessions where ended_at is null and last_seen > console.online_cutoff()),
    'active_today', (select count(distinct u) from (
        select s.user_id as u from console.presence_sessions s where s.last_seen >= day_start
        union all
        select l.user_id from public.xp_ledger l where l.source = 'daily:login:' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD')) x),
    'games_running', (select count(*) from public.presence where last_seen > console.online_cutoff() and activity_game is not null),
    'groups', (select count(*) from public.conversations where kind = 'group'),
    'console_sessions', (select count(*) from console.admin_sessions where stage = 'active' and revoked_at is null
                           and expires_at > now() and last_seen_at > now() - interval '15 minutes'),
    'errors_24h', (select count(*) from console.service_logs where level in ('error', 'critical') and at > now() - interval '24 hours'),
    'warnings_24h', (select count(*) from console.service_logs where level = 'warning' and at > now() - interval '24 hours'),
    'reports_open', (select count(*) from public.user_reports where status in ('open', 'in_review')),
    'coins_in_circulation', (select coalesce(sum(balance), 0) from public.coin_wallets),
    'services', (select coalesce(jsonb_agg(jsonb_build_object('service', h.service, 'ok', h.ok, 'latency_ms', h.latency_ms, 'at', h.at)
                                           order by h.service), '[]'::jsonb)
                   from (select distinct on (service) * from console.health_checks
                          where at > now() - interval '1 hour' order by service, at desc) h),
    'alerts', console.alerts())
  into result;
  return result;
end;
$$;

-- Erreurs répétées : 5 erreurs ou plus du même service et du même type en
-- 15 minutes.
create or replace function console.alerts()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('service', service, 'event', event, 'count', n, 'last', last_at, 'level', lvl)
                            order by n desc), '[]'::jsonb)
    from (select service, event, count(*) as n, max(at) as last_at,
                 case when bool_or(level = 'critical') then 'critical' else 'error' end as lvl
            from console.service_logs
           where level in ('error', 'critical') and at > now() - interval '15 minutes'
           group by service, event having count(*) >= 5) x;
$$;

create or replace function console.api_alerts(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform console.need_any(array['overview.view', 'logs.view', 'monitoring.view']);
  return console.alerts();
end;
$$;

-- Séries temporelles : `metric`, `days` (1–90). Par heure si days ≤ 2.
create or replace function console.api_timeseries(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  metric text := p ->> 'metric';
  days integer := least(greatest(coalesce((p ->> 'days')::integer, 30), 1), 90);
  step interval := case when least(greatest(coalesce((p ->> 'days')::integer, 30), 1), 90) <= 2 then interval '1 hour' else interval '1 day' end;
  lo timestamptz;
  result jsonb;
begin
  perform console.need('overview.view');
  lo := date_trunc(case when step = interval '1 hour' then 'hour' else 'day' end, now() - make_interval(days => days)) + step;

  with buckets as (
    select b from generate_series(lo, date_trunc(case when step = interval '1 hour' then 'hour' else 'day' end, now()), step) as b
  ), v as (
    select b,
      case metric
        when 'signups' then (select count(*) from public.profiles where created_at >= b and created_at < b + step)
        when 'logins' then (select count(*) from console.presence_sessions where started_at >= b and started_at < b + step)
        when 'active' then (select count(distinct u) from (
            select s.user_id as u from console.presence_sessions s where s.started_at < b + step and s.last_seen >= b
            union all
            select l.user_id from public.xp_ledger l
             where step = interval '1 day' and l.source = 'daily:login:' || to_char(b at time zone 'UTC', 'YYYY-MM-DD')) x)
        when 'concurrent' then (select count(distinct s.user_id) from console.presence_sessions s
                                 where s.started_at < b + step and coalesce(s.ended_at, s.last_seen) >= b)
        when 'messages' then (select count(*) from public.chat_messages m where m.kind = 'text' and m.created_at >= b and m.created_at < b + step)
        when 'launches' then (select count(*) from public.game_launches g where g.launched_at >= b and g.launched_at < b + step)
        when 'purchases' then (select count(*) from public.coin_ledger c where c.kind = 'purchase' and c.created_at >= b and c.created_at < b + step)
        when 'trophies' then (select count(*) from public.player_trophies t where t.unlocked_at >= b and t.unlocked_at < b + step)
        when 'groups' then (select count(*) from public.conversations c where c.kind = 'group' and c.created_at >= b and c.created_at < b + step)
        when 'errors' then (select count(*) from console.service_logs l where l.level in ('error', 'critical') and l.at >= b and l.at < b + step)
        else null
      end as n
    from buckets
  )
  select jsonb_build_object('metric', metric, 'step', case when step = interval '1 hour' then 'hour' else 'day' end,
                            'points', coalesce(jsonb_agg(jsonb_build_array(b, n) order by b), '[]'::jsonb))
    into result from v;
  if metric not in ('signups', 'logins', 'active', 'concurrent', 'messages', 'launches', 'purchases', 'trophies', 'groups', 'errors') then
    raise exception 'invalid_metric';
  end if;
  return result;
end;
$$;

-- Activité hebdomadaire : utilisateurs actifs par jour de semaine et heure
-- (UTC), sur 4 semaines.
create or replace function console.api_activity_heatmap(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  result jsonb;
begin
  perform console.need('overview.view');
  select coalesce(jsonb_agg(jsonb_build_array(dow, hr, n)), '[]'::jsonb) into result
    from (select extract(isodow from h)::int as dow, extract(hour from h)::int as hr, count(distinct s.user_id) as n
            from console.presence_sessions s,
                 generate_series(date_trunc('hour', s.started_at), date_trunc('hour', coalesce(s.ended_at, s.last_seen)), interval '1 hour') h
           where s.last_seen > now() - interval '28 days'
           group by 1, 2) x;
  return result;
end;
$$;

create or replace function console.api_feature_usage(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  since timestamptz := now() - make_interval(days => least(greatest(coalesce((p ->> 'days')::integer, 30), 1), 90));
begin
  perform console.need('overview.view');
  return jsonb_build_object(
    'features', jsonb_build_array(
      jsonb_build_object('key', 'launches', 'label', 'Jeux lancés depuis le Hub', 'count', (select count(*) from public.game_launches where launched_at >= since),
                         'users', (select count(distinct user_id) from public.game_launches where launched_at >= since)),
      jsonb_build_object('key', 'messages', 'label', 'Messages envoyés', 'count', (select count(*) from public.chat_messages where kind = 'text' and created_at >= since),
                         'users', (select count(distinct sender) from public.chat_messages where kind = 'text' and created_at >= since)),
      jsonb_build_object('key', 'groups', 'label', 'Groupes créés', 'count', (select count(*) from public.conversations where kind = 'group' and created_at >= since),
                         'users', (select count(distinct created_by) from public.conversations where kind = 'group' and created_at >= since)),
      jsonb_build_object('key', 'purchases', 'label', 'Achats en boutique', 'count', (select count(*) from public.coin_ledger where kind = 'purchase' and created_at >= since),
                         'users', (select count(distinct user_id) from public.coin_ledger where kind = 'purchase' and created_at >= since)),
      jsonb_build_object('key', 'trophies', 'label', 'Trophées débloqués', 'count', (select count(*) from public.player_trophies where unlocked_at >= since),
                         'users', (select count(distinct user_id) from public.player_trophies where unlocked_at >= since)),
      jsonb_build_object('key', 'challenges', 'label', 'Défis terminés', 'count', (select count(*) from public.challenge_progress where completed_at >= since),
                         'users', (select count(distinct user_id) from public.challenge_progress where completed_at >= since)),
      jsonb_build_object('key', 'friends', 'label', 'Amitiés créées', 'count', (select count(*) from public.friendships where created_at >= since), 'users', null),
      jsonb_build_object('key', 'wrapped', 'label', 'Bilans Wrapped déposés', 'count', (select count(*) from public.wrapped_reports where updated_at >= since),
                         'users', (select count(distinct user_id) from public.wrapped_reports where updated_at >= since)),
      jsonb_build_object('key', 'reports', 'label', 'Signalements', 'count', (select count(*) from public.user_reports where created_at >= since), 'users', null)),
    'sections', coalesce((select jsonb_agg(jsonb_build_object('section', section, 'users', n) order by n desc)
                            from (select section, count(*) as n from public.hub_discoveries group by section) s), '[]'::jsonb));
end;
$$;

create or replace function console.api_platforms(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform console.need('overview.view');
  return jsonb_build_object(
    'os', coalesce((select jsonb_agg(jsonb_build_object('label', coalesce(os, 'Inconnu'), 'users', n) order by n desc)
                      from (select os, count(*) as n from console.client_info where updated_at > now() - interval '30 days' group by os) x), '[]'::jsonb),
    'versions', coalesce((select jsonb_agg(jsonb_build_object('label', coalesce(app_version, 'Inconnue'), 'users', n) order by n desc)
                            from (select app_version, count(*) as n from console.client_info where updated_at > now() - interval '30 days' group by app_version) x), '[]'::jsonb),
    'game_platforms', coalesce((select jsonb_agg(jsonb_build_object('label', platform, 'games', n, 'users', u) order by n desc)
                                  from (select split_part(game_key, ':', 1) as platform, count(*) as n, count(distinct user_id) as u
                                          from public.trophy_library group by 1) x), '[]'::jsonb),
    'playing_now', coalesce((select jsonb_agg(jsonb_build_object('label', coalesce(activity_platform, 'other'), 'users', n) order by n desc)
                               from (select activity_platform, count(*) as n from public.presence
                                      where last_seen > console.online_cutoff() and activity_game is not null group by 1) x), '[]'::jsonb));
end;
$$;

-- Messagerie : métadonnées seulement (aucun texte, aucun fichier, aucun nom
-- de groupe). Les privilèges de gh_console_api ne permettraient pas d'en lire.
create or replace function console.api_messaging_stats(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform console.need('overview.view');
  return jsonb_build_object(
    'messages_total', (select count(*) from public.chat_messages where kind = 'text'),
    'messages_24h', (select count(*) from public.chat_messages where kind = 'text' and created_at > now() - interval '24 hours'),
    'messages_7d', (select count(*) from public.chat_messages where kind = 'text' and created_at > now() - interval '7 days'),
    'groups', (select count(*) from public.conversations where kind = 'group'),
    'direct_conversations', (select count(*) from public.conversations where kind = 'direct'),
    'avg_group_members', (select round(avg(n), 1) from (select count(*) as n from public.conversation_members m
                                                          join public.conversations c on c.id = m.conversation_id and c.kind = 'group'
                                                         group by m.conversation_id) x),
    'group_sizes', coalesce((select jsonb_agg(jsonb_build_object('members', n, 'groups', g) order by n)
                               from (select n, count(*) as g from (select count(*) as n from public.conversation_members m
                                                                     join public.conversations c on c.id = m.conversation_id and c.kind = 'group'
                                                                    group by m.conversation_id) s group by n) x), '[]'::jsonb),
    'images_total', (select count(*) from public.message_attachments),
    'images_7d', (select count(*) from public.message_attachments where created_at > now() - interval '7 days'),
    'images_bytes', (select coalesce(sum(bytes), 0) from public.message_attachments),
    'storage', coalesce((select jsonb_agg(jsonb_build_object('bucket', bucket, 'files', files, 'bytes', bytes)) from console.storage_usage()), '[]'::jsonb),
    'errors_7d', (select count(*) from console.service_logs
                   where level in ('error', 'critical') and at > now() - interval '7 days'
                     and (service in ('messaging', 'gif-search') or event ~* '(message|media|upload|gif|sticker)')));
end;
$$;

/* ------------------------------------------------------------------ */
/* API : Live Activity                                                  */
/* ------------------------------------------------------------------ */

-- Ferme les sessions sans signe de vie et purge l'historique (au plus une
-- fois par minute, déclenché par le flux temps réel).
create or replace function console.housekeep()
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  r record;
begin
  update console.housekeeping set ran_at = now() where ran_at < now() - interval '1 minute';
  if not found then return; end if;
  for r in
    update console.presence_sessions set ended_at = last_seen
     where ended_at is null and last_seen < console.online_cutoff()
    returning user_id
  loop
    perform console.emit('logout', r.user_id, '{"timeout": true}');
  end loop;
  delete from console.activity_events where at < now() - interval '30 days';
  delete from console.service_logs where at < now() - interval '90 days';
  delete from console.health_checks where at < now() - interval '30 days';
  delete from console.admin_sessions where coalesce(revoked_at, expires_at) < now() - interval '30 days';
  delete from public.report_evidence where expires_at < now();
end;
$$;

create or replace function console.api_activity_feed(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  after_id bigint := coalesce((p ->> 'after')::bigint, 0);
  lim integer := least(greatest(coalesce((p ->> 'limit')::integer, 100), 1), 200);
  kinds text[] := case when jsonb_typeof(p -> 'kinds') = 'array' then array(select jsonb_array_elements_text(p -> 'kinds')) end;
  result jsonb;
begin
  perform console.need('live.view');
  perform console.housekeep();
  select coalesce(jsonb_agg(e order by (e ->> 'id')::bigint desc), '[]'::jsonb) into result
    from (select jsonb_build_object('id', a.id, 'at', a.at, 'kind', a.kind, 'user', console.user_card(a.user_id), 'data', a.data) as e
            from console.activity_events a
           where a.id > after_id and (kinds is null or a.kind = any (kinds))
           order by a.id desc limit lim) x;
  return jsonb_build_object('events', result, 'last_id', (select coalesce(max(id), 0) from console.activity_events));
end;
$$;

create or replace function console.api_live_online(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  result jsonb;
begin
  perform console.need('live.view');
  select coalesce(jsonb_agg(jsonb_build_object(
           'user', console.user_card(pr.user_id), 'status', pr.status,
           'connected_at', s.started_at, 'last_seen', pr.last_seen,
           'game', pr.activity_game, 'game_platform', pr.activity_platform, 'game_started', pr.activity_started,
           'version', coalesce(s.app_version, ci.app_version), 'os', coalesce(s.os, ci.os))
         order by s.started_at desc nulls last), '[]'::jsonb)
    into result
    from public.presence pr
    left join lateral (select * from console.presence_sessions ps where ps.user_id = pr.user_id and ps.ended_at is null
                        order by ps.id desc limit 1) s on true
    left join console.client_info ci on ci.user_id = pr.user_id
   where pr.last_seen > console.online_cutoff();
  return result;
end;
$$;

/* ------------------------------------------------------------------ */
/* API : Users                                                          */
/* ------------------------------------------------------------------ */

create or replace function console.mask_email(e text)
returns text
language sql immutable set search_path = ''
as $$
  select case when e is null then null
              else left(split_part(e, '@', 1), 1) || '•••@' || split_part(e, '@', 2) end;
$$;

-- Statut administratif : banned, suspended, active.
create or replace function console.account_state(uid uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce((select case s.kind when 'ban' then 'banned' else 'suspended' end
                     from console.account_sanctions s
                    where s.user_id = uid and s.kind in ('suspension', 'ban') and s.lifted_at is null
                      and s.starts_at <= now() and (s.ends_at is null or s.ends_at > now())
                    order by (s.kind = 'ban') desc limit 1), 'active');
$$;

create or replace function console.api_users_list(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_q text := btrim(coalesce(p ->> 'q', ''));
  v_digits text := regexp_replace(btrim(coalesce(p ->> 'q', '')), '[^0-9]', '', 'g');
  v_state text := nullif(p ->> 'status', '');
  v_from timestamptz := nullif(p ->> 'joined_from', '')::timestamptz;
  v_to timestamptz := nullif(p ->> 'joined_to', '')::timestamptz;
  v_sort text := coalesce(p ->> 'sort', 'joined_desc');
  v_page integer := greatest(coalesce((p ->> 'page')::integer, 1), 1);
  v_size integer := least(greatest(coalesce((p ->> 'size')::integer, 50), 10), 200);
  v_see_email boolean := console.has('users.email');
  v_total bigint;
  v_rows jsonb;
begin
  perform console.need('users.view');
  with base as (
    select pf.id, pf.username::text as username, pf.hub_id, pf.avatar_path, pf.created_at, d.email, d.last_sign_in_at,
           greatest(pr.last_seen, (select max(s.last_seen) from console.presence_sessions s where s.user_id = pf.id)) as last_seen,
           coalesce(pr.last_seen > console.online_cutoff(), false) as online,
           coalesce(pp.level, 1) as level, coalesce(w.balance, 0) as coins, coalesce(pp.trophies, 0) as trophies,
           console.account_state(pf.id) as acc_state
      from public.profiles pf
      left join console.auth_directory() d on d.id = pf.id
      left join public.presence pr on pr.user_id = pf.id
      left join public.player_progress pp on pp.user_id = pf.id
      left join public.coin_wallets w on w.user_id = pf.id
     where (v_q = '' or pf.username ilike '%' || v_q || '%'
            or (char_length(v_digits) >= 4 and pf.hub_id like v_digits || '%')
            or pf.id::text = lower(v_q)
            or (position('@' in v_q) > 0 and lower(d.email) = lower(v_q))
            or (v_see_email and char_length(v_q) >= 3 and d.email ilike v_q || '%'))
       and (v_from is null or pf.created_at >= v_from)
       and (v_to is null or pf.created_at < v_to)
  ), filtered as (
    select * from base b
     where v_state is null or (v_state = 'online' and b.online) or (v_state <> 'online' and b.acc_state = v_state)
  ), page as (
    select * from filtered c
     order by case when v_sort = 'joined_asc' then c.created_at end asc,
              case when v_sort = 'joined_desc' then c.created_at end desc,
              case when v_sort = 'seen_desc' then c.last_seen end desc nulls last,
              case when v_sort = 'level_desc' then c.level end desc,
              case when v_sort = 'coins_desc' then c.coins end desc,
              case when v_sort = 'name_asc' then lower(c.username) end asc,
              c.created_at desc
     limit v_size offset (v_page - 1) * v_size
  )
  select (select count(*) from filtered),
         coalesce((select jsonb_agg(jsonb_build_object(
           'id', u.id, 'username', u.username, 'hub_id', u.hub_id, 'avatar_path', u.avatar_path,
           'created_at', u.created_at, 'email', case when v_see_email then u.email else console.mask_email(u.email) end,
           'last_sign_in_at', u.last_sign_in_at, 'last_seen', u.last_seen, 'online', u.online,
           'level', u.level, 'coins', u.coins, 'trophies', u.trophies, 'state', u.acc_state)) from page u), '[]'::jsonb)
    into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'page', v_page, 'size', v_size, 'rows', v_rows);
end;
$$;

create or replace function console.api_user_detail(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  uid uuid := (p ->> 'id')::uuid;
  pf public.profiles;
  d record;
  see_email boolean := console.has('users.email');
begin
  perform console.need('users.view');
  select * into pf from public.profiles where id = uid;
  if pf.id is null then raise exception 'not_found'; end if;
  select * into d from console.auth_directory() x where x.id = uid;
  return jsonb_build_object(
    'profile', jsonb_build_object('id', pf.id, 'username', pf.username, 'hub_id', pf.hub_id, 'avatar_path', pf.avatar_path,
                                  'banner_path', pf.banner_path, 'accent_color', pf.accent_color, 'has_bio', pf.bio <> '',
                                  'created_at', pf.created_at),
    'account', jsonb_build_object('email', case when see_email then d.email else console.mask_email(d.email) end,
                                  'email_confirmed_at', d.email_confirmed_at, 'last_sign_in_at', d.last_sign_in_at,
                                  'banned_until', d.banned_until, 'state', console.account_state(uid)),
    'presence', (select jsonb_build_object('status', pr.status, 'last_seen', pr.last_seen,
                                           'online', coalesce(pr.last_seen > console.online_cutoff(), false),
                                           'game', pr.activity_game, 'game_platform', pr.activity_platform)
                   from public.presence pr where pr.user_id = uid),
    'client', (select to_jsonb(c) - 'user_id' from console.client_info c where c.user_id = uid),
    'progress', jsonb_build_object(
        'xp', public.xp_total(uid), 'level', public.level_of(public.xp_total(uid)),
        'trophies', (select count(*) from public.player_trophies where user_id = uid),
        'challenges', (select count(*) from public.challenge_progress where user_id = uid and completed_at is not null)),
    'wallet', (select jsonb_build_object('balance', w.balance, 'earned', w.earned, 'spent', w.spent, 'adjusted', w.adjusted)
                 from public.coin_wallets w where w.user_id = uid),
    'trophies', coalesce((select jsonb_agg(jsonb_build_object('id', d2.id, 'name', d2.name, 'rarity', d2.rarity, 'icon', d2.icon,
                                                               'unlocked_at', t.unlocked_at) order by t.unlocked_at desc)
                            from public.player_trophies t join public.trophy_definitions d2 on d2.id = t.trophy_id
                           where t.user_id = uid), '[]'::jsonb),
    'revoked_trophies', coalesce((select jsonb_agg(jsonb_build_object('id', r.trophy_id, 'revoked_at', r.revoked_at))
                                    from console.trophy_revocations r where r.user_id = uid), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'kind', i.kind, 'rarity', i.rarity,
                                                            'paid', c.paid, 'acquired_at', c.acquired_at, 'art', i.art) order by c.acquired_at desc)
                         from public.player_cosmetics c join public.cosmetic_items i on i.id = c.item_id
                        where c.user_id = uid), '[]'::jsonb),
    'loadout', public.loadout_json(uid),
    'rewards', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'at', l.created_at, 'kind', l.kind, 'amount', l.amount,
                                                              'reason', l.reason, 'balance_after', l.balance_after, 'admin', l.admin_email)
                                          order by l.id desc)
                           from (select * from public.coin_ledger where user_id = uid order by id desc limit 50) l), '[]'::jsonb),
    'xp_history', coalesce((select jsonb_agg(jsonb_build_object('at', x.created_at, 'kind', x.kind, 'amount', x.amount, 'reason', x.reason)
                                             order by x.created_at desc)
                              from (select * from public.xp_ledger where user_id = uid order by created_at desc limit 30) x), '[]'::jsonb),
    'sanctions', coalesce((select jsonb_agg(to_jsonb(s) - 'user_id' order by s.created_at desc)
                             from console.account_sanctions s where s.user_id = uid), '[]'::jsonb),
    'flags', (select to_jsonb(f) - 'user_id' from console.account_flags f where f.user_id = uid),
    'sessions', coalesce((select jsonb_agg(jsonb_build_object('started_at', s.started_at, 'last_seen', s.last_seen, 'ended_at', s.ended_at,
                                                               'version', s.app_version, 'os', s.os) order by s.id desc)
                            from (select * from console.presence_sessions where user_id = uid order by id desc limit 20) s), '[]'::jsonb),
    'social', jsonb_build_object(
        'friends', (select count(*) from public.friendships where uid in (user_a, user_b)),
        'groups', (select count(*) from public.conversation_members m join public.conversations c on c.id = m.conversation_id
                    where m.user_id = uid and c.kind = 'group'),
        'messages_30d', (select count(*) from public.chat_messages where sender = uid and kind = 'text' and created_at > now() - interval '30 days')),
    'reports', jsonb_build_object(
        'received', (select count(*) from public.user_reports where target = uid),
        'sent', (select count(*) from public.user_reports where reporter = uid),
        'open', (select count(*) from public.user_reports where target = uid and status in ('open', 'in_review'))),
    'audit', coalesce((select jsonb_agg(jsonb_build_object('at', a.at, 'action', a.action, 'actor', a.actor_email, 'reason', a.reason,
                                                            'details', a.details) order by a.id desc)
                         from (select * from console.audit_log where target_type = 'user' and target_id = uid::text order by id desc limit 30) a), '[]'::jsonb));
end;
$$;

-- Sanction : warning (avertissement), suspension (heures), ban.
create or replace function console.api_user_sanction(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := (p ->> 'user')::uuid;
  kind text := p ->> 'kind';
  hours integer := (p ->> 'hours')::integer;
  why text := console.reason(p);
  until timestamptz;
  sid uuid;
  enforced boolean := null;
begin
  perform console.need('users.sanction');
  if not exists (select 1 from public.profiles where id = uid) then raise exception 'not_found'; end if;
  if kind not in ('warning', 'suspension', 'ban') then raise exception 'invalid_kind'; end if;
  if kind = 'suspension' then
    if hours is null or hours < 1 or hours > 24 * 365 then raise exception 'invalid_duration'; end if;
    until := now() + make_interval(hours => hours);
  end if;
  insert into console.account_sanctions (user_id, kind, reason, ends_at, created_by, created_email)
  values (uid, kind, why, until, console.actor(), current_setting('console.actor_email', true))
  returning id into sid;
  if kind in ('suspension', 'ban') then
    update public.presence set last_seen = null where user_id = uid;
    insert into console.account_flags (user_id, sessions_revoked_at) values (uid, now())
    on conflict (user_id) do update set sessions_revoked_at = now();
    enforced := console.auth_enforce(uid, coalesce(until, 'infinity'::timestamptz), true);
  end if;
  perform console.audit('user.' || kind, 'user', uid::text, why,
                        jsonb_build_object('sanction', sid, 'until', until, 'auth_enforced', enforced));
  return jsonb_build_object('id', sid, 'until', until, 'auth_enforced', enforced);
end;
$$;

create or replace function console.api_sanction_lift(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  sid uuid := (p ->> 'id')::uuid;
  why text := console.reason(p);
  s console.account_sanctions;
  enforced boolean := null;
begin
  perform console.need('users.sanction');
  update console.account_sanctions
     set lifted_at = now(), lifted_by = console.actor(), lift_reason = why
   where id = sid and lifted_at is null
  returning * into s;
  if s.id is null then raise exception 'not_found'; end if;
  if s.kind in ('suspension', 'ban') and console.account_state(s.user_id) = 'active' then
    enforced := console.auth_enforce(s.user_id, null, false);
  end if;
  perform console.audit('user.reactivate', 'user', s.user_id::text, why, jsonb_build_object('sanction', s.id, 'kind', s.kind, 'auth_enforced', enforced));
  return jsonb_build_object('ok', true, 'state', console.account_state(s.user_id), 'auth_enforced', enforced);
end;
$$;

-- Déconnexion forcée de toutes les sessions : sessions Supabase Auth
-- supprimées (plus de renouvellement) et jetons déjà émis refusés par
-- `hub_heartbeat` (le launcher se déconnecte dans la minute).
create or replace function console.api_user_revoke_sessions(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := (p ->> 'user')::uuid;
  why text := console.reason(p);
  closed boolean;
begin
  perform console.need('users.sessions');
  if not exists (select 1 from public.profiles where id = uid) then raise exception 'not_found'; end if;
  insert into console.account_flags (user_id, sessions_revoked_at) values (uid, now())
  on conflict (user_id) do update set sessions_revoked_at = now();
  update public.presence set last_seen = null where user_id = uid;
  closed := console.auth_close_sessions(uid);
  perform console.audit('user.sessions_revoked', 'user', uid::text, why, jsonb_build_object('auth_sessions_closed', closed));
  return jsonb_build_object('ok', true, 'auth_sessions_closed', closed);
end;
$$;

-- Réinitialisations administratives (jamais le contenu des conversations).
create or replace function console.api_user_reset(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := (p ->> 'user')::uuid;
  what text := p ->> 'what';
  why text := console.reason(p);
begin
  perform console.need('users.reset');
  if not exists (select 1 from public.profiles where id = uid) then raise exception 'not_found'; end if;
  case what
    when 'avatar' then update public.profiles set avatar_path = null where id = uid;
    when 'banner' then update public.profiles set banner_path = null where id = uid;
    when 'bio' then update public.profiles set bio = '' where id = uid;
    when 'loadout' then
      update public.cosmetic_loadout
         set frame = null, badge = null, background = null, color = null, title = null, icon = null, effect = null,
             banner = null, avatar = null, theme = null, featured_trophies = '{}', updated_at = now()
       where user_id = uid;
    when 'privacy' then
      delete from public.privacy_settings where user_id = uid;
      insert into public.privacy_settings (user_id) values (uid) on conflict do nothing;
    when 'onboarding' then delete from public.onboarding where user_id = uid;
    when 'trophy_settings' then
      update public.trophy_settings set visibility = 'friends', global_leaderboard = false, updated_at = now() where user_id = uid;
    else raise exception 'invalid_reset';
  end case;
  perform console.audit('user.reset', 'user', uid::text, why, jsonb_build_object('what', what));
  return jsonb_build_object('ok', true);
end;
$$;

/* ------------------------------------------------------------------ */
/* API : Roles & Permissions, comptes de la console                     */
/* ------------------------------------------------------------------ */

create or replace function console.api_roles_list(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform console.need_any(array['roles.manage', 'admins.manage']);
  return jsonb_build_object(
    'catalog', to_jsonb(console.permission_catalog()),
    'roles', coalesce((select jsonb_agg(jsonb_build_object(
                'id', r.id, 'name', r.name, 'description', r.description, 'permissions', to_jsonb(r.permissions),
                'system', r.system, 'updated_at', r.updated_at,
                'accounts', (select count(*) from console.admin_accounts a where a.role_id = r.id)) order by r.system desc, r.name)
               from console.admin_roles r), '[]'::jsonb));
end;
$$;

-- Personne ne peut accorder une permission qu'il n'a pas lui-même.
create or replace function console.api_role_save(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  rid text := p ->> 'id';
  perms text[] := array(select distinct jsonb_array_elements_text(coalesce(p -> 'permissions', '[]'::jsonb)));
  existing console.admin_roles;
  bad text;
begin
  perform console.need('roles.manage');
  if rid is null or rid !~ '^[a-z0-9_]{2,40}$' then raise exception 'invalid_id'; end if;
  if char_length(btrim(coalesce(p ->> 'name', ''))) not between 1 and 40 then raise exception 'invalid_name'; end if;
  select x into bad from unnest(perms) x where x <> all (console.permission_catalog()) limit 1;
  if bad is not null then raise exception 'unknown_permission' using detail = bad; end if;
  select x into bad from unnest(perms) x where not console.has(x) limit 1;
  if bad is not null then raise exception 'cannot_grant' using detail = bad; end if;
  select * into existing from console.admin_roles where id = rid;
  if existing.system then raise exception 'system_role'; end if;
  insert into console.admin_roles (id, name, description, permissions)
  values (rid, btrim(p ->> 'name'), left(coalesce(p ->> 'description', ''), 200), perms)
  on conflict (id) do update set name = excluded.name, description = excluded.description,
                                 permissions = excluded.permissions, updated_at = now();
  perform console.audit(case when existing.id is null then 'role.create' else 'role.update' end, 'role', rid,
                        nullif(btrim(coalesce(p ->> 'reason', '')), ''),
                        jsonb_build_object('before', to_jsonb(existing.permissions), 'after', to_jsonb(perms)));
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function console.api_role_delete(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r console.admin_roles;
begin
  perform console.need('roles.manage');
  select * into r from console.admin_roles where id = p ->> 'id';
  if r.id is null then raise exception 'not_found'; end if;
  if r.system then raise exception 'system_role'; end if;
  if exists (select 1 from console.admin_accounts where role_id = r.id) then raise exception 'role_in_use'; end if;
  delete from console.admin_roles where id = r.id;
  perform console.audit('role.delete', 'role', r.id, nullif(btrim(coalesce(p ->> 'reason', '')), ''), jsonb_build_object('permissions', to_jsonb(r.permissions)));
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function console.api_admins_list(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform console.need('admins.manage');
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', a.id, 'email', a.email, 'name', a.display_name, 'role', a.role_id, 'disabled', a.disabled,
      'mfa', a.totp_enabled, 'must_change_password', a.must_change_password, 'locked_until', a.locked_until,
      'created_at', a.created_at, 'last_login_at', a.last_login_at, 'is_me', a.id = console.actor(),
      'active_sessions', (select count(*) from console.admin_sessions s where s.account_id = a.id and s.stage = 'active'
                            and s.revoked_at is null and s.expires_at > now() and s.last_seen_at > now() - interval '15 minutes'))
    order by a.created_at) from console.admin_accounts a), '[]'::jsonb);
end;
$$;

-- Seul un Super Admin attribue le rôle Super Admin ; un administrateur ne
-- peut attribuer qu'un rôle dont il a toutes les permissions.
create or replace function console.can_assign(p_role text)
returns boolean
language sql stable set search_path = ''
as $$
  select exists (select 1 from console.admin_roles r where r.id = p_role)
     and (console.has('*')
          or not exists (select 1 from console.admin_roles r, unnest(r.permissions) x where r.id = p_role and not console.has(x)));
$$;

create or replace function console.api_admin_create(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  new_id uuid;
begin
  perform console.need('admins.manage');
  if not console.can_assign(p ->> 'role') then raise exception 'cannot_grant'; end if;
  insert into console.admin_accounts (email, display_name, role_id, password_hash, must_change_password, created_by)
  values (lower(btrim(p ->> 'email')), btrim(p ->> 'name'), p ->> 'role', p ->> 'password_hash', true, console.actor())
  returning id into new_id;
  perform console.audit('admin.create', 'admin', new_id::text, nullif(btrim(coalesce(p ->> 'reason', '')), ''),
                        jsonb_build_object('email', lower(btrim(p ->> 'email')), 'role', p ->> 'role'));
  return jsonb_build_object('id', new_id);
exception when unique_violation then
  raise exception 'email_taken';
end;
$$;

-- Changer le rôle, désactiver, réactiver, réinitialiser la 2FA ou le mot de
-- passe (temporaire, à changer), fermer les sessions.
create or replace function console.api_admin_update(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  a console.admin_accounts;
  action text := p ->> 'action';
  why text := console.reason(p);
  supers integer;
begin
  perform console.need('admins.manage');
  select * into a from console.admin_accounts where id = (p ->> 'id')::uuid for update;
  if a.id is null then raise exception 'not_found'; end if;
  if a.role_id = 'super_admin' and not console.has('*') then raise exception 'forbidden'; end if;
  select count(*) into supers from console.admin_accounts where role_id = 'super_admin' and not disabled;
  case action
    when 'role' then
      if not console.can_assign(p ->> 'role') then raise exception 'cannot_grant'; end if;
      if a.role_id = 'super_admin' and p ->> 'role' <> 'super_admin' and supers <= 1 then raise exception 'last_super_admin'; end if;
      update console.admin_accounts set role_id = p ->> 'role' where id = a.id;
    when 'disable' then
      if a.id = console.actor() then raise exception 'cannot_disable_self'; end if;
      if a.role_id = 'super_admin' and supers <= 1 then raise exception 'last_super_admin'; end if;
      update console.admin_accounts set disabled = true where id = a.id;
      update console.admin_sessions set revoked_at = now() where account_id = a.id and revoked_at is null;
    when 'enable' then
      update console.admin_accounts set disabled = false, failed_attempts = 0, locked_until = null where id = a.id;
    when 'reset_mfa' then
      update console.admin_accounts set totp_enabled = false, totp_secret = null, totp_pending = null where id = a.id;
      update console.admin_sessions set revoked_at = now() where account_id = a.id and revoked_at is null;
    when 'reset_password' then
      if coalesce(p ->> 'password_hash', '') not like 'pbkdf2-sha256$%' then raise exception 'invalid_hash'; end if;
      update console.admin_accounts set password_hash = p ->> 'password_hash', must_change_password = true,
                                        failed_attempts = 0, locked_until = null where id = a.id;
      update console.admin_sessions set revoked_at = now() where account_id = a.id and revoked_at is null;
    when 'revoke_sessions' then
      update console.admin_sessions set revoked_at = now() where account_id = a.id and revoked_at is null
         and id <> current_setting('console.session_id')::uuid;
    else raise exception 'invalid_action';
  end case;
  perform console.audit('admin.' || action, 'admin', a.id::text, why,
                        jsonb_build_object('email', a.email, 'role_before', a.role_id, 'role_after', p ->> 'role'));
  return jsonb_build_object('ok', true);
end;
$$;

/* ------------------------------------------------------------------ */
/* API : Economy                                                        */
/* ------------------------------------------------------------------ */

create or replace function console.api_economy_overview(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform console.need('economy.view');
  return jsonb_build_object(
    'circulation', (select coalesce(sum(balance), 0) from public.coin_wallets),
    'earned', (select coalesce(sum(earned), 0) from public.coin_wallets),
    'spent', (select coalesce(sum(spent), 0) from public.coin_wallets),
    'adjusted', (select coalesce(sum(adjusted), 0) from public.coin_wallets),
    'wallets', (select count(*) from public.coin_wallets),
    'by_kind_30d', coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'amount', s, 'count', n) order by s desc)
                               from (select kind, sum(amount) as s, count(*) as n from public.coin_ledger
                                      where created_at > now() - interval '30 days' group by kind) x), '[]'::jsonb),
    'top_holders', coalesce((select jsonb_agg(jsonb_build_object('user', console.user_card(w.user_id), 'balance', w.balance) order by w.balance desc)
                               from (select * from public.coin_wallets order by balance desc limit 10) w), '[]'::jsonb),
    'top_items_30d', coalesce((select jsonb_agg(jsonb_build_object('item', item_id, 'name', name, 'count', n, 'coins', s) order by s desc)
                                 from (select l.item_id, i.name, count(*) as n, -sum(l.amount) as s
                                         from public.coin_ledger l join public.cosmetic_items i on i.id = l.item_id
                                        where l.kind = 'purchase' and l.created_at > now() - interval '30 days'
                                        group by l.item_id, i.name order by s desc limit 10) x), '[]'::jsonb));
end;
$$;

create or replace function console.api_ledger(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  uid uuid := nullif(p ->> 'user', '')::uuid;
  v_kind text := nullif(p ->> 'kind', '');
  before_id bigint := nullif(p ->> 'before', '')::bigint;
  lim integer := least(greatest(coalesce((p ->> 'limit')::integer, 100), 1), 500);
begin
  perform console.need('economy.view');
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', l.id, 'at', l.created_at, 'user', console.user_card(l.user_id), 'kind', l.kind, 'source', l.source,
      'amount', l.amount, 'balance_before', coalesce(l.balance_before, l.balance_after - l.amount), 'balance_after', l.balance_after,
      'reason', l.reason, 'item', l.item_id, 'admin', l.admin_email, 'reverses', l.reverses,
      'reversed_by', (select r.id from public.coin_ledger r where r.reverses = l.id)) order by l.id desc)
    from (select * from public.coin_ledger x
           where (uid is null or x.user_id = uid) and (v_kind is null or x.kind = v_kind)
             and (before_id is null or x.id < before_id)
           order by x.id desc limit lim) l), '[]'::jsonb);
end;
$$;

-- Seule écriture administrative du solde : une ligne de registre (motif,
-- auteur, ancien et nouveau solde) et le portefeuille, dans la même
-- transaction, portefeuille verrouillé.
create or replace function console.coin_admin_entry(uid uuid, delta bigint, why text, p_reverses bigint default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  before_bal bigint;
  after_bal bigint;
  entry bigint;
begin
  if delta = 0 then raise exception 'no_change'; end if;
  if abs(delta) > 1000000 then raise exception 'amount_too_large'; end if;
  if not exists (select 1 from public.profiles where id = uid) then raise exception 'not_found'; end if;
  perform public.ensure_wallet(uid);
  select balance into before_bal from public.coin_wallets where user_id = uid for update;
  if before_bal + delta < 0 then raise exception 'insufficient_balance'; end if;
  after_bal := before_bal + delta;
  update public.coin_wallets set balance = after_bal, adjusted = adjusted + delta, updated_at = now() where user_id = uid;
  insert into public.coin_ledger (user_id, source, kind, amount, balance_before, balance_after, reason, admin_id, admin_email, reverses)
  values (uid, 'admin:' || gen_random_uuid(), 'admin', delta, before_bal, after_bal, left(why, 120),
          console.actor(), nullif(current_setting('console.actor_email', true), ''), p_reverses)
  returning id into entry;
  return jsonb_build_object('entry', entry, 'balance_before', before_bal, 'balance_after', after_bal, 'amount', delta);
end;
$$;

create or replace function console.api_coins_adjust(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := (p ->> 'user')::uuid;
  mode text := p ->> 'mode';
  amount bigint := (p ->> 'amount')::bigint;
  why text := console.reason(p);
  current_bal bigint;
  delta bigint;
  r jsonb;
begin
  perform console.need('economy.adjust');
  if amount is null or amount < 0 then raise exception 'invalid_amount'; end if;
  perform public.ensure_wallet(uid);
  select balance into current_bal from public.coin_wallets where user_id = uid for update;
  delta := case mode when 'add' then amount when 'remove' then -amount when 'set' then amount - current_bal end;
  if delta is null then raise exception 'invalid_mode'; end if;
  r := console.coin_admin_entry(uid, delta, why);
  perform console.audit('coins.' || mode, 'user', uid::text, why, r);
  return r;
end;
$$;

-- Corrige une opération : écriture inverse, liée à l'originale (une seule
-- fois). Un achat annulé rend aussi l'objet ? Non : l'objet reste, à retirer
-- explicitement depuis l'inventaire si nécessaire.
create or replace function console.api_coins_reverse(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  l public.coin_ledger;
  why text := console.reason(p);
  r jsonb;
begin
  perform console.need('economy.adjust');
  select * into l from public.coin_ledger where id = (p ->> 'entry')::bigint;
  if l.id is null then raise exception 'not_found'; end if;
  if l.reverses is not null then raise exception 'already_a_correction'; end if;
  if exists (select 1 from public.coin_ledger where reverses = l.id) then raise exception 'already_reversed'; end if;
  r := console.coin_admin_entry(l.user_id, -l.amount, 'Correction #' || l.id || ' : ' || why, l.id);
  perform console.audit('coins.reverse', 'user', l.user_id::text, why, r || jsonb_build_object('original', l.id, 'original_amount', l.amount));
  return r;
end;
$$;

/* ------------------------------------------------------------------ */
/* API : Trophies                                                       */
/* ------------------------------------------------------------------ */

create or replace function console.api_trophies_list(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  players bigint := greatest((select count(*) from public.profiles), 1);
begin
  perform console.need('trophies.view');
  return jsonb_build_object(
    'players', players,
    'metrics', to_jsonb(array['account', 'profile_ready', 'launches', 'played_games', 'play_days', 'same_game_days', 'play_minutes',
                              'play_hours', 'longest_session', 'library', 'friends', 'groups_joined', 'groups_created', 'messages',
                              'group_discussions', 'active_discussion', 'sections', 'level', 'trophies', 'challenges',
                              'perfect_weeks', 'cosmetics_equipped', 'hub_completion']),
    'trophies', coalesce((select jsonb_agg(jsonb_build_object(
        'id', d.id, 'category', d.category, 'rarity', d.rarity, 'name', d.name, 'description', d.description, 'icon', d.icon,
        'xp', d.xp, 'coins', d.coins, 'default_coins', public.trophy_coins(d.rarity), 'metric', d.metric, 'threshold', d.threshold,
        'hidden', d.hidden, 'sort', d.sort, 'active', d.active, 'updated_at', d.updated_at,
        'holders', (select count(*) from public.player_trophies t where t.trophy_id = d.id),
        'holders_7d', (select count(*) from public.player_trophies t where t.trophy_id = d.id and t.unlocked_at > now() - interval '7 days'),
        'rate', round(100.0 * (select count(*) from public.player_trophies t where t.trophy_id = d.id) / players, 1),
        'revoked', (select count(*) from console.trophy_revocations r where r.trophy_id = d.id)) order by d.sort, d.id)
      from public.trophy_definitions d), '[]'::jsonb));
end;
$$;

create or replace function console.api_trophy_save(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  t jsonb := p -> 'trophy';
  before jsonb;
begin
  perform console.need('trophies.manage');
  select to_jsonb(d) into before from public.trophy_definitions d where d.id = t ->> 'id';
  insert into public.trophy_definitions (id, category, rarity, name, description, icon, xp, metric, threshold, hidden, sort, active, coins, updated_at)
  values (t ->> 'id', t ->> 'category', t ->> 'rarity', btrim(t ->> 'name'), btrim(t ->> 'description'), t ->> 'icon',
          (t ->> 'xp')::integer, t ->> 'metric', (t ->> 'threshold')::integer, coalesce((t ->> 'hidden')::boolean, false),
          coalesce((t ->> 'sort')::integer, 0), coalesce((t ->> 'active')::boolean, true), nullif(t ->> 'coins', '')::integer, now())
  on conflict (id) do update set
    category = excluded.category, rarity = excluded.rarity, name = excluded.name, description = excluded.description,
    icon = excluded.icon, xp = excluded.xp, metric = excluded.metric, threshold = excluded.threshold, hidden = excluded.hidden,
    sort = excluded.sort, active = excluded.active, coins = excluded.coins, updated_at = now();
  perform console.audit(case when before is null then 'trophy.create' else 'trophy.update' end, 'trophy', t ->> 'id',
                        nullif(btrim(coalesce(p ->> 'reason', '')), ''), jsonb_build_object('before', before, 'after', t));
  return jsonb_build_object('ok', true);
exception when check_violation or not_null_violation or invalid_text_representation then
  raise exception 'invalid_trophy' using detail = sqlerrm;
end;
$$;

create or replace function console.api_trophy_holders(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform console.need('trophies.view');
  return coalesce((select jsonb_agg(jsonb_build_object('user', console.user_card(t.user_id), 'unlocked_at', t.unlocked_at) order by t.unlocked_at desc)
                     from (select * from public.player_trophies where trophy_id = p ->> 'trophy' order by unlocked_at desc limit 200) t), '[]'::jsonb);
end;
$$;

create or replace function console.refresh_progress(uid uuid)
returns void
language sql security definer set search_path = ''
as $$
  insert into public.player_progress (user_id) values (uid) on conflict do nothing;
  update public.player_progress
     set xp = least(public.xp_total(uid), 2000000000)::integer, level = public.level_of(public.xp_total(uid)),
         trophies = (select count(*) from public.player_trophies where user_id = uid)
   where user_id = uid;
$$;

create or replace function console.api_trophy_grant(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := (p ->> 'user')::uuid;
  d public.trophy_definitions;
  why text := console.reason(p);
  n integer;
  coins_paid boolean;
begin
  perform console.need('trophies.grant');
  select * into d from public.trophy_definitions where id = p ->> 'trophy';
  if d.id is null or not exists (select 1 from public.profiles where id = uid) then raise exception 'not_found'; end if;
  delete from console.trophy_revocations where user_id = uid and trophy_id = d.id;
  insert into public.player_trophies (user_id, trophy_id) values (uid, d.id) on conflict do nothing;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'already_owned'; end if;
  perform public.grant_xp(uid, 'trophy:' || d.id, greatest(d.xp, 1), 'trophy', 'Trophée « ' || d.name || ' »');
  coins_paid := public.grant_coins(uid, 'trophy:' || d.id, coalesce(d.coins, public.trophy_coins(d.rarity)), 'trophy', 'Trophée « ' || d.name || ' »');
  perform console.refresh_progress(uid);
  perform console.audit('trophy.grant', 'user', uid::text, why, jsonb_build_object('trophy', d.id, 'coins_paid', coins_paid));
  return jsonb_build_object('ok', true, 'coins_paid', coins_paid);
end;
$$;

-- Retrait (erreur, fraude) : le trophée, son XP ; ses GH Coins si demandé
-- (écriture inverse, dans la limite du solde). Le trophée ne se
-- redébloque pas tout seul ensuite (`trophy_revocations`).
create or replace function console.api_trophy_revoke(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := (p ->> 'user')::uuid;
  tid text := p ->> 'trophy';
  why text := console.reason(p);
  n integer;
  paid public.coin_ledger;
  bal bigint;
  taken jsonb := null;
begin
  perform console.need('trophies.grant');
  delete from public.player_trophies where user_id = uid and trophy_id = tid;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'not_owned'; end if;
  insert into console.trophy_revocations (user_id, trophy_id) values (uid, tid) on conflict do nothing;
  delete from public.xp_ledger where user_id = uid and source = 'trophy:' || tid;
  update public.cosmetic_loadout set featured_trophies = array_remove(featured_trophies, tid) where user_id = uid;
  if coalesce((p ->> 'reverse_coins')::boolean, false) then
    select * into paid from public.coin_ledger where user_id = uid and source = 'trophy:' || tid;
    if paid.id is not null and not exists (select 1 from public.coin_ledger where reverses = paid.id) then
      select balance into bal from public.coin_wallets where user_id = uid;
      if least(paid.amount, bal) > 0 then
        taken := console.coin_admin_entry(uid, -least(paid.amount, bal), 'Trophée retiré « ' || tid || ' » : ' || why, paid.id);
      end if;
    end if;
  end if;
  perform console.refresh_progress(uid);
  perform console.audit('trophy.revoke', 'user', uid::text, why, jsonb_build_object('trophy', tid, 'coins', taken));
  return jsonb_build_object('ok', true, 'coins', taken);
end;
$$;

/* ------------------------------------------------------------------ */
/* API : Badges et Store (objets cosmétiques)                           */
/* ------------------------------------------------------------------ */

create or replace function console.item_perm(p_kind text)
returns void
language plpgsql stable set search_path = ''
as $$
begin
  if p_kind = 'badge' then perform console.need_any(array['badges.manage', 'store.manage']);
  else perform console.need('store.manage'); end if;
end;
$$;

create or replace function console.api_items_list(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_kind text := nullif(p ->> 'kind', '');
begin
  perform console.need_any(array['store.view', 'store.manage', 'badges.manage']);
  return jsonb_build_object(
    'collections', coalesce((select jsonb_agg(to_jsonb(c) order by c.sort) from public.cosmetic_collections c), '[]'::jsonb),
    'trophies', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name) order by d.sort) from public.trophy_definitions d), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(to_jsonb(i) || jsonb_build_object(
        'owners', (select count(*) from public.player_cosmetics o where o.item_id = i.id),
        'purchases', (select count(*) from public.coin_ledger l where l.kind = 'purchase' and l.item_id = i.id),
        'revenue', (select coalesce(-sum(l.amount), 0) from public.coin_ledger l where l.kind = 'purchase' and l.item_id = i.id),
        'equipped', (select count(*) from public.cosmetic_loadout l where i.id in (l.frame, l.badge, l.background, l.color, l.title,
                                                                                 l.icon, l.effect, l.banner, l.avatar, l.theme)),
        'on_sale', public.on_sale(i)) order by i.kind, i.sort, i.id)
      from public.cosmetic_items i where v_kind is null or i.kind = v_kind), '[]'::jsonb));
end;
$$;

create or replace function console.api_item_save(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  t jsonb := p -> 'item';
  before jsonb;
begin
  perform console.item_perm(t ->> 'kind');
  select to_jsonb(i) into before from public.cosmetic_items i where i.id = t ->> 'id';
  if before is not null and before ->> 'kind' <> t ->> 'kind' then raise exception 'kind_locked'; end if;
  if t ? 'art' and jsonb_typeof(t -> 'art') = 'object' and (
       (t -> 'art' ->> 'glyph') !~ '^[a-z0-9_]{1,30}$' or coalesce(t -> 'art' ->> 'color', '#000000') !~ '^#[0-9a-fA-F]{6}$') then
    raise exception 'invalid_art';
  end if;
  insert into public.cosmetic_items (id, kind, name, description, rarity, unlock, level_required, trophy_required, cost, sort, active,
                                     collection, available_from, available_until, released_at, featured, art, updated_at)
  values (t ->> 'id', t ->> 'kind', btrim(t ->> 'name'), btrim(t ->> 'description'), t ->> 'rarity', t ->> 'unlock',
          coalesce((t ->> 'level_required')::integer, 1), nullif(t ->> 'trophy_required', ''), coalesce((t ->> 'cost')::integer, 0),
          coalesce((t ->> 'sort')::integer, 0), coalesce((t ->> 'active')::boolean, true), nullif(t ->> 'collection', ''),
          nullif(t ->> 'available_from', '')::timestamptz, nullif(t ->> 'available_until', '')::timestamptz,
          coalesce(nullif(t ->> 'released_at', '')::timestamptz, case when before is null then now() end),
          coalesce((t ->> 'featured')::boolean, false),
          case when jsonb_typeof(t -> 'art') = 'object' then jsonb_build_object('glyph', t -> 'art' ->> 'glyph', 'color', t -> 'art' ->> 'color') end,
          now())
  on conflict (id) do update set
    name = excluded.name, description = excluded.description, rarity = excluded.rarity, unlock = excluded.unlock,
    level_required = excluded.level_required, trophy_required = excluded.trophy_required, cost = excluded.cost,
    sort = excluded.sort, active = excluded.active, collection = excluded.collection, available_from = excluded.available_from,
    available_until = excluded.available_until, released_at = excluded.released_at, featured = excluded.featured,
    art = excluded.art, updated_at = now();
  perform console.audit(case when before is null then 'item.create' else 'item.update' end, 'item', t ->> 'id',
                        nullif(btrim(coalesce(p ->> 'reason', '')), ''), jsonb_build_object('before', before, 'after', t));
  return jsonb_build_object('ok', true);
exception when check_violation or not_null_violation or invalid_text_representation or foreign_key_violation then
  raise exception 'invalid_item' using detail = sqlerrm;
end;
$$;

create or replace function console.api_item_delete(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  i public.cosmetic_items;
begin
  select * into i from public.cosmetic_items where id = p ->> 'id';
  if i.id is null then raise exception 'not_found'; end if;
  perform console.item_perm(i.kind);
  if exists (select 1 from public.player_cosmetics where item_id = i.id)
     or exists (select 1 from public.coin_ledger where item_id = i.id)
     or exists (select 1 from public.reward_campaigns where reward_item = i.id) then
    raise exception 'item_in_use';
  end if;
  delete from public.cosmetic_items where id = i.id;
  perform console.audit('item.delete', 'item', i.id, console.reason(p), to_jsonb(i));
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function console.api_item_holders(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform console.need_any(array['store.view', 'store.manage', 'badges.manage']);
  return coalesce((select jsonb_agg(jsonb_build_object('user', console.user_card(c.user_id), 'paid', c.paid, 'acquired_at', c.acquired_at) order by c.acquired_at desc)
                     from (select * from public.player_cosmetics where item_id = p ->> 'item' order by acquired_at desc limit 300) c), '[]'::jsonb);
end;
$$;

create or replace function console.api_item_grant(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := (p ->> 'user')::uuid;
  i public.cosmetic_items;
  why text := console.reason(p);
  n integer;
begin
  select * into i from public.cosmetic_items where id = p ->> 'item';
  if i.id is null or not exists (select 1 from public.profiles where id = uid) then raise exception 'not_found'; end if;
  perform console.item_perm(i.kind);
  insert into public.player_cosmetics (user_id, item_id, paid) values (uid, i.id, 0) on conflict do nothing;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'already_owned'; end if;
  perform console.audit('item.grant', 'user', uid::text, why, jsonb_build_object('item', i.id, 'kind', i.kind));
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function console.api_item_revoke(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := (p ->> 'user')::uuid;
  i public.cosmetic_items;
  why text := console.reason(p);
  n integer;
begin
  select * into i from public.cosmetic_items where id = p ->> 'item';
  if i.id is null then raise exception 'not_found'; end if;
  perform console.item_perm(i.kind);
  delete from public.player_cosmetics where user_id = uid and item_id = i.id;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'not_owned'; end if;
  update public.cosmetic_loadout set
    frame = nullif(frame, i.id), badge = nullif(badge, i.id), background = nullif(background, i.id), color = nullif(color, i.id),
    title = nullif(title, i.id), icon = nullif(icon, i.id), effect = nullif(effect, i.id), banner = nullif(banner, i.id),
    avatar = nullif(avatar, i.id), theme = nullif(theme, i.id), updated_at = now()
   where user_id = uid;
  perform console.audit('item.revoke', 'user', uid::text, why, jsonb_build_object('item', i.id, 'kind', i.kind));
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function console.api_collection_save(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  t jsonb := p -> 'collection';
  before jsonb;
begin
  perform console.need('store.manage');
  select to_jsonb(c) into before from public.cosmetic_collections c where c.id = t ->> 'id';
  insert into public.cosmetic_collections (id, name, tagline, description, accent, starts_at, ends_at, sort, active)
  values (t ->> 'id', btrim(t ->> 'name'), btrim(t ->> 'tagline'), btrim(t ->> 'description'), t ->> 'accent',
          nullif(t ->> 'starts_at', '')::timestamptz, nullif(t ->> 'ends_at', '')::timestamptz,
          coalesce((t ->> 'sort')::integer, 0), coalesce((t ->> 'active')::boolean, true))
  on conflict (id) do update set name = excluded.name, tagline = excluded.tagline, description = excluded.description,
    accent = excluded.accent, starts_at = excluded.starts_at, ends_at = excluded.ends_at, sort = excluded.sort, active = excluded.active;
  perform console.audit(case when before is null then 'collection.create' else 'collection.update' end, 'collection', t ->> 'id',
                        nullif(btrim(coalesce(p ->> 'reason', '')), ''), jsonb_build_object('before', before, 'after', t));
  return jsonb_build_object('ok', true);
exception when check_violation or not_null_violation or invalid_text_representation then
  raise exception 'invalid_collection' using detail = sqlerrm;
end;
$$;

create or replace function console.api_store_stats(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform console.need_any(array['store.view', 'store.manage']);
  return jsonb_build_object(
    'purchases_30d', (select count(*) from public.coin_ledger where kind = 'purchase' and created_at > now() - interval '30 days'),
    'coins_spent_30d', (select coalesce(-sum(amount), 0) from public.coin_ledger where kind = 'purchase' and created_at > now() - interval '30 days'),
    'buyers_30d', (select count(distinct user_id) from public.coin_ledger where kind = 'purchase' and created_at > now() - interval '30 days'),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('at', l.created_at, 'user', console.user_card(l.user_id), 'item', l.item_id, 'coins', -l.amount) order by l.id desc)
                          from (select * from public.coin_ledger where kind = 'purchase' order by id desc limit 30) l), '[]'::jsonb));
end;
$$;

/* ------------------------------------------------------------------ */
/* API : Reports                                                        */
/* ------------------------------------------------------------------ */

create or replace function console.api_reports_list(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_status text := nullif(p ->> 'status', '');
  v_category text := nullif(p ->> 'category', '');
  v_target uuid := nullif(p ->> 'target', '')::uuid;
begin
  perform console.need('reports.view');
  return jsonb_build_object(
    'counts', (select jsonb_object_agg(status, n) from (select status, count(*) as n from public.user_reports group by status) x),
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'id', r.id, 'created_at', r.created_at, 'updated_at', r.updated_at, 'category', r.category, 'context', r.context,
        'status', r.status, 'priority', r.priority, 'has_evidence', r.has_evidence, 'assigned', r.assigned_email,
        'reporter', console.user_card(r.reporter), 'target', console.user_card(r.target),
        'target_reports', (select count(*) from public.user_reports x where x.target = r.target)) order by r.created_at desc)
      from (select * from public.user_reports x
             where (v_status is null or (v_status = 'pending' and x.status in ('open', 'in_review')) or x.status = v_status)
               and (v_category is null or x.category = v_category)
               and (v_target is null or x.target = v_target)
             order by x.created_at desc limit 300) r), '[]'::jsonb));
end;
$$;

-- Fiche : description écrite par le joueur qui signale, historique des
-- décisions. Les messages joints ne sont PAS renvoyés ici (voir
-- api_report_evidence).
create or replace function console.api_report_detail(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  r public.user_reports;
begin
  perform console.need('reports.view');
  select * into r from public.user_reports where id = (p ->> 'id')::uuid;
  if r.id is null then raise exception 'not_found'; end if;
  return jsonb_build_object(
    'report', to_jsonb(r) - 'reporter' - 'target' || jsonb_build_object(
                'reporter', console.user_card(r.reporter), 'target', console.user_card(r.target),
                'evidence_count', (select jsonb_array_length(e.items) from public.report_evidence e where e.report_id = r.id),
                'evidence_expires_at', (select e.expires_at from public.report_evidence e where e.report_id = r.id)),
    'target_state', console.account_state(r.target),
    'target_sanctions', coalesce((select jsonb_agg(jsonb_build_object('kind', s.kind, 'created_at', s.created_at, 'ends_at', s.ends_at,
                                                                       'lifted_at', s.lifted_at, 'reason', s.reason) order by s.created_at desc)
                                    from console.account_sanctions s where s.user_id = r.target), '[]'::jsonb),
    'other_reports', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'category', x.category, 'status', x.status, 'created_at', x.created_at) order by x.created_at desc)
                                 from public.user_reports x where x.target = r.target and x.id <> r.id), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(jsonb_build_object('at', a.at, 'action', a.action, 'actor', a.actor_email, 'reason', a.reason, 'details', a.details) order by a.id)
                           from console.audit_log a where a.target_type = 'report' and a.target_id = r.id::text), '[]'::jsonb));
end;
$$;

create or replace function console.api_report_update(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r public.user_reports;
  v_status text := coalesce(nullif(p ->> 'status', ''), null);
  v_priority text := nullif(p ->> 'priority', '');
  note text := nullif(btrim(coalesce(p ->> 'note', '')), '');
begin
  perform console.need('reports.manage');
  select * into r from public.user_reports where id = (p ->> 'id')::uuid for update;
  if r.id is null then raise exception 'not_found'; end if;
  if v_status in ('resolved', 'dismissed') and note is null then raise exception 'reason_required'; end if;
  update public.user_reports set
    status = coalesce(v_status, status),
    priority = coalesce(v_priority, priority),
    assigned_to = case when coalesce((p ->> 'assign_me')::boolean, false) then console.actor() else assigned_to end,
    assigned_email = case when coalesce((p ->> 'assign_me')::boolean, false) then current_setting('console.actor_email', true) else assigned_email end,
    resolution = coalesce(note, resolution),
    updated_at = now()
   where id = r.id;
  perform console.audit('report.update', 'report', r.id::text, note,
                        jsonb_build_object('status_before', r.status, 'status', coalesce(v_status, r.status),
                                           'priority', coalesce(v_priority, r.priority),
                                           'assigned', coalesce((p ->> 'assign_me')::boolean, false)));
  return jsonb_build_object('ok', true);
end;
$$;

-- Accès exceptionnel aux messages joints PAR LE JOUEUR QUI SIGNALE (copie
-- figée, 10 au plus) : permission dédiée, justification obligatoire,
-- signalement en cours de traitement, chaque consultation dans l'audit.
create or replace function console.api_report_evidence(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r public.user_reports;
  e public.report_evidence;
  why text;
begin
  perform console.need('reports.evidence');
  why := console.reason(jsonb_build_object('reason', p ->> 'justification'));
  if char_length(why) < 15 then raise exception 'justification_too_short'; end if;
  select * into r from public.user_reports where id = (p ->> 'id')::uuid;
  if r.id is null then raise exception 'not_found'; end if;
  if r.status not in ('open', 'in_review') then raise exception 'report_closed'; end if;
  select * into e from public.report_evidence where report_id = r.id and expires_at > now();
  if e.report_id is null then raise exception 'no_evidence'; end if;
  update public.user_reports set status = 'in_review', updated_at = now(),
         assigned_to = coalesce(assigned_to, console.actor()),
         assigned_email = coalesce(assigned_email, current_setting('console.actor_email', true))
   where id = r.id;
  perform console.audit('report.evidence_viewed', 'report', r.id::text, why,
                        jsonb_build_object('messages', jsonb_array_length(e.items), 'target', r.target));
  return jsonb_build_object('items', e.items, 'expires_at', e.expires_at);
end;
$$;

/* ------------------------------------------------------------------ */
/* API : Logs                                                           */
/* ------------------------------------------------------------------ */

create or replace function console.logs_query(p jsonb, lim integer)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_q text := nullif(btrim(coalesce(p ->> 'q', '')), '');
  levels text[] := case when jsonb_typeof(p -> 'levels') = 'array' and jsonb_array_length(p -> 'levels') > 0
                        then array(select jsonb_array_elements_text(p -> 'levels')) end;
  services text[] := case when jsonb_typeof(p -> 'services') = 'array' and jsonb_array_length(p -> 'services') > 0
                          then array(select jsonb_array_elements_text(p -> 'services')) end;
  v_from timestamptz := nullif(p ->> 'from', '')::timestamptz;
  v_to timestamptz := nullif(p ->> 'to', '')::timestamptz;
  before_id bigint := nullif(p ->> 'before', '')::bigint;
begin
  return coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'at', l.at, 'level', l.level, 'service', l.service, 'event', l.event,
                                                       'message', l.message, 'request_id', l.request_id, 'user_id', l.user_id, 'meta', l.meta)
                                    order by l.id desc)
    from (select * from console.service_logs x
           where (levels is null or x.level = any (levels))
             and (services is null or x.service = any (services))
             and (v_from is null or x.at >= v_from) and (v_to is null or x.at < v_to)
             and (before_id is null or x.id < before_id)
             and (v_q is null or x.message ilike '%' || v_q || '%' or x.event ilike '%' || v_q || '%' or x.request_id = v_q)
           order by x.id desc limit lim) l), '[]'::jsonb);
end;
$$;

create or replace function console.api_logs_search(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform console.need('logs.view');
  return jsonb_build_object(
    'rows', console.logs_query(p, least(greatest(coalesce((p ->> 'limit')::integer, 100), 1), 500)),
    'services', coalesce((select jsonb_agg(service order by service) from (select distinct service from console.service_logs) x), '[]'::jsonb),
    'counts_24h', coalesce((select jsonb_object_agg(level, n) from (select level, count(*) as n from console.service_logs
                                                                    where at > now() - interval '24 hours' group by level) x), '{}'::jsonb));
end;
$$;

create or replace function console.api_logs_export(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  rows jsonb;
begin
  perform console.need('logs.export');
  rows := console.logs_query(p, 5000);
  perform console.audit('logs.export', 'logs', null, null, jsonb_build_object('filters', p - 'reason', 'rows', jsonb_array_length(rows)));
  return rows;
end;
$$;

/* ------------------------------------------------------------------ */
/* API : Monitoring                                                     */
/* ------------------------------------------------------------------ */

create or replace function console.api_db_health(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  t0 timestamptz := clock_timestamp();
  probe bigint;
begin
  perform console.need('monitoring.view');
  select count(*) into probe from public.profiles;
  return jsonb_build_object(
    'query_ms', round(extract(epoch from clock_timestamp() - t0) * 1000, 2),
    'database_bytes', pg_database_size(current_database()),
    'connections', (select count(*) from pg_stat_activity),
    'server_version', current_setting('server_version'),
    'tables', coalesce((select jsonb_agg(jsonb_build_object('table', relname, 'rows', n_live_tup) order by n_live_tup desc)
                          from pg_stat_user_tables where schemaname in ('public', 'console')), '[]'::jsonb),
    'storage', coalesce((select jsonb_agg(jsonb_build_object('bucket', bucket, 'files', files, 'bytes', bytes)) from console.storage_usage()), '[]'::jsonb),
    'alerts', console.alerts());
end;
$$;

-- Résultats des sondes d'admin-api (Auth, REST, Storage, Realtime,
-- fonctions Edge, base) : gardés pour l'historique, une série par minute
-- au plus.
create or replace function console.api_health_record(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  c jsonb;
begin
  perform console.need('monitoring.view');
  if exists (select 1 from console.health_checks where at > now() - interval '55 seconds') then
    return jsonb_build_object('recorded', false);
  end if;
  for c in select * from jsonb_array_elements(coalesce(p -> 'checks', '[]'::jsonb)) loop
    insert into console.health_checks (service, ok, latency_ms, detail)
    values (left(c ->> 'service', 40), coalesce((c ->> 'ok')::boolean, false), (c ->> 'latency_ms')::integer, console.scrub_text(left(c ->> 'detail', 300)));
    if not coalesce((c ->> 'ok')::boolean, false) then
      perform console.write_log('monitoring', 'error', 'health_check_failed', 'Service indisponible : ' || (c ->> 'service'), null, null,
                                jsonb_build_object('service', c ->> 'service', 'detail', c ->> 'detail'));
    end if;
  end loop;
  return jsonb_build_object('recorded', true);
end;
$$;

create or replace function console.api_health_history(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  hours integer := least(greatest(coalesce((p ->> 'hours')::integer, 24), 1), 720);
begin
  perform console.need('monitoring.view');
  return coalesce((select jsonb_object_agg(service, pts) from (
      select service, jsonb_agg(jsonb_build_array(at, ok, latency_ms) order by at) as pts
        from console.health_checks where at > now() - make_interval(hours => hours) group by service) x), '{}'::jsonb);
end;
$$;

/* ------------------------------------------------------------------ */
/* API : Audit                                                          */
/* ------------------------------------------------------------------ */

create or replace function console.api_audit_search(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_q text := nullif(btrim(coalesce(p ->> 'q', '')), '');
  v_action text := nullif(p ->> 'action', '');
  v_actor text := nullif(p ->> 'actor', '');
  v_target text := nullif(p ->> 'target', '');
  v_from timestamptz := nullif(p ->> 'from', '')::timestamptz;
  v_to timestamptz := nullif(p ->> 'to', '')::timestamptz;
  before_id bigint := nullif(p ->> 'before', '')::bigint;
begin
  perform console.need('audit.view');
  return jsonb_build_object(
    'rows', coalesce((select jsonb_agg(to_jsonb(a) || jsonb_build_object(
                         'target_user', case when a.target_type = 'user' then console.user_card(a.target_id::uuid) end) order by a.id desc)
      from (select * from console.audit_log x
             where (v_action is null or x.action like v_action || '%')
               and (v_actor is null or x.actor_email::text ilike v_actor || '%')
               and (v_target is null or x.target_id = v_target)
               and (v_from is null or x.at >= v_from) and (v_to is null or x.at < v_to)
               and (before_id is null or x.id < before_id)
               and (v_q is null or x.reason ilike '%' || v_q || '%' or x.action ilike '%' || v_q || '%' or x.details::text ilike '%' || v_q || '%')
             order by x.id desc limit least(greatest(coalesce((p ->> 'limit')::integer, 100), 1), 500)) a), '[]'::jsonb),
    'actions', coalesce((select jsonb_agg(action order by action) from (select distinct action from console.audit_log) x), '[]'::jsonb));
end;
$$;

-- Recalcule la chaîne d'empreintes : toute ligne modifiée ou supprimée
-- (hors console, par le propriétaire de la base) est détectée.
create or replace function console.api_audit_verify(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  a record;
  prev text := repeat('0', 64);
  n bigint := 0;
  payload text;
begin
  perform console.need('audit.view');
  for a in select * from console.audit_log order by id loop
    payload := concat_ws('|', prev, to_char(a.at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'), a.actor_id, a.actor_email,
                         a.action, a.target_type, a.target_id, a.reason, a.details::text, a.ip);
    if a.prev_hash <> prev or a.hash <> encode(sha256(convert_to(payload, 'UTF8')), 'hex') then
      return jsonb_build_object('ok', false, 'broken_at', a.id, 'checked', n);
    end if;
    prev := a.hash;
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'checked', n);
end;
$$;

/* ------------------------------------------------------------------ */
/* API : Settings (fonctionnalités, maintenance, annonces, événements)  */
/* ------------------------------------------------------------------ */

create or replace function console.api_settings_get(p jsonb)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform console.need('settings.view');
  return jsonb_build_object(
    'config', coalesce((select jsonb_object_agg(key, jsonb_build_object('value', value, 'updated_at', updated_at, 'updated_by', updated_by))
                          from public.platform_config), '{}'::jsonb),
    'announcements', coalesce((select jsonb_agg(to_jsonb(a) order by a.starts_at desc) from public.announcements a), '[]'::jsonb),
    'campaigns', coalesce((select jsonb_agg(to_jsonb(c) || jsonb_build_object(
                    'claimed', (select count(*) from public.coin_ledger l where l.source = c.kind || ':' || c.id)) order by c.starts_at desc)
                  from public.reward_campaigns c), '[]'::jsonb),
    'challenges', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'difficulty', d.difficulty, 'xp', d.xp,
                                                                 'coins', d.coins, 'active', d.active) order by d.difficulty, d.id)
                              from public.challenge_definitions d), '[]'::jsonb),
    'versions', coalesce((select jsonb_agg(jsonb_build_object('version', coalesce(app_version, 'inconnue'), 'users', n,
                                                               'active_7d', a7) order by app_version desc nulls last)
                            from (select app_version, count(*) as n, count(*) filter (where updated_at > now() - interval '7 days') as a7
                                    from console.client_info group by app_version) x), '[]'::jsonb));
end;
$$;

create or replace function console.api_settings_save(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  k text := p ->> 'key';
  v jsonb := p -> 'value';
  before jsonb;
  why text := console.reason(p);
begin
  perform console.need('settings.manage');
  if k not in ('features', 'maintenance', 'versions') or jsonb_typeof(v) <> 'object' then raise exception 'invalid_setting'; end if;
  if k = 'features' and exists (select 1 from jsonb_each(v) e where jsonb_typeof(e.value) <> 'boolean') then raise exception 'invalid_setting'; end if;
  if k = 'maintenance' then
    if jsonb_typeof(v -> 'active') <> 'boolean' or char_length(coalesce(v ->> 'message', '')) > 500 then raise exception 'invalid_setting'; end if;
    perform nullif(v ->> 'starts_at', '')::timestamptz, nullif(v ->> 'ends_at', '')::timestamptz;
  end if;
  if k = 'versions' and ((v ->> 'minimum') !~ '^[0-9]+\.[0-9]+\.[0-9]+$' and v ->> 'minimum' is not null
                         or (v ->> 'recommended') !~ '^[0-9]+\.[0-9]+\.[0-9]+$' and v ->> 'recommended' is not null) then
    raise exception 'invalid_setting';
  end if;
  select value into before from public.platform_config where key = k;
  insert into public.platform_config (key, value, updated_at, updated_by) values (k, v, now(), current_setting('console.actor_email', true))
  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by;
  perform console.audit('settings.' || k, 'config', k, why, jsonb_build_object('before', before, 'after', v));
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function console.api_announcement_save(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  t jsonb := p -> 'announcement';
  aid uuid := nullif(t ->> 'id', '')::uuid;
begin
  perform console.need('settings.manage');
  if aid is null then
    insert into public.announcements (title, body, level, starts_at, ends_at, active, created_by)
    values (btrim(t ->> 'title'), btrim(t ->> 'body'), coalesce(t ->> 'level', 'info'),
            coalesce(nullif(t ->> 'starts_at', '')::timestamptz, now()), nullif(t ->> 'ends_at', '')::timestamptz,
            coalesce((t ->> 'active')::boolean, true), current_setting('console.actor_email', true))
    returning id into aid;
  else
    update public.announcements set title = btrim(t ->> 'title'), body = btrim(t ->> 'body'), level = coalesce(t ->> 'level', 'info'),
           starts_at = coalesce(nullif(t ->> 'starts_at', '')::timestamptz, starts_at), ends_at = nullif(t ->> 'ends_at', '')::timestamptz,
           active = coalesce((t ->> 'active')::boolean, true)
     where id = aid;
    if not found then raise exception 'not_found'; end if;
  end if;
  perform console.audit('announcement.save', 'announcement', aid::text, nullif(btrim(coalesce(p ->> 'reason', '')), ''), t);
  return jsonb_build_object('id', aid);
exception when check_violation or not_null_violation or invalid_text_representation then
  raise exception 'invalid_announcement' using detail = sqlerrm;
end;
$$;

create or replace function console.api_announcement_delete(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  a public.announcements;
begin
  perform console.need('settings.manage');
  delete from public.announcements where id = (p ->> 'id')::uuid returning * into a;
  if a.id is null then raise exception 'not_found'; end if;
  perform console.audit('announcement.delete', 'announcement', a.id::text, nullif(btrim(coalesce(p ->> 'reason', '')), ''), to_jsonb(a));
  return jsonb_build_object('ok', true);
end;
$$;

-- Événements communautaires (table `reward_campaigns` existante).
create or replace function console.api_campaign_save(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  t jsonb := p -> 'campaign';
  before jsonb;
begin
  perform console.need('settings.manage');
  select to_jsonb(c) into before from public.reward_campaigns c where c.id = t ->> 'id';
  insert into public.reward_campaigns (id, kind, name, description, icon, coins, metric, threshold, unit, community_target,
                                       reward_item, collection, starts_at, ends_at, sort, active)
  values (t ->> 'id', t ->> 'kind', btrim(t ->> 'name'), btrim(t ->> 'description'), coalesce(t ->> 'icon', 'calendar'),
          (t ->> 'coins')::integer, nullif(t ->> 'metric', ''), coalesce((t ->> 'threshold')::integer, 1), coalesce(t ->> 'unit', 'count'),
          nullif(t ->> 'community_target', '')::bigint, nullif(t ->> 'reward_item', ''), nullif(t ->> 'collection', ''),
          (t ->> 'starts_at')::timestamptz, (t ->> 'ends_at')::timestamptz, coalesce((t ->> 'sort')::integer, 0),
          coalesce((t ->> 'active')::boolean, true))
  on conflict (id) do update set kind = excluded.kind, name = excluded.name, description = excluded.description, icon = excluded.icon,
    coins = excluded.coins, metric = excluded.metric, threshold = excluded.threshold, unit = excluded.unit,
    community_target = excluded.community_target, reward_item = excluded.reward_item, collection = excluded.collection,
    starts_at = excluded.starts_at, ends_at = excluded.ends_at, sort = excluded.sort, active = excluded.active;
  perform console.audit(case when before is null then 'campaign.create' else 'campaign.update' end, 'campaign', t ->> 'id',
                        nullif(btrim(coalesce(p ->> 'reason', '')), ''), jsonb_build_object('before', before, 'after', t));
  return jsonb_build_object('ok', true);
exception when check_violation or not_null_violation or invalid_text_representation or foreign_key_violation then
  raise exception 'invalid_campaign' using detail = sqlerrm;
end;
$$;

create or replace function console.api_challenge_toggle(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  perform console.need('settings.manage');
  update public.challenge_definitions set active = coalesce((p ->> 'active')::boolean, false) where id = p ->> 'id';
  if not found then raise exception 'not_found'; end if;
  perform console.audit('challenge.toggle', 'challenge', p ->> 'id', nullif(btrim(coalesce(p ->> 'reason', '')), ''),
                        jsonb_build_object('active', (p ->> 'active')::boolean));
  return jsonb_build_object('ok', true);
end;
$$;

/* ------------------------------------------------------------------ */
/* Propriété des fonctions et privilèges                               */
/* ------------------------------------------------------------------ */

-- Fonctions de la console : propriété de gh_console_api (elles s'exécutent
-- avec ses seuls privilèges, ci-dessous).
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'console'
       and (p.proname like 'api\_%' or p.proname in (
         'call', 'has', 'need', 'need_any', 'actor', 'reason', 'audit', 'user_card', 'online_cutoff', 'alerts', 'housekeep',
         'mask_email', 'account_state', 'can_assign', 'coin_admin_entry', 'refresh_progress', 'item_perm', 'logs_query',
         'auth_lookup', 'auth_password_result', 'auth_pending', 'auth_set_password', 'auth_enroll_begin',
         'auth_mfa_result', 'auth_logout'))
  loop
    execute format('alter function %s owner to gh_console_api', f.sig);
  end loop;
end;
$$;

-- Rien n'est exécutable par défaut dans le schéma `console`.
revoke all on all functions in schema console from public;
alter default privileges in schema console revoke execute on functions from public;
grant execute on all functions in schema console to gh_console_api;
revoke execute on function console.bootstrap_super_admin(text, text, text) from gh_console_api;

-- gh_console (admin-api) : point d'entrée, étapes de connexion, journal.
grant execute on function
  console.call(text, text, jsonb, text, text),
  console.auth_lookup(text, text),
  console.auth_password_result(text, uuid, boolean, text, text, text),
  console.auth_pending(text),
  console.auth_set_password(text, text),
  console.auth_enroll_begin(text, text),
  console.auth_mfa_result(text, boolean, bigint),
  console.auth_logout(text),
  console.write_log(text, text, text, text, text, uuid, jsonb)
to gh_console;

-- Tables de la console.
grant select, insert, update, delete on all tables in schema console to gh_console_api;
revoke update, delete, truncate on console.audit_log from gh_console_api;

-- Fonctions du Hub utilisées par la console.
grant execute on function
  public.xp_total(uuid), public.level_of(bigint), public.trophy_coins(text), public.ensure_wallet(uuid),
  public.grant_xp(uuid, text, integer, text, text), public.grant_coins(uuid, text, integer, text, text),
  public.on_sale(public.cosmetic_items), public.loadout_json(uuid)
to gh_console_api;

-- Tables du Hub : lecture (métadonnées) et écritures administratives.
grant select on
  public.profiles, public.presence, public.friendships,
  public.trophy_definitions, public.challenge_definitions, public.challenge_progress, public.cosmetic_items,
  public.cosmetic_collections, public.player_trophies, public.xp_ledger, public.player_cosmetics, public.cosmetic_loadout,
  public.trophy_settings, public.player_progress, public.hub_discoveries, public.game_launches, public.trophy_library,
  public.coin_wallets, public.coin_ledger, public.reward_campaigns, public.platform_config, public.announcements,
  public.user_reports, public.report_evidence
to gh_console_api;

-- Messagerie : MÉTADONNÉES SEULEMENT. Ni `body`, ni `system`, ni `gif`, ni
-- `sticker`, ni `reply_to` ; ni le nom ni l'image des groupes ; ni le chemin
-- des pièces jointes ; aucune table de contenu (messages, réactions,
-- invitations, préférences) ; aucun accès à `storage.objects` (le volume
-- par bucket passe par console.storage_usage, sans noms de fichiers).
grant select (id, kind, created_by, created_at, last_activity_at) on public.conversations to gh_console_api;
grant select (conversation_id, user_id, role, joined_at) on public.conversation_members to gh_console_api;
grant select (id, conversation_id, sender, kind, created_at, attachment_count) on public.chat_messages to gh_console_api;
grant select (id, message_id, conversation_id, mime, bytes, uploaded_by, created_at) on public.message_attachments to gh_console_api;
grant select (user_id, updated_at) on public.wrapped_reports to gh_console_api;
grant select (user_id) on public.privacy_settings, public.onboarding to gh_console_api;

grant update (avatar_path, banner_path, bio) on public.profiles to gh_console_api;
grant update (last_seen) on public.presence to gh_console_api;
grant insert, update on public.trophy_definitions, public.cosmetic_collections, public.reward_campaigns to gh_console_api;
grant insert, update, delete on public.cosmetic_items to gh_console_api;
grant update (active) on public.challenge_definitions to gh_console_api;
grant insert, delete on public.player_trophies, public.player_cosmetics to gh_console_api;
grant delete on public.xp_ledger to gh_console_api;
grant update on public.cosmetic_loadout, public.trophy_settings to gh_console_api;
grant insert, update on public.player_progress, public.coin_wallets, public.platform_config to gh_console_api;
grant insert on public.coin_ledger to gh_console_api;
grant insert, update, delete on public.announcements to gh_console_api;
grant update on public.user_reports to gh_console_api;
grant delete on public.report_evidence to gh_console_api;
grant insert, delete on public.privacy_settings to gh_console_api;
grant delete on public.onboarding to gh_console_api;

-- Règles RLS : gh_console_api voit toutes les lignes des tables ci-dessus
-- (les privilèges de colonnes et d'opérations restent ceux accordés).
do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'presence', 'friendships', 'conversations', 'conversation_members', 'chat_messages', 'message_attachments',
    'trophy_definitions', 'challenge_definitions', 'challenge_progress', 'cosmetic_items', 'cosmetic_collections',
    'player_trophies', 'xp_ledger', 'player_cosmetics', 'cosmetic_loadout', 'trophy_settings', 'player_progress',
    'hub_discoveries', 'game_launches', 'trophy_library', 'coin_wallets', 'coin_ledger', 'reward_campaigns',
    'wrapped_reports', 'privacy_settings', 'onboarding', 'platform_config', 'announcements', 'user_reports', 'report_evidence'
  ] loop
    execute format('drop policy if exists "console : administration" on public.%I', t);
    execute format('create policy "console : administration" on public.%I for all to gh_console_api using (true) with check (true)', t);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Interrupteurs de fonctionnalités appliqués côté serveur : une fonctionnalité
-- coupée depuis la console refuse les écritures, quel que soit le client.
-- ---------------------------------------------------------------------------
create or replace function public.feature_enabled(name text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select (c.value ->> name)::boolean from public.platform_config c where c.key = 'features'), true);
$$;
revoke all on function public.feature_enabled(text) from public;
grant execute on function public.feature_enabled(text) to anon, authenticated;

create or replace function console.feature_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- Les corrections faites depuis la console ne sont jamais bloquées.
  if current_user = 'gh_console_api' then return new; end if;
  if tg_argv[0] = 'store' and new.kind <> 'purchase' then return new; end if;
  if tg_argv[0] = 'messaging' and new.kind = 'system' then return new; end if;
  if tg_argv[0] = 'groups' and new.kind <> 'group' then return new; end if;
  if not public.feature_enabled(tg_argv[0]) then raise exception 'feature_disabled'; end if;
  return new;
end;
$$;
revoke all on function console.feature_guard() from public;

drop trigger if exists console_feature_store on public.coin_ledger;
create trigger console_feature_store before insert on public.coin_ledger
  for each row execute function console.feature_guard('store');
drop trigger if exists console_feature_messaging on public.chat_messages;
create trigger console_feature_messaging before insert on public.chat_messages
  for each row execute function console.feature_guard('messaging');
drop trigger if exists console_feature_groups on public.conversations;
create trigger console_feature_groups before insert on public.conversations
  for each row execute function console.feature_guard('groups');
