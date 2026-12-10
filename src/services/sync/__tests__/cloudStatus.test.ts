import test from 'node:test';
import assert from 'node:assert/strict';

/** Account milestone — what the Account card says, for every state (pure). */
const C = await import(new URL('../cloudStatus.ts', import.meta.url).href);
const { sameSubstance } = await import(new URL('../recordTypes.ts', import.meta.url).href);

const base = {
  decision: 'resume',
  syncing: false,
  linked: true,
  lastSyncedAt: '2026-12-08T10:00:00.000Z',
  unsyncedChanges: 0,
  quarantined: 0,
  conflicts: [],
  lastError: null,
  lastErrorKind: null,
};
const status = (over: any = {}, flags: any = {}) =>
  C.deriveCloudStatus({ authAvailable: true, signedIn: true, syncFeatureEnabled: true, ...flags, sync: { ...base, ...over } });

test('error classification: offline, expired sign-in, server', () => {
  assert.equal(C.classifySyncError(null), null);
  for (const m of ['TypeError: Failed to fetch', 'Network request failed', 'fetch failed', 'canceling statement due to statement timeout', 'Load failed']) {
    assert.equal(C.classifySyncError(m), 'offline', m);
  }
  for (const m of ['sync_push failed: JWT expired', 'sync_push: not signed in', 'Invalid Refresh Token: Refresh Token Not Found']) {
    assert.equal(C.classifySyncError(m), 'auth', m);
  }
  assert.equal(C.classifySyncError('sync_push failed: internal error'), 'server');
});

test('guest, unavailable and backup-off states always say progress is saved on this device — and never "Backed up"', () => {
  const guest = C.deriveCloudStatus({ authAvailable: true, signedIn: false, syncFeatureEnabled: true, sync: { ...base, linked: false, decision: 'signed_out' } });
  assert.equal(guest.state, 'guest');
  assert.match(guest.detail, /saved on this device/);
  assert.match(guest.detail, /optional/);
  const unavailable = C.deriveCloudStatus({ authAvailable: false, signedIn: false, syncFeatureEnabled: false, sync: { ...base, decision: 'off' } });
  assert.equal(unavailable.state, 'unavailable');
  const off = status({ decision: 'off' }, { syncFeatureEnabled: false });
  assert.equal(off.state, 'backup_off');
  assert.match(off.detail, /isn't switched on/);
  for (const v of [guest, unavailable, off]) assert.notEqual(v.title, 'Backed up');
});

test('signed out on a linked device: backup paused, waiting changes counted', () => {
  const v = C.deriveCloudStatus({ authAvailable: true, signedIn: false, syncFeatureEnabled: true, sync: { ...base, decision: 'signed_out', unsyncedChanges: 3 } });
  assert.equal(v.state, 'signed_out_linked');
  assert.match(v.detail, /3 changes are waiting/);
});

test('"Backed up" only when linked, idle, confirmed by a finished pass, and nothing waiting', () => {
  assert.equal(status().state, 'synced');
  assert.equal(status().title, 'Backed up');
  assert.equal(status({ syncing: true }).state, 'syncing');
  assert.equal(status({ unsyncedChanges: 2 }).state, 'pending');
  assert.equal(status({ lastSyncedAt: null }).state, 'pending', 'never confirmed yet');
  assert.equal(status({ lastError: 'Failed to fetch', lastErrorKind: 'offline', unsyncedChanges: 1 }).state, 'offline');
  assert.equal(status({ lastError: 'JWT expired', lastErrorKind: 'auth' }).state, 'session_expired');
  assert.equal(status({ lastError: 'boom', lastErrorKind: 'server' }).state, 'error');
  assert.equal(status({ quarantined: 1, unsyncedChanges: 1 }).state, 'attention');
  assert.equal(status({ conflicts: [{}] }).state, 'attention');
});

test('choices and refusals', () => {
  assert.equal(status({ decision: 'offer_link', linked: false }).state, 'choice');
  assert.equal(status({ decision: 'offer_restore', linked: false }).state, 'choice');
  assert.equal(status({ decision: 'offer_merge', linked: false }).state, 'choice');
  assert.equal(status({ decision: 'refused', linked: false }).state, 'not_syncing');
  assert.equal(status({ decision: 'other_account', linked: true }).state, 'not_syncing');
  assert.equal(status({ decision: 'blocked', linked: false }).state, 'not_syncing');
});

test('last backup line: relative, then local date and time', () => {
  const now = new Date('2026-12-08T10:30:00.000Z');
  assert.equal(C.lastBackedUpLine(null, now), null);
  assert.equal(C.lastBackedUpLine('2026-12-08T10:29:40.000Z', now), 'Last backed up just now');
  assert.equal(C.lastBackedUpLine('2026-12-08T10:25:00.000Z', now), 'Last backed up 5 minutes ago');
  assert.match(C.lastBackedUpLine('2026-11-01T10:00:00.000Z', now)!, /^Last backed up /);
});

test('same substance: bookkeeping differences are not conflicts; real differences are', () => {
  const local = { id: 'kb-1', weight: 16, label: '16 KG', uuid: 'a', updated_at: 't1', sync_key: 'k', deleted_at: null };
  const server = { ...local, uuid: 'b', updated_at: 't2', entity_key: 'k', server_seq: 4, server_created_at: 'x', server_updated_at: 'y' };
  assert.equal(sameSubstance('equipment', local, server), true);
  assert.equal(sameSubstance('equipment', local, { ...server, weight: 20 }), false);
  assert.equal(sameSubstance('equipment', local, { ...server, deleted_at: 't3' }), false);
  assert.equal(sameSubstance('custom_workout', { ...local, name: 'A' }, { ...server, name: 'A' }), false, 'uuid is identity for other records');
  assert.equal(sameSubstance('equipment', local, null), false);
});

test('account lookup failed ("checking" with an error): says why, offers a retry, never "Backed up" or "not switched on"', () => {
  const unlinked = { linked: false, lastSyncedAt: null };
  const looking = status({ ...unlinked, decision: 'checking' });
  assert.equal(looking.state, 'checking');
  assert.equal(looking.canRetry, false);
  const offline = status({ ...unlinked, decision: 'checking', lastError: 'TypeError: Failed to fetch', lastErrorKind: 'offline' });
  assert.equal(offline.state, 'offline');
  assert.equal(offline.canRetry, true);
  assert.match(offline.detail, /saved on this device/);
  const expired = status({ ...unlinked, decision: 'checking', lastError: 'JWT expired', lastErrorKind: 'auth' });
  assert.equal(expired.state, 'session_expired');
  const server = status({ ...unlinked, decision: 'checking', lastError: 'sync_account_status failed: internal error', lastErrorKind: 'server' });
  assert.equal(server.state, 'error');
  assert.equal(server.canRetry, true);
  for (const s of [looking, offline, expired, server]) {
    assert.notEqual(s.title, 'Backed up');
    assert.doesNotMatch(s.detail, /isn't switched on/);
  }
});
