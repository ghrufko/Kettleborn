import test from 'node:test';
import assert from 'node:assert/strict';

/**
 * Account milestone — guest progress meets an account (Cases A–E), through
 * the real store slice, real local SQLite installs and the real server
 * functions in PGlite (embedded PostgreSQL). Network failures are injected
 * in the transport; nothing here talks to a hosted Supabase project.
 */
const H = await import(new URL('../../../testing/appHarness.ts', import.meta.url).href);
const { startTestServer, requiresServerWorkspace } = await import(new URL('../../../testing/pgliteServer.ts', import.meta.url).href);
const R = await import(new URL('../runtime.ts', import.meta.url).href);
const { syncOnce } = await import(new URL('../engine.ts', import.meta.url).href);
const { decideLink, mergeBlocker } = await import(new URL('../linking.ts', import.meta.url).href);
const O = await import(new URL('../outbox.ts', import.meta.url).href);
const { deriveCloudStatus } = await import(new URL('../cloudStatus.ts', import.meta.url).href);

/** These tests need the account-summary migration (supabase/, uncommitted server work). */
const NEEDS_SUMMARY = requiresServerWorkspace('supabase/migrations/20261208120000_sync_account_summary.sql');

const U = 'local-hunter';
const server = await startTestServer();
let lastStore: any = null;
test.afterEach(() => lastStore?.getState().stopSync());
test.after(async () => {
  R.setSyncTransport(null);
  R.setSyncFeatureEnabledForTests(null);
  await server.close();
  H.cleanupWorkDir();
});

interface Faults {
  /** Fail this many push calls before they reach the server (connection lost). */
  failPushes?: number;
  /** The server commits, but the answer is lost on the way back. */
  dropNextPushAnswer?: boolean;
  /** Every call fails with this message (offline / expired sign-in / server error). */
  failAllWith?: string | null;
}
function transportFor(authUser: string, faults: Faults = {}) {
  const guard = () => {
    if (faults.failAllWith) throw new Error(faults.failAllWith);
  };
  return {
    async push(device: string, items: unknown[]) {
      guard();
      if ((faults.failPushes ?? 0) > 0) {
        faults.failPushes! -= 1;
        throw new Error('TypeError: Failed to fetch');
      }
      const answer = await server.rpc(authUser, 'sync_push', [device, JSON.stringify(items)]);
      if (faults.dropNextPushAnswer) {
        faults.dropNextPushAnswer = false;
        throw new Error('Network request failed');
      }
      return answer;
    },
    async pull(cursor: number, limit: number) {
      guard();
      return server.rpc(authUser, 'sync_pull', [cursor, limit]);
    },
    async accountStatus() {
      guard();
      return server.rpc(authUser, 'sync_account_status', []);
    },
  };
}
const raw = () => H.raw();
const db = () => H.device.handle;
const n = (sql: string, ...params: unknown[]) => raw().prepare(sql).get(...params).n;
const syncNow = (t: any) => syncOnce(db(), t, U, H.huntsTotalByMonster());
const serverCount = async (authUser: string, table: string) =>
  (await server.as(authUser, `select count(*)::int n from public.${table}`))[0].n;

const HYDRA = { monsterId: 'hydra', huntId: 'hydra-first-encounter', workoutId: 'everlasting-cycle', elapsedSeconds: 900, totalDamageDealt: 1000, criticalHits: 1 };
const BASILISK = { monsterId: 'basilisk', huntId: 'basilisk-first-encounter', workoutId: 'basilisk-confrontation', elapsedSeconds: 800, totalDamageDealt: 1000, criticalHits: 1 };

async function settle(store: any) {
  lastStore = store;
  for (let i = 0; i < 300; i += 1) {
    await new Promise((r) => setTimeout(r, 10));
    if (!store.getState().sync.syncing && n('SELECT COUNT(*) n FROM sync_outbox') === 0) break;
  }
  await new Promise((r) => setTimeout(r, 30)); // the report callback refreshes the status
}

function statusOf(store: any) {
  return deriveCloudStatus({ authAvailable: true, signedIn: true, syncFeatureEnabled: true, sync: store.getState().sync });
}

/** An account that already holds another device's progress (that device cleared Hydra and Basilisk). */
async function accountWithHistory() {
  const authUser = await server.createUser();
  const other = await H.freshDevice();
  await other.store.getState().completeHunt(HYDRA);
  await other.store.getState().completeHunt(BASILISK);
  await O.enableAndSeed(db(), U, authUser);
  await syncNow(transportFor(authUser));
  return { authUser, otherPath: other.path, otherXp: n('SELECT total_xp n FROM user') };
}

/** A guest who trained offline without an account: one hunt and one stopwatch session. */
async function guestWithProgress() {
  const guest = await H.freshDevice();
  await guest.store.getState().completeHunt(HYDRA);
  await H.Services.StopwatchRepository.saveResult(U, { id: 'sw-guest', completedAt: '2026-12-01T08:00:00.000Z', elapsedSeconds: 300, laps: [], note: 'guest' });
  return guest;
}

// ------------------------------------------------------------------ server summary

test('server: the account summary reports baseline and resets, and only for the signed-in account', { skip: NEEDS_SUMMARY }, async () => {
  const a = await server.createUser();
  const b = await server.createUser();
  assert.deepEqual(await server.rpc(a, 'sync_account_status', []), { has_data: false, has_baseline: false, has_resets: false });
  await H.legacyDevice(); // a pre-sync install: has a baseline (and its fixture has resets)
  await O.enableAndSeed(db(), U, a);
  await syncNow(transportFor(a));
  const summary = await server.rpc(a, 'sync_account_status', []);
  assert.equal(summary.has_data, true);
  assert.equal(summary.has_baseline, true);
  assert.deepEqual(await server.rpc(b, 'sync_account_status', []), { has_data: false, has_baseline: false, has_resets: false }, 'nothing of A leaks into B');
  await assert.rejects(server.rpc(null, 'sync_account_status', []), /permission denied/, 'anonymous callers get nothing');
});

test('merge compatibility: resets on either side, two baselines, or an older server block combining', async () => {
  await H.freshDevice();
  assert.equal(await mergeBlocker(db(), U, { has_data: true, has_baseline: false, has_resets: false }), null);
  assert.equal(await mergeBlocker(db(), U, { has_data: true, has_baseline: true, has_resets: false }), null, 'one baseline is fine');
  assert.equal(await mergeBlocker(db(), U, { has_data: true, has_baseline: false, has_resets: true }), 'resets');
  assert.equal(await mergeBlocker(db(), U, { has_data: true }), 'unknown_account', 'an older server: not attempted');
  await H.legacyDevice(); // has a baseline locally
  const local = await mergeBlocker(db(), U, { has_data: true, has_baseline: true, has_resets: false });
  assert.ok(local === 'two_baselines' || local === 'resets', `got ${local}`);
});

// ------------------------------------------------------------------ Case A

test('Case A: guest → new account. Nothing uploads before consent; after it every record is on the server; "Backed up" only once confirmed', async () => {
  R.setSyncFeatureEnabledForTests(true);
  const authUser = await server.createUser();
  const { store } = await guestWithProgress();
  const xp = n('SELECT total_xp n FROM user');
  R.setSyncTransport(transportFor(authUser));
  await store.getState().handleAuthUser(authUser);
  assert.equal(store.getState().sync.decision, 'offer_link');
  assert.equal(statusOf(store).state, 'choice');
  assert.equal(await serverCount(authUser, 'sync_hunt_result'), 0, 'signing in alone uploads nothing');

  await store.getState().confirmLink();
  await settle(store);
  assert.equal(await serverCount(authUser, 'sync_hunt_result'), 1);
  assert.equal(await serverCount(authUser, 'sync_stopwatch_result'), 1);
  assert.equal(await serverCount(authUser, 'sync_first_clear_claim'), 1);
  assert.equal(n('SELECT total_xp n FROM user'), xp, 'local progress unchanged');
  assert.equal(n('SELECT COUNT(*) n FROM sync_outbox'), 0);
  assert.equal(statusOf(store).state, 'synced');
  assert.equal(statusOf(store).title, 'Backed up');
});

// ------------------------------------------------------------------ Case B

test('Case B: guest → account with history. Combined: every workout from both sides once, one first-clear bonus per stage, no guard failure', { skip: NEEDS_SUMMARY }, async () => {
  R.setSyncFeatureEnabledForTests(true);
  const { authUser, otherPath, otherXp } = await accountWithHistory();
  const guest = await guestWithProgress();
  const guestXp = n('SELECT total_xp n FROM user');
  const guestHunt = guest.store.getState().lastResult;
  R.setSyncTransport(transportFor(authUser));

  await guest.store.getState().handleAuthUser(authUser);
  assert.equal(guest.store.getState().sync.decision, 'offer_merge');
  assert.equal(await serverCount(authUser, 'sync_hunt_result'), 2, 'nothing uploaded before the player agrees');

  await guest.store.getState().confirmMerge();
  await settle(guest.store);
  assert.equal(guest.store.getState().sync.lastError, null, 'no guard failure');
  assert.equal(n('SELECT COUNT(*) n FROM workout_result'), 3, 'both histories, each hunt once');
  assert.equal(n('SELECT COUNT(*) n FROM stopwatch_result'), 1);
  assert.equal(await serverCount(authUser, 'sync_hunt_result'), 3);
  assert.equal(await serverCount(authUser, 'sync_first_clear_claim'), 2, 'Hydra claimed once (the account\'s), Basilisk once');
  // Deterministic: the account already held Hydra's first-clear claim, so the guest's Hydra bonus moves out.
  assert.equal(n('SELECT total_xp n FROM user'), otherXp + guestXp - guestHunt.firstClearBonusXp);
  assert.equal(guest.store.getState().user.totalXP, otherXp + guestXp - guestHunt.firstClearBonusXp, 'the screens were reloaded');
  assert.equal(n("SELECT COUNT(*) n FROM sync_notice WHERE kind = 'bonus_lost'"), 1, 'the player is told why');
  assert.equal(n("SELECT COUNT(*) n FROM sync_conflict"), 0, 'identical default kettlebells are not a conflict');
  assert.equal(n('SELECT COUNT(*) n FROM equipment'), 2, 'and are not duplicated');
  assert.equal(statusOf(guest.store).state, 'synced');

  // Retried / repeated passes change nothing (duplicate migration attempt).
  const before = await serverCount(authUser, 'sync_hunt_result');
  await guest.store.getState().confirmMerge(); // no longer offered: a no-op
  raw().exec('UPDATE sync_state SET pull_cursor = 0');
  await syncNow(transportFor(authUser));
  assert.equal(await serverCount(authUser, 'sync_hunt_result'), before);
  assert.equal(n('SELECT COUNT(*) n FROM workout_result'), 3);

  // The other device downloads the guest's workouts (phone ↔ laptop).
  await H.launch(otherPath);
  await syncNow(transportFor(authUser));
  assert.equal(n('SELECT COUNT(*) n FROM workout_result'), 3);
  assert.equal(n("SELECT COUNT(*) n FROM stopwatch_result WHERE note = 'guest'"), 1);
  assert.equal(n('SELECT total_xp n FROM user'), otherXp + guestXp - guestHunt.firstClearBonusXp, 'both devices converge');
});

test('Case B refused: a reset on this device means the histories are not combined — nothing changes on either side', { skip: NEEDS_SUMMARY }, async () => {
  R.setSyncFeatureEnabledForTests(true);
  const { authUser } = await accountWithHistory();
  const guest = await guestWithProgress();
  await guest.store.getState().resetMonsterProgress('hydra');
  const local = n('SELECT COUNT(*) n FROM workout_result');
  R.setSyncTransport(transportFor(authUser));
  await guest.store.getState().handleAuthUser(authUser);
  assert.equal(guest.store.getState().sync.decision, 'refused');
  await guest.store.getState().confirmMerge();
  await guest.store.getState().confirmLink();
  assert.equal(n('SELECT sync_enabled n FROM sync_state'), 0, 'not linked');
  assert.equal(n('SELECT COUNT(*) n FROM workout_result'), local, 'local history intact');
  assert.equal(await serverCount(authUser, 'sync_hunt_result'), 2, 'account untouched');
  assert.equal(statusOf(guest.store).state, 'not_syncing');
});

test('Case B against an older server (no account summary): not combined, nothing changes', async () => {
  R.setSyncFeatureEnabledForTests(true);
  const { authUser } = await accountWithHistory();
  const guest = await guestWithProgress();
  const t = transportFor(authUser);
  R.setSyncTransport({ ...t, accountStatus: async () => ({ has_data: (await t.accountStatus()).has_data }) });
  await guest.store.getState().handleAuthUser(authUser);
  assert.equal(guest.store.getState().sync.decision, 'refused');
  assert.equal(n('SELECT sync_enabled n FROM sync_state'), 0);
});

// ------------------------------------------------------------------ Case C

test('Case C: an interrupted migration keeps all local progress, records its state, and resumes without duplicates', async () => {
  R.setSyncFeatureEnabledForTests(true);
  const authUser = await server.createUser();
  const guest = await guestWithProgress();
  const xp = n('SELECT total_xp n FROM user');
  await O.enableAndSeed(db(), U, authUser);
  const queued = n('SELECT COUNT(*) n FROM sync_outbox');

  // Connection lost before anything reached the server.
  await assert.rejects(syncNow(transportFor(authUser, { failPushes: 1 })), /Failed to fetch/);
  assert.equal(n('SELECT COUNT(*) n FROM sync_outbox'), queued, 'everything still queued');
  assert.equal(n("SELECT COUNT(*) n FROM sync_outbox WHERE state = 'in_flight'"), 0, 'nothing left half-sent');
  assert.equal(n('SELECT total_xp n FROM user'), xp);

  // Committed on the server, answer lost; then the app restarts.
  await assert.rejects(syncNow(transportFor(authUser, { dropNextPushAnswer: true })), /Network request failed/);
  await H.launch(guest.path);
  assert.equal(n('SELECT sync_enabled n FROM sync_state'), 1, 'the link survives the restart');
  await syncNow(transportFor(authUser));
  assert.equal(n('SELECT COUNT(*) n FROM sync_outbox'), 0);
  assert.equal(await serverCount(authUser, 'sync_hunt_result'), 1, 'no duplicate after the retry');
  assert.equal(await serverCount(authUser, 'sync_stopwatch_result'), 1);
  assert.equal(n('SELECT total_xp n FROM user'), xp, 'no local data lost');
});

// ------------------------------------------------------------------ Case D / E

test('Case D/E: signing out keeps everything local; a reinstall restores the account; another account sees nothing', async () => {
  R.setSyncFeatureEnabledForTests(true);
  const authUser = await server.createUser();
  const guest = await guestWithProgress();
  R.setSyncTransport(transportFor(authUser));
  await guest.store.getState().handleAuthUser(authUser);
  await guest.store.getState().confirmLink();
  await settle(guest.store);
  const xp = n('SELECT total_xp n FROM user');

  await guest.store.getState().handleAuthUser(null);
  assert.equal(n('SELECT COUNT(*) n FROM workout_result'), 1, 'sign-out deletes nothing');
  assert.equal(n('SELECT total_xp n FROM user'), xp);
  assert.equal(
    deriveCloudStatus({ authAvailable: true, signedIn: false, syncFeatureEnabled: true, sync: guest.store.getState().sync }).state,
    'signed_out_linked'
  );

  // A different account on the same device: no download, no upload.
  const stranger = await server.createUser();
  R.setSyncTransport(transportFor(stranger));
  await guest.store.getState().handleAuthUser(stranger);
  assert.equal(guest.store.getState().sync.decision, 'other_account');
  assert.equal((await server.rpc(stranger, 'sync_account_status', [])).has_data, false);

  // Reinstall / new device: sign in, restore.
  const { store } = await H.freshDevice();
  R.setSyncTransport(transportFor(authUser));
  await store.getState().handleAuthUser(authUser);
  assert.equal(store.getState().sync.decision, 'offer_restore');
  await store.getState().confirmRestore();
  await settle(store);
  assert.equal(n('SELECT COUNT(*) n FROM workout_result'), 1);
  assert.equal(n("SELECT COUNT(*) n FROM stopwatch_result WHERE note = 'guest'"), 1);
  assert.equal(n('SELECT total_xp n FROM user'), xp);
  assert.equal(n('SELECT COUNT(*) n FROM sync_outbox'), 0, 'a restore uploads nothing');
});

// ------------------------------------------------------------------ offline, expiry, server errors, restart

test('offline workout, then reconnect: recorded locally at once, shown as waiting, uploaded when the network returns', async () => {
  R.setSyncFeatureEnabledForTests(true);
  const authUser = await server.createUser();
  const faults: Faults = {};
  const guest = await H.freshDevice();
  R.setSyncTransport(transportFor(authUser, faults));
  await guest.store.getState().handleAuthUser(authUser); // both empty → linked quietly
  await settle(guest.store);
  assert.equal(guest.store.getState().sync.decision, 'resume');

  faults.failAllWith = 'TypeError: Failed to fetch';
  await guest.store.getState().completeHunt(HYDRA); // requests a sync, which fails
  assert.equal(n('SELECT COUNT(*) n FROM workout_result'), 1, 'the workout is saved locally regardless');
  await new Promise((r) => setTimeout(r, 60));
  await guest.store.getState().refreshSyncStatus();
  assert.equal(guest.store.getState().sync.lastErrorKind, 'offline');
  assert.equal(statusOf(guest.store).state, 'offline');
  assert.ok(guest.store.getState().sync.unsyncedChanges > 0);

  // App restart while changes are pending.
  guest.store.getState().stopSync();
  const relaunched = await H.launch(guest.path);
  faults.failAllWith = null;
  await relaunched.getState().handleAuthUser(authUser);
  await settle(relaunched);
  assert.equal(await serverCount(authUser, 'sync_hunt_result'), 1);
  assert.equal(statusOf(relaunched).state, 'synced');
});

test('expired sign-in and server errors are reported as such; nothing local is lost and nothing is marked backed up', async () => {
  R.setSyncFeatureEnabledForTests(true);
  const authUser = await server.createUser();
  const faults: Faults = {};
  const guest = await H.freshDevice();
  R.setSyncTransport(transportFor(authUser, faults));
  await guest.store.getState().handleAuthUser(authUser);
  await settle(guest.store);

  faults.failAllWith = 'sync_push failed: JWT expired';
  await guest.store.getState().completeHunt(HYDRA);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(guest.store.getState().sync.lastErrorKind, 'auth');
  assert.equal(statusOf(guest.store).state, 'session_expired');

  faults.failAllWith = 'sync_pull failed: canceling statement due to statement timeout';
  guest.store.getState().requestSync();
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(guest.store.getState().sync.lastErrorKind, 'offline', 'a server timeout retries like a lost connection');

  faults.failAllWith = 'sync_push failed: internal error';
  guest.store.getState().requestSync();
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(statusOf(guest.store).state, 'error');
  assert.notEqual(statusOf(guest.store).title, 'Backed up');
  assert.equal(n('SELECT COUNT(*) n FROM workout_result'), 1);

  faults.failAllWith = null;
  guest.store.getState().requestSync();
  await settle(guest.store);
  assert.equal(await serverCount(authUser, 'sync_hunt_result'), 1);
  assert.equal(statusOf(guest.store).state, 'synced');
});

test('stale device reconnect: an install offline for a long time never erases newer account history', async () => {
  R.setSyncFeatureEnabledForTests(true);
  const authUser = await server.createUser();
  const phone = await H.freshDevice();
  await phone.store.getState().completeHunt(HYDRA);
  await O.enableAndSeed(db(), U, authUser);
  await syncNow(transportFor(authUser));
  const laptop = await H.freshDevice();
  await O.enableForRestore(db(), authUser);
  await syncNow(transportFor(authUser));

  // The phone stays offline while the laptop records more training.
  await H.launch(laptop.path);
  await H.Services.StopwatchRepository.saveResult(U, { id: 'sw-laptop', completedAt: '2026-12-05T08:00:00.000Z', elapsedSeconds: 60, laps: [], note: 'laptop' });
  await syncNow(transportFor(authUser));
  const accountHunts = await serverCount(authUser, 'sync_hunt_result');

  const phoneStore = await H.launch(phone.path);
  await phoneStore.getState().completeHunt(BASILISK); // offline work on the old device
  await syncNow(transportFor(authUser));
  assert.equal(await serverCount(authUser, 'sync_hunt_result'), accountHunts + 1, 'added, nothing replaced');
  assert.equal(await serverCount(authUser, 'sync_stopwatch_result'), 1, "the laptop's session survives");
  assert.equal(n("SELECT COUNT(*) n FROM stopwatch_result WHERE note = 'laptop'"), 1, 'and reaches the phone');
});

// ------------------------------------------------------------------ release-readiness regressions

/** Another device uploads one stopwatch session straight to the account (as its own sync pass would). */
async function otherDeviceUploads(authUser: string, note = 'other device') {
  const key = `sw-${note.replace(/\W/g, '-')}`;
  const [outcome] = await server.rpc(authUser, 'sync_push', [
    (await import('node:crypto')).randomUUID(),
    JSON.stringify([
      {
        device_seq: 1,
        entity_type: 'stopwatch_result',
        entity_key: key,
        op: 'insert',
        field: null,
        base_seq: null,
        payload: { uuid: key, id: key, completed_at: '2026-12-02T08:00:00.000Z', elapsed_seconds: 120, lap_seconds_json: '[]', note },
      },
    ]),
  ]);
  assert.equal(outcome.status, 'accepted');
}

async function untilIdle(store: any) {
  for (let i = 0; i < 300 && store.getState().sync.syncing; i += 1) await new Promise((r) => setTimeout(r, 10));
  await new Promise((r) => setTimeout(r, 30));
}

test('stale "Back Up" offer: if another device backed up to the account since, nothing is linked and the offer is re-decided', async () => {
  R.setSyncFeatureEnabledForTests(true);
  const authUser = await server.createUser();
  const guest = await guestWithProgress();
  R.setSyncTransport(transportFor(authUser));
  await guest.store.getState().handleAuthUser(authUser);
  assert.equal(guest.store.getState().sync.decision, 'offer_link');

  await otherDeviceUploads(authUser); // while the offer sat on screen
  await guest.store.getState().confirmLink();
  assert.equal(n('SELECT sync_enabled n FROM sync_state'), 0, 'not linked on the strength of an out-of-date answer');
  assert.equal(n('SELECT COUNT(*) n FROM sync_outbox'), 0);
  assert.equal(await serverCount(authUser, 'sync_hunt_result'), 0, 'nothing uploaded');
  assert.equal(guest.store.getState().sync.decision, NEEDS_SUMMARY ? 'refused' : 'offer_merge');
  if (NEEDS_SUMMARY) return;

  await guest.store.getState().confirmMerge();
  await settle(guest.store);
  assert.equal(await serverCount(authUser, 'sync_hunt_result'), 1);
  assert.equal(await serverCount(authUser, 'sync_stopwatch_result'), 2, "both devices' sessions kept");
  assert.equal(n('SELECT COUNT(*) n FROM stopwatch_result'), 2);
  assert.equal(statusOf(guest.store).state, 'synced');
});

test('stale "Restore" offer: a workout recorded on this install after the offer is never stranded', async () => {
  R.setSyncFeatureEnabledForTests(true);
  const authUser = await server.createUser();
  await otherDeviceUploads(authUser);
  const fresh = await H.freshDevice();
  R.setSyncTransport(transportFor(authUser));
  await fresh.store.getState().handleAuthUser(authUser);
  assert.equal(fresh.store.getState().sync.decision, 'offer_restore');

  await H.Services.StopwatchRepository.saveResult(U, { id: 'sw-meanwhile', completedAt: '2026-12-03T08:00:00.000Z', elapsedSeconds: 60, laps: [], note: 'meanwhile' });
  await fresh.store.getState().confirmRestore();
  assert.equal(n('SELECT sync_enabled n FROM sync_state'), 0, 'a restore would link without uploading the new session');
  assert.equal(fresh.store.getState().sync.decision, NEEDS_SUMMARY ? 'refused' : 'offer_merge');
  if (NEEDS_SUMMARY) return;

  await fresh.store.getState().confirmMerge();
  await settle(fresh.store);
  assert.equal(await serverCount(authUser, 'sync_stopwatch_result'), 2, 'the new session reached the account');
  assert.equal(n('SELECT COUNT(*) n FROM stopwatch_result'), 2);
});

test('account switch during a running sync pass: the old pass neither downloads from nor uploads to the new account', async () => {
  R.setSyncFeatureEnabledForTests(true);
  const a = await server.createUser();
  const b = await server.createUser();
  await otherDeviceUploads(b, 'b only');
  const guest = await guestWithProgress();

  // Like the real client: each call goes out with whichever session is current when it is made.
  const session: { user: string | null } = { user: a };
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  let held = false;
  R.setSyncTransport({
    async push(device: string, items: unknown[]) {
      const user = session.user;
      if (!held) {
        held = true;
        await gate; // the first upload's answer is slow to come back
      }
      return server.rpc(user, 'sync_push', [device, JSON.stringify(items)]);
    },
    async pull(cursor: number, limit: number) {
      return server.rpc(session.user, 'sync_pull', [cursor, limit]);
    },
    async accountStatus() {
      return server.rpc(session.user, 'sync_account_status', []);
    },
  });
  await guest.store.getState().handleAuthUser(a);
  await guest.store.getState().confirmLink();
  for (let i = 0; i < 300 && !held; i += 1) await new Promise((r) => setTimeout(r, 10));
  assert.ok(held, 'the first pass is uploading');

  session.user = null;
  await guest.store.getState().handleAuthUser(null);
  session.user = b;
  await guest.store.getState().handleAuthUser(b);
  assert.equal(guest.store.getState().sync.decision, 'other_account');
  release();
  await untilIdle(guest.store);

  assert.equal(await serverCount(a, 'sync_hunt_result'), 1, 'the upload sent while signed in as A reached A');
  assert.equal(await serverCount(b, 'sync_hunt_result'), 0, "nothing of this install's reached B");
  assert.equal(await serverCount(b, 'sync_stopwatch_result'), 1);
  assert.equal(n("SELECT COUNT(*) n FROM stopwatch_result WHERE note = 'b only'"), 0, "B's history never downloaded here");
  assert.equal(guest.store.getState().sync.decision, 'other_account');
});

test('signing in offline on an unlinked device: says "Offline", links nothing, and the offer appears once back online — no restart needed', async () => {
  R.setSyncFeatureEnabledForTests(true);
  const authUser = await server.createUser();
  const guest = await guestWithProgress();
  const faults: Faults = { failAllWith: 'TypeError: Failed to fetch' };
  R.setSyncTransport(transportFor(authUser, faults));
  await guest.store.getState().handleAuthUser(authUser);
  assert.equal(guest.store.getState().sync.decision, 'checking');
  assert.equal(statusOf(guest.store).state, 'offline', 'not "Cloud backup isn\'t switched on"');
  assert.equal(n('SELECT sync_enabled n FROM sync_state'), 0);

  // Still offline: the minute timer's check does not link anything either.
  await guest.store.getState().requestSyncIfPending();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(guest.store.getState().sync.decision, 'checking');

  // Back online: the "online" event / foreground calls requestSync, which looks the account up again.
  faults.failAllWith = null;
  guest.store.getState().requestSync();
  for (let i = 0; i < 100 && guest.store.getState().sync.decision === 'checking'; i += 1) await new Promise((r) => setTimeout(r, 10));
  assert.equal(guest.store.getState().sync.decision, 'offer_link');
  assert.equal(statusOf(guest.store).state, 'choice');
  assert.equal(await serverCount(authUser, 'sync_hunt_result'), 0, 'still nothing uploaded without consent');
  assert.equal(n('SELECT COUNT(*) n FROM workout_result'), 1, 'local progress untouched throughout');
});

test('switching accounts directly (A → B, no sign-out): A\'s sync stops at once; nothing crosses accounts', async () => {
  R.setSyncFeatureEnabledForTests(true);
  const a = await server.createUser();
  const b = await server.createUser();
  const guest = await guestWithProgress();
  R.setSyncTransport(transportFor(a));
  await guest.store.getState().handleAuthUser(a);
  await guest.store.getState().confirmLink();
  await settle(guest.store);
  const aStopwatches = await serverCount(a, 'sync_stopwatch_result');

  R.setSyncTransport(transportFor(b));
  await guest.store.getState().handleAuthUser(b);
  assert.equal(guest.store.getState().sync.decision, 'other_account');
  await H.Services.StopwatchRepository.saveResult(U, { id: 'sw-after-switch', completedAt: '2026-12-04T08:00:00.000Z', elapsedSeconds: 30, laps: [], note: 'after switch' });
  guest.store.getState().requestSync();
  await guest.store.getState().requestSyncIfPending();
  await untilIdle(guest.store);
  assert.equal(guest.store.getState().sync.lastError, null, "no leftover sync pass for A reporting errors under B");
  assert.equal(await serverCount(a, 'sync_stopwatch_result'), aStopwatches, 'A receives nothing while B is signed in');
  assert.equal(await serverCount(b, 'sync_stopwatch_result'), 0);
  assert.equal(n("SELECT COUNT(*) n FROM stopwatch_result WHERE note = 'after switch'"), 1, 'saved locally');
  assert.ok(n('SELECT COUNT(*) n FROM sync_outbox') >= 1, 'queued for A, sent when A signs in again');
});
