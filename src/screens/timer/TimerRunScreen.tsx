import React, { useCallback, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { TimerStackParamList } from '../../navigation/types';
import { Header, Button, GlassCard, AppBackground, ConfirmDialog } from '../../components/core';
import { ProgressBar } from '../../components/progress';
import { TimerWidget } from '../../components/workout';
import { contentEngine } from '../../../engines/content';
import { useTimerSession } from '../../../engines/timer/useTimerSession';
import { audioEngine } from '../../../engines/audio/AudioEngine';
import { useAppStore } from '../../store';
import { useConditionalKeepAwake } from '../../utils/useConditionalKeepAwake';
import { TimerInterval, TimerPreset } from '../../models';
import { colors, fontFamily, fontSize, spacing } from '../../theme';
import { useResponsiveLayout } from '../../utils/useResponsiveLayout';
import { getActiveHuntDesktopMetrics } from '../../utils/responsiveLayout';

type Props = NativeStackScreenProps<TimerStackParamList, 'TimerRun'>;

function formatClock(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return { minutes, seconds };
}

function playIntervalStartSound(interval: TimerInterval) {
  if (interval.startSound && interval.startSound !== 'none') {
    audioEngine.playSound(interval.startSound);
  }
}

export function TimerRunScreen({ route, navigation }: Props) {
  const { presetId, isBuiltIn } = route.params;
  const userPresets = useAppStore((state) => state.userTimerPresets);
  const saveTimerResult = useAppStore((state) => state.saveTimerResult);

  const preset: TimerPreset | undefined = isBuiltIn
    ? contentEngine.getBuiltInTimerPresets().find((p) => p.id === presetId)
    : userPresets.find((p) => p.id === presetId);

  if (!preset) {
    return (
      <AppBackground style={styles.container}>
        <Header title="Not Found" onBack={() => navigation.goBack()} />
        <View style={styles.missingState}>
          <Text style={styles.missingText}>This timer could not be found.</Text>
        </View>
      </AppBackground>
    );
  }

  return <TimerRunSession preset={preset} onExit={() => navigation.goBack()} onSave={saveTimerResult} />;
}

interface TimerRunSessionProps {
  preset: TimerPreset;
  onExit: () => void;
  onSave: (params: {
    presetId: string;
    presetName: string;
    totalDurationSeconds: number;
    weightKg: number | null;
  }) => Promise<unknown>;
}

function TimerRunSession({ preset, onExit, onSave }: TimerRunSessionProps) {
  // Desktop Support: centred column and a larger countdown on a laptop.
  const responsive = useResponsiveLayout();
  const desktopDigitSize = responsive.isDesktop
    ? getActiveHuntDesktopMetrics(responsive.width, responsive.height).timerDigitSize
    : undefined;
  const actionCell = responsive.isDesktop ? styles.actionCellDesktop : undefined;
  const [isSaving, setIsSaving] = useState(false);
  /** One save at a time, even for two presses inside one render (the state lags a render). */
  const savingRef = useRef(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [quitDialogVisible, setQuitDialogVisible] = useState(false);
  const keepScreenAwake = useAppStore((state) => state.settings?.keepScreenAwake ?? false);
  useConditionalKeepAwake(keepScreenAwake);

  const handleTick = useCallback((remaining: number) => {
    if (remaining === 10) {
      audioEngine.playSound('countdown');
    } else if (remaining > 0 && remaining <= 3) {
      audioEngine.playSound('countdownUrgent');
    }
  }, []);

  const handleComplete = useCallback(() => {
    audioEngine.playSound('finish');
  }, []);

  const session = useTimerSession(preset, {
    onIntervalStart: playIntervalStartSound,
    onTick: handleTick,
    onComplete: handleComplete,
  });

  const clock = formatClock(session.remainingSeconds ?? 0);
  const isCountingDown = session.currentStep.interval.type === 'timed' || session.currentStep.interval.type === 'random';
  const isManualType = session.currentStep.interval.type === 'reps' || session.currentStep.interval.type === 'open';

  // Only a timer that ran to completion is ever saved (Finish exists only
  // then); End/Back before that saves nothing.
  const handleFinish = async () => {
    if (isSaving || !session.isComplete) return;
    if (savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    setSaveError(null);
    try {
      await onSave({
        presetId: preset.id,
        presetName: preset.name,
        totalDurationSeconds: session.elapsedTotalSeconds,
        weightKg: null,
      });
      onExit();
    } catch {
      // The save runs in one transaction: nothing was written, so Finish can simply be tried again.
      setSaveError("Couldn't save this timer. Nothing was recorded — tap Finish to try again.");
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  // Correction Sprint 3: the in-app ConfirmDialog, not Alert.alert —
  // Alert.alert is an empty function on the web build, so End did nothing
  // in the PWA. A finished timer has nothing left to lose, so Back simply
  // leaves; otherwise nothing is saved and the screen closes on confirm.
  const handleQuit = () => {
    if (session.isComplete) {
      onExit();
      return;
    }
    setQuitDialogVisible(true);
  };

  return (
    <AppBackground style={styles.container}>
      <Header title={preset.name} onBack={handleQuit} />
      <ScrollView contentContainerStyle={[styles.content, responsive.frame('reading')]}>
        <ProgressBar
          progress={preset.rounds.length > 0 ? (session.stepIndex + 1) / session.totalSteps : 0}
          style={styles.progressBar}
        />
        <Text style={styles.roundLabel}>{session.currentStep.roundName}</Text>

        {session.isComplete ? (
          <GlassCard style={styles.completeCard} glow="lg">
            <Text style={styles.completeTitle}>Timer Complete</Text>
            <Text style={styles.completeCaption}>
              Total time {formatClock(session.elapsedTotalSeconds).minutes}:
              {formatClock(session.elapsedTotalSeconds).seconds.toString().padStart(2, '0')}
            </Text>
          </GlassCard>
        ) : (
          <>
            <GlassCard style={styles.intervalCard} glow="md">
              <Text style={styles.intervalLabel}>{session.currentStep.interval.label}</Text>
              {session.nextStep ? (
                <Text style={styles.nextLabel}>
                  Next: {session.nextStep.interval.label}
                  {session.nextStep.roundIndex !== session.currentStep.roundIndex
                    ? ` (${session.nextStep.roundName})`
                    : ''}
                </Text>
              ) : (
                <Text style={styles.nextLabel}>Final interval</Text>
              )}
            </GlassCard>

            {isCountingDown ? (
              <TimerWidget
                label={session.currentStep.interval.label}
                minutes={clock.minutes}
                seconds={clock.seconds}
                isRunning={session.status === 'active'}
                hero={responsive.isDesktop}
                digitSize={desktopDigitSize}
              />
            ) : (
              <View style={styles.manualBlock}>
                <Text style={styles.manualText}>
                  {session.currentStep.interval.type === 'reps' ? 'Complete your reps' : 'Work until ready'}
                </Text>
              </View>
            )}

            {session.status === 'awaiting-start' ? (
              <Button label="Continue" onPress={session.beginManualStart} style={styles.wideButton} />
            ) : isManualType ? (
              <Button label="Mark Complete" onPress={session.markStepComplete} style={styles.wideButton} />
            ) : null}
          </>
        )}

        {/* Desktop Support: on a laptop window the controls share one row,
            so the larger timer never pushes Skip / End below the fold
            (seen at 1024×600). Phones keep the vertical stack — the cell
            wrapper has no style there. */}
        <View style={[styles.actions, responsive.isDesktop && !session.isComplete && styles.actionsRow]}>
          {session.isComplete ? (
            <Button
              label={isSaving ? 'Saving…' : 'Finish'}
              onPress={handleFinish}
              disabled={isSaving}
              style={styles.actionButton}
            />
          ) : (
            <>
              {session.status !== 'awaiting-start' ? (
                <View style={actionCell}>
                  <Button
                    label={session.status === 'paused' ? 'Resume' : 'Pause'}
                    onPress={session.status === 'paused' ? session.resume : session.pause}
                    style={styles.actionButton}
                  />
                </View>
              ) : null}
              <View style={actionCell}>
                <Button
                  label="Previous"
                  variant="secondary"
                  onPress={session.goToPrevious}
                  disabled={session.stepIndex === 0}
                  style={styles.actionButton}
                />
              </View>
              <View style={actionCell}>
                <Button label="Skip" variant="secondary" onPress={session.skip} style={styles.actionButton} />
              </View>
              <View style={actionCell}>
                <Button label="End" variant="destructive" onPress={handleQuit} style={styles.actionButton} />
              </View>
            </>
          )}
        </View>
        {saveError ? <Text style={styles.saveError}>{saveError}</Text> : null}
      </ScrollView>
      <ConfirmDialog
        visible={quitDialogVisible}
        title="End Timer?"
        message="This session will not be saved."
        cancelLabel="Keep Going"
        confirmLabel="End"
        onCancel={() => setQuitDialogVisible(false)}
        onConfirm={() => {
          setQuitDialogVisible(false);
          onExit();
        }}
      />
    </AppBackground>
  );
}

const styles = StyleSheet.create({
  saveError: { marginTop: spacing.sm, fontFamily: fontFamily.bodyRegular, fontSize: fontSize.sm, color: colors.ember.base, textAlign: 'center' },
  container: {
    flex: 1,
  },
  content: {
    alignItems: 'center',
    padding: spacing.lg,
    gap: spacing.sm,
  },
  missingState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  missingText: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.lg,
    color: colors.text.secondary,
  },
  progressBar: {
    width: '100%',
  },
  roundLabel: {
    fontFamily: fontFamily.displayRegular,
    fontSize: fontSize.sm,
    letterSpacing: 2,
    color: colors.bronze.base,
    textTransform: 'uppercase',
  },
  intervalCard: {
    width: '100%',
    alignItems: 'center',
    marginTop: spacing.sm,
    paddingVertical: spacing.lg,
  },
  intervalLabel: {
    fontFamily: fontFamily.displayBold,
    fontSize: fontSize.display,
    color: colors.text.primary,
    textTransform: 'uppercase',
    textAlign: 'center',
  },
  nextLabel: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.sm,
    color: colors.text.muted,
    marginTop: spacing.xs,
  },
  manualBlock: {
    paddingVertical: spacing.xl,
  },
  manualText: {
    fontFamily: fontFamily.bodySemiBold,
    fontSize: fontSize.lg,
    color: colors.text.secondary,
  },
  wideButton: {
    width: '100%',
  },
  completeCard: {
    width: '100%',
    alignItems: 'center',
    marginTop: spacing.md,
  },
  completeTitle: {
    textAlign: 'center',
    fontFamily: fontFamily.displayBold,
    fontSize: fontSize.xl,
    color: colors.gold,
    textTransform: 'uppercase',
    letterSpacing: 2,
  },
  completeCaption: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.base,
    color: colors.text.secondary,
    marginTop: spacing.xs,
  },
  actions: {
    width: '100%',
    gap: spacing.sm,
    marginTop: spacing.lg,
  },
  actionButton: {
    width: '100%',
  },
  actionsRow: {
    flexDirection: 'row',
  },
  actionCellDesktop: {
    flex: 1,
    minWidth: 0,
  },
});
