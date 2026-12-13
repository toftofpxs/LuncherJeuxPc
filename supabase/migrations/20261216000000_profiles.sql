-- Gaming Hub : profil joueur complet (étape « Profil »). À exécuter après
-- 20261215000000_activity.sql.
--
-- - Présentation publique : bannière, description, couleur d'accent.
-- - Bibliothèque publiée par le launcher (jeux détectés, temps de jeu et
--   succès quand la plateforme les fournit) : rien n'est saisi à la main,
--   rien n'est calculé côté serveur à partir de suppositions. Visibilité
--   choisie par le joueur : tout le monde, amis (par défaut) ou soi seul.
--   En « soi seul », le launcher n'envoie rien et efface ce qui a été publié.

alter table public.profiles
  add column bio          text not null default '' check (char_length(bio) <= 300),
  -- Dans le bucket « avatars », dossier du joueur (« <id>/banner-… »).
  add column banner_path  text check (banner_path is null or (length(banner_path) < 200 and banner_path like id::text || '/%')),
  add column accent_color text check (accent_color is null or accent_color ~ '^#[0-9a-fA-F]{6}$'),
  add column library_visibility text not null default 'friends'
              check (library_visibility in ('public', 'friends', 'private'));

-- Bibliothèque, statistiques et nombre d'amis visibles par `viewer` ?
create or replace function public.can_view_library(owner uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and (
    auth.uid() = owner
    or exists (
      select 1 from public.profiles p
       where p.id = owner
         and (p.library_visibility = 'public'
              or (p.library_visibility = 'friends' and public.are_friends(auth.uid(), owner)))
    )
  );
$$;
revoke all on function public.can_view_library(uuid) from public, anon;
grant execute on function public.can_view_library(uuid) to authenticated;

/* ------------------------------------------------------------------ */
/* Bibliothèque publiée                                                */
/* ------------------------------------------------------------------ */

create table public.library_games (
  user_id      uuid not null references public.profiles (id) on delete cascade,
  -- « <plateforme>:<identifiant> », stable d'une publication à l'autre.
  game_key     text not null check (char_length(game_key) between 3 and 140),
  title        text not null check (char_length(title) between 1 and 120),
  platform     text not null check (platform in ('steam', 'epic', 'ubisoft', 'ea', 'xbox', 'rockstar', 'other', 'custom')),
  -- Visuel distant seulement (les images locales ne servent à personne d'autre).
  cover_url    text check (cover_url is null or (cover_url like 'https://%' and char_length(cover_url) < 500)),
  -- Nul : temps de jeu inconnu (la plateforme ne le fournit pas).
  playtime_minutes integer check (playtime_minutes is null or playtime_minutes between 0 and 10000000),
  last_played  timestamptz,
  achievements_unlocked integer,
  achievements_total    integer,
  primary key (user_id, game_key),
  check ((achievements_total is null and achievements_unlocked is null)
         or (achievements_total between 1 and 100000 and achievements_unlocked between 0 and achievements_total))
);

-- Derniers succès débloqués (30 au plus par joueur).
create table public.library_achievements (
  user_id     uuid not null references public.profiles (id) on delete cascade,
  game_key    text not null,
  name        text not null check (char_length(name) between 1 and 200),
  icon_url    text check (icon_url is null or (icon_url like 'https://%' and char_length(icon_url) < 500)),
  unlocked_at timestamptz not null,
  primary key (user_id, game_key, name),
  foreign key (user_id, game_key) references public.library_games (user_id, game_key) on delete cascade
);

-- Date de la dernière publication (absente : jamais publié).
create table public.library_published (
  user_id      uuid primary key references public.profiles (id) on delete cascade,
  published_at timestamptz not null default now()
);

alter table public.library_games enable row level security;
alter table public.library_achievements enable row level security;
alter table public.library_published enable row level security;
revoke all on public.library_games, public.library_achievements, public.library_published from anon, authenticated;
grant select on public.library_games, public.library_achievements, public.library_published to authenticated;
create policy "bibliothèque selon la visibilité choisie" on public.library_games
  for select to authenticated using (public.can_view_library(user_id));
create policy "succès selon la visibilité choisie" on public.library_achievements
  for select to authenticated using (public.can_view_library(user_id));
create policy "publication selon la visibilité choisie" on public.library_published
  for select to authenticated using (public.can_view_library(user_id));

/* ------------------------------------------------------------------ */
/* Fonctions                                                           */
/* ------------------------------------------------------------------ */

-- Présentation du profil (le pseudo et l'avatar restent dans update_profile).
create or replace function public.update_profile_details(
  new_bio text, new_banner_path text, new_accent_color text, new_visibility text
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if char_length(coalesce(new_bio, '')) > 300 then raise exception 'bio_too_long'; end if;
  if new_banner_path is not null and new_banner_path not like auth.uid()::text || '/%' then
    raise exception 'invalid_banner';
  end if;
  if new_accent_color is not null and new_accent_color !~ '^#[0-9a-fA-F]{6}$' then raise exception 'invalid_color'; end if;
  if new_visibility not in ('public', 'friends', 'private') then raise exception 'invalid_visibility'; end if;
  update public.profiles
     set bio = btrim(coalesce(new_bio, '')), banner_path = new_banner_path,
         accent_color = new_accent_color, library_visibility = new_visibility
   where id = auth.uid();
  if new_visibility = 'private' then
    delete from public.library_games where user_id = auth.uid();
    delete from public.library_published where user_id = auth.uid();
  end if;
end;
$$;

-- Remplace la bibliothèque publiée. `games` : [{ key, title, platform,
-- cover_url, playtime_minutes, last_played, unlocked, total }] (2000 au
-- plus) ; `achievements` : [{ key, name, icon_url, unlocked_at }] (30 au
-- plus, jeux de la liste seulement).
create or replace function public.publish_library(games jsonb, achievements jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if jsonb_typeof(games) <> 'array' or jsonb_array_length(games) > 2000 then raise exception 'too_many_games'; end if;
  if jsonb_typeof(achievements) <> 'array' or jsonb_array_length(achievements) > 30 then raise exception 'too_many_achievements'; end if;
  if (select library_visibility from public.profiles where id = me) = 'private' then
    raise exception 'library_private';
  end if;
  -- Une publication par minute au plus.
  if exists (select 1 from public.library_published where user_id = me and published_at > now() - interval '1 minute') then
    raise exception 'too_fast';
  end if;

  delete from public.library_games where user_id = me;
  insert into public.library_games
    (user_id, game_key, title, platform, cover_url, playtime_minutes, last_played, achievements_unlocked, achievements_total)
  select me, g.key, btrim(g.title), g.platform, g.cover_url, g.playtime_minutes, g.last_played, g.unlocked, g.total
    from jsonb_to_recordset(games) as g(
      key text, title text, platform text, cover_url text, playtime_minutes integer,
      last_played timestamptz, unlocked integer, total integer
    )
  on conflict (user_id, game_key) do nothing;

  insert into public.library_achievements (user_id, game_key, name, icon_url, unlocked_at)
  select me, a.key, a.name, a.icon_url, a.unlocked_at
    from jsonb_to_recordset(achievements) as a(key text, name text, icon_url text, unlocked_at timestamptz)
   where exists (select 1 from public.library_games lg where lg.user_id = me and lg.game_key = a.key)
     and a.unlocked_at <= now() + interval '1 day'
  on conflict do nothing;

  insert into public.library_published (user_id, published_at) values (me, now())
  on conflict (user_id) do update set published_at = now();
end;
$$;

-- Fiche d'un joueur. Toujours : identité publique et relation. Amis et
-- soi : statut et jeu en cours (Invisible : hors ligne, sans jeu). Selon la
-- visibilité de sa bibliothèque : nombre d'amis, de jeux, temps de jeu
-- (si connu pour au moins un jeu) et succès.
create or replace function public.player_profile(target uuid)
returns table (
  id uuid, username text, hub_id text, avatar_path text, banner_path text, bio text, accent_color text,
  created_at timestamptz, library_visibility text, relation text, request_id uuid,
  status text, activity_game text, activity_platform text, activity_started timestamptz,
  can_view_library boolean, friends_count integer, games_count integer, playtime_minutes bigint,
  achievements_unlocked bigint, achievements_total bigint, published_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  me uuid := auth.uid();
  is_self boolean := me = target;
  friend boolean;
  library boolean;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  friend := public.are_friends(me, target);
  library := public.can_view_library(target);
  return query
    select p.id, p.username::text, p.hub_id, p.avatar_path, p.banner_path, p.bio, p.accent_color,
           p.created_at, p.library_visibility,
           case
             when is_self then 'self'
             when friend then 'friend'
             when r.sender = me then 'sent'
             when r.receiver = me then 'received'
             else 'none'
           end,
           r.id,
           case when is_self or friend then coalesce(public.visible_status(pr), 'offline') end,
           case when (is_self or friend) and public.visible_status(pr) <> 'offline' then pr.activity_game end,
           case when (is_self or friend) and public.visible_status(pr) <> 'offline' then pr.activity_platform end,
           case when (is_self or friend) and public.visible_status(pr) <> 'offline' then pr.activity_started end,
           library,
           case when library then (select count(*)::integer from public.friendships f where target in (f.user_a, f.user_b)) end,
           case when library and lp.user_id is not null then (select count(*)::integer from public.library_games g where g.user_id = target) end,
           case when library then (select sum(g.playtime_minutes) from public.library_games g where g.user_id = target) end,
           case when library then (select sum(g.achievements_unlocked) from public.library_games g where g.user_id = target) end,
           case when library then (select sum(g.achievements_total) from public.library_games g where g.user_id = target) end,
           case when library then lp.published_at end
      from public.profiles p
      left join public.presence pr on pr.user_id = p.id
      left join public.library_published lp on lp.user_id = p.id
      left join public.friend_requests r
             on (r.sender = me and r.receiver = p.id) or (r.sender = p.id and r.receiver = me)
     where p.id = target
     limit 1;
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'update_profile_details(text, text, text, text)', 'publish_library(jsonb, jsonb)', 'player_profile(uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
end;
$$;
