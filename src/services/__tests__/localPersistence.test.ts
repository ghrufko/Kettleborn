import test from 'node:test';
import assert from 'node:assert/strict';

/**
 * Account milestone, Phase 1 — guest data survives a restart, independently
 * of any account: hunts, custom workouts, timers, stopwatch sessions,
 * achievements and totals, on the real migration runner over real SQLite
 * files (appHarness). Hunt completion itself is covered in depth by
 * store/__tests__/completeHunt.integration.test.ts.
 */
const H = await import(new URL('../../testing/appHarness.ts', import.meta.url).href);

const U = 'local-hunter';
test.after(() => H.cleanupWorkDir());
const raw = () => H.raw();
const n = (sql: string, ...p: unknown[]) => raw().prepare(sql).get(...p).n;

const HYDRA = { monsterId: 'hydra', huntId: 'hydra-first-encounter', workoutId: 'everlasting-cycle', elapsedSeconds: 900, totalDamageDealt: 1000, criticalHits: 1 };

const CUSTOM_RESULT = {
  id: 'custom-result-1',
  customWorkoutId: 'custom-workout-x',
  completedAt: '2026-12-01T07:00:00.000Z',
  elapsedSeconds: 1260,
  weightKg: 24,
  weightBKg: 24,
  gearCount: 2,
  workoutName: 'Morning Complex',
  rounds: 5,
  restSeconds: 60,
  totalReps: 150,
  exerciseBreakdown: [{ exerciseId: 'swing', reps: 50 }],
};
const TIMER_RESULT = {
  id: 'timer-result-1',
  userId: U,
  presetId: 'preset-emom',
  presetName: 'EMOM 10',
  totalDurationSeconds: 600,
  completedAt: '2026-12-01T08:00:00.000Z',
  weightKg: null,
  appVersion: '0.1.0',
};

test('a guest install keeps every kind of saved workout, its details and the totals across a restart', async () => {
  const { path, store } = await H.freshDevice();
  await store.getState().completeHunt(HYDRA);
  const hunt = store.getState().lastResult;
  await H.Services.CustomWorkoutRepository.saveResult(U, CUSTOM_RESULT);
  await H.Services.TimerRepository.saveResult(TIMER_RESULT);
  await H.Services.StopwatchRepository.saveResult(U, { id: 'sw-1', completedAt: '2026-12-01T09:00:00.000Z', elapsedSeconds: 95, laps: [30, 65], note: 'laps' });
  const xp = store.getState().user.totalXP;
  const chronicle = { ...store.getState().chronicle };
  const achievements = n('SELECT COUNT(*) n FROM achievement');

  const relaunched = await H.launch(path); // close and reopen the app
  assert.equal(relaunched.getState().user.totalXP, xp, 'XP and level restored');
  assert.deepEqual({ ...relaunched.getState().chronicle }, chronicle, 'Chronicle totals restored');
  assert.equal(n('SELECT COUNT(*) n FROM achievement'), achievements, 'achievements kept');

  const hunts = await H.Services.WorkoutRepository.getResultsForUser(U);
  assert.equal(hunts.length, 1);
  assert.equal(hunts[0].uuid, hunt.uuid, 'same stable identity after restart');

  const [custom] = await H.Services.CustomWorkoutRepository.getAllForUser(U);
  assert.equal(custom.totalReps, 150, 'reps');
  assert.equal(custom.weightKg, 24, 'load');
  assert.equal(custom.elapsedSeconds, 1260, 'duration');
  assert.deepEqual(custom.exerciseBreakdown, CUSTOM_RESULT.exerciseBreakdown, 'exercise details');

  const [timer] = await H.Services.TimerRepository.getResultsForUser(U);
  assert.equal(timer.totalDurationSeconds, 600);
  const [sw] = await H.Services.StopwatchRepository.getAllForUser(U);
  assert.deepEqual(sw.laps, [30, 65]);
  assert.equal(sw.note, 'laps');
});

test('the same result saved twice (a repeated completion) is rejected whole — one record, nothing half-written', async () => {
  await H.freshDevice();
  await H.Services.StopwatchRepository.saveResult(U, { id: 'sw-dup', completedAt: 't', elapsedSeconds: 10, laps: [], note: null });
  await assert.rejects(H.Services.StopwatchRepository.saveResult(U, { id: 'sw-dup', completedAt: 't', elapsedSeconds: 10, laps: [], note: null }));
  assert.equal(n("SELECT COUNT(*) n FROM stopwatch_result WHERE id = 'sw-dup'"), 1);

  await H.Services.TimerRepository.saveResult(TIMER_RESULT);
  await assert.rejects(H.Services.TimerRepository.saveResult(TIMER_RESULT));
  assert.equal(n("SELECT COUNT(*) n FROM timer_result WHERE id = 'timer-result-1'"), 1);

  await H.Services.CustomWorkoutRepository.saveResult(U, CUSTOM_RESULT);
  await assert.rejects(H.Services.CustomWorkoutRepository.saveResult(U, CUSTOM_RESULT));
  assert.equal(n("SELECT COUNT(*) n FROM custom_workout_result WHERE id = 'custom-result-1'"), 1);
});

test('a failed write leaves no trace and can simply be retried (the save is one transaction)', async () => {
  await H.freshDevice();
  raw().exec("CREATE TRIGGER fail_once BEFORE INSERT ON stopwatch_result WHEN NEW.note = 'boom' BEGIN SELECT RAISE(ABORT, 'disk full'); END;");
  await assert.rejects(
    H.Services.StopwatchRepository.saveResult(U, { id: 'sw-fail', completedAt: 't', elapsedSeconds: 10, laps: [], note: 'boom' }),
    /disk full/
  );
  assert.equal(n("SELECT COUNT(*) n FROM stopwatch_result WHERE id = 'sw-fail'"), 0);
  raw().exec('DROP TRIGGER fail_once;');
  await H.Services.StopwatchRepository.saveResult(U, { id: 'sw-fail', completedAt: 't', elapsedSeconds: 10, laps: [], note: 'retry' });
  assert.equal(n("SELECT COUNT(*) n FROM stopwatch_result WHERE id = 'sw-fail'"), 1);
});

test('an existing (pre-account) player upgrades with every record and total intact', async () => {
  const { path, store } = await H.legacyDevice();
  const before = {
    xp: store.getState().user.totalXP,
    hunts: n('SELECT COUNT(*) n FROM workout_result'),
    custom: n('SELECT COUNT(*) n FROM custom_workout_result'),
    timers: n('SELECT COUNT(*) n FROM timer_result'),
  };
  assert.ok(before.hunts > 0, 'the fixture has history');
  const relaunched = await H.launch(path);
  assert.equal(relaunched.getState().user.totalXP, before.xp);
  assert.equal(n('SELECT COUNT(*) n FROM workout_result'), before.hunts);
  assert.equal(n('SELECT COUNT(*) n FROM custom_workout_result'), before.custom);
  assert.equal(n('SELECT COUNT(*) n FROM timer_result'), before.timers);
  assert.equal(n('SELECT sync_enabled n FROM sync_state'), 0, 'nothing is linked or uploaded without the player');
});
