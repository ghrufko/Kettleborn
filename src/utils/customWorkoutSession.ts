import type { CustomWorkout, Exercise, Workout } from '../models';
import { contentEngine } from '../../engines/content';
import { getExerciseBreakdown } from './exerciseBreakdown';

/**
 * Converts a CustomWorkout into the existing `Workout` domain shape at
 * session-start time only — never persisted, never registered with
 * ContentEngine, never treated as content. useWorkoutSession reads
 * exercise.name/targetReps and workout.rounds/exercises/restSeconds for
 * its round/rest flow; it never reads damage fields, so those are inert
 * placeholders here (damageType 'flat', damageCoefficient 0) rather than
 * anything meaningful — there is no Battle Engine call anywhere in the
 * Custom Workout session flow for them to feed into. Exercise `name`
 * comes from the real Exercise Library entry (never duplicated/invented)
 * so Journal lifetime-stat aggregation, which keys off `name`, still
 * routes correctly if this workout's completions are ever surfaced
 * there.
 */
export function customWorkoutToWorkout(customWorkout: CustomWorkout): Workout {
  const exercises: Exercise[] = customWorkout.exercises
    .slice()
    .sort((a, b) => a.order - b.order)
    .map((e, index) => {
      const entry = contentEngine.getExerciseLibraryEntry(e.exerciseId);
      return {
        id: `${customWorkout.id}-ex-${index}`,
        name: entry?.name ?? e.exerciseId,
        // Correction Sprint 3: the Library id travels with the step, so the
        // completed run's breakdown (and statistics) names the movement by
        // id, the same way a Hunt's does.
        libraryExerciseId: entry ? e.exerciseId : undefined,
        targetReps: e.reps,
        damageCoefficient: 0,
        damageType: 'flat',
      };
    });

  return {
    id: customWorkout.id,
    name: customWorkout.name,
    difficulty: 1,
    estimatedMinutesRange: [1, 60],
    gearWeightKg: customWorkout.weightKg,
    gearCount: customWorkout.gearCount,
    rounds: customWorkout.rounds,
    restSeconds: customWorkout.restSeconds,
    roundBonusDamage: 0,
    targetTimeSeconds: 0,
    focus: [],
    exercises,
    finisher: { name: customWorkout.name, scheme: `${customWorkout.rounds} Rounds` },
  };
}

/**
 * What a COMPLETED Custom Workout run saves (Journal snapshot, Correction
 * Sprint 3): its name/rounds/rest, the bells and their real weights, and
 * per movement its Library id, reps and the load lifted — computed once,
 * here, with the same getExerciseBreakdown every Hunt uses, so statistics
 * never re-derive it. Never called for a quit run.
 */
export function buildCustomWorkoutResultSnapshot(customWorkout: CustomWorkout, elapsedSeconds: number) {
  const workout = customWorkoutToWorkout(customWorkout);
  const weightBKg = customWorkout.gearCount === 2 ? customWorkout.weightBKg ?? customWorkout.weightKg : null;
  const breakdown = getExerciseBreakdown(
    workout,
    customWorkout.rounds,
    customWorkout.weightKg,
    customWorkout.gearCount,
    weightBKg,
    (id) => contentEngine.getExerciseLibraryEntry(id)
  );
  return {
    customWorkoutId: customWorkout.id,
    elapsedSeconds,
    weightKg: customWorkout.weightKg,
    weightBKg,
    gearCount: customWorkout.gearCount,
    workoutName: customWorkout.name,
    rounds: customWorkout.rounds,
    restSeconds: customWorkout.restSeconds,
    totalReps: breakdown.reduce((sum, entry) => sum + entry.totalReps, 0),
    exerciseBreakdown: breakdown.map((entry) => ({
      name: entry.displayName ?? entry.name,
      totalReps: entry.totalReps,
      ...(entry.exerciseId ? { exerciseId: entry.exerciseId } : {}),
      volumeKg: entry.volumeKg,
    })),
  };
}
