import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, Animated, BackHandler, ScrollView, Pressable, Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect, useIsFocused, useNavigation } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { HuntStackParamList } from '../../navigation/types';
import { Button, GlassCard, AppBackground, ConfirmDialog } from '../../components/core';
import { WorkoutStructure } from '../../components/workout/WorkoutStructure';
import { EquipmentIcon } from '../../components/monster/EquipmentIcon';
import { MonsterPortraitImage } from '../../components/monster/MonsterPortraitImage';
import { ProgressBar } from '../../components/progress';
import { TimerWidget } from '../../components/workout';
import { contentEngine } from '../../../engines/content';
import { useWorkoutSession } from '../../../engines/session/useWorkoutSession';
import type { RoundLap } from '../../../engines/session/useWorkoutSession';
import { useBattleEngine, phaseLabel } from '../../../engines/battle/useBattleEngine';
import { isOpenEndedWorkout } from '../../../engines/battle/battlePlan';
import { applyGearVariants, normalizeSavedSetup, resolveGearCount } from '../../utils/equipmentRules';
import { hasRestBetweenRounds, withEncounterWindow } from '../../utils/roundTiming';
import { useAppStore } from '../../store';
import { setHuntActive } from '../../services/sync/engine';
import { getMonsterPortrait } from '../../constants/monsterPortraits';
import { scaleBattleConfigForCustomWorkout, buildCustomWorkout, getStructuralControlConfig } from '../../utils/customWorkoutStructure';
import {
  isEncounterLocked,
  getEncounterLockState,
  isEncounterAttemptSuccessful,
  isEmomEncounterAttemptSuccessful,
  EncounterLockState,
} from '../../utils/encounterLock';
import { useConditionalKeepAwake } from '../../utils/useConditionalKeepAwake';
import { getCombatPersonality, getAtmosphericColor } from '../../utils/bossPersonality';
import { restFlavorFor } from '../../utils/huntAtmosphere';
import { getRoundStats } from '../../utils/roundStats';
import { getWorkoutRoundExercises, groupWorkoutStructure, isAlternatingHandChain, sequenceEndNote } from '../../utils/workoutPresentation';
import { triggerHaptic } from '../../utils/haptics';
import { formatCount } from '../../utils/countFormat';
import { audioEngine } from '../../../engines/audio/AudioEngine';
import * as Haptics from 'expo-haptics';
import { Monster, Workout, ExtraExerciseSet, ExtraExerciseId } from '../../models';
import { EXTRA_EXERCISE_IDS } from '../../constants/extraExercises';
import { colors, controls, fontFamily, fontSize, letterSpacing, lineHeight, radii, spacing, glow } from '../../theme';
import { useResponsiveLayout } from '../../utils/useResponsiveLayout';
import { getActiveHuntDesktopMetrics } from '../../utils/responsiveLayout';
import { HUNT_SHORTCUT_HINTS, resolveHuntShortcut } from '../../utils/huntKeyboardShortcuts';
import { isEditableTarget, releaseWebFocus, useWebFullscreen } from '../../utils/webFullscreen';

type Props = NativeStackScreenProps<HuntStackParamList, 'ActiveHunt'>;

function formatClock(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return { minutes, seconds };
}

function exerciseDisplayName(exercise: Workout['exercises'][number]): string {
  return (exercise.displayName ?? exercise.name)
    .replace(/\s*\((?:Chain \d+\/\d+|Complex\s*[×x]\s*\d+)\)\s*$/i, '')
    .trim();
}

function sequenceMovementName(exercise: Workout['exercises'][number]): string {
  const name = exerciseDisplayName(exercise);
  return exercise.sequenceGroup
    ? name.replace(new RegExp(`^${exercise.sequenceGroup}\\s*[·:-]\\s*`, 'i'), '').trim()
    : name;
}

function exerciseTargetLabel(exercise: Workout['exercises'][number]): string {
  if (exercise.targetReps) return (exercise.cycles ?? 1) > 1 ? `×${exercise.targetReps} · ${exercise.cycles} cycles` : `×${exercise.targetReps}`;
  if (exercise.targetSteps) return `${exercise.targetSteps} steps`;
  if (exercise.targetDistanceFt) return `${exercise.targetDistanceFt} ft`;
  if (exercise.durationSeconds) return `${exercise.durationSeconds}s`;
  return '';
}

function RoundExerciseList({
  exercises,
  compact = false,
  dense = false,
  onExercisePress,
  displaySize = null,
}: {
  exercises: Workout['exercises'];
  compact?: boolean;
  /** 8+ rows: one size smaller again, so a long round still fits on one screen. */
  dense?: boolean;
  onExercisePress?: (exercise: Workout['exercises'][number], libraryExerciseId?: string) => void;
  /** Desktop Support: explicit sizes for the laptop layout; overrides compact/dense. */
  displaySize?: { name: number; target: number } | null;
}) {
  const textSize = displaySize
    ? { fontSize: displaySize.name, lineHeight: Math.round(displaySize.name * 1.25) }
    : dense ? styles.roundExerciseTextDense : compact ? styles.roundExerciseTextCompact : null;
  const targetSize = displaySize ? { fontSize: displaySize.target, lineHeight: Math.round(displaySize.name * 1.25) } : null;
  const indexSize = displaySize
    ? { fontSize: Math.round(displaySize.name * 0.72), lineHeight: Math.round(displaySize.name * 1.25), width: Math.round(displaySize.name * 1.3) }
    : null;
  return (
    <View style={[styles.roundExerciseList, (compact || dense) && styles.roundExerciseListCompact]}>
      {exercises.map((exercise, index) => (
        (() => {
          const rawName = sequenceMovementName(exercise);
          const isLongCycle = rawName.endsWith(' (Long Cycle)');
          const name = isLongCycle ? rawName.slice(0, -13) : rawName;
          return (
            <View key={`${exercise.id}-${index}`} style={styles.roundExerciseRow}>
              <Text style={[styles.roundExerciseIndex, (compact || dense) && styles.roundExerciseIndexCompact, indexSize]}>{index + 1}.</Text>
              {onExercisePress && exercise.components?.length && name.includes('→') ? (
                <View style={styles.inlineExerciseComponents}>
                  {exercise.components.map((component, componentIndex) => {
                    const componentName = contentEngine.getExerciseLibraryEntry(component.libraryExerciseId)?.name ?? component.libraryExerciseId;
                    // The arrow belongs to the movement before it, so a
                    // long combo wraps as "Double Clean →" / "Double Jerk"
                    // instead of stranding the arrow on its own line.
                    const isLast = componentIndex === exercise.components!.length - 1;
                    return (
                      <Pressable
                        key={component.libraryExerciseId}
                        onPress={() => onExercisePress(exercise, component.libraryExerciseId)}
                        accessibilityRole="link"
                      >
                        <Text style={[styles.roundExerciseName, styles.roundExerciseComponentName, isLongCycle && styles.roundExerciseNameInline, textSize]}>
                          {componentName}
                          {isLast ? '' : ' → '}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : onExercisePress ? (
                <Pressable
                  onPress={() => onExercisePress(exercise)}
                  accessibilityRole="link"
                  // The wrapper takes the name's place in the row, so it has
                  // to flex and shrink too — otherwise a long name (The
                  // Duelist's "… — Right") can't wrap and pushes its ×5 off
                  // the card at 320 px.
                  style={isLongCycle ? undefined : styles.roundExercisePressable}
                >
                  <Text style={[styles.roundExerciseName, isLongCycle && styles.roundExerciseNameInline, textSize]}>
                    {name}
                  </Text>
                </Pressable>
              ) : (
                <Text style={[styles.roundExerciseName, isLongCycle && styles.roundExerciseNameInline, textSize]}>
                  {name}
                </Text>
              )}
              {exerciseTargetLabel(exercise) ? (
                <Text
                  style={[
                    styles.roundExerciseTarget,
                    isLongCycle && styles.roundExerciseTargetInline,
                    textSize,
                    targetSize,
                  ]}
                >
                  {exerciseTargetLabel(exercise)}
                </Text>
              ) : null}
              {isLongCycle ? (
                <Text style={[styles.roundExerciseSuffix, textSize]}>
                  (Long Cycle)
                </Text>
              ) : null}
            </View>
          );
        })()
      ))}
    </View>
  );
}

// Desktop Support: the work / rest distinction on the laptop layout —
// a labelled, coloured banner and matching panel border (never colour
// alone). Existing palette tokens only.
type HudPhase = 'work' | 'rest' | 'ready' | 'paused' | 'complete';
const HUD_PHASE_META: Record<HudPhase, { label: string; color: string; icon: keyof typeof Ionicons.glyphMap }> = {
  work: { label: 'Work', color: colors.ember.base, icon: 'flame' },
  rest: { label: 'Rest', color: colors.gold, icon: 'hourglass-outline' },
  ready: { label: 'Get Ready', color: colors.bronze.active, icon: 'time-outline' },
  paused: { label: 'Paused', color: colors.text.secondary, icon: 'pause' },
  complete: { label: 'Hunt Complete', color: colors.gold, icon: 'trophy' },
};

const BONUS_LABELS: Record<string, string> = {
  perfect_execution: 'Perfect Execution',
  relentless_assault: 'Relentless Assault',
  personal_record: 'Personal Record',
  fast_finish: 'Fast Finish',
};

export function ActiveHuntScreen({ route, navigation }: Props) {
  const {
    monsterId,
    huntId,
    workoutId,
    weightKg,
    weightBKg,
    isCustomHunt,
    customGearCount,
    customRestSeconds,
    customWorkout,
    customStructuralValue,
    customRepsOverrides,
  } = route.params;
  const monster = contentEngine.getMonster(monsterId);
  const workout = contentEngine.getWorkout(workoutId);
  const hunt = contentEngine.getHunt(monsterId, huntId);
  const completeHunt = useAppStore((state) => state.completeHunt);
  const getBestTimeSeconds = useAppStore((state) => state.getBestTimeSeconds);
  const getResultsForHunt = useAppStore((state) => state.getResultsForHunt);
  const [isSaving, setIsSaving] = useState(false);
  // Phase 2.7: a completeHunt() persistence failure previously threw
  // silently — isSaving reset via `finally`, button went back to
  // "Finish Hunt", but nothing told the player why nothing happened. No
  // false success screen (navigate() only ever ran after a successful
  // await), but also no feedback at all. Same setError(null)/catch
  // pattern ForgeScreen and SettingsScreen already use elsewhere.
  const [saveError, setSaveError] = useState<string | null>(null);
  // Cloud Save Phase 1.2: isSaving disables the button only after React
  // re-renders, so a fast double tap can call onFinish twice. This ref is
  // set synchronously, so the second call returns before doing anything;
  // cleared in `finally`, so a failed save can be retried.
  const finishInFlight = useRef(false);
  // Cloud Save P3 (D5/D6): the campaign epoch and this monster's reset
  // count are captured when the hunt starts (this screen mounts) and saved
  // with the result — not read again at completion. Not visual.
  const getHuntStartContext = useAppStore((state) => state.getHuntStartContext);
  const huntStartRef = useRef<{ epoch: number; monsterResetCount: number | null } | null>(null);
  useEffect(() => {
    // Cloud Save P7: a sync waits while a hunt is in progress, so nothing changes under the player (D5).
    setHuntActive(true);
    return () => setHuntActive(false);
  }, []);
  useEffect(() => {
    let active = true;
    getHuntStartContext(monsterId)
      .then((context) => {
        if (active && huntStartRef.current === null) {
          huntStartRef.current = context;
        }
      })
      .catch(() => undefined); // completeHunt falls back to reading the same values at completion
    return () => {
      active = false;
    };
  }, [getHuntStartContext, monsterId]);
  const [previousBestSeconds, setPreviousBestSeconds] = useState<number | null>(null);

  useEffect(() => {
    getBestTimeSeconds(workoutId).then(setPreviousBestSeconds);
  }, [workoutId, getBestTimeSeconds]);

  // Encounter Lock (Custom Hunt merge): Encounter 1 (order === 1) is a
  // real choice — Canonical or Custom Hunt, exactly like before this
  // feature existed — so it has no lock state at all. Only order >= 2 is
  // locked, to the PREVIOUS encounter's own actual result (whichever
  // mode it used), fetched once up front so Finish Hunt can decide
  // success synchronously. See encounterLock.ts for the full derivation.
  const [lockState, setLockState] = useState<EncounterLockState>({
    targetSeconds: null,
    targetRounds: null,
    lockedConfig: null,
    isExact: true,
  });
  useEffect(() => {
    if (!monster || !hunt || !isEncounterLocked(hunt) || hunt.order === 1) {
      setLockState({ targetSeconds: null, targetRounds: null, lockedConfig: null, isExact: true });
      return;
    }
    const previousHunt = monster.hunts.find((h) => h.order === hunt.order - 1);
    const previousWorkout = previousHunt?.workoutId
      ? contentEngine.getWorkout(previousHunt.workoutId)
      : undefined;
    if (!previousHunt) {
      setLockState({ targetSeconds: null, targetRounds: null, lockedConfig: null, isExact: true });
      return;
    }
    getResultsForHunt(previousHunt.id).then((results) => {
      setLockState(getEncounterLockState(previousHunt, previousWorkout, results));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monster, hunt, getResultsForHunt]);

  // Bug #4 (real-device report): the bottom tab bar (Hunt/Timer/
  // Chronicle/Hunter/Forge) has no purpose mid-workout and was eating
  // vertical space the whole time. Hides only while this specific screen
  // is focused, via the standard React Navigation pattern of setting
  // options on the parent tab navigator — and restores it the moment
  // focus leaves (Quit -> HuntFailed, Finish -> HuntComplete both push a
  // new screen on top, which blurs this one and runs the cleanup below),
  // so HuntComplete/HuntFailed and every other tab keep the bar exactly
  // as before. No navigator structure changed, no other screen touched.
  useFocusEffect(
    useCallback(() => {
      const parentTabNavigator = navigation.getParent();
      parentTabNavigator?.setOptions({ tabBarStyle: { display: 'none' } });
      return () => parentTabNavigator?.setOptions({ tabBarStyle: undefined });
    }, [navigation])
  );

  if (!monster || !workout) {
    return (
      <AppBackground style={styles.container}>
        <SafeAreaView style={styles.safeArea} edges={['top']}>
          <View style={styles.missingState}>
            <Text style={styles.missingText}>This hunt is not yet available.</Text>
            <Button label="Go Back" onPress={() => navigation.goBack()} style={styles.missingButton} />
          </View>
        </SafeAreaView>
      </AppBackground>
    );
  }

  const isLocked = !!hunt && isEncounterLocked(hunt) && hunt.order > 1;
  // Same normalisation as Hunt Overview: an older one-bell setup for a
  // two-bell-only workout launches with two bells (normalizeSavedSetup).
  const lockedConfig = isLocked && lockState.lockedConfig && workout ? normalizeSavedSetup(workout, lockState.lockedConfig) : null;

  // Encounter Lock (Custom Hunt merge): order >= 2 uses ONLY the locked
  // config reconstructed from history above — every route param that
  // would otherwise carry a player choice (isCustomHunt, customGearCount,
  // customRestSeconds, customWorkout, customStructuralValue,
  // customRepsOverrides) is deliberately ignored here, since the UI
  // never offers them for a locked encounter to begin with (see
  // HuntOverviewScreen) — this is the actual enforcement point, not just
  // a UI nicety. Encounter 1 (or an unlocked Hunt) is completely
  // untouched from how Custom Hunt worked before this feature existed.
  // Task 2: when a structural control was changed, customWorkout is a
  // fully-built, self-consistent Workout (see buildCustomWorkout) —
  // useWorkoutSession/useBattleEngine below take it exactly as they'd
  // take the canonical one; neither engine is touched or aware this is
  // "custom." The battle config's hp is scaled the same proportion the
  // workout's own damage total scaled by, preserving this monster's
  // canonical hp/base-damage ratio (see scaleBattleConfigForCustomWorkout).
  // The canonical `workout`/`monster` objects looked up above are never
  // mutated — this only decides what gets passed down.
  // Encounter Lock: for order >= 2 with a locked CUSTOM configuration,
  // the exact same custom Workout is rebuilt from the locked
  // structuralValue/repsOverrides — never trusting route params' own
  // customWorkout (which reflects Hunt Overview's current UI state, not
  // necessarily this locked encounter's actual required shape).
  // A locked Custom Hunt may carry a structural value, per-step overrides
  // (reps, a carry's steps, a phase's reps — e.g. Behemoth, which has no
  // structural control at all), or both; any of them means the encounter
  // must be rebuilt, not run as canonical.
  const lockedHasOverrides = !!lockedConfig?.repsOverrides && Object.keys(lockedConfig.repsOverrides).length > 0;
  const effectiveCustomWorkout = lockedConfig
    ? lockedConfig.isCustomHunt && (lockedConfig.structuralValue !== null || lockedHasOverrides)
      ? buildCustomWorkout(
          workout,
          lockedConfig.structuralValue ?? getStructuralControlConfig(workout)?.canonical ?? 0,
          lockedConfig.repsOverrides ?? undefined
        )
      : undefined
    : customWorkout;
  // Equipment (Correction Sprint 2): the bell count the workout's rule
  // allows — fixed, or the player's choice for Behemoth / The Duelist,
  // whose one-bell hunt runs the one-bell variants of the double-bell steps.
  const effectiveGearCount = resolveGearCount(
    workout,
    lockedConfig ? lockedConfig.gearCount : isCustomHunt ? (customGearCount as 1 | 2 | undefined) : undefined
  );
  // Complex Corrections milestone: an EMOM workout runs this encounter's
  // own window (Leviathan 3:00 / 2:30 / 2:00) — canonical, Custom and
  // locked alike — and an EMOM or no-rest workout never rests.
  const effectiveWorkout = withEncounterWindow(applyGearVariants(effectiveCustomWorkout ?? workout, effectiveGearCount), hunt);
  const restApplies = hasRestBetweenRounds(workout);
  const plannedRestSeconds = !restApplies ? 0 : lockedConfig?.restSeconds ?? (isCustomHunt
    ? customRestSeconds ?? workout.restSeconds
    : hunt?.restSecondsOverride ?? workout.restSeconds);
  const effectiveMonster = effectiveCustomWorkout
    ? {
        ...monster,
        battle: scaleBattleConfigForCustomWorkout(workout, effectiveCustomWorkout, monster.battle),
      }
    : monster;

  return (
    <ActiveHuntSession
      monster={effectiveMonster}
      workout={effectiveWorkout}
      gearCount={effectiveGearCount}
      plannedRestSeconds={plannedRestSeconds}
      onExercisePress={(exercise, componentId) => {
        const libraryEntry = componentId
          ? contentEngine.getExerciseLibraryEntry(componentId)
          : exercise.libraryExerciseId
          ? contentEngine.getExerciseLibraryEntry(exercise.libraryExerciseId)
          : exercise.components?.[0]?.libraryExerciseId
            ? contentEngine.getExerciseLibraryEntry(exercise.components[0].libraryExerciseId)
            : contentEngine.getExerciseLibraryEntryByName(exercise.name);
        if (libraryEntry) navigation.navigate('ExerciseDetail', { exerciseId: libraryEntry.id });
      }}
      previousBestSeconds={previousBestSeconds}
      targetSeconds={isLocked ? lockState.targetSeconds : null}
      targetRounds={isLocked ? lockState.targetRounds : null}
      isSaving={isSaving}
      saveError={saveError}
      onFinish={async (elapsedSeconds, battleStats, rungLaps, extraSets) => {
        if (finishInFlight.current) {
          return;
        }
        finishInFlight.current = true;
        setIsSaving(true);
        setSaveError(null);
        try {
          // Encounter Lock: order>=2 must beat lockState.targetSeconds to
          // "count" at all. A slower attempt is never saved, never awards
          // XP, and never advances progress — it routes to the existing
          // no-save/no-XP/instant-retry HuntFailed screen (same handling
          // as quitting mid-hunt, different copy) instead of completeHunt.
          // Encounter 1 (or an unlocked Hunt) has no target and always
          // succeeds here, exactly as completion worked before this rule.
          if (hunt && (isLocked || hunt.minimumRoundsToComplete !== undefined)) {
            // Rounds are the metric only for an open-ended EMOM (The
            // Breaking). A fixed-round EMOM (Mammoth) always completes the
            // same rounds, so — like every other workout — time decides.
            const roundsAreTheMetric = isOpenEndedWorkout(workout);
            const succeeded = roundsAreTheMetric
              ? isEmomEncounterAttemptSuccessful(hunt, rungLaps?.length ?? 0, lockState.targetRounds)
              : isEncounterAttemptSuccessful(hunt, elapsedSeconds, lockState.targetSeconds);
            if (!succeeded) {
              navigation.replace('HuntFailed', {
                monsterId,
                huntId,
                workoutId,
                reason: roundsAreTheMetric ? 'fewer_rounds' : 'not_faster',
                targetSeconds: lockState.targetSeconds ?? undefined,
                elapsedSeconds,
                roundsCompleted: rungLaps?.length,
                targetRounds: lockState.targetRounds ?? hunt.minimumRoundsToComplete,
              });
              return;
            }
          }
          const effectiveIsCustomHunt = lockedConfig ? lockedConfig.isCustomHunt : !!isCustomHunt;
          await completeHunt({
            monsterId,
            huntId,
            workoutId,
            elapsedSeconds,
            totalDamageDealt: battleStats.totalDamageDealt,
            criticalHits: battleStats.criticalHits,
            actualWeightKg: lockedConfig ? lockedConfig.weightKg : weightKg,
            // Kettlebell weight audit: the second bell's real weight,
            // whichever source is in effect — never assumed equal to
            // actualWeightKg. undefined (not e.g. weightKg) for a
            // single-bell attempt, so completeHunt's own gearCount-based
            // fallback (mirrors actualWeightKg only when gearCount is 2
            // but nothing else was supplied) is what actually applies.
            actualWeightBKg: lockedConfig ? (lockedConfig.weightBKg ?? undefined) : weightBKg,
            actualGearCount: effectiveGearCount,
            isCustomHunt: effectiveIsCustomHunt,
            rungLaps,
            customWorkout: effectiveCustomWorkout,
            // Encounter Lock (Custom Hunt merge): snapshot the EXACT
            // configuration this result used, whichever encounter this
            // is — for order>=2 that's the locked config reconstructed
            // above (so a successful Encounter 3 can, in turn, be
            // reconstructed exactly by any future replay logic); for
            // Encounter 1 it's whatever the player actually chose on
            // Hunt Overview. Every field is simply omitted (undefined)
            // for a canonical result — completeHunt already stores null
            // in that case, never needed for reconstruction.
            restSecondsUsed: effectiveIsCustomHunt
              ? !restApplies
                ? 0
                : lockedConfig
                  ? lockedConfig.restSeconds
                  : customRestSeconds
              : undefined,
            structuralValueUsed: effectiveIsCustomHunt
              ? lockedConfig
                ? (lockedConfig.structuralValue ?? undefined)
                : customStructuralValue
              : undefined,
            repsOverridesUsed: effectiveIsCustomHunt
              ? lockedConfig
                ? (lockedConfig.repsOverrides ?? undefined)
                : customRepsOverrides
              : undefined,
            encounterTargetSeconds: isLocked ? lockState.targetSeconds : undefined,
            extraSets,
            startedUnderEpoch: huntStartRef.current?.epoch,
            startedUnderMonsterResetCount: huntStartRef.current ? huntStartRef.current.monsterResetCount : undefined,
          });
          navigation.navigate('HuntComplete', { monsterId, huntId, workoutId });
        } catch {
          setSaveError('Could not save your Hunt result. Try Finish Hunt again.');
        } finally {
          finishInFlight.current = false;
          setIsSaving(false);
        }
      }}
      onQuit={(stoppedAtRound) => {
        navigation.replace('HuntFailed', {
          monsterId,
          huntId,
          workoutId,
          stoppedAtRound,
        });
      }}
      onWindowExpired={(stoppedAtRound, roundsCompleted) => {
        // Fixed-round EMOM: the window ran out before the last required
        // round. Same "nothing saved, no XP, instant retry" handling as
        // quitting — the boss was not defeated.
        navigation.replace('HuntFailed', {
          monsterId,
          huntId,
          workoutId,
          stoppedAtRound,
          reason: 'window_expired',
          roundsCompleted,
          targetRounds: effectiveWorkout.rounds,
        });
      }}
    />
  );
}

interface ActiveHuntSessionProps {
  monster: Monster;
  workout: Workout;
  /** The bells this hunt uses (the workout's rule, or the player's pick for Behemoth / The Duelist). */
  gearCount: 1 | 2;
  plannedRestSeconds: number;
  onExercisePress: (exercise: Workout['exercises'][number], libraryExerciseId?: string) => void;
  previousBestSeconds: number | null;
  /**
   * Target-to-beat HUD chip: the exact same lockState.targetSeconds
   * ActiveHuntScreen already computes and relies on for pass/fail — null
   * whenever there's nothing to beat (Encounter 1, or the previous
   * encounter has no result yet), in which case the chip simply doesn't
   * render.
   */
  targetSeconds: number | null;
  targetRounds: number | null;
  isSaving: boolean;
  saveError: string | null;
  onFinish: (
    elapsedSeconds: number,
    battleStats: { totalDamageDealt: number; criticalHits: number },
    /** Sprint 23: per-rung lap times, only passed for `stepLabel: "Rung"` workouts. */
    rungLaps?: RoundLap[],
    /** Optional post-Hunt exercises the player added on the "Workout Complete" card, before confirming. */
    extraSets?: ExtraExerciseSet[]
  ) => void;
  onQuit: (stoppedAtRound: number) => void;
  /** A fixed-round EMOM attempt ran out of window time before its last round. */
  onWindowExpired: (stoppedAtRound: number, roundsCompleted: number) => void;
}

function ActiveHuntSession({
  monster,
  workout,
  gearCount,
  plannedRestSeconds,
  onExercisePress,
  previousBestSeconds,
  targetSeconds,
  targetRounds,
  isSaving,
  saveError,
  onFinish,
  onQuit,
  onWindowExpired,
}: ActiveHuntSessionProps) {
  const keepScreenAwake = useAppStore((state) => state.settings?.keepScreenAwake ?? false);
  useConditionalKeepAwake(keepScreenAwake);
  // Same `useNavigation<any>()` escape hatch WorkoutStructure.tsx already
  // uses — this component has no typed navigation prop of its own
  // (ActiveHuntScreen, the outer component, owns that), only needed here
  // for the extra-exercise rows' link into ExerciseDetailScreen.
  const navigation = useNavigation<any>();
  // Optional post-Hunt exercises: local to this screen instance, never
  // touches session/battle state — only read once, when Finish Hunt is
  // pressed (see the onFinish call below). Each added set gets its own
  // id so the list can be rendered/removed by key, same convention as
  // every other `${prefix}-${Date.now()}` id in this codebase.
  const [extraSets, setExtraSets] = useState<ExtraExerciseSet[]>([]);
  const [pendingExtraExerciseId, setPendingExtraExerciseId] = useState<ExtraExerciseId>(EXTRA_EXERCISE_IDS[0]);
  const [pendingExtraReps, setPendingExtraReps] = useState(10);
  const addExtraSet = useCallback(() => {
    setExtraSets((prev) => [
      ...prev,
      { id: `extra-${Date.now()}`, exerciseId: pendingExtraExerciseId, reps: pendingExtraReps },
    ]);
  }, [pendingExtraExerciseId, pendingExtraReps]);
  const removeExtraSet = useCallback((id: string) => {
    setExtraSets((prev) => prev.filter((set) => set.id !== id));
  }, []);
  const [quitDialogVisible, setQuitDialogVisible] = useState(false);
  const [quitRound, setQuitRound] = useState(1);
  const requestQuit = useCallback((round: number) => {
    setQuitRound(round);
    setQuitDialogVisible(true);
  }, []);
  const confirmQuit = useCallback(() => {
    setQuitDialogVisible(false);
    onQuit(quitRound);
  }, [onQuit, quitRound]);

  const battle = useBattleEngine(monster.battle, workout);
  const personality = getCombatPersonality(monster.personality, monster.accentColor);

  const session = useWorkoutSession(workout, {
    onRoundComplete: (info) => {
      battle.dispatch({
        type: 'ROUND_COMPLETED',
        round: info.round,
        durationSeconds: info.durationSeconds,
        exercises: info.exercises,
      });
    },
    onWorkoutComplete: (info) => {
      battle.dispatch({
        type: 'WORKOUT_COMPLETED',
        elapsedSeconds: info.elapsedSeconds,
        previousBestSeconds,
      });
    },
  });

  // QA audit finding: `gestureEnabled: false` (set on this route in
  // HuntStack.tsx) only disables iOS's swipe-back gesture — confirmed
  // directly in @react-navigation/native-stack's own type declarations
  // ("Only supported on iOS. @platform ios"). Nothing was intercepting
  // Android's hardware/gesture back button, so it silently popped this
  // screen with no confirmation at all, bypassing the existing "Abandon
  // Hunt?" dialog entirely. Reuses that exact same dialog (via the
  // onQuit prop this component already receives) rather than inventing
  // a new one. While the phase is 'complete' (HP already at 0, waiting
  // on the visible "Finish Hunt" tap), the back press is swallowed
  // instead — abandoning here would silently discard an already-won,
  // not-yet-saved result, which is worse than requiring the existing
  // button; there's no destructive "Abandon" action that makes sense
  // once the fight is already over.
  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        if (session.phase === 'complete') {
          return true;
        }
        requestQuit(session.currentRound);
        return true;
      });
      return () => subscription.remove();
    }, [session.phase, session.currentRound, requestQuit])
  );

  const elapsedClock = formatClock(session.elapsedSeconds);
  const restClock = formatClock(Math.max(plannedRestSeconds - session.restElapsedSeconds, 0));
  const transitionClock = formatClock(session.transitionRemainingSeconds);
  const roundClock = formatClock(session.currentRoundElapsedSeconds);
  const emomClock = formatClock(session.emomRemainingSeconds ?? 0);
  const roundStats = getRoundStats(session.laps, session.restLaps);
  // Sprint 23: content-driven label swap ("Round" -> "Rung" for the
  // Minotaur ladder). Absent on every other workout, so this is exactly
  // 'Round' everywhere else, unchanged from before this field existed.
  const stepLabel = workout.stepLabel ?? 'Round';
  const isRungWorkout = workout.stepLabel === 'Rung';
  // Same per-round history array ladder workouts already populate — EMOM
  // workouts need it too (it's how completed-round progression, Task 3,
  // is measured), so it's captured the same way rather than adding a
  // second tracking path.
  const capturesRoundLaps = isRungWorkout || !!workout.emomSeconds;
  // A ladder/"Rung" workout's rest (Minotaur, The Descent) is a nominal
  // 3-second content value, not a real prescribed recovery window — the
  // player actually rests as long as they choose, then presses Continue
  // whenever ready. A countdown against that nominal value hits 00:00
  // almost immediately and stops meaning anything. Showing the same
  // restElapsedSeconds the "Recovery so far" line below already reads
  // from — counting UP instead — answers the question that actually
  // matters here ("how long have I been resting?") without touching any
  // other workout's real, meaningful rest countdown.
  const restDisplayClock = isRungWorkout ? formatClock(session.restElapsedSeconds) : restClock;
  // Task 8 (dynamic exercise list density): purely structural, driven by
  // how many exercise rows the *current* round/section is actually about
  // to render — the exact thing that causes "excessive scrolling" for a
  // dense round like The Two-Faced's 10-item circuit or Atlas's 6-item
  // chain, vs. a normal 2-4 item round. No monster names involved, so
  // this scales automatically to any future workout with a big round.
  const currentRoundExercises = getWorkoutRoundExercises(workout, session.currentRound);
  const currentRoundExerciseCount = currentRoundExercises.length;
  const currentRoundGroups = groupWorkoutStructure(currentRoundExercises, workout.sequenceType);
  const repeatedFlatChain = workout.sequenceType === 'chain' && !workout.sections?.length &&
    currentRoundExercises.length < workout.exercises.length;
  const currentRoundStructure = currentRoundGroups.map((group) => ({
    ...group,
    label: repeatedFlatChain || isAlternatingHandChain(group.exercises)
      ? `Chain ×${workout.rounds}`
      : group.label,
  }));
  const compactSequencePreview = currentRoundExercises
    .slice(0, 5)
    .map(sequenceMovementName)
    .join('  ·  ');
  const sequencePreviewRemainder = Math.max(0, currentRoundExercises.length - 5);
  const exerciseListDensity: 'normal' | 'compact' | 'dense' =
    currentRoundExerciseCount >= 8 ? 'dense' : currentRoundExerciseCount >= 5 ? 'compact' : 'normal';
  const hpFraction = battle.maxHP > 0 ? battle.currentHP / battle.maxHP : 0;
  const wasCriticalHit = !!battle.lastDamage && battle.lastBonuses.length > 0;

  // --- Combat feedback: combo pulse (grows with streak, shatters on reset) ---
  const previousStreakRef = useRef(0);
  const comboAnim = useRef(new Animated.Value(0)).current;
  const [comboVisible, setComboVisible] = useState(false);
  const comboResetAnim = useRef(new Animated.Value(0)).current;
  const [comboResetVisible, setComboResetVisible] = useState(false);

  useEffect(() => {
    const previousStreak = previousStreakRef.current;
    if (battle.cleanStreak > previousStreak && battle.cleanStreak >= 2) {
      setComboVisible(true);
      comboAnim.setValue(0);
      Animated.sequence([
        Animated.spring(comboAnim, { toValue: 1, useNativeDriver: true, speed: 40, bounciness: 10 }),
        Animated.delay(650 * personality.animationPace),
        Animated.timing(comboAnim, { toValue: 0, duration: 300, useNativeDriver: true }),
      ]).start(() => setComboVisible(false));
    } else if (battle.cleanStreak === 0 && previousStreak >= 2) {
      // The streak broke — a quick "shatter" beat instead of just
      // silently vanishing, so losing a combo is felt, not just noticed.
      setComboResetVisible(true);
      comboResetAnim.setValue(1);
      Animated.timing(comboResetAnim, { toValue: 0, duration: 450, useNativeDriver: true }).start(() =>
        setComboResetVisible(false)
      );
    }
    previousStreakRef.current = battle.cleanStreak;
  }, [battle.cleanStreak, comboAnim, comboResetAnim]);

  // Growing glow: each additional clean streak scales the combo text up a
  // little further (capped), so a 6-streak visibly reads as bigger than a
  // 2-streak — same event, more presence.
  const comboScale = Math.min(1.4, 1 + Math.max(0, battle.cleanStreak - 2) * 0.06);

  // --- Combat feedback: damage/bonus pop + portrait shake on heavy hits ---
  const damageAnim = useRef(new Animated.Value(0)).current;
  const criticalAnim = useRef(new Animated.Value(0)).current;
  const bonusAnim = useRef(new Animated.Value(0)).current;
  const portraitShakeAnim = useRef(new Animated.Value(0)).current;
  const { animationPace, heavyHitThreshold, shakeDistance } = personality;
  useEffect(() => {
    if (!wasCriticalHit) return;
    criticalAnim.setValue(0);
    Animated.sequence([
      Animated.timing(criticalAnim, { toValue: 1, duration: 120, useNativeDriver: true }),
      Animated.delay(450 * animationPace),
      Animated.timing(criticalAnim, { toValue: 0, duration: 220, useNativeDriver: true }),
    ]).start();
  }, [battle.lastDamage, wasCriticalHit, animationPace, criticalAnim]);

  useEffect(() => {
    if (!battle.lastBonuses.length) return;
    bonusAnim.setValue(0);
    Animated.sequence([
      Animated.timing(bonusAnim, { toValue: 1, duration: 100, useNativeDriver: true }),
      Animated.delay(350 * animationPace),
      Animated.timing(bonusAnim, { toValue: 0, duration: 200, useNativeDriver: true }),
    ]).start();
  }, [battle.lastBonuses, animationPace, bonusAnim]);
  useEffect(() => {
    if (battle.lastDamage) {
      damageAnim.setValue(0);
      Animated.sequence([
        Animated.spring(damageAnim, { toValue: 1, useNativeDriver: true, speed: 50, bounciness: 8 }),
        Animated.delay(500 * animationPace),
        Animated.timing(damageAnim, { toValue: 0, duration: 400, useNativeDriver: true }),
      ]).start();

      const isHeavyHit = battle.lastDamage.amount / Math.max(1, battle.maxHP) >= heavyHitThreshold;
      if (isHeavyHit && shakeDistance > 0) {
        const pace = animationPace;
        portraitShakeAnim.setValue(0);
        Animated.sequence([
          Animated.timing(portraitShakeAnim, { toValue: 1, duration: 40 * pace, useNativeDriver: true }),
          Animated.timing(portraitShakeAnim, { toValue: -1, duration: 80 * pace, useNativeDriver: true }),
          Animated.timing(portraitShakeAnim, { toValue: 1, duration: 80 * pace, useNativeDriver: true }),
          Animated.timing(portraitShakeAnim, { toValue: 0, duration: 60 * pace, useNativeDriver: true }),
        ]).start();
      }

      if (wasCriticalHit) {
        triggerHaptic(Haptics.ImpactFeedbackStyle.Heavy);
      }
    }
    // personality is rebuilt with a new object reference on every render
    // (getCombatPersonality spreads a new object whenever the monster has
    // an accentColor, which all Campaign I monsters do) — depending on the
    // object itself re-ran this effect on every render, including the
    // once-per-second round/rest tick, restarting damageAnim before its
    // fade-out could ever finish and leaving the Critical Hit tag stuck
    // visible. Depending on the primitives actually used instead keeps
    // this effect tied only to real damage events, same as the phase-
    // banner and combo effects above already do.
  }, [battle.lastDamage, damageAnim, portraitShakeAnim, animationPace, heavyHitThreshold, shakeDistance, wasCriticalHit, battle.maxHP]);

  // --- HP feedback: flash on damage or phase change, pulse at low HP ---
  const hpFlashAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    hpFlashAnim.setValue(1);
    Animated.timing(hpFlashAnim, { toValue: 0, duration: 350, useNativeDriver: false }).start();
    // A phase change briefly interrupts the HP bar's own fill animation
    // with this flash, same as a damage hit — deliberately shared, not two
    // separate effects, so phase transitions read as part of the same
    // combat feedback language.
  }, [battle.lastDamage, battle.phaseIndex, hpFlashAnim]);

  const hpUrgency = hpFraction < 0.1 ? 'critical' : hpFraction < 0.3 ? 'low' : 'normal';
  const hpPulseAnim = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (hpUrgency === 'normal') {
      hpPulseAnim.setValue(1);
      return;
    }
    const duration = hpUrgency === 'critical' ? 350 : 600;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(hpPulseAnim, { toValue: 0.5, duration, useNativeDriver: false }),
        Animated.timing(hpPulseAnim, { toValue: 1, duration, useNativeDriver: false }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [hpUrgency, hpPulseAnim]);

  // --- Sound: mirrors the existing Timer feature's sequencing exactly
  // (start/rest/countdown/countdownUrgent/nextRound/finish) — the Hunt
  // flow never had any sound at all before Sprint 18. No new assets. ---
  const hasPlayedStartRef = useRef(false);
  useEffect(() => {
    if (!hasPlayedStartRef.current) {
      hasPlayedStartRef.current = true;
      audioEngine.playSound('start');
      triggerHaptic(Haptics.ImpactFeedbackStyle.Light);
    }
  }, []);

  // Countdown ticks (Sprint 21's new pre-round-1 countdown) reuse the same
  // cues rest-countdown already uses — a countdown is a countdown.
  useEffect(() => {
    if (session.phase !== 'countdown' || session.status !== 'active') {
      return;
    }
    const remaining = session.countdownRemaining;
    if (remaining === 5) {
      audioEngine.playSound('countdown');
    } else if (remaining > 0 && remaining <= 3) {
      audioEngine.playSound('countdownUrgent');
    }
  }, [session.phase, session.countdownRemaining, session.status]);

  // The moment the countdown ends and Round 1 actually begins — reuses
  // 'nextRound' (the same "here we go" cue already used between rounds),
  // rather than adding a new asset for what is conceptually the same event.
  const previousSessionPhaseRef = useRef(session.phase);
  useEffect(() => {
    if (previousSessionPhaseRef.current === 'countdown' && session.phase === 'round') {
      audioEngine.playSound('nextRound');
    }
    previousSessionPhaseRef.current = session.phase;
  }, [session.phase]);

  const previousAudioPhaseRef = useRef(session.phase);
  useEffect(() => {
    const previous = previousAudioPhaseRef.current;
    if (previous === 'round' && session.phase === 'resting') {
      audioEngine.playSound('rest');
    } else if (previous === 'transition' && session.phase === 'round') {
      audioEngine.playSound('nextRound');
    }
    previousAudioPhaseRef.current = session.phase;
  }, [session.phase]);

  // Fixed-round EMOM: the attempt ended with objectives unfinished — no
  // victory moment, straight to the failure screen (fires once).
  const hasReportedExpiryRef = useRef(false);
  useEffect(() => {
    if (session.isComplete && !session.objectivesComplete && !hasReportedExpiryRef.current) {
      hasReportedExpiryRef.current = true;
      onWindowExpired(session.currentRound, session.laps.length);
    }
  }, [session.isComplete, session.objectivesComplete, session.currentRound, session.laps.length, onWindowExpired]);

  const hasPlayedFinishRef = useRef(false);
  const [showDefeatOverlay, setShowDefeatOverlay] = useState(false);
  const defeatBackdropAnim = useRef(new Animated.Value(0)).current;
  const defeatTextAnim = useRef(new Animated.Value(0.85)).current;
  useEffect(() => {
    if (session.isComplete && session.objectivesComplete && !hasPlayedFinishRef.current) {
      hasPlayedFinishRef.current = true;
      audioEngine.playSound('finish');
      triggerHaptic(Haptics.ImpactFeedbackStyle.Medium);
      // Task 5 (Monster Defeated moment): reuses this exact same
      // "fires once on completion" guard rather than adding a second
      // tracking ref — same trigger the finish sound/haptic already use.
      // Built entirely from the Animated technique already used
      // throughout this screen (Animated.Value + Animated.timing/spring,
      // no new animation library): backdrop fades in over the portrait,
      // "MONSTER DEFEATED" scales up from 0.85→1 and fades in, holds
      // briefly, then the whole overlay fades out on its own —
      // pointerEvents="none" throughout, so it never blocks or delays
      // the real "Finish Hunt" flow underneath; the player can proceed
      // immediately if they want to, the overlay is purely a moment, not
      // a gate.
      setShowDefeatOverlay(true);
      defeatBackdropAnim.setValue(0);
      defeatTextAnim.setValue(0.85);
      Animated.sequence([
        Animated.timing(defeatBackdropAnim, { toValue: 1, duration: 220, useNativeDriver: true }),
        Animated.spring(defeatTextAnim, { toValue: 1, useNativeDriver: true, speed: 14, bounciness: 6 }),
        Animated.delay(950),
        Animated.timing(defeatBackdropAnim, { toValue: 0, duration: 400, useNativeDriver: true }),
      ]).start(() => setShowDefeatOverlay(false));
    }
  }, [session.isComplete, session.objectivesComplete, defeatBackdropAnim, defeatTextAnim]);

  // --- Desktop Support: laptop training display ---------------------------
  // A landscape window of at least 1024 px (see responsiveLayout.ts) gets
  // the two-panel layout rendered further below; phones keep the layout
  // above exactly as it was. Nothing here touches session, battle,
  // scoring or persistence — the same session actions are only reached
  // through bigger buttons and a few guarded shortcuts.
  const responsive = useResponsiveLayout();
  const isDesktopHud = responsive.isDesktop;
  const hudMetrics = getActiveHuntDesktopMetrics(responsive.width, responsive.height);
  const isShortHud = responsive.height < 680;
  const fullscreen = useWebFullscreen();
  const isScreenFocused = useIsFocused();
  const isPaused = session.status === 'paused';

  // The same calls the visible buttons make. releaseWebFocus() drops the
  // browser focus a mouse click leaves on the button, so a later Space or
  // Enter can't repeat the action (a no-op off the web).
  const runPrimaryAction = () => {
    if (session.status !== 'active') return;
    if (session.phase === 'resting') session.continueAfterRest();
    else if (session.phase === 'round') session.completeRound();
    else if (session.phase === 'countdown') session.skipCountdown();
    releaseWebFocus();
  };
  const togglePause = () => {
    if (isPaused) session.resume();
    else session.pause();
    releaseWebFocus();
  };

  const shortcutHandlerRef = useRef<(event: KeyboardEvent) => void>(() => undefined);
  shortcutHandlerRef.current = (event: KeyboardEvent) => {
    // Desktop layout only (where the shortcuts are listed on screen), and
    // never while another screen (e.g. Exercise Detail) sits on top.
    if (!isDesktopHud || !isScreenFocused) return;
    const action = resolveHuntShortcut(
      {
        key: event.key,
        shiftKey: event.shiftKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        repeat: event.repeat,
      },
      {
        phase: session.phase,
        isPaused,
        dialogOpen: quitDialogVisible,
        targetIsEditable: isEditableTarget(event.target),
        fullscreenSupported: fullscreen.supported,
      }
    );
    if (!action) return;
    // Handled here only: stop the key reaching a focused button too.
    event.preventDefault();
    event.stopPropagation();
    if (action === 'togglePause') togglePause();
    else if (action === 'primary') runPrimaryAction();
    else fullscreen.toggle();
  };
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return undefined;
    const onKeyDown = (event: KeyboardEvent) => shortcutHandlerRef.current(event);
    // Capture phase, so a handled shortcut never also activates whichever
    // button happens to have keyboard focus.
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  // Shared between the phone layout and the desktop layout below: the
  // target-to-beat chip, the floating combat feedback, and the
  // post-victory cards. Same JSX as before, only hoisted.
  const targetChip = isOpenEndedWorkout(workout) ? (
          targetRounds !== null ? (
            <View style={styles.targetChip}>
              <Ionicons name="flag" size={10} color={colors.ember.base} />
              <Text style={styles.targetChipLabel}>Target</Text>
              <Text style={styles.targetChipValue}>{`> ${targetRounds} rounds`}</Text>
            </View>
          ) : null
        ) : targetSeconds !== null ? (
          <View style={styles.targetChip}>
            <Ionicons name="flag" size={10} color={colors.ember.base} />
            <Text style={styles.targetChipLabel}>Target</Text>
            <Text style={styles.targetChipValue}>
              {'< '}
              {formatClock(targetSeconds).minutes}:
              {formatClock(targetSeconds).seconds.toString().padStart(2, '0')}
            </Text>
          </View>
        ) : null;

  const feedbackOverlay = !session.isComplete ? (
          <View
            style={[
              styles.feedbackAnchor,
              isDesktopHud && styles.desktopFeedbackAnchor,
              (session.phase === 'resting' || session.phase === 'transition') && styles.feedbackAnchorHidden,
            ]}
            pointerEvents="none"
          >
            <Animated.View
              style={[
                styles.damageFeedback,
                {
                  opacity: damageAnim,
                  transform: [
                    {
                      scale: damageAnim.interpolate({
                        inputRange: [0, 1],
                        outputRange: [0.88, wasCriticalHit ? 1.08 : 1],
                      }),
                    },
                  ],
                },
              ]}
            >
              {battle.lastDamage ? (
                <>
                  <Text style={[styles.damageText, wasCriticalHit && { color: personality.critColor }]}>
                    -{battle.lastDamage.amount}
                  </Text>
                  {battle.lastDamage.source === 'round' ? (
                    <Text style={styles.roundBonusLabel}>ROUND BONUS</Text>
                  ) : null}
                </>
              ) : null}
            </Animated.View>

            {wasCriticalHit ? (
              <Animated.Text
                style={[
                  styles.critTag,
                  { color: personality.critColor, opacity: criticalAnim },
                  {
                    transform: [
                      { scale: criticalAnim.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) },
                    ],
                  },
                ]}
              >
                CRITICAL HIT
              </Animated.Text>
            ) : null}

            {battle.lastBonuses.length ? (
              <Animated.View style={[styles.bonusRow, { opacity: bonusAnim }]}>
                {battle.lastBonuses.map((bonus) => (
                  <Text key={bonus.type} style={styles.bonusText}>
                    {BONUS_LABELS[bonus.type].toUpperCase()} +{bonus.amount}
                  </Text>
                ))}
              </Animated.View>
            ) : null}

            {comboVisible && !comboResetVisible ? (
              <Animated.Text
                style={[
                  styles.comboText,
                  {
                    opacity: comboAnim,
                    transform: [
                      {
                        scale: comboAnim.interpolate({
                          inputRange: [0, 1],
                        outputRange: [0.94, Math.min(1.05, comboScale)],
                        }),
                      },
                    ],
                  },
                ]}
              >
                COMBO x{battle.cleanStreak}
              </Animated.Text>
            ) : null}

            {comboResetVisible ? (
              <Animated.Text
                pointerEvents="none"
                style={[
                  styles.comboResetText,
                  {
                    opacity: comboResetAnim,
                    transform: [
                      {
                        scale: comboResetAnim.interpolate({ inputRange: [0, 1], outputRange: [1.3, 1] }),
                      },
                    ],
                  },
                ]}
              >
                COMBO BROKEN
              </Animated.Text>
            ) : null}
          </View>
        ) : null;

  const completeCards = (
          <>
          <GlassCard style={styles.completeCard} glow="lg">
            <Text style={styles.completeTitle}>Workout Complete</Text>
            <Text style={styles.completeCaption}>
              {formatCount(session.totalRounds, stepLabel.toLowerCase())} finished in {elapsedClock.minutes}:
              {elapsedClock.seconds.toString().padStart(2, '0')}
              {roundStats.fastestRoundSeconds !== null
                ? ` · Fastest ${stepLabel.toLowerCase()} ${formatClock(roundStats.fastestRoundSeconds).minutes}:${formatClock(
                    roundStats.fastestRoundSeconds
                  ).seconds.toString().padStart(2, '0')}`
                : ''}
            </Text>
          </GlassCard>

          {/*
            Optional post-Hunt exercises — reuses the same compact
            stepper chrome HuntOverviewScreen's WeightStepper and
            CustomWorkoutBuilderScreen's exercise rows already established
            (small +/- buttons, trash-outline remove icon), rather than
            inventing a new pattern. Purely additive: adding nothing here
            and pressing Finish Hunt behaves exactly as it always has.
          */}
          <GlassCard style={styles.extraExercisesCard}>
            <Text style={styles.sectionLabel}>Extra Exercises (Optional)</Text>
            {extraSets.length > 0 ? (
              <View style={styles.extraSetList}>
                {extraSets.map((set) => {
                  const libraryEntry = contentEngine.getExerciseLibraryEntry(set.exerciseId);
                  const exerciseName = libraryEntry?.name ?? set.exerciseId;
                  return (
                    <View key={set.id} style={styles.extraSetRow}>
                      {/*
                        Library integration: the name is now a real link
                        into ExerciseDetailScreen (the same navigation
                        pattern every other exercise name in this app
                        already uses — WorkoutStructure, Hunt Overview's
                        preview list) now that each extra exercise is a
                        real content/exercises/library.json entry, not
                        just a label. The remove action stays a separate
                        sibling Pressable, same shape as ForgeScreen's own
                        name-link + trash-icon rows.
                      */}
                      {libraryEntry ? (
                        <Pressable
                          onPress={() => navigation.navigate('ExerciseDetail', { exerciseId: libraryEntry.id })}
                          accessibilityRole="link"
                          style={styles.extraSetNameLink}
                        >
                          <Text style={styles.extraSetText}>
                            {exerciseName} · {set.reps} reps
                          </Text>
                          <Ionicons name="information-circle-outline" size={14} color={colors.text.muted} />
                        </Pressable>
                      ) : (
                        <Text style={styles.extraSetText}>
                          {exerciseName} · {set.reps} reps
                        </Text>
                      )}
                      <Pressable
                        onPress={() => removeExtraSet(set.id)}
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel={`Remove ${exerciseName} set`}
                      >
                        <Ionicons name="trash-outline" size={18} color={colors.text.muted} />
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            ) : null}

            <View style={styles.extraExercisePickerRow}>
              {EXTRA_EXERCISE_IDS.map((id) => {
                const name = contentEngine.getExerciseLibraryEntry(id)?.name ?? id;
                return (
                  <Pressable
                    key={id}
                    onPress={() => setPendingExtraExerciseId(id)}
                    style={[
                      styles.extraExerciseChip,
                      pendingExtraExerciseId === id && styles.extraExerciseChipActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.extraExerciseChipText,
                        pendingExtraExerciseId === id && styles.extraExerciseChipTextActive,
                      ]}
                    >
                      {name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.extraRepsRow}>
              <Text style={styles.extraSetText}>Reps</Text>
              <View style={styles.extraRepsStepperRow}>
                <Pressable
                  onPress={() => setPendingExtraReps((r) => Math.max(1, r - 1))}
                  hitSlop={8}
                  style={styles.extraRepsStepButton}
                  accessibilityRole="button"
                  accessibilityLabel="Decrease reps"
                >
                  <Ionicons name="remove" size={14} color={colors.bronze.base} />
                </Pressable>
                <Text style={styles.extraRepsValue}>{pendingExtraReps}</Text>
                <Pressable
                  onPress={() => setPendingExtraReps((r) => Math.min(100, r + 1))}
                  hitSlop={8}
                  style={styles.extraRepsStepButton}
                  accessibilityRole="button"
                  accessibilityLabel="Increase reps"
                >
                  <Ionicons name="add" size={14} color={colors.bronze.base} />
                </Pressable>
              </View>
            </View>

            <Button label="+ Add Set" variant="secondary" onPress={addExtraSet} style={styles.extraAddButton} />
          </GlassCard>
          </>
  );

  if (isDesktopHud) {
    const hudPhase: HudPhase =
      session.phase === 'complete'
        ? 'complete'
        : isPaused
          ? 'paused'
          : session.phase === 'resting'
            ? 'rest'
            : session.phase === 'round'
              ? 'work'
              : 'ready';
    const phaseMeta = HUD_PHASE_META[hudPhase];
    const openEnded = isOpenEndedWorkout(workout);
    const roundCounter = openEnded
      ? `${stepLabel} ${session.currentRound}`
      : `${stepLabel} ${session.currentRound} / ${session.totalRounds}`;
    const totalLabel = `${elapsedClock.minutes}:${elapsedClock.seconds.toString().padStart(2, '0')}`;
    // Movement names size to the room the sequence panel actually has:
    // as large as fits the round's rows (plus group headings) without
    // scrolling, capped so a two-movement round doesn't become a poster,
    // floored so a long chain stays readable (it scrolls inside the panel).
    const groupCount = currentRoundStructure.length;
    const listHeight = responsive.height - (session.phase === 'round' ? 340 : 250);
    const fittedName = Math.floor(listHeight / (Math.max(1, currentRoundExerciseCount) + groupCount * 1.6) / 1.4);
    const nameSize = Math.max(18, Math.min(Math.round(hudMetrics.movementNameSize * 1.5), fittedName));
    const upNextSize = { fontSize: Math.max(fontSize.lg, Math.round(hudMetrics.movementNameSize * 0.75)) };
    const sequenceSize = {
      name: nameSize,
      target: Math.round(nameSize * (hudMetrics.movementTargetSize / hudMetrics.movementNameSize)),
    };
    const isRecovery = session.phase === 'resting' || session.phase === 'transition';
    const sectionTitle = workout.sections?.[session.currentRound - 1]?.label ?? `${stepLabel} ${session.currentRound}`;
    const panelEyebrow =
      session.phase === 'countdown'
        ? `First ${stepLabel.toLowerCase()}`
        : isRecovery
          ? `Next ${stepLabel.toLowerCase()}`
          : `Current ${stepLabel.toLowerCase()}`;

    // "What comes next" while working: the following round (or the final-
    // round note). Read from the same workout data the rest screen
    // already previews — nothing new is computed about the workout.
    const isFinalRound = !openEnded && session.currentRound >= session.totalRounds;
    const nextRoundNumber = session.currentRound + 1;
    const nextRoundExercises = isFinalRound ? [] : getWorkoutRoundExercises(workout, nextRoundNumber);
    const sequenceSignature = (list: Workout['exercises']) =>
      list.map((exercise) => `${sequenceMovementName(exercise)}|${exerciseTargetLabel(exercise)}`).join(';');
    const nextIsSameSequence = !isFinalRound && sequenceSignature(nextRoundExercises) === sequenceSignature(currentRoundExercises);
    const nextRoundTitle = workout.sections?.[nextRoundNumber - 1]?.label ?? `${stepLabel} ${nextRoundNumber}`;
    const restLabel = plannedRestSeconds > 0
      ? `Rest ${formatClock(plannedRestSeconds).minutes}:${formatClock(plannedRestSeconds).seconds.toString().padStart(2, '0')}  →  `
      : '';
    const nextSummary = nextRoundExercises
      .map((exercise) => {
        const target = exerciseTargetLabel(exercise);
        return target ? `${sequenceMovementName(exercise)} ${target}` : sequenceMovementName(exercise);
      })
      .join('  ·  ');

    const timer =
      session.phase === 'complete'
        ? { label: 'Total time', minutes: elapsedClock.minutes, seconds: elapsedClock.seconds }
        : session.phase === 'countdown'
          ? { label: 'Starting in', minutes: 0, seconds: session.countdownRemaining }
          : session.isResting
            ? { label: isRungWorkout ? 'Resting' : 'Rest remaining', minutes: restDisplayClock.minutes, seconds: restDisplayClock.seconds }
            : session.phase === 'transition'
              ? { label: `${stepLabel} ${session.currentRound} starts in`, minutes: transitionClock.minutes, seconds: transitionClock.seconds }
              : workout.emomSeconds
                ? { label: 'Window remaining', minutes: emomClock.minutes, seconds: emomClock.seconds }
                : { label: `${stepLabel} time`, minutes: roundClock.minutes, seconds: roundClock.seconds };

    const primaryButton =
      session.phase === 'complete' ? (
        <Button
          label={isSaving ? 'Saving…' : 'Finish Hunt'}
          onPress={() =>
            onFinish(
              session.elapsedSeconds,
              { totalDamageDealt: battle.totalDamageDealt, criticalHits: battle.criticalHitCount },
              capturesRoundLaps ? session.laps : undefined,
              extraSets.length > 0 ? extraSets : undefined
            )
          }
          disabled={isSaving}
          style={[styles.desktopPrimaryButton, { minHeight: hudMetrics.primaryButtonHeight }]}
          labelStyle={styles.desktopPrimaryLabel}
        />
      ) : session.phase === 'countdown' ? (
        <Button
          label="Skip countdown"
          variant="secondary"
          onPress={() => {
            session.skipCountdown();
            releaseWebFocus();
          }}
          style={[styles.desktopPrimaryButton, { minHeight: hudMetrics.primaryButtonHeight }]}
          labelStyle={styles.desktopPrimaryLabel}
        />
      ) : session.phase === 'transition' ? (
        <Button
          label={`Starting in ${session.transitionRemainingSeconds}`}
          onPress={session.continueAfterRest}
          disabled
          style={[styles.desktopPrimaryButton, { minHeight: hudMetrics.primaryButtonHeight }]}
          labelStyle={styles.desktopPrimaryLabel}
        />
      ) : (
        <Button
          label={session.isResting ? 'Continue' : workout.sequenceType === 'chain' ? 'Complete Chain' : 'Round Complete'}
          onPress={runPrimaryAction}
          disabled={session.status !== 'active'}
          style={[styles.desktopPrimaryButton, { minHeight: hudMetrics.primaryButtonHeight }]}
          labelStyle={styles.desktopPrimaryLabel}
        />
      );

    const sequenceList = (exercises: Workout['exercises'], structure: typeof currentRoundStructure) =>
      structure.length > 0 ? (
        <WorkoutStructure
          groups={structure}
          endNote={sequenceEndNote(workout)}
          hud
          displaySize={sequenceSize}
          onExercisePress={onExercisePress}
        />
      ) : (
        <RoundExerciseList exercises={exercises} displaySize={sequenceSize} onExercisePress={onExercisePress} />
      );

    return (
      <AppBackground style={styles.container} atmosphericColor={getAtmosphericColor(monster.personality, monster.accentColor)}>
        <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
          {showDefeatOverlay ? (
            <Animated.View pointerEvents="none" style={[styles.defeatOverlay, { opacity: defeatBackdropAnim }]}>
              <View style={styles.defeatOverlayRule} />
              <Animated.Text style={[styles.defeatOverlayText, { color: colors.ember.glow, transform: [{ scale: defeatTextAnim }] }]}>
                Monster Defeated
              </Animated.Text>
              <View style={styles.defeatOverlayRule} />
            </Animated.View>
          ) : null}

          <View style={[styles.desktopRoot, responsive.frame('hud')]}>
            {/* Boss strip: the hunt's identity and HP in one slim row, so the
                height goes to the sequence and the timer. */}
            <View style={styles.desktopBossStrip}>
              <Animated.View
                style={[
                  styles.desktopPortrait,
                  { borderColor: personality.accentColor },
                  {
                    transform: [
                      {
                        translateX: portraitShakeAnim.interpolate({
                          inputRange: [-1, 0, 1],
                          outputRange: [-personality.shakeDistance, 0, personality.shakeDistance],
                        }),
                      },
                    ],
                  },
                ]}
              >
                {getMonsterPortrait(monster.portraitAsset) ? (
                  <MonsterPortraitImage source={getMonsterPortrait(monster.portraitAsset)!} style={styles.portraitImage} />
                ) : (
                  <Text style={styles.desktopPortraitInitial}>{monster.name.charAt(0)}</Text>
                )}
              </Animated.View>
              <View style={styles.desktopBossIdentity}>
                <Text style={styles.desktopMonsterName} numberOfLines={1}>{monster.name}</Text>
                <Text style={[styles.desktopBossPhase, { color: personality.accentColor }]} numberOfLines={1}>
                  {battle.totalDamageDealt > 0 ? phaseLabel(battle.phaseIndex).toUpperCase() : 'THE HUNT BEGINS'}
                </Text>
              </View>
              <View style={styles.desktopHpColumn}>
                <View style={styles.hpBarWrap}>
                  <ProgressBar progress={hpFraction} fillColor={personality.hpBarColor} trackColor={colors.charcoal.raised} height={10} style={styles.hpBar} />
                  <Animated.View pointerEvents="none" style={[styles.hpFlashOverlay, { opacity: hpFlashAnim, backgroundColor: personality.critColor }]} />
                  {hpUrgency !== 'normal' ? (
                    <Animated.View
                      pointerEvents="none"
                      style={[
                        styles.hpUrgentGlow,
                        {
                          opacity: hpPulseAnim.interpolate({ inputRange: [0.5, 1], outputRange: [0.55, 0] }),
                          borderColor: hpUrgency === 'critical' ? colors.blood : colors.ember.base,
                        },
                      ]}
                    />
                  ) : null}
                </View>
                <Text style={styles.desktopHpValue}>
                  {Math.ceil(battle.currentHP)} / {battle.maxHP} HP
                </Text>
              </View>
              {targetChip}
              {fullscreen.supported ? (
                <Pressable
                  onPress={() => {
                    fullscreen.toggle();
                    releaseWebFocus();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={fullscreen.active ? 'Exit fullscreen' : 'Enter fullscreen'}
                  style={(state) => [styles.desktopFullscreenButton, (state as { hovered?: boolean }).hovered && styles.desktopFullscreenButtonHovered]}
                >
                  <Ionicons name={fullscreen.active ? 'contract-outline' : 'expand-outline'} size={18} color={colors.bronze.active} />
                  <Text style={styles.desktopFullscreenText}>{fullscreen.active ? 'Exit fullscreen' : 'Fullscreen'}</Text>
                </Pressable>
              ) : null}
              {feedbackOverlay}
            </View>

            <View style={styles.desktopColumns}>
              {/* Left: what to do — the round's movements and reps, then what follows. */}
              <GlassCard style={styles.desktopSequencePanel} glow="md">
                {session.phase === 'complete' ? (
                  <ScrollView style={styles.desktopScroll} contentContainerStyle={styles.desktopCompleteContent}>
                    {completeCards}
                  </ScrollView>
                ) : (
                  <>
                    <View style={styles.desktopPanelHeader}>
                      <Text style={styles.desktopEyebrow}>{panelEyebrow}</Text>
                      <Text style={[styles.desktopSectionTitle, sectionTitle.length > 24 && styles.desktopSectionTitleLong]} numberOfLines={2}>
                        {sectionTitle}
                      </Text>
                    </View>
                    <ScrollView style={styles.desktopScroll} contentContainerStyle={styles.desktopSequenceContent} showsVerticalScrollIndicator>
                      {sequenceList(currentRoundExercises, currentRoundStructure)}
                    </ScrollView>
                    {session.phase === 'round' ? (
                      <View style={styles.desktopUpNext}>
                        <Text style={styles.desktopEyebrow}>Up next</Text>
                        {isFinalRound ? (
                          <Text style={styles.desktopUpNextTitle}>Final {stepLabel.toLowerCase()} — complete it to finish the hunt</Text>
                        ) : (
                          <>
                            <Text style={styles.desktopUpNextTitle} numberOfLines={1}>
                              {restLabel}{nextRoundTitle}
                            </Text>
                            <Text style={[styles.desktopUpNextBody, upNextSize, { lineHeight: Math.round(upNextSize.fontSize * 1.3) }]} numberOfLines={2}>
                              {nextIsSameSequence ? 'Same sequence' : nextSummary}
                            </Text>
                          </>
                        )}
                      </View>
                    ) : null}
                  </>
                )}
              </GlassCard>

              {/* Right: state and time, read at a glance — then the controls. */}
              <GlassCard style={[styles.desktopStatusPanel, { borderColor: `${phaseMeta.color}66` }]}>
                <ScrollView style={styles.desktopScroll} contentContainerStyle={styles.desktopStatusContent}>
                  <View style={[styles.desktopPhaseBanner, { borderColor: phaseMeta.color, backgroundColor: `${phaseMeta.color}1F` }]}>
                    <Ionicons name={phaseMeta.icon} size={22} color={phaseMeta.color} />
                    <Text style={[styles.desktopPhaseText, { color: phaseMeta.color }]}>{phaseMeta.label}</Text>
                  </View>

                  <TimerWidget
                    label={timer.label}
                    minutes={timer.minutes}
                    seconds={timer.seconds}
                    isRunning={session.status === 'active' && session.phase !== 'complete'}
                    hero
                    digitSize={hudMetrics.timerDigitSize}
                    accentColor={`${phaseMeta.color}88`}
                  />

                  <View style={styles.desktopMetaRow}>
                    <Text style={styles.desktopRoundCounter}>{roundCounter}</Text>
                    <Text style={styles.desktopTotal}>Total {totalLabel}</Text>
                  </View>

                  {session.phase === 'countdown' ? (
                    <View style={styles.desktopEquipment}>
                      <EquipmentIcon rule={{ kind: 'fixed', gearCount }} variant="inline" />
                    </View>
                  ) : null}

                  {isRecovery ? (
                    <View style={styles.desktopRecoveryNotes}>
                      {!isShortHud ? (
                        <Text style={[styles.restFlavor, styles.desktopRestFlavor]}>
                          {session.phase === 'resting'
                            ? restFlavorFor(workout.id + '-' + session.currentRound)
                            : 'Return to the bells and get into position.'}
                        </Text>
                      ) : null}
                      {roundStats.previousRoundSeconds !== null ? (
                        <Text style={styles.desktopNote}>
                          Previous {stepLabel.toLowerCase()}: {formatClock(roundStats.previousRoundSeconds).minutes}:
                          {formatClock(roundStats.previousRoundSeconds).seconds.toString().padStart(2, '0')}
                        </Text>
                      ) : null}
                      {roundStats.averageRestSeconds !== null ? (
                        <Text style={styles.desktopNote}>
                          Recovery so far: {formatClock(roundStats.totalRestSeconds).minutes}:
                          {formatClock(roundStats.totalRestSeconds).seconds.toString().padStart(2, '0')} total · avg{' '}
                          {formatClock(roundStats.averageRestSeconds).minutes}:
                          {formatClock(roundStats.averageRestSeconds).seconds.toString().padStart(2, '0')}
                        </Text>
                      ) : null}
                    </View>
                  ) : null}

                  <View style={styles.desktopSpacer} />

                  {primaryButton}
                  {session.phase === 'complete' && saveError ? <Text style={styles.saveErrorText}>{saveError}</Text> : null}
                  {session.phase !== 'complete' ? (
                    <View style={styles.desktopSecondaryRow}>
                      <View style={styles.actionButtonWrap}>
                        <Button
                          label={isPaused ? 'Resume' : 'Pause'}
                          variant={isPaused ? 'primary' : 'secondary'}
                          onPress={togglePause}
                          style={[styles.actionButton, { minHeight: hudMetrics.secondaryButtonHeight }]}
                        />
                      </View>
                      <View style={styles.actionButtonWrap}>
                        <Button
                          label="Quit"
                          variant="destructive"
                          onPress={() => {
                            releaseWebFocus();
                            requestQuit(session.currentRound);
                          }}
                          style={[styles.actionButton, { minHeight: hudMetrics.secondaryButtonHeight }]}
                        />
                      </View>
                    </View>
                  ) : null}
                  {session.phase !== 'complete' && responsive.isWeb && !isShortHud ? (
                    <View style={styles.desktopShortcuts}>
                      {HUNT_SHORTCUT_HINTS.filter((hint) => !hint.requiresFullscreen || fullscreen.supported).map((hint) => (
                        <Text key={hint.keys} style={styles.desktopShortcutText}>
                          <Text style={styles.desktopShortcutKey}>{hint.keys}</Text> {hint.label}
                        </Text>
                      ))}
                    </View>
                  ) : null}
                </ScrollView>
              </GlassCard>
            </View>
          </View>
        </SafeAreaView>
        <ConfirmDialog
          visible={quitDialogVisible}
          title="Abandon Hunt?"
          message="The boss will be marked as undefeated. No experience will be awarded, and this attempt will not be saved."
          cancelLabel="Continue"
          confirmLabel="Abandon"
          onCancel={() => setQuitDialogVisible(false)}
          onConfirm={confirmQuit}
        />
      </AppBackground>
    );
  }

  return (
    <AppBackground
      style={styles.container}
      atmosphericColor={getAtmosphericColor(monster.personality, monster.accentColor)}
    >
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      {showDefeatOverlay ? (
        // The transient defeat title does not block the finishing controls.
        <Animated.View pointerEvents="none" style={[styles.defeatOverlay, { opacity: defeatBackdropAnim }]}>
          <View style={styles.defeatOverlayRule} />
          <Animated.Text
            style={[
              styles.defeatOverlayText,
              { color: colors.ember.glow, transform: [{ scale: defeatTextAnim }] },
            ]}
          >
            Monster Defeated
          </Animated.Text>
          <View style={styles.defeatOverlayRule} />
        </Animated.View>
      ) : null}

      <ScrollView
        style={styles.trainingHud}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator
        keyboardShouldPersistTaps="handled"
      >
        {/* Boss */}
        {/* Boss portrait and status. */}
        <View style={styles.portraitContainer}>
          <Animated.View
            style={[
              styles.portrait,
              glow.md,
              { borderColor: personality.accentColor },
              {
                transform: [
                  {
                    translateX: portraitShakeAnim.interpolate({
                      inputRange: [-1, 0, 1],
                      outputRange: [-personality.shakeDistance, 0, personality.shakeDistance],
                    }),
                  },
                ],
              },
            ]}
          >
            {getMonsterPortrait(monster.portraitAsset) ? (
              <MonsterPortraitImage
                source={getMonsterPortrait(monster.portraitAsset)!}
                style={styles.portraitImage}
              />
            ) : (
              <Text style={styles.portraitInitial}>{monster.name.charAt(0)}</Text>
            )}
          </Animated.View>

        </View>
        <View style={styles.monsterHeader}>
          <Text style={styles.monsterName} numberOfLines={2}>{monster.name}</Text>
          {battle.totalDamageDealt > 0 ? (
            <View style={styles.portraitStatusPill} pointerEvents="none">
              <Text style={[styles.portraitStatusText, { color: personality.accentColor }]} numberOfLines={1}>
                {phaseLabel(battle.phaseIndex).toUpperCase()}
              </Text>
            </View>
          ) : null}
        </View>
        <View style={styles.hpBarWrap}>
          <ProgressBar
            progress={hpFraction}
            fillColor={personality.hpBarColor}
            trackColor={colors.charcoal.raised}
            height={8}
            style={styles.hpBar}
          />
          <Animated.View
            pointerEvents="none"
            style={[styles.hpFlashOverlay, { opacity: hpFlashAnim, backgroundColor: personality.critColor }]}
          />
          {hpUrgency !== 'normal' ? (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.hpUrgentGlow,
                {
                  opacity: hpPulseAnim.interpolate({ inputRange: [0.5, 1], outputRange: [0.55, 0] }),
                  borderColor: hpUrgency === 'critical' ? colors.blood : colors.ember.base,
                },
              ]}
            />
          ) : null}
        </View>
        {/* The phase word ("Wounded"/"Staggering") used to be appended
            here too ("X / Y HP · Wounded") — now shown once, on the
            portrait itself, instead of duplicated in this small line
            right underneath it. */}
        <Text style={styles.hpValue}>
          {Math.ceil(battle.currentHP)} / {battle.maxHP} HP
        </Text>

        {/* Target-to-beat HUD chip: `targetSeconds` is a prop, passed down
            from ActiveHuntScreen's already-computed lockState.targetSeconds
            (the exact same getEncounterLockState call HuntOverviewScreen's
            own "Time to beat" card uses, and the same value already relied
            on for pass/fail at Finish Hunt above this component) — no new
            calculation. null whenever that card wouldn't show one either
            (Encounter 1, or the previous encounter has no result yet), so
            this simply renders nothing then. Sits directly under HP and
            above the compact exercise HUD so it never competes with the
            portrait, fixed-zone round timer, or current exercise for
            space, and stays in place across exercise/round changes and
            rest, since it depends on none of that state. */}
        {targetChip}

        {feedbackOverlay}

        {session.phase === 'complete' && !session.objectivesComplete ? null : session.phase === 'complete' ? (
          completeCards
        ) : session.phase === 'countdown' ? (
          <GlassCard style={styles.exerciseCard} glow="md">
            <Text style={styles.sectionLabel}>Get Ready</Text>
            <Text style={styles.countdownNumber}>{session.countdownRemaining}</Text>
            <Text style={styles.roundLabel}>{stepLabel} 1 begins shortly</Text>
            {/* Equipment (Correction Sprint 3): the bells to pick up now. */}
            <View style={styles.countdownEquipment}>
              <EquipmentIcon rule={{ kind: 'fixed', gearCount }} variant="inline" />
            </View>
            <View style={styles.sequencePreviewBlock}>
              <Text style={styles.sequencePreviewLabel}>NEXT SEQUENCE</Text>
              {currentRoundStructure.length ? (
                <WorkoutStructure groups={currentRoundStructure} endNote={sequenceEndNote(workout)} />
              ) : (
                <Text style={styles.sequencePreviewText} numberOfLines={3}>
                  {compactSequencePreview}{sequencePreviewRemainder ? `  ·  +${sequencePreviewRemainder} more` : ''}
                </Text>
              )}
            </View>
            {/* Task 9: kept visually secondary (small, muted, no card/glow
                of its own) so it doesn't compete with the countdown
                number above it — reuses Button's existing "secondary"
                variant, same component every other secondary action in
                this file already uses, just sized down via the style
                prop. skipCountdown mirrors startNextRoundEarly 1:1 (see
                useWorkoutSession) — nothing scoring-related to protect
                here since the countdown was never counted as elapsed
                time to begin with, skipped or not. */}
            <Button
              label="Skip"
              variant="secondary"
              onPress={session.skipCountdown}
              style={styles.skipCountdownButton}
            />
          </GlassCard>
        ) : (
          <>
            {/* Complete round sequence. */}
            <GlassCard
              style={[
              styles.exerciseCard,
                (session.phase === 'resting' || session.phase === 'transition') && styles.recoveryCard,
                exerciseListDensity === 'compact' && styles.exerciseCardCompact,
                exerciseListDensity === 'dense' && styles.exerciseCardDense,
              ]}
              glow="md"
            >
              {session.phase === 'resting' || session.phase === 'transition' ? (
                <>
                  <Text style={styles.sectionLabel}>
                    {session.phase === 'resting' ? 'RECOVER' : 'GET READY'}
                  </Text>
                  <Text style={session.phase === 'resting' ? styles.exerciseName : styles.transitionTitle}>
                    {session.phase === 'resting' ? 'Recover' : 'Round ' + session.currentRound + ' starts in ' + session.transitionRemainingSeconds}
                  </Text>
                  {session.phase === 'resting' ? (
                    <Text style={styles.restFlavor}>
                      {restFlavorFor(workout.id + '-' + session.currentRound)}
                    </Text>
                  ) : (
                    <Text style={styles.restFlavor}>Return to the bells and get into position.</Text>
                  )}
                  {roundStats.previousRoundSeconds !== null ? (
                    <Text style={styles.nextLabel}>
                      Previous {stepLabel.toLowerCase()}: {formatClock(roundStats.previousRoundSeconds).minutes}:
                      {formatClock(roundStats.previousRoundSeconds).seconds.toString().padStart(2, '0')}
                    </Text>
                  ) : null}
                  {roundStats.averageRestSeconds !== null ? (
                    <Text style={styles.nextLabel}>
                      Recovery so far: {formatClock(roundStats.totalRestSeconds).minutes}:
                      {formatClock(roundStats.totalRestSeconds).seconds.toString().padStart(2, '0')} total
                      {' · '}avg {formatClock(roundStats.averageRestSeconds).minutes}:
                      {formatClock(roundStats.averageRestSeconds).seconds.toString().padStart(2, '0')}
                    </Text>
                  ) : null}
                  <View style={styles.sequencePreviewBlock}>
                    <Text style={styles.sequencePreviewLabel}>NEXT {stepLabel.toUpperCase()}</Text>
                    <Text style={styles.recoveryRoundLabel}>
                      {stepLabel} {session.currentRound} / {session.totalRounds}
                    </Text>
                    <ScrollView
                      style={styles.recoverySequenceScroll}
                      contentContainerStyle={styles.recoverySequenceContent}
                      nestedScrollEnabled
                      showsVerticalScrollIndicator
                    >
                      {currentRoundStructure.length > 0 ? (
                        <WorkoutStructure groups={currentRoundStructure} compact onExercisePress={onExercisePress} endNote={sequenceEndNote(workout)} />
                      ) : (
                        <RoundExerciseList exercises={currentRoundExercises} compact onExercisePress={onExercisePress} />
                      )}
                    </ScrollView>
                  </View>
                </>
              ) : (
                <>
                  <Text style={styles.sectionLabel}>
                    {workout.sections?.[session.currentRound - 1]?.label ?? stepLabel + ' ' + session.currentRound}
                  </Text>
                  {currentRoundStructure.length > 0 ? (
                    <WorkoutStructure
                      groups={currentRoundStructure}
                      endNote={sequenceEndNote(workout)}
                      compact={exerciseListDensity !== 'normal'}
                      hud={exerciseListDensity !== 'dense'}
                      onExercisePress={onExercisePress}
                    />
                  ) : (
                    <RoundExerciseList
                      exercises={currentRoundExercises}
                      compact={exerciseListDensity === 'compact'}
                      dense={exerciseListDensity === 'dense'}
                      onExercisePress={onExercisePress}
                    />
                  )}
                </>
              )}
              <Text
                style={[
                  styles.roundLabel,
                  exerciseListDensity === 'dense' && styles.roundLabelCompact,
                ]}
              >
                {isOpenEndedWorkout(workout)
                  ? `${stepLabel} ${session.currentRound}`
                  : `${stepLabel} ${session.currentRound} / ${session.totalRounds}`}{' '}
                · Total {elapsedClock.minutes}:
                {elapsedClock.seconds.toString().padStart(2, '0')}
              </Text>
            </GlassCard>
          </>
        )}
      </ScrollView>

      {/* Controls have their own safe-area-reserved row below the scrollable workout HUD. */}
      <View style={styles.fixedControls}>
        {session.phase !== 'complete' && session.phase !== 'countdown' ? (
          /* Real-device follow-up: the timer and the round button used to
             be two separate stacked rows (timer block, then a full-width
             button below it). Putting them in one row removes an entire
             row's worth of height from the fixed zone — the row's own
             height is governed by the 48dp button, and the timer chip
             (inline TimerWidget) just sits inside that same height next
             to it, rather than adding its own. No timing/session logic
             touched, same components, same conditions. */
          <View style={styles.timerActionRow}>
            {/* Real-device report (this sprint): Timer/Complete Round and
                Pause/Quit should read as one balanced 2x2 grid — same
                cell size in every position. The timer used to be a small
                inline chip sized to leave room for the button text next
                to it; now it's a full grid cell (gridCell prop) matching
                the button's own shape, and the button no longer needs
                its old reduced-padding "roundButtonTight" compensation
                since it has a real half-row of its own again. */}
            <View style={styles.actionButtonWrap}>
              {session.isResting ? (
                <TimerWidget
                  label={isRungWorkout ? 'Resting' : 'Rest'}
                  minutes={restDisplayClock.minutes}
                  seconds={restDisplayClock.seconds}
                  isRunning={session.status === 'active'}
                  gridCell
                />
              ) : session.phase === 'transition' ? (
                <TimerWidget
                  label="Next Round"
                  minutes={transitionClock.minutes}
                  seconds={transitionClock.seconds}
                  isRunning={session.status === 'active'}
                  gridCell
                />
              ) : (
                <TimerWidget
                  label={workout.emomSeconds ? 'Window' : stepLabel}
                  minutes={workout.emomSeconds ? emomClock.minutes : roundClock.minutes}
                  seconds={workout.emomSeconds ? emomClock.seconds : roundClock.seconds}
                  isRunning={session.status === 'active'}
                  gridCell
                />
              )}
            </View>

            <View style={styles.actionButtonWrap}>
              {session.isResting ? (
                <Button
                  label="Continue"
                  onPress={session.continueAfterRest}
                  disabled={session.status !== 'active'}
                  style={styles.actionButton}
                />
              ) : session.phase === 'transition' ? (
                <Button
                  label={`Starting in ${session.transitionRemainingSeconds}`}
                  onPress={session.continueAfterRest}
                  disabled
                  style={styles.actionButton}
                />
              ) : (
                <Button
                  label={workout.sequenceType === 'chain' ? 'COMPLETE CHAIN' : 'ROUND COMPLETE'}
                  onPress={session.completeRound}
                  disabled={session.status !== 'active'}
                  style={styles.actionButton}
                />
              )}
            </View>
          </View>
        ) : null}

        {/* Bottom controls */}
        <View style={styles.actions}>
          {session.phase === 'complete' && !session.objectivesComplete ? null : session.phase === 'complete' ? (
            <View style={styles.actionButtonWrap}>
              <Button
                label={isSaving ? 'Saving…' : 'Finish Hunt'}
                onPress={() =>
                  onFinish(
                    session.elapsedSeconds,
                    {
                      totalDamageDealt: battle.totalDamageDealt,
                      criticalHits: battle.criticalHitCount,
                    },
                    capturesRoundLaps ? session.laps : undefined,
                    extraSets.length > 0 ? extraSets : undefined
                  )
                }
                disabled={isSaving}
                style={styles.actionButton}
              />
              {saveError ? <Text style={styles.saveErrorText}>{saveError}</Text> : null}
            </View>
          ) : (
            <>
              <View style={styles.actionButtonWrap}>
                <Button
                  label={session.status === 'paused' ? 'Resume' : 'Pause'}
                  onPress={session.status === 'paused' ? session.resume : session.pause}
                  style={styles.actionButton}
                />
              </View>
              <View style={styles.actionButtonWrap}>
                <Button
                  label="Quit"
                  variant="destructive"
                  onPress={() => requestQuit(session.currentRound)}
                  style={styles.actionButton}
                />
              </View>
            </>
          )}
        </View>
      </View>
      </SafeAreaView>
      <ConfirmDialog
        visible={quitDialogVisible}
        title="Abandon Hunt?"
        message="The boss will be marked as undefeated. No experience will be awarded, and this attempt will not be saved."
        cancelLabel="Continue"
        confirmLabel="Abandon"
        onCancel={() => setQuitDialogVisible(false)}
        onConfirm={confirmQuit}
      />
    </AppBackground>
  );
}

const PORTRAIT_SIZE = 96;

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  fixedControls: {
    width: '100%',
    paddingHorizontal: spacing.lg,
    // Real-device report: the control block sat too close to the bottom
    // edge relative to the breathing room above the portrait (`content`'s
    // own padding: spacing.lg = 24). Matching that value here (was
    // spacing.md = 16) pushes the whole block up slightly without
    // touching any button's own size — layout-only.
    paddingBottom: spacing.lg,
    gap: spacing.xs,
  },
  trainingHud: {
    flex: 1,
    minHeight: 0,
  },
  content: {
    alignItems: 'center',
    padding: spacing.md,
    gap: spacing.xxs,
  },
  missingState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xl,
  },
  missingText: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.lg,
    color: colors.text.secondary,
    textAlign: 'center',
  },
  missingButton: {
    marginTop: spacing.md,
  },
  // A centered victory band that never blocks the finish controls.
  // The defeat moment owns the whole screen while it plays: a dark veil
  // over everything, the title centred between two bronze rules. It used
  // to be a boxed label floating at 38% height, which landed on top of
  // the "Workout Complete" card and read as two cards colliding.
  defeatOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 20,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    backgroundColor: 'rgba(10, 9, 8, 0.82)',
  },
  defeatOverlayRule: {
    width: 96,
    height: 1,
    backgroundColor: colors.bronze.base,
    marginVertical: spacing.md,
  },
  defeatOverlayText: {
    fontFamily: fontFamily.displayBold,
    fontSize: fontSize.xl,
    lineHeight: lineHeight.xl,
    textTransform: 'uppercase',
    letterSpacing: 3,
    textAlign: 'center',
  },
  // Sprint 4: same footprint as `portrait` itself (not larger) so wrapping
  // it doesn't add any height to the boss column — the status pill below
  // is positioned absolutely and doesn't participate in layout flow.
  portraitContainer: {
    width: PORTRAIT_SIZE,
    height: PORTRAIT_SIZE,
    alignItems: 'center',
  },
  portrait: {
    width: PORTRAIT_SIZE,
    height: PORTRAIT_SIZE,
    borderRadius: PORTRAIT_SIZE / 2,
    borderWidth: 2,
    borderColor: colors.rarity.boss,
    backgroundColor: colors.void.surface,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  portraitImage: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: '100%',
    height: '100%',
  },
  portraitInitial: {
    fontFamily: fontFamily.displayBold,
    fontSize: 36,
    color: colors.text.secondary,
  },
  portraitStatusPill: { alignSelf: 'center' },
  portraitStatusText: {
    fontFamily: fontFamily.displayBold,
    fontSize: 9,
    letterSpacing: 1,
    color: colors.text.primary,
    borderRadius: 8,
    paddingHorizontal: spacing.xxs,
    paddingVertical: 1,
    overflow: 'hidden',
  },
  monsterHeader: {
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    columnGap: spacing.xs,
    rowGap: 2,
  },
  monsterName: {
    fontFamily: fontFamily.displayBold,
    fontSize: fontSize.base,
    color: colors.text.primary,
    textTransform: 'uppercase',
    letterSpacing: 2,
    textAlign: 'center',
    flexShrink: 1,
  },
  hpBarWrap: {
    width: '100%',
    marginTop: spacing.xxs,
  },
  hpBar: {
    width: '100%',
  },
  hpFlashOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 4,
  },
  hpUrgentGlow: {
    position: 'absolute',
    top: -4,
    left: -4,
    right: -4,
    bottom: -4,
    borderRadius: 8,
    borderWidth: 2,
  },
  hpValue: {
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.xs,
    color: colors.text.muted,
  },
  targetChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: spacing.xxs,
    paddingHorizontal: spacing.xs,
    paddingVertical: 2,
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: `${colors.ember.base}55`,
    backgroundColor: 'rgba(10, 9, 8, 0.4)',
  },
  targetChipLabel: {
    fontFamily: fontFamily.monoBold,
    fontSize: 9,
    color: colors.ember.base,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  targetChipValue: {
    fontFamily: fontFamily.monoBold,
    fontSize: fontSize.xs,
    color: colors.text.primary,
  },
  // Damage/bonus/combo pop-ups float over the boss portrait instead of
  // reserving a fixed 78px band above the exercise list — that band was
  // empty most of the time and is what pushed a 6-exercise round off a
  // small phone screen. Same content and animation, no layout cost.
  feedbackAnchor: {
    position: 'absolute',
    top: spacing.md + 18,
    left: 0,
    right: 0,
    height: 78,
    zIndex: 5,
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  feedbackAnchorHidden: {
    height: 0,
    overflow: 'hidden',
  },
  damageFeedback: {
    flexDirection: 'row',
    minHeight: 30,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
  },
  damageText: {
    fontFamily: fontFamily.displayBold,
    fontSize: fontSize.xl,
    color: colors.ember.base,
    letterSpacing: 1,
    lineHeight: 30,
    // Readable over the portrait artwork it now floats on.
    textShadowColor: 'rgba(0, 0, 0, 0.9)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 6,
  },
  roundBonusLabel: {
    fontFamily: fontFamily.monoBold,
    fontSize: 8,
    lineHeight: 10,
    color: colors.text.muted,
    letterSpacing: 1,
  },
  critTag: {
    fontFamily: fontFamily.monoBold,
    fontSize: 10,
    letterSpacing: 1.5,
    lineHeight: 13,
  },
  bonusRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    columnGap: spacing.xs,
    minHeight: 13,
  },
  bonusText: {
    fontFamily: fontFamily.monoBold,
    fontSize: 9,
    lineHeight: 12,
    color: colors.gold,
  },
  comboText: {
    fontFamily: fontFamily.displayBold,
    fontSize: fontSize.xs,
    color: colors.ember.glow,
    letterSpacing: 1,
    marginTop: 2,
    textAlign: 'center',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: `${colors.ember.base}66`,
    borderRadius: 999,
    paddingHorizontal: spacing.sm,
    paddingVertical: 1,
    backgroundColor: colors.void.surface,
  },
  comboResetText: {
    fontFamily: fontFamily.monoBold,
    fontSize: fontSize.xs,
    color: colors.steel,
    letterSpacing: 2,
    marginTop: spacing.xxs,
    textAlign: 'center',
  },
  activeExerciseFocus: {
    width: '100%',
    alignItems: 'center',
    marginTop: spacing.xs,
    marginBottom: spacing.xs,
    paddingBottom: spacing.xs,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.hairline,
  },
  activeExerciseName: {
    fontFamily: fontFamily.displayBold,
    fontSize: fontSize.xl,
    color: colors.text.primary,
    textTransform: 'uppercase',
    textAlign: 'center',
  },
  activeExerciseLabel: {
    fontFamily: fontFamily.monoBold,
    fontSize: 9,
    color: colors.text.muted,
    letterSpacing: 1.5,
    marginBottom: 2,
  },
  activeExerciseProgress: {
    fontFamily: fontFamily.monoBold,
    fontSize: fontSize.xs,
    color: colors.bronze.active,
    marginTop: 2,
    textAlign: 'center',
  },
  activeExerciseTarget: {
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.sm,
    color: colors.text.secondary,
    marginTop: spacing.xxs,
    textAlign: 'center',
  },
  sequencePreviewBlock: {
    width: '100%',
    marginTop: spacing.xs,
  },
  roundExerciseList: {
    width: '100%',
    marginTop: spacing.xs,
    gap: spacing.xxs,
  },
  roundExerciseListCompact: {
    marginTop: spacing.xxs,
    gap: 2,
  },
  roundExerciseRow: {
    width: '100%',
    minHeight: 22,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
  },
  inlineExerciseComponents: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  roundExerciseComponentName: { flex: 0 },
  roundExercisePressable: { flex: 1, flexShrink: 1, minWidth: 0 },
  // Exercise names are read mid-set from arm's length: 20px (Cormorant's
  // small x-height read small at 16), wrapping onto a second line rather
  // than truncating a long name. A long round (compact, 5+ rows) steps
  // down to 17px so every row still fits on one screen.
  roundExerciseIndex: {
    width: 24,
    fontFamily: fontFamily.monoRegular,
    fontSize: 15,
    color: colors.text.muted,
  },
  roundExerciseName: {
    flex: 1,
    flexShrink: 1,
    fontFamily: fontFamily.bodySemiBold,
    fontSize: 20,
    lineHeight: 25,
    color: colors.text.primary,
  },
  roundExerciseNameInline: {
    flex: 0,
  },
  roundExerciseTarget: {
    marginLeft: 'auto',
    fontFamily: fontFamily.monoBold,
    fontSize: 17,
    color: colors.bronze.active,
  },
  roundExerciseTargetInline: {
    marginLeft: spacing.xxs,
  },
  roundExerciseSuffix: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.sm,
    color: colors.text.secondary,
  },
  roundExerciseTextCompact: {
    fontSize: 17,
    lineHeight: 21,
  },
  roundExerciseTextDense: {
    fontSize: 15,
    lineHeight: 19,
  },
  roundExerciseIndexCompact: {
    fontSize: 13,
    lineHeight: 21,
  },
  recoveryRoundLabel: {
    marginTop: spacing.xxs,
    fontFamily: fontFamily.monoBold,
    fontSize: fontSize.sm,
    color: colors.bronze.active,
  },
  recoverySequenceScroll: {
    width: '100%',
    maxHeight: 180,
    flexShrink: 1,
  },
  recoverySequenceContent: {
    paddingBottom: spacing.xxs,
  },
  sequencePreviewLabel: {
    fontFamily: fontFamily.monoBold,
    fontSize: 9,
    color: colors.text.muted,
    letterSpacing: 1.2,
    marginBottom: spacing.xxs,
  },
  sequencePreviewText: {
    fontFamily: fontFamily.bodySemiBold,
    fontSize: fontSize.sm,
    color: colors.text.secondary,
    lineHeight: 19,
    textAlign: 'center',
  },
  nextExerciseRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    marginTop: spacing.xxs,
  },
  nextExerciseLabel: {
    fontFamily: fontFamily.monoBold,
    fontSize: 9,
    color: colors.text.muted,
    letterSpacing: 1,
  },
  nextExerciseName: {
    flexShrink: 1,
    fontFamily: fontFamily.bodySemiBold,
    fontSize: fontSize.sm,
    color: colors.text.secondary,
  },
  nextExerciseButton: {
    minHeight: 36,
    minWidth: 130,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.xxs,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: `${colors.bronze.base}66`,
    backgroundColor: colors.void.surface,
  },
  nextExerciseButtonText: {
    fontFamily: fontFamily.monoBold,
    fontSize: fontSize.xs,
    color: colors.bronze.active,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  completeCard: {
    width: '100%',
    alignItems: 'center',
    marginTop: spacing.sm,
  },
  // 20pt keeps "Workout Complete" on one line down to 320pt screens; at
  // 28pt it broke over two left-hugging lines.
  completeTitle: {
    fontFamily: fontFamily.displayBold,
    fontSize: fontSize.lg,
    color: colors.gold,
    textTransform: 'uppercase',
    letterSpacing: letterSpacing.wide,
    textAlign: 'center',
  },
  completeCaption: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.base,
    color: colors.text.secondary,
    marginTop: spacing.xs,
    textAlign: 'center',
  },
  // Optional post-Hunt exercises — same compact stepper/chip chrome
  // already established on HuntOverviewScreen/CustomWorkoutBuilderScreen.
  extraExercisesCard: {
    width: '100%',
    marginTop: spacing.sm,
  },
  extraSetList: {
    gap: spacing.xxs,
    marginBottom: spacing.sm,
  },
  extraSetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.xxs,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.hairline,
  },
  // Wraps the name + info icon as ONE flex:1 child of extraSetRow — same
  // reasoning as MonsterDetailScreen's statLabelWithIcon fix: a
  // three-child space-between row would misalign the remove icon instead
  // of keeping it flush against the row's right edge.
  extraSetNameLink: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
  },
  extraSetText: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.sm,
    color: colors.text.primary,
  },
  extraExercisePickerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    marginTop: spacing.xs,
  },
  extraExerciseChip: {
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xxs,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border.hairlineStrong,
  },
  extraExerciseChipActive: {
    backgroundColor: colors.bronze.base,
    borderColor: colors.bronze.base,
  },
  extraExerciseChipText: {
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.xs,
    color: colors.text.secondary,
  },
  extraExerciseChipTextActive: {
    color: colors.text.onBronze,
  },
  extraRepsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.sm,
  },
  extraRepsStepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  extraRepsStepButton: { ...controls.stepButton, ...controls.stepButtonCompact },
  extraRepsValue: {
    fontFamily: fontFamily.monoBold,
    fontSize: fontSize.base,
    color: colors.text.primary,
    minWidth: 32,
    textAlign: 'center',
  },
  extraAddButton: {
    marginTop: spacing.sm,
  },
  exerciseCard: {
    width: '100%',
    alignItems: 'center',
    marginTop: spacing.xxs,
    paddingVertical: spacing.sm,
  },
  recoveryCard: {
    flexShrink: 1,
    minHeight: 0,
  },
  // Task 8 (dynamic exercise list density): only paddingVertical shrinks
  // here — the card's width/marginTop/border/glow are untouched, so this
  // never looks like a different component, just a tighter one.
  exerciseCardCompact: {
    paddingVertical: spacing.md,
  },
  exerciseCardDense: {
    paddingVertical: spacing.sm,
  },
  sectionLabel: {
    fontFamily: fontFamily.displayRegular,
    fontSize: fontSize.xs,
    letterSpacing: 2,
    color: colors.text.muted,
    textTransform: 'uppercase',
  },
  exerciseName: {
    fontFamily: fontFamily.displayBold,
    fontSize: fontSize.display,
    color: colors.text.primary,
    textTransform: 'uppercase',
    marginTop: spacing.xs,
    textAlign: 'center',
  },
  transitionTitle: {
    marginTop: spacing.xs,
    fontFamily: fontFamily.monoBold,
    fontSize: fontSize.base,
    color: colors.gold,
    textAlign: 'center',
  },
  countdownEquipment: {
    marginTop: spacing.xs,
  },
  countdownNumber: {
    fontFamily: fontFamily.displayBold,
    fontSize: 64,
    color: colors.gold,
    marginTop: spacing.xs,
    textAlign: 'center',
  },
  // Task 9: deliberately small/secondary — a plain Button "secondary"
  // variant, just sized down (reduced padding/minHeight) so it reads as
  // a quiet option next to the countdown, not a second primary action.
  skipCountdownButton: {
    marginTop: spacing.md,
    minHeight: 36,
    paddingVertical: spacing.xxs,
    paddingHorizontal: spacing.lg,
  },
  restFlavor: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.sm,
    fontStyle: 'italic',
    // Real-device report: recommendation/instruction text ("Steady your
    // breath") should read as slightly warmer than plain historical data
    // ("Previous rung: ...", nextLabel below) — using the app's own
    // existing accent tone (bronze, already the primary highlight color
    // throughout this screen) rather than introducing any new color.
    color: colors.bronze.base,
    marginTop: spacing.xs,
    textAlign: 'center',
  },
  roundLabel: {
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.sm,
    color: colors.bronze.base,
    marginTop: spacing.md,
  },
  // Task 8: secondary metadata gets a smaller top-margin in the dense
  // tier too, matching "more compact secondary metadata" — font size
  // itself stays the same (it's already small/secondary at fontSize.sm).
  roundLabelCompact: {
    marginTop: spacing.sm,
  },
  nextLabel: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.sm,
    color: colors.text.muted,
    marginTop: spacing.xxs,
  },
  // Timer + round button share one row now (see the real-device follow-up
  // comment at the call site) — this replaces the old separate
  // TimerWidget row and completeRoundButton row.
  timerActionRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  // Bug #1 fix: Pause/Quit were stacked full-width (2 × 48px buttons +
  // gap), the single biggest contributor to the fixed-controls zone's
  // height. Placing them side by side halves that without shrinking
  // either button below the existing 48px min touch target — Finish Hunt
  // still renders correctly full-width here since flex: 1 on a lone
  // child in a row still fills the row. No behavior/logic touched.
  // Bug #3 fix (real-device report): Button.tsx only forwards its `style`
  // prop to its inner Animated.View, not to the outer Pressable — so
  // `flex: 1` set directly on a Button never actually grows the button
  // inside a row (the un-styled Pressable stays content-sized, the
  // flex:1 one level too deep has nothing to act on). That's why Finish
  // Hunt rendered short/left-aligned instead of centered, and Pause/Quit
  // weren't reliably splitting the row either. Wrapping each Button in
  // its own flex: 1 View gives the row a properly-sizing child (the
  // wrapper), and that wrapper's default column stretch behavior fills
  // its Pressable to match — Button.tsx itself is untouched, so every
  // other Button usage in the app (Victory RPE picker, Settings, etc.)
  // is unaffected.
  actions: {
    // marginTop removed: fixedControls' own `gap` already spaces this row
    // from the one above it (timerActionRow, or nothing when phase is
    // 'complete'/'countdown') — the two together were double-spacing.
    width: '100%',
    flexDirection: 'row',
    gap: spacing.sm,
  },
  actionButtonWrap: {
    flex: 1,
  },
  actionButton: {
    width: '100%',
    paddingHorizontal: spacing.xs,
  },
  saveErrorText: {
    marginTop: spacing.sm,
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.sm,
    color: colors.ember.base,
    textAlign: 'center',
  },
  // --- Desktop Support: laptop training display -------------------------
  desktopRoot: {
    flex: 1,
    minHeight: 0,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
    gap: spacing.sm,
  },
  desktopBossStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 60,
    zIndex: 5,
  },
  desktopPortrait: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 2,
    backgroundColor: colors.void.surface,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  desktopPortraitInitial: {
    fontFamily: fontFamily.displayBold,
    fontSize: 24,
    color: colors.text.secondary,
  },
  desktopBossIdentity: {
    width: 240,
    flexShrink: 1,
  },
  desktopMonsterName: {
    fontFamily: fontFamily.displayBold,
    fontSize: fontSize.lg,
    color: colors.text.primary,
    textTransform: 'uppercase',
    letterSpacing: 2,
  },
  desktopBossPhase: {
    fontFamily: fontFamily.monoBold,
    fontSize: fontSize.xs,
    letterSpacing: 1.5,
    marginTop: 2,
  },
  desktopHpColumn: {
    flex: 1,
    minWidth: 160,
    gap: 4,
  },
  desktopHpValue: {
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.sm,
    color: colors.text.secondary,
    textAlign: 'right',
  },
  desktopFullscreenButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border.hairlineStrong,
    backgroundColor: colors.void.surface,
  },
  desktopFullscreenButtonHovered: {
    borderColor: colors.bronze.base,
    backgroundColor: colors.charcoal.base,
  },
  desktopFullscreenText: {
    fontFamily: fontFamily.monoBold,
    fontSize: fontSize.xs,
    color: colors.bronze.active,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  // Combat pop-ups float over the strip's centre on desktop.
  desktopFeedbackAnchor: {
    top: 0,
  },
  desktopColumns: {
    flex: 1,
    minHeight: 0,
    flexDirection: 'row',
    gap: spacing.lg,
  },
  desktopSequencePanel: {
    flex: 1.35,
    minWidth: 0,
    padding: spacing.lg,
    paddingBottom: spacing.md,
  },
  desktopStatusPanel: {
    flex: 1,
    minWidth: 380,
    maxWidth: 560,
    padding: 0,
    borderWidth: 2,
  },
  desktopScroll: {
    flex: 1,
    minHeight: 0,
  },
  desktopStatusContent: {
    flexGrow: 1,
    padding: spacing.lg,
    gap: spacing.sm,
  },
  desktopSequenceContent: {
    paddingBottom: spacing.sm,
  },
  desktopCompleteContent: {
    gap: spacing.sm,
  },
  desktopPanelHeader: {
    paddingBottom: spacing.sm,
    marginBottom: spacing.xs,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.hairline,
  },
  desktopEyebrow: {
    fontFamily: fontFamily.monoBold,
    fontSize: fontSize.xs,
    color: colors.text.muted,
    textTransform: 'uppercase',
    letterSpacing: 2,
  },
  desktopSectionTitle: {
    marginTop: 2,
    fontFamily: fontFamily.displayBold,
    fontSize: fontSize.xl,
    lineHeight: lineHeight.xl,
    color: colors.text.primary,
    textTransform: 'uppercase',
    letterSpacing: 1.5,
  },
  desktopSectionTitleLong: {
    fontSize: fontSize.lg,
    lineHeight: lineHeight.lg,
  },
  desktopUpNext: {
    marginTop: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border.hairlineStrong,
    gap: 2,
  },
  desktopUpNextTitle: {
    fontFamily: fontFamily.displayBold,
    fontSize: fontSize.base,
    lineHeight: lineHeight.base,
    color: colors.bronze.active,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  desktopUpNextBody: {
    fontFamily: fontFamily.bodySemiBold,
    fontSize: fontSize.lg,
    lineHeight: lineHeight.lg,
    color: colors.text.secondary,
  },
  desktopPhaseBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    minHeight: 48,
    borderRadius: radii.md,
    borderWidth: 1,
  },
  desktopPhaseText: {
    fontFamily: fontFamily.displayBold,
    fontSize: fontSize.lg,
    textTransform: 'uppercase',
    letterSpacing: 4,
  },
  desktopMetaRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    columnGap: spacing.sm,
  },
  desktopRoundCounter: {
    fontFamily: fontFamily.monoBold,
    fontSize: fontSize.xl,
    color: colors.text.primary,
  },
  desktopTotal: {
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.lg,
    color: colors.bronze.active,
  },
  desktopEquipment: {
    alignItems: 'center',
  },
  desktopRecoveryNotes: {
    gap: 2,
  },
  desktopRestFlavor: {
    fontSize: fontSize.lg,
    marginTop: 0,
    marginBottom: spacing.xxs,
  },
  desktopNote: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.lg,
    color: colors.text.secondary,
    textAlign: 'center',
  },
  desktopSpacer: {
    flexGrow: 1,
    minHeight: spacing.xs,
  },
  desktopPrimaryButton: {
    width: '100%',
  },
  desktopPrimaryLabel: {
    fontSize: fontSize.lg,
    letterSpacing: 2,
  },
  desktopSecondaryRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  desktopShortcuts: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    columnGap: spacing.md,
    rowGap: 2,
    marginTop: 2,
  },
  desktopShortcutText: {
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.xs,
    color: colors.text.muted,
  },
  desktopShortcutKey: {
    fontFamily: fontFamily.monoBold,
    color: colors.text.secondary,
  },
});
