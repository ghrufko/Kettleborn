import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, TextInput } from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { TimerStackParamList } from '../../navigation/types';
import { Header, Button, GlassCard, AppBackground, ConfirmDialog } from '../../components/core';
import { audioEngine } from '../../../engines/audio/AudioEngine';
import { useAppStore } from '../../store';
import {
  IDLE_CLOCK,
  StopwatchClock,
  STOPWATCH_COUNTDOWN_SECONDS,
  advanceClock,
  cancelCountdown,
  countdownRemainingSeconds,
  currentLapDisplaySeconds,
  elapsedMs as clockElapsedMs,
  elapsedSeconds as clockElapsedSeconds,
  finishClock,
  lapMarksToSavedSeconds,
  lapRecords,
  pauseClock,
  recordLap,
  resumeClock,
  skipCountdown,
  startCountdown,
} from '../../utils/stopwatchClock';
import { colors, fontFamily, fontSize, radii, spacing } from '../../theme';
import { useResponsiveLayout } from '../../utils/useResponsiveLayout';
import { getActiveHuntDesktopMetrics } from '../../utils/responsiveLayout';

type Props = NativeStackScreenProps<TimerStackParamList, 'Stopwatch'>;

function formatElapsed(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const mm = m.toString().padStart(2, '0');
  const ss = s.toString().padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** How often the display re-reads the wall clock while counting — the time itself never depends on it. */
const DISPLAY_TICK_MS = 250;

/**
 * Stopwatch (Timer mode): a 10-second countdown (skippable), then a plain
 * running clock with LAP and a freeform note, saved as its own
 * StopwatchResult — never a Monster Hunt or Custom Workout. No Battle
 * Engine, XP, Hunt Rank or monster progression is touched anywhere here.
 *
 * Correction Sprint 3: the clock is src/utils/stopwatchClock.ts — read
 * from the wall clock, so the countdown is never counted and a throttled
 * interval can't lose time; every transition there is a no-op from the
 * wrong phase, so nothing can start twice. Confirmations use the in-app
 * ConfirmDialog: Alert.alert is an empty function on the web build, which
 * is why Reset and Discard used to do nothing in the PWA.
 */
export function StopwatchScreen({ navigation }: Props) {
  // Desktop Support: centred column and a larger clock on a laptop.
  const responsive = useResponsiveLayout();
  const desktopClock = responsive.isDesktop
    ? { fontSize: getActiveHuntDesktopMetrics(responsive.width, responsive.height).timerDigitSize }
    : null;
  const saveStopwatchResult = useAppStore((state) => state.saveStopwatchResult);
  const [clock, setClock] = useState<StopwatchClock>(IDLE_CLOCK);
  const clockRef = useRef(clock);
  const [now, setNow] = useState(() => Date.now());
  // Total elapsed ms at each LAP press (see recordLap). The ref mirrors it
  // so two presses inside one render can never both record.
  const [lapMarks, setLapMarks] = useState<number[]>([]);
  const lapMarksRef = useRef<number[]>([]);
  const [note, setNote] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const savingRef = useRef(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [dialog, setDialog] = useState<'reset' | 'discard' | null>(null);
  const lastCountdownSecond = useRef<number | null>(null);

  /** Every change goes through here, so the ref the interval reads is never stale. */
  const update = useCallback((next: (current: StopwatchClock, at: number) => StopwatchClock) => {
    const at = Date.now();
    const result = next(clockRef.current, at);
    clockRef.current = result;
    setClock(result);
    setNow(at);
  }, []);

  const isTicking = clock.phase === 'countdown' || clock.phase === 'running';
  useEffect(() => {
    if (!isTicking) return;
    const id = setInterval(() => update((current, at) => advanceClock(current, at)), DISPLAY_TICK_MS);
    return () => clearInterval(id);
  }, [isTicking, update]);

  // Leaving the screen (Back, or another tab) cancels a countdown that
  // hasn't finished — it never starts the stopwatch behind the player's
  // back. A running stopwatch keeps running, as it always has.
  useFocusEffect(
    useCallback(() => () => update((current) => cancelCountdown(current)), [update])
  );

  const remaining = countdownRemainingSeconds(clock, now);
  useEffect(() => {
    if (clock.phase !== 'countdown') {
      lastCountdownSecond.current = null;
      return;
    }
    if (remaining === lastCountdownSecond.current) return;
    lastCountdownSecond.current = remaining;
    if (remaining > 0 && remaining <= 3) audioEngine.playSound('countdownUrgent');
  }, [clock.phase, remaining]);

  const elapsed = clockElapsedSeconds(clock, now);
  const hasLaps = lapMarks.length > 0;
  // Correction Sprint 4: once a lap exists, the large display times the
  // current lap and the total moves to the line beneath it.
  const currentLap = currentLapDisplaySeconds(lapMarks, clock, now);
  const records = lapRecords(lapMarks);
  const lastLap = records.length > 0 ? records[records.length - 1] : null;

  const setMarks = (marks: number[]) => {
    lapMarksRef.current = marks;
    setLapMarks(marks);
  };

  const lap = () => {
    const at = Date.now();
    const next = recordLap(lapMarksRef.current, clockRef.current, at);
    if (next === lapMarksRef.current) return;
    setMarks(next);
    setNow(at);
  };

  const resetToIdle = () => {
    update(() => IDLE_CLOCK);
    setMarks([]);
    setNote('');
    setSaved(false);
    setDialog(null);
  };

  const save = async () => {
    if (savingRef.current || isSaving) return;
    savingRef.current = true;
    setIsSaving(true);
    setSaveError(null);
    try {
      await saveStopwatchResult({ elapsedSeconds: elapsed, laps: lapMarksToSavedSeconds(lapMarks), note });
      setSaved(true);
    } catch {
      // One transaction: nothing was written, so saving again cannot create a duplicate.
      setSaveError("Couldn't save this session. Nothing was recorded — try Save Session again.");
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  if (saved) {
    return (
      <AppBackground style={styles.container}>
        <Header title="Stopwatch" onBack={() => navigation.navigate('TimerHome')} />
        <View style={[styles.savedWrap, responsive.frame('reading')]}>
          <Ionicons name="checkmark-circle" size={56} color={colors.gold} />
          <Text style={styles.savedTitle}>Session Saved</Text>
          <Text style={styles.savedTime}>{formatElapsed(elapsed)}</Text>
          <Text style={styles.savedSubtitle}>It's in your Chronicle now.</Text>
          <View style={styles.fullWidth}>
            <Button label="New Session" onPress={resetToIdle} />
          </View>
          <View style={styles.fullWidth}>
            <Button label="Back to Timer" variant="secondary" onPress={() => navigation.navigate('TimerHome')} />
          </View>
        </View>
      </AppBackground>
    );
  }

  return (
    <AppBackground style={styles.container}>
      <Header title="Stopwatch" onBack={() => navigation.navigate('TimerHome')} />
      <ScrollView contentContainerStyle={[styles.content, responsive.frame('reading')]}>
        {clock.phase === 'countdown' ? (
          <GlassCard style={styles.countdownCard} glow="md">
            <Text style={styles.sectionLabel}>Get Ready</Text>
            <View style={styles.countdownRing}>
              <Text style={styles.countdownNumber} accessibilityLiveRegion="polite">
                {remaining}
              </Text>
            </View>
            <Text style={styles.countdownCaption}>The stopwatch starts at zero</Text>
            <View style={styles.countdownActions}>
              <View style={styles.flexCell}>
                <Button label="Cancel" variant="secondary" onPress={() => update((current) => cancelCountdown(current))} />
              </View>
              <View style={styles.flexCell}>
                <Button label="Skip" onPress={() => update((current, at) => skipCountdown(current, at))} />
              </View>
            </View>
          </GlassCard>
        ) : (
          <View style={styles.clockWrap}>
            <Text style={styles.clockLabel}>
              {clock.phase === 'idle'
                ? `${STOPWATCH_COUNTDOWN_SECONDS}-second countdown, then go`
                : clock.phase === 'running'
                  ? 'Running'
                  : clock.phase === 'paused'
                    ? 'Paused'
                    : 'Final Time'}
            </Text>
            {hasLaps && clock.phase !== 'reviewing' ? (
              <>
                <Text
                  style={[styles.clockText, desktopClock, clock.phase === 'paused' && styles.clockTextPaused]}
                  accessibilityLabel={`Current lap ${formatElapsed(currentLap)}`}
                >
                  {formatElapsed(currentLap)}
                </Text>
                <Text style={styles.lapCaption}>Lap {lapMarks.length + 1}</Text>
                <View style={styles.subClockRow}>
                  <View style={styles.subClockCell}>
                    <Text style={styles.subClockLabel}>Total</Text>
                    <Text style={styles.subClockValue}>{formatElapsed(elapsed)}</Text>
                  </View>
                  {lastLap ? (
                    <View style={styles.subClockCell}>
                      <Text style={styles.subClockLabel}>Last Lap</Text>
                      <Text style={styles.subClockValue}>{formatElapsed(lastLap.durationSeconds)}</Text>
                    </View>
                  ) : null}
                </View>
              </>
            ) : (
              <Text style={[styles.clockText, desktopClock, clock.phase === 'paused' && styles.clockTextPaused]}>
                {formatElapsed(elapsed)}
              </Text>
            )}
          </View>
        )}

        {clock.phase === 'reviewing' ? (
          <>
            <GlassCard style={styles.card}>
              <Text style={styles.sectionLabel}>Note</Text>
              <Text style={styles.noteHint}>
                What you did, kettlebells used, rounds/reps, how it felt — anything, or nothing.
              </Text>
              <TextInput
                style={styles.noteInput}
                placeholder="Optional note…"
                placeholderTextColor={colors.text.muted}
                value={note}
                onChangeText={setNote}
                multiline
                maxLength={500}
              />
            </GlassCard>
            {hasLaps ? <LapList marks={lapMarks} /> : null}
            <Button label={isSaving ? 'Saving…' : 'Save Session'} onPress={save} disabled={isSaving} />
            {saveError ? <Text style={styles.saveError}>{saveError}</Text> : null}
            <Button label="Discard" variant="destructive" onPress={() => setDialog('discard')} disabled={isSaving} />
          </>
        ) : clock.phase === 'countdown' ? null : (
          <>
            {clock.phase === 'idle' ? (
              <Button label="Start" onPress={() => update((current, at) => startCountdown(current, at))} />
            ) : clock.phase === 'running' ? (
              <Button label="Pause" variant="secondary" onPress={() => update((current, at) => pauseClock(current, at))} />
            ) : (
              <Button label="Resume" onPress={() => update((current, at) => resumeClock(current, at))} />
            )}

            {clock.phase !== 'idle' ? (
              <Pressable
                onPress={lap}
                disabled={clock.phase !== 'running'}
                accessibilityRole="button"
                accessibilityLabel="Lap"
                style={({ pressed }) => [
                  styles.lapButton,
                  clock.phase !== 'running' && styles.lapButtonDisabled,
                  pressed && clock.phase === 'running' && styles.lapButtonPressed,
                ]}
              >
                <Text style={styles.lapButtonText}>LAP</Text>
              </Pressable>
            ) : null}

            {clock.phase !== 'idle' ? (
              <View style={styles.secondaryRow}>
                <View style={styles.flexCell}>
                  <Button
                    label="Reset"
                    variant="secondary"
                    onPress={() => (clockElapsedMs(clock, now) === 0 && !hasLaps ? resetToIdle() : setDialog('reset'))}
                  />
                </View>
                <View style={styles.flexCell}>
                  <Button label="Finish" onPress={() => update((current, at) => finishClock(current, at))} />
                </View>
              </View>
            ) : null}

            {hasLaps ? <LapList marks={lapMarks} /> : null}
          </>
        )}
      </ScrollView>

      <ConfirmDialog
        visible={dialog !== null}
        title={dialog === 'reset' ? 'Reset Stopwatch?' : 'Discard This Session?'}
        message="This time will not be saved. This cannot be undone."
        cancelLabel="Keep It"
        confirmLabel={dialog === 'reset' ? 'Reset' : 'Discard'}
        onCancel={() => setDialog(null)}
        onConfirm={resetToIdle}
      />
    </AppBackground>
  );
}

function LapList({ marks }: { marks: number[] }) {
  const records = lapRecords(marks);
  return (
    <GlassCard style={styles.card}>
      <View style={styles.lapHeaderRow}>
        <Text style={[styles.sectionLabel, styles.lapHeaderLabel]}>Laps</Text>
        <Text style={[styles.lapHeaderColumn, styles.lapHeaderTime]}>Lap Time</Text>
        <Text style={[styles.lapHeaderColumn, styles.lapHeaderTotal]}>Total</Text>
      </View>
      {/* Each completed lap's own duration, with the total at its end —
          most recent first, so the lap just finished is always on top. */}
      {[...records].reverse().map((record) => (
        <View key={record.number} style={styles.lapRow}>
          <Text style={styles.lapIndex}>Lap {record.number}</Text>
          <Text style={styles.lapTime}>{formatElapsed(record.durationSeconds)}</Text>
          <Text style={styles.lapTotal}>{formatElapsed(record.totalSeconds)}</Text>
        </View>
      ))}
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  saveError: { fontFamily: fontFamily.bodyRegular, fontSize: fontSize.sm, color: colors.ember.base, textAlign: 'center' },
  container: {
    flex: 1,
  },
  content: {
    padding: spacing.md,
    paddingBottom: spacing.xxl,
    gap: spacing.md,
  },
  fullWidth: {
    alignSelf: 'stretch',
  },
  flexCell: {
    flex: 1,
  },
  clockWrap: {
    alignItems: 'center',
    paddingVertical: spacing.lg,
  },
  clockLabel: {
    fontFamily: fontFamily.displayRegular,
    fontSize: fontSize.xs,
    letterSpacing: 2,
    textTransform: 'uppercase',
    color: colors.text.muted,
  },
  clockText: {
    fontFamily: fontFamily.monoBold,
    fontSize: 64,
    color: colors.text.primary,
    marginTop: spacing.xs,
  },
  clockTextPaused: {
    color: colors.text.secondary,
  },
  lapCaption: {
    fontFamily: fontFamily.displayRegular,
    fontSize: fontSize.xs,
    letterSpacing: 2,
    textTransform: 'uppercase',
    color: colors.ember.base,
    marginTop: spacing.xxs,
  },
  subClockRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: spacing.lg,
    marginTop: spacing.md,
  },
  subClockCell: {
    alignItems: 'center',
  },
  subClockLabel: {
    fontFamily: fontFamily.displayRegular,
    fontSize: fontSize.xs,
    letterSpacing: 1.5,
    textTransform: 'uppercase',
    color: colors.text.muted,
  },
  subClockValue: {
    fontFamily: fontFamily.monoBold,
    fontSize: fontSize.lg,
    color: colors.text.secondary,
    marginTop: 2,
  },
  lapHeaderRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    marginBottom: spacing.xxs,
  },
  lapHeaderLabel: {
    flex: 1,
    marginBottom: 0,
  },
  lapHeaderColumn: {
    flex: 1,
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.xs,
    color: colors.text.muted,
    textTransform: 'uppercase',
  },
  lapHeaderTime: {
    textAlign: 'center',
  },
  lapHeaderTotal: {
    textAlign: 'right',
  },
  countdownCard: {
    width: '100%',
    alignItems: 'center',
    paddingVertical: spacing.lg,
  },
  // The Hunt's own pre-round countdown look (Active Hunt's gold numeral),
  // set in a bronze ring so it reads as a separate beat from the stopwatch
  // clock that follows it.
  countdownRing: {
    marginTop: spacing.md,
    width: 132,
    height: 132,
    borderRadius: 66,
    borderWidth: 2,
    borderColor: colors.bronze.base,
    backgroundColor: colors.charcoal.base,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countdownNumber: {
    fontFamily: fontFamily.displayBold,
    fontSize: 64,
    lineHeight: 72,
    color: colors.gold,
  },
  countdownCaption: {
    marginTop: spacing.md,
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.sm,
    color: colors.bronze.base,
  },
  countdownActions: {
    alignSelf: 'stretch',
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.lg,
  },
  lapButton: {
    minHeight: 72,
    borderRadius: radii.md,
    backgroundColor: colors.charcoal.base,
    borderWidth: 1,
    borderColor: colors.bronze.base,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lapButtonPressed: {
    opacity: 0.75,
  },
  lapButtonDisabled: {
    opacity: 0.4,
  },
  lapButtonText: {
    fontFamily: fontFamily.displayBold,
    fontSize: fontSize.lg,
    color: colors.ember.base,
    letterSpacing: 3,
  },
  secondaryRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  card: {
    width: '100%',
  },
  sectionLabel: {
    fontFamily: fontFamily.displayRegular,
    fontSize: fontSize.xs,
    letterSpacing: 2,
    textTransform: 'uppercase',
    color: colors.text.muted,
    marginBottom: spacing.xs,
  },
  noteHint: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.xs,
    color: colors.text.muted,
    marginBottom: spacing.sm,
  },
  noteInput: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.base,
    color: colors.text.primary,
    minHeight: 72,
    textAlignVertical: 'top',
    borderBottomWidth: 1,
    borderBottomColor: colors.border.hairline,
    paddingBottom: spacing.sm,
  },
  lapRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.xs,
    borderBottomWidth: 1,
    borderBottomColor: colors.border.hairline,
  },
  lapIndex: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.sm,
    color: colors.text.muted,
    flex: 1,
  },
  lapTime: {
    fontFamily: fontFamily.monoBold,
    fontSize: fontSize.sm,
    color: colors.text.primary,
    flex: 1,
    textAlign: 'center',
  },
  lapTotal: {
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.xs,
    color: colors.text.muted,
    flex: 1,
    textAlign: 'right',
  },
  savedWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
    gap: spacing.sm,
  },
  savedTitle: {
    fontFamily: fontFamily.displayBold,
    fontSize: fontSize.lg,
    color: colors.text.primary,
    textTransform: 'uppercase',
    letterSpacing: 2,
  },
  savedTime: {
    fontFamily: fontFamily.monoBold,
    fontSize: 40,
    color: colors.text.primary,
  },
  savedSubtitle: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.sm,
    color: colors.text.muted,
    marginBottom: spacing.sm,
  },
});
