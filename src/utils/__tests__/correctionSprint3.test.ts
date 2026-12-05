import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Correction Sprint 3 — one workout presentation for every complex, the
 * 1KB / 2KB equipment rule, the Stopwatch clock (countdown + SKIP), the
 * Timer's confirmations, and Custom Workouts in statistics. Real content
 * through the Content Engine; pure functions and source checks only.
 */
const { contentEngine } = await import(new URL('../../../engines/content/index.ts', import.meta.url).href);
const B = await import(new URL('../workoutBlocks.ts', import.meta.url).href);
const E = await import(new URL('../equipmentRules.ts', import.meta.url).href);
const S = await import(new URL('../stopwatchClock.ts', import.meta.url).href);
const W = await import(new URL('../customWorkoutStats.ts', import.meta.url).href);
const { getCustomHuntModel } = await import(new URL('../customHuntModel.ts', import.meta.url).href);
const { groupWorkoutPresentation } = await import(new URL('../workoutPresentation.ts', import.meta.url).href);
const { buildCustomWorkoutResultSnapshot, customWorkoutToWorkout } = await import(new URL('../customWorkoutSession.ts', import.meta.url).href);

contentEngine.load();
const SRC = fileURLToPath(new URL('../../', import.meta.url).href);
const byId = (id: string) => contentEngine.getExerciseLibraryEntry(id);
const byName = (name: string) => contentEngine.getExerciseLibraryEntryByName(name);
const workoutOf = (monsterId: string) => {
  const monster = contentEngine.getMonster(monsterId)!;
  return contentEngine.getWorkout(monster.hunts.find((hunt: any) => hunt.workoutId)!.workoutId)!;
};

// ── Equipment: only 1KB or 2KB ──────────────────────────────────────────

const EQUIPMENT: Record<string, 'fixed-1' | 'fixed-2' | 'flexible'> = {
  agony: 'fixed-1', // The Fallen
  fluid: 'fixed-1', // The Unbroken
  moloch: 'fixed-1', // The Risen
  crooked: 'fixed-1', // The Crooked
  aether: 'fixed-1', // The Wraith
  minotaur: 'fixed-2',
  leviathan: 'fixed-2',
  hydra: 'fixed-2',
  mammoth: 'fixed-2',
  arachne: 'fixed-2',
  basilisk: 'fixed-2',
  atlas: 'fixed-2', // The Sovereign
  judge: 'fixed-2',
  ifrit: 'fixed-2', // The Colossus
  ambidexter: 'fixed-2', // The Two-Faced
  rite: 'fixed-2',
  ares: 'fixed-2', // The Breaking
  descent: 'fixed-2',
  ravager: 'fixed-2',
  behemoth: 'fixed-2',
  chimera: 'fixed-2', // The Duelist — two-bell only since the Complex Corrections milestone
};

test('every listed monster has exactly the requested 1KB / 2KB / either rule', () => {
  for (const [monsterId, expected] of Object.entries(EQUIPMENT)) {
    const rule = E.getMonsterEquipmentRule(contentEngine.getMonster(monsterId)!, (id: string) => contentEngine.getWorkout(id));
    const actual = rule.kind === 'flexible' ? 'flexible' : `fixed-${rule.gearCount}`;
    assert.equal(actual, expected, monsterId);
  }
});

test('every monster in a campaign is covered by the requested assignments', () => {
  const inCampaigns = contentEngine.getAllCampaigns().flatMap((campaign: any) => campaign.monsterIds ?? campaign.monsters ?? []);
  assert.ok(inCampaigns.length >= 21);
  for (const id of inCampaigns) assert.ok(id in EQUIPMENT, `${id} has no assignment`);
});

test('the player-facing equipment label is only ever 1KB, 2KB, or "1KB / 2KB" for a free choice', async () => {
  const source = readFileSync(join(SRC, 'components/monster/EquipmentIcon.tsx'), 'utf8');
  assert.match(source, /'1KB \/ 2KB' : rule\.gearCount === 2 \? '2KB' : '1KB'/);
  assert.doesNotMatch(source, /'1 or 2'|'2 KB'|'1 KB'/);
});

test('a one-bell hunt from when Behemoth / The Duelist were flexible reads with its one-bell movements; two bells keeps the authored ones', () => {
  for (const monsterId of ['behemoth', 'chimera']) {
    const workout = workoutOf(monsterId);
    const two = E.applyGearVariants(workout, 2);
    // Two-bell only now (Complex Corrections milestone): a new hunt never swaps.
    assert.equal(E.applyGearVariants(workout, 1), workout, `${monsterId}: no one-bell option any more`);
    const one = E.applyGearVariants(workout, 1, '2026-11-20T09:00:00.000Z');
    assert.equal(two, workout, `${monsterId}: two bells is the authored workout`);
    const steps = (w: any) => [...w.exercises, ...(w.sections ?? []).flatMap((section: any) => section.exercises)];
    const names = (w: any) => steps(w).map((exercise: any) => exercise.name).join('|');
    assert.notEqual(names(one), names(two), `${monsterId}: one bell changes movements`);
    // Reps, rounds and rest are never changed by the bell count.
    assert.deepEqual(steps(one).map((exercise: any) => exercise.targetReps), steps(workout).map((exercise: any) => exercise.targetReps));
    assert.equal(one.rounds, workout.rounds);
    assert.equal(one.restSeconds, workout.restSeconds);
  }
});

test('no player-facing finisher scheme still carries a TBD placeholder', () => {
  for (const monster of contentEngine.getAllMonsters()) {
    for (const hunt of monster.hunts) {
      const workout = hunt.workoutId ? contentEngine.getWorkout(hunt.workoutId) : undefined;
      if (workout) assert.doesNotMatch(workout.finisher.scheme, /TBD/i, workout.id);
    }
  }
});

// ── One presentation, The Sovereign's ───────────────────────────────────

test('every campaign monster gets a Sovereign-style presentation: phases, an authored chain, or blocks', () => {
  for (const monsterId of Object.keys(EQUIPMENT)) {
    const workout = workoutOf(monsterId);
    const phased = getCustomHuntModel(workout).kind === 'phased';
    const chain = groupWorkoutPresentation(workout).length > 0;
    const blocks = B.getWorkoutBlocks(workout);
    assert.ok(phased || chain || blocks.length > 0, monsterId);
    // Blocks are display only: every authored step is shown (once per
    // block), nothing invented.
    const shown = blocks.flatMap((block: any) => block.rows.map((row: any) => row.exercise));
    for (const exercise of shown) {
      const authored = [...workout.exercises, ...(workout.sections ?? []).flatMap((section: any) => section.exercises)];
      assert.ok(authored.includes(exercise), `${monsterId}: ${exercise.id} is authored`);
    }
  }
});

test('blocks: Hydra is one circuit of five movements, five rounds, with ×reps targets', () => {
  const [block] = B.getWorkoutBlocks(workoutOf('hydra'));
  assert.equal(block.title, 'Circuit');
  assert.equal(block.meta, '5 rounds');
  assert.deepEqual(block.rows.map((row: any) => row.target), ['×5', '×10', '×5', '×10', '×5']);
});

test('blocks: Minotaur reads as one ladder that climbs and turns back', () => {
  const blocks = B.getWorkoutBlocks(workoutOf('minotaur'));
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].title, 'Ladder');
  assert.equal(blocks[0].meta, '19 rungs');
  assert.deepEqual(blocks[0].rows.map((row: any) => row.target), ['1 → 10 → 1', '1 → 10 → 1']);
});

test('blocks: The Descent shows each movement\'s own direction', () => {
  const [block] = B.getWorkoutBlocks(workoutOf('descent'));
  assert.deepEqual(block.rows.map((row: any) => row.target), ['1 → 10', '10 → 1']);
});

test('blocks: The Fallen reads as rounds each side; The Breaking as an EMOM; Behemoth as its three phases', () => {
  const fallen = B.getWorkoutBlocks(workoutOf('agony'));
  assert.equal(fallen.length, 1);
  assert.equal(fallen[0].meta, '5 rounds each side');
  const breaking = B.getWorkoutBlocks(workoutOf('ares'));
  assert.equal(breaking[0].title, 'EMOM');
  assert.equal(breaking[0].meta, 'every 0:30 · 15 rounds');
  const behemoth = B.getWorkoutBlocks(workoutOf('behemoth'));
  assert.equal(behemoth.length, 3);
  assert.deepEqual(behemoth.map((block: any) => block.title), workoutOf('behemoth').sections!.map((section: any) => section.label));
});

test('blocks: The Ravager keeps its repeated Long Cycle in authored order', () => {
  const [block] = B.getWorkoutBlocks(workoutOf('ravager'));
  assert.equal(block.meta, '5 sets');
  assert.equal(block.rows.length, 6);
  assert.equal(block.rows.filter((row: any) => row.name === 'Long Cycle').length, 3);
});

test('formatRepsProgression covers steady, climbing and turning ladders', () => {
  assert.equal(B.formatRepsProgression([8, 8, 8]), '×8');
  assert.equal(B.formatRepsProgression([1, 2, 3]), '1 → 3');
  assert.equal(B.formatRepsProgression([10, 9, 8]), '10 → 8');
  assert.equal(B.formatRepsProgression([1, 5, 10, 5, 1]), '1 → 10 → 1');
});

test('The Sovereign\'s own presentation is untouched: PhaseSummary draws through the shared StructureBlock', () => {
  const source = readFileSync(join(SRC, 'components/workout/PhaseSummary.tsx'), 'utf8');
  assert.match(source, /<StructureBlock/);
  const sovereign = getCustomHuntModel(workoutOf('atlas'));
  assert.equal(sovereign.kind, 'phased');
});

// ── Stopwatch: 10-second countdown, SKIP, no double start ───────────────

test('START begins a 10-second countdown, and the stopwatch starts exactly when it ends', () => {
  const t0 = 1_000_000;
  let clock = S.startCountdown(S.IDLE_CLOCK, t0);
  assert.equal(clock.phase, 'countdown');
  assert.equal(S.countdownRemainingSeconds(clock, t0), 10);
  assert.equal(S.countdownRemainingSeconds(clock, t0 + 9_001), 1);
  assert.equal(S.advanceClock(clock, t0 + 9_999).phase, 'countdown');
  // A late tick (12.4 s) still starts the clock at 10 s: the countdown is
  // never counted, and the 2.4 s since are.
  clock = S.advanceClock(clock, t0 + 12_400);
  assert.equal(clock.phase, 'running');
  assert.equal(S.elapsedSeconds(clock, t0 + 12_400), 2);
  assert.equal(S.elapsedSeconds(clock, t0 + 70_000), 60);
});

test('SKIP starts the stopwatch immediately at zero', () => {
  const t0 = 5_000;
  const counting = S.startCountdown(S.IDLE_CLOCK, t0);
  const running = S.skipCountdown(counting, t0 + 3_000);
  assert.equal(running.phase, 'running');
  assert.equal(S.elapsedMs(running, t0 + 3_000), 0);
  assert.equal(S.elapsedSeconds(running, t0 + 8_000), 5);
});

test('nothing starts twice: START during a countdown, SKIP after it ended, or a late tick are no-ops', () => {
  const t0 = 0;
  const counting = S.startCountdown(S.IDLE_CLOCK, t0);
  assert.equal(S.startCountdown(counting, t0 + 4_000), counting, 'second START keeps the first countdown');
  const running = S.advanceClock(counting, t0 + 10_000);
  assert.equal(S.skipCountdown(running, t0 + 11_000), running, 'SKIP after zero does nothing');
  assert.equal(S.advanceClock(running, t0 + 12_000), running, 'a later tick does not restart');
  assert.equal(S.startCountdown(running, t0 + 13_000), running, 'START while running does nothing');
});

test('leaving the screen during the countdown cancels it; a running stopwatch is left alone', () => {
  const counting = S.startCountdown(S.IDLE_CLOCK, 0);
  assert.deepEqual(S.cancelCountdown(counting), S.IDLE_CLOCK);
  const running = S.skipCountdown(counting, 1_000);
  assert.equal(S.cancelCountdown(running), running);
});

test('pause, resume and finish keep the exact elapsed time', () => {
  let clock = S.skipCountdown(S.startCountdown(S.IDLE_CLOCK, 0), 0);
  clock = S.pauseClock(clock, 30_000);
  assert.equal(S.elapsedSeconds(clock, 90_000), 30, 'paused time does not count');
  clock = S.resumeClock(clock, 90_000);
  clock = S.finishClock(clock, 105_500);
  assert.equal(clock.phase, 'reviewing');
  assert.equal(S.elapsedSeconds(clock, 999_999), 45);
});

test('the Stopwatch screen uses the clock, a 10-second countdown, SKIP, and cancels on blur', () => {
  const source = readFileSync(join(SRC, 'screens/timer/StopwatchScreen.tsx'), 'utf8');
  assert.equal(S.STOPWATCH_COUNTDOWN_SECONDS, 10);
  assert.match(source, /skipCountdown\(current, at\)/);
  assert.match(source, /label="Skip"/);
  assert.match(source, /useFocusEffect\(\s*useCallback\(\(\) => \(\) => update\(\(current\) => cancelCountdown\(current\)\)/);
  assert.doesNotMatch(source, /useIntervalClock/);
});

// ── Timer confirmations (QUIT, End, Reset, Discard, Delete) ─────────────

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? (name === '__tests__' ? [] : filesUnder(path)) : [path];
  });
}

test('no screen relies on Alert.alert — it is an empty function on the web build (the QUIT bug)', () => {
  const offenders = filesUnder(join(SRC, 'screens'))
    .filter((path) => /\.tsx?$/.test(path))
    .filter((path) => /Alert\.alert\(/.test(readFileSync(path, 'utf8')));
  assert.deepEqual(offenders, []);
});

test('custom workout QUIT confirms in-app, and a quit run can never be saved', () => {
  const source = readFileSync(join(SRC, 'screens/timer/CustomWorkoutSessionScreen.tsx'), 'utf8');
  assert.match(source, /<ConfirmDialog/);
  assert.match(source, /if \(!customWorkout \|\| !workout \|\| hasQuit\.current \|\| hasSaved\.current\) return;/);
  assert.match(source, /hasQuit\.current = true;/);
  // Quit stays reachable during the pre-round countdown.
  assert.match(source, /<Button label="Quit" variant="destructive" onPress=\{requestQuit\} \/>/);
});

test('timer End confirms in-app and saves nothing', () => {
  const source = readFileSync(join(SRC, 'screens/timer/TimerRunScreen.tsx'), 'utf8');
  assert.match(source, /<ConfirmDialog/);
  const confirm = source.slice(source.indexOf('<ConfirmDialog'));
  assert.doesNotMatch(confirm.slice(0, confirm.indexOf('/>')), /onSave/);
});

// ── Custom Workouts in statistics ───────────────────────────────────────

function customResult(overrides: Record<string, unknown>): any {
  return {
    id: 'r1',
    customWorkoutId: 'cw',
    completedAt: '2026-11-14T08:00:00.000Z',
    elapsedSeconds: 600,
    weightKg: 16,
    weightBKg: 18,
    gearCount: 2,
    workoutName: 'Mine',
    rounds: 5,
    restSeconds: 60,
    totalReps: 50,
    exerciseBreakdown: [{ name: 'Swing', totalReps: 50 }],
    ...overrides,
  };
}

test('a completed run snapshots Library ids and real volume (both bells, independently weighted)', () => {
  const custom = {
    id: 'cw-1',
    name: 'Bells',
    exercises: [
      { exerciseId: 'double-clean', reps: 5, order: 0 },
      { exerciseId: 'double-press', reps: 3, order: 1 },
    ],
    weightKg: 16,
    weightBKg: 20,
    gearCount: 2 as const,
    rounds: 4,
    restSeconds: 60,
    createdAt: '',
    updatedAt: '',
  };
  const snapshot = buildCustomWorkoutResultSnapshot(custom, 720);
  assert.equal(snapshot.totalReps, 32);
  assert.deepEqual(snapshot.exerciseBreakdown, [
    { name: 'Double Clean', totalReps: 20, exerciseId: 'double-clean', volumeKg: 20 * 36 },
    { name: 'Double Press', totalReps: 12, exerciseId: 'double-press', volumeKg: 12 * 36 },
  ]);
  // The session itself is unchanged: same movements, reps and rounds.
  const workout = customWorkoutToWorkout(custom);
  assert.deepEqual(workout.exercises.map((exercise: any) => [exercise.name, exercise.targetReps]), [['Double Clean', 5], ['Double Press', 3]]);
  assert.equal(workout.rounds, 4);
});

test('an old breakdown (names and reps only) is read with the result\'s own load, never rewritten', () => {
  const old = customResult({});
  const movements = W.getCustomResultMovements(old, byId, byName);
  assert.deepEqual(movements, [{ exerciseId: 'swing', name: 'Swing', totalReps: 50, volumeKg: 50 * 34 }]);
  assert.deepEqual(old.exerciseBreakdown, [{ name: 'Swing', totalReps: 50 }]);
  // One bell: one bell's load.
  assert.equal(W.getCustomResultMovements(customResult({ gearCount: 1, weightBKg: null }), byId, byName)[0].volumeKg, 50 * 16);
  // Before migration12 (no breakdown): a session, no invented reps or volume.
  const bare = W.getCustomWorkoutTotals([customResult({ exerciseBreakdown: null, totalReps: null })], byId, byName);
  assert.deepEqual(bare, { sessions: 1, totalMinutes: 10, totalReps: 0, totalVolumeKg: 0 });
});

test('custom runs join the Hunt exercise records by Library id without changing the Hunt figures', () => {
  const huntStats = [
    { exerciseId: 'swing', exerciseName: 'Swing', totalReps: 100, totalVolumeKg: 1600, totalSessions: 2, lastPerformedAt: '2026-11-01T00:00:00.000Z', totalDistanceFt: 0, totalSteps: 0 },
  ];
  const merged = W.mergeCustomWorkoutExerciseStats(
    huntStats,
    [
      customResult({ id: 'a' }),
      customResult({ id: 'b', exerciseBreakdown: [{ name: 'Double Clean', totalReps: 20, exerciseId: 'double-clean', volumeKg: 640 }] }),
    ],
    byId,
    byName
  );
  const swing = merged.find((stat: any) => stat.exerciseId === 'swing');
  assert.deepEqual(
    { reps: swing.totalReps, volume: swing.totalVolumeKg, sessions: swing.totalSessions },
    { reps: 150, volume: 1600 + 50 * 34, sessions: 3 }
  );
  assert.equal(merged.find((stat: any) => stat.exerciseId === 'double-clean').totalVolumeKg, 640);
  assert.equal(huntStats[0].totalReps, 100, 'the Hunt stats passed in are not modified');
  // No custom runs: the Hunt records come back exactly as they were.
  assert.deepEqual(W.mergeCustomWorkoutExerciseStats(huntStats, [], byId, byName), huntStats);
});

test('week and month windows pick only that period\'s runs', () => {
  const now = new Date('2026-11-15T12:00:00');
  const runs = [
    customResult({ id: 'sun', completedAt: new Date('2026-11-15T07:00:00').toISOString() }),
    customResult({ id: 'lastweek', completedAt: new Date('2026-11-14T07:00:00').toISOString() }),
    customResult({ id: 'october', completedAt: new Date('2026-10-30T07:00:00').toISOString() }),
  ];
  assert.deepEqual(W.customResultsThisWeek(runs, now).map((run: any) => run.id), ['sun']);
  assert.deepEqual(W.customResultsThisMonth(runs, now).map((run: any) => run.id), ['sun', 'lastweek']);
});

// ── Sprint 3 product decisions ──────────────────────────────────────────

const { getTrainingCalendar } = await import(new URL('../chronicleSummary.ts', import.meta.url).href);

test('Training Calendar: a completed Hunt and a completed Custom Workout each mark their day, once', () => {
  const now = new Date('2026-11-20T12:00:00');
  const at = (day: number, hour: number) => new Date(2026, 10, day, hour).toISOString();
  const hunts = [{ completedAt: at(3, 7) }, { completedAt: at(3, 18) }] as any[];
  const custom = [at(3, 9), at(10, 7), at(10, 19), new Date(2026, 9, 31, 12).toISOString()];
  const trained = getTrainingCalendar(hunts, now, custom).filter((day: any) => day.trained).map((day: any) => day.date);
  assert.deepEqual(trained, [3, 10], 'Hunt day, Custom-only day; duplicates and other months ignored');
  // Without Custom Workouts it is the Hunt-only calendar it always was.
  assert.deepEqual(getTrainingCalendar(hunts, now).filter((day: any) => day.trained).map((day: any) => day.date), [3]);
});

test('the Journal calendar is fed completed Custom Workouts; the Hunt Streak is the stored Hunt-only figure', () => {
  const source = readFileSync(join(SRC, 'screens/chronicle/ChronicleScreen.tsx'), 'utf8');
  assert.match(source, /getTrainingCalendar\(\s*allResults,\s*new Date\(\),\s*customWorkoutResults\.map\(\(result\) => result\.completedAt\)\s*\)/);
  assert.match(source, /Hunt Streak<\/Text>\s*<Text style=\{styles\.statValue\}>\{formatCount\(chronicle\?\.currentStreakDays \?\? 0, 'day'\)\}/);
});

test('Interval Timers: totals are sessions and time only — no reps, weight or volume', () => {
  const totals = W.getIntervalTimerTotals([{ totalDurationSeconds: 600 }, { totalDurationSeconds: 90 }]);
  assert.deepEqual(totals, { sessions: 2, totalMinutes: 11.5 });
  assert.deepEqual(Object.keys(totals).sort(), ['sessions', 'totalMinutes']);
});

test('Interval Timer: only a finished timer saves; End / Back saves nothing', () => {
  const source = readFileSync(join(SRC, 'screens/timer/TimerRunScreen.tsx'), 'utf8');
  assert.match(source, /if \(isSaving \|\| !session\.isComplete\) return;/);
  // onSave is reached only from handleFinish, which is only offered once complete.
  assert.equal(source.match(/onSave\(/g)?.length, 1);
  assert.match(source, /\{session\.isComplete \? \(\s*<Button\s*label=\{isSaving \? 'Saving…' : 'Finish'\}/);
});

test('the Stopwatch never creates a training session by itself, and is not training time', () => {
  const source = readFileSync(join(SRC, 'screens/timer/StopwatchScreen.tsx'), 'utf8');
  // Saved only from the explicit "Save Session" button, never on finish or a tick.
  assert.equal(source.match(/saveStopwatchResult\(/g)?.length, 1);
  assert.match(source, /label=\{isSaving \? 'Saving…' : 'Save Session'\} onPress=\{save\}/);
  const hunter = readFileSync(join(SRC, 'screens/hunter/HunterScreen.tsx'), 'utf8');
  assert.doesNotMatch(hunter, /Stopwatch/);
  const chronicle = readFileSync(join(SRC, 'screens/chronicle/ChronicleScreen.tsx'), 'utf8');
  const totalLine = chronicle.slice(chronicle.indexOf('const totalTrainingMinutes'), chronicle.indexOf(');', chronicle.indexOf('const totalTrainingMinutes')));
  assert.doesNotMatch(totalLine, /stopwatch/i);
});

test('the template delete dialog says completed history stays', () => {
  const source = readFileSync(join(SRC, 'screens/timer/TimerHomeScreen.tsx'), 'utf8');
  assert.match(source, /Workouts you already completed stay in your Journal and statistics\./);
});
