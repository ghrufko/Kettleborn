import React, { useCallback, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { NavigationProp, useFocusEffect, useNavigation } from '@react-navigation/native';
import { Header, GlassCard, AppBackground, Button } from '../../components/core';
import { TrainingAnalysisModal } from '../../components/chronicle/TrainingAnalysisModal';
import { useAppStore } from '../../store';
import { contentEngine } from '../../../engines/content';
import { groupResultsByDay } from '../../utils/timeline';
import { getHuntRank } from '../../utils/huntRank';
import { getWeeklySummary, getMonthlySummary, getTrainingCalendar } from '../../utils/chronicleSummary';
import { ExerciseStats, WeaknessProfile } from '../../utils/exerciseStats';
import { getLongestSilenceDays, getMostDangerousOpponent } from '../../utils/chronicleStory';
import { convertDisplayToKg, convertKgToDisplay, formatVolume, formatWeightPair } from '../../utils/weight';
import { formatCount } from '../../utils/countFormat';
import { getPerformedWorkout } from '../../utils/resultWorkout';
import { formatExerciseRecord, getExerciseRecordParts } from '../../utils/exerciseRecordFormat';
import {
  customResultLoadPerRepKg,
  customResultsThisMonth,
  customResultsThisWeek,
  getCustomResultMovements,
  getCustomWorkoutTotals,
  getIntervalTimerTotals,
} from '../../utils/customWorkoutStats';
import { WorkoutResult, CustomWorkoutResult, StopwatchResult, TimerResult } from '../../models';
import { ChronicleStackParamList, MainTabsParamList } from '../../navigation/types';
import { colors, fontFamily, fontSize, spacing } from '../../theme';
import { useResponsiveLayout } from '../../utils/useResponsiveLayout';

function formatElapsed(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

const WEEKDAY_LABELS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

const RANK_COLORS: Record<string, string> = {
  S: colors.gold,
  A: colors.ember.base,
  B: colors.bronze.base,
  C: colors.text.secondary,
};

export function ChronicleScreen() {
  // Desktop Support: centred, width-capped column on wide windows (phones unchanged).
  const { frame } = useResponsiveLayout();
  const navigation = useNavigation<NavigationProp<ChronicleStackParamList>>();
  const tabNavigation = navigation.getParent<NavigationProp<MainTabsParamList>>();
  const chronicle = useAppStore((state) => state.chronicle);
  const getAllResults = useAppStore((state) => state.getAllResults);
  const getAllExerciseStats = useAppStore((state) => state.getAllExerciseStats);
  const getWeaknessProfile = useAppStore((state) => state.getWeaknessProfile);
  const getAllCustomWorkoutResults = useAppStore((state) => state.getAllCustomWorkoutResults);
  const getAllStopwatchResults = useAppStore((state) => state.getAllStopwatchResults);
  const getAllTimerResults = useAppStore((state) => state.getAllTimerResults);
  const unitPreference = useAppStore((state) => state.settings?.unitPreference ?? 'kg');
  const [groups, setGroups] = useState<ReturnType<typeof groupResultsByDay>>([]);
  const [allResults, setAllResults] = useState<WorkoutResult[]>([]);
  const [exerciseStats, setExerciseStats] = useState<ExerciseStats[]>([]);
  const [weaknessProfile, setWeaknessProfile] = useState<WeaknessProfile | null>(null);
  const [customWorkoutResults, setCustomWorkoutResults] = useState<CustomWorkoutResult[]>([]);
  const [stopwatchResults, setStopwatchResults] = useState<StopwatchResult[]>([]);
  const [timerResults, setTimerResults] = useState<TimerResult[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  // Correction Sprint 4: AI Training Analysis — built from the records
  // this screen already loaded, plus the player's own kettlebells.
  const [analysisOpen, setAnalysisOpen] = useState(false);
  const equipment = useAppStore((state) => state.equipment);
  const ownedKettlebellsKg = useMemo(
    () => equipment.filter((item) => item.type === 'kettlebell' && item.owned).map((item) => convertDisplayToKg(item.weight, item.unit)),
    [equipment]
  );

  // useFocusEffect (not a plain useEffect) so this re-fetches every time the
  // Journal tab regains focus, not just on first mount — this screen stays
  // mounted across tab switches (React Navigation's default tab behavior),
  // so a plain useEffect with these stable store-action deps would only
  // ever run once and go stale after a Hunt completes elsewhere.
  useFocusEffect(
    useCallback(() => {
      getAllResults().then((results) => {
        setGroups(groupResultsByDay(results));
        setAllResults(results);
        setIsLoading(false);
      });
      getAllExerciseStats().then(setExerciseStats);
      getWeaknessProfile().then(setWeaknessProfile);
      // Journal integration (§9): Custom Workout results, read separately
      // — they never feed groupResultsByDay, getWeeklySummary/
      // getMonthlySummary, or the Chronicle aggregate (XP/rank/streak).
      // Since Correction Sprint 3 they DO count in exerciseStats/
      // weaknessProfile (merged in the store) and in Total Training
      // Volume; their own sessions are the "Custom Workouts" section.
      getAllCustomWorkoutResults().then(setCustomWorkoutResults);
      // Stopwatch: same "real session, not a monster-hunt RPG one"
      // treatment as Custom Workout results directly above — its own
      // separate fetch/state, its own section below, never touching any
      // of the monster-scoped stats this screen also computes.
      getAllStopwatchResults().then(setStopwatchResults);
      // Correction Sprint 3: completed Interval Timer sessions — training
      // time and their own Journal section only.
      getAllTimerResults().then(setTimerResults);
    }, [
      getAllTimerResults,
      getAllResults,
      getAllExerciseStats,
      getWeaknessProfile,
      getAllCustomWorkoutResults,
      getAllStopwatchResults,
    ])
  );

  const weeklySummary = getWeeklySummary(allResults);
  const monthlySummary = getMonthlySummary(allResults);
  // Correction Sprint 3: the calendar is general training activity — a
  // completed Hunt or a completed Custom Workout marks its day (once).
  const calendarDays = getTrainingCalendar(
    allResults,
    new Date(),
    customWorkoutResults.map((result) => result.completedAt)
  );
  const longestSilenceDays = getLongestSilenceDays(allResults);
  const dangerousOpponent = getMostDangerousOpponent(
    allResults,
    (id) => contentEngine.getMonster(id),
    (id) => contentEngine.getWorkout(id)
  );
  // Correction Sprint 3: completed Custom Workouts, totalled from their
  // own table — never folded into the Hunt figures (weekly/monthly
  // "hunts", ranks, the Hunt timeline), only added where a figure is
  // explicitly all training (Total Training Volume, Exercise Records).
  const libraryById = (id: string) => contentEngine.getExerciseLibraryEntry(id);
  const libraryByName = (name: string) => contentEngine.getExerciseLibraryEntryByName(name);
  const customLifetime = getCustomWorkoutTotals(customWorkoutResults, libraryById, libraryByName);
  const customWeek = getCustomWorkoutTotals(customResultsThisWeek(customWorkoutResults), libraryById, libraryByName);
  const customMonth = getCustomWorkoutTotals(customResultsThisMonth(customWorkoutResults), libraryById, libraryByName);
  const intervalTotals = getIntervalTimerTotals(timerResults);
  const totalTrainingMinutes = Math.floor(
    (chronicle?.totalTrainingMinutes ?? 0) + customLifetime.totalMinutes + intervalTotals.totalMinutes
  );
  const leadingBlanks = new Date(
    new Date().getFullYear(),
    new Date().getMonth(),
    1
  ).getDay();

  return (
    <AppBackground style={styles.container}>
      <Header title="Hunter's Journal" />
      <ScrollView contentContainerStyle={[styles.content, frame('reading')]}>
        <GlassCard>
          <Text style={styles.sectionLabel}>Lifetime Record</Text>
          <View style={styles.statRow}>
            <Text style={styles.statLabel}>Monsters Defeated</Text>
            <Text style={styles.statValue}>{chronicle?.totalMonstersDefeated ?? 0}</Text>
          </View>
          <View style={styles.statRow}>
            <Text style={styles.statLabel}>Hunts Completed</Text>
            <Text style={styles.statValue}>{chronicle?.totalHuntsCompleted ?? 0}</Text>
          </View>
          <View style={styles.statRow}>
            <Text style={styles.statLabel}>Custom Workouts</Text>
            <Text style={styles.statValue}>{customLifetime.sessions}</Text>
          </View>
          <View style={styles.statRow}>
            <Text style={styles.statLabel}>Interval Timers</Text>
            <Text style={styles.statValue}>{intervalTotals.sessions}</Text>
          </View>
          {/* Hunt-only, as it always was: Custom Workouts and timers never touch it. */}
          <View style={styles.statRow}>
            <Text style={styles.statLabel}>Hunt Streak</Text>
            <Text style={styles.statValue}>{formatCount(chronicle?.currentStreakDays ?? 0, 'day')}</Text>
          </View>
          <View style={styles.statRow}>
            <Text style={styles.statLabel}>Total Training Time</Text>
            <Text style={styles.statValue}>{totalTrainingMinutes} min</Text>
          </View>
          <View style={styles.statRow}>
            <Text style={styles.statLabel}>Total Training Volume</Text>
            <Text style={styles.statValue}>
              {formatVolume((chronicle?.totalVolumeKg ?? 0) + customLifetime.totalVolumeKg, unitPreference)}
            </Text>
          </View>
          <Text style={styles.statFootnote}>All training — time includes Interval Timers</Text>
        </GlassCard>

        <View>
          <Button label="Analyze My Training" variant="secondary" onPress={() => setAnalysisOpen(true)} disabled={isLoading} />
          <Text style={styles.analysisCaption}>Copy a coaching prompt with your real data for any AI assistant</Text>
        </View>

        {isLoading ? (
          <View style={styles.loadingRow}>
            <ActivityIndicator color={colors.bronze.base} />
            <Text style={styles.loadingText}>Reading the record…</Text>
          </View>
        ) : (
        <>
        <View style={styles.periodRow}>
          <GlassCard style={styles.periodCard}>
            <Text style={styles.sectionLabel}>This Week</Text>
            <Text style={styles.periodValue}>{weeklySummary.workouts}</Text>
            <Text style={styles.periodCaption}>hunts</Text>
            <Text style={styles.periodDetail}>{weeklySummary.totalMinutes} min</Text>
            <Text style={styles.periodDetailSecond}>{formatVolume(weeklySummary.totalVolumeKg, unitPreference)}</Text>
          </GlassCard>
          <GlassCard style={styles.periodCard}>
            <Text style={styles.sectionLabel}>This Month</Text>
            <Text style={styles.periodValue}>{monthlySummary.workouts}</Text>
            <Text style={styles.periodCaption}>hunts</Text>
            <Text style={styles.periodDetail}>{monthlySummary.totalMinutes} min</Text>
            <Text style={styles.periodDetailSecond}>{formatVolume(monthlySummary.totalVolumeKg, unitPreference)}</Text>
          </GlassCard>
        </View>

        <GlassCard>
          <Text style={styles.sectionLabel}>Training Calendar</Text>
          <View style={styles.weekdayRow}>
            {WEEKDAY_LABELS.map((label, index) => (
              <Text key={`weekday-${index}`} style={styles.weekdayLabel}>
                {label}
              </Text>
            ))}
          </View>
          <View style={styles.calendarGrid}>
            {Array.from({ length: leadingBlanks }, (_, i) => (
              <View key={`blank-${i}`} style={styles.calendarCell} />
            ))}
            {calendarDays.map((day) => (
              <View
                key={day.date}
                style={[
                  styles.calendarCell,
                  day.trained && styles.calendarCellTrained,
                  day.isToday && styles.calendarCellToday,
                ]}
              >
                <Text
                  style={[styles.calendarDayText, day.trained && styles.calendarDayTextTrained]}
                >
                  {day.date}
                </Text>
              </View>
            ))}
          </View>
        </GlassCard>

        {exerciseStats.length > 0 ? (
          <GlassCard>
            <Text style={styles.sectionLabel}>Exercise Records</Text>
            {/* Each record: the movement, then what was done with it —
                reps (or a carry's steps) and the total external load
                lifted, both bells counted. Bodyweight movements and carries
                show no load figure (see getExerciseRecordParts). Counts
                every completed Hunt and Custom Workout (Correction Sprint 3). */}
            {exerciseStats.slice(0, 5).map((stat, index) => {
              const parts = getExerciseRecordParts(stat, (kg) => Math.round(convertKgToDisplay(kg, unitPreference)));
              return (
                <Pressable
                  key={stat.exerciseId}
                  disabled={!contentEngine.getExerciseLibraryEntry(stat.exerciseId)}
                  accessibilityRole="button"
                  accessibilityLabel={`${stat.exerciseName}: ${formatExerciseRecord(stat, (kg) => Math.round(convertKgToDisplay(kg, unitPreference)), unitPreference)}. Open in Exercise Library`}
                  onPress={() => tabNavigation?.navigate('HuntTab', {
                    screen: 'ExerciseDetail',
                    params: { exerciseId: stat.exerciseId },
                  })}
                  style={({ pressed }) => [styles.recordRow, index === 0 && styles.recordRowFirst, pressed && styles.recordRowPressed]}
                >
                  <View style={styles.recordNameRow}>
                    <Text style={styles.recordName} numberOfLines={2}>{stat.exerciseName}</Text>
                    <Ionicons name="chevron-forward" size={13} color={colors.bronze.base} />
                  </View>
                  <View style={styles.recordStats}>
                    <Text style={styles.recordFigure}>{parts.amount.toLocaleString()}</Text>
                    <Text style={styles.recordUnit}>{parts.amountUnit}</Text>
                    {parts.load !== null ? (
                      <>
                        <Text style={styles.recordDivider}>·</Text>
                        <Text style={[styles.recordFigure, styles.recordLoad]}>{parts.load.toLocaleString()}</Text>
                        <Text style={styles.recordUnit}>{unitPreference}</Text>
                      </>
                    ) : parts.isBodyweight ? (
                      <>
                        <Text style={styles.recordDivider}>·</Text>
                        <Text style={styles.recordMuted}>bodyweight</Text>
                      </>
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
            <View style={[styles.statRow, styles.favoriteRow]}>
              <Text style={styles.favoriteLabel}>Weapon of Choice</Text>
              <Text style={styles.favoriteValue}>{exerciseStats[0].exerciseName}</Text>
            </View>
          </GlassCard>
        ) : null}

        {weaknessProfile && (weaknessProfile.strongest || weaknessProfile.leastTrained) ? (
          <GlassCard>
            <Text style={styles.sectionLabel}>Training Balance</Text>
            {weaknessProfile.strongest ? (
              <View style={styles.ledgerRow}>
                <Text style={styles.ledgerLabel}>Strongest Movement</Text>
                <Text style={styles.ledgerValue}>{weaknessProfile.strongest.exerciseName}</Text>
              </View>
            ) : null}
            {weaknessProfile.weakest && weaknessProfile.weakest.exerciseId !== weaknessProfile.strongest?.exerciseId ? (
              <View style={styles.ledgerRow}>
                <Text style={styles.ledgerLabel}>Weakest Movement</Text>
                <Text style={styles.ledgerValue}>{weaknessProfile.weakest.exerciseName}</Text>
              </View>
            ) : null}
            {weaknessProfile.leastTrained ? (
              <View style={styles.ledgerRow}>
                <Text style={styles.ledgerLabel}>Least Trained</Text>
                <Text style={styles.ledgerValue}>{weaknessProfile.leastTrained.exerciseName}</Text>
              </View>
            ) : null}
          </GlassCard>
        ) : null}

        {longestSilenceDays !== null || dangerousOpponent ? (
          <GlassCard>
            <Text style={styles.sectionLabel}>Hunter's Notes</Text>
            {dangerousOpponent ? (
              <View style={styles.statRow}>
                <Text style={styles.statLabel}>Most Dangerous Opponent</Text>
                <Text style={styles.statValue}>{dangerousOpponent.monsterName}</Text>
              </View>
            ) : null}
            {longestSilenceDays !== null && longestSilenceDays > 0 ? (
              <View style={styles.statRow}>
                <Text style={styles.statLabel}>Longest Silence</Text>
                <Text style={styles.statValue}>{formatCount(longestSilenceDays, 'day')}</Text>
              </View>
            ) : null}
          </GlassCard>
        ) : null}
        </>
        )}

        {/*
          CUSTOM WORKOUTS (Correction Sprint 3): the player's own Timer
          workouts, in their own section — real training, counted in the
          Exercise Records and Total Training Volume above, but never a
          monster victory: no rank, no Personal Record / First Clear badge,
          no XP, nothing in the Hunt timeline below. Only completed runs
          exist (a quit run saves nothing).
        */}
        <Text style={styles.timelineLabel}>Custom Workouts</Text>
        {customWorkoutResults.length === 0 ? (
          <Text style={styles.emptyText}>
            Workouts you build in the Timer tab appear here once completed.
          </Text>
        ) : (
          <>
            <GlassCard>
              <View style={styles.customSummaryRow}>
                {[
                  { label: 'Week', totals: customWeek },
                  { label: 'Month', totals: customMonth },
                  { label: 'Lifetime', totals: customLifetime },
                ].map(({ label, totals }) => (
                  <View key={label} style={styles.customSummaryCell}>
                    <Text style={styles.sectionLabel}>{label}</Text>
                    <Text style={styles.periodValue}>{totals.sessions}</Text>
                    <Text style={styles.periodCaption}>{totals.sessions === 1 ? 'workout' : 'workouts'}</Text>
                    <Text style={styles.periodDetail}>{Math.floor(totals.totalMinutes)} min</Text>
                    <Text style={styles.periodDetailSecond}>{formatVolume(totals.totalVolumeKg, unitPreference)}</Text>
                  </View>
                ))}
              </View>
            </GlassCard>
            {customWorkoutResults.map((result) => {
              const movements = getCustomResultMovements(result, libraryById, libraryByName);
              const volumeKg = movements.reduce((sum, movement) => sum + movement.volumeKg, 0);
              const parts = [
                result.rounds !== null ? formatCount(result.rounds, 'round') : null,
                result.totalReps !== null ? formatCount(result.totalReps, 'rep') : null,
                movements.length > 0 && customResultLoadPerRepKg(result) > 0 ? formatVolume(volumeKg, unitPreference) : null,
              ].filter((part): part is string => part !== null);
              return (
                <GlassCard key={result.id} style={styles.entryCard}>
                  <View style={styles.entryHeader}>
                    <Text style={[styles.entryMonster, styles.entryTitleFlex]} numberOfLines={2}>
                      {result.workoutName ?? 'Custom Workout'}
                    </Text>
                    <View style={styles.customBadge}>
                      <Text style={styles.customBadgeText}>{result.gearCount === 2 ? '2KB' : '1KB'}</Text>
                    </View>
                  </View>
                  <Text style={styles.entryDetail}>
                    {new Date(result.completedAt).toLocaleDateString()} ·{' '}
                    {formatWeightPair(result.weightKg, result.gearCount === 2 ? result.weightBKg ?? result.weightKg : null, unitPreference)}
                    {' · '}
                    {formatElapsed(result.elapsedSeconds)}
                  </Text>
                  {parts.length > 0 ? <Text style={styles.entryDetail}>{parts.join(' · ')}</Text> : null}
                  {movements.length > 0 ? (
                    <Text style={styles.entryNote}>
                      {movements.map((movement) => `${movement.name} ×${movement.totalReps}`).join(' · ')}
                    </Text>
                  ) : null}
                </GlassCard>
              );
            })}
          </>
        )}

        {/*
          INTERVAL TIMERS (Correction Sprint 3): completed timer sessions —
          their actual duration, counted in Total Training Time above and
          nothing else: no reps, weight or volume (none is recorded), no
          XP, no Hunt progress.
        */}
        {timerResults.length > 0 ? (
          <>
            <Text style={styles.timelineLabel}>Interval Timers</Text>
            {timerResults.map((result) => (
              <GlassCard key={result.id} style={styles.entryCard}>
                <View style={styles.entryHeader}>
                  <Text style={[styles.entryMonster, styles.entryTitleFlex]} numberOfLines={2}>
                    {result.presetName}
                  </Text>
                </View>
                <Text style={styles.entryDetail}>
                  {new Date(result.completedAt).toLocaleDateString()} · {formatElapsed(result.totalDurationSeconds)}
                </Text>
              </GlassCard>
            ))}
          </>
        ) : null}

        <Text style={styles.timelineLabel}>Hunt Timeline</Text>

        {!isLoading && groups.length === 0 ? (
          <Text style={styles.emptyText}>No hunts completed yet. Your history starts here.</Text>
        ) : null}

        {groups.map((group) => (
          <View key={group.label} style={styles.dayGroup}>
            <Text style={styles.dayLabel}>{group.label}</Text>
            {group.entries.map(({ result, wasPersonalRecord, wasFirstClear }) => {
              const monster = contentEngine.getMonster(result.monsterId);
              const canonicalWorkout = contentEngine.getWorkout(result.workoutId);
              const workout = canonicalWorkout ? getPerformedWorkout(result, canonicalWorkout) : undefined;
              const seconds = result.timeMinutes * 60 + result.timeSeconds;
              const rank = workout ? getHuntRank(seconds, workout.targetTimeSeconds, wasPersonalRecord) : 'C';
              return (
                <GlassCard key={result.id} style={styles.entryCard}>
                  <View style={styles.entryHeader}>
                    <Text style={styles.entryMonster}>{monster?.name ?? 'Unknown'} defeated</Text>
                    <View style={styles.entryBadgeRow}>
                      {result.isCustomHunt ? (
                        <View style={styles.customBadge}>
                          <Text style={styles.customBadgeText}>Custom</Text>
                        </View>
                      ) : null}
                      <View style={[styles.rankBadge, { borderColor: RANK_COLORS[rank] }]}>
                        <Text style={[styles.rankText, { color: RANK_COLORS[rank] }]}>{rank}</Text>
                      </View>
                    </View>
                  </View>
                  <Text style={styles.entryDetail}>
                    {formatWeightPair(result.weightValueA, result.weightValueB, result.weightUnit)} ·{' '}
                    {result.timeMinutes}:{result.timeSeconds.toString().padStart(2, '0')}
                  </Text>
                  {wasPersonalRecord ? (
                    <View style={styles.prRow}>
                      <Ionicons name="flame" size={12} color={colors.gold} />
                      <Text style={styles.prText}>Personal Record</Text>
                    </View>
                  ) : null}
                  {wasFirstClear ? (
                    <View style={styles.prRow}>
                      <Ionicons name="flag" size={12} color={colors.ember.base} />
                      <Text style={[styles.prText, { color: colors.ember.base }]}>First Clear</Text>
                    </View>
                  ) : null}
                </GlassCard>
              );
            })}
          </View>
        ))}

        {/*
          Stopwatch: its own section, same reasoning as Custom Workouts
          directly above — a real training session, never a monster
          victory or a Custom Workout. No weight/reps/exercises at all,
          so its card is deliberately the plainest of the three entry
          types (time + laps + note only) — nothing here is inferred or
          borrowed from the Custom Workout shape above it.
        */}
        {stopwatchResults.length > 0 ? (
          <>
            <Text style={styles.timelineLabel}>Stopwatch Sessions</Text>
            {stopwatchResults.map((result) => (
              <GlassCard key={result.id} style={styles.entryCard}>
                <View style={styles.entryHeader}>
                  <Text style={styles.entryMonster}>Stopwatch</Text>
                </View>
                <Text style={styles.entryDetail}>
                  {new Date(result.completedAt).toLocaleDateString()} · {formatElapsed(result.elapsedSeconds)}
                  {result.laps.length > 0 ? ` · ${result.laps.length} laps` : ''}
                </Text>
                {result.note ? <Text style={styles.entryNote}>{result.note}</Text> : null}
              </GlassCard>
            ))}
          </>
        ) : null}
      </ScrollView>
      <TrainingAnalysisModal
        visible={analysisOpen}
        onClose={() => setAnalysisOpen(false)}
        huntResults={allResults}
        customResults={customWorkoutResults}
        timerResults={timerResults}
        stopwatchResults={stopwatchResults}
        ownedKettlebellsKg={ownedKettlebellsKg}
      />
    </AppBackground>
  );
}

const styles = StyleSheet.create({
  analysisCaption: {
    marginTop: spacing.xxs,
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.xs,
    color: colors.text.muted,
    textAlign: 'center',
  },
  container: {
    flex: 1,
  },
  content: {
    padding: spacing.md,
    paddingBottom: spacing.xxl,
    gap: spacing.md,
  },
  sectionLabel: {
    fontFamily: fontFamily.displayRegular,
    fontSize: fontSize.xs,
    letterSpacing: 2,
    color: colors.text.muted,
    textTransform: 'uppercase',
  },
  statRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  // A label over a long value (a movement's name), for facts that can't
  // share one line on a phone without both halves wrapping.
  ledgerRow: {
    marginTop: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border.hairline,
  },
  ledgerLabel: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.sm,
    color: colors.text.muted,
  },
  ledgerValue: {
    marginTop: 2,
    fontFamily: fontFamily.monoBold,
    fontSize: fontSize.base,
    color: colors.text.primary,
  },
  statLabel: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.base,
    color: colors.text.secondary,
  },
  exerciseRecordLink: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
  },
  exerciseRecordName: {
    flexShrink: 1,
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.base,
    color: colors.bronze.active,
  },
  statValue: {
    flexShrink: 1,
    textAlign: 'right',
    fontFamily: fontFamily.monoBold,
    fontSize: fontSize.base,
    color: colors.text.primary,
  },
  // Exercise Records: a ledger of movements. A hairline bronze rule
  // separates entries; the name reads first (Cinzel, small caps), the
  // figures below it in mono — reps in parchment, the load in ember.
  recordRow: {
    marginTop: spacing.xs,
    paddingTop: spacing.sm,
    paddingLeft: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border.hairlineStrong,
    borderLeftWidth: 2,
    borderLeftColor: colors.bronze.base,
  },
  recordRowFirst: {
    borderTopWidth: 0,
    paddingTop: spacing.xxs,
  },
  recordRowPressed: {
    opacity: 0.7,
  },
  recordNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
  },
  recordName: {
    flexShrink: 1,
    fontFamily: fontFamily.displayRegular,
    fontSize: fontSize.sm,
    letterSpacing: 1.2,
    textTransform: 'uppercase',
    color: colors.text.primary,
  },
  recordStats: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    marginTop: 2,
  },
  recordFigure: {
    fontFamily: fontFamily.monoBold,
    fontSize: fontSize.base,
    color: colors.text.primary,
  },
  recordLoad: {
    color: colors.ember.base,
  },
  recordUnit: {
    marginLeft: 4,
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.xs,
    color: colors.text.muted,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  recordDivider: {
    marginHorizontal: spacing.xs,
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.sm,
    color: colors.bronze.base,
  },
  recordMuted: {
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.xs,
    color: colors.text.muted,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  favoriteRow: {
    marginTop: spacing.sm,
    paddingTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border.hairline,
  },
  favoriteLabel: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.base,
    color: colors.text.secondary,
  },
  favoriteValue: {
    fontFamily: fontFamily.monoBold,
    fontSize: fontSize.base,
    color: colors.gold,
  },
  periodRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  periodCard: {
    flex: 1,
    alignItems: 'center',
  },
  periodValue: {
    fontFamily: fontFamily.displayBold,
    fontSize: fontSize.xl,
    color: colors.gold,
    marginTop: spacing.xxs,
  },
  periodCaption: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.xs,
    color: colors.text.muted,
    textTransform: 'uppercase',
  },
  // Time and volume take a line each: side by side, a four-figure
  // volume pushed its unit onto a line of its own at 320pt.
  periodDetail: {
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.xs,
    color: colors.text.secondary,
    marginTop: spacing.xxs,
  },
  periodDetailSecond: {
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.xs,
    color: colors.text.secondary,
  },
  weekdayRow: {
    flexDirection: 'row',
    marginTop: spacing.xs,
  },
  weekdayLabel: {
    flex: 1,
    textAlign: 'center',
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.xs,
    color: colors.text.muted,
  },
  calendarGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: spacing.xxs,
  },
  calendarCell: {
    width: `${100 / 7}%`,
    aspectRatio: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  calendarCellTrained: {
    backgroundColor: colors.charcoal.raised,
    borderRadius: 999,
  },
  calendarCellToday: {
    borderWidth: 1,
    borderColor: colors.bronze.base,
    borderRadius: 999,
  },
  calendarDayText: {
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.xs,
    color: colors.text.muted,
    // Bug #2, third pass. Both prior fixes only ever adjusted lineHeight,
    // which centers a glyph within its line box only as reliably as the
    // active font's own internal ascent/descent metrics allow — and the
    // one day that visibly failed on-device (today's date) is also
    // always a *trained* day whenever the user has logged something
    // that day, which is the ONLY case that switches this Text's font
    // from monoRegular to monoBold (see calendarDayTextTrained below).
    // Different weights of the same font family commonly ship with
    // slightly different internal metrics, so a lineHeight tuned by eye
    // against the regular weight doesn't necessarily hold for bold —
    // exactly the kind of two-steps-forward-one-back result the
    // previous comment here describes.
    // Fix: stop relying on lineHeight arithmetic entirely. `height`
    // fixes the box to an exact size regardless of font metrics, and
    // `textAlignVertical: 'center'` is Android's own native text
    // centering (distinct from lineHeight-based centering) — it
    // re-centers the glyph inside that box using the OS's own font
    // rendering, not JS-side line-box math, so it isn't thrown off by a
    // bold cut's different ascent/descent. No-op on iOS (where this
    // prop doesn't apply and lineHeight centering already holds), so
    // nothing to regress there.
    height: 20,
    lineHeight: 20,
    textAlignVertical: 'center',
    includeFontPadding: false,
    textAlign: 'center',
  },
  calendarDayTextTrained: {
    color: colors.ember.base,
    // Bug #2, fourth pass. All three prior fixes (lineHeight tuning,
    // then height + textAlignVertical + includeFontPadding) centered
    // this Text correctly *within its own box* — verified by rendering
    // a normal and a trained cell with nothing else different. The
    // actual remaining cause: `textAlignVertical: 'center'` on Android
    // centers using the ACTIVE font's own reported ascent/descent, and
    // JetBrainsMono_700Bold and JetBrainsMono_400Regular are two
    // separate font FILES (see theme/typography.ts) with their own
    // independently-hinted vertical metrics — swapping between them for
    // trained/untrained days means each is "perfectly centered"
    // according to a slightly different definition of center, which
    // shows up as the trained (bold-file) digit sitting a couple of
    // pixels lower. Fixed by never swapping the font FILE: `fontWeight`
    // instead of `fontFamily.monoBold` asks Android to synthesize bold
    // from the SAME regular file already centered correctly above,
    // so the metrics — and therefore the vertical position — never
    // change, only the stroke weight does. Still visually bold; still a
    // real fix, not another lineHeight guess.
    fontWeight: '700',
  },
  timelineLabel: {
    fontFamily: fontFamily.displayBold,
    fontSize: fontSize.lg,
    color: colors.text.primary,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  emptyText: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.base,
    color: colors.text.secondary,
    textAlign: 'center',
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.lg,
  },
  loadingText: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.sm,
    fontStyle: 'italic',
    color: colors.text.muted,
  },
  dayGroup: {
    gap: spacing.xs,
  },
  dayLabel: {
    fontFamily: fontFamily.displayRegular,
    fontSize: fontSize.xs,
    letterSpacing: 2,
    color: colors.bronze.base,
    textTransform: 'uppercase',
    marginBottom: spacing.xxs,
  },
  entryCard: {
    marginBottom: spacing.xs,
  },
  entryTitleFlex: {
    flex: 1,
    marginRight: spacing.xs,
  },
  customSummaryRow: {
    flexDirection: 'row',
    gap: spacing.xs,
  },
  customSummaryCell: {
    flex: 1,
    minWidth: 0,
  },
  statFootnote: {
    marginTop: spacing.xxs,
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.xs,
    fontStyle: 'italic',
    color: colors.text.muted,
    textAlign: 'right',
  },
  entryHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  entryMonster: {
    fontFamily: fontFamily.displayBold,
    fontSize: fontSize.base,
    color: colors.text.primary,
    textTransform: 'uppercase',
  },
  entryBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
  },
  customBadge: {
    paddingHorizontal: spacing.xs,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border.hairlineStrong,
  },
  customBadgeText: {
    fontFamily: fontFamily.monoRegular,
    fontSize: 10,
    color: colors.text.muted,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  rankBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rankText: {
    fontFamily: fontFamily.displayBold,
    fontSize: fontSize.sm,
  },
  entryDetail: {
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.sm,
    color: colors.text.muted,
    marginTop: spacing.xxs,
  },
  // Task 10: a personal training-journal line, styled like other
  // italic/muted flavor text in the app rather than a plain data field.
  entryNote: {
    fontFamily: fontFamily.bodyRegular,
    fontStyle: 'italic',
    fontSize: fontSize.sm,
    color: colors.text.secondary,
    marginTop: spacing.xxs,
  },
  prRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    marginTop: spacing.xs,
  },
  prText: {
    fontFamily: fontFamily.monoBold,
    fontSize: fontSize.xs,
    color: colors.gold,
    textTransform: 'uppercase',
  },
});
