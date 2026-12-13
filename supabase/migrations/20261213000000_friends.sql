-- Gaming Hub : comptes, profils publics, présence et amis.
--
-- Comptes et mots de passe : Supabase Auth (mots de passe hachés par le
-- service, jamais stockés ici). Toutes les écritures passent par les
-- fonctions ci-dessous (SECURITY DEFINER), qui vérifient l'appelant :
-- le client n'a qu'un accès en lecture, filtré par les règles RLS.

create extension if not exists citext with schema extensions;

/* ------------------------------------------------------------------ */
/* Tables                                                              */
/* ------------------------------------------------------------------ */

-- Profil public : ce que les autres joueurs voient en recherchant.
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  username    extensions.citext not null unique
              check (username ~ '^[A-Za-z0-9_.-]{3,20}$'),
  -- Identifiant Gaming Hub : 8 chiffres, affiché « GH-1234-5678 ».
  hub_id      text not null unique check (hub_id ~ '^[0-9]{8}$'),
  -- Chemin dans le bucket « avatars » (« <id>/… »), jamais une URL libre.
  avatar_path text check (avatar_path is null or (length(avatar_path) < 200 and avatar_path like id::text || '/%')),
  created_at  timestamptz not null default now()
);

-- Statut choisi et dernier signe de vie du launcher. Visible par soi-même
-- et par ses amis seulement.
create table public.presence (
  user_id   uuid primary key references public.profiles (id) on delete cascade,
  status    text not null default 'online' check (status in ('online', 'away', 'busy', 'invisible')),
  last_seen timestamptz
);

create table public.friend_requests (
  id         uuid primary key default gen_random_uuid(),
  sender     uuid not null references public.profiles (id) on delete cascade,
  receiver   uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  check (sender <> receiver)
);
-- Une seule demande par paire, dans un sens ou dans l'autre.
create unique index friend_requests_pair on public.friend_requests (least(sender, receiver), greatest(sender, receiver));
create index friend_requests_receiver on public.friend_requests (receiver);

-- Amitié acceptée, une ligne par paire (user_a < user_b).
create table public.friendships (
  user_a     uuid not null references public.profiles (id) on delete cascade,
  user_b     uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_a, user_b),
  check (user_a < user_b)
);
create index friendships_user_b on public.friendships (user_b);

/* ------------------------------------------------------------------ */
/* Accès : lecture seule et filtrée pour les clients                   */
/* ------------------------------------------------------------------ */

alter table public.profiles        enable row level security;
alter table public.presence        enable row level security;
alter table public.friend_requests enable row level security;
alter table public.friendships     enable row level security;

revoke all on public.profiles, public.presence, public.friend_requests, public.friendships from anon, authenticated;
grant select on public.profiles, public.presence, public.friend_requests, public.friendships to authenticated;

-- Ne répond que pour les relations de l'appelant (le graphe d'amis des
-- autres joueurs reste privé).
create or replace function public.are_friends(a uuid, b uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select auth.uid() in (a, b) and exists (
    select 1 from public.friendships
    where user_a = least(a, b) and user_b = greatest(a, b)
  );
$$;
revoke all on function public.are_friends(uuid, uuid) from public, anon;
grant execute on function public.are_friends(uuid, uuid) to authenticated;

create policy "profils visibles des joueurs connectés" on public.profiles
  for select to authenticated using (true);

create policy "présence visible de soi et des amis" on public.presence
  for select to authenticated
  using (user_id = (select auth.uid()) or public.are_friends((select auth.uid()), user_id));

create policy "demandes visibles des deux joueurs" on public.friend_requests
  for select to authenticated
  using ((select auth.uid()) in (sender, receiver));

create policy "amitiés visibles des deux joueurs" on public.friendships
  for select to authenticated
  using ((select auth.uid()) in (user_a, user_b));

/* ------------------------------------------------------------------ */
/* Création du profil à l'inscription                                  */
/* ------------------------------------------------------------------ */

-- Le pseudo vient des métadonnées de l'inscription ; invalide ou déjà
-- pris, l'inscription entière est refusée.
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  name text := trim(new.raw_user_meta_data ->> 'username');
  candidate text;
begin
  if name is null or name !~ '^[A-Za-z0-9_.-]{3,20}$' then
    raise exception 'invalid_username';
  end if;
  loop
    candidate := lpad((floor(random() * 100000000))::bigint::text, 8, '0');
    exit when not exists (select 1 from public.profiles where hub_id = candidate);
  end loop;
  insert into public.profiles (id, username, hub_id) values (new.id, name, candidate);
  insert into public.presence (user_id) values (new.id);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

/* ------------------------------------------------------------------ */
/* Fonctions appelées par le launcher                                  */
/* ------------------------------------------------------------------ */

-- Statut vu par les autres : hors ligne sans signe de vie depuis 150 s
-- (launcher fermé, PC éteint, plus de réseau) ou en mode invisible.
create or replace function public.visible_status(p public.presence)
returns text
language sql stable set search_path = ''
as $$
  select case
    when p.status = 'invisible' or p.last_seen is null or p.last_seen < now() - interval '150 seconds' then 'offline'
    else p.status
  end;
$$;

-- Pseudo libre ? (avant l'inscription, donc aussi pour les visiteurs)
create or replace function public.username_available(name text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select name ~ '^[A-Za-z0-9_.-]{3,20}$'
     -- Opérateur de citext nommé : avec un search_path vide, « = » seul
     -- comparerait en texte, sensible à la casse.
     and not exists (select 1 from public.profiles where username operator(extensions.=) name::extensions.citext);
$$;
grant execute on function public.username_available(text) to anon, authenticated;

-- Signe de vie (toutes les 60 s) et, au besoin, nouveau statut choisi.
create or replace function public.heartbeat(new_status text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if new_status is not null and new_status not in ('online', 'away', 'busy', 'invisible') then
    raise exception 'invalid_status';
  end if;
  insert into public.presence (user_id, status, last_seen)
  values (auth.uid(), coalesce(new_status, 'online'), now())
  on conflict (user_id) do update
    set last_seen = now(), status = coalesce(new_status, public.presence.status);
end;
$$;

-- Fermeture du launcher ou déconnexion : hors ligne tout de suite.
create or replace function public.go_offline()
returns void
language sql security definer set search_path = ''
as $$
  update public.presence set last_seen = null where user_id = auth.uid();
$$;

create or replace function public.update_profile(new_username text, new_avatar_path text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if new_username !~ '^[A-Za-z0-9_.-]{3,20}$' then raise exception 'invalid_username'; end if;
  if new_avatar_path is not null and new_avatar_path not like auth.uid()::text || '/%' then
    raise exception 'invalid_avatar';
  end if;
  update public.profiles
     set username = new_username, avatar_path = new_avatar_path
   where id = auth.uid();
exception
  when unique_violation then raise exception 'username_taken';
end;
$$;

-- Recherche par pseudo (début du pseudo) ou par identifiant Gaming Hub
-- (« GH-1234-5678 », « 12345678 »). 20 résultats au plus.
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
    select p.id, p.username::text, p.hub_id, p.avatar_path,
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
       and (
         (digits ~ '^[0-9]{8}$' and p.hub_id = digits)
         or p.username ilike replace(replace(replace(term, '\', '\\'), '%', '\%'), '_', '\_') || '%'
       )
     order by (lower(p.username::text) = lower(term)) desc, length(p.username::text), p.username
     limit 20;
end;
$$;

-- Envoie une demande. Si l'autre joueur en avait déjà envoyé une, elle
-- est acceptée : renvoie 'accepted', sinon 'sent'.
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
  if public.are_friends(me, target) then raise exception 'already_friends'; end if;

  select * into existing from public.friend_requests
   where least(sender, receiver) = least(me, target) and greatest(sender, receiver) = greatest(me, target);
  if found then
    if existing.sender = me then raise exception 'already_sent'; end if;
    delete from public.friend_requests where id = existing.id;
    insert into public.friendships (user_a, user_b) values (least(me, target), greatest(me, target));
    return 'accepted';
  end if;

  if (select count(*) from public.friend_requests where sender = me) >= 100 then
    raise exception 'too_many_requests';
  end if;
  insert into public.friend_requests (sender, receiver) values (me, target);
  return 'sent';
end;
$$;

create or replace function public.respond_friend_request(request uuid, accept boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  found_request public.friend_requests;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  delete from public.friend_requests where id = request and receiver = me
  returning * into found_request;
  if not found then raise exception 'unknown_request'; end if;
  if accept then
    insert into public.friendships (user_a, user_b)
    values (least(me, found_request.sender), greatest(me, found_request.sender))
    on conflict do nothing;
  end if;
end;
$$;

create or replace function public.cancel_friend_request(request uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  delete from public.friend_requests where id = request and sender = auth.uid();
  if not found then raise exception 'unknown_request'; end if;
end;
$$;

create or replace function public.remove_friend(friend uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  delete from public.friendships
   where user_a = least(auth.uid(), friend) and user_b = greatest(auth.uid(), friend);
end;
$$;

-- Amis avec leur statut visible et leur dernier signe de vie (masqué en
-- mode invisible).
create or replace function public.my_friends()
returns table (id uuid, username text, hub_id text, avatar_path text, status text, last_seen timestamptz, since timestamptz)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.username::text, p.hub_id, p.avatar_path,
         coalesce(public.visible_status(pr), 'offline'),
         case when pr.status = 'invisible' then null else pr.last_seen end,
         f.created_at
    from public.friendships f
    join public.profiles p on p.id = case when f.user_a = auth.uid() then f.user_b else f.user_a end
    left join public.presence pr on pr.user_id = p.id
   where auth.uid() in (f.user_a, f.user_b)
   order by lower(p.username::text);
$$;

create or replace function public.my_requests()
returns table (id uuid, direction text, user_id uuid, username text, hub_id text, avatar_path text, created_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select r.id,
         case when r.sender = auth.uid() then 'outgoing' else 'incoming' end,
         p.id, p.username::text, p.hub_id, p.avatar_path, r.created_at
    from public.friend_requests r
    join public.profiles p on p.id = case when r.sender = auth.uid() then r.receiver else r.sender end
   where auth.uid() in (r.sender, r.receiver)
   order by r.created_at desc;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'heartbeat(text)', 'go_offline()', 'update_profile(text, text)', 'search_players(text)',
    'send_friend_request(uuid)', 'respond_friend_request(uuid, boolean)', 'cancel_friend_request(uuid)',
    'remove_friend(uuid)', 'my_friends()', 'my_requests()'
  ] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
end;
$$;
revoke all on function public.handle_new_user() from public, anon, authenticated;

/* ------------------------------------------------------------------ */
/* Temps réel : le launcher est prévenu des changements qui le          */
/* concernent (les règles RLS ci-dessus filtrent les événements).       */
/* ------------------------------------------------------------------ */

alter publication supabase_realtime add table public.friend_requests, public.friendships, public.presence;
-- Suppressions : l'ancienne ligne complète, pour que le filtre RLS
-- puisse prévenir les deux joueurs.
alter table public.friend_requests replica identity full;
alter table public.friendships replica identity full;

/* ------------------------------------------------------------------ */
/* Avatars : bucket public, chacun n'écrit que dans son dossier        */
/* ------------------------------------------------------------------ */

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 524288, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

create policy "avatar : ajout dans son dossier" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "avatar : remplacement dans son dossier" on storage.objects
  for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "avatar : suppression dans son dossier" on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);
