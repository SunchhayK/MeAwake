/** Pet leveling, evolution stages, and per-activity EXP/Star rewards. */

export const PET_STAGES = ["egg", "duckling", "young", "teen", "adult"] as const;
export type PetStage = (typeof PET_STAGES)[number];

export const ACTIVITY_TYPES = ["checkin", "photo", "prompt", "moment", "pet"] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

/** Companion interactions layered on top of core daily check-in activities. */
export const BONUS_ACTIVITY_TYPES = ["treat", "feast", "gift"] as const;
export type BonusActivityType = (typeof BONUS_ACTIVITY_TYPES)[number];

/** Minimum level for each stage. The egg is Lv. 0 until both people warm it. */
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
 * How many times per person per cycle each activity type grants EXP and Stars.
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

export const BONUS_DAILY_CAPS: Readonly<Record<BonusActivityType, number>> = {
  treat: 3,
  feast: 1,
  gift: 2,
};

export const BONUS_ACTIVITY_REWARDS: Readonly<
  Record<BonusActivityType, { exp: number; stars: number }>
> = {
  treat: { exp: 10, stars: 3 },
  feast: { exp: 35, stars: 12 },
  gift: { exp: 15, stars: 5 },
};

/** Extra reward when a pet receives its favorite pantry treat. */
export const FAVORITE_TREAT_BONUS = { exp: 5, stars: 2 } as const;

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

/** Both people warmed the egg: it hatches into a Lv. 1 duckling. */
export function hatchEgg(): PetProgress {
  return { level: 1, exp: 0, stage: "duckling" };
}

/**
 * Reward for one core activity given how many rewarded activities of that type
 * the person already logged this cycle.
 */
export function getActivityReward(
  type: ActivityType,
  alreadyRewardedToday: number,
): { exp: number; stars: number; capped: boolean } {
  if (alreadyRewardedToday >= DAILY_EXP_CAPS[type]) return { exp: 0, stars: 0, capped: true };
  return { ...ACTIVITY_REWARDS[type], capped: false };
}

/**
 * Reward for a bonus treat, co-op feast, or surprise gift. Favorite treats earn
 * a small extra EXP and Star boost when under the daily cap.
 */
export function getBonusReward(
  type: BonusActivityType,
  alreadyRewardedToday: number,
  options: { favoriteTreat?: boolean } = {},
): { exp: number; stars: number; capped: boolean } {
  if (alreadyRewardedToday >= BONUS_DAILY_CAPS[type]) {
    return { exp: 0, stars: 0, capped: true };
  }
  const base = BONUS_ACTIVITY_REWARDS[type];
  if (type === "treat" && options.favoriteTreat) {
    return {
      exp: base.exp + FAVORITE_TREAT_BONUS.exp,
      stars: base.stars + FAVORITE_TREAT_BONUS.stars,
      capped: false,
    };
  }
  return { ...base, capped: false };
}

/** Bar fill for `Lv. 12 • 140 / 245 EXP` style displays, 0..1. */
export function expBarFraction(level: number, exp: number): number {
  if (level >= MAX_LEVEL) return 1;
  return Math.min(1, Math.max(0, exp / xpForLevel(level)));
}
