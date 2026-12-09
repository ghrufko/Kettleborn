import test from 'node:test';
import assert from 'node:assert/strict';

const CONFIG_URL = new URL('../config.ts', import.meta.url).href;

function withEnv(url: string | undefined, key: string | undefined, fn: () => void) {
  const prevUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
  const prevKey = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (url === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_URL;
  else process.env.EXPO_PUBLIC_SUPABASE_URL = url;
  if (key === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  else process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = key;
  try {
    fn();
  } finally {
    if (prevUrl === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_URL;
    else process.env.EXPO_PUBLIC_SUPABASE_URL = prevUrl;
    if (prevKey === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    else process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = prevKey;
  }
}

// config.ts reads process.env live on every call (no module-level
// caching), so re-importing per assertion isn't needed — a single
// import is reused throughout this file.
const { getSupabaseConfigState } = await import(CONFIG_URL);

/** A synthetic publishable key (not a real one). */
const PUB = `sb_publishable_${'x'.repeat(30)}`;

test('both vars absent -> unconfigured', () => {
  withEnv(undefined, undefined, () => {
    assert.deepEqual(getSupabaseConfigState(), { status: 'unconfigured' });
  });
});

test('only URL present -> invalid missing_publishable_key', () => {
  withEnv('https://abc.supabase.co', undefined, () => {
    const s = getSupabaseConfigState();
    assert.equal(s.status, 'invalid');
    assert.equal(s.reason, 'missing_publishable_key');
  });
});

test('only key present -> invalid missing_url', () => {
  withEnv(undefined, PUB, () => {
    const s = getSupabaseConfigState();
    assert.equal(s.status, 'invalid');
    assert.equal(s.reason, 'missing_url');
  });
});

test('malformed URL -> invalid malformed_url', () => {
  withEnv('not-a-url', PUB, () => {
    const s = getSupabaseConfigState();
    assert.equal(s.status, 'invalid');
    assert.equal(s.reason, 'malformed_url');
  });
});

test('non-https URL -> invalid malformed_url', () => {
  withEnv('http://abc.supabase.co', PUB, () => {
    const s = getSupabaseConfigState();
    assert.equal(s.status, 'invalid');
    assert.equal(s.reason, 'malformed_url');
  });
});

test('both syntactically valid -> configured, and the client gets exactly the publishable key', () => {
  withEnv('https://abc.supabase.co', PUB, () => {
    const s = getSupabaseConfigState();
    assert.equal(s.status, 'configured');
    assert.equal(s.publishableKey, PUB);
    assert.equal(s.url, 'https://abc.supabase.co');
  });
});

test('too-short key -> invalid publishable_key_too_short', () => {
  withEnv('https://abc.supabase.co', 'short', () => {
    const s = getSupabaseConfigState();
    assert.equal(s.status, 'invalid');
    assert.equal(s.reason, 'publishable_key_too_short');
  });
});

test('sb_secret_ key is rejected even though it is syntactically valid', () => {
  withEnv('https://abc.supabase.co', `sb_secret_${'x'.repeat(30)}`, () => {
    const s = getSupabaseConfigState();
    assert.equal(s.status, 'invalid');
    assert.equal(s.reason, 'secret_key_in_publishable_key_slot');
  });
});

test('sb_publishable_ key is accepted', () => {
  withEnv('https://abc.supabase.co', `sb_publishable_${'x'.repeat(30)}`, () => {
    const s = getSupabaseConfigState();
    assert.equal(s.status, 'configured');
  });
});

test('legacy JWT with role=service_role is rejected', () => {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ role: 'service_role', iss: 'supabase', iat: 0, exp: 9999999999 })).toString(
    'base64url'
  );
  withEnv('https://abc.supabase.co', `${header}.${payload}.fakesig`, () => {
    const s = getSupabaseConfigState();
    assert.equal(s.status, 'invalid');
    assert.equal(s.reason, 'secret_key_in_publishable_key_slot');
  });
});

test('legacy JWT with role=anon is rejected as a legacy key (publishable keys only)', () => {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ role: 'anon', iss: 'supabase', iat: 0, exp: 9999999999 })).toString('base64url');
  withEnv('https://abc.supabase.co', `${header}.${payload}.fakesig`, () => {
    const s = getSupabaseConfigState();
    assert.equal(s.status, 'invalid');
    assert.equal(s.reason, 'legacy_jwt_key');
    assert.ok(!s.detail.includes(payload), 'the detail never repeats the key');
  });
});

test('an undecodable JWT-shaped value is still rejected as a legacy key', () => {
  withEnv('https://abc.supabase.co', 'eyJhbGciOiJIUzI1NiJ9.not-json-payload.sig', () => {
    const s = getSupabaseConfigState();
    assert.equal(s.status, 'invalid');
    assert.equal(s.reason, 'legacy_jwt_key');
  });
});

test('a long value that is not a publishable key is rejected (sb_publishable_ only)', () => {
  withEnv('https://abc.supabase.co', 'a'.repeat(40), () => {
    const s = getSupabaseConfigState();
    assert.equal(s.status, 'invalid');
    assert.equal(s.reason, 'not_a_publishable_key');
    assert.ok(!s.detail.includes('a'.repeat(40)), 'the detail never repeats the value');
  });
});

test('the legacy variable EXPO_PUBLIC_SUPABASE_ANON_KEY is not read, even holding a publishable key', () => {
  const prev = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = PUB;
  try {
    withEnv(undefined, undefined, () => {
      assert.deepEqual(getSupabaseConfigState(), { status: 'unconfigured' });
    });
    withEnv('https://abc.supabase.co', undefined, () => {
      const s = getSupabaseConfigState();
      assert.equal(s.status, 'invalid');
      assert.equal(s.reason, 'missing_publishable_key');
      assert.match(s.detail, /EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY/);
      assert.match(s.detail, /replaces EXPO_PUBLIC_SUPABASE_ANON_KEY/, 'the detail explains the rename');
      assert.ok(!s.detail.includes(PUB));
    });
  } finally {
    if (prev === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
    else process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY = prev;
  }
});

test('no rejection detail ever repeats a secret key', () => {
  const secret = `sb_secret_${'Q7'.repeat(20)}`;
  withEnv('https://abc.supabase.co', secret, () => {
    const s = getSupabaseConfigState();
    assert.equal(s.reason, 'secret_key_in_publishable_key_slot');
    assert.ok(!s.detail.includes(secret));
  });
});
