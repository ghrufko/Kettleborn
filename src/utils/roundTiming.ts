import type { Workout } from '../models';

/**
 * Rest and round timing rules (Complex Corrections milestone), in one
 * place for Monster Detail, Hunt Brief, Custom Hunt, Active Hunt,
 * completion, history ranks, statistics and export:
 *
 *  - EMOM (Mammoth, Leviathan, The Breaking): a round's window IS the
 *    round — the work plus whatever is left of it as recovery. There is
 *    never a rest on top of it, so no rest is shown, offered or applied.
 *  - A fixed-round EMOM's target time is rounds × window (Mammoth 5 × 3:00
 *    = 900 s; Leviathan's encounters 900 / 750 / 600 s), for canonical and
 *    Custom Hunt alike.
 *  - No-rest workouts (Minotaur's and The Descent's ladders): the next
 *    rung starts the moment the previous one is completed.
 *  - Every other workout rests between rounds as before.
 */
export function hasRestBetweenRounds(workout: Pick<Workout, 'emomSeconds' | 'noRest'>): boolean {
  return !workout.emomSeconds && !workout.noRest;
}

type HuntRef = { id: string } | string | null | undefined;
const huntIdOf = (hunt: HuntRef): string | null => (typeof hunt === 'string' ? hunt : hunt?.id ?? null);

/** This encounter's EMOM window in seconds (Leviathan's encounters differ), or null for a workout that isn't EMOM. */
export function encounterWindowSeconds(workout: Pick<Workout, 'emomSeconds' | 'encounterEmomSeconds'>, hunt: HuntRef): number | null {
  if (!workout.emomSeconds) return null;
  const id = huntIdOf(hunt);
  return (id !== null ? workout.encounterEmomSeconds?.[id] : undefined) ?? workout.emomSeconds;
}

/**
 * The workout as this encounter runs it: an EMOM workout takes the
 * encounter's own window, and a fixed-round EMOM's target time is
 * rounds × window. Unchanged (the same object) for anything else.
 */
export function withEncounterWindow<T extends Workout>(workout: T, hunt: HuntRef): T {
  const window = encounterWindowSeconds(workout, hunt);
  if (window === null) return workout;
  const target = workout.emomMode === 'fixed' ? workout.rounds * window : workout.targetTimeSeconds;
  return window === workout.emomSeconds && target === workout.targetTimeSeconds
    ? workout
    : { ...workout, emomSeconds: window, targetTimeSeconds: target };
}
