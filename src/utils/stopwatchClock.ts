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
