import type {
  CustomWorkoutResult,
  ExerciseLibraryEntry,
  MovementPattern,
  StopwatchResult,
  TimerResult,
  Workout,
  WorkoutResult,
} from '../models';
import { getResultExerciseBreakdown, getResultVolumeKg } from './resultWorkout';
import { getHuntSessionSets, sideTotals } from './sessionRecords';
import { getCustomResultMovements } from './customWorkoutStats';

/**
 * AI Training Analysis (Correction Sprint 4).
 *
 * Turns the player's own saved records into (1) a statistics report and
 * (2) a ready-to-paste prompt asking a general-purpose AI assistant to
 * analyse it as a strength and conditioning coach. Pure: everything comes
 * in as arguments (results + content resolvers), nothing is fetched,
 * stored or sent anywhere — the prompt only leaves the device if the
 * player pastes it somewhere themselves.
 *
 * Sources, each read once, never added to each other twice:
 *  - Hunts: completed WorkoutResult rows (voided ones are already excluded
 *    by the repository). Exercises, reps and load come from
 *    getResultExerciseBreakdown — the workout the hunt actually performed
 *    (Custom Hunt structure, one-bell variants, ladder/EMOM rounds, extra
 *    sets) — the same figures as its Victory screen and Exercise Records.
 *  - Custom Workouts: completed CustomWorkoutResult rows, through the same
 *    getCustomResultMovements the Journal uses. A row saved before
 *    breakdowns existed counts as a session and time only.
 *  - Interval Timers: training TIME and sessions only — they record no
 *    exercises or loads, so nothing else is derived from them.
 *  - Stopwatch: NOT a workout and not training time (it records no
 *    content at all); only its count is mentioned, labelled as excluded.
 *
 * Load is the real external load: a two-bell rep counts both bells' own
 * weights (16 + 20 kg = 36 kg), a one-bell rep one bell, a bodyweight rep
 * none — never one bell's weight standing in for a pair.
 */

// ------------------------------------------------------------------ inputs

export type AnalysisPeriodKey = 'all' | '12w' | '30d';

export const ANALYSIS_PERIODS: { key: AnalysisPeriodKey; label: string }[] = [
  { key: 'all', label: 'All Time' },
  { key: '12w', label: 'Last 12 Weeks' },
  { key: '30d', label: 'Last 30 Days' },
];

export interface TrainingProfile {
  bodyWeightKg: number | null;
  age: number | null;
  experience: string;
  goal: string;
}

export const EMPTY_TRAINING_PROFILE: TrainingProfile = { bodyWeightKg: null, age: null, experience: '', goal: '' };

export const PROFILE_PLACEHOLDERS = {
  bodyWeight: '[Enter your body weight in kg]',
  age: '[Enter your age]',
  experience: '[Optional: describe your training experience]',
  goal: '[Optional: describe your personal goal]',
} as const;

export interface TrainingAnalysisInput {
  huntResults: WorkoutResult[];
  customResults: CustomWorkoutResult[];
  timerResults: TimerResult[];
  stopwatchResults: StopwatchResult[];
  /** The player's own kettlebells (Forge), kg. */
  ownedKettlebellsKg: number[];
  period: AnalysisPeriodKey;
  now: Date;
  getWorkout: (workoutId: string) => Workout | undefined;
  getLibraryById: (id: string) => ExerciseLibraryEntry | undefined;
  getLibraryByName: (name: string) => ExerciseLibraryEntry | undefined;
}

// ------------------------------------------------------------------ report

export interface ExerciseReportRow {
  id: string;
  name: string;
  category: string;
  patterns: MovementPattern[];
  /** Sessions (Hunts + Custom Workouts) that included it — once per session. */
  sessions: number;
  huntSessions: number;
  customSessions: number;
  reps: number;
  volumeKg: number;
  distanceFt: number;
  steps: number;
  oneBellReps: number;
  twoBellReps: number;
  bodyweightReps: number;
  /** Reps on side-labelled steps; null when no side information exists for it. */
  leftReps: number | null;
  rightReps: number | null;
  firstAt: string;
  lastAt: string;
}

export interface PatternReportRow {
  pattern: MovementPattern;
  label: string;
  /** Reps of exercises containing this pattern (a combination counts toward each of its patterns). */
  reps: number;
  volumeKg: number;
  sessions: number;
  steps: number;
  distanceFt: number;
  exerciseNames: string[];
}

export interface WeekRow {
  weekStart: string;
  workouts: number;
  sessions: number;
  minutes: number;
}

export interface MonthRow {
  month: string;
  workouts: number;
  sessions: number;
  minutes: number;
  /** Most-used load setups this month, e.g. "1 × 16 kg", "2 × 20 kg". */
  loads: string[];
}

export interface LoadUsage {
  label: string;
  bells: 1 | 2;
  /** Total external load of one rep with this setup. */
  loadKg: number;
  sessions: number;
  firstAt: string;
  lastAt: string;
}

export interface PeriodHalf {
  label: string;
  workouts: number;
  workoutsPerWeek: number;
  avgWorkoutMinutes: number | null;
  ballisticRepShare: number | null;
  strengthRepShare: number | null;
  avgOneBellKg: number | null;
  avgTwoBellLoadKg: number | null;
}

export interface TrainingReport {
  periodKey: AnalysisPeriodKey;
  periodLabel: string;
  periodStart: string | null;
  generatedAt: string;
  firstSessionAt: string | null;
  lastSessionAt: string | null;
  /** Days covered: from the period start (or the first session, for All Time) to now. */
  spanDays: number;
  hunts: { sessions: number; minutes: number; customHunts: number; oneBell: number; twoBell: number; monsters: number; unreadable: number };
  custom: { sessions: number; minutes: number; oneBell: number; twoBell: number; withoutBreakdown: number };
  interval: { sessions: number; minutes: number };
  stopwatch: { sessions: number; minutes: number };
  totals: {
    workouts: number;
    trainingSessions: number;
    minutes: number;
    avgSessionMinutes: number | null;
    avgWorkoutMinutes: number | null;
    reps: number;
    volumeKg: number;
  };
  frequency: {
    weeks: WeekRow[];
    months: MonthRow[];
    totalWeeks: number;
    activeWeeks: number;
    workoutsPerWeek: number;
    sessionsPerWeek: number;
    longestGapDays: number | null;
    daysSinceLastSession: number | null;
  };
  exercises: ExerciseReportRow[];
  patterns: PatternReportRow[];
  /** Reps split by the kind of work: ballistic-only movements, strength-only movements, and combinations of both. */
  workType: { ballisticReps: number; strengthReps: number; mixedReps: number; otherReps: number };
  loads: { usage: LoadUsage[]; ownedKettlebellsKg: number[] };
  trend: { first: PeriodHalf; second: PeriodHalf } | null;
  sufficiency: 'none' | 'limited' | 'ok';
}

// ------------------------------------------------------------------ helpers

const DAY_MS = 24 * 60 * 60 * 1000;

export const PATTERN_LABELS: Record<MovementPattern, string> = {
  ballistic: 'Ballistic (swings, cleans, snatches, high pulls, jerks)',
  squat: 'Squat',
  press: 'Overhead press',
  push: 'Horizontal push (push-ups, floor press)',
  pull: 'Pull / row',
  hinge: 'Hinge — grind (deadlifts, RDLs)',
  lunge: 'Lunge / single-leg',
  carry: 'Loaded carry',
  core: 'Core / anti-rotation',
  conditioning: 'Bodyweight conditioning (burpees)',
};

const PATTERN_ORDER: MovementPattern[] = ['ballistic', 'squat', 'press', 'push', 'pull', 'hinge', 'lunge', 'carry', 'core', 'conditioning'];
const STRENGTH_PATTERNS: MovementPattern[] = ['squat', 'press', 'push', 'pull', 'hinge', 'lunge'];

export function periodStart(period: AnalysisPeriodKey, now: Date): Date | null {
  if (period === '12w') return new Date(now.getTime() - 84 * DAY_MS);
  if (period === '30d') return new Date(now.getTime() - 30 * DAY_MS);
  return null;
}

function inPeriod(iso: string, start: Date | null, now: Date): boolean {
  const at = new Date(iso).getTime();
  if (!Number.isFinite(at)) return false;
  return (start === null || at >= start.getTime()) && at <= now.getTime();
}

function localDay(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function monthKey(iso: string): string {
  return localDay(iso).slice(0, 7);
}

/** Monday of the week containing `date`, as a local YYYY-MM-DD. */
function weekStartOf(date: Date): string {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const offset = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function dayNumber(localDate: string): number {
  const [y, m, d] = localDate.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
}

function huntMinutes(result: WorkoutResult): number {
  return Math.max(0, result.timeMinutes + result.timeSeconds / 60);
}

function loadLabel(bells: 1 | 2, a: number, b: number | null): string {
  if (bells === 1) return `1 × ${round1(a)} kg`;
  const second = b ?? a;
  return second === a ? `2 × ${round1(a)} kg` : `${round1(a)} kg + ${round1(second)} kg`;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function workTypeOf(patterns: MovementPattern[]): 'ballistic' | 'strength' | 'mixed' | 'other' {
  const ballistic = patterns.includes('ballistic');
  const strength = patterns.some((pattern) => STRENGTH_PATTERNS.includes(pattern));
  if (ballistic && strength) return 'mixed';
  if (ballistic) return 'ballistic';
  if (strength) return 'strength';
  return 'other';
}

// ------------------------------------------------------------------ build

interface SessionFact {
  at: string;
  kind: 'hunt' | 'custom' | 'interval';
  minutes: number;
  bells: 1 | 2 | null;
  weightA: number | null;
  weightB: number | null;
}

export function buildTrainingReport(input: TrainingAnalysisInput): TrainingReport {
  return computeReport(input, true);
}

function computeReport(input: TrainingAnalysisInput, withTrend: boolean): TrainingReport {
  const { now, getLibraryById, getLibraryByName, getWorkout } = input;
  const start = periodStart(input.period, now);
  const hunts = input.huntResults.filter((result) => inPeriod(result.completedAt, start, now));
  const customs = input.customResults.filter((result) => inPeriod(result.completedAt, start, now));
  const timers = input.timerResults.filter((result) => inPeriod(result.completedAt, start, now));
  const stopwatches = input.stopwatchResults.filter((result) => inPeriod(result.completedAt, start, now));

  const exercises = new Map<string, ExerciseReportRow>();
  const sessions: SessionFact[] = [];
  let unreadableHunts = 0;
  let huntVolume = 0;
  let customVolume = 0;

  const rowFor = (entry: ExerciseLibraryEntry, at: string): ExerciseReportRow => {
    const existing = exercises.get(entry.id);
    if (existing) return existing;
    const row: ExerciseReportRow = {
      id: entry.id,
      name: entry.name,
      category: entry.category,
      patterns: entry.patterns ?? [],
      sessions: 0,
      huntSessions: 0,
      customSessions: 0,
      reps: 0,
      volumeKg: 0,
      distanceFt: 0,
      steps: 0,
      oneBellReps: 0,
      twoBellReps: 0,
      bodyweightReps: 0,
      leftReps: null,
      rightReps: null,
      firstAt: at,
      lastAt: at,
    };
    exercises.set(entry.id, row);
    return row;
  };
  const touch = (row: ExerciseReportRow, at: string) => {
    if (at < row.firstAt) row.firstAt = at;
    if (at > row.lastAt) row.lastAt = at;
  };

  // Hunts.
  for (const result of hunts) {
    const bells: 1 | 2 = result.weightValueB !== null ? 2 : 1;
    sessions.push({ at: result.completedAt, kind: 'hunt', minutes: huntMinutes(result), bells, weightA: result.weightValueA, weightB: result.weightValueB });
    huntVolume += getResultVolumeKg(result, getWorkout, getLibraryById) ?? 0;
    const breakdown = getResultExerciseBreakdown(result, getWorkout, getLibraryById);
    if (!breakdown) {
      unreadableHunts += 1;
      continue;
    }
    const seen = new Set<string>();
    for (const item of breakdown) {
      const entry = item.exerciseId ? getLibraryById(item.exerciseId) ?? getLibraryByName(item.name) : getLibraryByName(item.name);
      if (!entry) continue;
      const row = rowFor(entry, result.completedAt);
      row.reps += item.totalReps;
      row.volumeKg += item.volumeKg;
      row.distanceFt += item.totalDistanceFt ?? 0;
      row.steps += item.totalSteps ?? 0;
      if (item.weightAKg <= 0) row.bodyweightReps += item.totalReps;
      else if (item.weightBKg !== null) row.twoBellReps += item.totalReps;
      else row.oneBellReps += item.totalReps;
      if (!seen.has(entry.id)) {
        seen.add(entry.id);
        row.sessions += 1;
        row.huntSessions += 1;
      }
      touch(row, result.completedAt);
    }
    // Sides, from the session's own sets (sessionRecords.ts — the same
    // source as the export), never from the exercise name alone.
    const sets = getHuntSessionSets(result, getWorkout, getLibraryById, getLibraryByName);
    if (sets) {
      sideTotals(sets).forEach((counts, id) => {
        const row = exercises.get(id);
        if (!row) return;
        row.leftReps = (row.leftReps ?? 0) + counts.left;
        row.rightReps = (row.rightReps ?? 0) + counts.right;
      });
    }
  }

  // Custom Workouts.
  let customWithoutBreakdown = 0;
  for (const result of customs) {
    sessions.push({ at: result.completedAt, kind: 'custom', minutes: Math.max(0, result.elapsedSeconds) / 60, bells: result.gearCount, weightA: result.weightKg, weightB: result.gearCount === 2 ? result.weightBKg ?? result.weightKg : null });
    const movements = getCustomResultMovements(result, getLibraryById, getLibraryByName);
    if (movements.length === 0) customWithoutBreakdown += 1;
    const seen = new Set<string>();
    for (const movement of movements) {
      customVolume += movement.volumeKg;
      const entry = movement.exerciseId ? getLibraryById(movement.exerciseId) : getLibraryByName(movement.name);
      if (!entry) continue;
      const row = rowFor(entry, result.completedAt);
      row.reps += movement.totalReps;
      row.volumeKg += movement.volumeKg;
      if (result.gearCount === 2) row.twoBellReps += movement.totalReps;
      else row.oneBellReps += movement.totalReps;
      if (!seen.has(entry.id)) {
        seen.add(entry.id);
        row.sessions += 1;
        row.customSessions += 1;
      }
      touch(row, result.completedAt);
    }
  }

  // Interval Timers: time only.
  for (const result of timers) {
    sessions.push({ at: result.completedAt, kind: 'interval', minutes: Math.max(0, result.totalDurationSeconds) / 60, bells: null, weightA: null, weightB: null });
  }

  sessions.sort((a, b) => a.at.localeCompare(b.at));
  const workouts = sessions.filter((session) => session.kind !== 'interval');
  const firstSessionAt = sessions[0]?.at ?? null;
  const lastSessionAt = sessions[sessions.length - 1]?.at ?? null;
  const spanStart = start ?? (firstSessionAt ? new Date(firstSessionAt) : now);
  const spanDays = Math.max(1, Math.ceil((now.getTime() - spanStart.getTime()) / DAY_MS));

  const minutesOf = (list: SessionFact[]) => list.reduce((sum, session) => sum + session.minutes, 0);
  const totalMinutes = minutesOf(sessions);
  const exerciseRows = Array.from(exercises.values()).sort((a, b) => b.reps - a.reps || b.sessions - a.sessions || a.name.localeCompare(b.name));

  // Patterns and kind of work.
  const patternMap = new Map<MovementPattern, PatternReportRow>();
  const workType = { ballisticReps: 0, strengthReps: 0, mixedReps: 0, otherReps: 0 };
  for (const row of exerciseRows) {
    for (const pattern of row.patterns) {
      const entry = patternMap.get(pattern) ?? { pattern, label: PATTERN_LABELS[pattern], reps: 0, volumeKg: 0, sessions: 0, steps: 0, distanceFt: 0, exerciseNames: [] };
      entry.reps += row.reps;
      entry.volumeKg += row.volumeKg;
      entry.steps += row.steps;
      entry.distanceFt += row.distanceFt;
      entry.exerciseNames.push(row.name);
      patternMap.set(pattern, entry);
    }
    const kind = workTypeOf(row.patterns);
    workType[`${kind}Reps` as keyof typeof workType] += row.reps;
  }
  // Pattern sessions: a session counts once per pattern however many of its exercises share it.
  const sessionPatterns = sessionPatternSets(hunts, customs, input);
  sessionPatterns.forEach((set) => set.forEach((pattern) => {
    const entry = patternMap.get(pattern);
    if (entry) entry.sessions += 1;
  }));
  const patterns = PATTERN_ORDER.map((pattern) => patternMap.get(pattern) ?? { pattern, label: PATTERN_LABELS[pattern], reps: 0, volumeKg: 0, sessions: 0, steps: 0, distanceFt: 0, exerciseNames: [] });

  // Frequency.
  const weekCount = new Map<string, WeekRow>();
  const monthCount = new Map<string, MonthRow & { loadCounts: Map<string, number> }>();
  for (const session of sessions) {
    const week = weekStartOf(new Date(session.at));
    const w = weekCount.get(week) ?? { weekStart: week, workouts: 0, sessions: 0, minutes: 0 };
    w.sessions += 1;
    w.minutes += session.minutes;
    if (session.kind !== 'interval') w.workouts += 1;
    weekCount.set(week, w);
    const month = monthKey(session.at);
    const m = monthCount.get(month) ?? { month, workouts: 0, sessions: 0, minutes: 0, loads: [], loadCounts: new Map() };
    m.sessions += 1;
    m.minutes += session.minutes;
    if (session.kind !== 'interval') {
      m.workouts += 1;
      if (session.bells && session.weightA !== null) {
        const label = loadLabel(session.bells, session.weightA, session.weightB);
        m.loadCounts.set(label, (m.loadCounts.get(label) ?? 0) + 1);
      }
    }
    monthCount.set(month, m);
  }
  const weeks: WeekRow[] = [];
  if (firstSessionAt) {
    const first = weekStartOf(start ?? new Date(firstSessionAt));
    const last = weekStartOf(now);
    for (let day = dayNumber(first); day <= dayNumber(last); day += 7) {
      const date = new Date(day * DAY_MS);
      const key = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
      weeks.push(weekCount.get(key) ?? { weekStart: key, workouts: 0, sessions: 0, minutes: 0 });
    }
  }
  const months = Array.from(monthCount.values())
    .sort((a, b) => a.month.localeCompare(b.month))
    .map(({ loadCounts, ...row }) => ({
      ...row,
      loads: Array.from(loadCounts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 3).map(([label, count]) => `${label} (${count})`),
    }));
  const totalWeeks = Math.max(1, spanDays / 7);
  const days = Array.from(new Set(sessions.map((session) => localDay(session.at)))).sort();
  let longestGapDays: number | null = null;
  for (let i = 1; i < days.length; i += 1) {
    const gap = dayNumber(days[i]) - dayNumber(days[i - 1]);
    longestGapDays = Math.max(longestGapDays ?? 0, gap);
  }
  const daysSinceLastSession = lastSessionAt ? Math.max(0, dayNumber(localDay(now.toISOString())) - dayNumber(localDay(lastSessionAt))) : null;

  // Loads.
  const usage = new Map<string, LoadUsage>();
  for (const session of workouts) {
    if (!session.bells || session.weightA === null || session.weightA <= 0) continue;
    const label = loadLabel(session.bells, session.weightA, session.weightB);
    const loadKg = session.bells === 2 ? session.weightA + (session.weightB ?? session.weightA) : session.weightA;
    const entry = usage.get(label) ?? { label, bells: session.bells, loadKg, sessions: 0, firstAt: session.at, lastAt: session.at };
    entry.sessions += 1;
    if (session.at < entry.firstAt) entry.firstAt = session.at;
    if (session.at > entry.lastAt) entry.lastAt = session.at;
    usage.set(label, entry);
  }

  const huntSessions = sessions.filter((session) => session.kind === 'hunt');
  const customSessions = sessions.filter((session) => session.kind === 'custom');
  const intervalSessions = sessions.filter((session) => session.kind === 'interval');
  const reps = exerciseRows.reduce((sum, row) => sum + row.reps, 0);

  const report: TrainingReport = {
    periodKey: input.period,
    periodLabel: ANALYSIS_PERIODS.find((period) => period.key === input.period)?.label ?? input.period,
    periodStart: start ? start.toISOString() : null,
    generatedAt: now.toISOString(),
    firstSessionAt,
    lastSessionAt,
    spanDays,
    hunts: {
      sessions: huntSessions.length,
      minutes: minutesOf(huntSessions),
      customHunts: hunts.filter((result) => result.isCustomHunt).length,
      oneBell: huntSessions.filter((session) => session.bells === 1).length,
      twoBell: huntSessions.filter((session) => session.bells === 2).length,
      monsters: new Set(hunts.map((result) => result.monsterId)).size,
      unreadable: unreadableHunts,
    },
    custom: {
      sessions: customSessions.length,
      minutes: minutesOf(customSessions),
      oneBell: customSessions.filter((session) => session.bells === 1).length,
      twoBell: customSessions.filter((session) => session.bells === 2).length,
      withoutBreakdown: customWithoutBreakdown,
    },
    interval: { sessions: intervalSessions.length, minutes: minutesOf(intervalSessions) },
    stopwatch: { sessions: stopwatches.length, minutes: stopwatches.reduce((sum, result) => sum + Math.max(0, result.elapsedSeconds) / 60, 0) },
    totals: {
      workouts: workouts.length,
      trainingSessions: sessions.length,
      minutes: totalMinutes,
      avgSessionMinutes: sessions.length > 0 ? totalMinutes / sessions.length : null,
      avgWorkoutMinutes: workouts.length > 0 ? minutesOf(workouts) / workouts.length : null,
      reps,
      volumeKg: huntVolume + customVolume,
    },
    frequency: {
      weeks,
      months,
      totalWeeks,
      activeWeeks: weeks.filter((week) => week.sessions > 0).length,
      workoutsPerWeek: workouts.length / totalWeeks,
      sessionsPerWeek: sessions.length / totalWeeks,
      longestGapDays,
      daysSinceLastSession,
    },
    exercises: exerciseRows,
    patterns,
    workType,
    loads: {
      usage: Array.from(usage.values()).sort((a, b) => a.bells - b.bells || a.loadKg - b.loadKg),
      ownedKettlebellsKg: Array.from(new Set(input.ownedKettlebellsKg.filter((kg) => kg > 0))).sort((a, b) => a - b),
    },
    trend: null,
    sufficiency: workouts.length === 0 && intervalSessions.length === 0 ? 'none' : workouts.length < 4 ? 'limited' : 'ok',
  };
  report.trend = withTrend ? buildTrend(report, input, hunts, customs, start) : null;
  return report;
}

function sessionPatternSets(hunts: WorkoutResult[], customs: CustomWorkoutResult[], input: TrainingAnalysisInput): Set<MovementPattern>[] {
  const sets: Set<MovementPattern>[] = [];
  for (const result of hunts) {
    const breakdown = getResultExerciseBreakdown(result, input.getWorkout, input.getLibraryById) ?? [];
    const set = new Set<MovementPattern>();
    breakdown.forEach((item) => {
      const entry = item.exerciseId ? input.getLibraryById(item.exerciseId) ?? input.getLibraryByName(item.name) : input.getLibraryByName(item.name);
      entry?.patterns?.forEach((pattern) => set.add(pattern));
    });
    sets.push(set);
  }
  for (const result of customs) {
    const set = new Set<MovementPattern>();
    getCustomResultMovements(result, input.getLibraryById, input.getLibraryByName).forEach((movement) => {
      const entry = movement.exerciseId ? input.getLibraryById(movement.exerciseId) : input.getLibraryByName(movement.name);
      entry?.patterns?.forEach((pattern) => set.add(pattern));
    });
    sets.push(set);
  }
  return sets;
}

/**
 * First half vs second half of the period — only when there is enough to
 * compare (at least 4 weeks covered and 6 workouts), otherwise null and the
 * prompt says trends can't be judged yet.
 */
function buildTrend(
  report: TrainingReport,
  input: TrainingAnalysisInput,
  hunts: WorkoutResult[],
  customs: CustomWorkoutResult[],
  start: Date | null
): TrainingReport['trend'] {
  // The sessions themselves must span four weeks — a period that is long
  // but whose workouts all fall in a few days has nothing to compare.
  if (report.totals.workouts < 6 || !report.firstSessionAt || !report.lastSessionAt) return null;
  const from = new Date(report.firstSessionAt).getTime();
  const lastAt = new Date(report.lastSessionAt).getTime();
  if (lastAt - from < 28 * DAY_MS) return null;
  const to = input.now.getTime();
  const mid = from + (lastAt - from) / 2;
  const half = (label: string, lo: number, hi: number): PeriodHalf => {
    const inHalf = (iso: string) => {
      const at = new Date(iso).getTime();
      return at >= lo && at < hi;
    };
    const sub = computeReport(
      { ...input, huntResults: hunts.filter((r) => inHalf(r.completedAt)), customResults: customs.filter((r) => inHalf(r.completedAt)), timerResults: [], stopwatchResults: [], period: 'all' },
      false
    );
    const weeks = Math.max(1, (hi - lo) / (7 * DAY_MS));
    const typedReps = sub.workType.ballisticReps + sub.workType.strengthReps + sub.workType.mixedReps + sub.workType.otherReps;
    const one = sub.loads.usage.filter((usage) => usage.bells === 1);
    const two = sub.loads.usage.filter((usage) => usage.bells === 2);
    const avg = (list: LoadUsage[]) => {
      const n = list.reduce((sum, usage) => sum + usage.sessions, 0);
      return n > 0 ? list.reduce((sum, usage) => sum + usage.loadKg * usage.sessions, 0) / n : null;
    };
    return {
      label,
      workouts: sub.totals.workouts,
      workoutsPerWeek: sub.totals.workouts / weeks,
      avgWorkoutMinutes: sub.totals.avgWorkoutMinutes,
      ballisticRepShare: typedReps > 0 ? sub.workType.ballisticReps / typedReps : null,
      strengthRepShare: typedReps > 0 ? sub.workType.strengthReps / typedReps : null,
      avgOneBellKg: avg(one),
      avgTwoBellLoadKg: avg(two),
    };
  };
  const first = half('First half', from, mid);
  const second = half('Second half', mid, to + 1);
  // Each half needs a few workouts of its own, or the comparison is noise.
  if (first.workouts < 3 || second.workouts < 3) return null;
  return { first, second };
}
