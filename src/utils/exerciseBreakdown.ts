import type { Exercise, ExerciseLibraryEntry, Workout } from '../models';
import { getWorkoutActualExercises } from './workoutPresentation';

export interface ExerciseBreakdownEntry {
  exerciseId?: string;
  name: string;
  /** First-seen displayName for this exercise name, if any content entry set one — display-only, never used for grouping/routing. */
  displayName?: string;
  totalReps: number;
  volumeKg: number;
  /**
   * Total distance for a distance-based exercise (e.g. Front Rack Carry),
   * summed the same way totalReps is (once per section, or × totalRounds
   * for the flat/repeating list) — `undefined` for a normal rep-based
   * exercise, never 0-as-a-stand-in for "not applicable". Same unit
   * `Exercise.targetDistanceFt` displays in feet; step-based carries use
   * `totalSteps` as a separate unit.
   */
  totalDistanceFt?: number;
  totalSteps?: number;
  /**
   * The actual weight(s) used for THIS exercise specifically — not
   * necessarily both of the hunt's bells. Resolved via the same
   * `usesGearCount` rule `resolveExerciseWeightKg` already applies, so a
   * single-bell exercise embedded in a gearCount:2 workout correctly
   * shows one weight, not a fabricated pair. `weightBKg` is `null` for a
   * single-bell exercise; feed both into `formatWeightPair` (weight.ts)
   * for display, exactly like the rest of the app already does — never
   * reformat these manually.
   */
  weightAKg: number;
  weightBKg: number | null;
  /** Reps of this total that came from optional post-hunt extra sets (see resultWorkout.ts). Absent when none did. */
  extraReps?: number;
}

export interface ExerciseMovement {
  libraryExerciseId?: string;
  name: string;
  displayName?: string;
  usesGearCount?: 0 | 1 | 2;
}

/** Resolve a workout step into its atomic Library movement(s) for statistics. */
export function getExerciseMovements(
  exercise: Exercise,
  getLibraryEntryById?: (id: string) => ExerciseLibraryEntry | undefined
): ExerciseMovement[] {
  // Exercise identity (Complex Corrections milestone): a step that names
  // its own Exercise Library entry IS that exercise — Basilisk's
  // "Double Clean → Double Jerk (Long Cycle)" records Long Cycle reps, not
  // separate Clean and Jerk reps. `components` then only describe the
  // mechanics (and the links on the step's name). A step without its own
  // entry is still recorded as its component movements.
  if (exercise.components?.length && !exercise.libraryExerciseId) {
    return exercise.components.map((component) => {
      const libraryEntry = getLibraryEntryById?.(component.libraryExerciseId);
      return {
        libraryExerciseId: component.libraryExerciseId,
        name: libraryEntry?.name ?? '',
        usesGearCount: component.usesGearCount ?? exercise.usesGearCount,
      };
    });
  }

  const libraryEntry = exercise.libraryExerciseId
    ? getLibraryEntryById?.(exercise.libraryExerciseId)
    : undefined;
  return [{
    libraryExerciseId: exercise.libraryExerciseId,
    name: libraryEntry?.name ?? exercise.name,
    displayName: exercise.displayName,
    usesGearCount: exercise.usesGearCount,
  }];
}

/**
 * Kettlebell weight audit: the actual weight-per-rep for ONE specific
 * exercise, not the workout as a whole. A workout's `gearCount` is a
 * per-workout default, not a guarantee every exercise in it uses both
 * bells — some (e.g. Chimera's "Snatch / Thruster", "Alternating Swing")
 * are genuinely single-bell movements embedded in an otherwise
 * `gearCount: 2` workout (see `Exercise.usesGearCount`). `weightBKg` is
 * the SECOND bell's real weight, never assumed equal to `weightAKg` —
 * 16kg + 18kg sums to 34kg, not 32kg. Falls back to `weightAKg` if a
 * double exercise's B weight genuinely isn't known (defensive only; every
 * real caller in this codebase always supplies both once gearCount is 2).
 */
export function resolveExerciseWeightKg(
  exercise: Exercise,
  workoutGearCount: 1 | 2,
  weightAKg: number,
  weightBKg: number | null
): number {
  const effectiveGearCount = exercise.usesGearCount ?? workoutGearCount;
  if (effectiveGearCount === 0) {
    return 0;
  }
  if (effectiveGearCount === 2) {
    return weightAKg + (weightBKg ?? weightAKg);
  }
  return weightAKg;
}

/**
 * Per-exercise reps/volume actually performed in a completed Hunt,
 * derived entirely from the workout's own content (its exercises, or its
 * per-round sections) plus the weight/gearCount/rounds already recorded
 * in HuntSummary — no new storage, same reps × weight building block the
 * existing total Volume figure already uses. The same exercise name
 * appearing more than once (repeated every round, or appearing several
 * times within one round/section) is summed together under that one
 * name, in first-seen order.
 *
 * Distance- and step-based exercises (no targetReps — e.g. a carry) are
 * now included via their respective unit fields instead of being dropped;
 * their `totalReps` stays a genuine 0 (never fabricated), and only an
 * exercise with neither reps nor real distance/steps is left out.
 *
 * Kettlebell weight audit: `weightAKg`/`weightBKg` are the two bells'
 * REAL, independently-set weights (e.g. 16kg + 18kg) — each exercise's
 * own volume uses `resolveExerciseWeightKg` above rather than blindly
 * multiplying `weightAKg * gearCount`, so a single-bell exercise embedded
 * in a double-bell workout is no longer over-counted, and an
 * intentionally-mismatched pair of bells is never silently averaged into
 * `weightAKg * 2`.
 */
export function getExerciseBreakdown(
  workout: Workout,
  totalRounds: number,
  weightAKg: number,
  gearCount: number,
  weightBKg: number | null = null,
  getLibraryEntryById?: (id: string) => ExerciseLibraryEntry | undefined
): ExerciseBreakdownEntry[] {
  const idByName = new Map<string, string | undefined>();
  const repsByName = new Map<string, number>();
  const volumeByName = new Map<string, number>();
  const distanceByName = new Map<string, number>();
  const stepsByName = new Map<string, number>();
  const displayNameByName = new Map<string, string | undefined>();
  const weightAByName = new Map<string, number>();
  const weightBByName = new Map<string, number | null>();
  const order: string[] = [];

  function addMovement(
    exercise: Exercise,
    movement: ExerciseMovement,
    repsMultiplier: number
  ) {
    // A missing component reference is invalid content, so omit it rather
    // than recording a fabricated "combo" exercise with no library entry.
    if (!movement.name) return;
    const key = movement.libraryExerciseId ?? movement.name;
    if (!repsByName.has(key)) {
      repsByName.set(key, 0);
      volumeByName.set(key, 0);
      distanceByName.set(key, 0);
      stepsByName.set(key, 0);
      displayNameByName.set(key, movement.displayName);
      idByName.set(key, movement.libraryExerciseId);
      order.push(key);

      // Resolved once per exercise NAME (first occurrence) — every
      // occurrence of the same exercise across rounds/sections uses the
      // same weight configuration, so there's nothing to accumulate here,
      // just record it.
      const effectiveGearCount = movement.usesGearCount ?? (gearCount === 2 ? 2 : 1);
      weightAByName.set(key, effectiveGearCount === 0 ? 0 : weightAKg);
      weightBByName.set(key, effectiveGearCount === 2 ? weightBKg ?? weightAKg : null);
    }
    // A Complex step repeated as a block (Exercise.cycles) counts every cycle;
    // a sequence performed on one arm and then the other (The Crooked's
    // "Another arm") counts once per arm.
    const multiplier = repsMultiplier * (exercise.cycles ?? 1) * (workout.repeatOnOtherArm ? 2 : 1);
    const reps = (exercise.targetReps ?? 0) * multiplier;
    const distanceFt = (exercise.targetDistanceFt ?? 0) * multiplier;
    const steps = (exercise.targetSteps ?? 0) * multiplier;
    const weightPerRepKg = resolveExerciseWeightKg(
      { ...exercise, usesGearCount: movement.usesGearCount },
      gearCount === 2 ? 2 : 1,
      weightAKg,
      weightBKg
    );
    repsByName.set(key, repsByName.get(key)! + reps);
    volumeByName.set(key, volumeByName.get(key)! + reps * weightPerRepKg);
    distanceByName.set(key, distanceByName.get(key)! + distanceFt);
    stepsByName.set(key, stepsByName.get(key)! + steps);
  }

  function addExercise(exercise: Exercise, repsMultiplier: number) {
    getExerciseMovements(exercise, getLibraryEntryById).forEach((movement) => {
      addMovement(exercise, movement, repsMultiplier);
    });
  }

  // Sprint (statistics audit): resolved per round via
  // getWorkoutActualExercises, so a workout using the "legacy repeated
  // Chain stored as consecutive blocks" fallback (e.g. Atlas) credits
  // each round's actual 5-exercise block instead of the whole 30-exercise
  // flat list repeated `totalRounds` times. Mathematically identical
  // output for every ordinary flat or sectioned workout — each exercise
  // is simply added once per round (multiplier 1) instead of once with a
  // `totalRounds` multiplier.
  getWorkoutActualExercises(workout, totalRounds).forEach((exercise) => addExercise(exercise, 1));

  return order
    .map((key) => {
      const totalDistanceFt = distanceByName.get(key)!;
      const totalSteps = stepsByName.get(key)!;
      return {
        exerciseId: idByName.get(key),
        name: getLibraryEntryById && idByName.get(key)
          ? getLibraryEntryById(idByName.get(key)!)?.name ?? key
          : key,
        displayName: displayNameByName.get(key),
        totalReps: repsByName.get(key)!,
        volumeKg: volumeByName.get(key)!,
        // A rep-based exercise gets no distance field at all (undefined,
        // not 0) so callers can tell "not distance-based" apart from
        // "distance-based but somehow zero".
        totalDistanceFt: totalDistanceFt > 0 ? totalDistanceFt : undefined,
        totalSteps: totalSteps > 0 ? totalSteps : undefined,
        weightAKg: weightAByName.get(key)!,
        weightBKg: weightBByName.get(key)!,
      };
    })
    // Previously filtered out any distance-only exercise (e.g. Front Rack
    // Carry has no targetReps) entirely, rather than show a fabricated
    // "0 reps" line — that hid it completely instead. Now kept whenever
    // it has real reps, distance, or steps; only a genuinely empty entry
    // (none) is dropped.
    .filter((entry) => entry.totalReps > 0 || (entry.totalDistanceFt ?? 0) > 0 || (entry.totalSteps ?? 0) > 0);
}
