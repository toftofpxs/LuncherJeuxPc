// Fonction Edge « gif-search » : recherche de GIF (GIPHY) pour les
// discussions. La logique est dans handler.ts ; ici, seulement les services
// réels : clé GIPHY (secret GIPHY_API_KEY) et vérification du joueur connecté.
//
// Déploiement : `supabase functions deploy gif-search`, puis
// `supabase secrets set GIPHY_API_KEY=…` (voir supabase/README.md).
import { createClient } from 'npm:@supabase/supabase-js@2'
import { createHandler } from './handler.ts'

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
})

Deno.serve(
  createHandler({
    apiKey: Deno.env.get('GIPHY_API_KEY')?.trim() ?? '',
    userOf: async (token) => (await admin.auth.getUser(token)).data.user?.id ?? null,
    fetch,
  }),
)
