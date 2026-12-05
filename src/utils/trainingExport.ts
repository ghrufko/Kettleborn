import type { Workout } from '../models';
import { ANALYSIS_PERIODS, buildTrainingReport, periodStart } from './trainingAnalysis';
import type { TrainingAnalysisInput, TrainingProfile, TrainingReport } from './trainingAnalysis';
import { getCustomSessionSets, getHuntSessionSets } from './sessionRecords';
import type { SessionSet } from './sessionRecords';
import { getPerformedRounds, getPerformedWorkout } from './resultWorkout';

/**
 * Local training data export (Complex Corrections milestone): one complete
 * JSON document plus spreadsheet-friendly CSV files, built on the device
 * from the same verified pipeline as the Chronicle and the AI Training
 * Analysis — the summary IS buildTrainingReport's report, and the session
 * detail IS sessionRecords.ts — never a second set of calculations.
 *
 * Nothing is sent anywhere: the files are written where the player chooses
 * (see exportFiles.ts).
 *
 * Definitions (repeated in the JSON `definitions` block and README.txt):
 *  - reps: repetitions; a two-kettlebell rep is one rep.
 *  - loadPerRepKg: external load of one rep — both bells' real weights for
 *    a two-bell movement, one bell for a one-bell movement, 0 bodyweight.
 *  - volumeKg: reps × loadPerRepKg.
 *  - side: left / right only where the workout states it; null = unknown.
 *  - durations are seconds; dates are ISO 8601 (UTC).
 *  - null always means "not recorded", never zero.
 */

export const EXPORT_SCHEMA = 'kettleborn.training-export';
export const EXPORT_VERSION = 1;

export interface ExportInput extends TrainingAnalysisInput {
  profile: TrainingProfile;
  getMonsterName: (monsterId: string) => string | undefined;
}

export interface ExportSession {
  id: string;
  type: 'hunt' | 'custom-workout' | 'interval-timer' | 'stopwatch';
  completedAt: string;
  /** Hunts: the workout id; Custom Workouts: the template id; Interval Timers: the preset id. */
  workoutId: string | null;
  name: string;
  monsterId: string | null;
  monsterName: string | null;
  huntId: string | null;
  isCustomHunt: boolean | null;
  /** Every saved row is a completed session — abandoned sessions are never saved. */
  completionStatus: 'completed';
  countsAsWorkout: boolean;
  countsAsTrainingTime: boolean;
  durationSeconds: number;
  /** Hunts: the target time the session was ranked against (a fixed EMOM: rounds × its encounter's window). */
  targetSeconds: number | null;
  rounds: number | null;
  equipment: { bells: 1 | 2; weightAKg: number; weightBKg: number | null } | null;
  totalReps: number | null;
  /** Volume under the current exercise rules: the sum of `sets`. */
  volumeKg: number | null;
  /**
   * The volume this hunt added when it was completed, exactly as stored
   * (what the Chronicle's lifetime total is built from); null when it
   * predates stored volume. It can differ from volumeKg for an older hunt
   * whose exercises were counted differently then (e.g. Basilisk's Long
   * Cycle, once counted as a Clean plus a Jerk) — both are kept, neither
   * is rewritten.
   */
  recordedVolumeKg: number | null;
  rpe: number | null;
  xpAwarded: number | null;
  note: string | null;
  /** Set-level detail (hunts: per round; Custom Workouts: per movement for the whole session). Empty for timers and stopwatch. */
  sets: SessionSet[];
  /** Why detail is missing, when it is. */
  limitation: string | null;
}

export interface ComplexSummary {
  workoutId: string;
  name: string;
  monsterIds: string[];
  completions: number;
  canonicalCompletions: number;
  customCompletions: number;
  completionDates: string[];
  bestCanonicalSeconds: number | null;
  heaviestLoadPerRepKg: number | null;
  totalSeconds: number;
  totalReps: number;
  totalVolumeKg: number;
  exercises: { exerciseId: string; name: string; reps: number; volumeKg: number; leftReps: number | null; rightReps: number | null }[];
  history: { completedAt: string; seconds: number; rounds: number | null; isCustomHunt: boolean; weightAKg: number; weightBKg: number | null; totalReps: number; volumeKg: number | null }[];
}

export interface TrainingExport {
  schema: typeof EXPORT_SCHEMA;
  version: typeof EXPORT_VERSION;
  generatedAt: string;
  period: { key: string; label: string; start: string | null; end: string };
  definitions: Record<string, string>;
  profile: {
    heightCm: number | null;
    bodyWeightKg: number | null;
    age: number | null;
    trainingExperience: string | null;
    trainingGoal: string | null;
    notes: string;
  };
  summary: TrainingReport;
  equipment: { oneBellReps: number; twoBellReps: number; bodyweightReps: number };
  complexes: ComplexSummary[];
  sessions: ExportSession[];
}

const DEFINITIONS: Record<string, string> = {
  reps: 'Repetitions. A two-kettlebell repetition is one repetition.',
  loadPerRepKg: 'External load of one repetition in kg: both bells\' real weights for a two-bell movement, one bell for a one-bell movement, 0 for bodyweight.',
  volumeKg: 'reps × loadPerRepKg. Carries are recorded in steps or feet, with no volume.',
  side: 'left / right only where the workout states the side; null means unknown, not zero.',
  round: 'The round, rung, set or EMOM window a set belongs to; null for post-hunt extra sets and Custom Workout totals (saved per session, not per round).',
  recordedVolumeKg: 'The volume a hunt added when it was completed, as stored (the Chronicle lifetime total). volumeKg is the same session under the current exercise rules; they differ only for older hunts whose exercises were counted differently then.',
  durationSeconds: 'Session duration in seconds. Stopwatch sessions are listed but count neither as workouts nor as training time.',
  null: 'Not recorded. Never used for zero.',
  repsPrescribed: 'Hunts record the prescribed repetitions of a completed session; the app does not log partial sets.',
};

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

export function buildTrainingExport(input: ExportInput): TrainingExport {
  const { now, getWorkout, getLibraryById, getLibraryByName } = input;
  const start = periodStart(input.period, now);
  const inPeriod = (iso: string) => {
    const at = new Date(iso).getTime();
    return (start === null || at >= start.getTime()) && at <= now.getTime();
  };
  const report = buildTrainingReport(input);
  const sessions: ExportSession[] = [];

  for (const result of input.huntResults.filter((r) => inPeriod(r.completedAt))) {
    const workout = getWorkout(result.workoutId);
    const sets = getHuntSessionSets(result, getWorkout, getLibraryById, getLibraryByName);
    const performed: Workout | null = workout ? getPerformedWorkout(result, workout) : null;
    sessions.push({
      id: result.uuid ?? result.id,
      type: 'hunt',
      completedAt: result.completedAt,
      workoutId: result.workoutId,
      name: workout?.name ?? result.workoutId,
      monsterId: result.monsterId,
      monsterName: input.getMonsterName(result.monsterId) ?? null,
      huntId: result.huntId,
      isCustomHunt: result.isCustomHunt,
      completionStatus: 'completed',
      countsAsWorkout: true,
      countsAsTrainingTime: true,
      durationSeconds: result.timeMinutes * 60 + result.timeSeconds,
      targetSeconds: performed ? performed.targetTimeSeconds : null,
      rounds: performed ? getPerformedRounds(result, performed) : null,
      equipment: { bells: result.weightValueB !== null ? 2 : 1, weightAKg: result.weightValueA, weightBKg: result.weightValueB },
      totalReps: sets ? sum(sets.map((set) => set.reps)) : null,
      volumeKg: sets ? sum(sets.map((set) => set.volumeKg)) : null,
      recordedVolumeKg: typeof result.volumeKg === 'number' ? result.volumeKg : null,
      rpe: result.rpe,
      xpAwarded: result.xpAwarded,
      note: result.notes,
      sets: sets ?? [],
      limitation: sets ? null : 'This programme no longer exists in the app, so its exercises cannot be listed.',
    });
  }

  for (const result of input.customResults.filter((r) => inPeriod(r.completedAt))) {
    const sets = getCustomSessionSets(result, getLibraryById, getLibraryByName);
    sessions.push({
      id: result.id,
      type: 'custom-workout',
      completedAt: result.completedAt,
      workoutId: result.customWorkoutId,
      name: result.workoutName ?? 'Custom Workout',
      monsterId: null,
      monsterName: null,
      huntId: null,
      isCustomHunt: null,
      completionStatus: 'completed',
      countsAsWorkout: true,
      countsAsTrainingTime: true,
      durationSeconds: result.elapsedSeconds,
      targetSeconds: null,
      rounds: result.rounds,
      equipment: { bells: result.gearCount, weightAKg: result.weightKg, weightBKg: result.gearCount === 2 ? result.weightBKg ?? result.weightKg : null },
      totalReps: result.exerciseBreakdown ? sum(sets.map((set) => set.reps)) : result.totalReps,
      volumeKg: result.exerciseBreakdown ? sum(sets.map((set) => set.volumeKg)) : null,
      recordedVolumeKg: null,
      rpe: null,
      xpAwarded: null,
      note: null,
      sets,
      limitation: result.exerciseBreakdown ? 'Saved per movement for the whole session — no per-round or per-side detail.' : 'Saved before exercise breakdowns existed: session and time only.',
    });
  }

  for (const result of input.timerResults.filter((r) => inPeriod(r.completedAt))) {
    sessions.push({
      id: result.id, type: 'interval-timer', completedAt: result.completedAt, workoutId: result.presetId, name: result.presetName,
      monsterId: null, monsterName: null, huntId: null, isCustomHunt: null, completionStatus: 'completed',
      countsAsWorkout: false, countsAsTrainingTime: true, durationSeconds: result.totalDurationSeconds, targetSeconds: null, rounds: null,
      equipment: null, totalReps: null, volumeKg: null, recordedVolumeKg: null, rpe: null, xpAwarded: null, note: null, sets: [],
      limitation: 'Interval Timers record time only — no exercises or loads.',
    });
  }

  for (const result of input.stopwatchResults.filter((r) => inPeriod(r.completedAt))) {
    sessions.push({
      id: result.id, type: 'stopwatch', completedAt: result.completedAt, workoutId: null, name: 'Stopwatch',
      monsterId: null, monsterName: null, huntId: null, isCustomHunt: null, completionStatus: 'completed',
      countsAsWorkout: false, countsAsTrainingTime: false, durationSeconds: result.elapsedSeconds, targetSeconds: null, rounds: null,
      equipment: null, totalReps: null, volumeKg: null, recordedVolumeKg: null, rpe: null, xpAwarded: null, note: result.note, sets: [],
      limitation: 'Stopwatch sessions record no content; they are not counted as workouts or training time.',
    });
  }
  sessions.sort((a, b) => a.completedAt.localeCompare(b.completedAt));

  // Per complex (Hunts only).
  const byWorkout = new Map<string, ComplexSummary>();
  for (const session of sessions.filter((s) => s.type === 'hunt')) {
    const id = session.workoutId!;
    const entry = byWorkout.get(id) ?? {
      workoutId: id, name: session.name, monsterIds: [], completions: 0, canonicalCompletions: 0, customCompletions: 0,
      completionDates: [], bestCanonicalSeconds: null, heaviestLoadPerRepKg: null, totalSeconds: 0, totalReps: 0, totalVolumeKg: 0,
      exercises: [], history: [],
    };
    if (session.monsterId && !entry.monsterIds.includes(session.monsterId)) entry.monsterIds.push(session.monsterId);
    entry.completions += 1;
    if (session.isCustomHunt) entry.customCompletions += 1;
    else {
      entry.canonicalCompletions += 1;
      entry.bestCanonicalSeconds = entry.bestCanonicalSeconds === null ? session.durationSeconds : Math.min(entry.bestCanonicalSeconds, session.durationSeconds);
    }
    entry.completionDates.push(session.completedAt);
    entry.totalSeconds += session.durationSeconds;
    entry.totalReps += session.totalReps ?? 0;
    entry.totalVolumeKg += session.volumeKg ?? 0;
    for (const set of session.sets) {
      if (set.loadPerRepKg > 0) entry.heaviestLoadPerRepKg = Math.max(entry.heaviestLoadPerRepKg ?? 0, set.loadPerRepKg);
      let exercise = entry.exercises.find((e) => e.exerciseId === set.exerciseId);
      if (!exercise) {
        exercise = { exerciseId: set.exerciseId, name: set.exerciseName, reps: 0, volumeKg: 0, leftReps: null, rightReps: null };
        entry.exercises.push(exercise);
      }
      exercise.reps += set.reps;
      exercise.volumeKg += set.volumeKg;
      if (set.side) {
        exercise.leftReps = (exercise.leftReps ?? 0) + (set.side === 'left' ? set.reps : 0);
        exercise.rightReps = (exercise.rightReps ?? 0) + (set.side === 'right' ? set.reps : 0);
      }
    }
    entry.history.push({
      completedAt: session.completedAt, seconds: session.durationSeconds, rounds: session.rounds, isCustomHunt: !!session.isCustomHunt,
      weightAKg: session.equipment!.weightAKg, weightBKg: session.equipment!.weightBKg, totalReps: session.totalReps ?? 0, volumeKg: session.volumeKg,
    });
    byWorkout.set(id, entry);
  }

  const equipment = { oneBellReps: 0, twoBellReps: 0, bodyweightReps: 0 };
  for (const row of report.exercises) {
    equipment.oneBellReps += row.oneBellReps;
    equipment.twoBellReps += row.twoBellReps;
    equipment.bodyweightReps += row.bodyweightReps;
  }

  return {
    schema: EXPORT_SCHEMA,
    version: EXPORT_VERSION,
    generatedAt: now.toISOString(),
    period: {
      key: input.period,
      label: ANALYSIS_PERIODS.find((period) => period.key === input.period)?.label ?? input.period,
      start: start ? start.toISOString() : null,
      end: now.toISOString(),
    },
    definitions: DEFINITIONS,
    profile: {
      heightCm: null,
      bodyWeightKg: input.profile.bodyWeightKg,
      age: input.profile.age,
      trainingExperience: input.profile.experience.trim() || null,
      trainingGoal: input.profile.goal.trim() || null,
      notes: 'Height is not recorded by the app. Profile values are the ones entered in Analyze My Training; empty values are null.',
    },
    summary: report,
    equipment,
    complexes: Array.from(byWorkout.values()).sort((a, b) => a.name.localeCompare(b.name)),
    sessions,
  };
}

// ------------------------------------------------------------------ CSV

/** RFC 4180 field: quoted when it holds a comma, quote or line break; null is an empty field. */
export function csvField(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'number' ? (Number.isInteger(value) ? String(value) : String(Math.round(value * 1000) / 1000)) : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function csv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map((row) => row.map(csvField).join(',')).join('\r\n') + '\r\n';
}

export interface ExportFile {
  name: string;
  mimeType: string;
  content: string;
}

const README = `Kettleborn training export
==========================

training.json        Complete structured export (the source of truth). Schema "${EXPORT_SCHEMA}", version ${EXPORT_VERSION}.
sessions.csv         One row per saved session (Hunts, Custom Workouts, Interval Timers, Stopwatch).
sets.csv             One row per set: session x round x exercise x side.
exercises.csv        One row per exercise: totals across the exported sessions.
complexes.csv        One row per Hunt programme (complex).

Definitions
${Object.entries(DEFINITIONS).map(([key, text]) => `- ${key}: ${text}`).join('\n')}

Empty CSV fields mean "not recorded", never zero.
`;

export function buildExportFiles(data: TrainingExport): ExportFile[] {
  const stamp = data.generatedAt.slice(0, 10);
  const sessions = csv(
    ['session_id', 'type', 'completed_at', 'workout_id', 'name', 'monster', 'hunt_id', 'is_custom_hunt', 'completion_status', 'counts_as_workout', 'counts_as_training_time', 'duration_seconds', 'target_seconds', 'rounds', 'bells', 'weight_a_kg', 'weight_b_kg', 'total_reps', 'volume_kg', 'recorded_volume_kg', 'rpe', 'xp_awarded', 'limitation'],
    data.sessions.map((s) => [
      s.id, s.type, s.completedAt, s.workoutId, s.name, s.monsterName, s.huntId, s.isCustomHunt, s.completionStatus, s.countsAsWorkout, s.countsAsTrainingTime,
      s.durationSeconds, s.targetSeconds, s.rounds, s.equipment?.bells ?? null, s.equipment?.weightAKg ?? null, s.equipment?.weightBKg ?? null, s.totalReps, s.volumeKg, s.recordedVolumeKg, s.rpe, s.xpAwarded, s.limitation,
    ])
  );
  const sets = csv(
    ['session_id', 'completed_at', 'workout_id', 'round', 'round_label', 'step_id', 'exercise_id', 'exercise_name', 'side', 'reps', 'steps', 'distance_ft', 'bells', 'load_per_rep_kg', 'volume_kg', 'is_extra_set'],
    data.sessions.flatMap((s) => s.sets.map((set) => [
      s.id, s.completedAt, s.workoutId, set.round, set.roundLabel, set.stepId, set.exerciseId, set.exerciseName, set.side, set.reps, set.steps, set.distanceFt, set.bells, set.loadPerRepKg, set.volumeKg, set.isExtra,
    ]))
  );
  const exercises = csv(
    ['exercise_id', 'exercise_name', 'library_category', 'movement_patterns', 'sessions', 'hunt_sessions', 'custom_sessions', 'reps', 'steps', 'distance_ft', 'volume_kg', 'one_bell_reps', 'two_bell_reps', 'bodyweight_reps', 'left_reps', 'right_reps', 'first_at', 'last_at'],
    data.summary.exercises.map((e) => [
      e.id, e.name, e.category, e.patterns.join(' '), e.sessions, e.huntSessions, e.customSessions, e.reps, e.steps, e.distanceFt, e.volumeKg, e.oneBellReps, e.twoBellReps, e.bodyweightReps, e.leftReps, e.rightReps, e.firstAt, e.lastAt,
    ])
  );
  const complexes = csv(
    ['workout_id', 'name', 'monster_ids', 'completions', 'canonical_completions', 'custom_completions', 'first_completed', 'last_completed', 'best_canonical_seconds', 'heaviest_load_per_rep_kg', 'total_seconds', 'total_reps', 'total_volume_kg'],
    data.complexes.map((c) => [
      c.workoutId, c.name, c.monsterIds.join(' '), c.completions, c.canonicalCompletions, c.customCompletions, c.completionDates[0] ?? null, c.completionDates[c.completionDates.length - 1] ?? null,
      c.bestCanonicalSeconds, c.heaviestLoadPerRepKg, c.totalSeconds, c.totalReps, c.totalVolumeKg,
    ])
  );
  const prefix = `kettleborn-${stamp}`;
  return [
    { name: `${prefix}-training.json`, mimeType: 'application/json', content: JSON.stringify(data, null, 2) },
    { name: `${prefix}-sessions.csv`, mimeType: 'text/csv', content: sessions },
    { name: `${prefix}-sets.csv`, mimeType: 'text/csv', content: sets },
    { name: `${prefix}-exercises.csv`, mimeType: 'text/csv', content: exercises },
    { name: `${prefix}-complexes.csv`, mimeType: 'text/csv', content: complexes },
    { name: `${prefix}-README.txt`, mimeType: 'text/plain', content: README },
  ];
}
