import type { CustomWorkoutResult, ExerciseLibraryEntry, TimerResult } from '../models';
import type { ExerciseStats } from './exerciseStats';
import { formatExerciseName } from './exerciseNameFormat';

/**
 * Custom Workouts in statistics (Correction Sprint 3).
 *
 * A Custom Workout is real training, so a COMPLETED run counts toward the
 * player's overall training metrics — exercise records, training volume,
 * training time — but it is never a Hunt: it is not a WorkoutResult, it
 * never reaches the Chronicle aggregate row, XP, ranks, monster progress,
 * campaign state or achievements, and the statistics screen lists it in
 * its own CUSTOM WORKOUTS section. Only completed runs are stored at all
 * (a quit run saves nothing — see CustomWorkoutSessionScreen), so every
 * row here is a completed session; nothing is counted twice because the
 * Hunt figures and these are read from separate tables and only added at
 * display time.
 *
 * Old rows are read as they are, never rewritten: a breakdown saved before
 * this sprint has names and reps only, so its volume is the reps times the
 * load the result itself recorded (both bells when it used two) — exactly
 * what the session computed for a Custom Workout then (no per-movement
 * bell count exists for them). A row with no breakdown at all (before
 * migration12) still counts as a session and its time, with no reps or
 * volume invented for it.
 */
export interface CustomWorkoutMovement {
  exerciseId: string | null;
  name: string;
  totalReps: number;
  volumeKg: number;
}

type LibraryById = (id: string) => ExerciseLibraryEntry | undefined;
type LibraryByName = (name: string) => ExerciseLibraryEntry | undefined;

/** The load one rep of this run moved: one bell, or both bells' real weights. */
export function customResultLoadPerRepKg(result: Pick<CustomWorkoutResult, 'weightKg' | 'weightBKg' | 'gearCount'>): number {
  return result.gearCount === 2 ? result.weightKg + (result.weightBKg ?? result.weightKg) : result.weightKg;
}

export function getCustomResultMovements(
  result: CustomWorkoutResult,
  getById: LibraryById,
  getByName: LibraryByName
): CustomWorkoutMovement[] {
  if (!result.exerciseBreakdown) return [];
  const loadPerRep = customResultLoadPerRepKg(result);
  return result.exerciseBreakdown.map((entry) => {
    const library = entry.exerciseId ? getById(entry.exerciseId) ?? getByName(entry.name) : getByName(entry.name);
    return {
      exerciseId: library?.id ?? entry.exerciseId ?? null,
      // A snapshotted name with no library match still reads like every other (Correction Sprint 4).
      name: library?.name ?? formatExerciseName(entry.name),
      totalReps: entry.totalReps,
      volumeKg: typeof entry.volumeKg === 'number' ? entry.volumeKg : entry.totalReps * loadPerRep,
    };
  });
}

export interface CustomWorkoutTotals {
  sessions: number;
  totalMinutes: number;
  totalReps: number;
  totalVolumeKg: number;
}

export function getCustomWorkoutTotals(
  results: CustomWorkoutResult[],
  getById: LibraryById,
  getByName: LibraryByName
): CustomWorkoutTotals {
  return results.reduce<CustomWorkoutTotals>(
    (totals, result) => {
      const movements = getCustomResultMovements(result, getById, getByName);
      const reps = result.totalReps ?? movements.reduce((sum, movement) => sum + movement.totalReps, 0);
      return {
        sessions: totals.sessions + 1,
        totalMinutes: totals.totalMinutes + result.elapsedSeconds / 60,
        totalReps: totals.totalReps + reps,
        totalVolumeKg: totals.totalVolumeKg + movements.reduce((sum, movement) => sum + movement.volumeKg, 0),
      };
    },
    { sessions: 0, totalMinutes: 0, totalReps: 0, totalVolumeKg: 0 }
  );
}

/** The results completed within the current calendar week (Sunday start) — same week rule as the Hunt summary. */
export function customResultsThisWeek(results: CustomWorkoutResult[], now: Date = new Date()): CustomWorkoutResult[] {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - start.getDay());
  const end = new Date(start);
  end.setDate(end.getDate() + 7);
  return results.filter((result) => {
    const at = new Date(result.completedAt);
    return at >= start && at < end;
  });
}

export function customResultsThisMonth(results: CustomWorkoutResult[], now: Date = new Date()): CustomWorkoutResult[] {
  return results.filter((result) => {
    const at = new Date(result.completedAt);
    return at.getFullYear() === now.getFullYear() && at.getMonth() === now.getMonth();
  });
}

/**
 * Adds completed Custom Workouts to the per-exercise lifetime records the
 * Hunts produced (getAllExerciseStats), by Exercise Library id — a movement
 * trained in both is one record. A movement with no Library entry can't be
 * a record (the same rule the Hunt stats follow). Returns a new list,
 * re-sorted the same way; the input is not modified.
 */
export function mergeCustomWorkoutExerciseStats(
  huntStats: ExerciseStats[],
  results: CustomWorkoutResult[],
  getById: LibraryById,
  getByName: LibraryByName
): ExerciseStats[] {
  const byId = new Map<string, ExerciseStats>(huntStats.map((stat) => [stat.exerciseId, { ...stat }]));
  for (const result of results) {
    const seenThisSession = new Set<string>();
    for (const movement of getCustomResultMovements(result, getById, getByName)) {
      const library = movement.exerciseId ? getById(movement.exerciseId) : undefined;
      if (!library) continue;
      const stat: ExerciseStats = byId.get(library.id) ?? {
        exerciseId: library.id,
        exerciseName: library.name,
        totalReps: 0,
        totalVolumeKg: 0,
        totalSessions: 0,
        lastPerformedAt: null,
        totalDistanceFt: 0,
        totalSteps: 0,
      };
      stat.totalReps += movement.totalReps;
      stat.totalVolumeKg += movement.volumeKg;
      if (!seenThisSession.has(library.id)) {
        stat.totalSessions += 1;
        seenThisSession.add(library.id);
      }
      if (!stat.lastPerformedAt || result.completedAt > stat.lastPerformedAt) {
        stat.lastPerformedAt = result.completedAt;
      }
      byId.set(library.id, stat);
    }
  }
  return Array.from(byId.values()).sort((a, b) => b.totalSessions - a.totalSessions);
}

/**
 * Interval Timer sessions (Correction Sprint 3): completed timers count as
 * training TIME only — they record no exercises or weights, so nothing
 * else (reps, volume, records) is derived from them. Every stored timer
 * result is a completed run (see TimerRepository.getResultsForUser).
 */
export interface IntervalTimerTotals {
  sessions: number;
  totalMinutes: number;
}

export function getIntervalTimerTotals(results: Pick<TimerResult, 'totalDurationSeconds'>[]): IntervalTimerTotals {
  return {
    sessions: results.length,
    totalMinutes: results.reduce((sum, result) => sum + Math.max(0, result.totalDurationSeconds) / 60, 0),
  };
}
