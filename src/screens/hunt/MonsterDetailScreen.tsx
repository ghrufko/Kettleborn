import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable } from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { HuntStackParamList } from '../../navigation/types';
import { Header, Button, GlassCard, AppBackground, ConfirmDialog } from '../../components/core';
import { MonsterPortraitImage } from '../../components/monster/MonsterPortraitImage';
import { ProgressBar } from '../../components/progress';
import { contentEngine } from '../../../engines/content';
import { getMonsterPortrait } from '../../constants/monsterPortraits';
import { getHuntDisplayState } from '../../utils/huntState';
import { getCombatPersonality } from '../../utils/bossPersonality';
import { getBestiaryStats, BestiaryStats } from '../../utils/bestiaryStats';
import { computeHistoricalRanks } from '../../utils/rankHistory';
import { groupResultsByDay } from '../../utils/timeline';
import { getMonsterHistoryEntries } from '../../utils/performanceHistory';
import { getRPELabel } from '../../utils/rpeLabels';
import { WorkoutStructure } from '../../components/workout/WorkoutStructure';
import { groupWorkoutPresentation, sequenceEndNote } from '../../utils/workoutPresentation';
import { HuntRank } from '../../utils/huntRank';
import type { Exercise, Workout, WorkoutResult } from '../../models';
import { getEncounterSnapshots, EncounterSnapshot } from '../../utils/encounterSnapshot';
import { getCustomHuntModel } from '../../utils/customHuntModel';
import { PhaseSummary } from '../../components/workout/PhaseSummary';
import { WorkoutBlocks } from '../../components/workout/WorkoutBlocks';
import { getWorkoutBlocks, hasRepeatingSections } from '../../utils/workoutBlocks';
import { EquipmentIcon } from '../../components/monster/EquipmentIcon';
import { getMonsterEquipmentRule } from '../../utils/equipmentRules';
import { encounterWindowSeconds, hasRestBetweenRounds, withEncounterWindow } from '../../utils/roundTiming';
import { convertKgToDisplay, formatWeightPair } from '../../utils/weight';
import { useAppStore } from '../../store';
import { colors, fontFamily, fontSize, lineHeight, spacing, glow } from '../../theme';
import { useResponsiveLayout } from '../../utils/useResponsiveLayout';

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatSecondsClock(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

type Props = NativeStackScreenProps<HuntStackParamList, 'MonsterDetail'>;

const STATE_ICON: Record<string, keyof typeof Ionicons.glyphMap> = {
  completed: 'checkmark-circle',
  available: 'chevron-forward',
  locked: 'lock-closed',
};

const STATE_COLOR: Record<string, string> = {
  completed: colors.gold,
  available: colors.bronze.base,
  locked: colors.steel,
};

// Same rank-color convention already used by ChronicleScreen.tsx and
// HuntCompleteScreen.tsx (each defines its own local copy rather than a
// shared export — following that existing pattern here, not changing it).
const RANK_COLORS: Record<string, string> = {
  S: colors.gold,
  A: colors.ember.base,
  B: colors.bronze.base,
  C: colors.text.secondary,
};

interface PreviousEncounterSummary {
  result: WorkoutResult;
  rank: HuntRank;
  wasPersonalRecord: boolean;
}

interface RankedHistoryEntry {
  result: WorkoutResult;
  rank: HuntRank;
  wasPersonalRecord: boolean;
}

// Phase 2.9: caps the Hunt History list to a readable length on a narrow
// phone screen — every result is still real and persisted either way;
// this only limits how many render at once.
const HISTORY_DISPLAY_LIMIT = 10;

/** "5 rounds" / "9 rungs · max rung 5" — the structure of a (possibly Custom Hunt) workout. */
function describeStructure(workout: Workout): string {
  // A Chain/Complex workout is described by its phases, not its session
  // rounds (The Sovereign's 6 rounds are 5 Chain passes + the Complex).
  const model = getCustomHuntModel(workout);
  if (model.kind === 'phased') {
    const phases = model.phases.map((phase) => `${phase.kind === 'chain' ? 'Chain' : 'Complex'} ×${phase.canonicalCycles}`).join(' → ');
    const rounds = model.layout === 'inline' ? workout.sections?.length ?? workout.rounds : 1;
    return rounds > 1 ? `${rounds} rounds · ${phases}` : phases;
  }
  // Left/Right round pairs (The Fallen) are counted the way their workout
  // block reads them — "5 rounds each side", not 10 rounds.
  const sidedMeta = hasRepeatingSections(workout) ? getWorkoutBlocks(workout)[0]?.meta : null;
  if (sidedMeta && /each side$/.test(sidedMeta)) return sidedMeta;
  const unit = (workout.stepLabel ?? 'Round').toLowerCase();
  const base = `${workout.rounds} ${unit}${workout.rounds === 1 ? '' : 's'}`;
  // A crossing ladder (The Descent) has no single top rung — its rung count says it all.
  if (workout.stepLabel === 'Rung' && workout.sections?.length && workout.ladderShape !== 'crossing') {
    const maxRung = Math.max(...workout.sections.map((section) => section.exercises[0]?.targetReps ?? 0));
    return maxRung > 0 ? `${base} · max rung ${maxRung}` : base;
  }
  return base;
}

/**
 * One encounter's workout: its exercises with their quantities, then
 * label/value rows (structure, weight, rest, target time…). Renders
 * whichever Workout it's given — the canonical one for the "First
 * Encounter" preview, or a completed encounter's performed workout.
 */
function EncounterWorkoutCard({
  title,
  subtitle,
  workout,
  rows,
  note,
  onExercisePress,
}: {
  title: string;
  subtitle: string;
  workout: Workout;
  rows: { label: string; value: string }[];
  note: string | null;
  onExercisePress: (libraryExerciseId: string) => void;
}) {
  const libraryEntryFor = (exercise: Exercise) =>
    exercise.libraryExerciseId
      ? contentEngine.getExerciseLibraryEntry(exercise.libraryExerciseId)
      : exercise.components?.[0]?.libraryExerciseId
        ? contentEngine.getExerciseLibraryEntry(exercise.components[0].libraryExerciseId)
        : contentEngine.getExerciseLibraryEntryByName(exercise.name);
  const isLadder = workout.stepLabel === 'Rung';
  const structure = isLadder ? [] : groupWorkoutPresentation(workout);
  return (
    <GlassCard style={styles.progressCard}>
      <Text style={styles.sectionLabel}>{title}</Text>
      <Text style={styles.previewSubtitle}>{subtitle}</Text>
      {note ? <Text style={styles.modeHint}>{note}</Text> : null}
      {getCustomHuntModel(workout).kind === 'phased' ? (
        <PhaseSummary
          workout={workout}
          onExercisePress={(exercise) => {
            const entry = libraryEntryFor(exercise);
            if (entry) onExercisePress(entry.id);
          }}
        />
      ) : structure.length ? (
        <WorkoutStructure groups={structure} compact endNote={sequenceEndNote(workout)} />
      ) : (
        // Correction Sprint 3: every other workout reads the way The
        // Sovereign's does — blocks of numbered movements under a heading
        // with their repeat count (see getWorkoutBlocks).
        <WorkoutBlocks
          workout={workout}
          onExercisePress={(exercise) => {
            const entry = libraryEntryFor(exercise);
            if (entry) onExercisePress(entry.id);
          }}
        />
      )}
      {rows.length > 0 ? <View style={styles.encounterRowsDivider} /> : null}
      {rows.map((row) => (
        <View key={row.label} style={styles.statRow}>
          <Text style={styles.statLabel}>{row.label}</Text>
          <Text style={styles.statValue}>{row.value}</Text>
        </View>
      ))}
    </GlassCard>
  );
}

export function MonsterDetailScreen({ route, navigation }: Props) {
  const { monsterId } = route.params;
  const monster = contentEngine.getMonster(monsterId);
  const lore = monster ? contentEngine.getLore(monster.id) : undefined;
  const progress = useAppStore((state) => state.monsterProgress[monsterId]);
  const getAllResults = useAppStore((state) => state.getAllResults);
  const resetMonsterProgress = useAppStore((state) => state.resetMonsterProgress);
  const unitPreference = useAppStore((state) => state.settings?.unitPreference ?? 'kg');
  const [isResetting, setIsResetting] = useState(false);
  const [resetDialogVisible, setResetDialogVisible] = useState(false);
  const [bestiaryStats, setBestiaryStats] = useState<BestiaryStats | null>(null);
  const [completedHuntIds, setCompletedHuntIds] = useState<Set<string>>(new Set());
  const [monsterResults, setMonsterResults] = useState<WorkoutResult[]>([]);
  const { isDesktop, frame } = useResponsiveLayout();

  useEffect(() => {
    if (!monster) {
      return;
    }
    getAllResults().then((results) => {
      const monsterResults = results.filter((r) => r.monsterId === monsterId);
      setCompletedHuntIds(new Set(monsterResults.map((r) => r.huntId)));
      setMonsterResults(monsterResults);
      setBestiaryStats(
        getBestiaryStats(monster, progress, monsterResults, (id) => contentEngine.getWorkout(id))
      );
    });
  }, [monster, monsterId, progress, getAllResults]);

  // Encounter History (read-only): for the encounter list below, each
  // encounter after the first should be able to show the player's result
  // from the encounter immediately before it (Encounter II shows
  // Encounter I's result, etc). This is a lookup by huntId ->  that hunt's
  // most recent completed WorkoutResult, with rank and PR status derived
  // the exact same way Chronicle/Journal already derive them — via
  // computeHistoricalRanks (rankHistory.ts) and groupResultsByDay
  // (timeline.ts), both reused unmodified. No new PR/rank logic, no new
  // storage, no write path — purely reads WorkoutResult rows already
  // fetched above via getAllResults(). Uses monsterResults (already
  // filtered to this monster), matching the same scoping bestiaryStats.ts
  // already uses for its own PR/rank lookups on this screen — safe here
  // too since no two monsters share a workoutId in content today.
  const previousEncounterByHuntId = useMemo(() => {
    const summaries = new Map<string, PreviousEncounterSummary>();
    if (monsterResults.length === 0) {
      return summaries;
    }

    const ranked = computeHistoricalRanks(monsterResults, (id) => contentEngine.getWorkout(id));
    const rankByResultId = new Map(ranked.map(({ result, rank }) => [result.id, rank]));

    const prByResultId = new Map(
      groupResultsByDay(monsterResults)
        .flatMap((group) => group.entries)
        .map((entry) => [entry.result.id, entry.wasPersonalRecord])
    );

    // A Hunt can be replayed (bestiaryStats.ts: "each clear counts as a
    // defeat, including replays") so more than one WorkoutResult can share
    // a huntId — the most recent completion is what best reflects the
    // player's current result for that encounter.
    const latestResultByHuntId = new Map<string, WorkoutResult>();
    monsterResults.forEach((result) => {
      const existing = latestResultByHuntId.get(result.huntId);
      if (!existing || new Date(result.completedAt).getTime() > new Date(existing.completedAt).getTime()) {
        latestResultByHuntId.set(result.huntId, result);
      }
    });

    latestResultByHuntId.forEach((result, huntId) => {
      summaries.set(huntId, {
        result,
        rank: rankByResultId.get(result.id) ?? 'C',
        wasPersonalRecord: prByResultId.get(result.id) ?? false,
      });
    });

    return summaries;
  }, [monsterResults]);

  const encounterSnapshots = useMemo(
    () =>
      monster
        ? getEncounterSnapshots(monster, monsterResults, (id) => contentEngine.getWorkout(id))
        : new Map<string, EncounterSnapshot>(),
    [monster, monsterResults]
  );

  // Phase 2.9: full Hunt History list (every completed result for this
  // monster, newest first) — a separate, independent computation from
  // previousEncounterByHuntId above (which only keeps the LATEST result
  // per huntId) rather than threading a second return value through that
  // memo, so neither can accidentally break the other.
  const rankedHistoryEntries: RankedHistoryEntry[] = useMemo(() => {
    if (monsterResults.length === 0) {
      return [];
    }
    const ranked = computeHistoricalRanks(monsterResults, (id) => contentEngine.getWorkout(id));
    const rankByResultId = new Map(ranked.map(({ result, rank }) => [result.id, rank]));
    const prByResultId = new Map(
      groupResultsByDay(monsterResults)
        .flatMap((group) => group.entries)
        .map((entry) => [entry.result.id, entry.wasPersonalRecord])
    );
    return getMonsterHistoryEntries(monsterResults).map((result) => ({
      result,
      rank: rankByResultId.get(result.id) ?? 'C',
      wasPersonalRecord: prByResultId.get(result.id) ?? false,
    }));
  }, [monsterResults]);

  if (!monster) {
    return (
      <AppBackground style={styles.container}>
        <Header title="Not Found" onBack={() => navigation.goBack()} />
        <View style={styles.missingState}>
          <Text style={styles.missingText}>This monster could not be found.</Text>
        </View>
      </AppBackground>
    );
  }

  const portraitSource = getMonsterPortrait(monster.portraitAsset);
  const personality = getCombatPersonality(monster.personality, monster.accentColor);
  const nextHunt = monster.hunts.find((hunt) => {
    const previousHunt = monster.hunts.find((h) => h.order === hunt.order - 1);
    const isPreviousHuntCompleted = previousHunt ? completedHuntIds.has(previousHunt.id) : true;
    return getHuntDisplayState(hunt, progress?.huntsCompleted ?? 0, isPreviousHuntCompleted) === 'available';
  });
  const firstHunt = monster.hunts.find((h) => h.order === 1);
  const equipmentRule = getMonsterEquipmentRule(monster, (id) => contentEngine.getWorkout(id));
  const firstWorkout = firstHunt?.workoutId ? contentEngine.getWorkout(firstHunt.workoutId) : undefined;
  const huntsCompleted = progress?.huntsCompleted ?? 0;
  const huntsTotal = progress?.huntsTotal ?? monster.hunts.length;
  const huntsRemaining = Math.max(huntsTotal - huntsCompleted, 0);
  const completionPercent = huntsTotal > 0 ? Math.round((huntsCompleted / huntsTotal) * 100) : 0;
  const defeated = progress?.defeated ?? false;

  // Encounter Lock: Reset Progress — same confirm-then-destructive-action
  // pattern as Settings' "Reset Campaign Progress" (SettingsScreen.tsx),
  // scoped to just this monster via resetMonsterProgress. Uses the shared
  // ConfirmDialog (a React Native Modal), not Alert.alert — Alert.alert
  // does not reliably render on this app's web/PWA build target, which
  // was why this button previously appeared to do nothing there: the
  // confirmation never showed, so resetMonsterProgress was never called.
  const confirmResetProgress = () => setResetDialogVisible(true);

  const handleResetProgress = async () => {
    setIsResetting(true);
    try {
      await resetMonsterProgress(monsterId);
    } finally {
      setIsResetting(false);
      setResetDialogVisible(false);
    }
  };

  // Desktop Support: the screen's sections as named pieces, so a desktop
  // window can arrange them in two columns while phones keep this order.
  const identitySection = (
    <>
        <View style={[styles.portrait, glow.lg, { borderColor: personality.accentColor }]}>
          {portraitSource ? (
            <MonsterPortraitImage source={portraitSource} style={styles.portraitImage} />
          ) : (
            <Text style={styles.portraitInitial}>{monster.name.charAt(0)}</Text>
          )}
        </View>

        <Text style={styles.name}>{monster.name}</Text>
        {monster.title !== monster.name ? <Text style={styles.title}>{monster.title}</Text> : null}
        <View style={styles.badgeRow}>
          <View style={[styles.personalityPill, { borderColor: personality.accentColor }]}>
            <Text style={[styles.personalityText, { color: personality.accentColor }]}>
              {personality.label}
            </Text>
          </View>
          {/* Equipment (Correction Sprint 3): the same 1KB / 2KB mark as the
              monster's card on the Hunts screen, from the same rule. */}
          {equipmentRule ? <EquipmentIcon rule={equipmentRule} variant="inline" /> : null}
        </View>
        {defeated ? (
          <View style={styles.defeatedBadge}>
            <Ionicons name="checkmark-circle" size={14} color={colors.gold} />
            <Text style={styles.defeatedText}>Defeated</Text>
          </View>
        ) : null}
        <Text style={styles.description}>{monster.description}</Text>
        <Text style={styles.personalityFlavor}>{personality.beforeBattleFlavor}</Text>
    </>
  );
  const encountersSection = (
    <>
        {/*
          Encounter configuration: each completed encounter shows what was
          ACTUALLY performed — its exercises and quantities, structure, rest,
          weight and target time — rebuilt from that encounter's own saved
          result (encounterSnapshot.ts), so a Custom Hunt's rounds/reps/steps
          are shown, not the default template. Encounters 1/2/3 each read only
          their own result, so they never overwrite each other. An encounter
          not completed yet shows nothing here, except Encounter 1, which
          shows the canonical workout as the "what am I going to fight"
          preview it always was.
        */}
        {monster.hunts.map((hunt) => {
          const snapshot = encounterSnapshots.get(hunt.id);
          if (snapshot) {
            return (
              <EncounterWorkoutCard
                key={hunt.id}
                title={`Encounter ${hunt.order} · ${hunt.name}`}
                subtitle={`${snapshot.workout.name} · ${snapshot.isCustomHunt ? 'Custom Hunt' : 'Canonical'} · ${formatDate(snapshot.result.completedAt)}`}
                workout={withEncounterWindow(snapshot.workout, hunt)}
                onExercisePress={(exerciseId) => navigation.navigate('ExerciseDetail', { exerciseId })}
                note={
                  snapshot.isExact
                    ? null
                    : 'Recorded before full configuration tracking — rest/structure/reps shown as canonical.'
                }
                rows={[
                  { label: 'Structure', value: describeStructure(snapshot.workout) },
                  {
                    label: 'Weight',
                    value: formatWeightPair(snapshot.result.weightValueA, snapshot.result.weightValueB, unitPreference),
                  },
                  ...(encounterWindowSeconds(snapshot.workout, hunt) !== null
                    ? [{ label: 'Window', value: formatSecondsClock(encounterWindowSeconds(snapshot.workout, hunt)!) }]
                    : hasRestBetweenRounds(snapshot.workout)
                      ? [{ label: 'Rest', value: formatSecondsClock(snapshot.restSeconds) }]
                      : []),
                  // The time this encounter was cleared in — the time the next
                  // encounter has to beat. The workout's own target time is
                  // never shown in a monster description (Correction Sprint 2).
                  { label: 'Your Time', value: formatSecondsClock(snapshot.elapsedSeconds) },
                ]}
              />
            );
          }
          if (hunt.order !== 1 || !firstWorkout) {
            return null;
          }
          return (
            <EncounterWorkoutCard
              key={hunt.id}
              title="First Encounter"
              subtitle={firstWorkout.name}
              workout={withEncounterWindow(firstWorkout, hunt)}
              onExercisePress={(exerciseId) => navigation.navigate('ExerciseDetail', { exerciseId })}
              note={null}
              rows={[
                { label: 'Structure', value: describeStructure(firstWorkout) },
                {
                  label: 'Canonical Weight',
                  value: `${convertKgToDisplay(firstWorkout.gearWeightKg, unitPreference)} ${unitPreference} × ${firstWorkout.gearCount}`,
                },
                // Complex Corrections milestone: EMOM shows its window, no-rest ladders show no rest.
                ...(encounterWindowSeconds(firstWorkout, hunt) !== null
                  ? [{ label: 'Canonical Window', value: formatSecondsClock(encounterWindowSeconds(firstWorkout, hunt)!) }]
                  : hasRestBetweenRounds(firstWorkout)
                    ? [{ label: 'Canonical Rest', value: formatSecondsClock(hunt.restSecondsOverride ?? firstWorkout.restSeconds) }]
                    : []),
              ]}
            />
          );
        })}
    </>
  );
  const progressSection = (
    <>
        <GlassCard style={styles.progressCard}>
          <Text style={styles.sectionLabel}>Monster Progress</Text>
          <View style={styles.statRow}>
            <Text style={styles.statLabel}>Hunts Completed</Text>
            <Text style={styles.statValue}>{huntsCompleted}</Text>
          </View>
          <View style={styles.statRow}>
            <Text style={styles.statLabel}>Hunts Remaining</Text>
            <Text style={styles.statValue}>{huntsRemaining}</Text>
          </View>
          <ProgressBar progress={completionPercent / 100} style={styles.progressBar} />
          <Text style={styles.completionText}>{completionPercent}% Complete</Text>
        </GlassCard>
    </>
  );
  const dangerSection = (
    <>
        {huntsCompleted > 0 ? (
          <GlassCard style={styles.progressCard}>
            <Text style={styles.sectionLabel}>Danger Zone</Text>
            <Button
              label={isResetting ? 'Resetting…' : 'Reset Progress'}
              variant="destructive"
              onPress={confirmResetProgress}
              disabled={isResetting}
            />
            <Text style={styles.resetCaption}>
              Erases this monster's Encounter results and Hunt progress only. Other monsters and
              your Chronicle are kept.
            </Text>
          </GlassCard>
        ) : null}
    </>
  );
  const bestiaryRecordSection = (
    <>
        {bestiaryStats && bestiaryStats.timesDefeated > 0 ? (
          <GlassCard style={styles.progressCard}>
            <Text style={styles.sectionLabel}>Bestiary Record</Text>
            <View style={styles.statRow}>
              <Text style={styles.statLabel}>First Defeated</Text>
              <Text style={styles.statValue}>
                {bestiaryStats.firstDefeatedAt ? formatDate(bestiaryStats.firstDefeatedAt) : '—'}
              </Text>
            </View>
            <View style={styles.statRow}>
              <Text style={styles.statLabel}>Times Defeated</Text>
              <Text style={styles.statValue}>{bestiaryStats.timesDefeated}</Text>
            </View>
            <View style={styles.statRow}>
              <Text style={styles.statLabel}>Fastest Victory</Text>
              <Text style={styles.statValue}>
                {bestiaryStats.fastestVictorySeconds !== null
                  ? formatSecondsClock(bestiaryStats.fastestVictorySeconds)
                  : '—'}
              </Text>
            </View>
            <View style={styles.statRow}>
              <Text style={styles.statLabel}>Personal Best Rank</Text>
              <Text style={styles.statValue}>{bestiaryStats.personalBestRank ?? '—'}</Text>
            </View>
            <View style={styles.statRow}>
              <Text style={styles.statLabel}>Favorite Hunt</Text>
              <Text style={styles.statValue}>{bestiaryStats.favoriteHuntName ?? '—'}</Text>
            </View>
          </GlassCard>
        ) : null}
    </>
  );
  const historySection = (
    <>
        {/*
          Phase 2.9: Hunt History — every completed result for this
          monster, newest first (getMonsterHistoryEntries), capped to
          HISTORY_DISPLAY_LIMIT for a readable list on a narrow screen.
          Distinct from the "Hunts" card further below, which shows only
          the single latest result per encounter slot inline with that
          encounter's row — this is the full record, replays included.
        */}
        {rankedHistoryEntries.length > 0 ? (
          <GlassCard style={styles.progressCard}>
            <Text style={styles.sectionLabel}>Hunt History</Text>
            {rankedHistoryEntries.slice(0, HISTORY_DISPLAY_LIMIT).map(({ result, rank, wasPersonalRecord }) => (
              <View key={result.id} style={styles.historyRow}>
                <View style={[styles.previousRankBadge, { borderColor: RANK_COLORS[rank] }]}>
                  <Text style={[styles.previousRankText, { color: RANK_COLORS[rank] }]}>{rank}</Text>
                </View>
                <View style={styles.historyRowBody}>
                  <Text style={styles.historyRowTitle}>
                    {formatDate(result.completedAt)} ·{' '}
                    {formatSecondsClock(result.timeMinutes * 60 + result.timeSeconds)}
                  </Text>
                  <Text style={styles.historyRowMeta}>
                    {formatWeightPair(result.weightValueA, result.weightValueB, result.weightUnit)}
                    {wasPersonalRecord ? ' · Personal Record' : ''}
                    {result.isCustomHunt ? ' · Custom Hunt' : ''}
                    {result.extraSets && result.extraSets.length > 0
                      ? ` · +${result.extraSets.length} extra set${result.extraSets.length === 1 ? '' : 's'}`
                      : ''}
                  </Text>
                </View>
              </View>
            ))}
            {rankedHistoryEntries.length > HISTORY_DISPLAY_LIMIT ? (
              <Text style={styles.resetCaption}>
                +{rankedHistoryEntries.length - HISTORY_DISPLAY_LIMIT} earlier result
                {rankedHistoryEntries.length - HISTORY_DISPLAY_LIMIT === 1 ? '' : 's'} not shown.
              </Text>
            ) : null}
          </GlassCard>
        ) : null}
    </>
  );
  const loreSection = (
    <>
        {lore ? (
          <GlassCard style={styles.loreCard}>
            <Text style={styles.sectionLabel}>Bestiary</Text>
            <Text style={styles.loreLabel}>Origin</Text>
            <Text style={styles.loreText}>{lore.origin}</Text>
            <Text style={styles.loreLabel}>Weakness</Text>
            <Text style={styles.loreText}>{lore.weakness}</Text>
            {lore.quotes[0] ? <Text style={styles.loreQuote}>"{lore.quotes[0]}"</Text> : null}
          </GlassCard>
        ) : null}
    </>
  );
  const huntsSection = (
    <>
        <GlassCard style={styles.huntsCard}>
          <Text style={styles.sectionLabel}>Hunts</Text>
          {monster.hunts.map((hunt) => {
            const previousHunt = monster.hunts.find((h) => h.order === hunt.order - 1);
            const isPreviousHuntCompleted = previousHunt ? completedHuntIds.has(previousHunt.id) : true;
            const state = getHuntDisplayState(hunt, huntsCompleted, isPreviousHuntCompleted);
            const isTappable = state !== 'locked';
            // Encounter History: only ever set when the previous encounter
            // has an actual completed result on file — for order 1 (no
            // previous encounter) or an uncompleted previous encounter,
            // this stays undefined and nothing extra renders below, i.e.
            // the existing row is exactly what it was before this change.
            const previousEncounter = previousHunt
              ? previousEncounterByHuntId.get(previousHunt.id)
              : undefined;
            const previousSeconds = previousEncounter
              ? previousEncounter.result.timeMinutes * 60 + previousEncounter.result.timeSeconds
              : 0;
            const previousRpeLabel = previousEncounter ? getRPELabel(previousEncounter.result.rpe) : null;

            return (
              <Pressable
                key={hunt.id}
                disabled={!isTappable}
                onPress={() =>
                  navigation.navigate('HuntOverview', { monsterId: monster.id, huntId: hunt.id })
                }
                style={({ pressed }) => [
                  styles.huntRow,
                  isTappable && pressed && styles.huntRowPressed,
                ]}
              >
                <View style={styles.huntRowTop}>
                  <Text style={styles.huntOrder}>{hunt.order}</Text>
                  <Text style={[styles.huntName, state === 'locked' && styles.huntNameLocked]}>
                    {hunt.name}
                  </Text>
                  <Text style={[styles.huntStateLabel, { color: STATE_COLOR[state] }]}>
                    {state === 'completed' ? 'Completed' : state === 'available' ? 'Available' : 'Locked'}
                  </Text>
                  <Ionicons name={STATE_ICON[state]} size={16} color={STATE_COLOR[state]} />
                </View>

                {previousEncounter ? (
                  // Real-device report: this used to be a single
                  // numberOfLines={1} line cramming rank+time+weight+RPE
                  // together, so it got clipped. Split into two rows:
                  // rank/time/PR (the headline result) on its own line,
                  // then a smaller metadata line below for
                  // weight/gear/RPE/Custom Hunt — nothing capped to one
                  // line anymore, so nothing gets silently cut off.
                  <View style={styles.previousEncounterBlock}>
                    <View style={styles.previousEncounterRow}>
                      <View
                        style={[
                          styles.previousRankBadge,
                          { borderColor: RANK_COLORS[previousEncounter.rank] },
                        ]}
                      >
                        <Text
                          style={[styles.previousRankText, { color: RANK_COLORS[previousEncounter.rank] }]}
                        >
                          {previousEncounter.rank}
                        </Text>
                      </View>
                      <Text style={styles.previousEncounterText}>
                        Previous: {formatSecondsClock(previousSeconds)}
                      </Text>
                      {previousEncounter.wasPersonalRecord ? (
                        <Ionicons name="flame" size={12} color={colors.gold} />
                      ) : null}
                    </View>
                    <Text style={styles.previousEncounterMeta}>
                      {formatWeightPair(
                        previousEncounter.result.weightValueA,
                        previousEncounter.result.weightValueB,
                        previousEncounter.result.weightUnit
                      )}
                      {previousRpeLabel ? ` · Felt: ${previousRpeLabel}` : ''}
                      {previousEncounter.result.isCustomHunt ? ' · Custom Hunt' : ''}
                    </Text>
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </GlassCard>
    </>
  );
  const beginSection = (
    <>
        {nextHunt ? (
          <Button
            label={`Begin ${nextHunt.name}`}
            onPress={() =>
              navigation.navigate('HuntOverview', {
                monsterId: monster.id,
                huntId: nextHunt.id,
              })
            }
            style={styles.startButton}
          />
        ) : null}
    </>
  );

  return (
    <AppBackground style={styles.container}>
      <Header title={monster.name} onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={[styles.content, frame('wide')]}>
        {isDesktop ? (
          <View style={styles.desktopColumns}>
            {/* Left: who the monster is and the workout it asks for. */}
            <View style={styles.desktopColumnLeft}>
              {identitySection}
              {encountersSection}
              {loreSection}
            </View>
            {/* Right: what to do next, then the record. */}
            <View style={styles.desktopColumnRight}>
              {huntsSection}
              {beginSection}
              {progressSection}
              {bestiaryRecordSection}
              {historySection}
              {dangerSection}
            </View>
          </View>
        ) : (
          <>
            {identitySection}
            {encountersSection}
            {progressSection}
            {dangerSection}
            {bestiaryRecordSection}
            {historySection}
            {loreSection}
            {huntsSection}
            {beginSection}
          </>
        )}
      </ScrollView>
      <ConfirmDialog
        visible={resetDialogVisible}
        title={`Reset ${monster.name}'s Progress?`}
        message="This will erase this monster's Encounter results, baseline, and Hunt progress, as if you had never fought it. Other monsters, your Chronicle, Custom Workouts, and Timer data are not affected. This cannot be undone."
        cancelLabel="Cancel"
        confirmLabel="Reset"
        confirmDisabled={isResetting}
        onCancel={() => setResetDialogVisible(false)}
        onConfirm={handleResetProgress}
      />
    </AppBackground>
  );
}

const PORTRAIT_SIZE = 160;

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    alignItems: 'center',
    padding: spacing.lg,
    // Bottom-nav clearance fix: this screen had no extra bottom
    // clearance at all (plain `padding` on every side) — the real root
    // cause of the Hunt History/Bestiary cards sitting flush against the
    // tab bar instead of scrolling clear of it. Matches the spacing.xxl
    // convention Chronicle/Hunter/Hunt Overview/World Map/Hunt already use.
    paddingBottom: spacing.xxl,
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
  portrait: {
    width: PORTRAIT_SIZE,
    height: PORTRAIT_SIZE,
    borderRadius: PORTRAIT_SIZE / 2,
    borderWidth: 2,
    borderColor: colors.rarity.boss,
    backgroundColor: colors.void.surface,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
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
    fontSize: 64,
    color: colors.text.secondary,
  },
  name: {
    fontFamily: fontFamily.displayBold,
    fontSize: fontSize.xl,
    color: colors.text.primary,
    textTransform: 'uppercase',
    letterSpacing: 2,
  },
  title: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.lg,
    color: colors.bronze.base,
    marginTop: spacing.xxs,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: spacing.xs,
  },
  personalityPill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  personalityText: {
    fontFamily: fontFamily.monoBold,
    fontSize: fontSize.xs,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  personalityFlavor: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.sm,
    fontStyle: 'italic',
    color: colors.text.muted,
    textAlign: 'center',
    marginTop: spacing.xs,
  },
  defeatedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
    marginTop: spacing.xs,
  },
  defeatedText: {
    fontFamily: fontFamily.monoBold,
    fontSize: fontSize.xs,
    color: colors.gold,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  description: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.base,
    lineHeight: lineHeight.base,
    color: colors.text.secondary,
    textAlign: 'center',
    marginTop: spacing.md,
  },
  progressCard: {
    width: '100%',
    marginTop: spacing.lg,
  },
  resetCaption: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.xs,
    color: colors.text.muted,
    marginTop: spacing.sm,
  },
  encounterRowsDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.border.hairlineStrong,
    marginTop: spacing.sm,
  },
  previewSubtitle: {
    fontFamily: fontFamily.bodySemiBold,
    fontSize: fontSize.sm,
    color: colors.text.secondary,
    marginBottom: spacing.xs,
  },
  modeHint: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.sm,
    color: colors.text.muted,
    marginBottom: spacing.xs,
  },
  statRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  // flexShrink: a long movement name wraps inside its own column instead
  // of pushing its info icon into the rep count beside it.
  statLabel: {
    flexShrink: 1,
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.base,
    color: colors.text.secondary,
  },
  statValue: {
    fontFamily: fontFamily.monoBold,
    fontSize: fontSize.base,
    color: colors.text.primary,
    textAlign: 'right',
  },
  progressBar: {
    marginTop: spacing.sm,
  },
  completionText: {
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.xs,
    color: colors.text.muted,
    marginTop: spacing.xxs,
    textAlign: 'right',
  },
  loreCard: {
    width: '100%',
    marginTop: spacing.sm,
  },
  loreLabel: {
    fontFamily: fontFamily.displayRegular,
    fontSize: fontSize.xs,
    letterSpacing: 1,
    color: colors.bronze.base,
    textTransform: 'uppercase',
    marginTop: spacing.sm,
  },
  loreText: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.base,
    lineHeight: lineHeight.base,
    color: colors.text.secondary,
    marginTop: spacing.xxs,
  },
  loreQuote: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.base,
    fontStyle: 'italic',
    color: colors.text.muted,
    marginTop: spacing.sm,
    textAlign: 'center',
  },
  huntsCard: {
    width: '100%',
    marginTop: spacing.sm,
  },
  sectionLabel: {
    fontFamily: fontFamily.displayRegular,
    fontSize: fontSize.xs,
    letterSpacing: 2,
    color: colors.text.muted,
    textTransform: 'uppercase',
    marginBottom: spacing.sm,
  },
  huntRow: {
    paddingVertical: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.border.hairline,
  },
  huntRowPressed: {
    backgroundColor: colors.charcoal.raised,
  },
  // The original single-line row layout, now nested inside huntRow so a
  // second (optional) row can sit below it for the previous-encounter
  // summary, without changing how this top line itself looks or behaves.
  huntRowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  huntOrder: {
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.sm,
    color: colors.text.muted,
    width: 16,
  },
  huntName: {
    flex: 1,
    fontFamily: fontFamily.bodySemiBold,
    fontSize: fontSize.base,
    color: colors.text.primary,
  },
  huntNameLocked: {
    color: colors.steel,
  },
  huntStateLabel: {
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.xs,
    textTransform: 'uppercase',
  },
  // Encounter History summary — now two rows (real-device report: a
  // single numberOfLines={1} line was clipping weight/RPE/etc). Block
  // wraps both rows so they share the same left-alignment under huntName.
  previousEncounterBlock: {
    marginTop: spacing.xxs,
    marginLeft: 16 + spacing.sm, // aligns under huntName, past huntOrder's width + its row gap
  },
  previousEncounterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xxs,
  },
  previousRankBadge: {
    borderWidth: 1,
    borderRadius: 4,
    paddingHorizontal: 4,
    minWidth: 18,
    alignItems: 'center',
  },
  previousRankText: {
    fontFamily: fontFamily.monoBold,
    fontSize: 10,
  },
  previousEncounterText: {
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.xs,
    color: colors.text.muted,
  },
  // Second line: weight/gear/RPE/Custom Hunt — smaller and more muted
  // than the headline row above it, and allowed to wrap if it's ever
  // genuinely long, rather than silently truncating.
  previousEncounterMeta: {
    fontFamily: fontFamily.monoRegular,
    fontSize: 10,
    color: colors.text.muted,
    opacity: 0.85,
    marginTop: 1,
  },
  // Phase 2.9: Hunt History row — reuses previousRankBadge/previousRankText
  // (defined above) for the rank chip, same visual language as the
  // Encounter row's own previous-result summary.
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  historyRowBody: {
    flex: 1,
  },
  historyRowTitle: {
    fontFamily: fontFamily.monoBold,
    fontSize: fontSize.sm,
    color: colors.text.primary,
  },
  historyRowMeta: {
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.xs,
    color: colors.text.muted,
    marginTop: 1,
  },
  startButton: {
    width: '100%',
    marginTop: spacing.lg,
  },
  // Desktop Support: two columns inside the capped content frame.
  desktopColumns: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.xl,
  },
  desktopColumnLeft: {
    flex: 1.15,
    minWidth: 0,
    alignItems: 'center',
  },
  desktopColumnRight: {
    flex: 1,
    minWidth: 0,
  },
});
