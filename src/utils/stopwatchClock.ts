/**
 * Stopwatch clock (Correction Sprint 3), as plain state transitions so the
 * rules are testable without a screen:
 *
 *   idle --start--> countdown (10 s) --reaches 0 / skip--> running
 *   running <--pause/resume--> paused --finish--> reviewing
 *
 * Time is read from the wall clock (`now`, ms), never counted in ticks, so
 * a slow or throttled interval (a backgrounded phone) can't lose seconds.
 * The countdown is never part of the elapsed time: the stopwatch starts at
 * the exact moment the countdown ends (or when SKIP is pressed).
 *
 * Every transition is a no-op from the wrong phase — pressing START twice,
 * or SKIP after the countdown already ended, can never start a second
 * countdown or start the stopwatch twice.
 */
export const STOPWATCH_COUNTDOWN_SECONDS = 10;

export type StopwatchPhase = 'idle' | 'countdown' | 'running' | 'paused' | 'reviewing';

export interface StopwatchClock {
  phase: StopwatchPhase;
  /** countdown: when it reaches zero. */
  countdownEndsAt: number | null;
  /** running: when the current run segment started. */
  runStartedAt: number | null;
  /** Milliseconds from run segments already ended by a pause. */
  accumulatedMs: number;
}

export const IDLE_CLOCK: StopwatchClock = { phase: 'idle', countdownEndsAt: null, runStartedAt: null, accumulatedMs: 0 };

export function startCountdown(clock: StopwatchClock, now: number): StopwatchClock {
  if (clock.phase !== 'idle') return clock;
  return { ...IDLE_CLOCK, phase: 'countdown', countdownEndsAt: now + STOPWATCH_COUNTDOWN_SECONDS * 1000 };
}

/** Whole seconds left on the countdown, as shown (10 … 1); 0 once it has ended. */
export function countdownRemainingSeconds(clock: StopwatchClock, now: number): number {
  if (clock.phase !== 'countdown' || clock.countdownEndsAt === null) return 0;
  return Math.max(0, Math.ceil((clock.countdownEndsAt - now) / 1000));
}

/**
 * Advances a countdown that has reached zero into running, starting at the
 * countdown's end time — not at `now`, which may be a late tick. Unchanged
 * otherwise.
 */
export function advanceClock(clock: StopwatchClock, now: number): StopwatchClock {
  if (clock.phase === 'countdown' && clock.countdownEndsAt !== null && now >= clock.countdownEndsAt) {
    return { ...clock, phase: 'running', runStartedAt: clock.countdownEndsAt, countdownEndsAt: null };
  }
  return clock;
}

/** SKIP: the stopwatch starts now. Only from the countdown. */
export function skipCountdown(clock: StopwatchClock, now: number): StopwatchClock {
  if (clock.phase !== 'countdown') return clock;
  return { ...clock, phase: 'running', runStartedAt: now, countdownEndsAt: null };
}

/** Leaving the screen, or Cancel, during the countdown: back to idle, nothing started. */
export function cancelCountdown(clock: StopwatchClock): StopwatchClock {
  return clock.phase === 'countdown' ? IDLE_CLOCK : clock;
}

export function elapsedMs(clock: StopwatchClock, now: number): number {
  const running = clock.phase === 'running' && clock.runStartedAt !== null ? Math.max(0, now - clock.runStartedAt) : 0;
  return clock.accumulatedMs + running;
}

export function elapsedSeconds(clock: StopwatchClock, now: number): number {
  return Math.floor(elapsedMs(clock, now) / 1000);
}

export function pauseClock(clock: StopwatchClock, now: number): StopwatchClock {
  if (clock.phase !== 'running') return clock;
  return { ...clock, phase: 'paused', accumulatedMs: elapsedMs(clock, now), runStartedAt: null };
}

export function resumeClock(clock: StopwatchClock, now: number): StopwatchClock {
  if (clock.phase !== 'paused') return clock;
  return { ...clock, phase: 'running', runStartedAt: now };
}

/** FINISH: freezes the elapsed time for review. */
export function finishClock(clock: StopwatchClock, now: number): StopwatchClock {
  if (clock.phase !== 'running' && clock.phase !== 'paused') return clock;
  return { ...clock, phase: 'reviewing', accumulatedMs: elapsedMs(clock, now), runStartedAt: null };
}

/*
 * LAP (Correction Sprint 4). A lap is a mark on the TOTAL elapsed time:
 * `lapMarksMs` holds the total elapsed milliseconds at each LAP press, in
 * order. The total never resets; the current lap is simply the time since
 * the last mark, so pausing pauses both and resuming resumes both. The
 * countdown is never in either, because neither is anything but a view
 * of elapsedMs().
 */

/**
 * The shortest lap LAP will record. A double tap (or a tap landing twice
 * on a slow device) would otherwise save a second, ~0-second lap — a
 * duplicate of the one just recorded.
 */
export const MIN_LAP_MS = 1000;

/** Records a lap at the current total, or returns `marks` unchanged (same array) when it can't: not running, or too soon after the previous mark. */
export function recordLap(marks: readonly number[], clock: StopwatchClock, now: number): number[] {
  if (clock.phase !== 'running') return marks as number[];
  const total = elapsedMs(clock, now);
  const previous = marks.length > 0 ? marks[marks.length - 1] : 0;
  if (total - previous < MIN_LAP_MS) return marks as number[];
  return [...marks, total];
}

/** Milliseconds into the lap being timed now (the large display): the total since the last mark. */
export function currentLapMs(marks: readonly number[], clock: StopwatchClock, now: number): number {
  const previous = marks.length > 0 ? marks[marks.length - 1] : 0;
  return Math.max(0, elapsedMs(clock, now) - previous);
}

export interface LapRecord {
  /** 1-based. */
  number: number;
  durationMs: number;
  /** Total elapsed at the end of this lap. */
  totalMs: number;
  /**
   * Whole seconds as displayed: the difference of the displayed totals, so
   * the lap times shown always add up to the total shown (flooring each
   * span on its own could show 3 s + 2 s next to a 6 s total).
   */
  durationSeconds: number;
  totalSeconds: number;
}

/** Each completed lap's own duration, in order. */
export function lapRecords(marks: readonly number[]): LapRecord[] {
  return marks.map((totalMs, index) => {
    const previous = index > 0 ? marks[index - 1] : 0;
    return {
      number: index + 1,
      durationMs: totalMs - previous,
      totalMs,
      durationSeconds: toDisplaySeconds(totalMs) - toDisplaySeconds(previous),
      totalSeconds: toDisplaySeconds(totalMs),
    };
  });
}

/** The large display's whole seconds: displayed total minus the displayed total at the last mark — consistent with the lap list. */
export function currentLapDisplaySeconds(marks: readonly number[], clock: StopwatchClock, now: number): number {
  const previous = marks.length > 0 ? marks[marks.length - 1] : 0;
  return Math.max(0, toDisplaySeconds(elapsedMs(clock, now)) - toDisplaySeconds(previous));
}

/**
 * The laps as a saved session stores them (StopwatchResult.laps):
 * cumulative whole seconds at each mark — the format every saved session
 * already uses, so saving is unchanged.
 */
export function lapMarksToSavedSeconds(marks: readonly number[]): number[] {
  return marks.map((ms) => Math.floor(ms / 1000));
}

/** Whole seconds of a millisecond span, the way the displays show it. */
export function toDisplaySeconds(ms: number): number {
  return Math.floor(Math.max(0, ms) / 1000);
}
