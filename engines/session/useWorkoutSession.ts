import { useCallback, useEffect, useRef, useState } from 'react';
import type { Exercise, Workout } from '../../src/models';
import { useIntervalClock } from '../timer/useIntervalClock';
import { getWorkoutRoundExercises } from '../../src/utils/workoutPresentation';

export type SessionStatus = 'active' | 'paused' | 'complete';
export type SessionPhase = 'countdown' | 'round' | 'resting' | 'transition' | 'complete';

/** Fixed pre-round-1 countdown, per the Sprint 21 spec. Not content-driven — a short, universal beat before every Hunt starts, same for every workout. */
export const PRE_ROUND_COUNTDOWN_SECONDS = 10;
export const ROUND_TRANSITION_SECONDS = 3;

export interface RoundLap {
  round: number;
  durationSeconds: number;
}

export interface RestLap {
  /** The round that just finished — this rest happens after it. */
  round: number;
  /** Actual time from round completion to Continue, plus the fixed transition. */
  durationSeconds: number;
}

export interface WorkoutSessionState {
  status: SessionStatus;
  phase: SessionPhase;
  currentRound: number;
  totalRounds: number;
  countdownRemaining: number;
  transitionRemainingSeconds: number;
  /** Total workout clock — ticks continuously from the moment Round 1 begins, through every round AND every rest, pausing only on explicit Pause. Never reset, mirrors a stopwatch, not a per-step timer. */
  elapsedSeconds: number;
  /** The current round's own "lap" time — resets to 0 at the start of every round, ticks only while phase is 'round'. */
  currentRoundElapsedSeconds: number;
  /** Actual athlete-selected recovery elapsed since the completed round. */
  restElapsedSeconds: number;
  /**
   * Countdown for the current round's EMOM window, ticking down from
   * `workout.emomSeconds` — `null` for a workout that isn't EMOM-style
   * (no fabricated 0 for "not applicable", same principle used
   * elsewhere for distance-vs-reps fields).
   */
  emomRemainingSeconds: number | null;
  /** One entry per completed round, in order — the lap history. */
  laps: RoundLap[];
  /** One entry per rest period taken, in order. */
  restLaps: RestLap[];
  isResting: boolean;
  isComplete: boolean;
  /**
   * False only when the session ended WITHOUT its objectives done: a
   * fixed-round EMOM workout (workout.emomMode 'fixed', e.g. Mammoth)
   * whose window expired before its last round was completed. Such an
   * attempt is over but not won — onWorkoutComplete is not called and the
   * boss stays alive. True for every normal completion (including an
   * open-ended EMOM attempt, whose expiring window IS its normal end).
   */
  objectivesComplete: boolean;
}

export interface WorkoutSessionActions {
  completeRound: () => void;
  continueAfterRest: () => void;
  skipCountdown: () => void;
  pause: () => void;
  resume: () => void;
}

/**
 * Sprint 21: replaces the old exercise-by-exercise, tap-per-rep step queue.
 * The player performs an entire round's complex without touching the
 * phone, then presses Complete Round once. Every exercise in the round is
 * assumed fully completed for now (per the sprint brief) — but the
 * completion record carries per-exercise reps/skipped fields rather than
 * a single flat "done" flag, specifically so a future partial-completion
 * or penalty flow can populate different values here without this engine
 * (or the Battle Engine reducer that consumes it) needing to change shape.
 */
export interface WorkoutSessionCallbacks {
  onRoundComplete?: (info: {
    round: number;
    durationSeconds: number;
    exercises: { exercise: Exercise; repsCompleted: number; skipped: boolean }[];
  }) => void;
  onWorkoutComplete?: (info: { elapsedSeconds: number }) => void;
}

/**
 * True only for a section pair that IS the whole round split into two
 * hands — label is exactly "Left Hand" (no "Round N —" prefix), meaning
 * `workout.rounds` itself equals the section count (e.g. The Wraith's
 * endless-spiral: 2 sections, 2 rounds, labels "Left Hand"/"Right Hand").
 * A workout where each hand is its own deliberate mini-round within a
 * larger round count (e.g. "Round 3 — Left Hand") does NOT match this —
 * those keep resting between every section exactly as before, since nothing
 * here says that pacing was wrong.
 */
function isBareHandLabel(label: string | undefined, hand: 'Left' | 'Right'): boolean {
  return !!label && new RegExp(`^${hand} Hand$`, 'i').test(label.trim());
}

/**
 * What happens when `round` is completed (pure — the hook below applies it):
 * - 'workout-complete': the last objective is done; the hunt is won.
 * - 'next-window': EMOM — the next window starts immediately.
 * - 'next-hand': Left Hand → Right Hand of the same round, no rest.
 * - 'rest': rest, then the next round.
 */
export type RoundCompletionOutcome = 'workout-complete' | 'next-window' | 'next-hand' | 'next-round' | 'rest';

export function getRoundCompletionOutcome(
  workout: Pick<Workout, 'emomSeconds' | 'emomMode' | 'rounds' | 'sections' | 'noRest'>,
  round: number
): RoundCompletionOutcome {
  if (workout.emomSeconds) {
    // Fixed-round EMOM (Mammoth): the configured rounds — canonical or
    // Custom Hunt — are the objectives, so the last one ends the hunt.
    // Open-ended EMOM (The Breaking) never ends on a round count.
    return workout.emomMode === 'fixed' && round >= workout.rounds ? 'workout-complete' : 'next-window';
  }
  if (round >= workout.rounds) {
    return 'workout-complete';
  }
  // A no-rest workout (Minotaur's and The Descent's ladders): the next
  // rung starts the moment this one is completed — no rest phase at all.
  if (workout.noRest) {
    return 'next-round';
  }
  const currentLabel = workout.sections?.[round - 1]?.label;
  const nextLabel = workout.sections?.[round]?.label;
  return isBareHandLabel(currentLabel, 'Left') && isBareHandLabel(nextLabel, 'Right') ? 'next-hand' : 'rest';
}

/**
 * An EMOM window (plus its grace beat) ran out before Complete Round.
 * Open-ended: that is how every attempt ends — the attempt is complete.
 * Fixed-round: the required rounds weren't finished — the attempt is
 * over, unfinished, and the boss is not defeated.
 */
export function getWindowExpiryOutcome(
  workout: Pick<Workout, 'emomMode'>
): 'attempt-complete' | 'objectives-unfinished' {
  return workout.emomMode === 'fixed' ? 'objectives-unfinished' : 'attempt-complete';
}

export function useWorkoutSession(
  workout: Workout,
  callbacks: WorkoutSessionCallbacks = {}
): WorkoutSessionState & WorkoutSessionActions {
  const [status, setStatus] = useState<SessionStatus>('active');
  const [phase, setPhase] = useState<SessionPhase>('countdown');
  const [currentRound, setCurrentRound] = useState(1);
  const [countdownRemaining, setCountdownRemaining] = useState(PRE_ROUND_COUNTDOWN_SECONDS);
  const [transitionRemainingSeconds, setTransitionRemainingSeconds] = useState(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [currentRoundElapsedSeconds, setCurrentRoundElapsedSeconds] = useState(0);
  const [restElapsedSeconds, setRestElapsedSeconds] = useState(0);
  const [emomRemainingSeconds, setEmomRemainingSeconds] = useState<number | null>(
    workout.emomSeconds ?? null
  );
  // null = not in grace. The Breaking (and any other EMOM workout): the
  // window hitting 0 without a Complete Round press no longer ends the
  // attempt immediately — a short grace window, the same
  // ROUND_TRANSITION_SECONDS beat used for the ordinary round->round
  // transition elsewhere in this engine, still lets the player lock in a
  // round they'd essentially finished before the attempt actually ends.
  const [emomGraceSecondsLeft, setEmomGraceSecondsLeft] = useState<number | null>(null);
  const [laps, setLaps] = useState<RoundLap[]>([]);
  const [restLaps, setRestLaps] = useState<RestLap[]>([]);
  const [objectivesComplete, setObjectivesComplete] = useState(true);

  const callbacksRef = useRef(callbacks);
  useEffect(() => {
    callbacksRef.current = callbacks;
  });

  // Tracks actual rest seconds elapsed so far this rest period, so that
  // starting the next round early (or letting rest finish naturally)
  // records the true rest duration taken — not always workout.restSeconds.
  const restTakenRef = useRef(0);
  const transitionRecordedRef = useRef(false);

  // One tick handler, one clock — every phase's per-second behavior lives
  // here so there's a single source of truth for what "a second passing"
  // means, instead of parallel intervals that could drift.
  useIntervalClock(status === 'active', () => {
    if (phase === 'countdown') {
      setCountdownRemaining((remaining) => {
        const next = remaining - 1;
        if (next <= 0) {
          setPhase('round');
          setCurrentRoundElapsedSeconds(0);
          return 0;
        }
        return next;
      });
      return;
    }

    if (phase === 'round') {
      setElapsedSeconds((s) => s + 1);
      setCurrentRoundElapsedSeconds((s) => s + 1);
      if (workout.emomSeconds) {
        if (emomGraceSecondsLeft !== null) {
          // Already in the post-window grace beat — still ticking down,
          // Complete Round (completeRound, below) still works normally
          // during it. Only once grace itself runs out does the attempt
          // actually end, the same way a normal fixed-round workout's
          // final round does (phase/status -> 'complete',
          // onWorkoutComplete fires) — no separate failure path, since
          // reaching the window limit is simply how every EMOM attempt is
          // expected to end.
          setEmomGraceSecondsLeft((grace) => {
            const nextGrace = (grace ?? ROUND_TRANSITION_SECONDS) - 1;
            if (nextGrace <= 0) {
              setPhase('complete');
              setStatus('complete');
              if (getWindowExpiryOutcome(workout) === 'objectives-unfinished') {
                // Fixed-round EMOM: the clock beat the player before the
                // last required round — the attempt ends unfinished.
                setObjectivesComplete(false);
              } else {
                callbacksRef.current.onWorkoutComplete?.({ elapsedSeconds: elapsedSeconds + 1 });
              }
              return 0;
            }
            return nextGrace;
          });
        } else {
          setEmomRemainingSeconds((remaining) => {
            const next = (remaining ?? workout.emomSeconds!) - 1;
            if (next <= 0) {
              // Window expired before the player pressed Complete Round —
              // start the grace beat instead of ending immediately. The
              // in-progress round is never added to `laps` (it only gets
              // pushed inside completeRound) unless the player locks it
              // in during grace.
              setEmomGraceSecondsLeft(ROUND_TRANSITION_SECONDS);
              return 0;
            }
            return next;
          });
        }
      }
      return;
    }

    if (phase === 'resting') {
      setElapsedSeconds((s) => s + 1);
      restTakenRef.current += 1;
      setRestElapsedSeconds((elapsed) => elapsed + 1);
      return;
    }

    if (phase === 'transition') {
      setElapsedSeconds((s) => s + 1);
      setTransitionRemainingSeconds((remaining) => Math.max(remaining - 1, 0));
    }
  });

  useEffect(() => {
    if (status !== 'active' || phase !== 'transition' || transitionRemainingSeconds !== 0) {
      return;
    }
    if (transitionRecordedRef.current) return;
    transitionRecordedRef.current = true;
    setRestLaps((prev) => [
      ...prev,
      { round: currentRound - 1, durationSeconds: restTakenRef.current + ROUND_TRANSITION_SECONDS },
    ]);
    setPhase('round');
    setCurrentRoundElapsedSeconds(0);
  }, [status, phase, transitionRemainingSeconds, currentRound]);

  const completeRound = useCallback(() => {
    if (status !== 'active' || phase !== 'round') {
      return;
    }

    const round = currentRound;
    const durationSeconds = currentRoundElapsedSeconds;
    const roundExerciseList = getWorkoutRoundExercises(workout, round);
    const exercises = roundExerciseList.map((exercise) => ({
      exercise,
      repsCompleted: exercise.targetReps ?? 1,
      skipped: false,
    }));

    setLaps((prev) => [...prev, { round, durationSeconds }]);
    callbacksRef.current.onRoundComplete?.({ round, durationSeconds, exercises });

    const outcome = getRoundCompletionOutcome(workout, round);

    if (outcome === 'workout-complete') {
      // The last objective: every round of a normal workout, or the
      // configured rounds of a fixed-round EMOM (Mammoth — canonical or
      // Custom Hunt).
      setEmomGraceSecondsLeft(null);
      setPhase('complete');
      setStatus('complete');
      callbacksRef.current.onWorkoutComplete?.({ elapsedSeconds });
      return;
    }

    if (outcome === 'next-window') {
      // Open-ended EMOM: no predetermined final round (per the brief —
      // "do not invent a maximum number of rounds"), so `workout.rounds`
      // is never checked here as a cap. Completing within the window (or
      // during the post-window grace beat, above) always advances
      // straight into the next one, with no rest phase in between — the
      // next window starts immediately, and any in-progress grace clears.
      setCurrentRound(round + 1);
      setCurrentRoundElapsedSeconds(0);
      setEmomRemainingSeconds(workout.emomSeconds ?? null);
      setEmomGraceSecondsLeft(null);
      setPhase('round');
      return;
    }

    // Left Hand -> Right Hand, both halves of the SAME round (see
    // isBareHandLabel above) -> no rest here, go straight into Right
    // Hand. Rest (if the workout has any left after this) is decided by
    // this same completeRound the next time it's called, once Right
    // Hand itself completes — same function, same logic, just run again
    // one round later; nothing new to keep in sync.
    if (outcome === 'next-hand' || outcome === 'next-round') {
      setCurrentRound(round + 1);
      setCurrentRoundElapsedSeconds(0);
      setPhase('round');
      return;
    }

    restTakenRef.current = 0;
    setRestElapsedSeconds(0);
    setCurrentRound(round + 1);
    setPhase('resting');
  }, [status, phase, currentRound, currentRoundElapsedSeconds, workout, elapsedSeconds]);

  const continueAfterRest = useCallback(() => {
    if (status !== 'active' || phase !== 'resting') {
      return;
    }
    transitionRecordedRef.current = false;
    setTransitionRemainingSeconds(ROUND_TRANSITION_SECONDS);
    setPhase('transition');
  }, [status, phase]);

  // The pre-workout countdown stays skippable; recovery has its own fixed transition.

  const skipCountdown = useCallback(() => {
    if (status !== 'active' || phase !== 'countdown') {
      return;
    }
    setCountdownRemaining(0);
    setPhase('round');
    setCurrentRoundElapsedSeconds(0);
  }, [status, phase]);

  const pause = useCallback(() => {
    setStatus((current) => (current === 'active' ? 'paused' : current));
  }, []);

  const resume = useCallback(() => {
    setStatus((current) => (current === 'paused' ? 'active' : current));
  }, []);

  return {
    status,
    phase,
    currentRound,
    totalRounds: workout.rounds,
    countdownRemaining,
    transitionRemainingSeconds,
    elapsedSeconds,
    currentRoundElapsedSeconds,
    restElapsedSeconds,
    emomRemainingSeconds,
    laps,
    restLaps,
    isResting: phase === 'resting',
    isComplete: status === 'complete',
    objectivesComplete,
    completeRound,
    continueAfterRest,
    skipCountdown,
    pause,
    resume,
  };
}
