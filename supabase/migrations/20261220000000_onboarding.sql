-- Gaming Hub : guide de bienvenue (« Get Started »). À exécuter après
-- 20261219000000_email_tokens_fk.sql.
--
-- Une ligne par joueur : dernière étape vue (reprise si le Hub est fermé en
-- cours de route) et date de fin. Pas de ligne, ou pas de date de fin : le
-- guide s'ouvre à la prochaine connexion. Il ne s'ouvre plus de lui-même une
-- fois terminé ou ignoré ; Paramètres › Préférences générales permet de le
-- revoir sans rien changer ici.
--
-- Lisible et modifiable par le joueur lui-même uniquement, par les fonctions
-- ci-dessous (la table n'est pas exposée). Tous les comptes, anciens
-- compris, commencent sans ligne : chacun voit le guide une fois.

create table if not exists public.onboarding (
  user_id      uuid primary key references public.profiles (id) on delete cascade,
  last_step    smallint not null default 0 check (last_step between 0 and 30),
  completed_at timestamptz,
  -- Terminé par « Passer le guide » plutôt que par la dernière étape.
  skipped      boolean not null default false,
  updated_at   timestamptz not null default now()
);

alter table public.onboarding enable row level security;
revoke all on public.onboarding from anon, authenticated;

-- État du joueur connecté (aucune ligne : guide jamais commencé).
create or replace function public.my_onboarding()
returns table (last_step smallint, completed_at timestamptz, skipped boolean)
language sql stable security definer set search_path = ''
as $$
  select o.last_step, o.completed_at, o.skipped
    from public.onboarding o
   where o.user_id = auth.uid();
$$;

-- Enregistre la progression. Une fin enregistrée n'est jamais effacée : revoir
-- le guide depuis les paramètres ne le fait pas réapparaître au démarrage.
create or replace function public.save_onboarding(step integer, done boolean, was_skipped boolean default false)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if step is null or step < 0 or step > 30 then raise exception 'invalid_step'; end if;
  insert into public.onboarding as o (user_id, last_step, completed_at, skipped, updated_at)
  values (auth.uid(), step, case when done then now() end, done and coalesce(was_skipped, false), now())
  on conflict (user_id) do update
     set last_step    = excluded.last_step,
         completed_at = coalesce(o.completed_at, excluded.completed_at),
         skipped      = case when o.completed_at is null then excluded.skipped else o.skipped end,
         updated_at   = now();
end;
$$;

revoke all on function public.my_onboarding() from public, anon;
revoke all on function public.save_onboarding(integer, boolean, boolean) from public, anon;
grant execute on function public.my_onboarding() to authenticated;
grant execute on function public.save_onboarding(integer, boolean, boolean) to authenticated;
