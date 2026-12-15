-- Phase 9 : durcissement et performances (retours de `supabase db advisors`).
-- Aucune règle d'accès ne change : on accélère seulement les mêmes vérifications.

-- 1. Index sur les clés étrangères non couvertes : accélère les suppressions en
--    cascade (compte supprimé, message effacé, groupe dissous) et les jointures.
create index if not exists message_attachments_conversation on public.message_attachments (conversation_id);
create index if not exists message_reactions_conversation on public.message_reactions (conversation_id);
create index if not exists conversation_members_added_by on public.conversation_members (added_by);
create index if not exists sticker_favorites_sticker on public.sticker_favorites (sticker_id);
create index if not exists chat_messages_sticker on public.chat_messages (sticker) where sticker is not null;
create index if not exists blocks_blocked on public.blocks (blocked);
create index if not exists friend_requests_sender on public.friend_requests (sender);

-- 2. Politiques RLS : `(select auth.uid())` est évalué une fois par requête
--    au lieu d'une fois par ligne (même règle, moins de travail).
drop policy "favoris lisibles par leur propriétaire" on public.sticker_favorites;
create policy "favoris lisibles par leur propriétaire" on public.sticker_favorites
  for select to authenticated using (user_id = (select auth.uid()));

drop policy "réglages de conversation lisibles par leur propriétaire" on public.conversation_prefs;
create policy "réglages de conversation lisibles par leur propriétaire" on public.conversation_prefs
  for select to authenticated using (user_id = (select auth.uid()));

-- 3. Clé primaire pour la table de limitation des réactions (purges et
--    réplication fiables).
alter table public.reaction_events add column id bigint generated always as identity;
alter table public.reaction_events add primary key (id);
