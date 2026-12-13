-- Gaming Hub : messagerie privée entre amis (étape 2).
--
-- Une conversation = une paire de joueurs ; pas de groupes. Seuls les deux
-- participants lisent leurs messages (RLS). L'envoi passe par
-- `send_message`, qui exige l'amitié ; l'historique reste lisible après
-- une amitié retirée (« anciennes conversations »), en lecture seule.
-- À exécuter après 20261213000000_friends.sql.

create table public.messages (
  id         uuid primary key default gen_random_uuid(),
  sender     uuid not null references public.profiles (id) on delete cascade,
  receiver   uuid not null references public.profiles (id) on delete cascade,
  body       text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now(),
  read_at    timestamptz,
  check (sender <> receiver)
);
create index messages_pair on public.messages (least(sender, receiver), greatest(sender, receiver), created_at desc, id desc);
create index messages_unread on public.messages (receiver, sender) where read_at is null;
create index messages_sender on public.messages (sender, created_at desc);

alter table public.messages enable row level security;
revoke all on public.messages from anon, authenticated;
grant select on public.messages to authenticated;

create policy "messages lisibles des deux participants" on public.messages
  for select to authenticated
  using ((select auth.uid()) in (sender, receiver));

/* ------------------------------------------------------------------ */
/* Fonctions                                                           */
/* ------------------------------------------------------------------ */

-- Envoi. `client_id` : identifiant choisi par le launcher, pour qu'un envoi
-- répété après une coupure réseau n'enregistre pas deux fois le message.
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
  if (select count(*) from public.messages where sender = me and created_at > now() - interval '10 seconds') >= 15 then
    raise exception 'too_fast';
  end if;
  insert into public.messages (id, sender, receiver, body)
  values (coalesce(client_id, gen_random_uuid()), me, target, text_body)
  returning * into saved;
  return saved;
end;
$$;

-- Conversation ouverte : les messages reçus de cet ami sont lus.
create or replace function public.mark_conversation_read(friend uuid)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  changed integer;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  update public.messages set read_at = now()
   where sender = friend and receiver = auth.uid() and read_at is null;
  get diagnostics changed = row_count;
  return changed;
end;
$$;

-- Liste des conversations : dernier message, non lus, statut de l'ami
-- (hors ligne si ce n'est plus un ami), plus récentes d'abord.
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
  select p.id, p.username::text, p.hub_id, p.avatar_path,
         public.are_friends(auth.uid(), p.id),
         case when public.are_friends(auth.uid(), p.id) then coalesce(public.visible_status(pr), 'offline') else 'offline' end,
         l.id, l.body, l.created_at, l.sender = auth.uid(), l.read_at,
         (select count(*) from public.messages u
           where u.sender = p.id and u.receiver = auth.uid() and u.read_at is null)::integer
    from latest l
    join public.profiles p on p.id = l.partner
    left join public.presence pr on pr.user_id = p.id
   order by l.created_at desc;
$$;

-- Historique d'une conversation, du plus récent au plus ancien, par pages
-- (`before_at` / `before_id` : dernier message déjà affiché).
create or replace function public.conversation_messages(
  friend uuid, before_at timestamptz default null, before_id uuid default null, max_count integer default 50
)
returns setof public.messages
language sql stable security definer set search_path = ''
as $$
  select * from public.messages m
   where auth.uid() is not null
     and least(m.sender, m.receiver) = least(auth.uid(), friend)
     and greatest(m.sender, m.receiver) = greatest(auth.uid(), friend)
     and (before_at is null or (m.created_at, m.id) < (before_at, coalesce(before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
   order by m.created_at desc, m.id desc
   limit least(greatest(coalesce(max_count, 50), 1), 100);
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'send_message(uuid, text, uuid)', 'mark_conversation_read(uuid)', 'my_conversations()',
    'conversation_messages(uuid, timestamptz, uuid, integer)'
  ] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
end;
$$;

/* ------------------------------------------------------------------ */
/* Temps réel                                                          */
/* ------------------------------------------------------------------ */

-- Nouveaux messages et accusés de lecture, filtrés par la règle RLS.
alter publication supabase_realtime add table public.messages;

-- Indicateur de saisie : canal privé « typing:<id1>:<id2> » (identifiants
-- triés), ouvert aux deux amis seulement. Rien n'est enregistré.
create or replace function public.can_use_typing_topic(topic text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  parts text[];
begin
  if topic is null or topic !~ '^typing:[0-9a-f-]{36}:[0-9a-f-]{36}$' then return false; end if;
  parts := string_to_array(topic, ':');
  if parts[2] >= parts[3] then return false; end if;
  return auth.uid()::text in (parts[2], parts[3]) and public.are_friends(parts[2]::uuid, parts[3]::uuid);
end;
$$;
revoke all on function public.can_use_typing_topic(text) from public, anon;
grant execute on function public.can_use_typing_topic(text) to authenticated;

create policy "frappe : écoute réservée aux deux amis" on realtime.messages
  for select to authenticated
  using (realtime.messages.extension = 'broadcast' and public.can_use_typing_topic(realtime.topic()));

create policy "frappe : envoi réservé aux deux amis" on realtime.messages
  for insert to authenticated
  with check (realtime.messages.extension = 'broadcast' and public.can_use_typing_topic(realtime.topic()));
