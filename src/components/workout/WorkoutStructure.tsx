import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { contentEngine } from '../../../engines/content';
import { colors, fontFamily, fontSize, spacing } from '../../theme';
import type { Exercise } from '../../models';
import { isAlternatingHandChain } from '../../utils/workoutPresentation';
import type { WorkoutPresentationGroup } from '../../utils/workoutPresentation';

interface Props {
  groups: WorkoutPresentationGroup[];
  compact?: boolean;
  /**
   * Active Hunt only: noticeably larger exercise names and targets, read
   * mid-set from arm's length. Combined with `compact` (a long round) it
   * steps down one size so every row still fits on screen.
   */
  hud?: boolean;
  onExercisePress?: (exercise: Exercise) => void;
  /** An instruction after the whole sequence ("Another arm" — sequenceEndNote), in the same gold as "→ SWITCH HANDS". */
  endNote?: string | null;
  /**
   * Desktop Support: explicit name/target font sizes for the Active Hunt
   * laptop layout (read from a distance). Overrides `hud` sizing when set;
   * omitted everywhere else, so phone sizes are unchanged.
   */
  displaySize?: { name: number; target: number } | null;
}

function AlternatingHandChain({
  exercises,
  compact,
  hud,
  navigate,
  onExercisePress,
  sizedName,
}: {
  exercises: WorkoutPresentationGroup['exercises'];
  compact: boolean;
  hud: boolean;
  sizedName?: { fontSize: number; lineHeight: number };
  navigate: (screen: string, params: { exerciseId: string }) => void;
  onExercisePress?: (exercise: WorkoutPresentationGroup['exercises'][number]) => void;
}) {
  // Same tolerant pattern as isAlternatingHandChain's own handOf() — covers
  // both "LEFT · Swing" (Unbroken) and "Left Hand · Snatch" (the Wraith).
  const left = exercises.filter((exercise) => /^\s*left(?:\s+(?:hand|side))?\s*[·:-]/i.test(exercise.displayName ?? ''));
  const right = exercises.filter((exercise) => /^\s*right(?:\s+(?:hand|side))?\s*[·:-]/i.test(exercise.displayName ?? ''));
  const renderFlow = (items: typeof left) => (
    <View style={styles.sequenceFlow}>
      {items.map((exercise, index) => {
        const libraryEntry = exercise.libraryExerciseId
          ? contentEngine.getExerciseLibraryEntry(exercise.libraryExerciseId)
          : contentEngine.getExerciseLibraryEntryByName(exercise.name);
        const onPress = () => {
          if (onExercisePress) onExercisePress(exercise);
          else if (libraryEntry) navigate('ExerciseDetail', { exerciseId: libraryEntry.id });
        };
        return (
          <React.Fragment key={exercise.id}>
            {index > 0 ? <Text style={styles.sequenceArrow}> → </Text> : null}
            {libraryEntry || onExercisePress ? (
              <Pressable onPress={onPress} accessibilityRole="link">
                <Text style={[styles.sequenceMovement, compact && styles.sequenceMovementCompact, hud && (compact ? styles.hudNameCompact : styles.hudName), sizedName]}>
                  {exercise.name}
                </Text>
              </Pressable>
            ) : (
              <Text style={[styles.sequenceMovement, compact && styles.sequenceMovementCompact, hud && (compact ? styles.hudNameCompact : styles.hudName), sizedName]}>
                {exercise.name}
              </Text>
            )}
          </React.Fragment>
        );
      })}
    </View>
  );

  return (
    <View style={[styles.alternatingChain, compact && styles.alternatingChainCompact]}>
      <Text style={styles.handHeading}>LEFT HAND</Text>
      {renderFlow(left.slice(0, -1))}
      <View style={styles.handTransition}>
        {renderFlow([left[left.length - 1]])}
        <Text style={styles.transitionLabel}>→ SWITCH HANDS</Text>
      </View>
      <Text style={styles.handHeading}>RIGHT HAND</Text>
      {renderFlow(right.slice(0, -1))}
      <View style={styles.handTransition}>
        {renderFlow([right[right.length - 1]])}
        <Text style={styles.transitionLabel}>→ SWITCH BACK</Text>
      </View>
    </View>
  );
}

/** Shared readable, numbered view of the authored chain/complex structure. */
export function WorkoutStructure({ groups, compact = false, hud = false, onExercisePress, endNote = null, displaySize = null }: Props) {
  const navigation = useNavigation<any>();
  const sized = displaySize
    ? {
        name: { fontSize: displaySize.name, lineHeight: Math.round(displaySize.name * 1.25) },
        target: { fontSize: displaySize.target, width: Math.round(displaySize.target * 4.4) },
        index: { fontSize: Math.round(displaySize.name * 0.72), lineHeight: Math.round(displaySize.name * 1.25), width: Math.round(displaySize.name * 1.3) },
        heading: { fontSize: Math.max(fontSize.base, Math.round(displaySize.name * 0.6)) },
        summary: { fontSize: Math.max(fontSize.xs, Math.round(displaySize.name * 0.46)) },
      }
    : null;
  const nameStyle = [styles.exerciseName, compact && styles.exerciseNameCompact, hud && (compact ? styles.hudNameCompact : styles.hudName), sized?.name];
  const targetStyle = [styles.target, compact && styles.targetCompact, hud && (compact ? styles.hudTargetCompact : styles.hudTarget), sized?.target];
  const indexStyle = [styles.index, compact && styles.indexCompact, hud && styles.hudIndex, sized?.index];
  if (!groups.length) return null;

  return (
    <View style={styles.container}>
      {groups.map((group, index) => (
        <View key={group.id} style={[styles.group, index > 0 && styles.groupDivider, compact && styles.groupCompact]}>
          <View style={styles.headingRow}>
            <Text style={[styles.heading, compact && styles.headingCompact, sized?.heading]}>{group.label}</Text>
            {group.occurrenceCount > 1 ? (
              <Text style={styles.occurrence}>{group.occurrence}/{group.occurrenceCount}</Text>
            ) : null}
          </View>
          <Text style={[styles.summary, sized?.summary]}>
            {group.kind === 'chain' && /^Chain \d+$/i.test(group.label) ? `${group.label.split(' ')[1]} passes · ` : ''}
            {group.exercises.length} {group.exercises.length === 1 ? 'exercise' : 'exercises'}
            {group.repsEach !== null ? ` · ${group.repsEach} rep${group.repsEach === 1 ? '' : 's'} each` : ''}
            {/* A Complex performed as a block of N cycles (Exercise.cycles). */}
            {(group.exercises[0]?.cycles ?? 1) > 1 ? ` · ${group.exercises[0].cycles} cycles` : ''}
          </Text>
          {isAlternatingHandChain(group.exercises) ? (
            <>
              <Text style={styles.handRepSummary}>
                {group.label.match(/×\s*(\d+)/)?.[1] ?? group.occurrenceCount} reps per hand
              </Text>
              <AlternatingHandChain
                exercises={group.exercises}
                compact={compact}
                hud={hud}
                navigate={(screen, params) => navigation.navigate(screen, params)}
                onExercisePress={onExercisePress}
                sizedName={sized?.name}
              />
            </>
          ) : <View style={styles.exerciseList}>
            {group.exercises.map((exercise, exerciseIndex) => {
              const rawName = (exercise.displayName ?? exercise.name)
                .replace(/\s*\((?:Chain \d+\/\d+|Complex\s*[×x]\s*\d+)\)\s*$/i, '')
                .trim();
              const name = rawName.replace(/\s*→\s*$/, '');
              const reps = group.repsEach ?? exercise.targetReps;
              const steps = exercise.targetSteps;
              const target = steps ? `${steps} steps` : reps ? `×${reps}` : '';
              const libraryEntry = exercise.libraryExerciseId
                ? contentEngine.getExerciseLibraryEntry(exercise.libraryExerciseId)
                : exercise.components?.[0]?.libraryExerciseId
                  ? contentEngine.getExerciseLibraryEntry(exercise.components[0].libraryExerciseId)
                  : contentEngine.getExerciseLibraryEntryByName(exercise.name);
              const isClickable = !!libraryEntry || !!onExercisePress;
              const onPress = () => {
                if (onExercisePress) onExercisePress(exercise);
                else if (libraryEntry) navigation.navigate('ExerciseDetail', { exerciseId: libraryEntry.id });
              };
              const Name = (
                <Text style={nameStyle}>
                  {name}
                  {exerciseIndex < group.exercises.length - 1 ? ' →' : ''}
                </Text>
              );
              const componentLabels = exercise.components?.length && name.includes('→')
                ? exercise.components.map((component) => ({
                    id: component.libraryExerciseId,
                    name: contentEngine.getExerciseLibraryEntry(component.libraryExerciseId)?.name ?? component.libraryExerciseId,
                  }))
                : null;
              const cycleNote = componentLabels ? name.match(/\s*\(([^)]+)\)$/)?.[0] ?? '' : '';

              return (
                <View key={exercise.id} style={styles.exerciseRow}>
                  <Text style={indexStyle}>{exerciseIndex + 1}.</Text>
                  <View style={styles.nameColumn}>
                    {componentLabels ? (
                      <View style={styles.componentNames}>
                        {componentLabels.map((component, componentIndex) => (
                          <React.Fragment key={component.id}>
                            {componentIndex > 0 ? <Text style={nameStyle}> → </Text> : null}
                            <Pressable
                              onPress={() => navigation.navigate('ExerciseDetail', { exerciseId: component.id })}
                              accessibilityRole="link"
                            >
                              <Text style={nameStyle}>{component.name}</Text>
                            </Pressable>
                          </React.Fragment>
                        ))}
                        {cycleNote ? <Text style={nameStyle}>{cycleNote}</Text> : null}
                      </View>
                    ) : isClickable ? (
                      <Pressable onPress={onPress} accessibilityRole="link" style={styles.namePressable}>
                        {Name}
                        {libraryEntry ? <Ionicons name="information-circle-outline" size={15} color={colors.text.muted} /> : null}
                      </Pressable>
                    ) : Name}
                  </View>
                  {!!target && <Text style={targetStyle}>{target}</Text>}
                </View>
              );
            })}
          </View>}
        </View>
      ))}
      {endNote ? <Text style={[styles.transitionLabel, styles.endNote]}>→ {endNote}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { width: '100%' },
  group: { width: '100%', paddingVertical: spacing.sm },
  groupCompact: { paddingVertical: spacing.xs },
  groupDivider: { borderTopWidth: 1, borderTopColor: colors.border.hairline },
  headingRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  heading: {
    fontFamily: fontFamily.displayBold,
    fontSize: fontSize.base,
    color: colors.bronze.active,
    textTransform: 'uppercase',
    letterSpacing: 1.5,
  },
  headingCompact: { fontSize: fontSize.sm },
  occurrence: { fontFamily: fontFamily.monoRegular, fontSize: fontSize.xs, color: colors.text.muted },
  summary: { marginTop: 2, fontFamily: fontFamily.monoRegular, fontSize: fontSize.xs, color: colors.text.muted },
  exerciseList: { marginTop: spacing.xs, gap: spacing.xxs },
  exerciseRow: { minHeight: 27, width: '100%', flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs },
  index: { width: 22, flexShrink: 0, fontFamily: fontFamily.monoRegular, fontSize: fontSize.base, color: colors.text.muted },
  indexCompact: { fontSize: fontSize.sm },
  nameColumn: { flex: 1, minWidth: 0 },
  componentNames: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  namePressable: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xxs, flexShrink: 1 },
  exerciseName: { flexShrink: 1, fontFamily: fontFamily.bodySemiBold, fontSize: fontSize.base, lineHeight: 23, color: colors.text.primary },
  exerciseNameCompact: { fontSize: fontSize.sm, lineHeight: 20 },
  // Active Hunt sizes (see Props.hud): Cormorant's small x-height reads
  // small at 16, so the in-hunt names step up to 20 (17 for a long round).
  hudName: { fontSize: 20, lineHeight: 25 },
  hudNameCompact: { fontSize: 17, lineHeight: 21 },
  hudTarget: { width: 72, fontSize: 17 },
  hudTargetCompact: { width: 64, fontSize: 15 },
  hudIndex: { fontSize: 15 },
  target: { width: 64, textAlign: 'right', fontFamily: fontFamily.monoRegular, fontSize: fontSize.base, color: colors.bronze.active },
  targetCompact: { fontSize: fontSize.sm },
  handRepSummary: { marginTop: 2, fontFamily: fontFamily.monoRegular, fontSize: fontSize.xs, color: colors.bronze.active },
  alternatingChain: { width: '100%', marginTop: spacing.xs, gap: 2 },
  alternatingChainCompact: { marginTop: spacing.xxs, gap: 1 },
  handHeading: { marginTop: spacing.xxs, fontFamily: fontFamily.displayBold, fontSize: fontSize.xs, color: colors.bronze.active, letterSpacing: 1 },
  sequenceFlow: { width: '100%', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  sequenceMovement: { fontFamily: fontFamily.bodySemiBold, fontSize: fontSize.base, lineHeight: 21, color: colors.text.primary },
  sequenceMovementCompact: { fontSize: fontSize.sm, lineHeight: 19 },
  sequenceArrow: { fontFamily: fontFamily.bodyRegular, fontSize: fontSize.sm, color: colors.bronze.active },
  handTransition: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs },
  transitionLabel: { fontFamily: fontFamily.monoBold, fontSize: fontSize.xs, color: colors.bronze.active, letterSpacing: 0.5 },
  endNote: { alignSelf: 'flex-end', marginTop: spacing.xxs },
});
