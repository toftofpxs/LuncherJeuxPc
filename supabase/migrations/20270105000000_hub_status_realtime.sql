-- Gaming Hub : annonces, maintenance et fonctionnalités appliquées en direct.
-- À exécuter après 20270104000000_developer_console.sql.
--
-- Chaque modification des annonces ou des réglages publiés (console) envoie
-- un signal Realtime « broadcast » sur le canal public `hub-status`. Le
-- signal ne contient AUCUNE donnée : les Hubs ouverts relisent simplement
-- `hub_status()`. Les tables restent illisibles directement (l'auteur d'une
-- annonce, adresse d'administrateur, n'est jamais exposé).

create or replace function console.notify_hub_status()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  -- Realtime absent (tests) ou indisponible : la modification passe quand même,
  -- les Hubs relisent l'état à leur prochaine vérification.
  if to_regprocedure('realtime.send(jsonb, text, text, boolean)') is not null then
    begin
      execute 'select realtime.send($1, $2, $3, false)' using '{}'::jsonb, 'changed', 'hub-status';
    exception when others then
      null;
    end;
  end if;
  return null;
end;
$$;
revoke all on function console.notify_hub_status() from public;

drop trigger if exists console_notify_announcements on public.announcements;
create trigger console_notify_announcements after insert or update or delete on public.announcements
  for each statement execute function console.notify_hub_status();
drop trigger if exists console_notify_platform_config on public.platform_config;
create trigger console_notify_platform_config after insert or update or delete on public.platform_config
  for each statement execute function console.notify_hub_status();

-- `next_change_at` : prochaine heure où l'état publié change tout seul
-- (annonce qui commence ou se termine, maintenance programmée) ; le Hub
-- relit l'état à ce moment-là, sans attendre.
create or replace function public.hub_status()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  with m as (select value from public.platform_config where key = 'maintenance')
  select jsonb_build_object(
    'maintenance', (select value from m),
    'features', (select value from public.platform_config where key = 'features'),
    'versions', (select value from public.platform_config where key = 'versions'),
    'announcements', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'body', a.body, 'level', a.level,
                                          'starts_at', a.starts_at, 'ends_at', a.ends_at) order by a.starts_at desc)
        from public.announcements a
       where a.active and a.starts_at <= now() and (a.ends_at is null or a.ends_at > now())), '[]'::jsonb),
    'next_change_at', (
      select min(t) from (
        select a.starts_at as t from public.announcements a where a.active and a.starts_at > now()
        union all
        select a.ends_at from public.announcements a where a.active and a.ends_at > now()
        union all
        select case when (select value ->> 'starts_at' from m) ~ '^\d{4}-\d{2}-\d{2}' then (select value ->> 'starts_at' from m)::timestamptz end
        union all
        select case when (select value ->> 'ends_at' from m) ~ '^\d{4}-\d{2}-\d{2}' then (select value ->> 'ends_at' from m)::timestamptz end
      ) s where t > now()));
$$;
revoke all on function public.hub_status() from public;
grant execute on function public.hub_status() to anon, authenticated;
