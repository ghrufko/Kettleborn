import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

/**
 * When sync runs: right after every workout save (hunts — including the
 * "hunt in progress" guard — timers, stopwatch, custom workouts), and while
 * the app is visible (foreground / focus / online bursts, and a periodic
 * check that never overlaps a pass, never cuts a backoff short and never
 * runs for an unlinked install). Real store + real server functions in PGlite
 * (embedded PostgreSQL); not a hosted Supabase project.
 */
const H = await import(new URL('../../../testing/appHarness.ts', import.meta.url).href);
const { startTestServer } = await import(new URL('../../../testing/pgliteServer.ts', import.meta.url).href);
const R = await import(new URL('../runtime.ts', import.meta.url).href);
const E = await import(new URL('../engine.ts', import.meta.url).href);
const T = await import(new URL('../syncTriggers.ts', import.meta.url).href);

const U = 'local-hunter';
const server = await startTestServer();
let lastStore: any = null;
test.afterEach(() => {
  lastStore?.getState().stopSync();
  E.setHuntActive(false);
});
test.after(async () => {
  R.setSyncTransport(null);
  R.setSyncFeatureEnabledForTests(null);
  await server.close();
  H.cleanupWorkDir();
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(check: () => Promise<boolean> | boolean, ms = 4000) {
  for (let waited = 0; waited < ms; waited += 20) {
    if (await check()) return true;
    await sleep(20);
  }
  return false;
}
const n = (sql: string, ...params: unknown[]) => H.raw().prepare(sql).get(...params).n;
const serverCount = async (user: string, table: string) => (await server.as(user, `select count(*)::int n from public.${table}`))[0].n;

function countingTransport(user: string, faults: { failAll?: boolean } = {}) {
  const calls = { push: 0, pull: 0, accountStatus: 0 };
  const guard = () => {
    if (faults.failAll) throw new Error('TypeError: Failed to fetch');
  };
  return {
    calls,
    faults,
    transport: {
      async push(device: string, items: unknown[]) {
        calls.push += 1;
        guard();
        return server.rpc(user, 'sync_push', [device, JSON.stringify(items)]);
      },
      async pull(cursor: number, limit: number) {
        calls.pull += 1;
        guard();
        return server.rpc(user, 'sync_pull', [cursor, limit]);
      },
      async accountStatus() {
        calls.accountStatus += 1;
        guard();
        return server.rpc(user, 'sync_account_status', []);
      },
    },
  };
}

/** A fresh install signed in to an empty account: linked quietly (both empty), first pass done. */
async function linkedDevice() {
  R.setSyncFeatureEnabledForTests(true);
  const user = await server.createUser();
  const { store } = await H.freshDevice();
  lastStore = store;
  const t = countingTransport(user);
  R.setSyncTransport(t.transport);
  await store.getState().handleAuthUser(user);
  assert.equal(store.getState().sync.decision, 'resume');
  assert.ok(await waitFor(() => !store.getState().sync.syncing && n('SELECT COUNT(*) n FROM sync_outbox') === 0), 'first pass settled');
  await sleep(50);
  return { user, store, t };
}

const HYDRA = { monsterId: 'hydra', huntId: 'hydra-first-encounter', workoutId: 'everlasting-cycle', elapsedSeconds: 900, totalDamageDealt: 1000, criticalHits: 1 };

// ------------------------------------------------------------------ after every save

test('hunt: saved while the hunt screen is still mounted → uploaded right away; the hunt no longer blocks sync', async () => {
  const { user, store } = await linkedDevice();
  E.setHuntActive(true); // ActiveHuntScreen mounted (it stays mounted under the results screen)
  await store.getState().completeHunt(HYDRA);
  assert.equal(E.isHuntActive(), false, 'the hunt ended when its result was saved');
  assert.ok(await waitFor(async () => (await serverCount(user, 'sync_hunt_result')) === 1), 'uploaded without any other trigger');
});

test('a pass skipped because a hunt was in progress runs as soon as the hunt ends (screen closed)', async () => {
  const { user, store } = await linkedDevice();
  E.setHuntActive(true);
  await H.Services.StopwatchRepository.saveResult(U, { id: 'sw-during-hunt', completedAt: '2026-12-11T08:00:00.000Z', elapsedSeconds: 30, laps: [], note: 'during hunt' });
  store.getState().requestSync();
  await sleep(300);
  assert.equal(await serverCount(user, 'sync_stopwatch_result'), 0, 'nothing changes during a hunt (D5)');
  E.setHuntActive(false); // the hunt screen closes
  assert.ok(await waitFor(async () => (await serverCount(user, 'sync_stopwatch_result')) === 1), 'the skipped pass ran when the hunt ended');
});

test('timer workout: uploaded right after it is saved', async () => {
  const { user, store } = await linkedDevice();
  await store.getState().saveTimerPreset('Test intervals', [{ intervals: [{ type: 'work', durationSeconds: 30 }] }] as any);
  const preset = store.getState().userTimerPresets.find((p: any) => p.name === 'Test intervals');
  assert.ok(preset);
  await store.getState().saveTimerResult({ presetId: preset.id, presetName: preset.name, totalDurationSeconds: 30, weightKg: null });
  assert.ok(await waitFor(async () => (await serverCount(user, 'sync_timer_result')) === 1));
});

test('stopwatch workout: uploaded right after it is saved', async () => {
  const { user, store } = await linkedDevice();
  await store.getState().saveStopwatchResult({ elapsedSeconds: 75, laps: [], note: 'quick' });
  assert.ok(await waitFor(async () => (await serverCount(user, 'sync_stopwatch_result')) === 1));
});

test('custom workout: uploaded right after it is saved', async () => {
  const { user, store } = await linkedDevice();
  const workout = await store.getState().saveCustomWorkout({
    name: 'Test complex',
    exercises: [{ exerciseId: 'swing', reps: 10 }] as any,
    weightKg: 16,
    gearCount: 1,
    rounds: 3,
    restSeconds: 60,
  });
  await store.getState().saveCustomWorkoutResult({ customWorkoutId: workout.id, elapsedSeconds: 600, weightKg: 16, gearCount: 1 });
  assert.ok(await waitFor(async () => (await serverCount(user, 'sync_custom_workout_result')) === 1));
  assert.equal(await serverCount(user, 'sync_custom_workout'), 1, 'its workout definition too');
});

test('saving a workout while not linked sends nothing (consent rules unchanged)', async () => {
  R.setSyncFeatureEnabledForTests(true);
  const user = await server.createUser();
  const { store } = await H.freshDevice();
  lastStore = store;
  const t = countingTransport(user);
  R.setSyncTransport(t.transport);
  await store.getState().saveStopwatchResult({ elapsedSeconds: 10, laps: [], note: null });
  await sleep(200);
  assert.deepEqual(t.calls, { push: 0, pull: 0, accountStatus: 0 });
});

// ------------------------------------------------------------------ while visible

test('visible check (pollSync): an idle linked install downloads another device\'s change', async () => {
  const { user, store } = await linkedDevice();
  const key = `sw-other-${randomUUID().slice(0, 8)}`;
  const [outcome] = await server.rpc(user, 'sync_push', [
    randomUUID(),
    JSON.stringify([
      { device_seq: 1, entity_type: 'stopwatch_result', entity_key: key, op: 'insert', field: null, base_seq: null,
        payload: { uuid: key, id: key, completed_at: '2026-12-11T09:00:00.000Z', elapsed_seconds: 40, lap_seconds_json: '[]', note: 'from laptop' } },
    ]),
  ]);
  assert.equal(outcome.status, 'accepted');
  store.getState().pollSync();
  assert.ok(await waitFor(() => n("SELECT COUNT(*) n FROM stopwatch_result WHERE note = 'from laptop'") === 1), 'arrived without a save or foreground');
});

test('visible check sends nothing for an unlinked install', async () => {
  R.setSyncFeatureEnabledForTests(true);
  const user = await server.createUser();
  const { store } = await H.freshDevice();
  lastStore = store;
  const t = countingTransport(user);
  R.setSyncTransport(t.transport);
  store.getState().pollSync();
  store.getState().pollSync();
  await sleep(200);
  assert.deepEqual(t.calls, { push: 0, pull: 0, accountStatus: 0 });
});

test('visible check never cuts a failure backoff short; an explicit request (focus/foreground) still does', async () => {
  const { store, t } = await linkedDevice();
  t.faults.failAll = true;
  store.getState().requestSync();
  assert.ok(await waitFor(() => store.getState().sync.lastErrorKind === 'offline'), 'the pass failed and is backing off');
  const before = { ...t.calls };
  for (let i = 0; i < 5; i += 1) store.getState().pollSync();
  await sleep(200);
  assert.deepEqual(t.calls, before, 'no extra requests while backing off');
  t.faults.failAll = false;
  store.getState().requestSync(); // the player came back to the app: retry now
  assert.ok(await waitFor(() => store.getState().sync.lastError === null && !store.getState().sync.syncing));
  assert.ok(t.calls.pull > before.pull);
});

test('foreground + focus + online in one burst start a single pass', async () => {
  const { store, t } = await linkedDevice();
  const before = t.calls.pull;
  for (let i = 0; i < 5; i += 1) store.getState().requestSyncSoon();
  await sleep(900);
  assert.equal(t.calls.pull - before, 1, 'one pass (nothing new: one download request)');
});

// ------------------------------------------------------------------ scheduler + wiring (pure)

test('SyncScheduler.poll: runs when idle; never overlaps a running pass; never cuts a backoff short; nothing once stopped', async () => {
  let runs = 0;
  let release!: () => void;
  const s = new E.SyncScheduler(async () => {
    runs += 1;
    await new Promise<void>((r) => (release = r));
    return { pushed: 0, pulled: 0, conflicts: 0, quarantined: 0 };
  });
  s.poll();
  assert.equal(runs, 1, 'idle → one pass');
  s.poll();
  s.poll();
  await sleep(10);
  assert.equal(runs, 1, 'no second pass while one is running');
  release();
  await sleep(10);
  assert.equal(runs, 1, 'and none queued behind it');
  s.stop();
  s.poll();
  assert.equal(runs, 1, 'stopped → nothing');

  let attempts = 0;
  const failing = new E.SyncScheduler(async () => {
    attempts += 1;
    throw new Error('offline');
  });
  failing.poll();
  await sleep(10);
  assert.equal(attempts, 1);
  failing.poll();
  failing.poll();
  await sleep(10);
  assert.equal(attempts, 1, 'backing off → the poll waits for the backoff retry');
  failing.request();
  await sleep(10);
  assert.equal(attempts, 2, 'an explicit request still retries at once');
  failing.stop();
});

test('triggers: foreground, focus and online each ask for one (coalesced) pass; the periodic check runs only while visible, every 20–30 s', () => {
  const handlers: Record<string, () => void> = {};
  const captured: { interval?: { cb: () => void; ms: number } } = {};
  let visible = true;
  const calls = { soon: 0, poll: 0 };
  T.startSyncTriggers(
    {
      isVisible: () => visible,
      onForeground: (cb: () => void) => (handlers.foreground = cb),
      onWindowFocus: (cb: () => void) => (handlers.focus = cb),
      onOnline: (cb: () => void) => (handlers.online = cb),
      setInterval: (cb: () => void, ms: number) => (captured.interval = { cb, ms }),
    },
    { requestSyncSoon: () => (calls.soon += 1), pollSync: () => (calls.poll += 1) }
  );
  handlers.foreground();
  handlers.focus();
  handlers.online();
  assert.equal(calls.soon, 3);
  const interval = captured.interval;
  assert.ok(interval);
  assert.ok(interval.ms >= 20_000 && interval.ms <= 30_000, `${interval.ms} ms`);
  interval.cb();
  assert.equal(calls.poll, 1, 'visible → check');
  visible = false;
  interval.cb();
  interval.cb();
  assert.equal(calls.poll, 1, 'hidden or in the background → no check');
});
