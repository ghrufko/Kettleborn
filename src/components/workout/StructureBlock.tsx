import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, fontFamily, fontSize, spacing } from '../../theme';
import type { Exercise } from '../../models';

export interface StructureBlockRow {
  key: string;
  name: string;
  target: string;
  exercise: Exercise;
}

/**
 * The Sovereign's workout reading, as one shared block (Correction Sprint
 * 3): a bronze display heading with its repeat count in ember mono on the
 * right, then each movement numbered once with its target. PhaseSummary
 * (Chain/Complex) and WorkoutBlocks (every other workout) both draw with
 * this, so every monster's workout reads the same way.
 */
export function StructureBlock({
  title,
  meta,
  rows,
  chain = false,
  compact = false,
  divider = false,
  onExercisePress,
}: {
  title: string;
  meta: string | null;
  rows: StructureBlockRow[];
  /** A chain's movements flow into each other: every row but the last ends in "→". */
  chain?: boolean;
  /** A long workout (many rows): one size down so the whole list stays readable without endless scrolling. */
  compact?: boolean;
  divider?: boolean;
  onExercisePress?: (exercise: Exercise) => void;
}) {
  return (
    <View style={[styles.block, divider && styles.divider]}>
      <View style={styles.headingRow}>
        <Text style={styles.heading}>{title}</Text>
        {meta ? <Text style={styles.meta}>{meta}</Text> : null}
      </View>
      {rows.map((row, index) => {
        const name = (
          <Text style={[styles.name, compact && styles.nameCompact]}>
            {row.name}
            {chain && index < rows.length - 1 ? ' →' : ''}
          </Text>
        );
        return (
          <View key={row.key} style={styles.row}>
            <Text style={[styles.index, compact && styles.indexCompact]}>{index + 1}.</Text>
            {onExercisePress ? (
              <Pressable onPress={() => onExercisePress(row.exercise)} accessibilityRole="link" style={styles.nameWrap}>
                {name}
              </Pressable>
            ) : (
              <View style={styles.nameWrap}>{name}</View>
            )}
            {row.target ? <Text style={[styles.target, compact && styles.targetCompact]}>{row.target}</Text> : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { paddingVertical: spacing.xs },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border.hairlineStrong, marginTop: spacing.xs },
  // A long section title (Behemoth's "Phase II — Single Kettlebell · Left
  // Side, Then Right Hand") wraps beside its count instead of pushing it off.
  headingRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: spacing.sm, marginBottom: spacing.xxs },
  heading: { flex: 1, fontFamily: fontFamily.displayBold, fontSize: fontSize.base, color: colors.bronze.active, textTransform: 'uppercase', letterSpacing: 1 },
  meta: { flexShrink: 0, fontFamily: fontFamily.monoBold, fontSize: fontSize.xs, color: colors.ember.base, textTransform: 'uppercase', letterSpacing: 1 },
  row: { flexDirection: 'row', alignItems: 'center', marginTop: 2 },
  index: { width: 22, fontFamily: fontFamily.monoRegular, fontSize: fontSize.sm, color: colors.text.muted },
  indexCompact: { fontSize: fontSize.xs },
  nameWrap: { flex: 1, minWidth: 0 },
  name: { fontFamily: fontFamily.bodySemiBold, fontSize: fontSize.base, lineHeight: 22, color: colors.text.primary },
  nameCompact: { fontSize: fontSize.sm, lineHeight: 19 },
  target: { marginLeft: spacing.sm, fontFamily: fontFamily.monoBold, fontSize: fontSize.sm, color: colors.bronze.active },
  targetCompact: { fontSize: fontSize.xs },
});
