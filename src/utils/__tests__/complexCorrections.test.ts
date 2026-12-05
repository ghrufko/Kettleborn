import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Complex Corrections + Full Training Statistics Audit.
 *
 * Every expected value here is computed independently — from the raw
 * content JSON with the tracking rules written out by hand below — and
 * compared EXACTLY with what the app's own pipeline produces from a saved
 * result (getResultExerciseBreakdown → Exercise Records, sessionRecords →
 * export / left-right). Nothing is checked for merely being non-zero.
 */
const { contentEngine } = await import(new URL('../../../engines/content/index.ts', import.meta.url).href);
const R = await import(new URL('../resultWorkout.ts', import.meta.url).href);
const SR = await import(new URL('../sessionRecords.ts', import.meta.url).href);
const M = await import(new URL('../customHuntModel.ts', import.meta.url).href);
const C = await import(new URL('../customWorkoutStructure.ts', import.meta.url).href);
const E = await import(new URL('../equipmentRules.ts', import.meta.url).href);
const T = await import(new URL('../roundTiming.ts', import.meta.url).href);
const P = await import(new URL('../workoutPresentation.ts', import.meta.url).href);
const X = await import(new URL('../trainingExport.ts', import.meta.url).href);
const A = await import(new URL('../trainingAnalysis.ts', import.meta.url).href);
const { getRoundCompletionOutcome } = await import(new URL('../../../engines/session/useWorkoutSession.ts', import.meta.url).href);
const { makeReducer, createInitialState } = await import(new URL('../../../engines/battle/useBattleEngine.ts', import.meta.url).href);
const { PORTRAIT_FRAMING, getPortraitFramingLayout } = await import(new URL('../../constants/portraitFraming.ts', import.meta.url).href);

contentEngine.load();
const getWorkout = (id: string) => contentEngine.getWorkout(id);
const byId = (id: string) => contentEngine.getExerciseLibraryEntry(id);
const byName = (name: string) => contentEngine.getExerciseLibraryEntryByName(name);
const SRC = fileURLToPath(new URL('../../', import.meta.url).href);
const RAW_WORKOUTS = JSON.parse(readFileSync(fileURLToPath(new URL('../../../content/workouts/workout.json', import.meta.url).href), 'utf8'));
const RAW_LIBRARY = JSON.parse(readFileSync(fileURLToPath(new URL('../../../content/exercises/library.json', import.meta.url).href), 'utf8'));
const label = (e: any) => e.displayName ?? e.name;

/** The milestone's change time (every revision in content uses it). */
const SINCE = RAW_WORKOUTS['the-twisted'].repeatOnOtherArm.since as string;
const AFTER = new Date(new Date(SINCE).getTime() + 86400000).toISOString();
const BEFORE = new Date(new Date(SINCE).getTime() - 86400000).toISOString();

let seq = 0;
function result(workoutId: string, overrides: Record<string, unknown> = {}): any {
  const monster = contentEngine.getAllMonsters().find((m: any) => m.hunts.some((h: any) => h.workoutId === workoutId));
  const w = getWorkout(workoutId);
  seq += 1;
  return {
    id: `cc-${seq}`, uuid: `00000000-0000-4000-9500-${String(seq).padStart(12, '0')}`, userId: 'local-hunter',
    workoutId, monsterId: monster.id, huntId: monster.hunts[0].id, completedAt: AFTER,
    timeMinutes: 15, timeSeconds: 0, weightValueA: 16, weightValueB: w.gearCount === 2 ? 20 : null, weightUnit: 'kg', notes: null,
    xpAwarded: 100, difficulty: 3, appVersion: '0.1.0', rungLaps: null, rpe: null, isCustomHunt: false,
    restSecondsUsed: null, structuralValueUsed: null, repsOverridesUsed: null, extraSets: null, volumeKg: null,
    ...overrides,
  };
}
const totals = (breakdown: any[]) => {
  const map = new Map<string, { reps: number; volume: number; steps: number; distance: number }>();
  for (const e of breakdown) {
    const id = e.exerciseId ?? byName(e.name)?.id;
    if (!id) continue;
    const t = map.get(id) ?? { reps: 0, volume: 0, steps: 0, distance: 0 };
    t.reps += e.totalReps; t.volume += e.volumeKg; t.steps += e.totalSteps ?? 0; t.distance += e.totalDistanceFt ?? 0;
    map.set(id, t);
  }
  return map;
};

// ── The independent calculator (raw JSON, rules by hand) ────────────────

const libByKey = new Map(RAW_LIBRARY.map((e: any) => [e.name.trim().toLowerCase().replace(/\s+\/\s+/g, ' → '), e.id]));
function independentExpected(workoutId: string, weightA: number, weightB: number | null) {
  const w = RAW_WORKOUTS[workoutId];
  // Rounds: sections as authored, or the flat list once per round.
  const rounds: any[][] = w.sections ? w.sections.map((s: any) => s.exercises) : Array.from({ length: w.rounds }, () => w.exercises);
  const out = new Map<string, { reps: number; volume: number; steps: number; distance: number }>();
  for (const steps of rounds) {
    for (const step of steps) {
      // Identity: the step's own library exercise; else its components; else its name.
      const ids: { id: string; gc: number | undefined }[] = step.libraryExerciseId
        ? [{ id: step.libraryExerciseId, gc: step.usesGearCount }]
        : step.components
          ? step.components.map((c: any) => ({ id: c.libraryExerciseId, gc: c.usesGearCount ?? step.usesGearCount }))
          : [{ id: libByKey.get(step.name.trim().toLowerCase().replace(/\s+\/\s+/g, ' → ')) as string, gc: step.usesGearCount }];
      const factor = (step.cycles ?? 1) * (w.repeatOnOtherArm ? 2 : 1);
      for (const { id, gc } of ids) {
        if (!id) continue;
        const bells = gc ?? w.gearCount;
        const load = bells === 0 ? 0 : bells === 2 ? weightA + (weightB ?? weightA) : weightA;
        const t = out.get(id) ?? { reps: 0, volume: 0, steps: 0, distance: 0 };
        const reps = (step.targetReps ?? 0) * factor;
        t.reps += reps; t.volume += reps * load; t.steps += (step.targetSteps ?? 0) * factor; t.distance += (step.targetDistanceFt ?? 0) * factor;
        out.set(id, t);
      }
    }
  }
  for (const [id, t] of out) if (t.reps === 0 && t.steps === 0 && t.distance === 0) out.delete(id);
  return out;
}

const CANONICAL = Array.from(new Set(contentEngine.getAllMonsters().flatMap((m: any) => m.hunts.map((h: any) => h.workoutId)).filter(Boolean))) as string[];

test('audit: for EVERY canonical complex, persisted-record statistics equal the independent calculation exactly', () => {
  assert.equal(CANONICAL.length, 26);
  for (const workoutId of CANONICAL) {
    const w = getWorkout(workoutId);
    const r = result(workoutId);
    const expected = independentExpected(workoutId, r.weightValueA, r.weightValueB);
    const actual = totals(R.getResultExerciseBreakdown(r, getWorkout, byId));
    assert.deepEqual([...actual.keys()].sort(), [...expected.keys()].sort(), `${workoutId}: exercise identities`);
    for (const [id, e] of expected) {
      const a = actual.get(id)!;
      assert.deepEqual(a, e, `${workoutId} / ${id}`);
    }
    // Session sets (export, left/right) sum to the same totals — every movement once.
    const sets = SR.getHuntSessionSets(r, getWorkout, byId, byName);
    const fromSets = new Map<string, any>();
    for (const s of sets) {
      const t = fromSets.get(s.exerciseId) ?? { reps: 0, volume: 0, steps: 0, distance: 0 };
      t.reps += s.reps; t.volume += s.volumeKg; t.steps += s.steps; t.distance += s.distanceFt;
      fromSets.set(s.exerciseId, t);
    }
    assert.deepEqual(new Map([...fromSets].sort()), new Map([...expected].sort()), `${workoutId}: session sets`);
    assert.ok(w, workoutId);
  }
});

test('audit: every workout step resolves to an Exercise Library identity (nothing silently dropped)', () => {
  const missing: string[] = [];
  for (const w of Object.values(RAW_WORKOUTS) as any[]) {
    for (const step of [...w.exercises, ...(w.sections ?? []).flatMap((s: any) => s.exercises)]) {
      if (step.components && !step.libraryExerciseId) continue;
      const id = step.libraryExerciseId ?? libByKey.get(step.name.trim().toLowerCase().replace(/\s+\/\s+/g, ' → '));
      if (!id || !byId(id)) missing.push(`${w.id}/${step.id}`);
    }
  }
  assert.deepEqual(missing, [], 'e.g. The Weaver\'s one-bell Thruster and The Descent\'s Renegade now resolve');
  assert.equal(byId('thruster').name, 'Single Thruster');
});

test('XP: every workout keeps exactly its pre-milestone XP workload (The Duelist: 150, not 175)', () => {
  // XP workload reps of every workout at HEAD (08e2c61, before Sprint 4 and this milestone).
  const BASELINE: Record<string, number> = {"the-twisted":90,"the-descent":110,"the-rite":180,"labyrinth-ladder":200,"abyss-carry":100,"iron-ascent":120,"everlasting-cycle":175,"web-of-motion":105,"the-final-trial":146,"hell-dive":75,"atlas-chain":150,"ember-trial":90,"endless-grind":150,"final-second":224,"mirror-trial":230,"twin-assault":50,"unbroken-cycle":90,"twin-engine":150,"living-current":60,"iron-descent":20,"war-engine":225,"endless-spiral":250,"mammoth-emom":125,"basilisk-confrontation":90,"judge-verdict":175,"ravager-assault":90};
  const source = readFileSync(SRC + 'store/workoutSlice.ts', 'utf8');
  assert.match(source, /\(exercise\.targetReps \?\? 0\) \* \(exercise\.cycles \?\? 1\) \* \(exercise\.xpRepFactor \?\? 1\)/, 'completeHunt uses this exact formula');
  for (const [id, expected] of Object.entries(BASELINE)) {
    const w = getWorkout(id);
    const xpReps = P.getWorkoutActualExercises(w, w.rounds).reduce((s: number, e: any) => s + (e.targetReps ?? 0) * (e.cycles ?? 1) * (e.xpRepFactor ?? 1), 0);
    assert.equal(xpReps, expected, id);
  }
  // …while The Duelist's statistics count both sides: 175.
  const duelist = R.getResultExerciseBreakdown(result('endless-grind'), getWorkout, byId);
  assert.equal(duelist.reduce((s: number, e: any) => s + e.totalReps, 0), 175);
});

// ── 2/3/4/15. Rest and EMOM ─────────────────────────────────────────────

test('Minotaur and The Descent: no rest — the next rung starts the moment one is completed; no rest offered', () => {
  for (const id of ['labyrinth-ladder', 'the-descent']) {
    const w = getWorkout(id);
    assert.equal(T.hasRestBetweenRounds(w), false, id);
    assert.equal(w.restSeconds, 0);
    for (let round = 1; round < w.rounds; round += 1) assert.equal(getRoundCompletionOutcome(w, round), 'next-round', `${id} rung ${round}`);
    assert.equal(getRoundCompletionOutcome(w, w.rounds), 'workout-complete');
    // A Custom Hunt build keeps it.
    const built = C.buildCustomWorkout(w, 4, M.markCustomHuntConfig(w, {}));
    assert.equal(built.noRest, true);
    assert.ok([1, 2, 3].every((round) => getRoundCompletionOutcome(built, round) === 'next-round'));
  }
});

test('Mammoth: unchanged fixed EMOM (3:00 windows, 5 rounds); no rest shown, offered or applied', () => {
  const w = getWorkout('mammoth-emom');
  assert.deepEqual([w.emomSeconds, w.emomMode, w.rounds, w.restSeconds], [180, 'fixed', 5, 0]);
  assert.equal(T.hasRestBetweenRounds(w), false);
  assert.deepEqual([1, 2, 3, 4, 5].map((round) => getRoundCompletionOutcome(w, round)), ['next-window', 'next-window', 'next-window', 'next-window', 'workout-complete']);
  for (const hunt of contentEngine.getMonster('mammoth').hunts) assert.equal(T.encounterWindowSeconds(w, hunt), 180);
});

test('Leviathan: a fixed EMOM like Mammoth — each encounter\'s canonical value is the whole round window, never rest on top', () => {
  const w = getWorkout('abyss-carry');
  assert.deepEqual([w.emomSeconds, w.emomMode, w.rounds, w.restSeconds], [180, 'fixed', 5, 0]);
  assert.equal(T.hasRestBetweenRounds(w), false);
  // The canonical per-encounter values (180 / 150 / 120, formerly authored as rest) are the windows.
  const hunts = contentEngine.getMonster('leviathan').hunts;
  assert.deepEqual(hunts.map((h: any) => T.encounterWindowSeconds(w, h)), [180, 150, 120]);
  assert.ok(hunts.every((h: any) => h.restSecondsOverride === undefined));
  const e2 = T.withEncounterWindow(w, hunts[1]);
  assert.equal(e2.emomSeconds, 150);
  assert.deepEqual([1, 2, 3, 4, 5].map((round) => getRoundCompletionOutcome(e2, round)), ['next-window', 'next-window', 'next-window', 'next-window', 'workout-complete']);
  // Sequence and reps exactly as prescribed.
  assert.deepEqual(w.exercises.map((e: any) => [label(e), e.targetReps ?? e.targetSteps]), [
    ['Double Snatch', 5], ['Double Thruster', 5], ['Double Row', 5], ['Double Clean', 5], ['Front Rack Carry', 50],
  ]);
  // Custom Hunt (3 rounds) keeps the same window behaviour.
  const custom = T.withEncounterWindow(C.buildCustomWorkout(w, 3, M.markCustomHuntConfig(w, {})), hunts[2]);
  assert.deepEqual([custom.emomSeconds, custom.emomMode, custom.rounds], [120, 'fixed', 3]);
  assert.deepEqual([1, 2, 3].map((round) => getRoundCompletionOutcome(custom, round)), ['next-window', 'next-window', 'workout-complete']);
});

test('screens: rest rows and the Custom rest control appear only for workouts that rest', () => {
  const overview = readFileSync(SRC + 'screens/hunt/HuntOverviewScreen.tsx', 'utf8');
  assert.match(overview, /\{hasRestBetweenRounds\(workout\) \? \(\s*<View style=\{styles\.customRow\}>\s*<Text style=\{styles\.customRowLabel\}>Rest Between Rounds/);
  assert.match(readFileSync(SRC + 'screens/hunt/MonsterDetailScreen.tsx', 'utf8'), /hasRestBetweenRounds\(firstWorkout\)\s*\?\s*\[\{ label: 'Canonical Rest'/);
  const active = readFileSync(SRC + 'screens/hunt/ActiveHuntScreen.tsx', 'utf8');
  assert.match(active, /withEncounterWindow\(applyGearVariants\(/);
  assert.match(active, /const plannedRestSeconds = !restApplies \? 0/);
});

// ── 5/8. Equipment ──────────────────────────────────────────────────────

test('Behemoth and The Duelist are two kettlebells only; their older one-bell hunts still read as one-bell', () => {
  for (const [monster, workoutId] of [['behemoth', 'iron-ascent'], ['chimera', 'endless-grind']]) {
    assert.deepEqual(E.getMonsterEquipmentRule(contentEngine.getMonster(monster), getWorkout), { kind: 'fixed', gearCount: 2 });
    assert.equal(E.resolveGearCount(getWorkout(workoutId), 1), 2);
  }
  const old = R.getResultExerciseBreakdown(result('endless-grind', { completedAt: BEFORE, weightValueB: null }), getWorkout, byId);
  assert.ok(old.some((e: any) => e.exerciseId === 'snatch'), 'a one-bell Duelist hunt from before keeps its one-bell Snatch');
  const now = R.getResultExerciseBreakdown(result('endless-grind'), getWorkout, byId);
  assert.ok(now.some((e: any) => byName(e.name)?.id === 'double-snatch') && !now.some((e: any) => e.exerciseId === 'snatch'));
});

// ── 6. Long Cycle identity ──────────────────────────────────────────────

test('Basilisk: a Long Cycle rep is recorded as Long Cycle — never as separate Clean and Jerk reps', () => {
  const b = R.getResultExerciseBreakdown(result('basilisk-confrontation'), getWorkout, byId);
  assert.equal(b.find((e: any) => e.exerciseId === 'long-cycle').totalReps, 3 * 2 * 5, '3 steps × 2 reps × 5 rounds');
  assert.equal(b.find((e: any) => e.exerciseId === 'long-cycle').volumeKg, 30 * (16 + 20), 'one rep = both bells once');
  assert.equal(b.find((e: any) => e.exerciseId === 'double-clean'), undefined);
  assert.equal(b.find((e: any) => e.exerciseId === 'double-jerk'), undefined);
  // The decision: older Basilisk hunts are read as Long Cycle too (stored rows untouched).
  const old = R.getResultExerciseBreakdown(result('basilisk-confrontation', { completedAt: BEFORE }), getWorkout, byId);
  assert.equal(old.find((e: any) => e.exerciseId === 'long-cycle').totalReps, 30);
  // Components still describe the mechanics (links on the step name).
  assert.deepEqual(getWorkout('basilisk-confrontation').exercises[1].components.map((c: any) => c.libraryExerciseId), ['double-clean', 'double-jerk']);
  // Other compound steps keep their own identity (no blanket merging).
  assert.equal(byName('Snatch / Thruster').id, 'snatch-thruster');
  assert.equal(byId('clean-press').name, 'Clean & Press');
});

// ── 7/11. Chain + Complex as one round ──────────────────────────────────

for (const [name, id, chainPasses, perPassReps, complexCycles, complexReps] of [
  ['The Sovereign', 'atlas-chain', 5, 3, 5, 3],
  ['The Risen', 'iron-descent', 2, 1, 1, 2],
] as const) {
  test(`${name}: Chain then Complex in ONE round, no rest between them; Custom rounds are complete rounds`, () => {
    const w = getWorkout(id);
    assert.equal(w.rounds, 1);
    const round = P.getWorkoutRoundExercises(w, 1);
    const movements = 5;
    assert.equal(round.length, chainPasses * movements + movements);
    // Order: every Chain pass, then the Complex.
    for (let pass = 1; pass <= chainPasses; pass += 1) {
      assert.ok(round.slice((pass - 1) * movements, pass * movements).every((e: any) => label(e).endsWith(`(Chain ${pass}/${chainPasses})`) && e.targetReps === perPassReps));
    }
    assert.ok(round.slice(chainPasses * movements).every((e: any) => /\(Complex ×\d+\)$/.test(label(e)) && e.targetReps === complexReps && (e.cycles ?? 1) === complexCycles));
    assert.equal(getRoundCompletionOutcome(w, 1), 'workout-complete', 'one round: no rest anywhere inside it');
    // Custom Hunt: the outer control is complete rounds.
    const model = M.getCustomHuntModel(w);
    assert.deepEqual([model.kind, model.layout, model.outer.label, model.outer.canonical], ['phased', 'inline', 'Rounds', 1]);
    const three = C.buildCustomWorkout(w, 3, M.markCustomHuntConfig(w, {}));
    assert.equal(three.rounds, 3);
    assert.deepEqual([1, 2, 3].map((r) => getRoundCompletionOutcome(three, r)), ['rest', 'rest', 'workout-complete'], 'rest only after a complete round');
    assert.ok([1, 2, 3].every((r) => P.getWorkoutRoundExercises(three, r).length === round.length));
    // Statistics: each movement exactly (passes × reps + cycles × reps) per round — no double counting.
    const perMovement = chainPasses * perPassReps + complexCycles * complexReps;
    const b = totals(R.getResultExerciseBreakdown(result(id, { isCustomHunt: true, structuralValueUsed: 3, repsOverridesUsed: M.markCustomHuntConfig(w, {}) }), getWorkout, byId));
    assert.equal(b.size, movements);
    for (const t of b.values()) assert.equal(t.reps, perMovement * 3);
  });
}

test('Sovereign / Risen history: hunts recorded before the change read with the structure they were performed with', () => {
  const old = R.getPerformedWorkout(result('atlas-chain', { completedAt: BEFORE }), getWorkout('atlas-chain'));
  assert.equal(old.rounds, 6);
  const risen = R.getPerformedWorkout(result('iron-descent', { completedAt: BEFORE }), getWorkout('iron-descent'));
  assert.deepEqual(risen.sections.map((s: any) => s.label), ['Chain 1', 'Chain 2', 'Complex']);
  // Same work either way.
  assert.deepEqual(totals(R.getResultExerciseBreakdown(result('iron-descent', { completedAt: BEFORE }), getWorkout, byId)), totals(R.getResultExerciseBreakdown(result('iron-descent'), getWorkout, byId)));
});

// ── 8. The Duelist ──────────────────────────────────────────────────────

test('Duelist: Left Hand and Right Hand are separate numbered entries; statistics split 25 / 25 without double counting', () => {
  assert.deepEqual(getWorkout('endless-grind').exercises.map((e: any) => [label(e), e.targetReps]), [
    ['Double Snatch', 5], ['Double Thruster', 5], ['Double Swing', 5],
    ['Single Snatch → Single Thruster — Left Hand', 5], ['Single Snatch → Single Thruster — Right Hand', 5],
    ['Switching Swing ×5/hand', 10],
  ]);
  const sides = SR.sideTotals(SR.getHuntSessionSets(result('endless-grind'), getWorkout, byId, byName));
  assert.deepEqual(sides.get('snatch-thruster'), { left: 25, right: 25 });
  assert.deepEqual(sides.get('switching-swing'), { left: 25, right: 25 });
  assert.equal(sides.get('double-snatch'), undefined, 'no side information is not shown as zero');
});

// ── 9/13. Names ─────────────────────────────────────────────────────────

test('The Judge: no "5 Each Leg" in the lunge label; prescription unchanged (×10)', () => {
  const lunge = getWorkout('judge-verdict').exercises.find((e: any) => e.id === 'judge-handover-lunge');
  assert.equal(label(lunge), 'Double Handover Lunge');
  assert.equal(lunge.targetReps, 10);
});

test('The Breaking: exercise 3 is DOUBLE PULL, its own identity; older hunts keep Double High Pull', () => {
  const w = getWorkout('war-engine');
  assert.equal(label(w.exercises[2]), 'Double Pull');
  assert.equal(w.exercises[2].libraryExerciseId, 'double-pull');
  assert.deepEqual([byId('double-pull').name, byId('double-pull').kettlebells], ['Double Pull', [2]]);
  const rounds = 3;
  const now = R.getResultExerciseBreakdown(result('war-engine', { rungLaps: Array.from({ length: rounds }, (_, i) => ({ round: i + 1, durationSeconds: 25 })) }), getWorkout, byId);
  assert.equal(now.find((e: any) => e.exerciseId === 'double-pull').totalReps, 5 * rounds);
  assert.equal(now.find((e: any) => e.exerciseId === 'double-high-pull'), undefined);
  const old = R.getResultExerciseBreakdown(result('war-engine', { completedAt: BEFORE, rungLaps: [{ round: 1, durationSeconds: 25 }] }), getWorkout, byId);
  assert.equal(old.find((e: any) => e.exerciseId === 'double-high-pull').totalReps, 5);
  assert.equal(w.emomSeconds, 30, 'timing unchanged');
});

// ── 12. The Crooked ─────────────────────────────────────────────────────

test('The Crooked: "Another arm" closes the sequence; both arms recorded (3 + 3 per step), XP unchanged, history kept', () => {
  const w = getWorkout('the-twisted');
  assert.equal(P.sequenceEndNote(w), 'Another arm');
  const b = totals(R.getResultExerciseBreakdown(result('the-twisted'), getWorkout, byId));
  for (const t of b.values()) assert.equal(t.reps, 3 * 2 * 5, 'per step: 3 per arm, 2 arms, 5 rounds');
  const sides = SR.sideTotals(SR.getHuntSessionSets(result('the-twisted'), getWorkout, byId, byName));
  for (const s of sides.values()) assert.deepEqual(s, { left: 15, right: 15 });
  assert.equal(sides.size, 6);
  const old = totals(R.getResultExerciseBreakdown(result('the-twisted', { completedAt: BEFORE }), getWorkout, byId));
  for (const t of old.values()) assert.equal(t.reps, 15, 'a hunt from before keeps its one-arm reading');
  // The instruction itself adds no step.
  assert.equal(w.exercises.length, 6);
  for (const file of ['screens/hunt/MonsterDetailScreen.tsx', 'screens/hunt/HuntOverviewScreen.tsx', 'screens/hunt/ActiveHuntScreen.tsx']) {
    assert.match(readFileSync(SRC + file, 'utf8'), /endNote=\{sequenceEndNote\(workout\)\}/, file);
  }
  assert.match(readFileSync(SRC + 'components/workout/WorkoutStructure.tsx', 'utf8'), /styles\.transitionLabel, styles\.endNote\]\}>→ \{endNote\}/, 'same gold style as → SWITCH HANDS');
});

// ── 15. The Descent ─────────────────────────────────────────────────────

test('The Descent: Long Cycle = rung, Renegade Row = N − rung + 1, for any N; statistics follow the configured rungs', () => {
  const w = getWorkout('the-descent');
  assert.deepEqual(w.sections.map((s: any) => s.exercises.map((e: any) => e.targetReps)), Array.from({ length: 10 }, (_, i) => [i + 1, 10 - i]));
  for (const n of [2, 5, 7, 12]) {
    const built = C.buildCustomWorkout(w, n, M.markCustomHuntConfig(w, {}));
    assert.equal(built.rounds, n);
    assert.deepEqual(built.sections.map((s: any) => s.exercises.map((e: any) => e.targetReps)), Array.from({ length: n }, (_, i) => [i + 1, n - i]), `N=${n}`);
    assert.equal(built.noRest, true);
    const b = totals(R.getResultExerciseBreakdown(result('the-descent', { isCustomHunt: true, structuralValueUsed: n, repsOverridesUsed: M.markCustomHuntConfig(w, {}) }), getWorkout, byId));
    assert.equal(b.get('long-cycle')!.reps, (n * (n + 1)) / 2);
    assert.equal(b.get('renegade-row')!.reps, (n * (n + 1)) / 2);
  }
  // The five-round table from the brief.
  const five = C.buildCustomWorkout(w, 5, M.markCustomHuntConfig(w, {}));
  assert.deepEqual(five.sections.map((s: any) => [label(s.exercises[0]), s.exercises[0].targetReps, label(s.exercises[1]), s.exercises[1].targetReps]), [
    ['Long Cycle', 1, 'Renegade', 5], ['Long Cycle', 2, 'Renegade', 4], ['Long Cycle', 3, 'Renegade', 3], ['Long Cycle', 4, 'Renegade', 2], ['Long Cycle', 5, 'Renegade', 1],
  ]);
  assert.deepEqual(M.getCustomHuntModel(w).outer, { label: 'Rungs', canonical: 10, min: 2, max: 20 });
});

// ── 16. Ravager HP ──────────────────────────────────────────────────────

function hpAfterEachRound(workout: any, battle: any): number[] {
  const reduce = makeReducer(battle, workout);
  let state = createInitialState(battle);
  const hp: number[] = [];
  for (let round = 1; round <= workout.rounds; round += 1) {
    const exercises = P.getWorkoutRoundExercises(workout, round).map((exercise: any) => ({ exercise, repsCompleted: exercise.targetReps ?? 1, skipped: false }));
    state = reduce(state, { type: 'ROUND_COMPLETED', round, durationSeconds: 60, exercises });
    hp.push(state.currentHP);
  }
  return hp;
}

test('Ravager regression: HP falls set by set and only the final set defeats it — canonical, Custom rounds, Custom reps', () => {
  const w = getWorkout('ravager-assault');
  const monster = contentEngine.getMonster('ravager');
  // Root cause found in history: the monster was authored with hp 1 (fixed in fb5be51), so any first set was lethal.
  assert.ok(monster.battle.hp > 1000, 'a real HP pool, never the old hp: 1');
  assert.deepEqual(hpAfterEachRound(w, monster.battle), [2075, 1565, 1020, 510, 0]);
  for (const rounds of [2, 3, 4, 6, 10]) {
    const built = C.buildCustomWorkout(w, rounds, M.markCustomHuntConfig(w, {}));
    const hp = hpAfterEachRound(built, C.scaleBattleConfigForCustomWorkout(w, built, monster.battle));
    assert.equal(hp.length, rounds);
    assert.ok(hp.slice(0, -1).every((value) => value > 0), `rounds ${rounds}: no set before the last is lethal`);
    assert.equal(hp[hp.length - 1], 0);
  }
  const reps = C.buildCustomWorkout(w, 5, M.markCustomHuntConfig(w, { 'step.1': 3 }));
  assert.ok(hpAfterEachRound(reps, C.scaleBattleConfigForCustomWorkout(w, reps, monster.battle)).slice(0, -1).every((v) => v > 0));
});

test('every canonical complex: no round before the last can defeat its monster', () => {
  for (const monster of contentEngine.getAllMonsters()) {
    const w = getWorkout(monster.hunts.find((h: any) => h.workoutId).workoutId);
    if (w.emomSeconds && w.emomMode !== 'fixed') continue; // open-ended EMOM: no planned final round
    const hp = hpAfterEachRound(w, monster.battle);
    assert.ok(hp.slice(0, -1).every((value) => value > 0), monster.id);
    assert.equal(hp[hp.length - 1], 0, monster.id);
  }
});

// ── 10/12/13/14/15. Artwork ─────────────────────────────────────────────

test('artwork: The Rite, The Crooked, The Breaking, The Wraith and The Descent are framed by the shared system', () => {
  for (const key of ['rite', 'crooked', 'breaking', 'wraith', 'descent']) {
    const framing = PORTRAIT_FRAMING[key];
    assert.ok(framing, key);
    const layout = getPortraitFramingLayout(framing);
    // The painted frame lands centred and at the reference diameter.
    const centreX = layout.left + (framing.centerX * layout.size);
    const centreY = layout.top + (framing.centerY * layout.size);
    assert.ok(Math.abs(centreX - 50) < 1e-9 && Math.abs(centreY - 50) < 1e-9, key);
    assert.ok(Math.abs((framing.diameter * layout.size) - 99) < 1e-9, key);
  }
});

// ── 17.4 Classification audit ───────────────────────────────────────────

test('classifications: equipment and movement patterns are explicit, consistent and agree with the library categories', () => {
  const allowed = new Set(['ballistic', 'squat', 'press', 'push', 'pull', 'hinge', 'lunge', 'carry', 'core', 'conditioning']);
  for (const e of RAW_LIBRARY) {
    assert.ok(Array.isArray(e.kettlebells) && Array.isArray(e.patterns) && e.patterns.length > 0, e.id);
    assert.ok(e.patterns.every((p: string) => allowed.has(p)), e.id);
    if (e.category === 'Ballistic') assert.ok(e.patterns.includes('ballistic'), `${e.id}: a Ballistic movement`);
    if (e.category === 'Carry') assert.deepEqual(e.patterns, ['carry'], e.id);
    if (e.patterns.includes('carry')) assert.equal(e.category, 'Carry', e.id);
    if (e.category === 'Grind') assert.ok(!e.patterns.includes('ballistic'), `${e.id}: a Grind is never ballistic`);
    if (/\s\/\s/.test(e.name)) assert.ok(e.patterns.length >= 2, `${e.id}: a sequence of movements has a pattern per movement`);
    if (e.kettlebells.length === 0) assert.ok(e.patterns.every((p: string) => p === 'pull' || p === 'conditioning'), `${e.id}: bodyweight`);
  }
  // Judgement call reviewed: the Jerk (dip-drive-catch) is a ballistic overhead movement.
  assert.deepEqual(byId('jerk').patterns, ['ballistic', 'press']);
  assert.deepEqual(byId('long-cycle').patterns, ['ballistic', 'press']);
  assert.deepEqual(byId('double-pull').patterns, ['pull']);
  // Corrected by this audit: Floor Push is a clean then a press (its own description) — a Combo, like Single Dead Clean → Push.
  assert.equal(byId('floor-push').category, 'Combo');
});

// ── 18. Export (structure; the file round trip is in the store integration test) ──

test('export: summary is the analysis report itself; sessions keep types, inclusion rules and exact set totals', () => {
  const input: any = {
    huntResults: [result('endless-grind'), result('the-twisted'), result('basilisk-confrontation')],
    customResults: [{ id: 'cw1', customWorkoutId: 'cw', completedAt: AFTER, elapsedSeconds: 900, weightKg: 24, weightBKg: null, gearCount: 1, workoutName: 'Press Day', rounds: 3, restSeconds: 60, totalReps: 30, exerciseBreakdown: [{ name: 'Press', totalReps: 30, exerciseId: 'press', volumeKg: 720 }] }],
    timerResults: [{ id: 't1', userId: 'u', presetId: 'p', presetName: 'Tabata', totalDurationSeconds: 600, completedAt: AFTER, weightKg: null, appVersion: '0.1.0' }],
    stopwatchResults: [{ id: 's1', completedAt: AFTER, elapsedSeconds: 1200, laps: [], note: null }],
    ownedKettlebellsKg: [16, 20], period: 'all', now: new Date(new Date(AFTER).getTime() + 3600000),
    getWorkout, getLibraryById: byId, getLibraryByName: byName, getMonsterName: (id: string) => contentEngine.getMonster(id)?.name,
    profile: { bodyWeightKg: 82, age: null, experience: '', goal: 'Press 32 kg' },
  };
  const data = X.buildTrainingExport(input);
  assert.deepEqual(data.summary, A.buildTrainingReport(input));
  assert.deepEqual(data.sessions.map((s: any) => [s.type, s.countsAsWorkout, s.countsAsTrainingTime]).sort(), [
    ['custom-workout', true, true], ['hunt', true, true], ['hunt', true, true], ['hunt', true, true], ['interval-timer', false, true], ['stopwatch', false, false],
  ].sort());
  assert.deepEqual(data.profile, { heightCm: null, bodyWeightKg: 82, age: null, trainingExperience: null, trainingGoal: 'Press 32 kg', notes: data.profile.notes });
  const duelist = data.sessions.find((s: any) => s.workoutId === 'endless-grind');
  assert.equal(duelist.totalReps, 175);
  assert.equal(duelist.volumeKg, 25 * 36 * 3 + 50 * 16 + 50 * 16, 'three two-bell movements + two one-bell ones');
  assert.equal(duelist.rounds, 5);
  const files = X.buildExportFiles(data);
  assert.deepEqual(files.map((f: any) => f.name.replace(/^kettleborn-\d{4}-\d{2}-\d{2}-/, '')), ['training.json', 'sessions.csv', 'sets.csv', 'exercises.csv', 'complexes.csv', 'README.txt']);
  assert.equal(X.csvField('a,"b"'), '"a,""b"""');
  assert.equal(X.csvField(null), '');
});

test('export: local only — no network or sync anywhere in the export path', () => {
  for (const file of ['utils/trainingExport.ts', 'utils/exportFiles.ts', 'utils/sessionRecords.ts']) {
    assert.doesNotMatch(readFileSync(SRC + file, 'utf8'), /fetch\(|supabase|XMLHttpRequest|enqueueRecord|Sharing/i, file);
  }
});

// ── Final completion pass ───────────────────────────────────────────────

const L = await import(new URL('../exerciseLibraryFilters.ts', import.meta.url).href);

test('Leviathan target = rounds × window for every encounter, canonical and Custom; older hunts keep their 1500 s rest-based target', () => {
  const w = getWorkout('abyss-carry');
  assert.equal(w.targetTimeSeconds, 900, '5 × 3:00, as Mammoth (5 × 3:00 = 900)');
  assert.equal(getWorkout('mammoth-emom').targetTimeSeconds, 900);
  const hunts = contentEngine.getMonster('leviathan').hunts;
  assert.deepEqual(hunts.map((h: any) => T.withEncounterWindow(w, h).targetTimeSeconds), [900, 750, 600]);
  assert.deepEqual(hunts.map((h: any) => T.withEncounterWindow(w, h).emomSeconds), [180, 150, 120]);
  // A Custom 3-round Leviathan in Encounter 3: 3 × 2:00.
  const custom = T.withEncounterWindow(C.buildCustomWorkout(w, 3, M.markCustomHuntConfig(w, {})), hunts[2]);
  assert.equal(custom.targetTimeSeconds, 360);
  // The performed workout of a saved result carries the same target (history ranks, statistics, export).
  const e2 = R.getPerformedWorkout(result('abyss-carry', { huntId: hunts[1].id }), w);
  assert.deepEqual([e2.emomSeconds, e2.targetTimeSeconds], [150, 750]);
  const old = R.getPerformedWorkout(result('abyss-carry', { huntId: hunts[1].id, completedAt: BEFORE }), w);
  assert.deepEqual([old.emomSeconds, old.emomMode, old.targetTimeSeconds], [undefined, undefined, 1500], 'a hunt from before was a rest-based workout');
  // Mammoth and an open EMOM (The Breaking) are unaffected.
  assert.equal(R.getPerformedWorkout(result('mammoth-emom'), getWorkout('mammoth-emom')).targetTimeSeconds, 900);
  assert.equal(R.getPerformedWorkout(result('war-engine', { rungLaps: [{ round: 1, durationSeconds: 25 }] }), getWorkout('war-engine')).targetTimeSeconds, getWorkout('war-engine').targetTimeSeconds);
  assert.match(readFileSync(SRC + 'store/workoutSlice.ts', 'utf8'), /withEncounterWindow\(applyGearVariants\(customWorkout \?\? canonicalWorkout, gearCount\), huntId\)/, 'completion ranks against the same target');
});

test('saved setups: an older one-bell Duelist / Behemoth setup loads and launches with two bells; others untouched', () => {
  for (const id of ['endless-grind', 'iron-ascent']) {
    const normalized = E.normalizeSavedSetup(getWorkout(id), { gearCount: 1, weightKg: 20, weightBKg: null, restSeconds: 90 });
    assert.deepEqual(normalized, { gearCount: 2, weightKg: 20, weightBKg: 20, restSeconds: 90 }, id);
  }
  const keep = { gearCount: 2 as const, weightKg: 16, weightBKg: 20 };
  assert.equal(E.normalizeSavedSetup(getWorkout('endless-grind'), keep), keep, 'a two-bell setup is returned as is');
  const oneBell = { gearCount: 1 as const, weightKg: 16, weightBKg: null };
  assert.equal(E.normalizeSavedSetup(getWorkout('unbroken-cycle'), oneBell), oneBell, 'a fixed one-bell workout keeps one bell');
  for (const file of ['screens/hunt/HuntOverviewScreen.tsx', 'screens/hunt/ActiveHuntScreen.tsx']) {
    assert.match(readFileSync(SRC + file, 'utf8'), /normalizeSavedSetup\(workout, lockState\.lockedConfig\)/, file);
  }
  assert.match(readFileSync(SRC + 'screens/hunt/HuntOverviewScreen.tsx', 'utf8'), /saved \? normalizeSavedSetup\(workout, saved\) : null/);
});

test('history: an older completed one-bell Duelist hunt keeps displaying and exporting its one-bell configuration', () => {
  const old = result('endless-grind', { completedAt: BEFORE, weightValueA: 20, weightValueB: null });
  const data = X.buildTrainingExport({
    huntResults: [old], customResults: [], timerResults: [], stopwatchResults: [], ownedKettlebellsKg: [], period: 'all',
    now: new Date(AFTER), getWorkout, getLibraryById: byId, getLibraryByName: byName, getMonsterName: () => 'The Duelist',
    profile: A.EMPTY_TRAINING_PROFILE,
  } as any);
  const session = data.sessions[0];
  assert.deepEqual(session.equipment, { bells: 1, weightAKg: 20, weightBKg: null });
  assert.ok(session.sets.every((set: any) => set.bells === 1 && set.loadPerRepKg === 20));
  assert.ok(session.sets.some((set: any) => set.exerciseId === 'snatch') && !session.sets.some((set: any) => set.exerciseId === 'double-snatch'));
});

test('Double Pull is its own exercise everywhere — library, filters, classification, analysis, export — and old Breaking hunts stay Double High Pull', () => {
  const entry = byId('double-pull');
  assert.deepEqual([entry.id, entry.name, entry.category, entry.kettlebells, entry.patterns], ['double-pull', 'Double Pull', 'Grind', [2], ['pull']]);
  assert.match(entry.description, /Two kettlebells pulled .*bent arms/);
  assert.notEqual(byId('double-high-pull'), undefined, 'the old exercise still exists, separately');
  const all = contentEngine.getExerciseLibrary();
  assert.ok(L.filterLibrary(all, '2KB', '').some((e: any) => e.id === 'double-pull'));
  assert.ok(L.filterLibrary(all, 'Grind', '').some((e: any) => e.id === 'double-pull'));
  assert.ok(!L.filterLibrary(all, '1KB', '').some((e: any) => e.id === 'double-pull'));
  assert.deepEqual(L.filterLibrary(all, 'All', 'double pull').map((e: any) => e.id), ['double-pull']);
  const laps = [{ round: 1, durationSeconds: 25 }, { round: 2, durationSeconds: 25 }];
  const input: any = {
    huntResults: [result('war-engine', { rungLaps: laps }), result('war-engine', { completedAt: BEFORE, rungLaps: laps })],
    customResults: [], timerResults: [], stopwatchResults: [], ownedKettlebellsKg: [], period: 'all', now: new Date(new Date(AFTER).getTime() + 1000),
    getWorkout, getLibraryById: byId, getLibraryByName: byName, getMonsterName: () => 'The Breaking', profile: A.EMPTY_TRAINING_PROFILE,
  };
  const report = A.buildTrainingReport(input);
  const pull = report.exercises.find((e: any) => e.id === 'double-pull');
  const high = report.exercises.find((e: any) => e.id === 'double-high-pull');
  assert.deepEqual([pull.reps, pull.category, pull.patterns], [10, 'Grind', ['pull']]);
  assert.deepEqual([high.reps, high.patterns], [10, ['ballistic', 'pull']]);
  const files = X.buildExportFiles(X.buildTrainingExport(input));
  const exercisesCsv = files.find((f: any) => f.name.endsWith('exercises.csv')).content;
  assert.match(exercisesCsv, /^double-pull,Double Pull,Grind,pull,1,1,0,10,/m);
  assert.match(exercisesCsv, /^double-high-pull,Double High Pull,Ballistic,ballistic pull,1,1,0,10,/m);
  const setsCsv = files.find((f: any) => f.name.endsWith('sets.csv')).content;
  assert.equal((setsCsv.match(/,ares-pull,double-pull,Double Pull,/g) ?? []).length, 2, 'new hunt: 2 rounds of Double Pull');
  assert.equal((setsCsv.match(/,ares-pull,double-high-pull,Double High Pull,/g) ?? []).length, 2, 'old hunt: still Double High Pull');
});

test('artwork: The Risen and The Ravager join the shared framing, centred and scaled like the other five', () => {
  for (const key of ['risen', 'ravager', 'rite', 'crooked', 'breaking', 'wraith', 'descent']) {
    const framing = PORTRAIT_FRAMING[key];
    assert.ok(framing, key);
    const layout = getPortraitFramingLayout(framing);
    assert.ok(Math.abs(layout.left + framing.centerX * layout.size - 50) < 1e-9 && Math.abs(layout.top + framing.centerY * layout.size - 50) < 1e-9, key);
    assert.ok(Math.abs(framing.diameter * layout.size - 99) < 1e-9, key);
  }
});
