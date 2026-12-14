-- Gaming Hub : e-mails de compte envoyés avec Resend (vérification de
-- l'adresse, mot de passe oublié, changement d'adresse).
-- À exécuter après 20261217000000_privacy.sql.
--
-- - Les comptes restent ceux de Supabase Auth (mots de passe hachés par le
--   service, sessions) : aucun second système de comptes.
-- - Supabase Auth n'envoie plus lui-même ses e-mails : il appelle la fonction
--   Edge `auth-email` (Send Email Hook), qui crée un jeton à elle et envoie
--   l'e-mail avec Resend. Le lien ouvre la page publique du Hub, qui renvoie
--   le jeton à `auth-email` ; c'est elle seule qui confirme l'adresse, change
--   le mot de passe ou l'adresse (API d'administration de Supabase Auth).
-- - Jeton : 32 octets aléatoires, jamais stocké ; seule son empreinte SHA-256
--   l'est ici. Expiration par usage, utilisable une seule fois, et tout
--   nouveau jeton (ou une utilisation) annule les précédents du même usage.
-- - Ni les clients (anon, authenticated) ni la page ne lisent cette table ni
--   n'appellent ces fonctions : réservées à `service_role` (fonction Edge).
-- - Limite : un e-mail par minute et 5 par heure pour un compte et un usage,
--   10 par heure vers une même adresse (tous comptes confondus).

create table public.email_tokens (
  id          uuid primary key default gen_random_uuid(),
  -- Pas de clé étrangère vers auth.users : Supabase appelle le hook pendant
  -- l'inscription, avant que le compte soit enregistré (voir
  -- 20261219000000_email_tokens_fk.sql). Nettoyage par déclencheur.
  user_id     uuid not null,
  purpose     text not null check (purpose in ('verify', 'reset', 'email_change')),
  token_hash  text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  -- Destinataire : l'adresse du compte, ou la nouvelle adresse demandée.
  email       text not null check (char_length(email) between 3 and 320),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null,
  used_at     timestamptz,
  -- Remplacé par un jeton plus récent, envoi échoué, ou jeton du même usage
  -- utilisé entre-temps.
  revoked_at  timestamptz
);
create index email_tokens_user_purpose on public.email_tokens (user_id, purpose, created_at desc);
create index email_tokens_recipient on public.email_tokens (lower(email), created_at desc);

alter table public.email_tokens enable row level security;
revoke all on public.email_tokens from public, anon, authenticated;

/* ------------------------------------------------------------------ */
/* Fonctions (service_role uniquement)                                 */
/* ------------------------------------------------------------------ */

-- Enregistre un nouveau jeton (empreinte) après les contrôles de débit, et
-- annule les jetons encore valides du même compte pour le même usage.
create or replace function public.issue_email_token(
  p_user uuid, p_purpose text, p_hash text, p_email text, p_ttl_minutes integer
) returns timestamptz
language plpgsql security definer set search_path = ''
as $$
declare
  expires timestamptz := now() + make_interval(mins => p_ttl_minutes);
begin
  if p_ttl_minutes is null or p_ttl_minutes not between 5 and 2880 then raise exception 'invalid_ttl'; end if;
  -- Verrou par compte : deux demandes simultanées ne passent pas toutes deux.
  perform pg_advisory_xact_lock(hashtext('email_tokens:' || p_user::text));

  if exists (select 1 from public.email_tokens
              where user_id = p_user and purpose = p_purpose and created_at > now() - interval '60 seconds') then
    raise exception 'email_rate_limited';
  end if;
  if (select count(*) from public.email_tokens
       where user_id = p_user and purpose = p_purpose and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'email_rate_limited';
  end if;
  if (select count(*) from public.email_tokens
       where lower(email) = lower(btrim(p_email)) and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'email_rate_limited';
  end if;

  update public.email_tokens set revoked_at = now()
   where user_id = p_user and purpose = p_purpose and used_at is null and revoked_at is null;
  insert into public.email_tokens (user_id, purpose, token_hash, email, expires_at)
  values (p_user, p_purpose, p_hash, btrim(p_email), expires);

  -- Ménage : plus rien d'utile après une semaine.
  delete from public.email_tokens where created_at < now() - interval '7 days';
  return expires;
end;
$$;

-- Annule un jeton dont l'e-mail n'a pas pu partir.
create or replace function public.revoke_email_token(p_hash text)
returns void
language sql security definer set search_path = ''
as $$
  update public.email_tokens set revoked_at = coalesce(revoked_at, now())
   where token_hash = p_hash and used_at is null;
$$;

-- État d'un jeton sans l'utiliser : valid, invalid, expired, used, replaced.
create or replace function public.check_email_token(p_hash text, p_purpose text)
returns table (status text, email text)
language sql stable security definer set search_path = ''
as $$
  select coalesce(
           (select case
                     when t.used_at is not null then 'used'
                     when t.revoked_at is not null then 'replaced'
                     when t.expires_at <= now() then 'expired'
                     else 'valid'
                   end
              from public.email_tokens t where t.token_hash = p_hash and t.purpose = p_purpose),
           'invalid'),
         (select t.email from public.email_tokens t
           where t.token_hash = p_hash and t.purpose = p_purpose
             and t.used_at is null and t.revoked_at is null and t.expires_at > now());
$$;

-- Utilise un jeton (une seule fois, verrou de ligne) : `ok` avec le compte
-- et l'adresse, sinon la raison du refus. Les autres jetons du même compte
-- et du même usage encore valides sont annulés.
create or replace function public.consume_email_token(p_hash text, p_purpose text)
returns table (status text, user_id uuid, email text)
language plpgsql security definer set search_path = ''
as $$
#variable_conflict use_column
declare
  t public.email_tokens;
begin
  select * into t from public.email_tokens
   where token_hash = p_hash and purpose = p_purpose
   for update;
  if not found then return query select 'invalid', null::uuid, null::text; return; end if;
  if t.used_at is not null then return query select 'used', null::uuid, null::text; return; end if;
  if t.revoked_at is not null then return query select 'replaced', null::uuid, null::text; return; end if;
  if t.expires_at <= now() then return query select 'expired', null::uuid, null::text; return; end if;

  update public.email_tokens set used_at = now() where id = t.id;
  update public.email_tokens set revoked_at = now()
   where email_tokens.user_id = t.user_id and purpose = t.purpose and id <> t.id
     and used_at is null and revoked_at is null;
  return query select 'ok', t.user_id, t.email;
end;
$$;

-- Rend un jeton utilisable de nouveau quand l'action qui suivait a échoué
-- (service d'authentification injoignable, mot de passe refusé) : le joueur
-- peut réessayer avec le même lien tant qu'il n'a pas expiré.
create or replace function public.release_email_token(p_hash text)
returns void
language sql security definer set search_path = ''
as $$
  update public.email_tokens set used_at = null
   where token_hash = p_hash and used_at is not null and revoked_at is null;
$$;

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'issue_email_token(uuid, text, text, text, integer)',
    'revoke_email_token(text)',
    'check_email_token(text, text)',
    'consume_email_token(text, text)',
    'release_email_token(text)'
  ] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', fn);
    execute format('grant execute on function public.%s to service_role', fn);
  end loop;
end;
$$;
