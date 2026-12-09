import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';

/**
 * Supabase API-key migration: the client uses only the publishable key, the
 * only privileged code (the delete-account Edge Function) uses only the new
 * secret key, nothing reads a legacy key variable, and a secret placed in a
 * public variable fails the build instead of entering a bundle. Synthetic
 * values only — no real key is used or read anywhere here.
 */
const ROOT = fileURLToPath(new URL('../../../', import.meta.url).href);
const require = createRequire(import.meta.url);
const guard = require(join(ROOT, 'scripts/public-env-guard.js'));

const b64url = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const fakeJwt = (role: string) => `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ role, iss: 'supabase' })}.${randomBytes(24).toString('base64url')}`;
const fakeSecret = () => `sb_secret_${randomBytes(30).toString('base64url')}`;
const fakePublishable = () => `sb_publishable_${randomBytes(20).toString('base64url')}`;

/** App source that ships in the bundles: src/ (minus tests and test tooling), engines/, App.tsx. */
function appSources(): string[] {
  const out: string[] = [join(ROOT, 'App.tsx')];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        if (name === '__tests__' || name === 'testing' || name === 'node_modules') continue;
        walk(path);
      } else if (/\.(ts|tsx|js|jsx)$/.test(name)) out.push(path);
    }
  };
  walk(join(ROOT, 'src'));
  walk(join(ROOT, 'engines'));
  return out;
}

/** Code without comment lines (comments may name the legacy variables to explain the migration). */
const codeOf = (path: string) =>
  readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
    .join('\n');

test('client: the app reads exactly the URL, the publishable key and the sync flag from EXPO_PUBLIC_ variables', () => {
  const names = new Set<string>();
  for (const file of appSources()) for (const m of codeOf(file).matchAll(/process\.env\.(EXPO_PUBLIC_\w+)/g)) names.add(m[1]);
  assert.deepEqual([...names].sort(), ['EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SYNC_ENABLED']);
});

test('client: no app code reads a legacy key variable or a server key variable', () => {
  for (const file of appSources()) {
    const code = codeOf(file);
    // Any way of reading one (help text may still name the old variable, e.g. config.ts's rename hint).
    assert.doesNotMatch(
      code,
      /(process\.env(\.|\[\s*['"`])|env\.get\(\s*['"`]|getEnv\(\s*['"`])(EXPO_PUBLIC_)?SUPABASE_(ANON_KEY|SERVICE_ROLE_KEY|JWT_SECRET)/,
      `${file}: reads a legacy key variable`
    );
    assert.doesNotMatch(code, /process\.env\[/, `${file}: dynamic env access (Expo inlines only literal names)`);
    assert.doesNotMatch(code, /SUPABASE_SECRET_KEYS|SUPABASE_PUBLISHABLE_KEYS/, `${file}: server-only variable in client code`);
    assert.doesNotMatch(code, /sb_secret_[A-Za-z0-9_-]{8,}/, `${file}: something shaped like a secret key`);
  }
});

test('client: the Supabase client is built with the publishable key from config', () => {
  const client = codeOf(join(ROOT, 'src/services/supabase/client.ts'));
  assert.match(client, /createClient<Database>\(state\.url, state\.publishableKey,/);
  assert.doesNotMatch(client, /anonKey|process\.env/);
});

const FUNCTION_DIR = join(ROOT, 'supabase/functions/delete-account');
const NEEDS_FUNCTION = existsSync(FUNCTION_DIR) ? false : 'needs supabase/functions/delete-account/ — uncommitted Cloud Sync server work, not in this checkout';

test('server: the secret key is used only for the admin deletion; the caller\'s token is verified with the publishable key', { skip: NEEDS_FUNCTION }, () => {
  const index = codeOf(join(FUNCTION_DIR, 'index.ts'));
  // Only SUPABASE_URL is read directly; the API keys come through readApiKeys (keys.ts).
  assert.deepEqual([...index.matchAll(/Deno\.env\.get\('(\w+)'\)/g)].map((m) => m[1]), ['SUPABASE_URL']);
  assert.match(index, /readApiKeys\(\(name\) => Deno\.env\.get\(name\)\)/);
  const keys = codeOf(join(FUNCTION_DIR, 'keys.ts'));
  assert.deepEqual(
    [...new Set([...keys.matchAll(/getEnv\('(\w+)'\)/g)].map((m) => m[1]))].sort(),
    ['SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_SECRET_KEYS']
  );
  assert.match(keys, /\.default;/, 'the `default` entry is selected');
  // Exactly two clients: publishable key → auth.getUser(token); secret key → auth.admin.deleteUser(id).
  const clients = [...index.matchAll(/createClient\(url, (\w+),/g)].map((m) => m[1]);
  assert.deepEqual(clients, ['publishableKey', 'secretKey']);
  const verify = index.slice(index.indexOf('getUserIdFromToken'), index.indexOf('deleteUser'));
  assert.match(verify, /createClient\(url, publishableKey,/);
  assert.match(verify, /auth\.getUser\(token\)/);
  assert.doesNotMatch(verify, /secretKey/);
  const remove = index.slice(index.indexOf('async deleteUser'));
  assert.match(remove, /createClient\(url, secretKey,/);
  assert.match(remove, /auth\.admin\.deleteUser\(userId\)/);
  assert.doesNotMatch(index + keys, /SUPABASE_SERVICE_ROLE_KEY|SUPABASE_ANON_KEY/);
});

test('build guard: a secret or service_role key in any EXPO_PUBLIC_ variable is found, by name only', () => {
  const secret = fakeSecret();
  const legacyServiceRole = fakeJwt('service_role');
  const env = {
    EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: secret,
    EXPO_PUBLIC_OTHER: legacyServiceRole,
    EXPO_PUBLIC_SUPABASE_URL: 'https://abc.supabase.co',
    EXPO_PUBLIC_ANON_JWT: fakeJwt('anon'),
    EXPO_PUBLIC_OK: fakePublishable(),
    SUPABASE_SECRET_KEYS: JSON.stringify({ default: fakeSecret() }), // not public: not inlined, not flagged
  };
  assert.deepEqual(guard.findSecretsInPublicEnv(env), [
    { name: 'EXPO_PUBLIC_OTHER', kind: 'service_role_jwt' },
    { name: 'EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY', kind: 'secret_api_key' },
  ]);
  assert.throws(
    () => guard.assertNoSecretsInPublicEnv(env),
    (error: Error) =>
      /EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY \(secret_api_key\)/.test(error.message) &&
      !error.message.includes(secret) &&
      !error.message.includes(legacyServiceRole)
  );
});

test('build guard: a correct configuration passes', () => {
  assert.doesNotThrow(() =>
    guard.assertNoSecretsInPublicEnv({
      EXPO_PUBLIC_SUPABASE_URL: 'https://abc.supabase.co',
      EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: fakePublishable(),
      EXPO_PUBLIC_SYNC_ENABLED: 'false',
      PATH: '/usr/bin',
    })
  );
});

test('build guard: metro.config.js runs it on the real environment before building', () => {
  const metro = readFileSync(join(ROOT, 'metro.config.js'), 'utf8');
  const call = metro.indexOf('assertNoSecretsInPublicEnv(process.env)');
  assert.ok(call > 0, 'the guard is called');
  assert.ok(call < metro.indexOf('module.exports'), 'before the config is handed to Metro');
});
