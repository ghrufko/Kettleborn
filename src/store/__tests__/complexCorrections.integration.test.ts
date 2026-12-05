import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Complex Corrections milestone — the real store, repositories, migrations
 * and SQLite. A known training history is created through the app's normal
 * actions (completeHunt, saveCustomWorkoutResult, saveTimerResult,
 * saveStopwatchResult), exported, written to real files on disk, read back,
 * and compared with independently calculated values and with what was
 * persisted.
 */
const H = await import(new URL('../../testing/appHarness.ts', import.meta.url).href);
const X = await import(new URL('../../utils/trainingExport.ts', import.meta.url).href);
const { getResultExerciseBreakdown } = await import(new URL('../../utils/resultWorkout.ts', import.meta.url).href);
const { LOCAL_USER_ID } = await import(new URL('../../constants/localUser.ts', import.meta.url).href);
// The Timer-tab slices import constants/version (Expo), which Node can't
// load; like the Sprint 3 integration tests, their sessions are saved with
// the same repository calls those slices make (see customWorkoutSlice.ts,
// timerSlice.ts, stopwatchSlice.ts) — Hunts go through completeHunt itself.
const Services = H.Services;

const outDir = mkdtempSync(join(tmpdir(), 'kettleborn-export-'));
test.after(() => {
  H.cleanupWorkDir();
  rmSync(outDir, { recursive: true, force: true });
});

const { contentEngine } = H;
contentEngine.load();
const getWorkout = (id: string) => contentEngine.getWorkout(id);
const byId = (id: string) => contentEngine.getExerciseLibraryEntry(id);
const byName = (name: string) => contentEngine.getExerciseLibraryEntryByName(name);

/** Minimal RFC 4180 reader (quoted fields, doubled quotes) — the inverse of the exporter. */
function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let field = '';
  let row: string[] = [];
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i += 1; } else if (c === '"') quoted = false; else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\r') continue;
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  const [header, ...body] = rows;
  return body.map((cells) => Object.fromEntries(header.map((h, i) => [h, cells[i]])));
}

test('Duelist XP stays on the old 150-rep basis while its persisted statistics count 175 reps (25 left / 25 right)', async () => {
  const { store } = await H.freshDevice();
  await store.getState().completeHunt({
    monsterId: 'chimera', huntId: 'chimera-first-encounter', workoutId: 'endless-grind',
    elapsedSeconds: 1100, totalDamageDealt: 721, criticalHits: 0, actualWeightKg: 16, actualWeightBKg: 20, actualGearCount: 2,
  });
  const summary = store.getState().lastHuntSummary;
  // XP workload term: round(min(reps, 300) × 0.3) — 150 reps → 45 (175 would be 53).
  assert.equal(summary.xp.workloadBonus, Math.round(150 * 0.3));
  assert.equal(summary.exerciseBreakdown.reduce((s: number, e: any) => s + e.totalReps, 0), 175);
  assert.equal(summary.exerciseBreakdown.find((e: any) => e.exerciseId === 'snatch-thruster').totalReps, 50);
  // Volume: Double Snatch/Thruster/Swing 25 reps each at 16 + 20 kg; one-bell steps at 16 kg.
  assert.equal(summary.volumeKg, 3 * 25 * 36 + 50 * 16 + 50 * 16);
});

test('export: a history made through the app, exported to real JSON/CSV files, reads back exactly as persisted', async () => {
  const { store } = await H.freshDevice();
  const s = () => store.getState();
  // 1. Duelist (two bells, 16 + 20 kg).
  await s().completeHunt({ monsterId: 'chimera', huntId: 'chimera-first-encounter', workoutId: 'endless-grind', elapsedSeconds: 1100, totalDamageDealt: 721, criticalHits: 0, actualWeightKg: 16, actualWeightBKg: 20, actualGearCount: 2 });
  // 2. The Crooked (one bell, 12 kg) — both arms recorded.
  await s().completeHunt({ monsterId: 'crooked', huntId: 'crooked-first-encounter', workoutId: 'the-twisted', elapsedSeconds: 900, totalDamageDealt: 500, criticalHits: 0, actualWeightKg: 12, actualGearCount: 1 });
  // 3. Basilisk (two bells, 20 + 20 kg) — Long Cycle identity.
  await s().completeHunt({ monsterId: 'basilisk', huntId: 'basilisk-first-encounter', workoutId: 'basilisk-confrontation', elapsedSeconds: 800, totalDamageDealt: 900, criticalHits: 0, actualWeightKg: 20, actualWeightBKg: 20, actualGearCount: 2 });
  // 4. A Custom Workout, an Interval Timer and a Stopwatch session.
  const at = new Date().toISOString();
  await Services.CustomWorkoutRepository.saveResult(LOCAL_USER_ID, {
    id: 'cw-result-1', customWorkoutId: 'cw-press-day', completedAt: at, elapsedSeconds: 1260, weightKg: 24, weightBKg: null, gearCount: 1,
    workoutName: 'Press Day', rounds: 4, restSeconds: 60, totalReps: 32,
    exerciseBreakdown: [{ name: 'Press', totalReps: 32, exerciseId: 'press', volumeKg: 768 }],
  });
  await Services.TimerRepository.saveResult({ id: 'timer-1', userId: LOCAL_USER_ID, presetId: 'tabata', presetName: 'Tabata', totalDurationSeconds: 960, completedAt: at, weightKg: null, appVersion: 'test' });
  await Services.StopwatchRepository.saveResult(LOCAL_USER_ID, { id: 'stopwatch-1', completedAt: at, elapsedSeconds: 1500, laps: [300, 610], note: 'warm-up' });

  const hunts = await s().getAllResults();
  const customs = await Services.CustomWorkoutRepository.getAllForUser(LOCAL_USER_ID);
  const timers = await Services.TimerRepository.getResultsForUser(LOCAL_USER_ID);
  const stopwatches = await Services.StopwatchRepository.getAllForUser(LOCAL_USER_ID);
  assert.deepEqual([hunts.length, customs.length, timers.length, stopwatches.length], [3, 1, 1, 1]);

  const data = X.buildTrainingExport({
    huntResults: hunts, customResults: customs, timerResults: timers, stopwatchResults: stopwatches,
    ownedKettlebellsKg: [16, 20, 24], period: 'all', now: new Date(Date.now() + 60000),
    getWorkout, getLibraryById: byId, getLibraryByName: byName, getMonsterName: (id: string) => contentEngine.getMonster(id)?.name,
    profile: { bodyWeightKg: 82, age: 41, experience: '', goal: '' },
  });
  // Real files on disk, read back.
  for (const file of X.buildExportFiles(data)) writeFileSync(join(outDir, file.name.replace(/^kettleborn-\d{4}-\d{2}-\d{2}-/, '')), file.content, 'utf8');
  const json = JSON.parse(readFileSync(join(outDir, 'training.json'), 'utf8'));
  const sessionsCsv = parseCsv(readFileSync(join(outDir, 'sessions.csv'), 'utf8'));
  const setsCsv = parseCsv(readFileSync(join(outDir, 'sets.csv'), 'utf8'));
  const exercisesCsv = parseCsv(readFileSync(join(outDir, 'exercises.csv'), 'utf8'));

  // Sessions: every saved session once, with the inclusion rules.
  assert.equal(json.sessions.length, 6);
  assert.equal(sessionsCsv.length, 6);
  assert.equal(json.summary.totals.workouts, 4, '3 Hunts + 1 Custom Workout');
  assert.equal(json.summary.totals.trainingSessions, 5, '+ the Interval Timer');
  assert.equal(json.summary.stopwatch.sessions, 1);
  const expectedMinutes = (1100 + 900 + 800 + 1260 + 960) / 60;
  assert.ok(Math.abs(json.summary.totals.minutes - expectedMinutes) < 1e-9, 'Stopwatch time excluded');
  const stopwatchRow = sessionsCsv.find((r) => r.type === 'stopwatch')!;
  assert.deepEqual([stopwatchRow.counts_as_workout, stopwatchRow.counts_as_training_time], ['false', 'false']);

  // Per hunt: the CSV sets sum to the persisted breakdown, exercise by exercise.
  for (const hunt of hunts) {
    const persisted = getResultExerciseBreakdown(hunt, getWorkout, byId);
    const rows = setsCsv.filter((r) => r.session_id === (hunt.uuid ?? hunt.id));
    const byExercise = new Map<string, number>();
    for (const r of rows) byExercise.set(r.exercise_id, (byExercise.get(r.exercise_id) ?? 0) + Number(r.reps));
    for (const entry of persisted) {
      const id = entry.exerciseId ?? byName(entry.name)?.id;
      assert.equal(byExercise.get(id), entry.totalReps, `${hunt.workoutId} / ${id}`);
    }
    const volume = rows.reduce((sum, r) => sum + Number(r.volume_kg), 0);
    assert.ok(Math.abs(volume - hunt.volumeKg) < 1e-6, `${hunt.workoutId}: CSV volume = persisted volume`);
  }

  // Independent expectations.
  const duelistRows = setsCsv.filter((r) => r.workout_id === 'endless-grind');
  const st = duelistRows.filter((r) => r.exercise_id === 'snatch-thruster');
  assert.deepEqual([st.filter((r) => r.side === 'left').reduce((a, r) => a + Number(r.reps), 0), st.filter((r) => r.side === 'right').reduce((a, r) => a + Number(r.reps), 0)], [25, 25]);
  assert.ok(duelistRows.filter((r) => r.exercise_id === 'double-snatch').every((r) => r.bells === '2' && r.load_per_rep_kg === '36' && r.side === ''));
  assert.deepEqual([...new Set(duelistRows.map((r) => r.round))].sort(), ['1', '2', '3', '4', '5']);
  const crookedRows = setsCsv.filter((r) => r.workout_id === 'the-twisted');
  assert.equal(crookedRows.length, 6 * 5 * 2, '6 steps × 5 rounds × 2 arms');
  assert.ok(crookedRows.every((r) => r.reps === '3' && r.load_per_rep_kg === '12'));
  const basilisk = setsCsv.filter((r) => r.workout_id === 'basilisk-confrontation');
  assert.equal(basilisk.filter((r) => r.exercise_id === 'long-cycle').reduce((a, r) => a + Number(r.reps), 0), 30);
  assert.equal(basilisk.filter((r) => r.exercise_id === 'double-clean' || r.exercise_id === 'double-jerk').length, 0);
  // Exercises CSV agrees with the summary, and with Custom Workout + Hunt sources combined once.
  const press = exercisesCsv.find((r) => r.exercise_id === 'press')!;
  assert.deepEqual([press.reps, press.custom_sessions, press.hunt_sessions], ['32', '1', '0']);
  const lc = exercisesCsv.find((r) => r.exercise_id === 'long-cycle')!;
  assert.equal(Number(lc.reps), 30);
  assert.equal(Number(lc.volume_kg), 30 * 40);
  // Profile: only what was entered; height not recorded.
  assert.deepEqual([json.profile.heightCm, json.profile.bodyWeightKg, json.profile.age, json.profile.trainingGoal], [null, 82, 41, null]);
  assert.equal(json.schema, 'kettleborn.training-export');
});

// ── Final completion pass ───────────────────────────────────────────────

const { normalizeSavedSetup } = await import(new URL('../../utils/equipmentRules.ts', import.meta.url).href);
const { getPerformedWorkout } = await import(new URL('../../utils/resultWorkout.ts', import.meta.url).href);

test('Leviathan: completion ranks each encounter against rounds × its own window (Encounter 2: 5 × 2:30 = 750 s)', async () => {
  const { store } = await H.freshDevice();
  // 700 s: within 750 s but above 0.85 × 750 → 'A'. Against the old 1500 s (or a flat 900 s) target it would have been 'S'.
  await store.getState().completeHunt({
    monsterId: 'leviathan', huntId: 'leviathan-second-encounter', workoutId: 'abyss-carry',
    elapsedSeconds: 700, totalDamageDealt: 1000, criticalHits: 0, actualWeightKg: 20, actualWeightBKg: 20, actualGearCount: 2,
    rungLaps: [1, 2, 3, 4, 5].map((round) => ({ round, durationSeconds: 140 })),
  });
  assert.equal(store.getState().lastHuntSummary.rank, 'A');
  const [saved] = await store.getState().getAllResults();
  assert.equal(getPerformedWorkout(saved, getWorkout('abyss-carry')).targetTimeSeconds, 750, 'history and export read the same target');
  const data = X.buildTrainingExport({
    huntResults: [saved], customResults: [], timerResults: [], stopwatchResults: [], ownedKettlebellsKg: [], period: 'all',
    now: new Date(Date.now() + 60000), getWorkout, getLibraryById: byId, getLibraryByName: byName, getMonsterName: () => 'Leviathan',
    profile: { bodyWeightKg: null, age: null, experience: '', goal: '' },
  });
  assert.equal(data.sessions[0].targetSeconds, 750);
  assert.match(X.buildExportFiles(data).find((f: any) => f.name.endsWith('sessions.csv')).content, /,700,750,5,2,20,20,/);
});

test('saved setups: an older one-bell Duelist preset stored in SQLite loads as two bells; a completed one-bell hunt stays one-bell', async () => {
  const { store } = await H.freshDevice();
  // An older preset, saved while The Duelist allowed one bell.
  await H.Services.CustomHuntPresetRepository.upsert({
    userId: LOCAL_USER_ID, workoutId: 'endless-grind', weightKg: 20, weightBKg: null, gearCount: 1, restSeconds: 90,
    customStructureValue: null, repsOverrides: null, updatedAt: '2026-11-20T09:00:00.000Z',
  });
  const stored = await H.Services.CustomHuntPresetRepository.getByWorkoutId(LOCAL_USER_ID, 'endless-grind');
  assert.equal(stored.gearCount, 1, 'the stored row itself is not rewritten');
  const loaded = normalizeSavedSetup(getWorkout('endless-grind'), stored);
  assert.deepEqual([loaded.gearCount, loaded.weightKg, loaded.weightBKg], [2, 20, 20]);
  // Launching it: completeHunt enforces two bells as well.
  const now = await store.getState().completeHunt({
    monsterId: 'chimera', huntId: 'chimera-first-encounter', workoutId: 'endless-grind',
    elapsedSeconds: 1100, totalDamageDealt: 721, criticalHits: 0, actualWeightKg: 20, actualGearCount: 1, isCustomHunt: true, restSecondsUsed: 90,
  });
  assert.equal(now.weightValueB, 20);
  // An older completed one-bell Duelist hunt (from before the lock) keeps its one-bell reading.
  const old = { ...now, id: 'old-one-bell', uuid: undefined, weightValueB: null, completedAt: '2026-11-20T09:00:00.000Z' };
  const breakdown = getResultExerciseBreakdown(old, getWorkout, byId);
  assert.ok(breakdown.some((e: any) => e.exerciseId === 'snatch') && !breakdown.some((e: any) => byName(e.name)?.id === 'double-snatch'));
  assert.ok(breakdown.every((e: any) => e.weightBKg === null));
});
