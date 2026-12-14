-- Gaming Hub : discussions de groupe, phase 3 (messagerie en temps réel).
-- À exécuter après 20261223000000_group_roles.sql.
--
-- - Envoi (`send_group_message`, idempotent par `client_id`, 15 messages /
--   10 s au plus), modification et suppression de ses propres messages
--   (suppression « douce » : le texte disparaît, la place reste).
-- - Lecture : `last_read_at` par membre ; non lus = messages texte des autres
--   arrivés depuis, plafonnés à 100 pour rester rapide.
-- - Temps réel : insertions et modifications de `chat_messages` (déjà
--   publiée, RLS vérifiée à chaque événement) ; indicateur de saisie par
--   diffusion éphémère sur un canal privé réservé aux membres.

/* ------------------------------------------------------------------ */
/* Messages : modification et suppression                              */
/* ------------------------------------------------------------------ */

alter table public.chat_messages
  add column if not exists edited_at  timestamptz,
  add column if not exists deleted_at timestamptz;

-- Message texte supprimé : plus de texte.
alter table public.chat_messages drop constraint if exists chat_messages_check;
alter table public.chat_messages add constraint chat_messages_shape_check check (
  (kind = 'system' and sender is null and body is null and system is not null)
  or (kind = 'text' and system is null and (body is not null or deleted_at is not null))
);

-- Modifications visibles en temps réel (ligne complète pour la règle RLS).
alter table public.chat_messages replica identity full;

/* ------------------------------------------------------------------ */
/* Ordre garanti                                                       */
/* ------------------------------------------------------------------ */

-- Heure du prochain message d'un groupe : strictement après le précédent,
-- même pour plusieurs événements écrits dans la même opération (départ puis
-- promotion automatique…) ou sur une horloge peu précise.
create or replace function public.next_message_time(conv uuid)
returns timestamptz
language sql volatile security definer set search_path = ''
as $$
  select greatest(
    clock_timestamp(),
    coalesce((select max(created_at) from public.chat_messages where conversation_id = conv), '-infinity'::timestamptz) + interval '1 microsecond'
  );
$$;
revoke all on function public.next_message_time(uuid) from public, anon, authenticated;

create or replace function public.log_group_event(conv uuid, event text, actor uuid, target uuid default null, extra jsonb default '{}'::jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  at timestamptz := public.next_message_time(conv);
begin
  insert into public.chat_messages (conversation_id, kind, system, created_at)
  values (conv, 'system', jsonb_strip_nulls(jsonb_build_object('event', event, 'actor', actor, 'target', target)) || coalesce(extra, '{}'::jsonb), at);
  update public.conversations set last_activity_at = at where id = conv;
end;
$$;
revoke all on function public.log_group_event(uuid, text, uuid, uuid, jsonb) from public, anon, authenticated;

/* ------------------------------------------------------------------ */
/* État de lecture                                                     */
/* ------------------------------------------------------------------ */

alter table public.conversation_members
  add column if not exists last_read_at timestamptz not null default now();

/* ------------------------------------------------------------------ */
/* Envoi, modification, suppression, lecture                           */
/* ------------------------------------------------------------------ */

-- Ligne renvoyée au launcher (même forme que group_messages).
create or replace function public.group_message_row(m public.chat_messages)
returns table (
  id uuid, conversation_id uuid, sender uuid, sender_username text, sender_avatar_path text,
  kind text, body text, system jsonb, actor_username text, target_username text, created_at timestamptz,
  edited_at timestamptz, deleted_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select m.id, m.conversation_id, m.sender, s.username::text, public.shown_avatar(s.id, s.avatar_path),
         m.kind, case when m.deleted_at is null then m.body end, m.system, a.username::text, t.username::text, m.created_at,
         m.edited_at, m.deleted_at
    from (select 1) one
    left join public.profiles s on s.id = m.sender
    left join public.profiles a on a.id = (m.system ->> 'actor')::uuid
    left join public.profiles t on t.id = (m.system ->> 'target')::uuid;
$$;
revoke all on function public.group_message_row(public.chat_messages) from public, anon, authenticated;

create or replace function public.send_group_message(conv uuid, message_body text, client_id uuid default null)
returns table (
  id uuid, conversation_id uuid, sender uuid, sender_username text, sender_avatar_path text,
  kind text, body text, system jsonb, actor_username text, target_username text, created_at timestamptz,
  edited_at timestamptz, deleted_at timestamptz
)
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  text_body text := btrim(message_body, E' \t\r\n');
  saved public.chat_messages;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if not public.is_conversation_member(conv) then raise exception 'not_group_member'; end if;
  if text_body is null or char_length(text_body) = 0 or char_length(text_body) > 4000 then
    raise exception 'invalid_group_message';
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
  insert into public.chat_messages (id, conversation_id, sender, kind, body, created_at)
  values (coalesce(client_id, gen_random_uuid()), conv, me, 'text', text_body, public.next_message_time(conv))
  returning * into saved;
  update public.conversations c set last_activity_at = saved.created_at where c.id = conv;
  -- Ses propres messages sont lus.
  update public.conversation_members cm set last_read_at = greatest(cm.last_read_at, saved.created_at)
   where cm.conversation_id = conv and cm.user_id = me;
  return query select * from public.group_message_row(saved);
end;
$$;

-- Modification de son propre message (texte, non supprimé).
create or replace function public.edit_group_message(message uuid, body text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  text_body text := btrim(edit_group_message.body, E' \t\r\n');
  found_row public.chat_messages;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select * into found_row from public.chat_messages c where c.id = message for update;
  if not found or found_row.sender is distinct from me or found_row.kind <> 'text' or found_row.deleted_at is not null
     or not public.is_conversation_member(found_row.conversation_id) then
    raise exception 'unknown_message';
  end if;
  if text_body is null or char_length(text_body) = 0 or char_length(text_body) > 4000 then
    raise exception 'invalid_group_message';
  end if;
  if text_body = found_row.body then return; end if;
  update public.chat_messages c set body = text_body, edited_at = clock_timestamp() where c.id = message;
end;
$$;

-- Suppression de son propre message : le texte est effacé, la place reste
-- (« Message supprimé »).
create or replace function public.delete_group_message(message uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  found_row public.chat_messages;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select * into found_row from public.chat_messages c where c.id = message for update;
  if not found or found_row.sender is distinct from me or found_row.kind <> 'text'
     or not public.is_conversation_member(found_row.conversation_id) then
    raise exception 'unknown_message';
  end if;
  if found_row.deleted_at is not null then return; end if;
  update public.chat_messages c set body = null, deleted_at = clock_timestamp() where c.id = message;
end;
$$;

-- Groupe lu jusqu'à maintenant.
create or replace function public.mark_group_read(conv uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  update public.conversation_members set last_read_at = greatest(last_read_at, clock_timestamp())
   where conversation_id = conv and user_id = auth.uid();
  if not found then raise exception 'not_group_member'; end if;
end;
$$;

/* ------------------------------------------------------------------ */
/* Lecture : historique et liste des groupes                           */
/* ------------------------------------------------------------------ */

drop function if exists public.group_messages(uuid, timestamptz, uuid, integer);
create function public.group_messages(
  conv uuid, before_at timestamptz default null, before_id uuid default null, max_count integer default 50
)
returns table (
  id uuid, conversation_id uuid, sender uuid, sender_username text, sender_avatar_path text,
  kind text, body text, system jsonb, actor_username text, target_username text, created_at timestamptz,
  edited_at timestamptz, deleted_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_conversation_member(conv) then raise exception 'not_group_member'; end if;
  return query
    select r.*
      from (
        select m as msg, m.created_at as at, m.id as mid from public.chat_messages m
         where m.conversation_id = conv
           and (before_at is null or (m.created_at, m.id) < (before_at, coalesce(before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
         order by m.created_at desc, m.id desc
         limit least(greatest(coalesce(max_count, 50), 1), 100)
      ) page
      cross join lateral public.group_message_row(page.msg) r
     order by r.created_at desc, r.id desc;
end;
$$;

-- Mes groupes, les plus actifs d'abord, avec le dernier message texte et
-- le nombre de non lus.
drop function if exists public.my_groups();
create function public.my_groups()
returns table (
  id uuid, name text, avatar_path text, my_role text, member_count integer, pending_count integer,
  created_by uuid, created_at timestamptz, joined_at timestamptz, last_activity_at timestamptz,
  last_read_at timestamptz, unread_count integer,
  last_message_id uuid, last_body text, last_sender_username text, last_from_me boolean, last_at timestamptz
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
         l.id, l.body, p.username::text, l.sender = me.user_id, l.created_at
    from public.conversation_members me
    join public.conversations c on c.id = me.conversation_id
    left join lateral (
      select t.id, t.body, t.sender, t.created_at from public.chat_messages t
       where t.conversation_id = c.id and t.kind = 'text' and t.deleted_at is null
       order by t.created_at desc, t.id desc
       limit 1
    ) l on true
    left join public.profiles p on p.id = l.sender
   where me.user_id = auth.uid()
   order by c.last_activity_at desc, c.id;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'send_group_message(uuid, text, uuid)', 'edit_group_message(uuid, text)', 'delete_group_message(uuid)',
    'mark_group_read(uuid)', 'group_messages(uuid, timestamptz, uuid, integer)', 'my_groups()'
  ] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
end;
$$;

/* ------------------------------------------------------------------ */
/* Indicateur de saisie                                                */
/* ------------------------------------------------------------------ */

-- Canal privé « group-typing:<id du groupe> », ouvert aux membres. Rien
-- n'est enregistré.
create or replace function public.can_use_group_typing_topic(topic text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
begin
  if topic is null or topic !~ '^group-typing:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then return false; end if;
  return public.is_conversation_member(split_part(topic, ':', 2)::uuid);
end;
$$;
revoke all on function public.can_use_group_typing_topic(text) from public, anon;
grant execute on function public.can_use_group_typing_topic(text) to authenticated;

create policy "frappe de groupe : écoute réservée aux membres" on realtime.messages
  for select to authenticated
  using (realtime.messages.extension = 'broadcast' and public.can_use_group_typing_topic(realtime.topic()));

create policy "frappe de groupe : envoi réservé aux membres" on realtime.messages
  for insert to authenticated
  with check (realtime.messages.extension = 'broadcast' and public.can_use_group_typing_topic(realtime.topic()));
