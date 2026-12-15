-- Gaming Hub : discussions de groupe, phase 6 (stickers).
-- À exécuter après 20261226000000_group_gifs.sql.
--
-- - Catalogue : table `stickers` (identifiant, collection, nom, ordre). Les
--   dessins sont livrés avec le launcher (src/social/stickers.ts) ; la base
--   ne garde que les identifiants autorisés. Un sticker retiré
--   (`active = false`) ne s'envoie plus mais reste lisible dans l'historique.
-- - Message sticker : seul (ni texte, ni image, ni GIF), colonne
--   `chat_messages.sticker` (clé étrangère vers le catalogue).
-- - Favoris : `sticker_favorites`, 40 par joueur, lisibles par lui seul.
-- Les emojis n'ont besoin de rien côté serveur (texte du message).

/* ------------------------------------------------------------------ */
/* Catalogue                                                           */
/* ------------------------------------------------------------------ */

create table public.stickers (
  id       text primary key check (id ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(id) <= 40),
  pack     text not null check (pack in ('classiques', 'emotions', 'partie')),
  label    text not null check (char_length(label) between 1 and 40),
  position smallint not null default 0,
  active   boolean not null default true
);

alter table public.stickers enable row level security;
revoke all on public.stickers from anon, authenticated;
grant select on public.stickers to authenticated;
create policy "catalogue des stickers lisible" on public.stickers for select to authenticated using (true);

-- Gardé identique à src/social/stickers.ts (vérifié par supabase/tests/hub.test.mjs).
insert into public.stickers (id, pack, label, position) values
  ('gg', 'classiques', 'GG', 1),
  ('gg-wp', 'classiques', 'GG WP', 2),
  ('ez', 'classiques', 'EZ', 3),
  ('lets-go', 'classiques', 'Let''s go', 4),
  ('noob', 'classiques', 'Noob', 5),
  ('afk', 'classiques', 'AFK', 6),
  ('brb', 'classiques', 'Je reviens', 7),
  ('lag', 'classiques', 'Lag', 8),
  ('rage', 'emotions', 'Rage', 1),
  ('tilt', 'emotions', 'Tilt', 2),
  ('clutch', 'emotions', 'Clutch', 3),
  ('oups', 'emotions', 'Oups', 4),
  ('f', 'emotions', 'F', 5),
  ('mdr', 'emotions', 'MDR', 6),
  ('pitie', 'emotions', 'Pitié', 7),
  ('hype', 'emotions', 'Hype', 8),
  ('headshot', 'partie', 'Headshot', 1),
  ('victoire', 'partie', 'Victoire', 2),
  ('defaite', 'partie', 'Défaite', 3),
  ('pret', 'partie', 'Prêt ?', 4),
  ('on-relance', 'partie', 'On relance', 5),
  ('go', 'partie', 'Go go go', 6),
  ('loot', 'partie', 'Loot', 7),
  ('carry', 'partie', 'Carry', 8)
on conflict (id) do update set pack = excluded.pack, label = excluded.label, position = excluded.position, active = true;

/* ------------------------------------------------------------------ */
/* Favoris                                                             */
/* ------------------------------------------------------------------ */

create table public.sticker_favorites (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  sticker_id text not null references public.stickers (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, sticker_id)
);

alter table public.sticker_favorites enable row level security;
revoke all on public.sticker_favorites from anon, authenticated;
grant select on public.sticker_favorites to authenticated;
create policy "favoris lisibles par leur propriétaire" on public.sticker_favorites
  for select to authenticated using (user_id = auth.uid());

-- Ajoute ou retire un favori ; renvoie la liste à jour (plus récents d'abord).
create function public.set_sticker_favorite(sticker text, favorite boolean)
returns text[]
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if favorite then
    if not exists (select 1 from public.stickers s where s.id = sticker and s.active) then raise exception 'unknown_sticker'; end if;
    if not exists (select 1 from public.sticker_favorites f where f.user_id = me and f.sticker_id = sticker)
       and (select count(*) from public.sticker_favorites f where f.user_id = me) >= 40 then
      raise exception 'too_many_favorites';
    end if;
    insert into public.sticker_favorites (user_id, sticker_id) values (me, sticker) on conflict do nothing;
  else
    delete from public.sticker_favorites f where f.user_id = me and f.sticker_id = sticker;
  end if;
  return public.my_sticker_favorites();
end;
$$;

create function public.my_sticker_favorites()
returns text[]
language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(f.sticker_id order by f.created_at desc, f.sticker_id), '{}')
    from public.sticker_favorites f
    join public.stickers s on s.id = f.sticker_id and s.active
   where f.user_id = auth.uid();
$$;

/* ------------------------------------------------------------------ */
/* Messages sticker                                                    */
/* ------------------------------------------------------------------ */

alter table public.chat_messages add column if not exists sticker text references public.stickers (id);
alter table public.chat_messages drop constraint if exists chat_messages_sticker_check;
alter table public.chat_messages add constraint chat_messages_sticker_check check (
  sticker is null or (body is null and attachment_count = 0 and gif is null)
);

-- Message texte : un texte, des images, un GIF, un sticker, ou supprimé.
alter table public.chat_messages drop constraint if exists chat_messages_shape_check;
alter table public.chat_messages add constraint chat_messages_shape_check check (
  (kind = 'system' and sender is null and body is null and gif is null and sticker is null and system is not null)
  or (kind = 'text' and system is null and (body is not null or deleted_at is not null or attachment_count > 0 or gif is not null or sticker is not null))
);

drop function if exists public.group_messages(uuid, timestamptz, uuid, integer);
drop function if exists public.send_group_message(uuid, text, uuid, jsonb, jsonb);
drop function if exists public.group_message_row(public.chat_messages);

create function public.group_message_row(m public.chat_messages)
returns table (
  id uuid, conversation_id uuid, sender uuid, sender_username text, sender_avatar_path text,
  kind text, body text, system jsonb, actor_username text, target_username text, created_at timestamptz,
  edited_at timestamptz, deleted_at timestamptz, attachments jsonb, gif jsonb, sticker text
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
         ) else '[]'::jsonb end,
         case when m.deleted_at is null then m.gif end,
         case when m.deleted_at is null then m.sticker end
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
  edited_at timestamptz, deleted_at timestamptz, attachments jsonb, gif jsonb, sticker text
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

-- `sticker_choice` : identifiant du catalogue (actif) ; un sticker s'envoie seul.
create function public.send_group_message(
  conv uuid, message_body text, client_id uuid default null, images jsonb default '[]'::jsonb,
  gif_choice jsonb default null, sticker_choice text default null
)
returns table (
  id uuid, conversation_id uuid, sender uuid, sender_username text, sender_avatar_path text,
  kind text, body text, system jsonb, actor_username text, target_username text, created_at timestamptz,
  edited_at timestamptz, deleted_at timestamptz, attachments jsonb, gif jsonb, sticker text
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
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if not public.is_conversation_member(conv) then raise exception 'not_group_member'; end if;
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

  insert into public.chat_messages (id, conversation_id, sender, kind, body, attachment_count, gif, sticker, created_at)
  values (coalesce(client_id, gen_random_uuid()), conv, me, 'text', text_body, n, gif_ref, sticker_ref, public.next_message_time(conv))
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

/* ------------------------------------------------------------------ */
/* Modification (pas d'un GIF ni d'un sticker) et suppression          */
/* ------------------------------------------------------------------ */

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
     or found_row.gif is not null or found_row.sticker is not null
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

create or replace function public.delete_group_message(message uuid)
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
  update public.chat_messages c set body = null, gif = null, sticker = null, deleted_at = clock_timestamp() where c.id = message;
  return paths;
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'send_group_message(uuid, text, uuid, jsonb, jsonb, text)', 'delete_group_message(uuid)', 'edit_group_message(uuid, text)',
    'group_messages(uuid, timestamptz, uuid, integer)', 'set_sticker_favorite(text, boolean)', 'my_sticker_favorites()'
  ] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
end;
$$;

/* ------------------------------------------------------------------ */
/* Liste des groupes : aperçu « Sticker »                              */
/* ------------------------------------------------------------------ */

drop function if exists public.my_groups();
create function public.my_groups()
returns table (
  id uuid, name text, avatar_path text, my_role text, member_count integer, pending_count integer,
  created_by uuid, created_at timestamptz, joined_at timestamptz, last_activity_at timestamptz,
  last_read_at timestamptz, unread_count integer,
  last_message_id uuid, last_body text, last_sender_username text, last_from_me boolean, last_at timestamptz,
  last_attachment_count integer, last_gif boolean, last_sticker text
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
         l.id, l.body, p.username::text, l.sender = me.user_id, l.created_at, l.attachment_count::integer, l.gif is not null, l.sticker
    from public.conversation_members me
    join public.conversations c on c.id = me.conversation_id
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
revoke all on function public.my_groups() from public, anon;
grant execute on function public.my_groups() to authenticated;
