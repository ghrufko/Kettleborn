/**
 * Reads the two EXPO_PUBLIC_* environment variables Expo inlines into the
 * bundle at build time (babel-preset-expo does this automatically for any
 * env var prefixed EXPO_PUBLIC_ — no extra babel/webpack config needed,
 * confirmed against this project's existing babel.config.js). Neither
 * value is a secret: EXPO_PUBLIC_SUPABASE_URL is a public project
 * endpoint, and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY holds Supabase's
 * publishable key (`sb_publishable_...`), which is designed to be shipped
 * in client code and is meaningless without Row Level Security enforcing
 * access — see supabase/README.md's "Why public client keys are not
 * secrets" section.
 *
 * API-key migration: EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY replaces
 * EXPO_PUBLIC_SUPABASE_ANON_KEY. The old name is deliberately NOT read
 * anywhere in client code: Expo inlines every EXPO_PUBLIC_ variable the
 * code references, so reading it (even only to warn) would copy whatever
 * it still holds into the bundle. Only a `sb_publishable_` key is
 * accepted — legacy JWT keys (anon or service_role) and secret keys
 * (`sb_secret_`) are refused, and the app stays in local guest mode.
 *
 * This module never throws and never performs I/O — it only inspects
 * process.env synchronously, so calling it costs nothing and cannot fail
 * the app's local-first startup path.
 */

export type SupabaseConfigInvalidReason =
  | 'missing_url'
  | 'missing_publishable_key'
  | 'malformed_url'
  | 'publishable_key_too_short'
  | 'secret_key_in_publishable_key_slot'
  | 'legacy_jwt_key'
  | 'not_a_publishable_key';

export type SupabaseConfigState =
  | { status: 'unconfigured' }
  | { status: 'invalid'; reason: SupabaseConfigInvalidReason; detail: string }
  | { status: 'configured'; url: string; publishableKey: string };

/**
 * Best-effort detection of a secret/service-role key placed where the
 * publishable key belongs — a config mistake with real consequences (a
 * secret key bypasses RLS entirely), so it's worth catching even
 * heuristically. Never attempts to verify the key cryptographically; this
 * is a shape/role sanity check on a key we already trust was issued by
 * Supabase, not an authenticity check.
 */
function looksLikeSecretKey(key: string): boolean {
  // Supabase's current API key format: publishable keys start with
  // `sb_publishable_`, secret keys with `sb_secret_`.
  if (key.startsWith('sb_secret_')) {
    return true;
  }
  // Legacy format: both the anon key and the service_role key are JWTs:
  // header.payload.signature. Only the decoded payload's `role` claim
  // tells them apart. Decoded without verifying the signature — there is
  // no secret to verify with here, and none is needed for this check.
  const parts = key.split('.');
  if (parts.length === 3) {
    try {
      const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const payload = JSON.parse(
        typeof atob === 'function'
          ? atob(base64)
          : Buffer.from(base64, 'base64').toString('utf8')
      );
      if (payload && (payload.role === 'service_role' || payload.role === 'secret')) {
        return true;
      }
    } catch {
      // Not decodable — this heuristic simply doesn't apply; fall through
      // to the remaining checks.
    }
  }
  return false;
}

/**
 * The legacy JWT-based API keys (anon and service_role) are retired in
 * favour of `sb_publishable_` / `sb_secret_` keys, so a JWT-shaped value
 * here is a stale configuration: reject it rather than build a client that
 * every request would fail with once the legacy keys are deactivated.
 */
function looksLikeLegacyJwtKey(key: string): boolean {
  return /^eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/.test(key);
}

/**
 * Computes the current Supabase configuration state from environment
 * variables. Pure and synchronous — call it as often as needed, it never
 * caches and never performs network access (callers that want a cached
 * decision should cache the result themselves, see client.ts).
 */
export function getSupabaseConfigState(): SupabaseConfigState {
  // Both must stay literal `process.env.EXPO_PUBLIC_...` member accesses for Expo to inline them.
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim();
  const publishableKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();

  if (!url && !publishableKey) {
    return { status: 'unconfigured' };
  }
  if (!url) {
    return {
      status: 'invalid',
      reason: 'missing_url',
      detail: 'EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY is set but EXPO_PUBLIC_SUPABASE_URL is not.',
    };
  }
  if (!publishableKey) {
    return {
      status: 'invalid',
      reason: 'missing_publishable_key',
      detail:
        'EXPO_PUBLIC_SUPABASE_URL is set but EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY is not. It replaces EXPO_PUBLIC_SUPABASE_ANON_KEY, which is no longer read — see supabase/README.md.',
    };
  }

  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') {
      return {
        status: 'invalid',
        reason: 'malformed_url',
        detail: `EXPO_PUBLIC_SUPABASE_URL must use https:// (got "${parsed.protocol}").`,
      };
    }
  } catch {
    return {
      status: 'invalid',
      reason: 'malformed_url',
      detail: 'EXPO_PUBLIC_SUPABASE_URL is not a valid URL.',
    };
  }

  if (publishableKey.length < 20) {
    return {
      status: 'invalid',
      reason: 'publishable_key_too_short',
      detail: 'EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY is implausibly short to be a real Supabase key.',
    };
  }

  if (looksLikeSecretKey(publishableKey)) {
    return {
      status: 'invalid',
      reason: 'secret_key_in_publishable_key_slot',
      detail:
        'EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY appears to be a secret/service-role key, not a publishable key. Refusing to use a secret key client-side — see supabase/README.md.',
    };
  }

  if (looksLikeLegacyJwtKey(publishableKey)) {
    return {
      status: 'invalid',
      reason: 'legacy_jwt_key',
      detail:
        "EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY holds a legacy JWT-based key. Use the project's publishable key (sb_publishable_...) instead — see supabase/README.md.",
    };
  }

  if (!publishableKey.startsWith('sb_publishable_')) {
    return {
      status: 'invalid',
      reason: 'not_a_publishable_key',
      detail:
        "EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY must be the project's publishable key (it starts with sb_publishable_) — see supabase/README.md.",
    };
  }

  return { status: 'configured', url, publishableKey };
}

/** Convenience check that doesn't require the caller to pattern-match the state. */
export function isSupabaseConfigured(): boolean {
  return getSupabaseConfigState().status === 'configured';
}
