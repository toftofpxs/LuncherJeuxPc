-- Gaming Hub : discussions de groupe, phase 2 (membres, rôles, historique).
-- À exécuter après 20261222000000_groups.sql.
--
-- - Messages de groupe : table `chat_messages`. Pour l'instant, seuls les
--   messages système y sont écrits (création, arrivée, départ, retrait,
--   rôles, nom, image) ; l'envoi de texte arrive avec la phase suivante.
-- - Administrateurs : retirer un membre, nommer ou retirer un
--   administrateur. Le fondateur, tant qu'il est administrateur, ne peut être
--   ni retiré ni rétrogradé par un autre. Il reste toujours au moins un
--   administrateur.
-- - Temps réel : `chat_messages` est publiée ; la règle RLS est vérifiée à
--   chaque événement, un membre retiré ne reçoit donc plus rien.

/* ------------------------------------------------------------------ */
/* Messages de groupe                                                  */
/* ------------------------------------------------------------------ */

create table public.chat_messages (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  -- `null` : message système, ou compte supprimé depuis.
  sender          uuid references public.profiles (id) on delete set null,
  kind            text not null check (kind in ('text', 'system')),
  body            text check (body is null or char_length(body) between 1 and 4000),
  -- Message système : { event, actor, target, … }.
  system          jsonb,
  -- Horloge réelle : plusieurs événements d'une même transaction restent ordonnés.
  created_at      timestamptz not null default clock_timestamp(),
  check (
    (kind = 'system' and sender is null and body is null and system is not null)
    or (kind = 'text' and body is not null and system is null)
  )
);
create index chat_messages_page on public.chat_messages (conversation_id, created_at desc, id desc);
create index chat_messages_sender on public.chat_messages (sender, created_at desc);

alter table public.chat_messages enable row level security;
revoke all on public.chat_messages from anon, authenticated;
grant select on public.chat_messages to authenticated;

-- Historique complet visible des membres actuels (comme un salon de jeu) ;
-- un ancien membre ne lit plus rien.
create policy "messages de groupe lisibles des membres" on public.chat_messages
  for select to authenticated using (public.is_conversation_member(conversation_id));

alter publication supabase_realtime add table public.chat_messages;

-- Événement du groupe → message système, et activité récente du groupe.
create or replace function public.log_group_event(conv uuid, event text, actor uuid, target uuid default null, extra jsonb default '{}'::jsonb)
returns void
language sql security definer set search_path = ''
as $$
  insert into public.chat_messages (conversation_id, kind, system)
  values (conv, 'system', jsonb_strip_nulls(jsonb_build_object('event', event, 'actor', actor, 'target', target)) || coalesce(extra, '{}'::jsonb));
  update public.conversations set last_activity_at = clock_timestamp() where id = conv;
$$;
revoke all on function public.log_group_event(uuid, text, uuid, uuid, jsonb) from public, anon, authenticated;

/* ------------------------------------------------------------------ */
/* Fonctions de la phase 1, avec l'historique                          */
/* ------------------------------------------------------------------ */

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
  perform public.log_group_event(found_row.conversation_id, 'joined', found_row.inviter, me);
  return found_row.conversation_id;
end;
$$;

create or replace function public.update_group(conv uuid, new_name text, new_avatar_path text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  clean text := public.clean_group_name(new_name);
  previous public.conversations;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if not public.is_conversation_admin(conv) then raise exception 'not_group_admin'; end if;
  if clean is null then raise exception 'invalid_group_name'; end if;
  if new_avatar_path is not null
     and (new_avatar_path not like conv::text || '/group/%' or length(new_avatar_path) >= 200 or new_avatar_path like '%..%') then
    raise exception 'invalid_group_avatar';
  end if;
  select * into previous from public.conversations where id = conv for update;
  update public.conversations
     set name = clean, avatar_path = new_avatar_path, updated_at = now()
   where id = conv;
  if previous.name is distinct from clean then
    perform public.log_group_event(conv, 'renamed', me, null, jsonb_build_object('name', clean));
  end if;
  if previous.avatar_path is distinct from new_avatar_path then
    perform public.log_group_event(conv, 'avatar', me, null, jsonb_build_object('removed', new_avatar_path is null));
  end if;
end;
$$;

create or replace function public.leave_group(conv uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  heir uuid;
begin
  if me is null then raise exception 'not_authenticated'; end if;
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
/* Membres et rôles                                                    */
/* ------------------------------------------------------------------ */

-- Retrait d'un membre (administrateurs). Pour partir soi-même : leave_group.
create or replace function public.remove_member(conv uuid, member uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  founder uuid;
  target_role text;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if not public.is_conversation_admin(conv) then raise exception 'not_group_admin'; end if;
  if member is null or member = me then raise exception 'invalid_target'; end if;
  select created_by into founder from public.conversations where id = conv for update;
  select role into target_role from public.conversation_members where conversation_id = conv and user_id = member;
  if not found then raise exception 'unknown_member'; end if;
  if member = founder and target_role = 'admin' then raise exception 'founder_protected'; end if;
  delete from public.conversation_members where conversation_id = conv and user_id = member;
  update public.group_invitations set status = 'cancelled', responded_at = now()
   where conversation_id = conv and inviter = member and status = 'pending';
  perform public.log_group_event(conv, 'removed', me, member);
end;
$$;

-- Nommer (`admin`) ou retirer (`member`) un administrateur. On peut se
-- retirer son propre rôle s'il reste un autre administrateur.
create or replace function public.set_member_role(conv uuid, member uuid, new_role text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  founder uuid;
  current_role_value text;
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if not public.is_conversation_admin(conv) then raise exception 'not_group_admin'; end if;
  if new_role is null or new_role not in ('admin', 'member') then raise exception 'invalid_role'; end if;
  select created_by into founder from public.conversations where id = conv for update;
  select role into current_role_value from public.conversation_members where conversation_id = conv and user_id = member;
  if not found then raise exception 'unknown_member'; end if;
  if current_role_value = new_role then return; end if;
  if new_role = 'member' then
    if member = founder and member <> me then raise exception 'founder_protected'; end if;
    if not exists (
      select 1 from public.conversation_members where conversation_id = conv and role = 'admin' and user_id <> member
    ) then
      raise exception 'last_admin';
    end if;
  end if;
  update public.conversation_members set role = new_role where conversation_id = conv and user_id = member;
  perform public.log_group_event(conv, case when new_role = 'admin' then 'promoted' else 'demoted' end, me, member);
end;
$$;

-- Historique d'un groupe (membres seulement), du plus récent au plus ancien,
-- par pages (`before_at` / `before_id` : dernier message déjà affiché).
-- Pseudos lus au moment de l'affichage (`null` : compte supprimé).
create or replace function public.group_messages(
  conv uuid, before_at timestamptz default null, before_id uuid default null, max_count integer default 50
)
returns table (
  id uuid, conversation_id uuid, sender uuid, sender_username text, sender_avatar_path text,
  kind text, body text, system jsonb, actor_username text, target_username text, created_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if not public.is_conversation_member(conv) then raise exception 'not_group_member'; end if;
  return query
    select m.id, m.conversation_id, m.sender, s.username::text, public.shown_avatar(s.id, s.avatar_path),
           m.kind, m.body, m.system, a.username::text, t.username::text, m.created_at
      from public.chat_messages m
      left join public.profiles s on s.id = m.sender
      left join public.profiles a on a.id = (m.system ->> 'actor')::uuid
      left join public.profiles t on t.id = (m.system ->> 'target')::uuid
     where m.conversation_id = conv
       and (before_at is null or (m.created_at, m.id) < (before_at, coalesce(before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
     order by m.created_at desc, m.id desc
     limit least(greatest(coalesce(max_count, 50), 1), 100);
end;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'remove_member(uuid, uuid)', 'set_member_role(uuid, uuid, text)',
    'group_messages(uuid, timestamptz, uuid, integer)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
end;
$$;
