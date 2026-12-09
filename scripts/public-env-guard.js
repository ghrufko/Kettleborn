/**
 * Build-time guard: refuses to bundle the app if any EXPO_PUBLIC_* variable
 * holds a privileged Supabase credential.
 *
 * Expo inlines every EXPO_PUBLIC_* variable the code references into the
 * web and Android bundles. src/services/supabase/config.ts already refuses
 * to USE a secret key placed in EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY, but
 * refusing to use it does not stop the value being copied into the bundle.
 * This check runs when Metro loads its config (metro.config.js), before
 * anything is bundled, and fails the build instead.
 *
 * Flags (by variable NAME only — a value is never printed):
 * - any `sb_secret_` key;
 * - any JWT whose payload role is service_role or supabase_admin (the
 *   legacy service_role key).
 *
 * Plain CommonJS with no dependencies: metro.config.js is loaded by Node
 * directly, without the app's TypeScript tooling.
 */

function jwtRole(value) {
  const parts = value.split('.');
  if (parts.length !== 3 || !value.startsWith('eyJ')) return null;
  try {
    const json = JSON.parse(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    return json && typeof json.role === 'string' ? json.role : null;
  } catch {
    return null;
  }
}

/** Returns `{ name, kind }` for every EXPO_PUBLIC_* variable holding a privileged credential. */
function findSecretsInPublicEnv(env) {
  const findings = [];
  for (const name of Object.keys(env).sort()) {
    if (!name.startsWith('EXPO_PUBLIC_')) continue;
    const value = String(env[name] ?? '').trim();
    if (!value) continue;
    if (value.includes('sb_secret_')) {
      findings.push({ name, kind: 'secret_api_key' });
      continue;
    }
    const role = jwtRole(value);
    if (role === 'service_role' || role === 'supabase_admin') findings.push({ name, kind: 'service_role_jwt' });
  }
  return findings;
}

/** Throws (naming only the variables) if any EXPO_PUBLIC_* variable holds a privileged credential. */
function assertNoSecretsInPublicEnv(env) {
  const findings = findSecretsInPublicEnv(env);
  if (findings.length === 0) return;
  const list = findings.map((f) => `${f.name} (${f.kind})`).join(', ');
  throw new Error(
    `Refusing to bundle: ${list} would be inlined into the public app bundle. ` +
      'EXPO_PUBLIC_* variables are public by definition — client code takes only the ' +
      'publishable key (EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...). ' +
      'Remove the secret from that variable; secret keys belong only in server-side environments.'
  );
}

module.exports = { findSecretsInPublicEnv, assertNoSecretsInPublicEnv };
