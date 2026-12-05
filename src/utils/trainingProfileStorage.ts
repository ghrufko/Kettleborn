import AsyncStorage from '@react-native-async-storage/async-storage';
import { EMPTY_TRAINING_PROFILE } from './trainingAnalysis';
import type { TrainingProfile } from './trainingAnalysis';

/**
 * The AI Training Analysis profile — body weight, age, optional
 * experience and goal (Correction Sprint 4). Kettleborn had no body weight
 * or age anywhere (Settings and User hold neither), so this is the minimal
 * local-first home for them: one device-local AsyncStorage entry, the
 * same tool onboardingStorage.ts uses. Deliberately NOT in SQLite: no
 * schema migration, never in the sync outbox, never sent anywhere — the
 * values only leave the device inside a prompt the player copies and
 * pastes themselves.
 */
const TRAINING_PROFILE_KEY = 'kettleborn:training-profile';

const MAX_TEXT = 300;

function cleanNumber(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : null;
}

/** Anything stored (or typed) made safe to use: out-of-range numbers become "not set", text is trimmed to a sane length. */
export function sanitizeTrainingProfile(raw: unknown): TrainingProfile {
  const value = (raw ?? {}) as Partial<Record<keyof TrainingProfile, unknown>>;
  return {
    bodyWeightKg: cleanNumber(value.bodyWeightKg, 20, 400),
    age: cleanNumber(value.age, 10, 120),
    experience: typeof value.experience === 'string' ? value.experience.slice(0, MAX_TEXT) : '',
    goal: typeof value.goal === 'string' ? value.goal.slice(0, MAX_TEXT) : '',
  };
}

export async function loadTrainingProfile(): Promise<TrainingProfile> {
  try {
    const stored = await AsyncStorage.getItem(TRAINING_PROFILE_KEY);
    return stored ? sanitizeTrainingProfile(JSON.parse(stored)) : EMPTY_TRAINING_PROFILE;
  } catch {
    return EMPTY_TRAINING_PROFILE;
  }
}

export async function saveTrainingProfile(profile: TrainingProfile): Promise<void> {
  try {
    await AsyncStorage.setItem(TRAINING_PROFILE_KEY, JSON.stringify(sanitizeTrainingProfile(profile)));
  } catch {
    // Best-effort: the values were still used for this prompt; they just
    // won't be pre-filled next time.
  }
}
