import type { Exercise, Workout } from '../models';

/**
 * Correction Sprint 3: one presentation for every workout that isn't a
 * Chain/Complex (PhaseSummary) or an authored chain (WorkoutStructure) —
 * the same heading-plus-numbered-rows reading The Sovereign established:
 * a block title, its repeat count, then each movement once with its
 * target. Display only — the workout itself (its exercises, sections,
 * reps, rounds) is never changed by anything here.
 */
export interface WorkoutBlockRow {
  key: string;
  name: string;
  /** "×5", "1 → 10", "40 steps", "50 ft", "0:30" — '' when the step has no target. */
  target: string;
  exercise: Exercise;
}

export interface WorkoutBlock {
  id: string;
  title: string;
  /** The block's repeat count or timing, e.g. "5 rounds", "19 rungs", "every 0:30 · 15 rounds". */
  meta: string | null;
  rows: WorkoutBlockRow[];
}

function clock(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

function plural(count: number, unit: string): string {
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

/** A step's own target: reps as "×N", otherwise its steps, distance or duration. */
export function formatExerciseTarget(exercise: Exercise): string {
  if (exercise.targetReps) return `×${exercise.targetReps}`;
  if (exercise.targetSteps) return `${exercise.targetSteps} steps`;
  if (exercise.targetDistanceFt) return `${exercise.targetDistanceFt} ft`;
  if (exercise.durationSeconds) return clock(exercise.durationSeconds);
  return '';
}

/**
 * The reps one position takes across repeated sections: "×8" when it never
 * changes, "1 → 10" for a climb, "1 → 10 → 1" for a ladder that turns back.
 */
export function formatRepsProgression(reps: number[]): string {
  if (reps.length === 0) return '';
  const first = reps[0];
  const last = reps[reps.length - 1];
  if (reps.every((rep) => rep === first)) return `×${first}`;
  const peak = Math.max(...reps);
  const trough = Math.min(...reps);
  const turn = peak !== first && peak !== last ? peak : trough !== first && trough !== last ? trough : null;
  return turn === null ? `${first} → ${last}` : `${first} → ${turn} → ${last}`;
}

function nameOf(exercise: Exercise): string {
  return (exercise.displayName ?? exercise.name).trim();
}

const shape = (exercises: Exercise[]) => exercises.map((exercise) => exercise.libraryExerciseId ?? exercise.name).join('|');

/** Every section performs the same movements in the same order (a ladder, a Left/Right round pair, identical sets). */
export function hasRepeatingSections(workout: Workout): boolean {
  const sections = workout.sections;
  return !!sections && sections.length > 1 && sections.every((section) => shape(section.exercises) === shape(sections[0].exercises));
}

export function getWorkoutBlocks(workout: Workout): WorkoutBlock[] {
  const unit = (workout.stepLabel ?? 'Round').toLowerCase();
  const sections = workout.sections;

  if (sections?.length && hasRepeatingSections(workout)) {
    const isSided = sections.every((section) => /\b(left|right)\b/i.test(section.label));
    const isLadder = workout.stepLabel === 'Rung';
    const meta = isSided && sections.length % 2 === 0
      ? `${plural(sections.length / 2, unit)} each side`
      : plural(sections.length, unit);
    return [{
      id: 'repeating',
      title: isLadder ? 'Ladder' : isSided ? 'Each Side' : `Each ${workout.stepLabel ?? 'Round'}`,
      meta,
      rows: sections[0].exercises.map((exercise, index) => {
        const reps = sections.map((section) => section.exercises[index]?.targetReps ?? 0).filter((rep) => rep > 0);
        return {
          key: exercise.id,
          name: nameOf(exercise),
          target: reps.length === sections.length ? formatRepsProgression(reps) : formatExerciseTarget(exercise),
          exercise,
        };
      }),
    }];
  }

  if (sections?.length) {
    return sections.map((section, index) => ({
      id: `section-${index}`,
      title: section.label,
      meta: null,
      rows: section.exercises.map((exercise) => ({
        key: exercise.id,
        name: nameOf(exercise),
        target: formatExerciseTarget(exercise),
        exercise,
      })),
    }));
  }

  const rounds = plural(workout.rounds, unit);
  return [{
    id: 'circuit',
    title: workout.emomSeconds ? 'EMOM' : 'Circuit',
    meta: workout.emomSeconds ? `every ${clock(workout.emomSeconds)} · ${rounds}` : rounds,
    rows: workout.exercises.map((exercise) => ({
      key: exercise.id,
      name: nameOf(exercise),
      target: formatExerciseTarget(exercise),
      exercise,
    })),
  }];
}
