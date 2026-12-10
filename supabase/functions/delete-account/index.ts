// Cloud Save P10 — Supabase Edge Function "delete-account". NOT DEPLOYED:
// deploying requires explicit approval (P11). Runs on Deno inside Supabase.
//
// Credentials: only the values Supabase injects into every Edge Function's
// environment — SUPABASE_URL plus the current API keys,
// SUPABASE_PUBLISHABLE_KEYS and SUPABASE_SECRET_KEYS (JSON objects; the
// `default` key of each is used, see keys.ts). The legacy SUPABASE_ANON_KEY
// and SUPABASE_SERVICE_ROLE_KEY are never read. Nothing secret is stored in
// this repository, and the secret key never reaches a client: the app calls
// this function with its own access token.
//
// Two independent checks guard every deletion: the platform's verify_jwt
// check (left at its default, on, in supabase/config.toml), then the handler
// verifies the caller's own access token with Supabase Auth and deletes only
// the account that token belongs to.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { handleDeleteAccount, handleUnavailable } from './handler.ts';
import { readApiKeys } from './keys.ts';

const url = Deno.env.get('SUPABASE_URL') ?? '';
const keys = readApiKeys((name) => Deno.env.get(name));

if (!url) {
  console.error('delete-account: SUPABASE_URL is missing; refusing all requests');
} else if (!keys.ok) {
  // Names the variable and the problem only — never a value.
  console.error(`delete-account: ${keys.variable} is unusable (${keys.problem}); refusing all requests`);
}

Deno.serve((request: Request) => {
  if (!url || !keys.ok) return handleUnavailable(request);
  const { publishableKey, secretKey } = keys;
  return handleDeleteAccount(request, {
    async getUserIdFromToken(token) {
      const client = createClient(url, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
      const { data, error } = await client.auth.getUser(token);
      return error || !data.user ? null : data.user.id;
    },
    async deleteUser(userId) {
      const admin = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
      const { error } = await admin.auth.admin.deleteUser(userId);
      return { error: error ? error.message : null };
    },
  });
});
