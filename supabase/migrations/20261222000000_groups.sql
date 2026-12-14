-- Gaming Hub : discussions de groupe, phase 1 (groupes, membres, invitations).
-- À exécuter après 20261221000000_social_onboarding.sql.
--
-- Modèle commun « conversation » : `kind` vaut 'group' aujourd'hui ; les
-- messages privés (table `messages`) pourront y être repris plus tard sans
-- changer ce schéma. Les messages de groupe arrivent dans une migration
-- suivante.
--
-- Comme pour le reste du Hub : le client ne lit qu'à travers les règles RLS,
-- et toute écriture passe par une fonction SECURITY DEFINER qui vérifie
-- l'appelant (membre, administrateur, ami invité…). Une invitation doit être
-- acceptée : personne n'entre dans un groupe sans l'avoir voulu.

/* ------------------------------------------------------------------ */
/* Tables                                                              */
/* ------------------------------------------------------------------ */

create table public.conversations (
  id               uuid primary key default gen_random_uuid(),
  kind             text not null default 'group' check (kind in ('group')),
  name             text not null check (char_length(name) between 1 and 40),
  -- Bucket privé « chat-media », dossier du groupe (« <id>/group/… »).
  avatar_path      text check (avatar_path is null or (length(avatar_path) < 200 and avatar_path like id::text || '/group/%')),
  created_by       uuid references public.profiles (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  -- Tri des conversations par activité récente.
  last_activity_at timestamptz not null default now()
);
create index conversations_created_by on public.conversations (created_by, created_at desc);

create table public.conversation_members (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id         uuid not null references public.profiles (id) on delete cascade,
  role            text not null default 'member' check (role in ('admin', 'member')),
  joined_at       timestamptz not null default now(),
  added_by        uuid references public.profiles (id) on delete set null,
  primary key (conversation_id, user_id)
);
create index conversation_members_user on public.conversation_members (user_id);

-- Les invitations traitées sont gardées : délai après un refus, limite
-- d'envoi par heure.
create table public.group_invitations (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  inviter         uuid not null references public.profiles (id) on delete cascade,
  invitee         uuid not null references public.profiles (id) on delete cascade,
  status          text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  created_at      timestamptz not null default now(),
  responded_at    timestamptz,
  check (inviter <> invitee)
);
create unique index group_invitations_pending on public.group_invitations (conversation_id, invitee) where status = 'pending';
create index group_invitations_invitee on public.group_invitations (invitee, created_at desc) where status = 'pending';
create index group_invitations_inviter on public.group_invitations (inviter, created_at desc);
create index group_invitations_conversation on public.group_invitations (conversation_id, invitee, responded_at desc);

-- Confidentialité : qui peut m'inviter dans un groupe.
alter table public.privacy_settings
  add column if not exists group_invites text not null default 'friends' check (group_invites in ('friends', 'nobody'));

/* ------------------------------------------------------------------ */
/* Appartenance                                                        */
/* ------------------------------------------------------------------ */

create or replace function public.is_conversation_member(conv uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.conversation_members where conversation_id = conv and user_id = auth.uid());
$$;

create or replace function public.is_conversation_admin(conv uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.conversation_members where conversation_id = conv and user_id = auth.uid() and role = 'admin'
  );
$$;

/* ------------------------------------------------------------------ */
/* Accès : lecture seule et filtrée                                    */
/* ------------------------------------------------------------------ */

alter table public.conversations        enable row level security;
alter table public.conversation_members enable row level security;
alter table public.group_invitations    enable row level security;

revoke all on public.conversations, public.conversation_members, public.group_invitations from anon, authenticated;
grant select on public.conversations, public.conversation_members, public.group_invitations to authenticated;

create policy "groupe visible de ses membres" on public.conversations
  for select to authenticated using (public.is_conversation_member(id));

create policy "membres visibles des membres" on public.conversation_members
  for select to authenticated using (public.is_conversation_member(conversation_id));

create policy "invitation visible de l'invité, de l'auteur et des administrateurs" on public.group_invitations
  for select to authenticated
  using ((select auth.uid()) in (invitee, inviter) or public.is_conversation_admin(conversation_id));

/* ------------------------------------------------------------------ */
/* Règles internes                                                     */
/* ------------------------------------------------------------------ */

-- Nom de groupe : espaces superflus retirés, 1 à 40 caractères, pas de
-- caractères de contrôle. `null` : invalide.
create or replace function public.clean_group_name(raw text)
returns text
language sql immutable set search_path = ''
as $$
  select case
    when cleaned is null or char_length(cleaned) > 40 or cleaned ~ '[[:cntrl:]]' then null
    else cleaned
  end
  from (select nullif(regexp_replace(btrim(coalesce(raw, '')), '\s+', ' ', 'g'), '') as cleaned) c;
$$;

-- Invite plusieurs joueurs au nom de `me` (appelant déjà autorisé). Un
-- joueur qui ne peut pas être invité est écarté avec sa raison, sans
-- empêcher les autres ; les limites globales lèvent une erreur.
create or replace function public.group_invite_many(conv uuid, me uuid, targets uuid[])
returns table (user_id uuid, outcome text)
language plpgsql security definer set search_path = ''
as $$
declare
  target uuid;
  wanted uuid[];
  fresh integer;
  result text;
begin
  select coalesce(array_agg(distinct t), '{}') into wanted
    from unnest(coalesce(targets, '{}'::uuid[])) t
   where t is not null and t <> me;
  if cardinality(wanted) = 0 then return; end if;
  if cardinality(wanted) > 49 then raise exception 'group_full'; end if;

  -- Places : membres + invitations en attente + nouvelles invitations ≤ 50.
  select count(*) into fresh from unnest(wanted) t
   where not exists (select 1 from public.conversation_members m where m.conversation_id = conv and m.user_id = t)
     and not exists (select 1 from public.group_invitations i where i.conversation_id = conv and i.invitee = t and i.status = 'pending');
  if (select count(*) from public.conversation_members m where m.conversation_id = conv)
     + (select count(*) from public.group_invitations i where i.conversation_id = conv and i.status = 'pending')
     + fresh > 50 then
    raise exception 'group_full';
  end if;
  -- Invitations abusives : 60 par heure au plus.
  if (select count(*) from public.group_invitations i where i.inviter = me and i.created_at > now() - interval '1 hour') + fresh > 60 then
    raise exception 'too_many_invitations';
  end if;

  foreach target in array wanted loop
    if exists (select 1 from public.conversation_members m where m.conversation_id = conv and m.user_id = target) then
      result := 'already_member';
    elsif exists (select 1 from public.group_invitations i where i.conversation_id = conv and i.invitee = target and i.status = 'pending') then
      result := 'already_invited';
    elsif not public.are_friends(me, target) or public.is_blocked(me, target) then
      result := 'not_friend';
    elsif coalesce((select p.group_invites from public.privacy_settings p where p.user_id = target), 'friends') = 'nobody' then
      result := 'closed';
    elsif exists (
      select 1 from public.group_invitations i
       where i.conversation_id = conv and i.invitee = target and i.status = 'declined' and i.responded_at > now() - interval '24 hours'
    ) then
      result := 'cooldown';
    elsif (select count(*) from public.group_invitations i where i.invitee = target and i.status = 'pending') >= 30 then
      result := 'busy';
    else
      insert into public.group_invitations (conversation_id, inviter, invitee) values (conv, me, target);
      result := 'invited';
    end if;
    user_id := target;
    outcome := result;
    return next;
  end loop;
end;
$$;
revoke all on function public.group_invite_many(uuid, uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.clean_group_name(text) from public, anon;
grant execute on function public.clean_group_name(text) to authenticated;

/* ------------------------------------------------------------------ */
/* Fonctions appelées par le launcher                                  */
/* ------------------------------------------------------------------ */

-- Création : l'appelant devient administrateur, les amis choisis reçoivent
-- une invitation. Renvoie { id, results: [{ user_id, outcome }] }.
create or replace function public.create_group(group_name text, invitees uuid[] default '{}')
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  clean text := public.clean_group_name(group_name);
  conv uuid;
  results jsonb;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if clean is null then raise exception 'invalid_group_name'; end if;
  if (select count(*) from public.conversations where created_by = me and created_at > now() - interval '24 hours') >= 10 then
    raise exception 'too_many_groups';
  end if;
  if (select count(*) from public.conversation_members where user_id = me) >= 100 then
    raise exception 'too_many_groups';
  end if;
  insert into public.conversations (kind, name, created_by) values ('group', clean, me) returning id into conv;
  insert into public.conversation_members (conversation_id, user_id, role, added_by) values (conv, me, 'admin', me);
  select coalesce(jsonb_agg(jsonb_build_object('user_id', r.user_id, 'outcome', r.outcome)), '[]'::jsonb) into results
    from public.group_invite_many(conv, me, invitees) r;
  return jsonb_build_object('id', conv, 'results', results);
end;
$$;

-- Nouvelles invitations (administrateurs).
create or replace function public.invite_to_group(conv uuid, invitees uuid[])
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if not public.is_conversation_admin(conv) then raise exception 'not_group_admin'; end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('user_id', r.user_id, 'outcome', r.outcome)), '[]'::jsonb)
      from public.group_invite_many(conv, me, invitees) r
  );
end;
$$;

-- Annulation d'une invitation en attente (son auteur ou un administrateur).
create or replace function public.cancel_group_invitation(invitation uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  found_row public.group_invitations;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select * into found_row from public.group_invitations where id = invitation and status = 'pending' for update;
  if not found or not (found_row.inviter = me or public.is_conversation_admin(found_row.conversation_id)) then
    raise exception 'unknown_invitation';
  end if;
  update public.group_invitations set status = 'cancelled', responded_at = now() where id = invitation;
end;
$$;

-- Réponse de l'invité. Acceptée : il devient membre ; renvoie l'identifiant
-- du groupe (`null` si refusée).
create or replace function public.respond_group_invitation(invitation uuid, accept boolean)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  found_row public.group_invitations;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select * into found_row from public.group_invitations
   where id = invitation and invitee = me and status = 'pending' for update;
  if not found then raise exception 'unknown_invitation'; end if;
  if not coalesce(accept, false) then
    update public.group_invitations set status = 'declined', responded_at = now() where id = invitation;
    return null;
  end if;
  if (select count(*) from public.conversation_members where user_id = me) >= 100 then
    raise exception 'too_many_groups';
  end if;
  if (select count(*) from public.conversation_members where conversation_id = found_row.conversation_id) >= 50 then
    raise exception 'group_full';
  end if;
  insert into public.conversation_members (conversation_id, user_id, role, added_by)
  values (found_row.conversation_id, me, 'member', found_row.inviter)
  on conflict do nothing;
  update public.group_invitations set status = 'accepted', responded_at = now() where id = invitation;
  update public.conversations set last_activity_at = now() where id = found_row.conversation_id;
  return found_row.conversation_id;
end;
$$;

-- Nom et image (administrateurs). `new_avatar_path` : dans le dossier du
-- groupe, ou `null` pour l'initiale.
create or replace function public.update_group(conv uuid, new_name text, new_avatar_path text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  clean text := public.clean_group_name(new_name);
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_conversation_admin(conv) then raise exception 'not_group_admin'; end if;
  if clean is null then raise exception 'invalid_group_name'; end if;
  if new_avatar_path is not null
     and (new_avatar_path not like conv::text || '/group/%' or length(new_avatar_path) >= 200 or new_avatar_path like '%..%') then
    raise exception 'invalid_group_avatar';
  end if;
  update public.conversations
     set name = clean, avatar_path = new_avatar_path, updated_at = now()
   where id = conv;
end;
$$;

-- Départ. Dernier administrateur parti : le membre le plus ancien le
-- devient ; plus personne : le groupe est supprimé. Renvoie 'left' ou
-- 'deleted'.
create or replace function public.leave_group(conv uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  -- Verrou du groupe : deux départs simultanés ne laissent pas un groupe
  -- sans administrateur.
  perform 1 from public.conversations where id = conv for update;
  delete from public.conversation_members where conversation_id = conv and user_id = me;
  if not found then raise exception 'not_group_member'; end if;
  if not exists (select 1 from public.conversation_members where conversation_id = conv) then
    delete from public.conversations where id = conv;
    return 'deleted';
  end if;
  if not exists (select 1 from public.conversation_members where conversation_id = conv and role = 'admin') then
    update public.conversation_members set role = 'admin'
     where (conversation_id, user_id) = (
       select conversation_id, user_id from public.conversation_members
        where conversation_id = conv order by joined_at, user_id limit 1
     );
  end if;
  -- Ses invitations encore en attente sont retirées.
  update public.group_invitations set status = 'cancelled', responded_at = now()
   where conversation_id = conv and inviter = me and status = 'pending';
  return 'left';
end;
$$;

-- Suppression du groupe et de tout son contenu (administrateurs).
create or replace function public.delete_group(conv uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_conversation_admin(conv) then raise exception 'not_group_admin'; end if;
  delete from public.conversations where id = conv;
end;
$$;

-- Mes groupes, les plus actifs d'abord.
create or replace function public.my_groups()
returns table (
  id uuid, name text, avatar_path text, my_role text, member_count integer, pending_count integer,
  created_by uuid, created_at timestamptz, joined_at timestamptz, last_activity_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select c.id, c.name, c.avatar_path, me.role,
         (select count(*) from public.conversation_members m where m.conversation_id = c.id)::integer,
         (select count(*) from public.group_invitations i where i.conversation_id = c.id and i.status = 'pending')::integer,
         c.created_by, c.created_at, me.joined_at, c.last_activity_at
    from public.conversation_members me
    join public.conversations c on c.id = me.conversation_id
   where me.user_id = auth.uid()
   order by c.last_activity_at desc, c.id;
$$;

-- Membres d'un groupe (membres seulement) : administrateurs d'abord.
create or replace function public.group_members(conv uuid)
returns table (
  user_id uuid, username text, hub_id text, avatar_path text, role text, joined_at timestamptz,
  is_me boolean, is_friend boolean
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_conversation_member(conv) then raise exception 'not_group_member'; end if;
  return query
    select p.id, p.username::text, p.hub_id, public.shown_avatar(p.id, p.avatar_path), m.role, m.joined_at,
           p.id = auth.uid(), public.are_friends(auth.uid(), p.id)
      from public.conversation_members m
      join public.profiles p on p.id = m.user_id
     where m.conversation_id = conv
     order by m.role = 'admin' desc, m.joined_at, p.id;
end;
$$;

-- Invitations en attente d'un groupe (membres seulement).
create or replace function public.group_pending_invitations(conv uuid)
returns table (
  id uuid, invitee_id uuid, invitee_username text, invitee_avatar_path text,
  inviter_id uuid, inviter_username text, created_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_conversation_member(conv) then raise exception 'not_group_member'; end if;
  return query
    select i.id, ie.id, ie.username::text, public.shown_avatar(ie.id, ie.avatar_path),
           ir.id, ir.username::text, i.created_at
      from public.group_invitations i
      join public.profiles ie on ie.id = i.invitee
      join public.profiles ir on ir.id = i.inviter
     where i.conversation_id = conv and i.status = 'pending'
     order by i.created_at;
end;
$$;

-- Invitations reçues, en attente.
create or replace function public.my_group_invitations()
returns table (
  id uuid, conversation_id uuid, name text, avatar_path text, member_count integer,
  inviter_id uuid, inviter_username text, inviter_avatar_path text, created_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select i.id, c.id, c.name, c.avatar_path,
         (select count(*) from public.conversation_members m where m.conversation_id = c.id)::integer,
         p.id, p.username::text, public.shown_avatar(p.id, p.avatar_path), i.created_at
    from public.group_invitations i
    join public.conversations c on c.id = i.conversation_id
    join public.profiles p on p.id = i.inviter
   where i.invitee = auth.uid() and i.status = 'pending'
   order by i.created_at desc;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'is_conversation_member(uuid)', 'is_conversation_admin(uuid)',
    'create_group(text, uuid[])', 'invite_to_group(uuid, uuid[])', 'cancel_group_invitation(uuid)',
    'respond_group_invitation(uuid, boolean)', 'update_group(uuid, text, text)', 'leave_group(uuid)',
    'delete_group(uuid)', 'my_groups()', 'group_members(uuid)', 'group_pending_invitations(uuid)',
    'my_group_invitations()'
  ] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
end;
$$;

/* ------------------------------------------------------------------ */
/* Confidentialité : réglage « invitations de groupe »                  */
/* ------------------------------------------------------------------ */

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
         group_invites = coalesce(settings ->> 'group_invites', p.group_invites),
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
  -- Invitations fermées : celles en attente sont retirées.
  if saved.group_invites = 'nobody' then
    update public.group_invitations set status = 'cancelled', responded_at = now()
     where invitee = me and status = 'pending';
  end if;
  return saved;
exception
  when check_violation then raise exception 'invalid_settings';
end;
$$;

-- Blocage : les invitations en attente entre les deux joueurs disparaissent.
create or replace function public.cancel_invitations_on_block()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.group_invitations set status = 'cancelled', responded_at = now()
   where status = 'pending'
     and ((inviter = new.blocker and invitee = new.blocked) or (inviter = new.blocked and invitee = new.blocker));
  return new;
end;
$$;
revoke all on function public.cancel_invitations_on_block() from public, anon, authenticated;
create trigger blocks_cancel_group_invitations
  after insert on public.blocks
  for each row execute function public.cancel_invitations_on_block();

/* ------------------------------------------------------------------ */
/* Temps réel                                                          */
/* ------------------------------------------------------------------ */

-- Groupes, membres et invitations, filtrés par RLS ; le launcher relit
-- l'état par les fonctions ci-dessus à chaque événement.
alter table public.conversation_members replica identity full;
alter table public.group_invitations replica identity full;
alter publication supabase_realtime add table public.conversations, public.conversation_members, public.group_invitations;

/* ------------------------------------------------------------------ */
/* Médias de discussion : bucket privé, rangé par groupe                */
/* ------------------------------------------------------------------ */

-- 5 Mio par fichier ; images seulement (pas de SVG).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat-media', 'chat-media', false, 5242880, array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
on conflict (id) do nothing;

-- Identifiant du groupe en tête du chemin (« <uuid>/… »), sinon `null`.
create or replace function public.chat_media_conversation(object_name text)
returns uuid
language sql immutable set search_path = ''
as $$
  select case
    when object_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[^/]+/[^/]+$' and object_name !~ '\.\.'
    then split_part(object_name, '/', 1)::uuid
  end;
$$;

-- Lecture : les membres ; l'image du groupe aussi pour un invité.
create or replace function public.can_read_chat_media(object_name text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.is_conversation_member(public.chat_media_conversation(object_name))
      or (split_part(object_name, '/', 2) = 'group' and exists (
            select 1 from public.group_invitations i
             where i.conversation_id = public.chat_media_conversation(object_name)
               and i.invitee = auth.uid() and i.status = 'pending'
          ));
$$;

-- Image du groupe : administrateurs seulement.
create or replace function public.can_write_group_avatar(object_name text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select split_part(object_name, '/', 2) = 'group'
     and public.is_conversation_admin(public.chat_media_conversation(object_name));
$$;

revoke all on function public.chat_media_conversation(text) from public, anon;
revoke all on function public.can_read_chat_media(text) from public, anon;
revoke all on function public.can_write_group_avatar(text) from public, anon;
grant execute on function public.chat_media_conversation(text) to authenticated;
grant execute on function public.can_read_chat_media(text) to authenticated;
grant execute on function public.can_write_group_avatar(text) to authenticated;

create policy "médias de discussion : lecture par les membres" on storage.objects
  for select to authenticated
  using (bucket_id = 'chat-media' and public.can_read_chat_media(name));

create policy "médias de discussion : image du groupe par les administrateurs" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'chat-media' and public.can_write_group_avatar(name));

create policy "médias de discussion : suppression de l'image du groupe" on storage.objects
  for delete to authenticated
  using (bucket_id = 'chat-media' and public.can_write_group_avatar(name));
