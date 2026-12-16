-- Gaming Hub : Gaming Wrapped, bilans mensuels et annuels. À exécuter après
-- 20270101000000_trophies.sql.
--
-- Principes :
--   - Le temps de jeu, les sessions et les habitudes ne sont connus que du PC
--     du joueur (sessions chronométrées par le Hub, relevés des plateformes).
--     Chaque PC calcule les agrégats de ses mois (heure locale) et les dépose
--     ici : un bilan par compte, par PC (`device`, identifiant aléatoire
--     tiré par le launcher) et par mois.
--   - Les agrégats sont additifs (minutes par jeu, par jour, par heure, par
--     jour de semaine) : le launcher fusionne les PC d'un même compte et
--     construit le bilan annuel à partir des douze mois. Rien n'est perdu au
--     changement de mois ou d'année, même si l'historique local est effacé
--     ou si le Hub est réinstallé.
--   - Données privées : lisibles et effaçables par leur seul propriétaire,
--     tables illisibles directement, écriture bornée (format du mois, taille,
--     nombre de PC et de bilans, mois futurs refusés).

create table public.wrapped_reports (
  user_id    uuid not null references auth.users (id) on delete cascade,
  device     uuid not null,
  period     text not null check (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  data       jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) <= 98304),
  updated_at timestamptz not null default now(),
  primary key (user_id, device, period)
);

alter table public.wrapped_reports enable row level security;
revoke all on public.wrapped_reports from anon, authenticated;

/* ------------------------------------------------------------------ */
/* Fonctions                                                           */
/* ------------------------------------------------------------------ */

-- Dépose (ou remplace) les bilans mensuels de ce PC. `reports` :
-- [{ "period": "2026-12", "data": { "v": 1, "minutes": …, … } }, …].
-- Renvoie le nombre de bilans enregistrés.
create or replace function public.save_wrapped(device_id uuid, reports jsonb)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  item jsonb;
  month text;
  payload jsonb;
  saved integer := 0;
  -- Mois local le plus avancé possible (UTC+14).
  latest text := to_char((now() at time zone 'UTC') + interval '14 hours', 'YYYY-MM');
begin
  if me is null then raise exception 'not_authenticated'; end if;
  if device_id is null then raise exception 'invalid_device'; end if;
  if reports is null or jsonb_typeof(reports) <> 'array' then raise exception 'invalid_wrapped'; end if;
  if jsonb_array_length(reports) > 36 then raise exception 'too_many_wrapped'; end if;
  if (select count(distinct w.device) from public.wrapped_reports w where w.user_id = me and w.device <> device_id) >= 8 then
    raise exception 'too_many_devices';
  end if;

  for item in select value from jsonb_array_elements(reports) loop
    month := item ->> 'period';
    payload := item -> 'data';
    if month is null or month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' or month < '2015-01' or month > latest then
      raise exception 'invalid_period';
    end if;
    if payload is null or jsonb_typeof(payload) <> 'object' or (payload ->> 'v') is distinct from '1'
       or jsonb_typeof(payload -> 'minutes') <> 'number' or jsonb_typeof(payload -> 'games') <> 'object'
       or (payload ->> 'minutes')::numeric < 0
       -- Temps mesuré par un PC : au plus la durée du mois.
       or (payload ->> 'minutes')::numeric > 31 * 24 * 60
       or pg_column_size(payload) > 98304 then
      raise exception 'invalid_wrapped';
    end if;
    insert into public.wrapped_reports as w (user_id, device, period, data, updated_at)
    values (me, device_id, month, payload, now())
    on conflict (user_id, device, period) do update
       set data = excluded.data, updated_at = now()
     where w.data is distinct from excluded.data;
    saved := saved + 1;
  end loop;

  if (select count(*) from public.wrapped_reports w where w.user_id = me) > 600 then
    raise exception 'too_many_wrapped';
  end if;
  return saved;
end;
$$;

-- Tous mes bilans, tous PC confondus.
create or replace function public.my_wrapped()
returns table (device uuid, period text, data jsonb, updated_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select w.device, w.period, w.data, w.updated_at
    from public.wrapped_reports w
   where w.user_id = auth.uid()
   order by w.period, w.device;
$$;

-- Efface mes bilans enregistrés en ligne (ceux d'un seul PC, ou tous).
create or replace function public.clear_wrapped(device_id uuid default null)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  removed integer;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  delete from public.wrapped_reports w
   where w.user_id = auth.uid() and (device_id is null or w.device = device_id);
  get diagnostics removed = row_count;
  return removed;
end;
$$;

/* ------------------------------------------------------------------ */
/* Droits                                                              */
/* ------------------------------------------------------------------ */

do $$
declare
  fn text;
begin
  foreach fn in array array['save_wrapped(uuid, jsonb)', 'my_wrapped()', 'clear_wrapped(uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', fn);
    execute format('grant execute on function public.%s to authenticated', fn);
  end loop;
end;
$$;
