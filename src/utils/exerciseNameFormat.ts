/**
 * Sequential exercise combinations (Correction Sprint 4).
 *
 * A combination performed as one rep — a snatch then a press, a clean then
 * a squat — is authored in content with a spaced slash: "Snatch / Press",
 * "Row / Clean / Thruster", "Single Dead Clean / Push". Every one of those
 * is a sequence (each Exercise Library description confirms the movements
 * are performed one after the other as a single combination rep), so the
 * player sees it with an arrow: "Snatch → Press".
 *
 * Deliberately narrow:
 *  - Only a slash with a space on both sides is a sequence separator.
 *    "×5/hand" (reps per hand) has no spaces and is untouched.
 *  - "&" and "+" are left alone: "Clean & Press" is the ordinary name of a
 *    single classic lift, and "Plank + KB Pull Through" is one movement
 *    performed inside a held position, not a sequence of two.
 *
 * Applied once, when the Content Engine loads (library names and workout
 * step labels), so every screen shows the same name; exercise ids and the
 * `name` lookup key of workout steps are never changed. Text stored before
 * this (a Custom Workout result's snapshotted movement names) goes through
 * the same function where it is displayed, and name lookups compare
 * formatted names, so "Snatch / Thruster" and "Snatch → Thruster" find the
 * same library entry.
 */
const SEQUENCE_SEPARATOR = /\s+\/\s+/g;

export function formatExerciseName(name: string): string {
  return name.replace(SEQUENCE_SEPARATOR, ' → ');
}

/** Lookup key for a name: formatted, trimmed, lower-cased. */
export function exerciseNameKey(name: string): string {
  return formatExerciseName(name).trim().toLowerCase();
}
