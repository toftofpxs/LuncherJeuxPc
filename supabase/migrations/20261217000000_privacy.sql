-- Gaming Hub : confidentialité détaillée, blocage, bibliothèque et succès
-- complets, sessions, jeux Steam confirmés par le compte, vitrine du profil.
-- À exécuter après 20261216000000_profiles.sql.
--
-- Toutes les règles sont appliquées ici, côté serveur : les tables de
-- bibliothèque, de succès et de sessions ne sont plus lisibles directement
-- par les clients ; elles passent par des fonctions qui masquent ce que le
-- joueur a choisi de ne pas montrer à celui qui demande.

/* ------------------------------------------------------------------ */
/* Réglages de confidentialité                                         */
/* ------------------------------------------------------------------ */

create table public.privacy_settings (
  user_id          uuid primary key references public.profiles (id) on delete cascade,
  -- Accès au profil (plafond de tous les champs de contenu ci-dessous).
  profile          text not null default 'public',
  avatar           text not null default 'public',  -- avatar et bannière
  bio              text not null default 'public',
  library          text not null default 'friends',
  playtime         text not null default 'friends',
  activity         text not null default 'friends', -- dernières parties, sessions récentes
  history          text not null default 'friends', -- historique complet des sessions
  achievements     text not null default 'friends',
  stats            text not null default 'friends',
  online_status    text not null default 'friends',
  current_game     text not null default 'friends',
  friend_requests  text not null default 'everyone',
  messages         text not null default 'friends',
  updated_at       timestamptz not null default now(),
  check (profile in ('public', 'friends', 'private')),
  check (avatar in ('public', 'friends', 'private')),
  check (bio in ('public', 'friends', 'private')),
  check (library in ('public', 'friends', 'private')),
  check (playtime in ('public', 'friends', 'private')),
  check (activity in ('public', 'friends', 'private')),
  check (history in ('public', 'friends', 'private')),
  check (achievements in ('public', 'friends', 'private')),
  check (stats in ('public', 'friends', 'private')),
  check (online_status in ('public', 'friends', 'private')),
  check (current_game in ('public', 'friends', 'private')),
  check (friend_requests in ('everyone', 'friends_of_friends', 'nobody')),
  check (messages in ('friends', 'nobody'))
);
alter table public.privacy_settings enable row level security;
revoke all on public.privacy_settings from anon, authenticated;

-- Joueurs existants : la visibilité de bibliothèque déjà choisie est reprise.
insert into public.privacy_settings (user_id, library, playtime, activity, history, achievements, stats)
select id, library_visibility, library_visibility, library_visibility, library_visibility, library_visibility, library_visibility
  from public.profiles
on conflict do nothing;

create or replace function public.create_privacy_settings()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.privacy_settings (user_id) values (new.id) on conflict do nothing;
  return new;
end;
$$;
revoke all on function public.create_privacy_settings() from public, anon, authenticated;
create trigger profiles_privacy_defaults
  after insert on public.profiles
  for each row execute function public.create_privacy_settings();

/* ------------------------------------------------------------------ */
/* Blocage                                                             */
/* ------------------------------------------------------------------ */

create table public.blocks (
  blocker    uuid not null references public.profiles (id) on delete cascade,
  blocked    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked),
  check (blocker <> blocked)
);
alter table public.blocks enable row level security;
revoke all on public.blocks from anon, authenticated;

-- Blocage dans un sens ou dans l'autre.
create or replace function public.is_blocked(a uuid, b uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.blocks
     where (blocker = a and blocked = b) or (blocker = b and blocked = a)
  );
$$;
revoke all on function public.is_blocked(uuid, uuid) from public, anon, authenticated;

/* ------------------------------------------------------------------ */
/* Qui voit quoi                                                       */
/* ------------------------------------------------------------------ */

-- `field` visible par l'appelant ? Soi : toujours. Joueur bloqué (dans un
-- sens ou dans l'autre) : jamais. Les champs de contenu sont plafonnés par
-- l'accès au profil ; statut et jeu en cours ont leur propre réglage.
create or replace function public.can_see(owner uuid, field text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  s public.privacy_settings;
  level text;
  rank integer;
begin
  if me is null or owner is null then return false; end if;
  if me = owner then return true; end if;
  if public.is_blocked(me, owner) then return false; end if;
  select * into s from public.privacy_settings where user_id = owner;
  if not found then return false; end if;
  level := case field
    when 'profile' then s.profile
    when 'avatar' then s.avatar
    when 'bio' then s.bio
    when 'library' then s.library
    when 'playtime' then s.playtime
    when 'activity' then s.activity
    when 'history' then s.history
    when 'achievements' then s.achievements
    when 'stats' then s.stats
    when 'online_status' then s.online_status
    when 'current_game' then s.current_game
  end;
  if level is null then return false; end if;
  rank := case level when 'public' then 0 when 'friends' then 1 else 2 end;
  if field not in ('profile', 'online_status', 'current_game') then
    rank := greatest(rank, case s.profile when 'public' then 0 when 'friends' then 1 else 2 end);
  end if;
  return rank = 0 or (rank = 1 and public.are_friends(me, owner));
end;
$$;
revoke all on function public.can_see(uuid, text) from public, anon;
grant execute on function public.can_see(uuid, text) to authenticated;

-- L'ancienne règle de la bibliothèque suit désormais les réglages détaillés.
create or replace function public.can_view_library(owner uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.can_see(owner, 'library');
$$;

create or replace function public.shown_avatar(owner uuid, path text)
returns text
language sql stable security definer set search_path = ''
as $$
  select case when public.can_see(owner, 'avatar') then path end;
$$;
revoke all on function public.shown_avatar(uuid, text) from public, anon;
grant execute on function public.shown_avatar(uuid, text) to authenticated;

-- Statut vu par l'appelant (hors ligne s'il ne doit pas le voir).
create or replace function public.shown_status(owner uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select case
    when auth.uid() = owner then coalesce((select public.visible_status(pr) from public.presence pr where pr.user_id = owner), 'offline')
    when not public.can_see(owner, 'online_status') then 'offline'
    else coalesce((select public.visible_status(pr) from public.presence pr where pr.user_id = owner), 'offline')
  end;
$$;
revoke all on function public.shown_status(uuid) from public, anon;
grant execute on function public.shown_status(uuid) to authenticated;

-- Le profil brut n'est plus lisible que par soi : pour les autres, tout
-- passe par les fonctions ci-dessous, qui masquent avatar, bannière et
-- description selon les réglages.
drop policy if exists "profils visibles des joueurs connectés" on public.profiles;
create policy "profil lisible par soi" on public.profiles
  for select to authenticated using (id = (select auth.uid()));

/* ------------------------------------------------------------------ */
/* Présence vue par les amis                                           */
/* ------------------------------------------------------------------ */

-- Statut « moi seul » : hors ligne pour les amis ; jeu « moi seul » : aucun jeu.
create or replace function public.sync_friend_presence()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  s public.privacy_settings;
  visible text;
  shown boolean;
  game_shown boolean;
begin
  select * into s from public.privacy_settings where user_id = new.user_id;
  visible := case
    when new.status = 'invisible' or new.last_seen is null or coalesce(s.online_status, 'friends') = 'private' then 'offline'
    else new.status
  end;
  shown := visible <> 'offline';
  game_shown := shown and coalesce(s.current_game, 'friends') <> 'private';
  insert into public.friend_presence as fp
    (user_id, status, activity_game, activity_platform, activity_started, steam_joinable, updated_at)
  values (
    new.user_id, visible,
    case when game_shown then new.activity_game end,
    case when game_shown then new.activity_platform end,
    case when game_shown then new.activity_started end,
    game_shown and new.steam_join is not null,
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

-- Amis : avatar, statut et jeu selon leurs réglages.
create or replace function public.my_friends()
returns table (
  id uuid, username text, hub_id text, avatar_path text, status text, last_seen timestamptz, since timestamptz,
  activity_game text, activity_platform text, activity_platform_id text, activity_started timestamptz, steam_join jsonb
)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.username::text, p.hub_id, public.shown_avatar(p.id, p.avatar_path),
         public.shown_status(p.id),
         case when pr.status = 'invisible' or not public.can_see(p.id, 'online_status') then null else pr.last_seen end,
         f.created_at,
         case when g.shown then pr.activity_game end,
         case when g.shown then pr.activity_platform end,
         case when g.shown then pr.activity_platform_id end,
         case when g.shown then pr.activity_started end,
         case
           when g.shown
            and pr.activity_platform = 'steam'
            and pr.steam_join_at > now() - interval '3 minutes'
            and pr.steam_join ->> 'appid' = pr.activity_platform_id
           then pr.steam_join
         end
    from public.friendships f
    join public.profiles p on p.id = case when f.user_a = auth.uid() then f.user_b else f.user_a end
    left join public.presence pr on pr.user_id = p.id
    cross join lateral (
      select public.shown_status(p.id) <> 'offline' and public.can_see(p.id, 'current_game') as shown
    ) g
   where auth.uid() in (f.user_a, f.user_b)
   order by lower(p.username::text);
$$;

create or replace function public.my_requests()
returns table (id uuid, direction text, user_id uuid, username text, hub_id text, avatar_path text, created_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select r.id,
         case when r.sender = auth.uid() then 'outgoing' else 'incoming' end,
         p.id, p.username::text, p.hub_id, public.shown_avatar(p.id, p.avatar_path), r.created_at
    from public.friend_requests r
    join public.profiles p on p.id = case when r.sender = auth.uid() then r.receiver else r.sender end
   where auth.uid() in (r.sender, r.receiver)
   order by r.created_at desc;
$$;

create or replace function public.my_conversations()
returns table (
  partner_id uuid, username text, hub_id text, avatar_path text, is_friend boolean, status text,
  last_id uuid, last_body text, last_at timestamptz, last_outgoing boolean, last_read_at timestamptz,
  unread integer
)
language sql stable security definer set search_path = ''
as $$
  with mine as (
    select m.*, case when m.sender = auth.uid() then m.receiver else m.sender end as partner
      from public.messages m
     where auth.uid() in (m.sender, m.receiver)
  ), latest as (
    select distinct on (partner) * from mine order by partner, created_at desc, id desc
  )
  select p.id, p.username::text, p.hub_id, public.shown_avatar(p.id, p.avatar_path),
         public.are_friends(auth.uid(), p.id),
         case when public.are_friends(auth.uid(), p.id) then public.shown_status(p.id) else 'offline' end,
         l.id, l.body, l.created_at, l.sender = auth.uid(), l.read_at,
         (select count(*) from public.messages u
           where u.sender = p.id and u.receiver = auth.uid() and u.read_at is null)::integer
    from latest l
    join public.profiles p on p.id = l.partner
   order by l.created_at desc;
$$;

-- Recherche : joueurs bloqués (dans un sens ou dans l'autre) exclus.
create or replace function public.search_players(query text)
returns table (id uuid, username text, hub_id text, avatar_path text, relation text, request_id uuid)
language plpgsql stable security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  term text := trim(coalesce(query, ''));
  digits text := regexp_replace(term, '^(GH)?[-\s#]*', '', 'i');
begin
  if me is null then raise exception 'not_authenticated'; end if;
  digits := regexp_replace(digits, '[-\s]', '', 'g');
  if length(term) < 2 then return; end if;
  return query
    select p.id, p.username::text, p.hub_id, public.shown_avatar(p.id, p.avatar_path),
           case
             when public.are_friends(me, p.id) then 'friend'
             when r.sender = me then 'sent'
             when r.receiver = me then 'received'
             else 'none'
           end,
           r.id
      from public.profiles p
      left join public.friend_requests r
        on least(r.sender, r.receiver) = least(me, p.id) and greatest(r.sender, r.receiver) = greatest(me, p.id)
     where p.id <> me
       and not public.is_blocked(me, p.id)
       and (
         (digits ~ '^[0-9]{8}$' and p.hub_id = digits)
         or p.username ilike replace(replace(replace(term, '\', '\\'), '%', '\%'), '_', '\_') || '%'
       )
     order by (lower(p.username::text) = lower(term)) desc, length(p.username::text), p.username
     limit 20;
end;
$$;

/* ------------------------------------------------------------------ */
/* Interactions                                                        */
/* ------------------------------------------------------------------ */

-- Ami d'un de mes amis ?
create or replace function public.has_mutual_friend(a uuid, b uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
      from public.friendships f1
      join public.friendships f2
        on (case when f1.user_a = a then f1.user_b else f1.user_a end)
         = (case when f2.user_a = b then f2.user_b else f2.user_a end)
     where a in (f1.user_a, f1.user_b) and b in (f2.user_a, f2.user_b)
  );
$$;
revoke all on function public.has_mutual_friend(uuid, uuid) from public, anon, authenticated;

-- L'appelant peut-il envoyer une demande à `target` ?
create or replace function public.can_request(target uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and auth.uid() <> target
     and not public.is_blocked(auth.uid(), target)
     and case coalesce((select friend_requests from public.privacy_settings where user_id = target), 'everyone')
           when 'everyone' then true
           when 'friends_of_friends' then public.has_mutual_friend(auth.uid(), target)
           else false
         end;
$$;
revoke all on function public.can_request(uuid) from public, anon;
grant execute on function public.can_request(uuid) to authenticated;

create or replace function public.send_friend_request(target uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  existing public.friend_requests;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if target is null or target = me then raise exception 'invalid_target'; end if;
  if not exists (select 1 from public.profiles where id = target) then raise exception 'unknown_player'; end if;
  if public.is_blocked(me, target) then raise exception 'unknown_player'; end if;
  if public.are_friends(me, target) then raise exception 'already_friends'; end if;

  select * into existing from public.friend_requests
   where least(sender, receiver) = least(me, target) and greatest(sender, receiver) = greatest(me, target);
  if found then
    if existing.sender = me then raise exception 'already_sent'; end if;
    -- Demande croisée : accepter celle reçue reste toujours possible.
    delete from public.friend_requests where id = existing.id;
    insert into public.friendships (user_a, user_b) values (least(me, target), greatest(me, target));
    return 'accepted';
  end if;

  if not public.can_request(target) then raise exception 'requests_closed'; end if;
  if (select count(*) from public.friend_requests where sender = me) >= 100 then
    raise exception 'too_many_requests';
  end if;
  insert into public.friend_requests (sender, receiver) values (me, target);
  return 'sent';
end;
$$;

create or replace function public.send_message(target uuid, body text, client_id uuid default null)
returns public.messages
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  text_body text := btrim(body, E' \t\r\n');
  saved public.messages;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if target is null or target = me then raise exception 'invalid_target'; end if;
  if not public.are_friends(me, target) then raise exception 'not_friends'; end if;
  if public.is_blocked(me, target) then raise exception 'not_friends'; end if;
  if text_body is null or char_length(text_body) = 0 or char_length(text_body) > 2000 then
    raise exception 'invalid_message';
  end if;
  -- Déjà reçu (nouvel essai) : on renvoie le message enregistré.
  if client_id is not null then
    select * into saved from public.messages where id = client_id;
    if found then
      if saved.sender <> me then raise exception 'invalid_message'; end if;
      return saved;
    end if;
  end if;
  if coalesce((select messages from public.privacy_settings where user_id = target), 'friends') = 'nobody' then
    raise exception 'messages_closed';
  end if;
  if (select count(*) from public.messages where sender = me and created_at > now() - interval '10 seconds') >= 15 then
    raise exception 'too_fast';
  end if;
  insert into public.messages (id, sender, receiver, body)
  values (coalesce(client_id, gen_random_uuid()), me, target, text_body)
  returning * into saved;
  return saved;
end;
$$;

create or replace function public.block_user(target uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if target is null or target = me or not exists (select 1 from public.profiles where id = target) then
    raise exception 'invalid_target';
  end if;
  insert into public.blocks (blocker, blocked) values (me, target) on conflict do nothing;
  delete from public.friendships where user_a = least(me, target) and user_b = greatest(me, target);
  delete from public.friend_requests
   where least(sender, receiver) = least(me, target) and greatest(sender, receiver) = greatest(me, target);
end;
$$;

create or replace function public.unblock_user(target uuid)
returns void
language sql security definer set search_path = ''
as $$
  delete from public.blocks where blocker = auth.uid() and blocked = target;
$$;

create or replace function public.my_blocks()
returns table (id uuid, username text, hub_id text, blocked_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.username::text, p.hub_id, b.created_at
    from public.blocks b
    join public.profiles p on p.id = b.blocked
   where b.blocker = auth.uid()
   order by b.created_at desc;
$$;

/* ------------------------------------------------------------------ */
/* Réglages : lecture et écriture                                       */
/* ------------------------------------------------------------------ */

create or replace function public.my_privacy()
returns public.privacy_settings
language sql stable security definer set search_path = ''
as $$
  select * from public.privacy_settings where user_id = auth.uid();
$$;

-- `settings` : objet avec tout ou partie des champs ; les autres ne changent pas.
create or replace function public.update_privacy(settings jsonb)
returns public.privacy_settings
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  saved public.privacy_settings;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if jsonb_typeof(settings) <> 'object' then raise exception 'invalid_settings'; end if;
  insert into public.privacy_settings (user_id) values (me) on conflict do nothing;
  update public.privacy_settings p
     set profile = coalesce(settings ->> 'profile', p.profile),
         avatar = coalesce(settings ->> 'avatar', p.avatar),
         bio = coalesce(settings ->> 'bio', p.bio),
         library = coalesce(settings ->> 'library', p.library),
         playtime = coalesce(settings ->> 'playtime', p.playtime),
         activity = coalesce(settings ->> 'activity', p.activity),
         history = coalesce(settings ->> 'history', p.history),
         achievements = coalesce(settings ->> 'achievements', p.achievements),
         stats = coalesce(settings ->> 'stats', p.stats),
         online_status = coalesce(settings ->> 'online_status', p.online_status),
         current_game = coalesce(settings ->> 'current_game', p.current_game),
         friend_requests = coalesce(settings ->> 'friend_requests', p.friend_requests),
         messages = coalesce(settings ->> 'messages', p.messages),
         updated_at = now()
   where user_id = me
  returning * into saved;
  -- Ancienne colonne tenue à jour (versions précédentes du launcher).
  update public.profiles set library_visibility = saved.library where id = me;
  -- Bibliothèque « moi seul » : plus rien de publié.
  if saved.library = 'private' then
    delete from public.library_games where user_id = me;
    delete from public.library_sessions where user_id = me;
    delete from public.library_published where user_id = me;
  end if;
  -- Les amis voient le changement de statut / jeu tout de suite.
  update public.presence set status = status where user_id = me;
  return saved;
exception
  when check_violation then raise exception 'invalid_settings';
end;
$$;

-- Versions précédentes : la visibilité unique s'applique au contenu de jeu.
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
  if new_visibility is not null and new_visibility not in ('public', 'friends', 'private') then raise exception 'invalid_visibility'; end if;
  update public.profiles
     set bio = btrim(coalesce(new_bio, '')), banner_path = new_banner_path, accent_color = new_accent_color
   where id = auth.uid();
  if new_visibility is not null then
    perform public.update_privacy(jsonb_build_object(
      'library', new_visibility, 'playtime', new_visibility, 'activity', new_visibility,
      'history', new_visibility, 'achievements', new_visibility, 'stats', new_visibility));
  end if;
end;
$$;

/* ------------------------------------------------------------------ */
/* Bibliothèque, succès et sessions publiés                             */
/* ------------------------------------------------------------------ */

alter table public.library_games
  add column installed   boolean not null default true,
  add column favorite    boolean not null default false,
  add column average_fps real check (average_fps is null or average_fps between 1 and 1000);

-- Tous les succès connus de chaque jeu (débloqués ou non), rareté mondiale
-- quand la plateforme la fournit (pourcentage de joueurs).
alter table public.library_achievements
  add column achieved boolean not null default true,
  add column rarity   real check (rarity is null or rarity between 0 and 100),
  alter column unlocked_at drop not null;

create table public.library_sessions (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  game_key   text not null,
  started_at timestamptz not null,
  -- Nul : durée non mesurée.
  minutes    integer check (minutes is null or minutes between 0 and 100000),
  primary key (user_id, game_key, started_at),
  foreign key (user_id, game_key) references public.library_games (user_id, game_key) on delete cascade
);
alter table public.library_sessions enable row level security;
revoke all on public.library_sessions from anon, authenticated;

-- Jeux possédés sur Steam, relevés par la fonction Edge `steam-library`
-- (Steam Web API, compte Steam lié, détails des jeux publics).
create table public.steam_owned (
  user_id          uuid not null references public.profiles (id) on delete cascade,
  appid            text not null check (appid ~ '^[0-9]{1,10}$'),
  name             text not null check (char_length(name) between 1 and 200),
  playtime_minutes integer check (playtime_minutes is null or playtime_minutes >= 0),
  last_played      timestamptz,
  primary key (user_id, appid)
);
create table public.steam_library_sync (
  user_id   uuid primary key references public.profiles (id) on delete cascade,
  synced_at timestamptz not null default now(),
  visible   boolean not null,
  games     integer not null default 0
);
alter table public.steam_owned enable row level security;
alter table public.steam_library_sync enable row level security;
revoke all on public.steam_owned, public.steam_library_sync from anon, authenticated;

-- Lecture directe retirée : tout passe par les fonctions qui masquent.
drop policy if exists "bibliothèque selon la visibilité choisie" on public.library_games;
drop policy if exists "succès selon la visibilité choisie" on public.library_achievements;
drop policy if exists "publication selon la visibilité choisie" on public.library_published;
revoke select on public.library_games, public.library_achievements, public.library_published from authenticated;

-- Publication complète : jeux et sessions. `games` : [{ key, title,
-- platform, cover_url, playtime_minutes, last_played, unlocked, total,
-- installed, favorite, average_fps }] (2000 au plus) ; `sessions` :
-- [{ key, started_at, minutes }] (500 au plus). Les succès suivent par
-- `publish_achievements`.
create or replace function public.publish_library_v2(games jsonb, sessions jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if jsonb_typeof(games) <> 'array' or jsonb_array_length(games) > 2000 then raise exception 'too_many_games'; end if;
  if jsonb_typeof(sessions) <> 'array' or jsonb_array_length(sessions) > 500 then raise exception 'too_many_sessions'; end if;
  if (select library from public.privacy_settings where user_id = me) = 'private' then
    raise exception 'library_private';
  end if;
  if exists (select 1 from public.library_published where user_id = me and published_at > now() - interval '1 minute') then
    raise exception 'too_fast';
  end if;

  delete from public.library_games where user_id = me;
  insert into public.library_games
    (user_id, game_key, title, platform, cover_url, playtime_minutes, last_played,
     achievements_unlocked, achievements_total, installed, favorite, average_fps)
  select me, g.key, btrim(g.title), g.platform, g.cover_url, g.playtime_minutes, g.last_played,
         g.unlocked, g.total, coalesce(g.installed, true), coalesce(g.favorite, false), g.average_fps
    from jsonb_to_recordset(games) as g(
      key text, title text, platform text, cover_url text, playtime_minutes integer, last_played timestamptz,
      unlocked integer, total integer, installed boolean, favorite boolean, average_fps real
    )
  on conflict (user_id, game_key) do nothing;

  insert into public.library_sessions (user_id, game_key, started_at, minutes)
  select me, s.key, s.started_at, s.minutes
    from jsonb_to_recordset(sessions) as s(key text, started_at timestamptz, minutes integer)
   where exists (select 1 from public.library_games lg where lg.user_id = me and lg.game_key = s.key)
     and s.started_at <= now() + interval '1 day'
  on conflict do nothing;

  insert into public.library_published (user_id, published_at) values (me, now())
  on conflict (user_id) do update set published_at = now();
end;
$$;

-- Succès, par paquets (2000 au plus par appel, 20 000 au plus en tout).
-- `reset` : premier paquet, remplace les succès publiés.
create or replace function public.publish_achievements(items jsonb, reset boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if jsonb_typeof(items) <> 'array' or jsonb_array_length(items) > 2000 then raise exception 'too_many_achievements'; end if;
  -- Seulement juste après une publication de la bibliothèque.
  if not exists (select 1 from public.library_published where user_id = me and published_at > now() - interval '5 minutes') then
    raise exception 'publish_library_first';
  end if;
  if reset then delete from public.library_achievements where user_id = me; end if;
  if (select count(*) from public.library_achievements where user_id = me) + jsonb_array_length(items) > 20000 then
    raise exception 'too_many_achievements';
  end if;
  insert into public.library_achievements (user_id, game_key, name, icon_url, unlocked_at, achieved, rarity)
  select me, a.key, a.name, a.icon_url, case when coalesce(a.achieved, true) then a.unlocked_at end,
         coalesce(a.achieved, true), a.rarity
    from jsonb_to_recordset(items) as a(key text, name text, icon_url text, unlocked_at timestamptz, achieved boolean, rarity real)
   where exists (select 1 from public.library_games lg where lg.user_id = me and lg.game_key = a.key)
     and (a.unlocked_at is null or a.unlocked_at <= now() + interval '1 day')
  on conflict do nothing;
end;
$$;

-- Ancienne publication (versions précédentes du launcher) : même règle de
-- confidentialité que la nouvelle.
create or replace function public.publish_library(games jsonb, achievements jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.publish_library_v2(games, '[]'::jsonb);
  perform public.publish_achievements(coalesce(achievements, '[]'::jsonb), true);
end;
$$;

/* ------------------------------------------------------------------ */
/* Lecture d'un profil                                                  */
/* ------------------------------------------------------------------ */

-- Vitrine : sections choisies et leur ordre ([{ "id": "favorites", "shown": true }, …]).
alter table public.profiles
  add column showcase jsonb not null default '[]'::jsonb
    check (jsonb_typeof(showcase) = 'array' and jsonb_array_length(showcase) <= 12);

create or replace function public.update_showcase(sections jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if jsonb_typeof(sections) <> 'array' or jsonb_array_length(sections) > 12
     or exists (
       select 1 from jsonb_array_elements(sections) e
        where jsonb_typeof(e) <> 'object'
           or coalesce(e ->> 'id', '') not in ('favorites', 'top_played', 'performance', 'completed', 'recent_achievements', 'rarest')
           or coalesce(jsonb_typeof(e -> 'shown'), '') <> 'boolean'
     ) then
    raise exception 'invalid_showcase';
  end if;
  update public.profiles set showcase = sections where id = auth.uid();
end;
$$;

drop function if exists public.player_profile(uuid);
create function public.player_profile(target uuid)
returns table (
  id uuid, username text, hub_id text, avatar_path text, banner_path text, bio text, accent_color text,
  created_at timestamptz, relation text, request_id uuid, profile_access boolean,
  status text, activity_game text, activity_platform text, activity_started timestamptz,
  see_library boolean, see_playtime boolean, see_activity boolean, see_history boolean,
  see_achievements boolean, see_stats boolean,
  friends_count integer, games_count integer, playtime_minutes bigint,
  achievements_unlocked bigint, achievements_total bigint, published_at timestamptz,
  showcase jsonb, can_request boolean, can_message boolean, steam_synced_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  me uuid := auth.uid();
  is_self boolean := me = target;
  friend boolean;
  access boolean;
  lib boolean;
  stats boolean;
  game boolean;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  -- Bloqué par ce joueur : profil introuvable (le blocage n'est pas révélé).
  if not is_self and exists (select 1 from public.blocks where blocker = target and blocked = me) then return; end if;
  friend := public.are_friends(me, target);
  access := public.can_see(target, 'profile');
  lib := public.can_see(target, 'library');
  stats := public.can_see(target, 'stats');
  game := public.shown_status(target) <> 'offline' and public.can_see(target, 'current_game');
  return query
    select p.id, p.username::text, p.hub_id,
           public.shown_avatar(p.id, p.avatar_path),
           case when public.can_see(p.id, 'avatar') then p.banner_path end,
           case when public.can_see(p.id, 'bio') then p.bio else '' end,
           case when access then p.accent_color end,
           p.created_at,
           case
             when is_self then 'self'
             when exists (select 1 from public.blocks b where b.blocker = me and b.blocked = target) then 'blocked'
             when friend then 'friend'
             when r.sender = me then 'sent'
             when r.receiver = me then 'received'
             else 'none'
           end,
           r.id,
           access,
           case when is_self or public.can_see(p.id, 'online_status') then public.shown_status(p.id) end,
           case when game then pr.activity_game end,
           case when game then pr.activity_platform end,
           case when game then pr.activity_started end,
           lib,
           lib and public.can_see(p.id, 'playtime'),
           lib and public.can_see(p.id, 'activity'),
           lib and public.can_see(p.id, 'history'),
           lib and public.can_see(p.id, 'achievements'),
           stats,
           case when stats then (select count(*)::integer from public.friendships f where target in (f.user_a, f.user_b)) end,
           case when stats and lp.user_id is not null then (select count(*)::integer from public.library_games g where g.user_id = target) end,
           case when stats and public.can_see(p.id, 'playtime') then (select sum(g.playtime_minutes) from public.library_games g where g.user_id = target) end,
           case when stats and public.can_see(p.id, 'achievements') then (select sum(g.achievements_unlocked) from public.library_games g where g.user_id = target) end,
           case when stats and public.can_see(p.id, 'achievements') then (select sum(g.achievements_total) from public.library_games g where g.user_id = target) end,
           case when lib then lp.published_at end,
           case when access then p.showcase else '[]'::jsonb end,
           not is_self and not friend and r.id is null and public.can_request(target),
           friend and not public.is_blocked(me, target)
             and coalesce((select s.messages from public.privacy_settings s where s.user_id = target), 'friends') <> 'nobody',
           case when lib then (select sy.synced_at from public.steam_library_sync sy where sy.user_id = target and sy.visible) end
      from public.profiles p
      left join public.presence pr on pr.user_id = p.id
      left join public.library_published lp on lp.user_id = p.id
      left join public.friend_requests r
             on (r.sender = me and r.receiver = p.id) or (r.sender = p.id and r.receiver = me)
     where p.id = target
     limit 1;
end;
$$;

-- Bibliothèque d'un joueur, champs masqués selon ses réglages. `source` :
-- « installed » (installé sur son PC), « detected » (détecté par son Hub
-- sans être installé), « account » (possédé sur son compte Steam lié, pas
-- détecté sur son PC). `confirmed` : présent sur son compte Steam lié.
create or replace function public.player_library(target uuid)
returns table (
  game_key text, title text, platform text, cover_url text, source text, confirmed boolean,
  favorite boolean, average_fps real, playtime_minutes integer, last_played timestamptz,
  achievements_unlocked integer, achievements_total integer
)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  playtime boolean := public.can_see(target, 'playtime');
  activity boolean := public.can_see(target, 'activity');
  achievements boolean := public.can_see(target, 'achievements');
  stats boolean := public.can_see(target, 'stats');
begin
  if not public.can_see(target, 'library') then return; end if;
  return query
    select g.game_key, g.title, g.platform, g.cover_url,
           case when g.installed then 'installed' else 'detected' end,
           o.appid is not null,
           g.favorite,
           case when stats then g.average_fps end,
           case when playtime then coalesce(g.playtime_minutes, o.playtime_minutes) end,
           case when activity then greatest(g.last_played, o.last_played) end,
           case when achievements then g.achievements_unlocked end,
           case when achievements then g.achievements_total end
      from public.library_games g
      left join public.steam_owned o
             on o.user_id = g.user_id and g.platform = 'steam' and g.game_key = 'steam:' || o.appid
     where g.user_id = target
    union all
    select 'steam:' || o.appid, o.name, 'steam',
           'https://cdn.cloudflare.steamstatic.com/steam/apps/' || o.appid || '/library_600x900.jpg',
           'account', true, false, null::real,
           case when playtime then o.playtime_minutes end,
           case when activity then o.last_played end,
           null::integer, null::integer
      from public.steam_owned o
     where o.user_id = target
       and not exists (select 1 from public.library_games g where g.user_id = target and g.game_key = 'steam:' || o.appid);
end;
$$;

-- Succès d'un joueur : d'un jeu (tous, débloqués ou non), ou de tous ses
-- jeux (débloqués seulement).
create or replace function public.player_achievements(target uuid, game text default null)
returns table (game_key text, name text, icon_url text, achieved boolean, unlocked_at timestamptz, rarity real)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
begin
  if not (public.can_see(target, 'library') and public.can_see(target, 'achievements')) then return; end if;
  return query
    select a.game_key, a.name, a.icon_url, a.achieved,
           case when public.can_see(target, 'activity') then a.unlocked_at end,
           a.rarity
      from public.library_achievements a
     where a.user_id = target
       and (game is null and a.achieved or a.game_key = game)
     order by a.unlocked_at desc nulls last, a.name
     limit 20000;
end;
$$;

-- Sessions : 30 derniers jours (« activité »), tout l'historique publié
-- (« historique »).
create or replace function public.player_sessions(target uuid)
returns table (game_key text, started_at timestamptz, minutes integer)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  activity boolean := public.can_see(target, 'activity');
  history boolean := public.can_see(target, 'history');
  playtime boolean := public.can_see(target, 'playtime');
begin
  if not public.can_see(target, 'library') or not (activity or history) then return; end if;
  return query
    select s.game_key, s.started_at, case when playtime then s.minutes end
      from public.library_sessions s
     where s.user_id = target
       and (history or s.started_at > now() - interval '30 days')
     order by s.started_at desc
     limit 500;
end;
$$;

-- État de la synchronisation Steam du joueur (soi seulement).
create or replace function public.my_steam_library()
returns table (synced_at timestamptz, visible boolean, games integer)
language sql stable security definer set search_path = ''
as $$
  select synced_at, visible, games from public.steam_library_sync where user_id = auth.uid();
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'my_friends()', 'my_requests()', 'my_conversations()', 'search_players(text)',
    'send_friend_request(uuid)', 'send_message(uuid, text, uuid)',
    'block_user(uuid)', 'unblock_user(uuid)', 'my_blocks()', 'my_privacy()', 'update_privacy(jsonb)',
    'update_profile_details(text, text, text, text)', 'publish_library_v2(jsonb, jsonb)',
    'publish_achievements(jsonb, boolean)', 'publish_library(jsonb, jsonb)', 'update_showcase(jsonb)',
    'player_profile(uuid)', 'player_library(uuid)', 'player_achievements(uuid, text)', 'player_sessions(uuid)',
    'my_steam_library()'
  ] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
end;
$$;

-- Réglages appliqués aux présences déjà connues des amis.
update public.presence set status = status;
