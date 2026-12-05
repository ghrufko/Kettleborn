import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Correction Sprint 4 — Stopwatch laps, AI Training Analysis, The
 * Duelist's six-step sequence, arrows for sequential combinations, and the
 * Exercise Library's 1KB / 2KB filters. Real content through the Content
 * Engine; pure functions and source checks only.
 */
const { contentEngine } = await import(new URL('../../../engines/content/index.ts', import.meta.url).href);
const S = await import(new URL('../stopwatchClock.ts', import.meta.url).href);
const A = await import(new URL('../trainingAnalysis.ts', import.meta.url).href);
const P = await import(new URL('../trainingAnalysisPrompt.ts', import.meta.url).href);
const N = await import(new URL('../exerciseNameFormat.ts', import.meta.url).href);
const L = await import(new URL('../exerciseLibraryFilters.ts', import.meta.url).href);
const M = await import(new URL('../customHuntModel.ts', import.meta.url).href);
const C = await import(new URL('../customWorkoutStructure.ts', import.meta.url).href);
const R = await import(new URL('../resultWorkout.ts', import.meta.url).href);
const E = await import(new URL('../equipmentRules.ts', import.meta.url).href);
const W = await import(new URL('../customWorkoutStats.ts', import.meta.url).href);
const { getWorkoutRoundExercises } = await import(new URL('../workoutPresentation.ts', import.meta.url).href);
const { getBattlePlan, rawRoundDamage } = await import(new URL('../../../engines/battle/battlePlan.ts', import.meta.url).href);
const { sanitizeTrainingProfile } = await import(new URL('../trainingProfileStorage.ts', import.meta.url).href);

contentEngine.load();
const SRC = fileURLToPath(new URL('../../', import.meta.url).href);
const read = (path: string) => readFileSync(SRC + path, 'utf8');
const getWorkout = (id: string) => contentEngine.getWorkout(id);
const byId = (id: string) => contentEngine.getExerciseLibraryEntry(id);
const byName = (name: string) => contentEngine.getExerciseLibraryEntryByName(name);
const duelist = () => contentEngine.getWorkout('endless-grind')!;
const label = (exercise: any) => exercise.displayName ?? exercise.name;

const NOW = new Date('2026-12-20T12:00:00.000Z');
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86400000).toISOString();

let seq = 0;
function hunt(overrides: Record<string, unknown> = {}): any {
  seq += 1;
  return {
    id: `s4-${seq}`, uuid: `00000000-0000-4000-9400-${String(seq).padStart(12, '0')}`, userId: 'local-hunter',
    workoutId: 'endless-grind', monsterId: 'chimera', huntId: 'chimera-first-encounter', completedAt: daysAgo(5),
    timeMinutes: 20, timeSeconds: 0, weightValueA: 16, weightValueB: 20, weightUnit: 'kg', notes: null,
    xpAwarded: 100, difficulty: 5, appVersion: '0.1.0', rungLaps: null, rpe: null, isCustomHunt: false,
    restSecondsUsed: null, structuralValueUsed: null, repsOverridesUsed: null, extraSets: null, volumeKg: null,
    ...overrides,
  };
}
function custom(overrides: Record<string, unknown> = {}): any {
  seq += 1;
  return {
    id: `cw-${seq}`, customWorkoutId: 'cw', completedAt: daysAgo(3), elapsedSeconds: 900, weightKg: 24, weightBKg: null,
    gearCount: 1, workoutName: 'Presses', rounds: 3, restSeconds: 60, totalReps: 30,
    exerciseBreakdown: [{ name: 'Press', totalReps: 30, exerciseId: 'press', volumeKg: 720 }],
    ...overrides,
  };
}
const timer = (completedAt = daysAgo(2), totalDurationSeconds = 600): any => ({
  id: `t-${seq++}`, userId: 'local-hunter', presetId: 'p', presetName: 'Tabata', totalDurationSeconds, completedAt, weightKg: null, appVersion: '0.1.0',
});
const stopwatch = (completedAt = daysAgo(1), elapsedSeconds = 1800): any => ({ id: `sw-${seq++}`, completedAt, elapsedSeconds, laps: [], note: null });

function report(input: Partial<Record<string, unknown>> = {}) {
  return A.buildTrainingReport({
    huntResults: [], customResults: [], timerResults: [], stopwatchResults: [], ownedKettlebellsKg: [16, 20, 24],
    period: 'all', now: NOW, getWorkout, getLibraryById: byId, getLibraryByName: byName,
    ...input,
  });
}
const row = (r: any, id: string) => r.exercises.find((e: any) => e.id === id);

// ── 1. Stopwatch laps ───────────────────────────────────────────────────

function runningFrom(startMs: number) {
  return S.skipCountdown(S.startCountdown(S.IDLE_CLOCK, startMs - 2000), startMs);
}

test('stopwatch: LAP records the lap, the current lap restarts at zero, the total keeps running', () => {
  const clock = runningFrom(0);
  const marks = S.recordLap([], clock, 60_000);
  assert.deepEqual(marks, [60_000]);
  assert.equal(S.currentLapMs(marks, clock, 60_000), 0, 'the large display reads 00:00 right after LAP');
  assert.equal(S.currentLapMs(marks, clock, 71_000), 11_000);
  assert.equal(S.elapsedMs(clock, 71_000), 71_000, 'total never resets');
  const second = S.recordLap(marks, clock, 95_000);
  assert.deepEqual(S.lapRecords(second), [
    { number: 1, durationMs: 60_000, totalMs: 60_000, durationSeconds: 60, totalSeconds: 60 },
    { number: 2, durationMs: 35_000, totalMs: 95_000, durationSeconds: 35, totalSeconds: 95 },
  ]);
});

test('stopwatch: pause and resume across several laps pause both the lap and the total', () => {
  let clock = runningFrom(0);
  let marks = S.recordLap([], clock, 30_000); // lap 1: 30 s
  clock = S.pauseClock(clock, 40_000); // 10 s into lap 2
  assert.equal(S.currentLapMs(marks, clock, 500_000), 10_000, 'nothing counts while paused');
  assert.equal(S.recordLap(marks, clock, 500_000), marks, 'LAP does nothing while paused');
  clock = S.resumeClock(clock, 500_000);
  assert.equal(S.currentLapMs(marks, clock, 505_000), 15_000);
  marks = S.recordLap(marks, clock, 505_000); // lap 2: 15 s
  clock = S.pauseClock(clock, 507_000);
  clock = S.resumeClock(clock, 600_000);
  marks = S.recordLap(marks, clock, 620_000); // lap 3: 22 s
  assert.deepEqual(S.lapRecords(marks).map((lap: any) => lap.durationMs), [30_000, 15_000, 22_000]);
  assert.equal(S.elapsedMs(clock, 620_000), 67_000);
  assert.equal(S.lapRecords(marks).reduce((sum: number, lap: any) => sum + lap.durationMs, 0), 67_000);
});

test('stopwatch: the 10-second countdown is never part of a lap or the total, and SKIP still starts at zero', () => {
  let clock = S.startCountdown(S.IDLE_CLOCK, 0);
  assert.equal(S.recordLap([], clock, 5_000).length, 0, 'no lap during the countdown');
  clock = S.advanceClock(clock, 12_000); // a late tick after the countdown ended at 10 s
  assert.equal(S.elapsedMs(clock, 12_000), 2_000);
  const marks = S.recordLap([], clock, 40_000);
  assert.deepEqual(marks, [30_000], 'the first lap starts when the countdown ends');
  const skipped = S.skipCountdown(S.startCountdown(S.IDLE_CLOCK, 0), 3_000);
  assert.equal(S.elapsedMs(skipped, 3_000), 0);
  assert.equal(S.STOPWATCH_COUNTDOWN_SECONDS, 10);
});

test('stopwatch: displayed lap times always add up to the displayed total', () => {
  const clock = runningFrom(0);
  let marks = S.recordLap([], clock, 3_900); // 3.9 s
  marks = S.recordLap(marks, clock, 6_100); // +2.2 s
  marks = S.recordLap(marks, clock, 11_800); // +5.7 s
  const records = S.lapRecords(marks);
  assert.deepEqual(records.map((r: any) => r.durationSeconds), [3, 3, 5]);
  assert.equal(records.reduce((sum: number, r: any) => sum + r.durationSeconds, 0), records[2].totalSeconds);
  assert.equal(S.currentLapDisplaySeconds(marks, clock, 14_050), 14 - 11);
});

test('stopwatch: LAP never records a duplicate (double tap) and saves in the existing cumulative-seconds format', () => {
  const clock = runningFrom(0);
  const once = S.recordLap([], clock, 42_400);
  assert.equal(S.recordLap(once, clock, 42_700), once, 'a second tap 300 ms later is ignored');
  assert.equal(S.recordLap(once, clock, 42_400 + S.MIN_LAP_MS - 1), once);
  const twice = S.recordLap(once, clock, 90_900);
  assert.deepEqual(S.lapMarksToSavedSeconds(twice), [42, 90]);
  assert.equal(S.recordLap([], S.finishClock(clock, 100_000), 100_000).length, 0, 'no lap after Finish');
});

test('stopwatch screen: big display is the current lap, total and last lap beneath, Save unchanged', () => {
  const source = read('screens/timer/StopwatchScreen.tsx');
  assert.match(source, /recordLap\(lapMarksRef\.current, clockRef\.current, at\)/);
  assert.match(source, /currentLapDisplaySeconds\(lapMarks, clock, now\)/);
  assert.match(source, />Total</);
  assert.match(source, />Last Lap</);
  assert.match(source, /laps: lapMarksToSavedSeconds\(lapMarks\)/, 'saved laps keep StopwatchResult.laps format');
  assert.equal(source.match(/saveStopwatchResult\(/g)?.length, 1, 'saving stays the single explicit Save Session action');
  assert.doesNotMatch(source, /completeHunt|saveCustomWorkoutResult/, 'a lap is never a workout');
});

// ── 2. AI Training Analysis ─────────────────────────────────────────────

test('analysis: totals keep Hunts, Custom Workouts, Interval Timers and Stopwatch apart, with nothing counted twice', () => {
  const r = report({
    huntResults: [hunt(), hunt({ completedAt: daysAgo(9), timeMinutes: 25, timeSeconds: 30 })],
    customResults: [custom()],
    timerResults: [timer()],
    stopwatchResults: [stopwatch()],
  });
  assert.equal(r.hunts.sessions, 2);
  assert.equal(r.custom.sessions, 1);
  assert.equal(r.interval.sessions, 1);
  assert.equal(r.totals.workouts, 3, 'workouts = Hunts + Custom Workouts');
  assert.equal(r.totals.trainingSessions, 4, 'sessions add Interval Timers');
  assert.equal(r.stopwatch.sessions, 1);
  assert.equal(r.totals.minutes, 20 + 25.5 + 15 + 10, 'Stopwatch time is not training time');
  assert.equal(r.totals.reps, 175 * 2 + 30, 'Interval Timers add no reps');
  assert.equal(r.totals.volumeKg, 4300 * 2 + 720);
  const press = row(r, 'press');
  assert.equal(press.sessions, 1);
  assert.equal(press.customSessions, 1);
  assert.equal(press.huntSessions, 0);
  assert.equal(row(r, 'double-snatch').sessions, 2, 'one session per hunt, however many rounds');
});

test('analysis: load counts both bells of a pair, one bell for single-bell steps, and left/right where steps are sided', () => {
  const r = report({ huntResults: [hunt()] });
  const doubleSnatch = row(r, 'double-snatch');
  assert.equal(doubleSnatch.reps, 25);
  assert.equal(doubleSnatch.volumeKg, 25 * (16 + 20), '16 kg + 20 kg is 36 kg per rep, not 2 × 16');
  assert.equal(doubleSnatch.twoBellReps, 25);
  const combo = row(r, 'snatch-thruster');
  assert.equal(combo.reps, 50, 'Left ×5 + Right ×5 over 5 rounds');
  assert.equal(combo.volumeKg, 50 * 16, 'a one-bell step lifts one bell');
  assert.equal(combo.oneBellReps, 50);
  assert.equal(combo.leftReps, 25);
  assert.equal(combo.rightReps, 25);
  const switching = row(r, 'switching-swing');
  assert.equal(switching.leftReps, 25, '"×5/hand" is split evenly by prescription');
  assert.equal(doubleSnatch.leftReps, null, 'no side information is never shown as zero');
  assert.deepEqual(r.loads.usage.map((usage: any) => [usage.label, usage.loadKg, usage.sessions]), [['16 kg + 20 kg', 36, 1]]);
});

test('analysis: left/right only from steps or sections that name ONE side — never a both-sides section read as left', () => {
  const behemoth = hunt({ workoutId: 'iron-ascent', monsterId: 'behemoth', huntId: 'behemoth-first-encounter', weightValueB: 20 });
  const r = report({ huntResults: [behemoth] });
  for (const row of r.exercises) {
    if (row.leftReps !== null) assert.equal(row.leftReps, row.rightReps, `${row.name}: ${row.leftReps} / ${row.rightReps}`);
  }
  const fallen = contentEngine.getMonster('agony');
  const workoutId = fallen.hunts.find((h: any) => h.workoutId).workoutId;
  const sided = report({ huntResults: [hunt({ workoutId, monsterId: 'agony', huntId: fallen.hunts[0].id, weightValueB: null })] });
  assert.ok(sided.exercises.some((row: any) => row.leftReps !== null && row.leftReps > 0 && row.leftReps === row.rightReps), 'a Left Hand / Right Hand workout is counted per side');
});

test('analysis: no trend when the workouts themselves do not span four weeks', () => {
  const clustered = Array.from({ length: 10 }, (_, i) => hunt({ completedAt: daysAgo(1 + (i % 3)) }));
  assert.equal(report({ period: '30d', huntResults: clustered }).trend, null);
});

test('analysis: All Time, Last 12 Weeks and Last 30 Days each count only their own records', () => {
  const results = [hunt({ completedAt: daysAgo(5) }), hunt({ completedAt: daysAgo(50) }), hunt({ completedAt: daysAgo(200) })];
  const customs = [custom({ completedAt: daysAgo(20) }), custom({ completedAt: daysAgo(120) })];
  const timers = [timer(daysAgo(40)), timer(daysAgo(400))];
  const count = (period: string) => {
    const r = report({ period, huntResults: results, customResults: customs, timerResults: timers });
    return [r.hunts.sessions, r.custom.sessions, r.interval.sessions];
  };
  assert.deepEqual(count('30d'), [1, 1, 0]);
  assert.deepEqual(count('12w'), [2, 1, 1]);
  assert.deepEqual(count('all'), [3, 2, 2]);
  const r30 = report({ period: '30d', huntResults: results, customResults: customs });
  assert.equal(r30.spanDays, 30);
  assert.equal(row(r30, 'double-snatch').sessions, 1, 'exercise statistics follow the period too');
  assert.ok(!report({ period: '30d', huntResults: [hunt({ completedAt: daysAgo(31) })] }).exercises.length);
});

test('analysis: insufficient data is reported, not hidden — Stopwatch alone is nothing to analyze', () => {
  assert.equal(report({ stopwatchResults: [stopwatch()] }).sufficiency, 'none');
  assert.equal(report({ stopwatchResults: [stopwatch()] }).totals.workouts, 0);
  assert.equal(report({ huntResults: [hunt()] }).sufficiency, 'limited');
  const limited = P.buildTrainingAnalysisPrompt(report({ huntResults: [hunt()] }), A.EMPTY_TRAINING_PROFILE);
  assert.match(limited, /Limited data/);
  assert.match(limited, /Not enough data to compare trends/);
  const many = Array.from({ length: 8 }, (_, i) => hunt({ completedAt: daysAgo(4 + i * 6) }));
  const ok = report({ huntResults: many });
  assert.equal(ok.sufficiency, 'ok');
  assert.ok(ok.trend, 'enough weeks and workouts give a first-half / second-half trend');
  assert.equal(ok.trend.first.workouts + ok.trend.second.workouts, 8);
});

test('analysis prompt: missing personal details are clear placeholders; given ones appear and are never invented', () => {
  const r = report({ huntResults: [hunt(), hunt({ completedAt: daysAgo(12) })], customResults: [custom()] });
  const empty = P.buildTrainingAnalysisPrompt(r, A.EMPTY_TRAINING_PROFILE);
  assert.ok(empty.includes('[Enter your body weight in kg]'));
  assert.ok(empty.includes('[Enter your age]'));
  assert.ok(empty.includes('[Optional: describe your training experience]'));
  assert.ok(empty.includes('[Optional: describe your personal goal]'));
  const filled = P.buildTrainingAnalysisPrompt(r, { bodyWeightKg: 82.5, age: 41, experience: '6 years', goal: 'Press 32 kg' });
  assert.match(filled, /Body weight: 82\.5 kg/);
  assert.match(filled, /Age: 41/);
  assert.match(filled, /Training experience: 6 years/);
  assert.match(filled, /Personal goal: Press 32 kg/);
  assert.ok(!filled.includes('[Enter your body weight in kg]'));
  assert.deepEqual(sanitizeTrainingProfile({ bodyWeightKg: 5, age: 400, experience: 7 }), A.EMPTY_TRAINING_PROFILE, 'nonsense is "not set"');
});

test('analysis prompt: a structured coaching request with the real figures, not a data dump', () => {
  const r = report({ huntResults: [hunt(), hunt({ completedAt: daysAgo(12) })], customResults: [custom()], timerResults: [timer()], stopwatchResults: [stopwatch()] });
  const prompt = P.buildTrainingAnalysisPrompt(r, A.EMPTY_TRAINING_PROFILE);
  for (const heading of ['## Your role', '## About me', '## How this data was recorded', '## Reporting period', '## 1. Training overview', '## 2. Frequency and consistency', '## 3. Exercise statistics', '## 4. Movement pattern distribution', '## 5. Equipment and loads', '## 6. Trends within the period', '## 7. Known data limitations', '## What I would like from you', '## Ground rules', '## Response format']) {
    assert.ok(prompt.includes(heading), heading);
  }
  assert.match(prompt, /strength and conditioning coach/);
  for (let task = 1; task <= 12; task += 1) assert.match(prompt, new RegExp(`^${task}\\. `, 'm'));
  assert.match(prompt, /Do not make medical diagnoses/);
  assert.match(prompt, /What the data clearly shows\*\*, \*\*What the data suggests\*\*, and \*\*What cannot be determined/);
  assert.match(prompt, /NOT equivalent training stimuli/);
  assert.match(prompt, /Workouts completed: 3 \(Hunts: 2, Custom Workouts: 1\)/);
  assert.match(prompt, /Excluded: 1 Stopwatch session/);
  assert.match(prompt, /\| Single Snatch → Single Thruster|\| Snatch → Thruster \|/);
  assert.match(prompt, /\| Snatch → Thruster \| Combo \| ballistic, squat, press \| 2 \| 100 \| 1,600 \|/);
  assert.match(prompt, /\| 16 kg \+ 20 kg \| 36 kg \| 2 \|/);
  assert.match(prompt, /Kettlebells I own: 16 kg, 20 kg, 24 kg/);
  assert.match(prompt, /Patterns with no recorded work in this period: .*Loaded carry/);
});

test('analysis: the modal copies to the clipboard only, and stores the profile on this device only', () => {
  const modal = read('components/chronicle/TrainingAnalysisModal.tsx');
  assert.match(modal, /Clipboard\.setStringAsync\(prompt\)/);
  assert.doesNotMatch(modal, /fetch\(|supabase|XMLHttpRequest/i);
  const storage = read('utils/trainingProfileStorage.ts');
  assert.match(storage, /AsyncStorage/);
  assert.doesNotMatch(storage, /enqueueRecord|getDatabase|supabase/i, 'never in SQLite or the sync outbox');
  for (const key of ['all', '12w', '30d']) assert.ok(A.ANALYSIS_PERIODS.some((period: any) => period.key === key));
  assert.match(read('screens/chronicle/ChronicleScreen.tsx'), /label="Analyze My Training"/);
});

// ── 3. The Duelist ──────────────────────────────────────────────────────

test('Duelist: exactly six numbered movements, Left and Right as separate entries', () => {
  const steps = duelist().exercises.map((exercise: any) => [label(exercise), exercise.targetReps]);
  assert.deepEqual(steps, [
    ['Double Snatch', 5],
    ['Double Thruster', 5],
    ['Double Swing', 5],
    ['Single Snatch → Single Thruster — Left Hand', 5],
    ['Single Snatch → Single Thruster — Right Hand', 5],
    ['Switching Swing ×5/hand', 10],
  ]);
  assert.ok(!steps.some(([name]: any) => /\/hand/.test(name) && /Snatch/.test(name)), 'the sequence is no longer one "/hand" entry');
  assert.equal(duelist().flexibleGearCount, undefined, 'two kettlebells only since the Complex Corrections milestone');
});

test('Duelist: damage per round and the battle plan are unchanged (16 split 8 + 8)', () => {
  const current = duelist();
  const previous = { ...current, exercises: current.structureRevision.previousExercises, structureRevision: undefined };
  const config = contentEngine.getMonster('chimera').battle;
  const sum = (w: any) => getWorkoutRoundExercises(w, 1).reduce((total: number, e: any) => total + e.damageCoefficient, 0);
  assert.equal(sum(current), sum(previous));
  assert.equal(rawRoundDamage(current, config, 1, 1), rawRoundDamage(previous, config, 1, 1));
  assert.deepEqual(getBattlePlan(current, config), getBattlePlan(previous, config));
});

test('Duelist: both sides count in statistics, old results keep the structure they were performed with', () => {
  const now = R.getResultExerciseBreakdown(hunt(), getWorkout, byId);
  assert.equal(now.find((e: any) => e.exerciseId === 'snatch-thruster').totalReps, 50);
  const before = hunt({ completedAt: '2026-12-01T09:00:00.000Z' });
  const old = R.getResultExerciseBreakdown(before, getWorkout, byId);
  assert.equal(old.find((e: any) => byName(e.name)?.id === 'snatch-thruster').totalReps, 25, 'history is read exactly as before');
  assert.equal(old.reduce((s: number, e: any) => s + e.totalReps, 0), 150);
  assert.equal(now.reduce((s: number, e: any) => s + e.totalReps, 0), 175, 'only the new Left/Right steps add the right side, nothing doubles');
});

test('Duelist: a one-bell hunt from when it was flexible keeps both single-side steps and swaps only the double-bell ones', () => {
  assert.equal(E.applyGearVariants(duelist(), 1), duelist(), 'no one-bell option for a new hunt');
  const single = E.applyGearVariants(duelist(), 1, daysAgo(18));
  assert.deepEqual(single.exercises.map(label), [
    'Snatch', 'Single Thruster', 'Swing',
    'Single Snatch → Single Thruster — Left Hand', 'Single Snatch → Single Thruster — Right Hand', 'Switching Swing ×5/hand',
  ]);
});

test('Duelist: Custom Hunt shows each side as its own row, and saved settings from before translate to the new steps', () => {
  const model = M.getCustomHuntModel(duelist());
  assert.equal(model.kind, 'template');
  assert.deepEqual(model.rows.map((r: any) => [r.name, r.steps.length]), [
    ['Double Snatch', 1], ['Double Thruster', 1], ['Double Swing', 1],
    ['Single Snatch → Single Thruster — Left Hand', 1], ['Single Snatch → Single Thruster — Right Hand', 1], ['Switching Swing ×5/hand', 1],
  ]);
  const v = { [M.CONFIG_VERSION_KEY]: M.CONFIG_VERSION };
  // A preset saved before: step.3 was the combined ×5/hand step, step.4 the Switching Swing.
  const upgraded = M.upgradeCustomHuntConfig(duelist(), { ...v, 'step.3': 7, 'step.4': 12 });
  assert.deepEqual(upgraded, { ...v, 'step.3': 7, 'step.4': 7, 'step.5': 12, [M.STRUCTURE_VERSION_KEY]: 2 });
  assert.equal(M.upgradeCustomHuntConfig(duelist(), upgraded), upgraded, 'already current: untouched');
  const built = C.buildCustomWorkout(duelist(), 0, { ...v, 'step.3': 7, 'step.4': 12 });
  assert.deepEqual(built.exercises.map((e: any) => e.targetReps), [5, 5, 5, 7, 7, 12]);
  const fresh = M.markCustomHuntConfig(duelist(), { 'step.4': 9 });
  assert.deepEqual(C.buildCustomWorkout(duelist(), 0, fresh).exercises.map((e: any) => e.targetReps), [5, 5, 5, 5, 9, 10], 'a new config is read as-is');
  assert.ok(M.isCanonicalConfig(duelist(), null, M.markCustomHuntConfig(duelist(), {})), 'markers are not changes');
  // Legacy id-keyed overrides move to both sides.
  assert.deepEqual(M.upgradeCustomHuntConfig(duelist(), { 'chimera-snatch-thruster': 6 }), { 'chimera-snatch-thruster-left': 6, 'chimera-snatch-thruster-right': 6 });
  // A Custom Hunt result from before the change still reads with its own steps.
  const oldCustom = hunt({ completedAt: '2026-12-01T09:00:00.000Z', isCustomHunt: true, repsOverridesUsed: { ...v, 'step.4': 12 } });
  const oldBreakdown = R.getResultExerciseBreakdown(oldCustom, getWorkout, byId);
  assert.equal(oldBreakdown.find((e: any) => e.exerciseId === 'switching-swing' || e.name === 'Switching Swing').totalReps, 60);
  assert.equal(M.upgradeCustomHuntConfig(contentEngine.getWorkout('atlas-chain'), { ...v, 'step.3': 1 })['step.3'], 1, 'other workouts are never touched');
});

test('Duelist: Hunt Overview marks new configs with the step-list version and translates loaded ones', () => {
  const source = read('screens/hunt/HuntOverviewScreen.tsx');
  assert.match(source, /markCustomHuntConfig\(workout, modelConfig\)/);
  assert.match(source, /upgradeCustomHuntConfig\(workout, preset\.repsOverrides!\)/);
  assert.match(source, /upgradeCustomHuntConfig\(workout, lockedConfig\.repsOverrides!\)/);
});

// ── 4. Arrows for sequential combinations ───────────────────────────────

test('arrows: only spaced slashes become arrows; ordinary names, "&", "+" and "/hand" are untouched', () => {
  assert.equal(N.formatExerciseName('Clean / Squat'), 'Clean → Squat');
  assert.equal(N.formatExerciseName('Row / Clean / Thruster'), 'Row → Clean → Thruster');
  assert.equal(N.formatExerciseName('Single Dead Clean / Push (Chain 1/2)'), 'Single Dead Clean → Push (Chain 1/2)');
  for (const name of ['Clean & Press', 'Plank + KB Pull Through', 'Switching Swing ×5/hand', 'Double Snatch', 'Swing']) {
    assert.equal(N.formatExerciseName(name), name);
  }
});

test('arrows: every library name and every workout step label reads with arrows; ids are unchanged', () => {
  const library = contentEngine.getExerciseLibrary();
  assert.ok(library.every((entry: any) => !/\s\/\s/.test(entry.name)));
  assert.equal(byId('snatch-press').name, 'Snatch → Press');
  assert.equal(byId('clean-squat').name, 'Clean → Squat');
  assert.equal(byId('snatch-clean-jerk').name, 'Snatch → Clean → Jerk');
  assert.equal(byId('clean-press').name, 'Clean & Press');
  for (const workout of contentEngine.getAllWorkouts()) {
    const steps = [...workout.exercises, ...(workout.sections ?? []).flatMap((section: any) => section.exercises)];
    for (const step of steps) {
      assert.ok(!/\s\/\s/.test(label(step)), `${workout.id}: ${label(step)}`);
      if (step.singleBellVariant) assert.ok(!/\s\/\s/.test(step.singleBellVariant.displayName ?? step.singleBellVariant.name));
    }
  }
  const rowStep = contentEngine.getAllWorkouts().flatMap((w: any) => [...w.exercises, ...(w.sections ?? []).flatMap((s: any) => s.exercises)]).find((e: any) => e.name === 'Row / Clean / Thruster');
  assert.ok(rowStep, 'the step name (content lookup key) is kept');
  assert.equal(rowStep.displayName, 'Row → Clean → Thruster');
});

test('arrows: lookups find an entry by its authored or its displayed name, and old snapshots display with arrows', () => {
  assert.equal(byName('Snatch / Thruster')?.id, 'snatch-thruster');
  assert.equal(byName('Snatch → Thruster')?.id, 'snatch-thruster');
  assert.deepEqual(
    contentEngine.getWorkoutsContainingExercise('Snatch / Thruster').map((w: any) => w.id),
    contentEngine.getWorkoutsContainingExercise('Snatch → Thruster').map((w: any) => w.id)
  );
  assert.ok(contentEngine.getWorkoutsContainingExercise('Snatch → Thruster').some((w: any) => w.id === 'endless-grind'));
  const movements = W.getCustomResultMovements(custom({ exerciseBreakdown: [{ name: 'Unknown / Thing', totalReps: 5 }] }), byId, byName);
  assert.equal(movements[0].name, 'Unknown → Thing');
  const snapshot = W.getCustomResultMovements(custom({ exerciseBreakdown: [{ name: 'Clean / Squat', totalReps: 5 }] }), byId, byName);
  assert.equal(snapshot[0].exerciseId, 'clean-squat', 'a snapshot from before still resolves to its library entry');
});

// ── 5. Exercise Library 1KB / 2KB ───────────────────────────────────────

test('library: filter order is ALL, 1KB, 2KB, BALLISTIC, then the remaining categories', () => {
  assert.deepEqual([...L.LIBRARY_FILTERS], ['All', '1KB', '2KB', 'Ballistic', 'Grind', 'Carry', 'Combo']);
  assert.match(read('screens/hunt/ExerciseLibraryScreen.tsx'), /LIBRARY_FILTERS\.map/);
});

test('library: every entry has explicit equipment metadata that agrees with every workout step using it', () => {
  const library = contentEngine.getExerciseLibrary();
  const raw = JSON.parse(readFileSync(fileURLToPath(new URL('../../../content/exercises/library.json', import.meta.url).href), 'utf8'));
  assert.ok(raw.every((entry: any) => Array.isArray(entry.kettlebells) && Array.isArray(entry.patterns) && entry.patterns.length > 0), 'authored, not defaulted');
  const problems: string[] = [];
  for (const workout of contentEngine.getAllWorkouts()) {
    const steps = [...workout.exercises, ...(workout.sections ?? []).flatMap((section: any) => section.exercises)];
    for (const step of steps) {
      const gear = step.usesGearCount ?? workout.gearCount;
      const check = (id: string | undefined, count: number) => {
        const entry = id ? byId(id) : undefined;
        if (entry && count !== 0 && !entry.kettlebells.includes(count)) problems.push(`${workout.id}/${step.id}: ${entry.id} with ${count}`);
      };
      if (step.components) step.components.forEach((c: any) => check(c.libraryExerciseId, c.usesGearCount ?? gear));
      else check(step.libraryExerciseId ?? byName(step.name)?.id, gear);
      if (step.singleBellVariant) check(step.singleBellVariant.libraryExerciseId, 1);
    }
  }
  assert.deepEqual(problems, []);
  assert.equal(library.length, raw.length);
});

test('library: 1KB and 2KB filters, combined with search and without duplicates', () => {
  const all = contentEngine.getExerciseLibrary();
  const one = L.filterLibrary(all, '1KB', '');
  const two = L.filterLibrary(all, '2KB', '');
  assert.ok(one.some((e: any) => e.id === 'snatch') && !one.some((e: any) => e.id === 'double-snatch'));
  assert.ok(two.some((e: any) => e.id === 'double-snatch') && !two.some((e: any) => e.id === 'snatch'));
  assert.ok(one.some((e: any) => e.id === 'farmer-carry') && two.some((e: any) => e.id === 'farmer-carry'), 'either-way movements appear under both');
  assert.ok(!one.some((e: any) => e.id === 'burpee') && !two.some((e: any) => e.id === 'burpee'), 'bodyweight appears under neither');
  assert.equal(L.filterLibrary(all, 'All', '').length, all.length);
  assert.equal(L.filterLibrary([...all, all[0]], 'All', '').length, all.length, 'no duplicates');
  const search = L.filterLibrary(all, '2KB', 'snatch');
  assert.ok(search.length > 0 && search.every((e: any) => e.kettlebells.includes(2) && e.name.toLowerCase().includes('snatch')));
  assert.deepEqual(L.filterLibrary(all, '1KB', 'snatch / press').map((e: any) => e.id), ['snatch-press'], 'old-style search text still finds arrow names');
  assert.ok(L.filterLibrary(all, 'Ballistic', '').every((e: any) => e.category === 'Ballistic'), 'categories work as before');
});
