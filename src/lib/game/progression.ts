/** Pet leveling, evolution stages, and per-activity EXP/Star rewards. */

export const PET_STAGES = ["egg", "duckling", "young", "teen", "adult"] as const;
export type PetStage = (typeof PET_STAGES)[number];

export const ACTIVITY_TYPES = ["checkin", "photo", "prompt", "moment", "pet"] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

/** Minimum level for each stage. The egg is Lv. 0 until both partners warm it. */
export const STAGE_UNLOCK_LEVELS: Readonly<Record<PetStage, number>> = {
  egg: 0,
  duckling: 1,
  young: 5,
  teen: 15,
  adult: 30,
};

/** Past this level the adult duck wears the golden crown and sparkles. */
export const RADIANT_FLAIR_LEVEL = 45;

/** Hard ceiling so the EXP bar never overflows in UI. */
export const MAX_LEVEL = 99;

/** Bonus Stars awarded for every level gained. */
export const LEVEL_UP_STAR_BONUS = 10;

/**
 * How many times per partner per cycle each activity type grants EXP and Stars.
 * Extra notes and photos still save to Memories, they just earn nothing.
 */
export const DAILY_EXP_CAPS: Readonly<Record<ActivityType, number>> = {
  checkin: 2,
  photo: 2,
  prompt: 1,
  moment: 2,
  pet: 1,
};

export const ACTIVITY_REWARDS: Readonly<Record<ActivityType, { exp: number; stars: number }>> = {
  checkin: { exp: 20, stars: 5 },
  photo: { exp: 30, stars: 8 },
  prompt: { exp: 25, stars: 6 },
  moment: { exp: 50, stars: 15 },
  pet: { exp: 5, stars: 1 },
};

/** EXP needed to go from `level` to `level + 1`. */
export function xpForLevel(level: number): number {
  return 80 + Math.max(0, level - 1) * 15;
}

export function stageForLevel(level: number, hatched: boolean): PetStage {
  if (!hatched || level < STAGE_UNLOCK_LEVELS.duckling) return "egg";
  if (level >= STAGE_UNLOCK_LEVELS.adult) return "adult";
  if (level >= STAGE_UNLOCK_LEVELS.teen) return "teen";
  if (level >= STAGE_UNLOCK_LEVELS.young) return "young";
  return "duckling";
}

export function hasRadiantFlair(level: number): boolean {
  return level >= RADIANT_FLAIR_LEVEL;
}

export interface PetProgress {
  level: number;
  exp: number;
  stage: PetStage;
}

export interface ExpGainResult extends PetProgress {
  previousLevel: number;
  previousStage: PetStage;
  levelsGained: number;
  /** True when the gain crossed into a new life stage (triggers evolution replay). */
  evolved: boolean;
  /** EXP actually banked. Zero while the pet is still an egg. */
  expApplied: number;
  bonusStars: number;
  /** EXP still needed for the next level (0 at MAX_LEVEL). */
  expToNext: number;
}

/**
 * Adds EXP and rolls over as many level-ups as it covers.
 * EXP never goes negative and the egg does not bank EXP before it hatches.
 */
export function applyExpGain(state: PetProgress, expDelta: number): ExpGainResult {
  const hatched = state.stage !== "egg" && state.level >= 1;
  const previousStage = stageForLevel(state.level, hatched);
  const base = {
    previousLevel: state.level,
    previousStage,
  };

  if (!hatched || !Number.isFinite(expDelta) || expDelta <= 0) {
    return {
      ...base,
      level: state.level,
      exp: Math.max(0, state.exp),
      stage: previousStage,
      levelsGained: 0,
      evolved: false,
      expApplied: 0,
      bonusStars: 0,
      expToNext: expToNextLevel(state.level, Math.max(0, state.exp)),
    };
  }

  const gain = Math.floor(expDelta);
  let level = state.level;
  let exp = Math.max(0, state.exp) + gain;

  while (level < MAX_LEVEL && exp >= xpForLevel(level)) {
    exp -= xpForLevel(level);
    level += 1;
  }
  if (level >= MAX_LEVEL) {
    level = MAX_LEVEL;
    exp = 0;
  }

  const stage = stageForLevel(level, true);
  const levelsGained = level - state.level;
  return {
    ...base,
    level,
    exp,
    stage,
    levelsGained,
    evolved: stage !== previousStage,
    expApplied: gain,
    bonusStars: levelsGained * LEVEL_UP_STAR_BONUS,
    expToNext: expToNextLevel(level, exp),
  };
}

export function expToNextLevel(level: number, exp: number): number {
  if (level >= MAX_LEVEL) return 0;
  return Math.max(0, xpForLevel(level) - exp);
}

/** Both partners warmed the egg: it hatches into a Lv. 1 duckling. */
export function hatchEgg(): PetProgress {
  return { level: 1, exp: 0, stage: "duckling" };
}

/**
 * Reward for one activity given how many rewarded activities of that type the
 * partner already logged this cycle.
 */
export function getActivityReward(
  type: ActivityType,
  alreadyRewardedToday: number,
): { exp: number; stars: number; capped: boolean } {
  if (alreadyRewardedToday >= DAILY_EXP_CAPS[type]) return { exp: 0, stars: 0, capped: true };
  return { ...ACTIVITY_REWARDS[type], capped: false };
}

/** Bar fill for `Lv. 12 • 140 / 245 EXP` style displays, 0..1. */
export function expBarFraction(level: number, exp: number): number {
  if (level >= MAX_LEVEL) return 1;
  return Math.min(1, Math.max(0, exp / xpForLevel(level)));
}
