-- Gaming Hub : activité des amis (jeu lancé) et « Rejoindre la partie »
-- (étape 3). À exécuter après 20261214000000_messages.sql.
--
-- - Le launcher publie le jeu en cours (`set_activity`), visible des seuls
--   amis, et jamais en mode invisible ou hors ligne.
-- - Rejoindre : uniquement par des mécanismes officiels. Pour Steam, la
--   fonction Edge `steam-presence` lit la présence publique du joueur avec
--   la Steam Web API (clé secrète côté serveur) et enregistre le salon ou le
--   serveur rejoignable dans `steam_join`. Les clients ne peuvent pas écrire
--   cette colonne : un bouton « Rejoindre » ne peut pas être inventé.

alter table public.presence
  add column activity_game        text check (activity_game is null or char_length(activity_game) between 1 and 120),
  add column activity_platform    text check (activity_platform is null or activity_platform in
                                    ('steam', 'epic', 'ubisoft', 'ea', 'xbox', 'rockstar', 'other', 'custom')),
  add column activity_platform_id text check (activity_platform_id is null or char_length(activity_platform_id) <= 120),
  add column activity_started     timestamptz,
  -- Écrit par la fonction Edge seulement : { appid, lobby, server, steam_id }.
  add column steam_join           jsonb,
  add column steam_join_at        timestamptz;

-- Compte Steam du joueur (SteamID64), lu sur son PC. Jamais lisible par
-- les clients (aucune règle de lecture) : seule la fonction Edge s'en sert.
create table public.steam_links (
  user_id   uuid primary key references public.profiles (id) on delete cascade,
  steam_id  text not null check (steam_id ~ '^7656119[0-9]{10}$'),
  linked_at timestamptz not null default now()
);
alter table public.steam_links enable row level security;
revoke all on public.steam_links from anon, authenticated;

/* ------------------------------------------------------------------ */
/* Fonctions                                                           */
/* ------------------------------------------------------------------ */

-- Jeu en cours (`game` nul : plus aucun). Un changement de jeu efface les
-- informations Steam de l'ancien.
create or replace function public.set_activity(game text, platform text, platform_id text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  current public.presence;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  select * into current from public.presence where user_id = auth.uid();
  if game is null or btrim(game) = '' then
    update public.presence
       set activity_game = null, activity_platform = null, activity_platform_id = null,
           activity_started = null, steam_join = null, steam_join_at = null
     where user_id = auth.uid();
    return;
  end if;
  if current.activity_game is not distinct from btrim(game)
     and current.activity_platform is not distinct from platform
     and current.activity_platform_id is not distinct from platform_id then
    return;
  end if;
  update public.presence
     set activity_game = btrim(game), activity_platform = platform, activity_platform_id = platform_id,
         activity_started = now(), steam_join = null, steam_join_at = null
   where user_id = auth.uid();
end;
$$;

create or replace function public.link_steam(steam_id text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if steam_id !~ '^7656119[0-9]{10}$' then raise exception 'invalid_steam_id'; end if;
  insert into public.steam_links (user_id, steam_id) values (auth.uid(), steam_id)
  on conflict (user_id) do update set steam_id = excluded.steam_id, linked_at = now();
  update public.presence set steam_join = null, steam_join_at = null where user_id = auth.uid();
end;
$$;

create or replace function public.unlink_steam()
returns void
language sql security definer set search_path = ''
as $$
  delete from public.steam_links where user_id = auth.uid();
  update public.presence set steam_join = null, steam_join_at = null where user_id = auth.uid();
$$;

-- Compte Steam lié (le sien seulement).
create or replace function public.my_steam_link()
returns text
language sql stable security definer set search_path = ''
as $$
  select steam_id from public.steam_links where user_id = auth.uid();
$$;

-- Hors ligne : plus d'activité non plus.
create or replace function public.go_offline()
returns void
language sql security definer set search_path = ''
as $$
  update public.presence
     set last_seen = null, activity_game = null, activity_platform = null, activity_platform_id = null,
         activity_started = null, steam_join = null, steam_join_at = null
   where user_id = auth.uid();
$$;

-- Amis, avec leur activité quand ils sont visibles. `steam_join` n'est
-- renvoyé que s'il est récent (3 min) et concerne bien le jeu en cours.
drop function if exists public.my_friends();
create function public.my_friends()
returns table (
  id uuid, username text, hub_id text, avatar_path text, status text, last_seen timestamptz, since timestamptz,
  activity_game text, activity_platform text, activity_platform_id text, activity_started timestamptz, steam_join jsonb
)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.username::text, p.hub_id, p.avatar_path,
         coalesce(public.visible_status(pr), 'offline'),
         case when pr.status = 'invisible' then null else pr.last_seen end,
         f.created_at,
         case when public.visible_status(pr) <> 'offline' then pr.activity_game end,
         case when public.visible_status(pr) <> 'offline' then pr.activity_platform end,
         case when public.visible_status(pr) <> 'offline' then pr.activity_platform_id end,
         case when public.visible_status(pr) <> 'offline' then pr.activity_started end,
         case
           when public.visible_status(pr) <> 'offline'
            and pr.activity_platform = 'steam'
            and pr.steam_join_at > now() - interval '3 minutes'
            and pr.steam_join ->> 'appid' = pr.activity_platform_id
           then pr.steam_join
         end
    from public.friendships f
    join public.profiles p on p.id = case when f.user_a = auth.uid() then f.user_b else f.user_a end
    left join public.presence pr on pr.user_id = p.id
   where auth.uid() in (f.user_a, f.user_b)
   order by lower(p.username::text);
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'set_activity(text, text, text)', 'link_steam(text)', 'unlink_steam()', 'my_steam_link()',
    'go_offline()', 'my_friends()'
  ] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
end;
$$;

/* ------------------------------------------------------------------ */
/* Présence vue par les amis                                           */
/* ------------------------------------------------------------------ */

-- Correctif de confidentialité : jusqu'ici, un ami pouvait lire la table
-- `presence` telle quelle, donc le dernier signe de vie d'un joueur en mode
-- invisible. Désormais, `presence` n'est lisible que par soi ; les amis
-- lisent `friend_presence`, qui ne contient que ce qu'ils ont le droit de
-- voir (hors ligne si invisible), et qui ne change que lorsque cette
-- version visible change (pas à chaque signe de vie) : le temps réel ne
-- prévient les amis que d'un vrai changement.
create table public.friend_presence (
  user_id           uuid primary key references public.profiles (id) on delete cascade,
  status            text not null default 'offline',
  activity_game     text,
  activity_platform text,
  activity_started  timestamptz,
  steam_joinable    boolean not null default false,
  updated_at        timestamptz not null default now()
);
alter table public.friend_presence enable row level security;
revoke all on public.friend_presence from anon, authenticated;
grant select on public.friend_presence to authenticated;
create policy "présence visible des amis" on public.friend_presence
  for select to authenticated
  using (public.are_friends((select auth.uid()), user_id));

create or replace function public.sync_friend_presence()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  visible text := case when new.status = 'invisible' or new.last_seen is null then 'offline' else new.status end;
  shown boolean := visible <> 'offline';
begin
  insert into public.friend_presence as fp
    (user_id, status, activity_game, activity_platform, activity_started, steam_joinable, updated_at)
  values (
    new.user_id, visible,
    case when shown then new.activity_game end,
    case when shown then new.activity_platform end,
    case when shown then new.activity_started end,
    shown and new.steam_join is not null,
    now()
  )
  on conflict (user_id) do update
    set status = excluded.status, activity_game = excluded.activity_game,
        activity_platform = excluded.activity_platform, activity_started = excluded.activity_started,
        steam_joinable = excluded.steam_joinable, updated_at = now()
    where (fp.status, fp.activity_game, fp.activity_platform, fp.activity_started, fp.steam_joinable)
          is distinct from
          (excluded.status, excluded.activity_game, excluded.activity_platform, excluded.activity_started, excluded.steam_joinable);
  return new;
end;
$$;
revoke all on function public.sync_friend_presence() from public, anon, authenticated;

create trigger presence_visible_to_friends
  after insert or update on public.presence
  for each row execute function public.sync_friend_presence();

-- État actuel recopié une fois.
update public.presence set status = status;

drop policy if exists "présence visible de soi et des amis" on public.presence;
create policy "présence visible de soi" on public.presence
  for select to authenticated
  using (user_id = (select auth.uid()));

alter publication supabase_realtime drop table public.presence;
alter publication supabase_realtime add table public.friend_presence;
