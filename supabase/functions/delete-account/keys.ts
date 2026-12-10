/**
 * Reads the API keys Supabase injects into every Edge Function, in the
 * current (non-legacy) format: SUPABASE_PUBLISHABLE_KEYS and
 * SUPABASE_SECRET_KEYS, each a JSON object of keys by name. This function
 * uses the key named `default` from each.
 *
 * Fails closed: a missing variable, malformed JSON, a missing or empty
 * `default`, or a value of the wrong kind (including a legacy JWT) makes
 * the whole configuration unusable. There is deliberately no fallback to
 * the legacy SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY variables.
 *
 * Errors name only the variable and the problem — never a key value.
 * No imports, so it runs unchanged under Deno and under Node in tests.
 */
export type ApiKeyVariable = 'SUPABASE_PUBLISHABLE_KEYS' | 'SUPABASE_SECRET_KEYS';

export type ApiKeyProblem = 'missing' | 'malformed_json' | 'not_an_object' | 'no_default_key' | 'wrong_key_kind';

export type ApiKeys =
  | { ok: true; publishableKey: string; secretKey: string }
  | { ok: false; variable: ApiKeyVariable; problem: ApiKeyProblem };

const PREFIX: Record<ApiKeyVariable, string> = {
  SUPABASE_PUBLISHABLE_KEYS: 'sb_publishable_',
  SUPABASE_SECRET_KEYS: 'sb_secret_',
};

function readDefault(
  variable: ApiKeyVariable,
  raw: string | undefined
): { ok: true; key: string } | { ok: false; variable: ApiKeyVariable; problem: ApiKeyProblem } {
  if (raw === undefined || raw.trim() === '') return { ok: false, variable, problem: 'missing' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, variable, problem: 'malformed_json' };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, variable, problem: 'not_an_object' };
  }
  const key = (parsed as Record<string, unknown>).default;
  if (typeof key !== 'string' || key.trim() === '') return { ok: false, variable, problem: 'no_default_key' };
  if (!key.startsWith(PREFIX[variable])) return { ok: false, variable, problem: 'wrong_key_kind' };
  return { ok: true, key: key.trim() };
}

/** `getEnv` is `Deno.env.get` in the function, a fake map in tests. */
export function readApiKeys(getEnv: (name: string) => string | undefined): ApiKeys {
  const publishable = readDefault('SUPABASE_PUBLISHABLE_KEYS', getEnv('SUPABASE_PUBLISHABLE_KEYS'));
  if (!publishable.ok) return publishable;
  const secret = readDefault('SUPABASE_SECRET_KEYS', getEnv('SUPABASE_SECRET_KEYS'));
  if (!secret.ok) return secret;
  return { ok: true, publishableKey: publishable.key, secretKey: secret.key };
}
