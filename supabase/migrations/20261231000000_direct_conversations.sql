-- Gaming Hub : phase 10, messages privés dans le modèle commun des conversations.
-- À exécuter après 20261230000000_group_hardening.sql.
--
-- Une conversation privée est une conversation `kind = 'direct'` à deux
-- membres (une seule par paire : `direct_key`). Ses messages sont dans
-- `chat_messages` : images, GIF, stickers, réactions, réponses, modification,
-- suppression, recherche, sourdine, épinglage et archives fonctionnent comme
-- dans les groupes, avec les mêmes fonctions.
--
-- Règles propres au privé, vérifiées par le serveur :
-- - ouvrir une conversation exige l'amitié (et aucun blocage) ;
-- - écrire et déposer une image exigent l'amitié, aucun blocage et que l'ami
--   accepte les messages (confidentialité) ; réagir exige l'amitié ;
-- - l'historique reste lisible après une amitié retirée (lecture seule) ;
-- - pas de nom, d'image, d'invitation, de rôle ni de départ ;
-- - un compte supprimé emporte la conversation (comme avant).
--
-- Les anciens messages (`messages`) sont copiés (mêmes identifiants, mêmes
-- dates, lu / non lu conservé). La table reste en archive. Les anciennes
-- versions du launcher continuent d'envoyer et de lire par `send_message`,
-- `conversation_messages`, `my_conversations` et `mark_conversation_read`,
-- réécrites sur le nouveau modèle ; `my_groups` ne leur renvoie que les groupes.

/* ------------------------------------------------------------------ */
/* Schéma                                                              */
/* ------------------------------------------------------------------ */

alter table public.conversations drop constraint conversations_kind_check;
alter table public.conversations alter column name drop not null;
alter table public.conversations add column direct_key text unique;
alter table public.conversations add constraint conversations_kind_check check (
  (kind = 'group' and name is not null and direct_key is null)
  or (kind = 'direct' and name is null and avatar_path is null
      and direct_key ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
);

-- Clé d'une paire : identifiants triés.
create function public.direct_key_of(a uuid, b uuid)
returns text
language sql immutable set search_path = ''
as $$
  select least(a, b)::text || ':' || greatest(a, b)::text;
$$;

-- L'autre membre d'une conversation privée.
create function public.direct_partner(conv uuid, me uuid)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select m.user_id from public.conversation_members m
   where m.conversation_id = conv and m.user_id <> me
   limit 1;
$$;

-- Pourquoi `me` ne peut pas écrire dans cette conversation (`null` : il peut ;
-- toujours `null` pour un groupe) : 'not_friends' ou 'messages_closed'.
create function public.direct_block_reason(conv uuid, me uuid)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  partner uuid;
begin
  if (select c.kind from public.conversations c where c.id = conv) is distinct from 'direct' then return null; end if;
  partner := public.direct_partner(conv, me);
  if partner is null or not exists (
    select 1 from public.friendships f where f.user_a = least(me, partner) and f.user_b = greatest(me, partner)
  ) or public.is_blocked(me, partner) then
    return 'not_friends';
  end if;
  if coalesce((select s.messages from public.privacy_settings s where s.user_id = partner), 'friends') = 'nobody' then
    return 'messages_closed';
  end if;
  return null;
end;
$$;

revoke all on function public.direct_key_of(uuid, uuid) from public, anon, authenticated;
revoke all on function public.direct_partner(uuid, uuid) from public, anon, authenticated;
revoke all on function public.direct_block_reason(uuid, uuid) from public, anon, authenticated;

-- Un membre parti (compte supprimé) : la conversation privée disparaît.
create function public.drop_direct_on_member_delete()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.conversations c where c.id = old.conversation_id and c.kind = 'direct';
  return old;
end;
$$;
revoke all on function public.drop_direct_on_member_delete() from public, anon, authenticated;

create trigger conversation_members_drop_direct
  after delete on public.conversation_members
  for each row execute function public.drop_direct_on_member_delete();

/* ------------------------------------------------------------------ */
/* Ouverture                                                           */
/* ------------------------------------------------------------------ */

-- Conversation privée avec un ami : existante, ou créée (amis seulement).
create function public.open_direct(friend uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  key text;
  conv uuid;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if friend is null or friend = me then raise exception 'invalid_target'; end if;
  key := public.direct_key_of(me, friend);
  select c.id into conv from public.conversations c where c.direct_key = key;
  if found then return conv; end if;
  if not public.are_friends(me, friend) or public.is_blocked(me, friend) then raise exception 'not_friends'; end if;
  insert into public.conversations (kind, direct_key, created_by) values ('direct', key, me)
  on conflict (direct_key) do nothing
  returning id into conv;
  if conv is null then
    -- Ouverte au même instant par l'ami.
    select c.id into conv from public.conversations c where c.direct_key = key;
    return conv;
  end if;
  insert into public.conversation_members (conversation_id, user_id, role, added_by)
  values (conv, me, 'member', me), (conv, friend, 'member', me);
  return conv;
end;
$$;

/* ------------------------------------------------------------------ */
/* Groupes : règles réservées aux groupes                              */
/* ------------------------------------------------------------------ */

-- Limites de groupes : seuls les groupes comptent (pas les conversations privées).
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
  if (select count(*) from public.conversations where created_by = me and kind = 'group' and created_at > now() - interval '24 hours') >= 10 then
    raise exception 'too_many_groups';
  end if;
  if (select count(*) from public.conversation_members m join public.conversations c on c.id = m.conversation_id
       where m.user_id = me and c.kind = 'group') >= 100 then
    raise exception 'too_many_groups';
  end if;
  insert into public.conversations (kind, name, created_by) values ('group', clean, me) returning id into conv;
  insert into public.conversation_members (conversation_id, user_id, role, added_by) values (conv, me, 'admin', me);
  perform public.log_group_event(conv, 'created', me, null, jsonb_build_object('name', clean));
  select coalesce(jsonb_agg(jsonb_build_object('user_id', r.user_id, 'outcome', r.outcome)), '[]'::jsonb) into results
    from public.group_invite_many(conv, me, invitees) r;
  return jsonb_build_object('id', conv, 'results', results);
end;
$$;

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
  if (select count(*) from public.conversation_members m join public.conversations c on c.id = m.conversation_id
       where m.user_id = me and c.kind = 'group') >= 100 then
    raise exception 'too_many_groups';
  end if;
  if (select count(*) from public.conversation_members where conversation_id = found_row.conversation_id) >= 50 then
    raise exception 'group_full';
  end if;
  insert into public.conversation_members (conversation_id, user_id, role, added_by)
  values (found_row.conversation_id, me, 'member', found_row.inviter)
  on conflict do nothing;
  update public.group_invitations set status = 'accepted', responded_at = now() where id = invitation;
  perform public.log_group_event(found_row.conversation_id, 'joined', found_row.inviter, me);
  return found_row.conversation_id;
end;
$$;

-- On ne quitte pas une conversation privée (les autres actions de groupe sont
-- réservées aux administrateurs, rôle qu'aucun membre d'une conversation
-- privée n'a).
create or replace function public.leave_group(conv uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  heir uuid;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if (select kind from public.conversations where id = conv) = 'direct' then raise exception 'not_a_group'; end if;
  perform 1 from public.conversations where id = conv for update;
  delete from public.conversation_members where conversation_id = conv and user_id = me;
  if not found then raise exception 'not_group_member'; end if;
  if not exists (select 1 from public.conversation_members where conversation_id = conv) then
    delete from public.conversations where id = conv;
    return 'deleted';
  end if;
  perform public.log_group_event(conv, 'left', me);
  if not exists (select 1 from public.conversation_members where conversation_id = conv and role = 'admin') then
    select user_id into heir from public.conversation_members
     where conversation_id = conv order by joined_at, user_id limit 1;
    update public.conversation_members set role = 'admin' where conversation_id = conv and user_id = heir;
    perform public.log_group_event(conv, 'promoted', null, heir);
  end if;
  update public.group_invitations set status = 'cancelled', responded_at = now()
   where conversation_id = conv and inviter = me and status = 'pending';
  return 'left';
end;
$$;

/* ------------------------------------------------------------------ */
/* Écriture : règles du privé                                          */
/* ------------------------------------------------------------------ */

create or replace function public.send_group_message(
  conv uuid, message_body text, client_id uuid default null, images jsonb default '[]'::jsonb,
  gif_choice jsonb default null, sticker_choice text default null, reply_to_id uuid default null
)
returns table (
  id uuid, conversation_id uuid, sender uuid, sender_username text, sender_avatar_path text,
  kind text, body text, system jsonb, actor_username text, target_username text, created_at timestamptz,
  edited_at timestamptz, deleted_at timestamptz, attachments jsonb, gif jsonb, sticker text,
  reactions jsonb, reply jsonb
)
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  text_body text := nullif(btrim(coalesce(message_body, ''), E' \t\r\n'), '');
  items jsonb := coalesce(images, '[]'::jsonb);
  gif_ref jsonb := gif_choice;
  sticker_ref text := nullif(sticker_choice, '');
  item jsonb;
  item_path text;
  item_width integer;
  item_height integer;
  stored record;
  saved public.chat_messages;
  n integer;
  pos integer := 0;
  refused text;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if not public.is_conversation_member(conv) then raise exception 'not_group_member'; end if;
  refused := public.direct_block_reason(conv, me);
  if refused is not null then raise exception '%', refused; end if;
  if jsonb_typeof(items) <> 'array' then raise exception 'invalid_attachment'; end if;
  n := jsonb_array_length(items);
  if n > 4 then raise exception 'too_many_attachments'; end if;
  if gif_ref is not null and jsonb_typeof(gif_ref) = 'null' then gif_ref := null; end if;
  if sticker_ref is not null then
    if not exists (select 1 from public.stickers s where s.id = sticker_ref and s.active) then raise exception 'unknown_sticker'; end if;
    if text_body is not null or n > 0 or gif_ref is not null then raise exception 'invalid_sticker'; end if;
  elsif gif_ref is not null then
    if jsonb_typeof(gif_ref) = 'object' and jsonb_typeof(gif_ref -> 'title') = 'string' then
      gif_ref := jsonb_set(gif_ref, '{title}', to_jsonb(left(btrim(regexp_replace(gif_ref ->> 'title', '[[:cntrl:]]', '', 'g')), 120)));
    elsif jsonb_typeof(gif_ref) = 'object' and not gif_ref ? 'title' then
      gif_ref := gif_ref || '{"title": ""}'::jsonb;
    end if;
    if not public.is_valid_gif(gif_ref) then raise exception 'invalid_gif'; end if;
    if text_body is not null or n > 0 then raise exception 'invalid_gif'; end if;
  elsif (text_body is null and n = 0) or char_length(coalesce(text_body, '')) > 4000 then
    raise exception 'invalid_group_message';
  end if;
  if reply_to_id is not null and not exists (
    select 1 from public.chat_messages q where q.id = reply_to_id and q.conversation_id = conv and q.kind = 'text'
  ) then
    raise exception 'invalid_reply';
  end if;
  -- Déjà reçu (nouvel essai après une coupure) : le message enregistré.
  if client_id is not null then
    select * into saved from public.chat_messages c where c.id = client_id;
    if found then
      if saved.sender is distinct from me or saved.conversation_id <> conv then raise exception 'invalid_group_message'; end if;
      return query select * from public.group_message_row(saved);
      return;
    end if;
  end if;
  if (select count(*) from public.chat_messages c where c.sender = me and c.created_at > now() - interval '10 seconds') >= 15 then
    raise exception 'too_fast';
  end if;
  if n > 0 and (
    select count(*) from public.message_attachments f where f.uploaded_by = me and f.created_at > now() - interval '1 minute'
  ) + n > 20 then
    raise exception 'too_many_images';
  end if;

  insert into public.chat_messages (id, conversation_id, sender, kind, body, attachment_count, gif, sticker, reply_to, created_at)
  values (coalesce(client_id, gen_random_uuid()), conv, me, 'text', text_body, n, gif_ref, sticker_ref, reply_to_id, public.next_message_time(conv))
  returning * into saved;

  for item in select value from jsonb_array_elements(items) loop
    item_path := item ->> 'path';
    if item_path is null or not public.is_message_media_path(item_path)
       or public.chat_media_conversation(item_path) is distinct from conv then
      raise exception 'invalid_attachment';
    end if;
    begin
      item_width := (item ->> 'width')::integer;
      item_height := (item ->> 'height')::integer;
    exception when others then
      raise exception 'invalid_attachment';
    end;
    if item_width is null or item_height is null or item_width not between 1 and 10000 or item_height not between 1 and 10000 then
      raise exception 'invalid_attachment';
    end if;
    select o.metadata ->> 'mimetype' as mime, (o.metadata ->> 'size')::bigint as size into stored
      from storage.objects o
     where o.bucket_id = 'chat-media' and o.name = item_path and o.owner_id = me::text;
    if not found or stored.mime is null or stored.mime not in ('image/png', 'image/jpeg', 'image/webp', 'image/gif')
       or stored.size is null or stored.size not between 1 and 5242880 then
      raise exception 'invalid_attachment';
    end if;
    if exists (select 1 from public.message_attachments f where f.storage_path = item_path) then
      raise exception 'invalid_attachment';
    end if;
    insert into public.message_attachments (message_id, conversation_id, storage_path, mime, width, height, bytes, position, uploaded_by)
    values (saved.id, conv, item_path, stored.mime, item_width, item_height, stored.size, pos, me);
    pos := pos + 1;
  end loop;

  update public.conversations c set last_activity_at = saved.created_at where c.id = conv;
  update public.conversation_members cm set last_read_at = greatest(cm.last_read_at, saved.created_at)
   where cm.conversation_id = conv and cm.user_id = me;
  return query select * from public.group_message_row(saved);
end;
$$;

-- Réagir dans une conversation privée : amis seulement (pas de blocage).
create or replace function public.toggle_group_reaction(message uuid, emoji text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  target public.chat_messages;
  value text := btrim(coalesce(toggle_group_reaction.emoji, ''));
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select * into target from public.chat_messages c where c.id = message;
  if not found or target.kind <> 'text' or target.deleted_at is not null
     or not public.is_conversation_member(target.conversation_id) then
    raise exception 'unknown_message';
  end if;
  if public.direct_block_reason(target.conversation_id, me) = 'not_friends' then raise exception 'not_friends'; end if;
  if not public.is_reaction_emoji(value) then raise exception 'invalid_reaction'; end if;
  if (select count(*) from public.reaction_events e where e.user_id = me and e.created_at > now() - interval '1 minute') >= 60 then
    raise exception 'too_fast';
  end if;
  insert into public.reaction_events (user_id) values (me);
  delete from public.reaction_events e where e.user_id = me and e.created_at < now() - interval '10 minutes';

  if exists (select 1 from public.message_reactions r where r.message_id = message and r.user_id = me and r.emoji = value) then
    delete from public.message_reactions r where r.message_id = message and r.user_id = me and r.emoji = value;
  else
    if (select count(*) from public.message_reactions r where r.message_id = message and r.user_id = me) >= 10 then
      raise exception 'too_many_reactions';
    end if;
    if not exists (select 1 from public.message_reactions r where r.message_id = message and r.emoji = value)
       and (select count(distinct r.emoji) from public.message_reactions r where r.message_id = message) >= 20 then
      raise exception 'too_many_reactions';
    end if;
    insert into public.message_reactions (message_id, conversation_id, user_id, emoji)
    values (message, target.conversation_id, me, value);
  end if;
  return public.reaction_summary(message);
end;
$$;

-- Dépôt d'image : dans une conversation privée, seulement si l'on peut y écrire.
create or replace function public.can_upload_message_media(object_name text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.is_message_media_path(object_name)
     and public.is_conversation_member(public.chat_media_conversation(object_name))
     and public.direct_block_reason(public.chat_media_conversation(object_name), auth.uid()) is null;
$$;

/* ------------------------------------------------------------------ */
/* Listes                                                              */
/* ------------------------------------------------------------------ */

-- Anciennes versions du launcher : groupes seulement.
create or replace function public.my_groups()
returns table (
  id uuid, name text, avatar_path text, my_role text, member_count integer, pending_count integer,
  created_by uuid, created_at timestamptz, joined_at timestamptz, last_activity_at timestamptz,
  last_read_at timestamptz, unread_count integer,
  last_message_id uuid, last_body text, last_sender_username text, last_from_me boolean, last_at timestamptz,
  last_attachment_count integer, last_gif boolean, last_sticker text,
  muted_until timestamptz, pinned_at timestamptz, archived_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select c.id, c.name, c.avatar_path, me.role,
         (select count(*) from public.conversation_members m where m.conversation_id = c.id)::integer,
         (select count(*) from public.group_invitations i where i.conversation_id = c.id and i.status = 'pending')::integer,
         c.created_by, c.created_at, me.joined_at, c.last_activity_at,
         me.last_read_at,
         (select count(*) from (
            select 1 from public.chat_messages u
             where u.conversation_id = c.id and u.kind = 'text' and u.deleted_at is null
               and u.sender is distinct from me.user_id and u.created_at > me.last_read_at
             limit 100
          ) unread)::integer,
         l.id, l.body, p.username::text, l.sender = me.user_id, l.created_at, l.attachment_count::integer, l.gif is not null, l.sticker,
         case when pr.muted_until > now() then pr.muted_until end, pr.pinned_at, pr.archived_at
    from public.conversation_members me
    join public.conversations c on c.id = me.conversation_id and c.kind = 'group'
    left join public.conversation_prefs pr on pr.conversation_id = c.id and pr.user_id = me.user_id
    left join lateral (
      select t.id, t.body, t.sender, t.created_at, t.attachment_count, t.gif, t.sticker from public.chat_messages t
       where t.conversation_id = c.id and t.kind = 'text' and t.deleted_at is null
       order by t.created_at desc, t.id desc
       limit 1
    ) l on true
    left join public.profiles p on p.id = l.sender
   where me.user_id = auth.uid()
   order by c.last_activity_at desc, c.id;
$$;

-- Groupes et conversations privées (le launcher n'affiche pas dans la liste
-- une conversation privée encore vide). `partner_*` : l'autre membre
-- (avatar et statut selon sa confidentialité ; hors ligne s'il n'est plus un
-- ami) ; `partner_read_at` : jusqu'où il a lu (accusé « Lu »).
create function public.my_chats()
returns table (
  id uuid, kind text, name text, avatar_path text, my_role text, member_count integer, pending_count integer,
  created_by uuid, created_at timestamptz, joined_at timestamptz, last_activity_at timestamptz,
  last_read_at timestamptz, unread_count integer,
  last_message_id uuid, last_body text, last_sender_username text, last_from_me boolean, last_at timestamptz,
  last_attachment_count integer, last_gif boolean, last_sticker text,
  muted_until timestamptz, pinned_at timestamptz, archived_at timestamptz,
  partner_id uuid, partner_username text, partner_hub_id text, partner_avatar_path text,
  partner_status text, partner_is_friend boolean, partner_read_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select c.id, c.kind, c.name, c.avatar_path, me.role,
         (select count(*) from public.conversation_members m where m.conversation_id = c.id)::integer,
         (select count(*) from public.group_invitations i where i.conversation_id = c.id and i.status = 'pending')::integer,
         c.created_by, c.created_at, me.joined_at, c.last_activity_at,
         me.last_read_at,
         (select count(*) from (
            select 1 from public.chat_messages u
             where u.conversation_id = c.id and u.kind = 'text' and u.deleted_at is null
               and u.sender is distinct from me.user_id and u.created_at > me.last_read_at
             limit 100
          ) unread)::integer,
         l.id, l.body, p.username::text, l.sender = me.user_id, l.created_at, l.attachment_count::integer, l.gif is not null, l.sticker,
         case when pr.muted_until > now() then pr.muted_until end, pr.pinned_at, pr.archived_at,
         d.id, d.username::text, d.hub_id, case when d.id is not null then public.shown_avatar(d.id, d.avatar_path) end,
         case when d.id is null then null when f.friend then public.shown_status(d.id) else 'offline' end,
         case when d.id is not null then f.friend end,
         dm.last_read_at
    from public.conversation_members me
    join public.conversations c on c.id = me.conversation_id
    left join public.conversation_prefs pr on pr.conversation_id = c.id and pr.user_id = me.user_id
    left join lateral (
      select t.id, t.body, t.sender, t.created_at, t.attachment_count, t.gif, t.sticker from public.chat_messages t
       where t.conversation_id = c.id and t.kind = 'text' and t.deleted_at is null
       order by t.created_at desc, t.id desc
       limit 1
    ) l on true
    left join public.profiles p on p.id = l.sender
    left join public.conversation_members dm on c.kind = 'direct' and dm.conversation_id = c.id and dm.user_id <> me.user_id
    left join public.profiles d on d.id = dm.user_id
    left join lateral (select public.are_friends(me.user_id, d.id) as friend) f on d.id is not null
   where me.user_id = auth.uid()
   order by c.last_activity_at desc, c.id;
$$;

/* ------------------------------------------------------------------ */
/* Anciennes versions du launcher                                      */
/* ------------------------------------------------------------------ */

-- Texte montré par une ancienne version pour un message du nouveau modèle.
create function public.legacy_body(m public.chat_messages)
returns text
language sql immutable set search_path = ''
as $$
  select coalesce(m.body,
    case when m.sticker is not null then 'Sticker'
         when m.gif is not null then 'GIF'
         when m.attachment_count > 1 then '📷 ' || m.attachment_count || ' images'
         else '📷 Image' end);
$$;
revoke all on function public.legacy_body(public.chat_messages) from public, anon, authenticated;

create or replace function public.send_message(target uuid, body text, client_id uuid default null)
returns public.messages
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  text_body text := btrim(body, E' \t\r\n');
  conv uuid;
  saved public.chat_messages;
  refused text;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if target is null or target = me then raise exception 'invalid_target'; end if;
  if text_body is null or char_length(text_body) = 0 or char_length(text_body) > 2000 then
    raise exception 'invalid_message';
  end if;
  conv := public.open_direct(target);
  -- Déjà reçu (nouvel essai) : on renvoie le message enregistré.
  if client_id is not null then
    select * into saved from public.chat_messages c where c.id = client_id;
    if found then
      if saved.sender is distinct from me or saved.conversation_id <> conv then raise exception 'invalid_message'; end if;
      return row(saved.id, me, target, public.legacy_body(saved), saved.created_at, null::timestamptz)::public.messages;
    end if;
  end if;
  refused := public.direct_block_reason(conv, me);
  if refused is not null then raise exception '%', refused; end if;
  if (select count(*) from public.chat_messages c where c.sender = me and c.created_at > now() - interval '10 seconds') >= 15 then
    raise exception 'too_fast';
  end if;
  insert into public.chat_messages (id, conversation_id, sender, kind, body, created_at)
  values (coalesce(client_id, gen_random_uuid()), conv, me, 'text', text_body, public.next_message_time(conv))
  returning * into saved;
  update public.conversations c set last_activity_at = saved.created_at where c.id = conv;
  update public.conversation_members cm set last_read_at = greatest(cm.last_read_at, saved.created_at)
   where cm.conversation_id = conv and cm.user_id = me;
  return row(saved.id, me, target, saved.body, saved.created_at, null::timestamptz)::public.messages;
end;
$$;

create or replace function public.mark_conversation_read(friend uuid)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  conv uuid;
  changed integer;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select c.id into conv from public.conversations c where c.direct_key = public.direct_key_of(me, friend);
  if conv is null or not public.is_conversation_member(conv) then return 0; end if;
  select count(*) into changed from public.chat_messages u, public.conversation_members cm
   where cm.conversation_id = conv and cm.user_id = me
     and u.conversation_id = conv and u.kind = 'text' and u.deleted_at is null
     and u.sender = friend and u.created_at > cm.last_read_at;
  perform public.mark_group_read(conv);
  return changed;
end;
$$;

create or replace function public.my_conversations()
returns table (
  partner_id uuid, username text, hub_id text, avatar_path text, is_friend boolean, status text,
  last_id uuid, last_body text, last_at timestamptz, last_outgoing boolean, last_read_at timestamptz,
  unread integer
)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.username::text, p.hub_id, public.shown_avatar(p.id, p.avatar_path),
         public.are_friends(auth.uid(), p.id),
         case when public.are_friends(auth.uid(), p.id) then public.shown_status(p.id) else 'offline' end,
         l.id, public.legacy_body(l), l.created_at, l.sender = auth.uid(),
         case when l.sender = auth.uid() and other.last_read_at >= l.created_at then other.last_read_at
              when l.sender <> auth.uid() and me.last_read_at >= l.created_at then me.last_read_at end,
         (select count(*) from public.chat_messages u
           where u.conversation_id = c.id and u.kind = 'text' and u.deleted_at is null
             and u.sender = p.id and u.created_at > me.last_read_at)::integer
    from public.conversation_members me
    join public.conversations c on c.id = me.conversation_id and c.kind = 'direct'
    join public.conversation_members other on other.conversation_id = c.id and other.user_id <> me.user_id
    join public.profiles p on p.id = other.user_id
    join lateral (
      select t.* from public.chat_messages t
       where t.conversation_id = c.id and t.kind = 'text' and t.deleted_at is null
       order by t.created_at desc, t.id desc
       limit 1
    ) l on true
   where me.user_id = auth.uid()
   order by l.created_at desc;
$$;

create or replace function public.conversation_messages(
  friend uuid, before_at timestamptz default null, before_id uuid default null, max_count integer default 50
)
returns setof public.messages
language sql stable security definer set search_path = ''
as $$
  select m.id, m.sender, case when m.sender = auth.uid() then friend else auth.uid() end, public.legacy_body(m), m.created_at,
         case when m.sender = auth.uid() and other.last_read_at >= m.created_at then other.last_read_at
              when m.sender <> auth.uid() and me.last_read_at >= m.created_at then me.last_read_at end
    from public.conversations c
    join public.conversation_members me on me.conversation_id = c.id and me.user_id = auth.uid()
    join public.conversation_members other on other.conversation_id = c.id and other.user_id = friend
    join public.chat_messages m on m.conversation_id = c.id and m.kind = 'text' and m.deleted_at is null
   where c.direct_key = public.direct_key_of(auth.uid(), friend)
     and (before_at is null or (m.created_at, m.id) < (before_at, coalesce(before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
   order by m.created_at desc, m.id desc
   limit least(greatest(coalesce(max_count, 50), 1), 100);
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array['open_direct(uuid)', 'my_chats()'] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
end;
$$;

/* ------------------------------------------------------------------ */
/* Reprise des anciens messages                                        */
/* ------------------------------------------------------------------ */

insert into public.conversations (kind, direct_key, created_by, created_at, updated_at, last_activity_at)
select 'direct', public.direct_key_of(m.sender, m.receiver),
       (array_agg(m.sender order by m.created_at, m.id))[1], min(m.created_at), max(m.created_at), max(m.created_at)
  from public.messages m
 group by public.direct_key_of(m.sender, m.receiver)
on conflict (direct_key) do nothing;

-- Lu jusqu'au premier message non lu (exclu), sinon jusqu'au dernier message.
insert into public.conversation_members (conversation_id, user_id, role, joined_at, added_by, last_read_at)
select c.id, u.user_id, 'member', c.created_at, c.created_by,
       coalesce(
         (select min(r.created_at) - interval '1 microsecond' from public.messages r
           where r.receiver = u.user_id and public.direct_key_of(r.sender, r.receiver) = c.direct_key and r.read_at is null),
         c.last_activity_at)
  from public.conversations c
 cross join lateral (values (split_part(c.direct_key, ':', 1)::uuid), (split_part(c.direct_key, ':', 2)::uuid)) u(user_id)
 where c.kind = 'direct'
   and exists (select 1 from public.profiles p where p.id = u.user_id)
on conflict do nothing;

insert into public.chat_messages (id, conversation_id, sender, kind, body, created_at)
select m.id, c.id, m.sender, 'text', m.body, m.created_at
  from public.messages m
  join public.conversations c on c.direct_key = public.direct_key_of(m.sender, m.receiver)
on conflict (id) do nothing;
