import type { CustomWorkoutResult, Exercise, ExerciseLibraryEntry, Workout, WorkoutResult } from '../models';
import { getExerciseMovements } from './exerciseBreakdown';
import { getPerformedRounds, getPerformedWorkout } from './resultWorkout';
import { getWorkoutRoundExercises } from './workoutPresentation';
import { getCustomResultMovements } from './customWorkoutStats';

/**
 * Session records (Complex Corrections milestone): what one saved session
 * actually contained, set by set — round, step, exercise, reps, side and
 * load. The single place the JSON/CSV export, the AI Training Analysis's
 * left/right figures and the statistics audit read session detail from.
 *
 * It rebuilds the workout the session performed exactly as the
 * statistics do (getPerformedWorkout / getPerformedRounds, the same
 * movement identities as getExerciseBreakdown), so summing these sets per
 * exercise gives the Exercise Records totals exactly — a test holds every
 * canonical complex to that. Nothing is stored; stored rows are never
 * rewritten.
 *
 * Rules (see the final report for the full list):
 *  - A step that names its own library exercise is that exercise (Long
 *    Cycle stays Long Cycle); a step without one is its component
 *    movements.
 *  - A two-kettlebell rep is ONE rep; its load is both bells' real weights.
 *  - Side: only from what the workout states — a "LEFT ·" prefix, a
 *    "— Left Hand" suffix, a Left/Right sequence group, or a section whose
 *    label ENDS with a side. "×5/hand" splits evenly; "Another arm"
 *    (Workout.repeatOnOtherArm) records each step once per arm. Anything
 *    else has side `null` (unknown), never a guess.
 */

export type Side = 'left' | 'right';

export interface SessionSet {
  /** 1-based round (rung, set, window) the step belongs to; null for a post-hunt extra set or a Custom Workout movement total. */
  round: number | null;
  roundLabel: string | null;
  /** The workout step this came from (null for extras / Custom Workout totals). */
  stepId: string | null;
  exerciseId: string;
  exerciseName: string;
  reps: number;
  distanceFt: number;
  steps: number;
  side: Side | null;
  /** Kettlebells this movement used: 0 bodyweight, 1 or 2. */
  bells: 0 | 1 | 2;
  /** External load of one rep (both bells when two). */
  loadPerRepKg: number;
  volumeKg: number;
  /** Optional post-hunt extra set. */
  isExtra: boolean;
}

type ById = (id: string) => ExerciseLibraryEntry | undefined;
type ByName = (name: string) => ExerciseLibraryEntry | undefined;

const SIDE_PREFIX = /^\s*(left|right)(?:\s+(?:hand|side|arm))?\s*[·:-]/i;
const SIDE_SUFFIX = /[—–-]\s*(left|right)(?:\s+(?:hand|side|arm))?\s*$/i;
const SECTION_SIDE = /(?:^|[—–-]\s*)(left|right)\s+(?:hand|side)\s*$/i;
const PER_HAND = /\/\s*hand\b/i;

/** The side a step states: 'left' / 'right', 'split' for "×N/hand", or null (unknown). */
export function sideOfStep(exercise: Exercise, sectionLabel: string | null): Side | 'split' | null {
  const label = exercise.displayName ?? exercise.name;
  const match =
    label.match(SIDE_PREFIX) ??
    label.match(SIDE_SUFFIX) ??
    exercise.sequenceGroup?.match(/^\s*(left|right)\b/i) ??
    sectionLabel?.match(SECTION_SIDE);
  if (match) return match[1].toLowerCase() as Side;
  return PER_HAND.test(label) ? 'split' : null;
}

/** The performed steps of a workout, round by round — the same rounds the statistics count. */
export function performedRounds(workout: Workout, rounds: number): { round: number; label: string | null; steps: Exercise[] }[] {
  if (workout.sections) {
    return workout.sections.map((section, index) => ({ round: index + 1, label: section.label, steps: section.exercises }));
  }
  return Array.from({ length: rounds }, (_, index) => ({
    round: index + 1,
    label: null,
    steps: getWorkoutRoundExercises(workout, index + 1),
  }));
}

/** Every set a saved hunt contained. null when its workout no longer exists in content (nothing is fabricated). */
export function getHuntSessionSets(
  result: WorkoutResult,
  getWorkout: (id: string) => Workout | undefined,
  byId: ById,
  byName: ByName
): SessionSet[] | null {
  const canonical = getWorkout(result.workoutId);
  if (!canonical) return null;
  const workout = getPerformedWorkout(result, canonical);
  const rounds = getPerformedRounds(result, workout);
  const workoutBells: 1 | 2 = result.weightValueB !== null ? 2 : 1;
  const weightA = result.weightValueA;
  const weightB = result.weightValueB ?? weightA;
  const sets: SessionSet[] = [];

  for (const { round, label, steps } of performedRounds(workout, rounds)) {
    for (const step of steps) {
      const perRound = step.cycles ?? 1;
      const reps = (step.targetReps ?? 0) * perRound;
      const distanceFt = (step.targetDistanceFt ?? 0) * perRound;
      const stepCount = (step.targetSteps ?? 0) * perRound;
      if (reps <= 0 && distanceFt <= 0 && stepCount <= 0) continue;
      const stated = sideOfStep(step, label);
      // How this step's work splits across sides.
      const parts: { side: Side | null; share: number }[] = workout.repeatOnOtherArm
        ? [{ side: 'left', share: 1 }, { side: 'right', share: 1 }]
        : stated === 'split'
          ? [{ side: 'left', share: 0.5 }, { side: 'right', share: 0.5 }]
          : [{ side: stated, share: 1 }];
      for (const movement of getExerciseMovements(step, byId)) {
        const entry = movement.libraryExerciseId ? byId(movement.libraryExerciseId) ?? byName(movement.name) : byName(movement.name);
        if (!entry) continue;
        const effective = movement.usesGearCount ?? workoutBells;
        const bells: 0 | 1 | 2 = effective === 0 ? 0 : effective === 2 ? 2 : 1;
        const loadPerRepKg = bells === 0 ? 0 : bells === 2 ? weightA + weightB : weightA;
        for (const part of parts) {
          sets.push({
            round,
            roundLabel: label,
            stepId: step.id,
            exerciseId: entry.id,
            exerciseName: entry.name,
            reps: reps * part.share,
            distanceFt: distanceFt * part.share,
            steps: stepCount * part.share,
            side: part.side,
            bells,
            loadPerRepKg,
            volumeKg: reps * part.share * loadPerRepKg,
            isExtra: false,
          });
        }
      }
    }
  }

  for (const extra of result.extraSets ?? []) {
    if (!(extra.reps > 0)) continue;
    const entry = byId(extra.exerciseId);
    sets.push({
      round: null,
      roundLabel: null,
      stepId: null,
      exerciseId: extra.exerciseId,
      exerciseName: entry?.name ?? extra.exerciseId,
      reps: extra.reps,
      distanceFt: 0,
      steps: 0,
      side: null,
      bells: 0,
      loadPerRepKg: 0,
      volumeKg: 0,
      isExtra: true,
    });
  }
  return sets;
}

/**
 * A Custom Workout's movements as session sets. Its saved breakdown holds
 * each movement's total for the whole session (not per round, no side), so
 * that is exactly what is reported: round null, side null — never a
 * per-round split invented from the round count.
 */
export function getCustomSessionSets(result: CustomWorkoutResult, byId: ById, byName: ByName): SessionSet[] {
  const bells: 1 | 2 = result.gearCount === 2 ? 2 : 1;
  return getCustomResultMovements(result, byId, byName).flatMap((movement) => {
    const entry = movement.exerciseId ? byId(movement.exerciseId) : byName(movement.name);
    if (!entry) return [];
    return [{
      round: null,
      roundLabel: null,
      stepId: null,
      exerciseId: entry.id,
      exerciseName: entry.name,
      reps: movement.totalReps,
      distanceFt: 0,
      steps: 0,
      side: null,
      bells,
      loadPerRepKg: movement.totalReps > 0 ? movement.volumeKg / movement.totalReps : 0,
      volumeKg: movement.volumeKg,
      isExtra: false,
    }];
  });
}

/** Left/right reps per exercise from a list of sets; an exercise with no sided set is absent (unknown, not zero). */
export function sideTotals(sets: SessionSet[]): Map<string, { left: number; right: number }> {
  const totals = new Map<string, { left: number; right: number }>();
  for (const set of sets) {
    if (!set.side) continue;
    const entry = totals.get(set.exerciseId) ?? { left: 0, right: 0 };
    entry[set.side] += set.reps;
    totals.set(set.exerciseId, entry);
  }
  return totals;
}
