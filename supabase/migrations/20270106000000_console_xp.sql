-- Gaming Hub : gestion de l'XP et des niveaux depuis la Developer Console.
-- À exécuter après 20270105000000_hub_status_realtime.sql.
--
-- Comme les GH Coins, l'XP d'un joueur ne change que par une ligne du
-- registre `xp_ledger` (type `admin`, positive ou négative) : le niveau se
-- recalcule à partir du total. Le motif saisi par l'administrateur et son
-- identité restent dans l'audit ; le joueur voit « Ajustement de l'équipe
-- Gaming Hub » dans son historique d'XP. Permission dédiée : progress.adjust.

-- Registre d'XP : opérations administratives (ajout, retrait, niveau fixé).
alter table public.xp_ledger drop constraint if exists xp_ledger_kind_check;
alter table public.xp_ledger drop constraint if exists xp_ledger_amount_check;
alter table public.xp_ledger add constraint xp_ledger_kind_check
  check (kind in ('trophy', 'challenge', 'daily', 'discovery', 'admin'));
alter table public.xp_ledger add constraint xp_ledger_amount_check
  check ((kind <> 'admin' and amount between 1 and 5000)
      or (kind = 'admin' and amount <> 0 and amount between -2000000 and 2000000));

create or replace function console.permission_catalog()
returns text[]
language sql immutable
as $$
  select array[
    'overview.view', 'live.view',
    'users.view', 'users.email', 'users.sanction', 'users.sessions', 'users.reset',
    'roles.manage', 'admins.manage',
    'economy.view', 'economy.adjust',
    'progress.adjust',
    'trophies.view', 'trophies.manage', 'trophies.grant',
    'badges.manage', 'store.view', 'store.manage',
    'reports.view', 'reports.manage', 'reports.evidence',
    'logs.view', 'logs.export', 'monitoring.view', 'audit.view',
    'settings.view', 'settings.manage'
  ];
$$;

-- Le rôle Admin par défaut reçoit la nouvelle permission (Super Admin : tout).
update console.admin_roles
   set permissions = array_append(permissions, 'progress.adjust'), updated_at = now()
 where id = 'admin' and not ('progress.adjust' = any (permissions));

-- XP : ajouter, retirer, fixer le total, ou fixer le niveau (1 à 99).
create or replace function console.api_xp_adjust(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  uid uuid := (p ->> 'user')::uuid;
  mode text := p ->> 'mode';
  amount bigint := (p ->> 'amount')::bigint;
  why text := console.reason(p);
  before_xp bigint;
  target bigint;
  delta bigint;
  r jsonb;
begin
  perform console.need('progress.adjust');
  if uid is null or not exists (select 1 from public.profiles where id = uid) then raise exception 'not_found'; end if;
  if amount is null or amount < 0 then raise exception 'invalid_amount'; end if;
  -- Un ajustement à la fois par joueur (total relu sous verrou).
  perform pg_advisory_xact_lock(hashtext('console.xp:' || uid::text));
  before_xp := public.xp_total(uid);
  target := case mode
    when 'add' then before_xp + amount
    when 'remove' then before_xp - amount
    when 'set_xp' then amount
    when 'set_level' then case when amount between 1 and 99 then public.level_floor(amount::integer) end
  end;
  if mode not in ('add', 'remove', 'set_xp', 'set_level') then raise exception 'invalid_mode'; end if;
  if target is null then raise exception 'invalid_level'; end if;
  if target < 0 then raise exception 'insufficient_xp'; end if;
  if target > public.level_floor(99) * 4 then raise exception 'invalid_amount'; end if;
  delta := target - before_xp;
  if delta = 0 then raise exception 'no_change'; end if;
  if abs(delta) > 2000000 then raise exception 'invalid_amount'; end if;

  insert into public.xp_ledger (user_id, source, kind, amount, reason)
  values (uid, 'admin:' || gen_random_uuid(), 'admin', delta::integer, 'Ajustement de l’équipe Gaming Hub');
  perform console.refresh_progress(uid);

  r := jsonb_build_object(
    'xp_before', before_xp, 'xp_after', target, 'delta', delta,
    'level_before', public.level_of(before_xp), 'level_after', public.level_of(target));
  perform console.audit('xp.' || mode, 'user', uid::text, why, r);
  return r;
end;
$$;
alter function console.api_xp_adjust(jsonb) owner to gh_console_api;
revoke all on function console.api_xp_adjust(jsonb) from public;
grant execute on function console.api_xp_adjust(jsonb) to gh_console_api;

grant insert on public.xp_ledger to gh_console_api;
