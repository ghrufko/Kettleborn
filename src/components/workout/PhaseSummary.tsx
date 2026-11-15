import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, fontFamily, fontSize, spacing } from '../../theme';
import type { Exercise, Workout } from '../../models';
import { getCustomHuntModel } from '../../utils/customHuntModel';
import { StructureBlock } from './StructureBlock';

/**
 * Compact Chain/Complex presentation (Correction Sprint 2): each phase once,
 * in authored order, with its cycle count — "CHAIN · 5 CYCLES" — and every
 * movement once with its reps, instead of every pass of every movement as
 * its own row. Renders nothing for a workout that isn't Chain/Complex
 * phased (callers keep their existing presentation for those).
 */
export function PhaseSummary({
  workout,
  onExercisePress,
}: {
  workout: Workout;
  onExercisePress?: (exercise: Exercise) => void;
}) {
  const model = getCustomHuntModel(workout);
  if (model.kind !== 'phased') return null;
  const rounds = model.layout === 'inline' ? workout.sections?.length ?? workout.rounds : null;
  return (
    <View style={styles.container}>
      {model.phases.map((phase, index) => (
        <StructureBlock
          key={phase.cyclesKey}
          title={phase.title}
          meta={`${phase.canonicalCycles} ${phase.canonicalCycles === 1 ? 'cycle' : 'cycles'}`}
          rows={phase.movements.map((movement) => ({
            key: movement.key,
            name: movement.name,
            target: `×${movement.canonicalReps}`,
            exercise: movement.exercise,
          }))}
          chain={phase.kind === 'chain'}
          divider={index > 0}
          onExercisePress={onExercisePress}
        />
      ))}
      {rounds && rounds > 1 ? (
        <View style={styles.roundsRow}>
          <Ionicons name="repeat" size={13} color={colors.bronze.active} />
          <Text style={styles.roundsText}>Repeated for {rounds} rounds</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { width: '100%' },
  roundsRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xxs, marginTop: spacing.sm },
  roundsText: { fontFamily: fontFamily.monoRegular, fontSize: fontSize.xs, color: colors.text.secondary, textTransform: 'uppercase', letterSpacing: 1 },
});
