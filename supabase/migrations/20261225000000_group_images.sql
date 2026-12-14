-- Gaming Hub : discussions de groupe, phase 4 (images).
-- À exécuter après 20261224000000_group_messaging.sql.
--
-- - Fichiers : bucket privé « chat-media », chemin « <groupe>/m/<uuid>.<ext> »,
--   déposés par un membre avant l'envoi. Jamais de binaire en base.
-- - Métadonnées : table `message_attachments` (une ligne par image, 4 par
--   message au plus), supprimées avec le message.
-- - Envoi : `send_group_message` accepte des pièces jointes et vérifie
--   chacune (chemin du groupe, fichier présent, déposé par l'expéditeur,
--   type et taille autorisés, pas déjà utilisé) ; 20 images par minute au plus.
-- - Suppression d'un message : les métadonnées disparaissent et la fonction
--   renvoie les chemins à effacer du stockage (l'auteur et les
--   administrateurs du groupe en ont le droit).

/* ------------------------------------------------------------------ */
/* Limites (gardées identiques dans src/services/groupService.ts)       */
/* ------------------------------------------------------------------ */

create or replace function public.chat_media_limits()
returns jsonb
language sql immutable set search_path = ''
as $$
  select jsonb_build_object(
    'max_bytes', 5242880,          -- 5 Mio par image (= limite du bucket)
    'max_per_message', 4,
    'max_per_minute', 20,
    'max_dimension', 10000,
    'mime_types', jsonb_build_array('image/png', 'image/jpeg', 'image/webp', 'image/gif')
  );
$$;
grant execute on function public.chat_media_limits() to authenticated;

/* ------------------------------------------------------------------ */
/* Pièces jointes                                                      */
/* ------------------------------------------------------------------ */

create table public.message_attachments (
  id              uuid primary key default gen_random_uuid(),
  message_id      uuid not null references public.chat_messages (id) on delete cascade,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  storage_path    text not null unique,
  mime            text not null check (mime in ('image/png', 'image/jpeg', 'image/webp', 'image/gif')),
  width           integer not null check (width between 1 and 10000),
  height          integer not null check (height between 1 and 10000),
  bytes           integer not null check (bytes between 1 and 5242880),
  position        smallint not null default 0 check (position between 0 and 3),
  uploaded_by     uuid references public.profiles (id) on delete set null,
  created_at      timestamptz not null default now()
);
create index message_attachments_message on public.message_attachments (message_id, position);
create index message_attachments_uploader on public.message_attachments (uploaded_by, created_at desc);

alter table public.message_attachments enable row level security;
revoke all on public.message_attachments from anon, authenticated;
grant select on public.message_attachments to authenticated;
create policy "pièces jointes lisibles des membres" on public.message_attachments
  for select to authenticated using (public.is_conversation_member(conversation_id));

-- Nombre d'images du message : visible dans l'événement temps réel, le
-- launcher sait qu'il doit relire le message.
alter table public.chat_messages add column if not exists attachment_count smallint not null default 0;

-- Message texte : un texte, des images, ou supprimé (vérifié par l'envoi).
alter table public.chat_messages drop constraint if exists chat_messages_shape_check;
alter table public.chat_messages add constraint chat_messages_shape_check check (
  (kind = 'system' and sender is null and body is null and system is not null)
  or (kind = 'text' and system is null and (body is not null or deleted_at is not null or attachment_count > 0))
);

/* ------------------------------------------------------------------ */
/* Stockage : images des messages                                      */
/* ------------------------------------------------------------------ */

-- Image de message : « <groupe>/m/<uuid>.<png|jpg|webp|gif> ».
create or replace function public.is_message_media_path(object_name text)
returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(object_name ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/m/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|webp|gif)$', false);
$$;

-- Dépôt : tout membre du groupe, dans le dossier « m ».
create or replace function public.can_upload_message_media(object_name text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.is_message_media_path(object_name)
     and public.is_conversation_member(public.chat_media_conversation(object_name));
$$;

-- Effacement : celui qui l'a déposé (tant qu'il est membre) ou un administrateur.
create or replace function public.can_delete_message_media(object_name text, object_owner text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.is_message_media_path(object_name)
     and (
       public.is_conversation_admin(public.chat_media_conversation(object_name))
       or (object_owner = auth.uid()::text and public.is_conversation_member(public.chat_media_conversation(object_name)))
     );
$$;

revoke all on function public.is_message_media_path(text) from public, anon;
revoke all on function public.can_upload_message_media(text) from public, anon;
revoke all on function public.can_delete_message_media(text, text) from public, anon;
grant execute on function public.is_message_media_path(text) to authenticated;
grant execute on function public.can_upload_message_media(text) to authenticated;
grant execute on function public.can_delete_message_media(text, text) to authenticated;

create policy "médias de discussion : images des messages par les membres" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'chat-media' and public.can_upload_message_media(name));

create policy "médias de discussion : effacement des images des messages" on storage.objects
  for delete to authenticated
  using (bucket_id = 'chat-media' and public.can_delete_message_media(name, owner_id));

/* ------------------------------------------------------------------ */
/* Lecture : messages avec leurs images                                */
/* ------------------------------------------------------------------ */

drop function if exists public.group_messages(uuid, timestamptz, uuid, integer);
drop function if exists public.send_group_message(uuid, text, uuid);
drop function if exists public.group_message_row(public.chat_messages);

create function public.group_message_row(m public.chat_messages)
returns table (
  id uuid, conversation_id uuid, sender uuid, sender_username text, sender_avatar_path text,
  kind text, body text, system jsonb, actor_username text, target_username text, created_at timestamptz,
  edited_at timestamptz, deleted_at timestamptz, attachments jsonb
)
language sql stable security definer set search_path = ''
as $$
  select m.id, m.conversation_id, m.sender, s.username::text, public.shown_avatar(s.id, s.avatar_path),
         m.kind, case when m.deleted_at is null then m.body end, m.system, a.username::text, t.username::text, m.created_at,
         m.edited_at, m.deleted_at,
         case when m.deleted_at is null and m.attachment_count > 0 then (
           select coalesce(jsonb_agg(jsonb_build_object(
                    'id', f.id, 'path', f.storage_path, 'mime', f.mime, 'width', f.width, 'height', f.height, 'bytes', f.bytes
                  ) order by f.position), '[]'::jsonb)
             from public.message_attachments f where f.message_id = m.id
         ) else '[]'::jsonb end
    from (select 1) one
    left join public.profiles s on s.id = m.sender
    left join public.profiles a on a.id = (m.system ->> 'actor')::uuid
    left join public.profiles t on t.id = (m.system ->> 'target')::uuid;
$$;
revoke all on function public.group_message_row(public.chat_messages) from public, anon, authenticated;

create function public.group_messages(
  conv uuid, before_at timestamptz default null, before_id uuid default null, max_count integer default 50
)
returns table (
  id uuid, conversation_id uuid, sender uuid, sender_username text, sender_avatar_path text,
  kind text, body text, system jsonb, actor_username text, target_username text, created_at timestamptz,
  edited_at timestamptz, deleted_at timestamptz, attachments jsonb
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

/* ------------------------------------------------------------------ */
/* Envoi avec images                                                   */
/* ------------------------------------------------------------------ */

-- `images` : [{ path, width, height }] dans l'ordre d'affichage. Type et
-- taille viennent du stockage (métadonnées du fichier déposé), pas du client.
create function public.send_group_message(conv uuid, message_body text, client_id uuid default null, images jsonb default '[]'::jsonb)
returns table (
  id uuid, conversation_id uuid, sender uuid, sender_username text, sender_avatar_path text,
  kind text, body text, system jsonb, actor_username text, target_username text, created_at timestamptz,
  edited_at timestamptz, deleted_at timestamptz, attachments jsonb
)
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  text_body text := nullif(btrim(coalesce(message_body, ''), E' \t\r\n'), '');
  items jsonb := coalesce(images, '[]'::jsonb);
  item jsonb;
  item_path text;
  item_width integer;
  item_height integer;
  stored record;
  saved public.chat_messages;
  n integer;
  pos integer := 0;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if not public.is_conversation_member(conv) then raise exception 'not_group_member'; end if;
  if jsonb_typeof(items) <> 'array' then raise exception 'invalid_attachment'; end if;
  n := jsonb_array_length(items);
  if n > 4 then raise exception 'too_many_attachments'; end if;
  if (text_body is null and n = 0) or char_length(coalesce(text_body, '')) > 4000 then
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
  if n > 0 and (
    select count(*) from public.message_attachments f where f.uploaded_by = me and f.created_at > now() - interval '1 minute'
  ) + n > 20 then
    raise exception 'too_many_images';
  end if;

  insert into public.chat_messages (id, conversation_id, sender, kind, body, attachment_count, created_at)
  values (coalesce(client_id, gen_random_uuid()), conv, me, 'text', text_body, n, public.next_message_time(conv))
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
    -- Le fichier doit exister, avoir été déposé par l'expéditeur, et avoir un
    -- type et une taille autorisés (relevés par le stockage).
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

/* ------------------------------------------------------------------ */
/* Suppression : renvoie les images à effacer du stockage              */
/* ------------------------------------------------------------------ */

drop function if exists public.delete_group_message(uuid);
create function public.delete_group_message(message uuid)
returns text[]
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  found_row public.chat_messages;
  paths text[];
begin
  if me is null then raise exception 'not_authenticated'; end if;
  select * into found_row from public.chat_messages c where c.id = message for update;
  if not found or found_row.sender is distinct from me or found_row.kind <> 'text'
     or not public.is_conversation_member(found_row.conversation_id) then
    raise exception 'unknown_message';
  end if;
  if found_row.deleted_at is not null then return '{}'; end if;
  select coalesce(array_agg(f.storage_path), '{}') into paths from public.message_attachments f where f.message_id = message;
  delete from public.message_attachments f where f.message_id = message;
  update public.chat_messages c set body = null, deleted_at = clock_timestamp() where c.id = message;
  return paths;
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'send_group_message(uuid, text, uuid, jsonb)', 'delete_group_message(uuid)',
    'group_messages(uuid, timestamptz, uuid, integer)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
end;
$$;

/* ------------------------------------------------------------------ */
/* Liste des groupes : aperçu « Image »                                */
/* ------------------------------------------------------------------ */

drop function if exists public.my_groups();
create function public.my_groups()
returns table (
  id uuid, name text, avatar_path text, my_role text, member_count integer, pending_count integer,
  created_by uuid, created_at timestamptz, joined_at timestamptz, last_activity_at timestamptz,
  last_read_at timestamptz, unread_count integer,
  last_message_id uuid, last_body text, last_sender_username text, last_from_me boolean, last_at timestamptz,
  last_attachment_count integer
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
         l.id, l.body, p.username::text, l.sender = me.user_id, l.created_at, l.attachment_count::integer
    from public.conversation_members me
    join public.conversations c on c.id = me.conversation_id
    left join lateral (
      select t.id, t.body, t.sender, t.created_at, t.attachment_count from public.chat_messages t
       where t.conversation_id = c.id and t.kind = 'text' and t.deleted_at is null
       order by t.created_at desc, t.id desc
       limit 1
    ) l on true
    left join public.profiles p on p.id = l.sender
   where me.user_id = auth.uid()
   order by c.last_activity_at desc, c.id;
$$;
revoke all on function public.my_groups() from public, anon;
grant execute on function public.my_groups() to authenticated;
