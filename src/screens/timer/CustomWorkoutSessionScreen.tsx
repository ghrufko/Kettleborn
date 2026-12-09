import React, { useCallback, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, BackHandler, Pressable } from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { TimerStackParamList } from '../../navigation/types';
import { Button, GlassCard, Header, AppBackground, ConfirmDialog } from '../../components/core';
import { EquipmentIcon } from '../../components/monster/EquipmentIcon';
import { useAppStore } from '../../store';
import { useWorkoutSession } from '../../../engines/session/useWorkoutSession';
import { buildCustomWorkoutResultSnapshot, customWorkoutToWorkout } from '../../utils/customWorkoutSession';
import { formatWeightPair } from '../../utils/weight';
import { formatCount } from '../../utils/countFormat';
import { contentEngine } from '../../../engines/content';
import { colors, fontFamily, fontSize, spacing } from '../../theme';
import { useResponsiveLayout } from '../../utils/useResponsiveLayout';

type Props = NativeStackScreenProps<TimerStackParamList, 'CustomWorkoutSession'>;

function formatClock(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

const MISSING_WORKOUT = customWorkoutToWorkout({
  id: 'missing',
  name: '',
  exercises: [],
  weightKg: 0,
  gearCount: 1,
  rounds: 1,
  restSeconds: 30,
  createdAt: '',
  updatedAt: '',
});

/**
 * A Custom Workout run. Only a COMPLETED run is saved (and so counted in
 * statistics — see customWorkoutStats.ts); Quit saves nothing and awards
 * nothing.
 *
 * Correction Sprint 3, the broken QUIT: it called Alert.alert, which is an
 * empty function on the web build — the confirmation never appeared, so
 * nothing happened. It now uses the in-app ConfirmDialog (the one Active
 * Hunt's Quit uses), is reachable during the countdown and from the header
 * Back as well, and a quit run can no longer be saved afterwards.
 */
export function CustomWorkoutSessionScreen({ route, navigation }: Props) {
  const { customWorkoutId } = route.params;
  // Desktop Support: centred, width-capped column on wide windows (phones unchanged).
  const { frame } = useResponsiveLayout();
  const userCustomWorkouts = useAppStore((state) => state.userCustomWorkouts);
  const saveCustomWorkoutResult = useAppStore((state) => state.saveCustomWorkoutResult);
  const unitPreference = useAppStore((state) => state.settings?.unitPreference ?? 'kg');
  const customWorkout = userCustomWorkouts.find((w) => w.id === customWorkoutId);

  const workout = useMemo(() => (customWorkout ? customWorkoutToWorkout(customWorkout) : null), [customWorkout]);

  const [finished, setFinished] = useState<{ elapsedSeconds: number; totalReps: number } | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [quitDialogVisible, setQuitDialogVisible] = useState(false);
  /** Set the moment the player confirms Quit: from then on nothing can be saved. */
  const hasQuit = useRef(false);
  /** One save per run, however the completion callback is reached. */
  const hasSaved = useRef(false);

  const session = useWorkoutSession(workout ?? MISSING_WORKOUT, {
    onWorkoutComplete: async ({ elapsedSeconds }) => {
      if (!customWorkout || !workout || hasQuit.current || hasSaved.current) return;
      hasSaved.current = true;
      const snapshot = buildCustomWorkoutResultSnapshot(customWorkout, elapsedSeconds);
      try {
        await saveCustomWorkoutResult(snapshot);
        setFinished({ elapsedSeconds, totalReps: snapshot.totalReps });
      } catch {
        hasSaved.current = false;
        setSaveError('Could not save this workout. Your progress was not recorded.');
      }
    },
  });

  const requestQuit = useCallback(() => setQuitDialogVisible(true), []);
  const confirmQuit = useCallback(() => {
    hasQuit.current = true;
    setQuitDialogVisible(false);
    navigation.navigate('TimerHome');
  }, [navigation]);

  // Android hardware back routes through the same confirmation;
  // gestureEnabled is off for this screen in TimerStack.
  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        if (finished) return false;
        requestQuit();
        return true;
      });
      return () => subscription.remove();
    }, [requestQuit, finished])
  );

  if (!customWorkout || !workout) {
    return (
      <AppBackground style={styles.container}>
        <Header title="Workout" onBack={() => navigation.navigate('TimerHome')} />
        <Text style={styles.missingText}>This workout no longer exists.</Text>
        <View style={styles.missingButton}>
          <Button label="Back to Timer" onPress={() => navigation.navigate('TimerHome')} />
        </View>
      </AppBackground>
    );
  }

  const weightLabel = formatWeightPair(
    customWorkout.weightKg,
    customWorkout.gearCount === 2 ? customWorkout.weightBKg ?? customWorkout.weightKg : null,
    unitPreference
  );

  if (finished) {
    return (
      <AppBackground style={styles.container}>
        <Header title="Custom Workout" />
        <View style={[styles.finishedWrap, frame('reading')]}>
          <Ionicons name="checkmark-circle" size={56} color={colors.gold} />
          <Text style={styles.finishedTitle}>Workout Complete</Text>
          <Text style={styles.finishedName}>{customWorkout.name}</Text>
          <Text style={styles.finishedTime}>{formatClock(finished.elapsedSeconds)}</Text>
          <Text style={styles.finishedMeta}>
            {formatCount(customWorkout.rounds, 'round')} · {formatCount(finished.totalReps, 'rep')} · {weightLabel}
          </Text>
          <Text style={styles.finishedNote}>Saved to your Journal under Custom Workouts.</Text>
          <View style={styles.finishedButton}>
            <Button label="Done" onPress={() => navigation.navigate('TimerHome')} />
          </View>
        </View>
      </AppBackground>
    );
  }

  return (
    <AppBackground style={styles.container}>
      <Header title={customWorkout.name} onBack={requestQuit} />
      <View style={styles.metaRow}>
        <EquipmentIcon rule={{ kind: 'fixed', gearCount: customWorkout.gearCount }} variant="inline" />
        <Text style={styles.metaText}>{weightLabel}</Text>
      </View>
      <ScrollView contentContainerStyle={[styles.content, frame('reading')]}>
        {session.phase === 'countdown' ? (
          <GlassCard style={styles.card} glow="md">
            <Text style={styles.sectionLabel}>Get Ready</Text>
            <Text style={styles.countdownNumber}>{session.countdownRemaining}</Text>
            <Text style={styles.roundCaption}>Round 1 of {session.totalRounds} begins shortly</Text>
            <View style={styles.skipRow}>
              <Button label="Skip" variant="secondary" onPress={session.skipCountdown} style={styles.skipButton} />
            </View>
          </GlassCard>
        ) : session.isResting ? (
          <GlassCard style={styles.card}>
            <Text style={styles.sectionLabel}>Recover — Continue When Ready</Text>
            <Text style={styles.restClock}>{formatClock(session.restElapsedSeconds)}</Text>
          </GlassCard>
        ) : session.phase === 'transition' ? (
          <GlassCard style={styles.card}>
            <Text style={styles.sectionLabel}>Next Round Starts In</Text>
            <Text style={styles.restClock}>{formatClock(session.transitionRemainingSeconds)}</Text>
          </GlassCard>
        ) : (
          <GlassCard style={styles.card} glow="md">
            <View style={styles.roundHeader}>
              <Text style={styles.sectionLabel}>Round</Text>
              <Text style={styles.roundCount}>
                {session.currentRound} / {session.totalRounds}
              </Text>
            </View>
            {workout.exercises.map((exercise, index) => (
              <Pressable
                key={exercise.id}
                style={styles.exerciseRow}
                onPress={() => {
                  const entry = exercise.libraryExerciseId
                    ? contentEngine.getExerciseLibraryEntry(exercise.libraryExerciseId)
                    : contentEngine.getExerciseLibraryEntryByName(exercise.name);
                  if (entry) {
                    (navigation.getParent() as any)?.navigate('HuntTab', {
                      screen: 'ExerciseDetail',
                      params: { exerciseId: entry.id },
                    });
                  }
                }}
                accessibilityRole="link"
              >
                <Text style={styles.exerciseIndex}>{index + 1}.</Text>
                <Text style={styles.exerciseName}>{exercise.displayName ?? exercise.name}</Text>
                <Text style={styles.exerciseTarget}>×{exercise.targetReps}</Text>
              </Pressable>
            ))}
            <Text style={styles.roundClock}>{formatClock(session.currentRoundElapsedSeconds)}</Text>
          </GlassCard>
        )}
        {saveError ? <Text style={styles.saveError}>{saveError}</Text> : null}
      </ScrollView>

      <View style={[styles.controls, frame('reading')]}>
        {session.phase !== 'countdown' ? (
          <View style={styles.controlsRow}>
            <View style={styles.controlWrap}>
              {session.isResting ? (
                <Button label="Continue" onPress={session.continueAfterRest} disabled={session.status !== 'active'} />
              ) : session.phase === 'transition' ? (
                <Button label={`Starting in ${session.transitionRemainingSeconds}`} onPress={session.continueAfterRest} disabled />
              ) : (
                <Button label="Complete Round" onPress={session.completeRound} disabled={session.status !== 'active'} />
              )}
            </View>
          </View>
        ) : null}
        <View style={styles.controlsRow}>
          {session.phase !== 'countdown' ? (
            <View style={styles.controlWrap}>
              <Button
                label={session.status === 'paused' ? 'Resume' : 'Pause'}
                variant="secondary"
                onPress={session.status === 'paused' ? session.resume : session.pause}
              />
            </View>
          ) : null}
          <View style={styles.controlWrap}>
            <Button label="Quit" variant="destructive" onPress={requestQuit} />
          </View>
        </View>
      </View>

      <ConfirmDialog
        visible={quitDialogVisible}
        title="Quit Workout?"
        message="This attempt will not be saved and won't count toward your statistics."
        cancelLabel="Keep Going"
        confirmLabel="Quit"
        onCancel={() => setQuitDialogVisible(false)}
        onConfirm={confirmQuit}
      />
    </AppBackground>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    marginTop: -spacing.xxs,
  },
  metaText: { fontFamily: fontFamily.monoRegular, fontSize: fontSize.sm, color: colors.bronze.base },
  content: { padding: spacing.md, gap: spacing.sm },
  card: { width: '100%', alignItems: 'center', padding: spacing.lg },
  sectionLabel: {
    fontFamily: fontFamily.displayRegular,
    fontSize: fontSize.xs,
    letterSpacing: 2,
    color: colors.text.muted,
    textTransform: 'uppercase',
  },
  countdownNumber: {
    fontFamily: fontFamily.displayBold,
    fontSize: 64,
    color: colors.gold,
    marginTop: spacing.xs,
  },
  roundCaption: { fontFamily: fontFamily.monoRegular, fontSize: fontSize.sm, color: colors.bronze.base, marginTop: spacing.sm },
  skipRow: { marginTop: spacing.md },
  skipButton: { minHeight: 36, paddingVertical: spacing.xxs },
  restClock: {
    fontFamily: fontFamily.monoBold,
    fontSize: 40,
    color: colors.bronze.base,
    marginTop: spacing.sm,
  },
  roundHeader: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginBottom: spacing.xs,
  },
  roundCount: { fontFamily: fontFamily.monoBold, fontSize: fontSize.sm, color: colors.ember.base, letterSpacing: 1 },
  // The Sovereign's numbered-movement row (StructureBlock), at Active
  // Hunt's mid-set reading size.
  exerciseRow: { alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', paddingVertical: spacing.xxs },
  exerciseIndex: { width: 26, fontFamily: fontFamily.monoRegular, fontSize: fontSize.base, color: colors.text.muted },
  exerciseName: { flex: 1, fontFamily: fontFamily.bodySemiBold, fontSize: 20, lineHeight: 25, color: colors.text.primary },
  exerciseTarget: { marginLeft: spacing.sm, fontFamily: fontFamily.monoBold, fontSize: 17, color: colors.bronze.active },
  roundClock: {
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.sm,
    color: colors.bronze.base,
    marginTop: spacing.md,
  },
  saveError: { fontFamily: fontFamily.bodyRegular, fontSize: fontSize.sm, color: colors.blood, textAlign: 'center' },
  controls: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.md,
    gap: spacing.sm,
  },
  controlsRow: { flexDirection: 'row', gap: spacing.sm },
  controlWrap: { flex: 1 },
  missingText: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.base,
    color: colors.text.muted,
    textAlign: 'center',
    marginTop: spacing.xl,
  },
  missingButton: { margin: spacing.lg },
  finishedWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg, gap: spacing.xs },
  finishedTitle: {
    textAlign: 'center',
    fontFamily: fontFamily.displayBold,
    fontSize: fontSize.xl,
    color: colors.gold,
    textTransform: 'uppercase',
    letterSpacing: 2,
    marginTop: spacing.xs,
  },
  finishedName: {
    fontFamily: fontFamily.bodySemiBold,
    fontSize: fontSize.lg,
    color: colors.text.primary,
    textAlign: 'center',
  },
  finishedTime: {
    fontFamily: fontFamily.monoBold,
    fontSize: 40,
    color: colors.text.primary,
    marginTop: spacing.sm,
  },
  finishedMeta: { fontFamily: fontFamily.monoRegular, fontSize: fontSize.sm, color: colors.bronze.base, textAlign: 'center' },
  finishedNote: { fontFamily: fontFamily.bodyRegular, fontSize: fontSize.sm, color: colors.text.muted, marginTop: spacing.xs },
  finishedButton: { alignSelf: 'stretch', marginTop: spacing.lg },
});
