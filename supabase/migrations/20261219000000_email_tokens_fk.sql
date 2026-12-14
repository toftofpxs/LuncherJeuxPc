-- Gaming Hub : correctif des e-mails de compte. À exécuter après
-- 20261218000000_email_tokens.sql (sans effet si déjà appliqué).
--
-- Supabase Auth appelle le Send Email Hook pendant l'inscription, dans la
-- transaction qui crée le compte : la fonction Edge, sur sa propre
-- connexion, ne voit pas encore le compte. La clé étrangère vers auth.users
-- refusait donc le jeton (« Service currently unavailable due to hook »).
-- Elle est remplacée par un déclencheur qui efface les jetons d'un compte
-- supprimé. Si l'inscription échoue après le hook, le jeton reste orphelin :
-- inutilisable (aucun compte à confirmer), il expire puis il est purgé.

alter table public.email_tokens drop constraint if exists email_tokens_user_id_fkey;

create or replace function public.delete_email_tokens()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.email_tokens where user_id = old.id;
  return old;
end;
$$;
revoke all on function public.delete_email_tokens() from public, anon, authenticated;

drop trigger if exists on_auth_user_deleted_email_tokens on auth.users;
create trigger on_auth_user_deleted_email_tokens
  after delete on auth.users
  for each row execute function public.delete_email_tokens();
