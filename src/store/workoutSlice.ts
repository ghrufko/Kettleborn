import type { StateCreator } from 'zustand';
import {
  WorkoutRepository,
  CustomWorkoutRepository,
  FirstClearRepository,
  ProgressRepository,
  SyncStateRepository,
  firstClearStageKey,
  persistHuntCompletion,
} from '../services';
import { newUuid } from '../utils/uuid';
import { contentEngine } from '../../engines/content';
import { LOCAL_USER_ID } from '../constants/localUser';
import { APP_VERSION } from '../constants/version';
import type { AppStore, WorkoutSlice } from './types';
import type { MonsterProgress, Chronicle, WorkoutResult } from '../models';
import { getHuntRank } from '../utils/huntRank';
import { getHunterTitle } from '../utils/hunterTitle';
import { calculateHuntXP, getLevelForTotalXP } from '../../engines/progress/progressionEngine';
import { getExerciseBreakdown } from '../utils/exerciseBreakdown';
import { addExtraSetsToBreakdown } from '../utils/resultWorkout';
import { applyGearVariants, resolveGearCount } from '../utils/equipmentRules';
import { withEncounterWindow } from '../utils/roundTiming';
import { getWorkoutActualExercises } from '../utils/workoutPresentation';
import { mergeCustomWorkoutExerciseStats } from '../utils/customWorkoutStats';
import {
  getEncounterOutcome,
  reconstructEncounterConfig,
  encounterConfigsMatch,
} from '../utils/encounterLock';
import {
  getAllExerciseStats as computeAllExerciseStats,
  findExerciseStats,
  getWeaknessProfile as computeWeaknessProfile,
} from '../utils/exerciseStats';
import {
  getAllExtraExerciseStats as computeAllExtraExerciseStats,
  findExtraExerciseStats,
} from '../utils/extraExerciseStats';
import { detectAllQualifyingMilestones } from '../utils/milestones';
import { isCampaignComplete } from '../utils/campaignState';
import { setHuntActive } from '../services/sync/engine';

/** Thrown by completeHunt when it is called again while a completion is still being saved. Nothing is written. */
export class HuntCompletionInProgressError extends Error {
  constructor() {
    super('completeHunt: a Hunt completion is already being saved');
    this.name = 'HuntCompletionInProgressError';
  }
}

/**
 * Cloud Save Phase 1.2: lets only one call of `task` run at a time. A call
 * made while one is in flight is rejected immediately, before it reads or
 * writes anything. A plain variable, set synchronously on entry — not
 * React/store state, which updates asynchronously — so two calls in the
 * same tick can't both get through. Released in `finally`, so a failed
 * completion stays retryable.
 */
function oneAtATime<Args extends unknown[], Result>(
  task: (...args: Args) => Promise<Result>
): (...args: Args) => Promise<Result> {
  let inFlight = false;
  return async (...args) => {
    if (inFlight) {
      throw new HuntCompletionInProgressError();
    }
    inFlight = true;
    try {
      return await task(...args);
    } finally {
      inFlight = false;
    }
  };
}

export const createWorkoutSlice: StateCreator<AppStore, [], [], WorkoutSlice> = (set, get) => ({
  lastResult: null,
  lastHuntSummary: null,

  completeHunt: oneAtATime(async ({
    monsterId,
    huntId,
    workoutId,
    elapsedSeconds,
    totalDamageDealt,
    criticalHits,
    actualWeightKg,
    actualWeightBKg,
    actualGearCount,
    isCustomHunt,
    rungLaps,
    customWorkout,
    restSecondsUsed,
    structuralValueUsed,
    repsOverridesUsed,
    encounterTargetSeconds,
    extraSets,
    startedUnderEpoch,
    startedUnderMonsterResetCount,
  }) => {
    const monster = contentEngine.getMonster(monsterId);
    const canonicalWorkout = contentEngine.getWorkout(workoutId);
    const hunt = contentEngine.getHunt(monsterId, huntId);
    if (!monster || !canonicalWorkout) {
      throw new Error(
        `completeHunt: unknown monster "${monsterId}" or workout "${workoutId}"`
      );
    }
    // Task 2: when a structural control was customized this session,
    // every downstream calculation below (rank, XP workload, reps
    // breakdown) uses THIS Workout instead of the canonical one — it's
    // the actual thing the player did. The canonical Workout is only
    // used for the existence check above and is otherwise untouched.
    // Equipment (Correction Sprint 2): the bell count is the workout's own
    // fixed count, or the player's choice for a flexible workout — never an
    // incompatible override (see equipmentRules.ts). A flexible workout done
    // with one bell runs its one-bell variants.
    const gearCount = resolveGearCount(canonicalWorkout, actualGearCount === 1 || actualGearCount === 2 ? actualGearCount : undefined);
    // An EMOM encounter runs its own window, and a fixed EMOM is ranked
    // against rounds × window (Leviathan: 900 / 750 / 600 s) — roundTiming.ts.
    const workout = withEncounterWindow(applyGearVariants(customWorkout ?? canonicalWorkout, gearCount), huntId);

    // Player-entered weight for this specific Hunt (Hunt Brief), falling
    // back to the workout's content-authored recommendation when not
    // supplied — keeps every existing/older completeHunt call working
    // unchanged.
    const weightKg = actualWeightKg ?? workout.gearWeightKg;
    // Custom Hunt: the player's actual gear count, falling back to
    // canonical workout.gearCount exactly like weightKg above — every
    // existing/older completeHunt call (no actualGearCount passed) keeps
    // reading workout.gearCount unchanged.
    // Kettlebell weight audit: the second bell's REAL weight — genuinely
    // independent from `weightKg` (16kg + 18kg is valid, not assumed
    // equal). Falls back to `weightKg` only when gearCount is 2 but no
    // distinct B weight was supplied (keeps every pre-this-feature caller
    // working exactly as before: both bells at the one weight entered).
    // Always null for a single-bell Hunt.
    const weightBKg = gearCount === 2 ? actualWeightBKg ?? weightKg : null;

    // Determine PR/first-clear against this workout's history before we
    // write the new result — this is the single source of truth both the
    // saved xpAwarded and the Victory screen's HuntSummary read from.
    const priorResults = await WorkoutRepository.getResultsForWorkout(LOCAL_USER_ID, workoutId);
    // Task 2: a structurally-customized clear is deliberately never
    // PR/first-clear eligible — it did a different amount of work than
    // every other result sharing this workoutId, so comparing its
    // elapsedSeconds against them (or crediting it as "first ever
    // clear") would corrupt that workoutId's PR pool with an
    // apples-to-oranges time. Weight/gear/rest-only Custom Hunts (no
    // customWorkout) are completely unaffected — those never changed
    // achievable damage/duration, so they were always fairly comparable
    // and still are.
    //
    // Cloud Save Phase 1 (Decision 2): a stage's first-clear bonus is
    // granted at most once per progression epoch. priorResults now only
    // holds active (non-voided) results, so after a per-monster reset the
    // history looks empty again — the claim check is what stops that reset
    // from re-granting the bonus. A full campaign reset starts a new epoch
    // (and zeroes XP), so a genuinely restarted player earns it again,
    // exactly as before.
    // Cloud Save P3 (D5/D6): the epoch and monster reset count the hunt
    // STARTED under. Locally nothing can reset mid-hunt, so these equal the
    // values at completion; they matter once another device's reset can
    // arrive during a hunt.
    const progressionEpoch = startedUnderEpoch ?? get().user?.progressionEpoch ?? 0;
    const monsterResetCount =
      startedUnderMonsterResetCount !== undefined
        ? startedUnderMonsterResetCount
        : await ProgressRepository.getMonsterResetCount(LOCAL_USER_ID, monsterId, progressionEpoch);
    const stageKey = firstClearStageKey(workoutId);
    const isFirstClear =
      !customWorkout &&
      priorResults.length === 0 &&
      !(await FirstClearRepository.hasClaim(LOCAL_USER_ID, stageKey, progressionEpoch));
    const priorBestSeconds = priorResults.length
      ? Math.min(...priorResults.map((r) => r.timeMinutes * 60 + r.timeSeconds))
      : null;
    const isPersonalRecord =
      !customWorkout && priorBestSeconds !== null && elapsedSeconds < priorBestSeconds;

    // Task 7: "did I improve" comparison — deliberately narrower than the
    // PR pool above. Only a prior result for this EXACT encounter
    // (huntId, not just workoutId — Level 1/2/3 share a workoutId but are
    // different challenges) with the EXACT SAME reconstructed
    // configuration (weight/gear/rest/structure/reps/mode — see
    // encounterLock.ts's encounterConfigsMatch, per this feature's own
    // "must never be treated as the same configuration" rule) is
    // comparable; anything else would be comparing different amounts of
    // work. A legacy Custom Hunt row (isExact === false — see
    // reconstructEncounterConfig) is never treated as comparable, since
    // its rest/structure/reps genuinely can't be verified equal. Most
    // recent matching result wins if there's more than one.
    const currentConfig = hunt
      ? {
          weightKg,
          weightBKg,
          gearCount: gearCount as 1 | 2,
          restSeconds: restSecondsUsed ?? (hunt.restSecondsOverride ?? workout.restSeconds),
          structuralValue: isCustomHunt ? structuralValueUsed ?? null : null,
          repsOverrides: isCustomHunt ? repsOverridesUsed ?? null : null,
          isCustomHunt: !!isCustomHunt,
        }
      : null;
    const comparableResult = hunt
      ? priorResults
          .filter((r) => r.huntId === huntId)
          .filter((r) => {
            const { config: priorConfig, isExact } = reconstructEncounterConfig(hunt, workout, r);
            return isExact && currentConfig !== null && encounterConfigsMatch(priorConfig, currentConfig);
          })
          .sort((a, b) => new Date(b.completedAt).getTime() - new Date(a.completedAt).getTime())[0]
      : undefined;
    const comparablePreviousSeconds = comparableResult
      ? comparableResult.timeMinutes * 60 + comparableResult.timeSeconds
      : null;
    const isBetterThanComparable =
      comparablePreviousSeconds !== null ? elapsedSeconds < comparablePreviousSeconds : null;

    // Encounter Lock: was there ANY prior result for this exact huntId
    // (not just workoutId) before this one? Distinguishes Encounter 1's
    // true first-ever clear (baseline-establishing) from a later replay.
    // priorResults is already fetched by workoutId above, which is a
    // superset of every huntId sharing it — no extra query needed.
    const isFirstResultForThisHunt = hunt
      ? priorResults.every((r) => r.huntId !== huntId)
      : false;
    const encounterOutcome = hunt
      ? getEncounterOutcome(hunt, encounterTargetSeconds ?? null, isFirstResultForThisHunt)
      : null;

    const rank = getHuntRank(elapsedSeconds, workout.targetTimeSeconds, isPersonalRecord);
    // Sprint 26/27: totalReps reuses the existing, already sections+rounds-
    // aware getExerciseBreakdown helper. priorResults is already fetched
    // above for PR/first-clear — its .length is exactly "how many times
    // this workoutId has been completed before", already scoped
    // per-workoutId, not global. This same reps total also now feeds the
    // aggregate `volumeKg` calc below (Sprint 27) — one correct reps
    // figure, reused, not two different interpretations of how many reps
    // were performed.
    //
    // Task 6 fix: computed with the REAL weightKg/gearCount (not a dummy
    // 1/1) and the array itself is kept (exerciseBreakdown), not just its
    // reps sum — HuntCompleteScreen now reads this directly instead of
    // independently re-fetching contentEngine.getWorkout(workoutId) and
    // recomputing, which is exactly what was silently re-deriving reps
    // from the CANONICAL structure for a structurally-customized (Custom
    // Hunt ladder/rounds/cycles) session and reporting the canonical
    // total instead of what was actually performed.
    // Task 3 (EMOM): for an open-ended workout (The Breaking), the real
    // completed-round count can differ from workout.rounds (a reference
    // value only, never a cap for these) — rungLaps.length is what
    // actually happened, same source ladder workouts already use here
    // (and for them it already equals workout.rounds, so this changes
    // nothing for that case).
    const actualRounds = rungLaps && rungLaps.length > 0 ? rungLaps.length : workout.rounds;
    // Optional post-hunt sets (push-ups, pull-ups) are real completed
    // exercises: they're part of the breakdown — and so of every statistic
    // derived from it — as bodyweight reps (0 kg under the volume
    // convention), added exactly once here. XP/rank below still read only
    // the prescribed workout, as before.
    const exerciseBreakdown = addExtraSetsToBreakdown(
      getExerciseBreakdown(
        workout,
        actualRounds,
        weightKg,
        gearCount,
        weightBKg,
        (exerciseId) => contentEngine.getExerciseLibraryEntry(exerciseId)
      ),
      extraSets,
      (exerciseId) => contentEngine.getExerciseLibraryEntry(exerciseId)
    );
    // XP continues to count completed workout-step reps. A combo step is
    // one prescribed rep even though its exercise statistics expand it
    // into one rep for each constituent movement. Statistics audit:
    // resolved per round via getWorkoutActualExercises (shared with
    // getExerciseBreakdown above) rather than a separate flat-list-times-
    // rounds sum, so a "legacy repeated Chain" workout (e.g. Atlas) no
    // longer double-counts — identical output for every other workout.
    const actualExercises = getWorkoutActualExercises(workout, actualRounds);
    // Complex Corrections milestone: xpRepFactor keeps a step's XP on its
    // previous basis when only its statistics changed — The Duelist's
    // Left ×5 + Right ×5 (10 reps in statistics) still count as the one
    // ×5/hand step they replaced, so the reward stays 150 reps, not 175.
    const workoutTotalReps = actualExercises.reduce(
      (sum, exercise) => sum + (exercise.targetReps ?? 0) * (exercise.cycles ?? 1) * (exercise.xpRepFactor ?? 1),
      0
    );
    const xp = calculateHuntXP({
      difficulty: workout.difficulty,
      actualWeightKg: weightKg,
      recommendedWeightKg: workout.gearWeightKg,
      gearCount,
      totalReps: workoutTotalReps,
      priorClearsOfThisWorkout: priorResults.length,
      rank,
      isPersonalRecord,
      isFirstClear,
    });

    const result: WorkoutResult & { uuid: string } = {
      id: `${workoutId}-${Date.now()}`,
      uuid: newUuid(),
      firstClearBonusXp: xp.firstClearBonus,
      voidedAt: null,
      // Facts completed below, once volume/streak are known (Cloud Save P3).
      progressionEpoch,
      monsterResetCount,
      volumeKg: null,
      trainingMinutes: null,
      streakAfter: null,
      tzOffsetMinutes: null,
      originDeviceUuid: null,
      originOrder: null,
      prBonusXp: xp.personalRecordBonus,
      repeatMultiplier: xp.repeatMultiplier,
      priorClearsSeen: priorResults.length,
      userId: LOCAL_USER_ID,
      workoutId,
      monsterId,
      huntId,
      completedAt: new Date().toISOString(),
      timeMinutes: Math.floor(elapsedSeconds / 60),
      timeSeconds: elapsedSeconds % 60,
      weightValueA: weightKg,
      weightValueB: weightBKg,
      weightUnit: 'kg',
      notes: null,
      xpAwarded: xp.total,
      difficulty: workout.difficulty,
      appVersion: APP_VERSION,
      rungLaps: rungLaps && rungLaps.length > 0 ? rungLaps : null,
      rpe: null,
      isCustomHunt: isCustomHunt ?? false,
      restSecondsUsed: isCustomHunt ? restSecondsUsed ?? null : null,
      structuralValueUsed: isCustomHunt ? structuralValueUsed ?? null : null,
      repsOverridesUsed: isCustomHunt ? repsOverridesUsed ?? null : null,
      // Optional post-Hunt exercises: stored exactly as the player built
      // them. They count in exerciseBreakdown (above) and every statistic
      // rebuilt from this row (resultWorkout.ts), never in rank/XP.
      // Empty array normalized to null — see WorkoutResult.extraSets.
      extraSets: extraSets && extraSets.length > 0 ? extraSets : null,
    };

    const huntsTotal = monster.hunts.length;
    const existingProgress = get().monsterProgress[monsterId] ?? {
      userId: LOCAL_USER_ID,
      monsterId,
      huntsCompleted: 0,
      huntsTotal,
      defeated: false,
    };
    const huntsCompleted = Math.min(existingProgress.huntsCompleted + 1, huntsTotal);
    const justDefeated = huntsCompleted >= huntsTotal && !existingProgress.defeated;
    const updatedProgress: MonsterProgress = {
      ...existingProgress,
      huntsCompleted,
      huntsTotal,
      defeated: huntsCompleted >= huntsTotal,
    };

    // Kettlebell weight audit: sums the SAME per-exercise breakdown
    // (exerciseBreakdown, computed above for XP/HuntSummary) rather than
    // a separate `weightKg * workout.gearCount * workoutTotalReps`
    // formula — that flat formula assumed every exercise in the workout
    // used both bells at the SAME weight, which is wrong for (a) a
    // workout mixing single- and double-bell exercises (e.g. Chimera —
    // see Exercise.usesGearCount) and (b) two genuinely different real
    // bell weights (16kg + 18kg summed, never `weightKg * 2`). One
    // corrected source of truth now feeds both this Chronicle aggregate
    // and the Victory screen's "Volume" stat (HuntSummary.volumeKg,
    // below) — they can no longer diverge.
    const volumeKg = exerciseBreakdown.reduce((sum, entry) => sum + entry.volumeKg, 0);
    const existingChronicle = get().chronicle;

    const now = new Date();
    const today = now.toDateString();
    const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000).toDateString();
    const lastActivityDay = existingChronicle?.updatedAt
      ? new Date(existingChronicle.updatedAt).toDateString()
      : null;

    let currentStreakDays = existingChronicle?.currentStreakDays ?? 0;
    if (lastActivityDay === today) {
      // Already trained today — streak doesn't advance twice in one day.
      currentStreakDays = Math.max(currentStreakDays, 1);
    } else if (lastActivityDay === yesterday) {
      currentStreakDays += 1;
    } else {
      currentStreakDays = 1;
    }
    const longestStreakDays = Math.max(existingChronicle?.longestStreakDays ?? 0, currentStreakDays);

    const updatedChronicle: Chronicle = {
      userId: LOCAL_USER_ID,
      totalWorkouts: (existingChronicle?.totalWorkouts ?? 0) + 1,
      totalHuntsCompleted: (existingChronicle?.totalHuntsCompleted ?? 0) + 1,
      totalMonstersDefeated: (existingChronicle?.totalMonstersDefeated ?? 0) + (justDefeated ? 1 : 0),
      totalVolumeKg: (existingChronicle?.totalVolumeKg ?? 0) + volumeKg,
      totalTrainingMinutes:
        (existingChronicle?.totalTrainingMinutes ?? 0) + Math.round(elapsedSeconds / 60),
      longestStreakDays,
      currentStreakDays,
      updatedAt: now.toISOString(),
    };

    const previousUser = get().user;
    const previousXP = previousUser?.totalXP ?? 0;
    const previousLevel = previousUser?.level ?? 1;
    // D3: on an account-linked install the first-clear bonus is pending —
    // recorded on the result and its claim, but not added to confirmed XP
    // (or the level) until the server accepts the claim. Unlinked installs
    // are unchanged: the bonus counts immediately.
    const installIsLinked = isFirstClear ? await SyncStateRepository.isLinked() : false;
    const pendingFirstClearBonus = installIsLinked ? xp.firstClearBonus : 0;
    const confirmedGain = xp.total - pendingFirstClearBonus;
    const newXP = previousXP + confirmedGain;
    const newLevel = getLevelForTotalXP(newXP);

    // Cloud Save Phase 1: result + monster progression + Chronicle +
    // XP/level (+ first-clear claim) commit in ONE SQLite transaction. If
    // any write fails, all of them roll back and this throws before any
    // in-memory state below changes — the database and the store can no
    // longer disagree after a crash or error mid-completion.
    // The exact amounts this hunt adds to the Chronicle, and the streak it
    // produced — stored on the result so totals can be rebuilt (D14).
    result.volumeKg = volumeKg;
    result.trainingMinutes = Math.round(elapsedSeconds / 60);
    result.streakAfter = currentStreakDays;
    result.tzOffsetMinutes = now.getTimezoneOffset();

    const { user: updatedUser, origin } = await persistHuntCompletion({
      result,
      monsterProgress: updatedProgress,
      chronicle: updatedChronicle,
      xpGained: confirmedGain,
      newLevel,
      firstClear: isFirstClear
        ? { stageKey, epoch: progressionEpoch, status: installIsLinked ? 'pending' : 'local_final' }
        : null,
    });

    const savedResult: WorkoutResult = { ...result, originDeviceUuid: origin.deviceUuid, originOrder: origin.order };

    const previousTitle = getHunterTitle(previousLevel);
    const title = getHunterTitle(newLevel);

    // Statistics audit: actualExercises (built above for workoutTotalReps)
    // is already the exact per-round-resolved list — reused here instead
    // of `workout.rounds * workout.exercises.length`, which overcounted a
    // "legacy repeated Chain" workout and ignored an open-ended EMOM
    // attempt's real round count.
    const totalExercises = actualExercises.length;

    set((state) => ({
      lastResult: savedResult,
      lastHuntSummary: {
        rank,
        xp,
        previousXP,
        newXP,
        previousLevel,
        newLevel,
        leveledUp: newLevel > previousLevel,
        title,
        previousTitle,
        titleChanged: title !== previousTitle,
        isPersonalRecord,
        isFirstClear,
        pendingFirstClearBonus,
        totalDamageDealt,
        criticalHits,
        totalRounds: workout.rounds,
        totalExercises,
        completionPercentage: 100,
        volumeKg,
        weightKg,
        // Kettlebell weight audit: was `workout.gearCount` — always the
        // CANONICAL gear count, wrong whenever Custom Hunt used a
        // different one (a 1-bell Custom Hunt on a gearCount:2 workout
        // would still report "2"). `gearCount` (already resolved above,
        // actualGearCount ?? workout.gearCount) is what this Hunt
        // actually used.
        weightBKg,
        gearCount: gearCount as 1 | 2,
        elapsedSeconds,
        rungLaps,
        exerciseBreakdown,
        comparablePreviousSeconds,
        isBetterThanComparable,
        resultId: result.id,
        encounterOutcome,
        encounterTargetSeconds: encounterTargetSeconds ?? null,
        isCustomHunt: isCustomHunt ?? false,
        extraSets: result.extraSets,
      },
      monsterProgress: { ...state.monsterProgress, [monsterId]: updatedProgress },
      chronicle: updatedChronicle,
      user: updatedUser ?? state.user,
    }));

    // Phase 2.11: persistent achievements. Checks ALL milestone
    // conditions independently (detectAllQualifyingMilestones), not just
    // the single one the Victory screen's banner will show — several of
    // these conditions (isFirstClear in particular) are never true again
    // on a later replay, so relying on the single-winner banner function
    // here could permanently miss a genuinely-earned achievement that a
    // higher-priority banner shadowed. unlockAchievements itself never
    // throws (storage errors are swallowed there, logged as "not
    // unlocked" rather than claimed) — this try/catch is defense in
    // depth only, so a completely unexpected failure here can never take
    // down an otherwise-successful Hunt completion.
    try {
      if (hunt) {
        const campaign = contentEngine.getCampaignForMonster(monsterId);
        const monsterProgressAfterThisHunt = { ...get().monsterProgress, [monsterId]: updatedProgress };
        const justCompletedCampaign = campaign
          ? isCampaignComplete(campaign, monsterProgressAfterThisHunt)
          : false;
        const qualifyingMilestones = detectAllQualifyingMilestones({
          isFirstClear,
          leveledUp: newLevel > previousLevel,
          previousLevel,
          rank,
          chronicle: updatedChronicle,
          huntOrder: hunt.order,
          monsterHuntCount: huntsTotal,
          justCompletedCampaign,
          priorResults,
          getWorkout: (id) => contentEngine.getWorkout(id),
        });
        if (qualifyingMilestones.length > 0) {
          await get().unlockAchievements(qualifyingMilestones, result.completedAt);
        }
      }
    } catch {
      // See comment above — never let achievement bookkeeping fail an
      // otherwise-successful Hunt completion.
    }

    // Cloud Save: the hunt is over once its result is saved — even while the results
    // screen still has the hunt screen mounted underneath — so sync no longer waits for
    // it, and this result is backed up right away (a no-op unless linked and enabled).
    setHuntActive(false);
    get().requestSync?.();
    return savedResult;
  }),

  getHuntStartContext: async (monsterId: string) => {
    const epoch = get().user?.progressionEpoch ?? 0;
    const monsterResetCount = await ProgressRepository.getMonsterResetCount(LOCAL_USER_ID, monsterId, epoch);
    return { epoch, monsterResetCount };
  },

  getResultsForHunt: async (huntId: string) => {
    return WorkoutRepository.getResultsForHunt(LOCAL_USER_ID, huntId);
  },

  getBestTimeSeconds: async (workoutId: string) => {
    const results = await WorkoutRepository.getResultsForWorkout(LOCAL_USER_ID, workoutId);
    if (results.length === 0) {
      return null;
    }
    const timesInSeconds = results.map((result) => result.timeMinutes * 60 + result.timeSeconds);
    return Math.min(...timesInSeconds);
  },

  getBestResult: async (workoutId: string) => {
    const results = await WorkoutRepository.getResultsForWorkout(LOCAL_USER_ID, workoutId);
    if (results.length === 0) {
      return null;
    }
    return results.reduce((best, current) => {
      const bestSeconds = best.timeMinutes * 60 + best.timeSeconds;
      const currentSeconds = current.timeMinutes * 60 + current.timeSeconds;
      return currentSeconds < bestSeconds ? current : best;
    });
  },

  getAllResults: async () => {
    return WorkoutRepository.getResultsForUser(LOCAL_USER_ID);
  },

  setResultRPE: async (resultId: string, rpe: number) => {
    await WorkoutRepository.updateRPE(resultId, rpe);
  },

  /** Task 10: mirrors setResultRPE exactly — see WorkoutRepository.updateNotes. */
  setResultNotes: async (resultId: string, notes: string | null) => {
    await WorkoutRepository.updateNotes(resultId, notes);
  },

  getHunterSummary: async () => {
    const results = await WorkoutRepository.getResultsForUser(LOCAL_USER_ID);
    if (results.length === 0) {
      return {
        favoriteMonsterId: null,
        favoriteWorkoutId: null,
        recentResult: null,
        weightPRKg: null,
        fastestHuntSeconds: null,
      };
    }

    const countBy = (key: 'monsterId' | 'workoutId'): string => {
      const counts = new Map<string, number>();
      results.forEach((result) => {
        const value = result[key];
        counts.set(value, (counts.get(value) ?? 0) + 1);
      });
      let topValue = results[0][key];
      let topCount = 0;
      counts.forEach((count, value) => {
        if (count > topCount) {
          topCount = count;
          topValue = value;
        }
      });
      return topValue;
    };

    const weightPRKg = Math.max(...results.map((r) => r.weightValueA + (r.weightValueB ?? 0)));
    const fastestHuntSeconds = Math.min(...results.map((r) => r.timeMinutes * 60 + r.timeSeconds));

    return {
      favoriteMonsterId: countBy('monsterId'),
      favoriteWorkoutId: countBy('workoutId'),
      // results are already ordered DESC by completedAt from the repository.
      recentResult: results[0],
      weightPRKg,
      fastestHuntSeconds,
    };
  },

  getAllExerciseStats: async () => {
    const [results, customResults] = await Promise.all([
      WorkoutRepository.getResultsForUser(LOCAL_USER_ID),
      CustomWorkoutRepository.getAllForUser(LOCAL_USER_ID),
    ]);
    const huntStats = computeAllExerciseStats(
      results,
      (workoutId) => contentEngine.getWorkout(workoutId),
      (exerciseName) => contentEngine.getExerciseLibraryEntryByName(exerciseName),
      (exerciseId) => contentEngine.getExerciseLibraryEntry(exerciseId)
    );
    // Correction Sprint 3: completed Custom Workouts are training too —
    // their movements join the same per-exercise records (and so Training
    // Balance and each exercise's Library page), read from their own table
    // and never written into any Hunt result. See customWorkoutStats.ts.
    return mergeCustomWorkoutExerciseStats(
      huntStats,
      customResults,
      (exerciseId) => contentEngine.getExerciseLibraryEntry(exerciseId),
      (exerciseName) => contentEngine.getExerciseLibraryEntryByName(exerciseName)
    );
  },

  getExerciseStatsById: async (exerciseId) => {
    const stats = await get().getAllExerciseStats();
    return findExerciseStats(stats, exerciseId);
  },

  getWeaknessProfile: async () => {
    const stats = await get().getAllExerciseStats();
    return computeWeaknessProfile(stats);
  },

  getAllExtraExerciseStats: async () => {
    const results = await WorkoutRepository.getResultsForUser(LOCAL_USER_ID);
    return computeAllExtraExerciseStats(results);
  },

  getExtraExerciseStatsById: async (exerciseId) => {
    const stats = await get().getAllExtraExerciseStats();
    return findExtraExerciseStats(stats, exerciseId);
  },
});
