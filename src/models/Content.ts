export type Rarity = 'common' | 'elite' | 'boss' | 'legendary';
export type DifficultyTier = 1 | 2 | 3 | 4 | 5;
export type DamageType = 'flat' | 'per_rep' | 'per_second' | 'over_time';

/** A canonical Exercise Library movement included in a presented workout sequence. */
export interface ExerciseComponent {
  libraryExerciseId: string;
  usesGearCount?: 0 | 1 | 2;
}

export interface Exercise {
  id: string;
  name: string;
  /** Stable Exercise Library entity for this workout step, when it is one movement. */
  libraryExerciseId?: string;
  /** Presentation grouping for a named subsequence, such as The Wraith's Left Hand chain. */
  sequenceGroup?: string;
  /** Canonical movements represented by one workout step (for example, a Clean → Jerk sequence). */
  components?: ExerciseComponent[];
  /**
   * Optional visual-only override for the exercise name shown in the Hunt
   * flow UI. `name` remains the fallback catalog lookup for older content;
   * new or disambiguated definitions should use `libraryExerciseId` for
   * stable Exercise Library and lifetime-stat identity. This lets a
   * workout label differ from the canonical movement without changing its
   * library entry or history.
   */
  displayName?: string;
  targetReps?: number;
  targetDistanceFt?: number;
  targetSteps?: number;
  damageCoefficient: number;
  damageType: DamageType;
  /**
   * Only meaningful for 'per_second' / 'over_time' damage types. Session
   * Engine does not yet track live per-exercise duration, so this is a
   * content-authored expected duration used to resolve damage at
   * completion time — an approximation, not a measured value.
   */
  durationSeconds?: number;
  /**
   * Load audit: overrides the WORKOUT's own `gearCount` for THIS
   * exercise's weight/volume calculation only — 0 for a bodyweight
   * movement, or e.g. Chimera's
   * "Snatch / Thruster" and "Alternating Swing" are genuinely single-bell
   * movements embedded in an otherwise `gearCount: 2` workout (confirmed
   * against each exercise's own Exercise Library description, not
   * guessed from its name). Absent means "use the workout's own
   * gearCount", the exact behavior for every exercise before this field
   * existed. Never read by Battle Engine/damage resolution — statistics/
   * volume only (see src/utils/exerciseBreakdown.ts).
   */
  /** 0 marks a bodyweight step; 1/2 select the kettlebell load for this movement. */
  usesGearCount?: 0 | 1 | 2;
  /**
   * The movement this step used to be, for a content change that swapped
   * the movement in place (same step id, so saved rep overrides still
   * apply). A result completed before `before` was a hunt of the previous
   * movement, so statistics read it with these fields instead of the
   * current ones — history keeps the movement that was actually performed.
   * See src/utils/resultWorkout.ts.
   */
  previousVersion?: {
    before: string;
    name: string;
    libraryExerciseId?: string;
    displayName?: string;
    usesGearCount?: 0 | 1 | 2;
    cycles?: number;
  };
  /**
   * A Complex step repeated as a block: how many times the whole Complex
   * is performed (e.g. The Sovereign's "Complex ×5" — five cycles of each
   * movement ×3). Work, damage and statistics count targetReps × cycles.
   * Absent = 1, the behaviour of every step before this field existed.
   * Chain passes are authored explicitly ("(Chain 2/5)") and never use it.
   */
  cycles?: number;
  /**
   * For a workout that may be done with one or two kettlebells
   * (Workout.flexibleGearCount): the one-kettlebell movement this
   * double-kettlebell step becomes when the player picks one bell. Results
   * recorded before `since` keep the step as authored (see
   * src/utils/resultWorkout.ts).
   */
  singleBellVariant?: {
    since: string;
    name: string;
    libraryExerciseId: string;
    displayName?: string;
  };
  /**
   * XP only (Complex Corrections milestone): the share of this step's reps
   * that counts toward the XP workload. The Duelist's single-side Snatch →
   * Thruster was one ×5/hand step worth 5 XP-reps; split into Left ×5 and
   * Right ×5 (statistics: 10 reps) each step carries 0.5, so XP still
   * counts 5. Absent = 1. Never read by statistics, damage or volume.
   */
  xpRepFactor?: number;
}

export interface Finisher {
  name: string;
  scheme: string;
}

export interface Workout {
  id: string;
  name: string;
  /**
   * The Hunt Brief's "why this hunt exists" narrative — what it trains and
   * why it's hard, in the monster's voice. Optional so older/placeholder
   * content never breaks; Hunt Brief falls back to the monster description
   * when absent.
   */
  description?: string;
  difficulty: DifficultyTier;
  estimatedMinutesRange: [number, number];
  gearWeightKg: number;
  gearCount: 1 | 2;
  /**
   * true = the workout can be done with one or two kettlebells (Behemoth,
   * The Duelist); its double-bell steps carry a singleBellVariant. Absent
   * = the equipment is fixed at `gearCount` — Custom Hunt can't change it.
   * See src/utils/equipmentRules.ts.
   */
  flexibleGearCount?: boolean;
  /**
   * The workout USED to be flexible (one or two kettlebells) and is fixed
   * at `gearCount` from this time on (Behemoth, The Duelist — Complex
   * Corrections milestone). Results recorded before it that used one bell
   * are still read with the one-bell variants (src/utils/equipmentRules.ts).
   */
  flexibleGearCountBefore?: string;
  /**
   * No rest phase between rounds — the next round (rung) starts the moment
   * the previous one is completed (Minotaur, The Descent). Custom Hunt
   * offers no rest control for it.
   */
  noRest?: boolean;
  /**
   * A rung ladder's shape. 'pyramid' (default, Minotaur): every movement
   * climbs to the top rung and back down. 'crossing' (The Descent): over N
   * rungs the first movement climbs 1 → N while the second descends N → 1.
   */
  ladderShape?: 'pyramid' | 'crossing';
  /**
   * Chain + Complex workouts: 'inline' = one round is every phase back to
   * back with no rest between them, rest only between complete rounds
   * (The Rite, The Sovereign, The Risen). Absent = each Chain pass and the
   * Complex is its own round.
   */
  phaseLayout?: 'inline';
  /**
   * The whole sequence is performed on one arm, then again on the other
   * ("Another arm" — The Crooked). Each step's reps are per arm, so
   * statistics record them once per arm (left and right equal); XP and
   * damage still read the steps as authored. Results before `since` keep
   * the previous reading (one arm's reps).
   */
  repeatOnOtherArm?: { since: string };
  rounds: number;
  restSeconds: number;
  roundBonusDamage: number;
  targetTimeSeconds: number;
  /**
   * Sprint 23: optional label override for what a "round" is called in this
   * workout's UI — e.g. "Rung" for a true ladder workout (`labyrinth-ladder`).
   * Absent means "Round", the exact behavior for every workout before this
   * field existed. Purely a display string — never read by the Session or
   * Battle Engines, which remain round-count-agnostic either way.
   */
  stepLabel?: string;
  focus: string[];
  /** Used when `sections` is absent — every round repeats this same exercise list. */
  exercises: Exercise[];
  /**
   * A change to a flat workout's step LIST (not one step's movement — see
   * Exercise.previousVersion for that), e.g. The Duelist's single-side
   * Snatch → Thruster becoming separate Left and Right steps (Correction
   * Sprint 4). Results completed before `since` are read with
   * `previousExercises` (src/utils/resultWorkout.ts), so their history is
   * unchanged. Custom Hunt step keys are positional ("step.3"), so a
   * configuration made before the change is translated through
   * `previousStepKeys` (old key → new keys) — see upgradeCustomHuntConfig
   * in src/utils/customHuntModel.ts; one made after it carries
   * STRUCTURE_VERSION_KEY = `version` and is read as-is.
   */
  structureRevision?: {
    version: number;
    since: string;
    note?: string;
    /** The step list before `since` (absent: unchanged). */
    previousExercises?: Exercise[];
    /** The sections before `since` (The Risen's Chain 1 / Chain 2 / Complex). */
    previousSections?: { label: string; exercises: Exercise[] }[];
    /** The round count before `since` (The Sovereign's 6 pass-rounds). */
    previousRounds?: number;
    /** The EMOM window before `since`; null = it was not an EMOM workout (Leviathan rested between rounds). */
    previousEmomSeconds?: number | null;
    /** The target time before `since` (Leviathan: 1500 s). */
    previousTargetTimeSeconds?: number;
    previousStepKeys: Record<string, string[]>;
  };
  /**
   * Sprint 22: optional per-round exercise lists, for a workout where each
   * round is genuinely different content (e.g. a composite final-boss
   * trial drawing one round from each of several monsters) rather than
   * the same complex repeated `rounds` times. When present, `sections.length`
   * must equal `rounds`, and the Session/Battle Engines use
   * `sections[roundIndex].exercises` instead of the flat `exercises` list
   * for that round. Every workout before Sprint 22 omits this and keeps
   * behaving exactly as before.
   */
  sections?: {
    label: string;
    exercises: Exercise[];
    /** A flexible-equipment workout's label for this section when done with one bell (e.g. Behemoth's "Phase III — One Kettlebell"). */
    singleBellLabel?: string;
  }[];
  /** Authored movement order is a continuous chain rather than a set of independent exercises. */
  sequenceType?: 'chain';
  /**
   * When present, this workout is open-ended EMOM-style: each round must
   * be completed within this many seconds, immediately followed by the
   * next round's identical window (no separate rest phase — "the
   * remaining time until the next mark" IS the recovery, not a distinct
   * rest timer). `rounds` still holds a reference/informational value
   * (matching a known best result) but is never used as a hard cap when
   * this field is set — the attempt only ends when a window expires
   * before Complete Round is pressed. See useWorkoutSession.ts.
   */
  emomSeconds?: number;
  /**
   * How an EMOM workout ends. 'open' (the default, The Breaking): rounds
   * continue until a window expires, and `rounds` is only a reference.
   * 'fixed' (Mammoth): exactly `rounds` rounds, each inside its window —
   * completing the last round ends the hunt, and a window expiring before
   * that ends the attempt unfinished.
   */
  emomMode?: 'open' | 'fixed';
  /**
   * A fixed-round EMOM workout whose encounters run different windows,
   * keyed by hunt id (Leviathan: 3:00 / 2:30 / 2:00). The window includes
   * the work — never rest on top — and the target time is rounds × window
   * (see src/utils/roundTiming.ts). Kept on the workout so every saved
   * result can be read with its own encounter's window.
   */
  encounterEmomSeconds?: Record<string, number>;
  finisher: Finisher;
}

export interface Hunt {
  id: string;
  monsterId: string;
  order: number;
  name: string;
  locked: boolean;
  workoutId: string | null;
  /**
   * Sprint 22: several monsters' encounters are the *same* trial with
   * progressively shorter rest between attempts, not different exercise
   * lists — this overrides Workout.restSeconds for this specific Hunt
   * without needing a near-duplicate Workout row per encounter. Absent
   * means "use the linked workout's own restSeconds", the existing
   * behavior for every hunt before Sprint 22.
   */
  restSecondsOverride?: number;

  /**
   * Sprint 22: a small number of encounters (Minotaur's later attempts)
   * have no fixed target time in the source material — the target is
   * meant to be the player's own prior best. True adaptive targeting is
   * deferred (a real mechanic, not content) — for now this is an honest,
   * clearly-labeled fixed estimate rather than a fabricated "real" target.
   */
  targetTimeIsEstimate?: boolean;
  /** Minimum rounds required for a content-specific first-encounter clear. */
  minimumRoundsToComplete?: number;
}

export interface PerformanceBonusConfig {
  perfectExecutionDamage: number;
  relentlessAssaultDamage: number;
  relentlessAssaultStreak: number;
  personalRecordDamage: number;
  fastFinishDamage: number;
}

/**
 * Reserved for future boss-specific battle behavior (phase reactions,
 * damage-type resistances, enrage triggers). Not read by the Battle Engine
 * yet — this is the architectural slot Sprint 6.5 prepares, not implements.
 */
export interface BossPersonality {
  id: string;
}

export interface BattleConfig {
  hp: number;
  phases: number[]; // descending HP% thresholds, e.g. [75, 50, 25]
  damageMultiplier: number;
  performanceBonuses: PerformanceBonusConfig;
  personality?: BossPersonality;
}

export type CombatPersonality = 'brutal' | 'agile' | 'regenerating' | 'steady';

export interface Monster {
  id: string;
  name: string;
  title: string;
  description: string;
  rarity: Rarity;
  battle: BattleConfig;
  hunts: Hunt[];
  portraitAsset?: string;
  /**
   * Presentation-only combat identity (Sprint 18) — colors, timing, and
   * intensity of the Active Hunt screen's feedback, never gameplay rules.
   * Distinct from BattleConfig.personality (BossPersonality) above, which
   * is a separate reserved slot for *future gameplay* boss behavior and is
   * still unread by the Battle Engine. Optional here too, defaulting to a
   * neutral look in getBossPersonality() when absent.
   */
  personality?: CombatPersonality;
  /**
   * Sprint 22: Campaign I's source material gives each monster its own
   * brand color, independent of its combat pacing "personality" (several
   * monsters share a personality bucket but should not look identical).
   * Optional — getCombatPersonality() falls back to the personality
   * type's own color when a monster doesn't set one.
   */
  accentColor?: string;
}

export interface Campaign {
  id: string;
  name: string;
  /** Display/unlock order among campaigns, 1-based. */
  order: number;
  monsterIds: string[];
  finalBossId: string | null;
  /**
   * null = always available (the first campaign). Otherwise the id of the
   * campaign that must be fully completed (every monster in its
   * monsterIds defeated) before this one unlocks. Read by
   * src/utils/campaignState.ts — never hardcoded per-campaign logic.
   */
  unlockRequiresCampaignId: string | null;
  /** Short thematic subtitle shown under the campaign name (Sprint 19). */
  tagline: string;
  /** One or two sentences shown when entering this campaign's World Map for identity/atmosphere. */
  introText: string;
  /** Shown once, when every monster in this campaign has been defeated. */
  completionText: string;
  /**
   * Territory Hub redesign: the longer-form lore shown on the Hub's Lore
   * tab, structured to match that tab's three fixed sections. Optional
   * so a campaign added before this existed still loads — the Lore tab
   * simply shows nothing for a campaign missing this, rather than
   * fabricating placeholder text.
   */
  territoryLore?: {
    /** "THE TERRITORY" section — what this place is, atmospherically. */
    theTerritory: string;
    /** "WHAT DWELLS HERE" section — the kind of monster this territory produces. */
    whatDwellsHere: string;
    /** "THE HUNTER'S PURPOSE" section — why a hunter comes here at all. */
    huntersPurpose: string;
    /** Short closing line bridging the Lore tab into the Hunts tab. */
    transition: string;
  };
  /**
   * Territory Hub redesign: key into src/constants/territoryArt.ts for
   * this territory's hero image, same optional-lookup-with-fallback shape
   * as Monster.portraitAsset — a missing/unmapped key renders the
   * existing gradient-only header instead of crashing, so real artwork
   * can be dropped in later with zero code changes (see that file).
   */
  heroImageAsset?: string;
}
