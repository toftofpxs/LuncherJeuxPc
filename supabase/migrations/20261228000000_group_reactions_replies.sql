-- Gaming Hub : discussions de groupe, phase 7 (réactions et réponses).
-- À exécuter après 20261227000000_group_stickers.sql.
--
-- Réactions
-- - Table `message_reactions` (message, joueur, emoji) : un même emoji une
--   fois par joueur et par message ; 10 emojis différents par joueur et par
--   message, 20 par message ; 60 changements par minute et par joueur.
-- - `toggle_group_reaction` ajoute ou retire ; renvoie le résumé du message.
-- - Lecture : résumé `reactions` dans chaque message ([{ emoji, count, mine,
--   users }]) et `group_message_reactions` pour relire quelques messages
--   après un événement temps réel (table publiée, RLS des membres).
-- - Supprimer un message retire ses réactions.
--
-- Réponses
-- - `chat_messages.reply_to` : message du même groupe. L'extrait affiché
--   (`reply` : auteur, début du texte, image / GIF / sticker, supprimé) est
--   relu à chaque lecture : une modification ou une suppression s'y voit.

/* ------------------------------------------------------------------ */
/* Réactions                                                           */
/* ------------------------------------------------------------------ */

-- Emoji plausible : court, sans lettres, chiffres, espaces ni balises.
create or replace function public.is_reaction_emoji(value text)
returns boolean
language sql immutable set search_path = ''
as $$
  select coalesce(
    char_length(value) between 1 and 16 and octet_length(value) <= 64
    and value !~ '[A-Za-z0-9[:space:][:cntrl:]<>&"''`\\/{}()\[\];:,.=+*%$#@!?|^~_-]',
    false
  );
$$;
grant execute on function public.is_reaction_emoji(text) to authenticated;

create table public.message_reactions (
  message_id      uuid not null references public.chat_messages (id) on delete cascade,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id         uuid not null references public.profiles (id) on delete cascade,
  emoji           text not null check (public.is_reaction_emoji(emoji)),
  created_at      timestamptz not null default clock_timestamp(),
  primary key (message_id, user_id, emoji)
);
create index message_reactions_message on public.message_reactions (message_id, created_at);
create index message_reactions_user on public.message_reactions (user_id, created_at desc);

alter table public.message_reactions enable row level security;
revoke all on public.message_reactions from anon, authenticated;
grant select on public.message_reactions to authenticated;
create policy "réactions lisibles des membres" on public.message_reactions
  for select to authenticated using (public.is_conversation_member(conversation_id));

alter table public.message_reactions replica identity full;
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.message_reactions;
  end if;
end;
$$;

-- Changements récents d'un joueur (limite de débit), indépendants des retraits.
create table public.reaction_events (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default clock_timestamp()
);
create index reaction_events_user on public.reaction_events (user_id, created_at desc);
alter table public.reaction_events enable row level security;
revoke all on public.reaction_events from anon, authenticated;

-- Résumé des réactions d'un message, dans l'ordre de la première réaction.
create function public.reaction_summary(message uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'emoji', r.emoji, 'count', r.n, 'mine', r.mine, 'users', r.users
         ) order by r.first_at, r.emoji), '[]'::jsonb)
    from (
      select x.emoji, count(*)::integer n, bool_or(x.user_id = auth.uid()) mine, min(x.created_at) first_at,
             (array_agg(p.username::text order by x.created_at))[1:12] users
        from public.message_reactions x
        left join public.profiles p on p.id = x.user_id
       where x.message_id = message
       group by x.emoji
    ) r;
$$;
revoke all on function public.reaction_summary(uuid) from public, anon, authenticated;

create function public.toggle_group_reaction(message uuid, emoji text)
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

-- Résumés de quelques messages (après un événement temps réel), membres seulement.
create function public.group_message_reactions(conv uuid, message_ids uuid[])
returns table (message_id uuid, reactions jsonb)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_conversation_member(conv) then raise exception 'not_group_member'; end if;
  return query
    select m.id, public.reaction_summary(m.id)
      from public.chat_messages m
     where m.conversation_id = conv and m.id = any (message_ids[1:100]);
end;
$$;

/* ------------------------------------------------------------------ */
/* Réponses                                                            */
/* ------------------------------------------------------------------ */

alter table public.chat_messages add column if not exists reply_to uuid references public.chat_messages (id) on delete set null;
create index if not exists chat_messages_reply_to on public.chat_messages (reply_to) where reply_to is not null;

-- Extrait du message cité, relu à chaque lecture.
create function public.reply_preview(message uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
           'id', q.id,
           'sender', q.sender,
           'sender_username', p.username::text,
           'body', case when q.deleted_at is null then left(q.body, 140) end,
           'images', case when q.deleted_at is null then q.attachment_count else 0 end,
           'gif', q.deleted_at is null and q.gif is not null,
           'sticker', case when q.deleted_at is null then q.sticker end,
           'deleted', q.deleted_at is not null
         )
    from public.chat_messages q
    left join public.profiles p on p.id = q.sender
   where q.id = message;
$$;
revoke all on function public.reply_preview(uuid) from public, anon, authenticated;

/* ------------------------------------------------------------------ */
/* Lecture et envoi                                                    */
/* ------------------------------------------------------------------ */

drop function if exists public.group_messages(uuid, timestamptz, uuid, integer);
drop function if exists public.send_group_message(uuid, text, uuid, jsonb, jsonb, text);
drop function if exists public.group_message_row(public.chat_messages);

create function public.group_message_row(m public.chat_messages)
returns table (
  id uuid, conversation_id uuid, sender uuid, sender_username text, sender_avatar_path text,
  kind text, body text, system jsonb, actor_username text, target_username text, created_at timestamptz,
  edited_at timestamptz, deleted_at timestamptz, attachments jsonb, gif jsonb, sticker text,
  reactions jsonb, reply jsonb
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
         case when m.deleted_at is null then m.sticker end,
         case when m.deleted_at is null and m.kind = 'text' then public.reaction_summary(m.id) else '[]'::jsonb end,
         case when m.deleted_at is null and m.reply_to is not null then public.reply_preview(m.reply_to) end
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
  edited_at timestamptz, deleted_at timestamptz, attachments jsonb, gif jsonb, sticker text,
  reactions jsonb, reply jsonb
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

-- `reply_to_id` : message du même groupe (texte, pas un événement).
create function public.send_group_message(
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

-- Suppression : réactions retirées avec le contenu.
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
  delete from public.message_reactions r where r.message_id = message;
  update public.chat_messages c set body = null, gif = null, sticker = null, deleted_at = clock_timestamp() where c.id = message;
  return paths;
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'send_group_message(uuid, text, uuid, jsonb, jsonb, text, uuid)', 'delete_group_message(uuid)',
    'group_messages(uuid, timestamptz, uuid, integer)', 'toggle_group_reaction(uuid, text)',
    'group_message_reactions(uuid, uuid[])'
  ] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
end;
$$;
