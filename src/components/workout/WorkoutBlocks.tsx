import React from 'react';
import { View } from 'react-native';
import type { Exercise, Workout } from '../../models';
import { getWorkoutBlocks } from '../../utils/workoutBlocks';
import { StructureBlock } from './StructureBlock';

/**
 * Any workout that isn't Chain/Complex phased, drawn the way The
 * Sovereign's is (Correction Sprint 3) — see getWorkoutBlocks for how a
 * flat circuit, an EMOM, a ladder, a Left/Right round pair or a workout
 * of distinct phases becomes blocks.
 */
export function WorkoutBlocks({
  workout,
  compact = false,
  onExercisePress,
}: {
  workout: Workout;
  compact?: boolean;
  onExercisePress?: (exercise: Exercise) => void;
}) {
  return (
    <View style={{ width: '100%' }}>
      {getWorkoutBlocks(workout).map((block, index) => (
        <StructureBlock
          key={block.id}
          title={block.title}
          meta={block.meta}
          rows={block.rows}
          compact={compact}
          divider={index > 0}
          onExercisePress={onExercisePress}
        />
      ))}
    </View>
  );
}
