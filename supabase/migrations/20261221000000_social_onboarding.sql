-- Gaming Hub : guide de découverte du Social. À exécuter après
-- 20261220000000_onboarding.sql.
--
-- Deux états indépendants dans la même ligne par joueur :
--   - guide Gaming : last_step, completed_at, skipped (fonctions existantes) ;
--   - guide Social : social_last_step, social_completed_at, social_skipped.
-- Terminer l'un ne termine jamais l'autre. Les fonctions du guide Gaming ne
-- touchent pas aux colonnes Social (et inversement) : les versions du Hub
-- antérieures continuent de fonctionner.

alter table public.onboarding
  add column if not exists social_last_step    smallint not null default 0 check (social_last_step between 0 and 30),
  add column if not exists social_completed_at timestamptz,
  add column if not exists social_skipped      boolean not null default false;

-- État du guide Social du joueur connecté (aucune ligne : jamais commencé).
create or replace function public.my_social_onboarding()
returns table (last_step smallint, completed_at timestamptz, skipped boolean)
language sql stable security definer set search_path = ''
as $$
  select o.social_last_step, o.social_completed_at, o.social_skipped
    from public.onboarding o
   where o.user_id = auth.uid();
$$;

-- Progression du guide Social. Une fin enregistrée n'est jamais effacée.
create or replace function public.save_social_onboarding(step integer, done boolean, was_skipped boolean default false)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if step is null or step < 0 or step > 30 then raise exception 'invalid_step'; end if;
  insert into public.onboarding as o (user_id, social_last_step, social_completed_at, social_skipped, updated_at)
  values (auth.uid(), step, case when done then now() end, done and coalesce(was_skipped, false), now())
  on conflict (user_id) do update
     set social_last_step    = excluded.social_last_step,
         social_completed_at = coalesce(o.social_completed_at, excluded.social_completed_at),
         social_skipped      = case when o.social_completed_at is null then excluded.social_skipped else o.social_skipped end,
         updated_at          = now();
end;
$$;

revoke all on function public.my_social_onboarding() from public, anon;
revoke all on function public.save_social_onboarding(integer, boolean, boolean) from public, anon;
grant execute on function public.my_social_onboarding() to authenticated;
grant execute on function public.save_social_onboarding(integer, boolean, boolean) to authenticated;
