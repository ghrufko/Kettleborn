export type MovementCategory = 'Ballistic' | 'Grind' | 'Carry' | 'Combo';

/**
 * Movement patterns (Correction Sprint 4), finer than MovementCategory:
 * "Grind" alone can't tell a squat from a press or a row. A combination
 * lists every pattern it contains, in order (Snatch → Thruster: ballistic,
 * squat, press). Read by the AI Training Analysis (trainingAnalysis.ts).
 */
export type MovementPattern =
  | 'ballistic'
  | 'squat'
  | 'press'
  | 'push'
  | 'pull'
  | 'hinge'
  | 'lunge'
  | 'carry'
  | 'core'
  | 'conditioning';

export interface ExerciseLibraryEntry {
  id: string;
  name: string;
  description: string;
  /** Kettlebell movement family — Ballistic (explosive), Grind (slow strength), Carry, or Combo (chained lifts). */
  category: MovementCategory;
  /**
   * How many kettlebells the movement is performed with (Correction
   * Sprint 4) — explicit content metadata, never guessed from the name.
   * [1] one bell, [2] two bells, [1, 2] either (e.g. Farmer Carry, Front
   * Squat, Reverse Lunge — each is done both ways somewhere in the
   * campaigns), [] bodyweight. The Exercise Library's 1KB / 2KB filters
   * read it; a test checks it against every workout step that uses the
   * movement.
   */
  kettlebells: (1 | 2)[];
  /** Explicit content metadata — see MovementPattern. */
  patterns: MovementPattern[];
  musclesTrained: string[];
  benefits: string[];
  commonMistakes: string[];
  /** A sane starting range in kg for most lifters — not a per-workout weight, which comes from Workout.gearWeightKg. */
  recommendedWeightRangeKg: [number, number];
}
