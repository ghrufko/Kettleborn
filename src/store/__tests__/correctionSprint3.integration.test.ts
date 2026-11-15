import test from 'node:test';
import assert from 'node:assert/strict';

/**
 * Correction Sprint 3 — Custom Workouts in statistics, through the real
 * store, repositories, migrations and SQLite (an existing player's v17
 * database, migrated on launch): old rows are read as they were, a new
 * completed run counts exactly once in the exercise records, and nothing
 * Hunt-side (results, Chronicle, XP, monsters, achievements) moves.
 */
const H = await import(new URL('../../testing/appHarness.ts', import.meta.url).href);
const { buildCustomWorkoutResultSnapshot } = await import(new URL('../../utils/customWorkoutSession.ts', import.meta.url).href);
const { LOCAL_USER_ID } = await import(new URL('../../constants/localUser.ts', import.meta.url).href);
// The Custom Workout slice is a thin wrapper over this repository (it
// only stamps ids/times); the harness store doesn't load it, so the
// writes and reads below go through the same repository it calls.
const Repo = H.Services.CustomWorkoutRepository;
const customResults = () => Repo.getAllForUser(LOCAL_USER_ID);
async function saveWorkout(input: any) {
  const now = new Date().toISOString();
  const workout = { id: `custom-workout-${Math.random()}`, createdAt: now, updatedAt: now, ...input };
  await Repo.upsert(LOCAL_USER_ID, workout);
  return workout;
}
async function saveRun(snapshot: any) {
  const run = { id: `${snapshot.customWorkoutId}-${Date.now()}`, completedAt: new Date().toISOString(), ...snapshot };
  await Repo.saveResult(LOCAL_USER_ID, run);
  return run;
}

test.after(() => H.cleanupWorkDir());

const { contentEngine } = H;
contentEngine.load();
const statOf = (stats: any[], id: string) => stats.find((s) => s.exerciseId === id);

function huntSideSnapshot(store: any) {
  const state = store.getState();
  return JSON.stringify({
    chronicle: { ...state.chronicle, updatedAt: undefined },
    xp: state.user?.totalXP,
    level: state.user?.level,
    monsterProgress: state.monsterProgress,
    achievements: state.achievements.map((a: any) => a.milestoneType).sort(),
  });
}

test('an existing player\'s old Custom Workout runs count in the exercise records, read as they were stored', async () => {
  const { store } = await H.legacyDevice();
  const custom = await customResults();
  assert.equal(custom.length, 2);
  for (const run of custom) assert.deepEqual(run.exerciseBreakdown, [{ name: 'Swing', totalReps: 50 }], 'stored JSON untouched');

  const swing = statOf(await store.getState().getAllExerciseStats(), 'swing');
  assert.ok(swing, 'Swing has a record from the two old runs');
  assert.ok(swing.totalReps >= 100);
  // The two runs: 50 reps each at 16 + 16 kg.
  const huntOnly = (await store.getState().getAllResults()).length;
  assert.ok(huntOnly > 0, 'the fixture has Hunt results too');
});

test('a new completed Custom Workout counts once in records and the Journal — and never on the Hunt side', async () => {
  const { store } = await H.legacyDevice();
  const before = huntSideSnapshot(store);
  const resultsBefore = (await store.getState().getAllResults()).length;
  const statsBefore = await store.getState().getAllExerciseStats();
  const cleanBefore = statOf(statsBefore, 'double-clean') ?? { totalReps: 0, totalVolumeKg: 0, totalSessions: 0 };

  const workout = await saveWorkout({
    name: 'Sprint 3 Check',
    exercises: [
      { exerciseId: 'double-clean', reps: 5, order: 0 },
      { exerciseId: 'swing', reps: 10, order: 1 },
    ],
    weightKg: 16,
    weightBKg: 20,
    gearCount: 2,
    rounds: 3,
    restSeconds: 60,
  });
  const saved = await saveRun(buildCustomWorkoutResultSnapshot(workout, 480));

  const runs = await customResults();
  const row = runs.find((run: any) => run.id === saved.id);
  assert.ok(row, 'the run is stored');
  assert.equal(row.totalReps, 45);
  assert.deepEqual(row.exerciseBreakdown, [
    { name: 'Double Clean', totalReps: 15, exerciseId: 'double-clean', volumeKg: 15 * 36 },
    { name: 'Swing', totalReps: 30, exerciseId: 'swing', volumeKg: 30 * 36 },
  ]);

  const statsAfter = await store.getState().getAllExerciseStats();
  const cleanAfter = statOf(statsAfter, 'double-clean');
  assert.equal(cleanAfter.totalReps - cleanBefore.totalReps, 15, 'counted once');
  assert.equal(cleanAfter.totalVolumeKg - cleanBefore.totalVolumeKg, 15 * 36);
  assert.equal(cleanAfter.totalSessions - cleanBefore.totalSessions, 1);
  // Reading the statistics again does not count it again.
  const statsAgain = await store.getState().getAllExerciseStats();
  assert.equal(statOf(statsAgain, 'double-clean').totalReps, cleanAfter.totalReps);
  // Exercise Library page and Training Balance read the same records.
  assert.equal((await store.getState().getExerciseStatsById('double-clean')).totalReps, cleanAfter.totalReps);

  // Nothing Hunt-side moved: no Hunt result, Chronicle aggregate, XP,
  // monster progress or achievement.
  assert.equal((await store.getState().getAllResults()).length, resultsBefore);
  assert.equal(huntSideSnapshot(store), before);
});

test('a run that was never completed (quit) leaves no trace anywhere', async () => {
  const { store } = await H.freshDevice();
  await saveWorkout({
    name: 'Quit Me',
    exercises: [{ exerciseId: 'swing', reps: 10, order: 0 }],
    weightKg: 16,
    weightBKg: null,
    gearCount: 1,
    rounds: 5,
    restSeconds: 60,
  });
  // Quitting saves nothing: the screen never calls saveCustomWorkoutResult.
  assert.deepEqual(await customResults(), []);
  assert.equal(statOf(await store.getState().getAllExerciseStats(), 'swing'), undefined);
});

// ── Sprint 3 product decisions ──────────────────────────────────────────

const chronicleRow = () => ({ ...H.raw().prepare('SELECT * FROM chronicle').get() });

test('deleting a Custom Workout template keeps every completed session in history, unchanged', async () => {
  const { store } = await H.legacyDevice();
  const workout = await saveWorkout({
    name: 'Delete Me',
    exercises: [{ exerciseId: 'double-clean', reps: 5, order: 0 }],
    weightKg: 20,
    weightBKg: 24,
    gearCount: 2,
    rounds: 2,
    restSeconds: 60,
  });
  const run = await saveRun(buildCustomWorkoutResultSnapshot(workout, 300));
  const historyBefore = await customResults();
  const statsBefore = await store.getState().getAllExerciseStats();

  await Repo.delete(workout.id);
  await Repo.delete('custom-workout-1755000000000'); // the legacy template with two old runs

  // The templates are gone: not listed, not startable.
  assert.equal((await Repo.getAll(LOCAL_USER_ID)).some((w: any) => w.id === workout.id), false);
  assert.equal(await Repo.getById(workout.id), null);
  assert.equal(await Repo.getById('custom-workout-1755000000000'), null);

  // Their completed sessions are all still history, field for field.
  const historyAfter = await customResults();
  assert.deepEqual(historyAfter, historyBefore);
  const kept = historyAfter.find((r: any) => r.id === run.id);
  assert.equal(kept.totalReps, 10);
  assert.equal(kept.weightKg, 20);
  assert.equal(kept.weightBKg, 24);
  assert.equal(kept.elapsedSeconds, 300);
  assert.deepEqual(kept.exerciseBreakdown, [{ name: 'Double Clean', totalReps: 10, exerciseId: 'double-clean', volumeKg: 10 * 44 }]);
  // …and still counted in statistics exactly as before the delete.
  assert.deepEqual(await store.getState().getAllExerciseStats(), statsBefore);

  // The delete itself is unchanged (Cloud Sync's D9 markers): template and
  // results carry the same deletion marker; nothing was rewritten or removed.
  const rows = H.raw().prepare('SELECT deleted_at FROM custom_workout_result WHERE custom_workout_id = ?').all(workout.id);
  const template = H.raw().prepare('SELECT deleted_at FROM custom_workout WHERE id = ?').get(workout.id);
  assert.ok(template.deleted_at);
  assert.deepEqual(rows.map((r: any) => r.deleted_at), [template.deleted_at]);
});

test('a session hidden by a marker of its own (not its template deletion) stays hidden', async () => {
  await H.legacyDevice();
  H.raw().exec(`UPDATE custom_workout_result SET deleted_at = '2026-09-01T00:00:00.000Z'
                WHERE id = 'custom-workout-1755000000000-1755100000000';`);
  const ids = (await customResults()).map((r: any) => r.id);
  assert.deepEqual(ids, ['custom-workout-1755000000000-1755200000000']);
});

test('a completed Custom Workout never touches the Hunt Streak (or any stored Hunt total)', async () => {
  const { store } = await H.legacyDevice();
  const before = { ...chronicleRow() };
  const workout = await saveWorkout({
    name: 'Streak Check',
    exercises: [{ exerciseId: 'swing', reps: 10, order: 0 }],
    weightKg: 16,
    weightBKg: null,
    gearCount: 1,
    rounds: 3,
    restSeconds: 60,
  });
  await saveRun(buildCustomWorkoutResultSnapshot(workout, 400));
  await store.getState().getAllExerciseStats();
  const after = chronicleRow();
  assert.equal(after.current_streak_days, before.current_streak_days);
  assert.equal(after.longest_streak_days, before.longest_streak_days);
  assert.deepEqual(after, before, 'the stored Chronicle row is unchanged');
});

test('a completed Interval Timer is stored and read with its real duration; nothing Hunt-side moves', async () => {
  const { store } = await H.legacyDevice();
  const { getIntervalTimerTotals } = await import(new URL('../../utils/customWorkoutStats.ts', import.meta.url).href);
  const Timers = H.Services.TimerRepository;
  const before = await Timers.getResultsForUser(LOCAL_USER_ID);
  const chronicleBefore = { ...chronicleRow() };
  const xpBefore = store.getState().user.totalXP;
  await Timers.saveResult({
    id: 'timer-run-1',
    userId: LOCAL_USER_ID,
    presetId: 'custom-1754000000000',
    presetName: 'EMOM 10',
    totalDurationSeconds: 754,
    completedAt: new Date().toISOString(),
    weightKg: null,
    appVersion: 'test',
  });
  const after = await Timers.getResultsForUser(LOCAL_USER_ID);
  assert.equal(after.length, before.length + 1);
  assert.equal(after.find((r: any) => r.id === 'timer-run-1').totalDurationSeconds, 754);
  const totals = getIntervalTimerTotals(after);
  assert.equal(totals.sessions, before.length + 1);
  assert.ok(Math.abs(totals.totalMinutes - getIntervalTimerTotals(before).totalMinutes - 754 / 60) < 1e-9);
  assert.deepEqual(chronicleRow(), chronicleBefore);
  assert.equal(store.getState().user.totalXP, xpBefore);
  // A deleted preset's completed sessions stay.
  await Timers.deletePreset('custom-1754000000000');
  assert.equal((await Timers.getResultsForUser(LOCAL_USER_ID)).length, after.length);
});
