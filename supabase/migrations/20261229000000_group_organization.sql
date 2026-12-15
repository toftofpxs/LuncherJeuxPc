-- Gaming Hub : discussions de groupe, phase 8 (notifications et organisation).
-- À exécuter après 20261228000000_group_reactions_replies.sql.
--
-- Réglages propres à chaque membre, dans `conversation_prefs` : lisibles par
-- lui seul (les lignes de `conversation_members` sont visibles des autres
-- membres, elles ne conviennent pas) :
-- - `muted_until` : notifications coupées jusqu'à cette date ('infinity' :
--   jusqu'à réactivation). Le launcher n'affiche plus de notification et ne
--   compte plus le groupe dans les badges ; les non lus restent visibles.
-- - `pinned_at` : épinglé en haut de la liste (5 groupes au plus).
-- - `archived_at` : rangé dans « Archivés ». Un nouveau message d'un autre
--   membre le ressort, sauf si les notifications du groupe sont coupées.
-- Recherche : `search_group_messages` (texte des messages, membres seulement).

create table public.conversation_prefs (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  user_id         uuid not null references public.profiles (id) on delete cascade,
  muted_until     timestamptz,
  pinned_at       timestamptz,
  archived_at     timestamptz,
  primary key (user_id, conversation_id)
);
create index conversation_prefs_conversation on public.conversation_prefs (conversation_id) where archived_at is not null;

alter table public.conversation_prefs enable row level security;
revoke all on public.conversation_prefs from anon, authenticated;
grant select on public.conversation_prefs to authenticated;
create policy "réglages de conversation lisibles par leur propriétaire" on public.conversation_prefs
  for select to authenticated using (user_id = auth.uid());

-- Quitter ou être retiré d'un groupe efface ses réglages.
create function public.drop_conversation_prefs()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.conversation_prefs p where p.conversation_id = old.conversation_id and p.user_id = old.user_id;
  return old;
end;
$$;
revoke all on function public.drop_conversation_prefs() from public, anon, authenticated;
create trigger conversation_members_drop_prefs
  after delete on public.conversation_members
  for each row execute function public.drop_conversation_prefs();

/* ------------------------------------------------------------------ */
/* Réglages                                                            */
/* ------------------------------------------------------------------ */

-- `minutes` : 0 réactive, -1 coupe jusqu'à réactivation, sinon 1 à 10080 (7 jours).
create function public.mute_group(conv uuid, minutes integer)
returns timestamptz
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  mute_end timestamptz;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if not public.is_conversation_member(conv) then raise exception 'not_group_member'; end if;
  if minutes is null or not (minutes in (0, -1) or minutes between 1 and 10080) then raise exception 'invalid_mute'; end if;
  mute_end := case when minutes = 0 then null when minutes = -1 then 'infinity'::timestamptz else now() + make_interval(mins => minutes) end;
  insert into public.conversation_prefs (conversation_id, user_id, muted_until) values (conv, me, mute_end)
  on conflict (user_id, conversation_id) do update set muted_until = excluded.muted_until;
  return mute_end;
end;
$$;

create function public.pin_group(conv uuid, pinned boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if not public.is_conversation_member(conv) then raise exception 'not_group_member'; end if;
  if pinned then
    if exists (select 1 from public.conversation_prefs p where p.conversation_id = conv and p.user_id = me and p.pinned_at is not null) then return; end if;
    if (select count(*) from public.conversation_prefs p where p.user_id = me and p.pinned_at is not null) >= 5 then
      raise exception 'too_many_pinned';
    end if;
    -- Épingler sort aussi des archives.
    insert into public.conversation_prefs (conversation_id, user_id, pinned_at) values (conv, me, now())
    on conflict (user_id, conversation_id) do update set pinned_at = now(), archived_at = null;
  else
    update public.conversation_prefs p set pinned_at = null where p.conversation_id = conv and p.user_id = me;
  end if;
end;
$$;

create function public.archive_group(conv uuid, archived boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if not public.is_conversation_member(conv) then raise exception 'not_group_member'; end if;
  -- Archiver désépingle.
  if archived then
    insert into public.conversation_prefs (conversation_id, user_id, archived_at) values (conv, me, now())
    on conflict (user_id, conversation_id) do update set archived_at = now(), pinned_at = null;
  else
    update public.conversation_prefs p set archived_at = null where p.conversation_id = conv and p.user_id = me;
  end if;
end;
$$;

-- Nouveau message d'un membre : le groupe sort des archives des autres
-- (sauf notifications coupées).
create function public.unarchive_on_message()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.kind = 'text' and new.sender is not null then
    update public.conversation_prefs p
       set archived_at = null
     where p.conversation_id = new.conversation_id
       and p.user_id <> new.sender
       and p.archived_at is not null
       and (p.muted_until is null or p.muted_until <= now());
  end if;
  return new;
end;
$$;
revoke all on function public.unarchive_on_message() from public, anon, authenticated;

create trigger chat_messages_unarchive
  after insert on public.chat_messages
  for each row execute function public.unarchive_on_message();

/* ------------------------------------------------------------------ */
/* Recherche                                                           */
/* ------------------------------------------------------------------ */

-- Messages texte non supprimés contenant `query` (2 à 100 caractères, sans
-- casse) ; 30 par page, les plus récents d'abord (`before_at` / `before_id`).
create function public.search_group_messages(
  conv uuid, search_text text, before_at timestamptz default null, before_id uuid default null
)
returns table (id uuid, sender uuid, sender_username text, sender_avatar_path text, body text, created_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
declare
  needle text := btrim(coalesce(search_text, ''));
  pattern text;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_conversation_member(conv) then raise exception 'not_group_member'; end if;
  if char_length(needle) < 2 or char_length(needle) > 100 then raise exception 'invalid_search'; end if;
  -- Caractères spéciaux de LIKE pris littéralement.
  pattern := '%' || replace(replace(replace(needle, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return query
    select m.id, m.sender, p.username::text, public.shown_avatar(p.id, p.avatar_path), m.body, m.created_at
      from public.chat_messages m
      left join public.profiles p on p.id = m.sender
     where m.conversation_id = conv and m.kind = 'text' and m.deleted_at is null and m.body is not null
       and m.body ilike pattern
       and (before_at is null or (m.created_at, m.id) < (before_at, coalesce(before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
     order by m.created_at desc, m.id desc
     limit 30;
end;
$$;

/* ------------------------------------------------------------------ */
/* Liste des groupes : réglages du membre                              */
/* ------------------------------------------------------------------ */

drop function if exists public.my_groups();
create function public.my_groups()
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
    join public.conversations c on c.id = me.conversation_id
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

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'my_groups()', 'mute_group(uuid, integer)', 'pin_group(uuid, boolean)', 'archive_group(uuid, boolean)',
    'search_group_messages(uuid, text, timestamptz, uuid)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
end;
$$;
