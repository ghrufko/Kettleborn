import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable } from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { TimerStackParamList } from '../../navigation/types';
import { Header, Button, AppBackground, ConfirmDialog } from '../../components/core';
import { EquipmentIcon } from '../../components/monster/EquipmentIcon';
import { useAppStore } from '../../store';
import { TimerPreset } from '../../models';
import { formatCount } from '../../utils/countFormat';
import { formatWeightPair } from '../../utils/weight';
import { colors, fontFamily, fontSize, radii, spacing } from '../../theme';
import { useResponsiveLayout } from '../../utils/useResponsiveLayout';

type Props = NativeStackScreenProps<TimerStackParamList, 'TimerHome'>;

type PendingDelete = { kind: 'timer' | 'workout'; id: string; name: string };

/**
 * Timer tab home: Stopwatch, the player's own Custom Workouts, and their
 * interval Timers. Built-in presets (content/timers/builtin-presets.json)
 * are still not listed here (Task 6).
 *
 * Correction Sprint 3: deletes confirm with the in-app ConfirmDialog —
 * Alert.alert is an empty function on the web build, so the trash buttons
 * did nothing in the PWA — and the sections share one row style.
 */
export function TimerHomeScreen({ navigation }: Props) {
  // Desktop Support: centred, width-capped column on wide windows (phones unchanged).
  const { frame } = useResponsiveLayout();
  const userPresets = useAppStore((state) => state.userTimerPresets);
  const deleteTimerPreset = useAppStore((state) => state.deleteTimerPreset);
  const userCustomWorkouts = useAppStore((state) => state.userCustomWorkouts);
  const deleteCustomWorkout = useAppStore((state) => state.deleteCustomWorkout);
  const unitPreference = useAppStore((state) => state.settings?.unitPreference ?? 'kg');
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);

  const confirmDelete = async () => {
    const target = pendingDelete;
    setPendingDelete(null);
    if (!target) return;
    if (target.kind === 'timer') await deleteTimerPreset(target.id);
    else await deleteCustomWorkout(target.id);
  };

  return (
    <AppBackground style={styles.container}>
      <Header title="Timer" />
      <ScrollView contentContainerStyle={[styles.content, frame('reading')]}>
        {/* Stopwatch: a live tool needing no setup — one compact entry. */}
        <Pressable
          onPress={() => navigation.navigate('Stopwatch')}
          accessibilityRole="button"
          accessibilityLabel="Stopwatch"
          style={({ pressed }) => [styles.stopwatchRow, pressed && styles.rowPressed]}
        >
          <Ionicons name="stopwatch-outline" size={24} color={colors.ember.base} />
          <View style={styles.rowInfo}>
            <Text style={styles.rowName}>Stopwatch</Text>
            <Text style={styles.rowMeta}>10-second countdown, laps, notes</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color={colors.bronze.base} />
        </Pressable>

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionLabel}>Custom Workouts</Text>
        </View>
        <Text style={styles.sectionCaption}>Completed workouts count in your Journal statistics.</Text>
        {userCustomWorkouts.length === 0 ? (
          <Text style={styles.emptyHint}>No custom workouts yet. Build your own rounds from the Exercise Library.</Text>
        ) : (
          userCustomWorkouts.map((workout) => (
            <Pressable
              key={workout.id}
              onPress={() => navigation.navigate('CustomWorkoutSession', { customWorkoutId: workout.id })}
              accessibilityRole="button"
              accessibilityLabel={`Start ${workout.name}`}
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            >
              <View style={styles.rowInfo}>
                <Text style={styles.rowName} numberOfLines={2}>{workout.name}</Text>
                <View style={styles.rowMetaLine}>
                  <EquipmentIcon rule={{ kind: 'fixed', gearCount: workout.gearCount }} variant="inline" />
                  <Text style={styles.rowMeta}>
                    {formatWeightPair(workout.weightKg, workout.gearCount === 2 ? workout.weightBKg ?? workout.weightKg : null, unitPreference)}
                  </Text>
                </View>
                <Text style={styles.rowMeta}>
                  {formatCount(workout.exercises.length, 'exercise')} · {formatCount(workout.rounds, 'round')}
                </Text>
              </View>
              <Pressable
                onPress={() => navigation.navigate('CustomWorkoutBuilder', { id: workout.id })}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={`Edit ${workout.name}`}
                style={styles.iconButton}
              >
                <Ionicons name="create-outline" size={20} color={colors.text.muted} />
              </Pressable>
              <Pressable
                onPress={() => setPendingDelete({ kind: 'workout', id: workout.id, name: workout.name })}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={`Delete ${workout.name}`}
                style={styles.iconButton}
              >
                <Ionicons name="trash-outline" size={20} color={colors.text.muted} />
              </Pressable>
              <Ionicons name="play-circle" size={30} color={colors.ember.base} />
            </Pressable>
          ))
        )}
        <Button
          label="Create Workout"
          variant="secondary"
          onPress={() => navigation.navigate('CustomWorkoutBuilder', {})}
          style={styles.sectionButton}
        />

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionLabel}>Interval Timers</Text>
        </View>
        {userPresets.length === 0 ? (
          <Text style={styles.emptyHint}>
            Fully custom rounds — different work and rest on every round, rep-based sets, random intervals
            and manual-start finishers.
          </Text>
        ) : (
          userPresets.map((preset: TimerPreset) => (
            <Pressable
              key={preset.id}
              onPress={() => navigation.navigate('TimerRun', { presetId: preset.id, isBuiltIn: false })}
              accessibilityRole="button"
              accessibilityLabel={`Start ${preset.name}`}
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            >
              <View style={styles.rowInfo}>
                <Text style={styles.rowName} numberOfLines={2}>{preset.name}</Text>
                <Text style={styles.rowMeta}>{formatCount(preset.rounds.length, 'round')}</Text>
              </View>
              <Pressable
                onPress={() => setPendingDelete({ kind: 'timer', id: preset.id, name: preset.name })}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel={`Delete ${preset.name}`}
                style={styles.iconButton}
              >
                <Ionicons name="trash-outline" size={20} color={colors.text.muted} />
              </Pressable>
              <Ionicons name="play-circle" size={30} color={colors.ember.base} />
            </Pressable>
          ))
        )}
        <Button label="New Timer" variant="secondary" onPress={() => navigation.navigate('TimerBuilder')} style={styles.sectionButton} />
      </ScrollView>

      <ConfirmDialog
        visible={pendingDelete !== null}
        title={pendingDelete?.kind === 'timer' ? 'Delete Timer?' : 'Delete Workout?'}
        message={
          pendingDelete?.kind === 'workout'
            ? `The "${pendingDelete.name}" template will be removed and can't be started again. Workouts you already completed stay in your Journal and statistics.`
            : `The "${pendingDelete?.name ?? ''}" timer will be removed. Timer sessions you already completed stay in your Journal.`
        }
        cancelLabel="Cancel"
        confirmLabel="Delete"
        onCancel={() => setPendingDelete(null)}
        onConfirm={confirmDelete}
      />
    </AppBackground>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: spacing.md,
    paddingBottom: spacing.xxl,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  sectionLabel: {
    fontFamily: fontFamily.displayRegular,
    fontSize: fontSize.xs,
    letterSpacing: 2,
    color: colors.text.muted,
    textTransform: 'uppercase',
  },
  sectionCaption: {
    marginTop: -spacing.xs,
    marginBottom: spacing.sm,
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.xs,
    fontStyle: 'italic',
    color: colors.text.muted,
  },
  stopwatchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.charcoal.base,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.bronze.base,
    padding: spacing.md,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: colors.charcoal.base,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border.hairline,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.sm,
  },
  rowPressed: {
    backgroundColor: colors.charcoal.raised,
  },
  rowInfo: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  rowName: {
    fontFamily: fontFamily.displayBold,
    fontSize: fontSize.base,
    color: colors.text.primary,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  rowMetaLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
  },
  rowMeta: {
    fontFamily: fontFamily.monoRegular,
    fontSize: fontSize.xs,
    color: colors.text.muted,
  },
  iconButton: {
    padding: spacing.xxs,
  },
  emptyHint: {
    fontFamily: fontFamily.bodyRegular,
    fontSize: fontSize.sm,
    color: colors.text.muted,
    fontStyle: 'italic',
    marginBottom: spacing.sm,
  },
  sectionButton: {
    marginTop: spacing.xs,
  },
});
