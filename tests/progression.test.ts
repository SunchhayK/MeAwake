import { describe, expect, it } from "vitest";
import {
  ACTIVITY_REWARDS,
  BONUS_ACTIVITY_REWARDS,
  BONUS_ACTIVITY_TYPES,
  BONUS_DAILY_CAPS,
  DAILY_EXP_CAPS,
  FAVORITE_TREAT_BONUS,
  LEVEL_UP_STAR_BONUS,
  MAX_LEVEL,
  applyExpGain,
  expBarFraction,
  getActivityReward,
  getBonusReward,
  hasRadiantFlair,
  hatchEgg,
  stageForLevel,
  xpForLevel,
} from "@/lib/game/progression";

describe("xpForLevel", () => {
  it("follows 80 + (level - 1) * 15", () => {
    expect(xpForLevel(1)).toBe(80);
    expect(xpForLevel(2)).toBe(95);
    expect(xpForLevel(12)).toBe(245);
    expect(xpForLevel(30)).toBe(515);
  });

  it("never drops below the base for level 0 or negatives", () => {
    expect(xpForLevel(0)).toBe(80);
    expect(xpForLevel(-5)).toBe(80);
  });
});

describe("stageForLevel", () => {
  it("keeps an unhatched pet as an egg at any level", () => {
    expect(stageForLevel(0, false)).toBe("egg");
    expect(stageForLevel(20, false)).toBe("egg");
    expect(stageForLevel(0, true)).toBe("egg");
  });

  it.each([
    [1, "duckling"],
    [4, "duckling"],
    [5, "young"],
    [14, "young"],
    [15, "teen"],
    [29, "teen"],
    [30, "adult"],
    [60, "adult"],
  ] as const)("level %i is %s", (level, stage) => {
    expect(stageForLevel(level, true)).toBe(stage);
  });

  it("adds radiant flair from Lv. 45", () => {
    expect(hasRadiantFlair(44)).toBe(false);
    expect(hasRadiantFlair(45)).toBe(true);
  });
});

describe("applyExpGain", () => {
  it("banks EXP without leveling below the threshold", () => {
    const r = applyExpGain({ level: 1, exp: 10, stage: "duckling" }, 20);
    expect(r).toMatchObject({ level: 1, exp: 30, levelsGained: 0, evolved: false, expToNext: 50 });
  });

  it("levels up exactly at the threshold and carries the remainder", () => {
    const r = applyExpGain({ level: 1, exp: 60, stage: "duckling" }, 30);
    expect(r).toMatchObject({ level: 2, exp: 10, levelsGained: 1, bonusStars: LEVEL_UP_STAR_BONUS });
  });

  it("rolls over multiple levels in one gain", () => {
    // Lv1->2 costs 80, Lv2->3 costs 95: 180 EXP lands on Lv3 with 5 left.
    const r = applyExpGain({ level: 1, exp: 0, stage: "duckling" }, 180);
    expect(r).toMatchObject({ level: 3, exp: 5, levelsGained: 2, bonusStars: 2 * LEVEL_UP_STAR_BONUS });
  });

  it("flags evolution when crossing a stage boundary", () => {
    const r = applyExpGain({ level: 4, exp: xpForLevel(4) - 1, stage: "duckling" }, 1);
    expect(r).toMatchObject({ level: 5, exp: 0, stage: "young", previousStage: "duckling", evolved: true });
  });

  it("does not flag evolution for a level-up inside a stage", () => {
    const r = applyExpGain({ level: 5, exp: 0, stage: "young" }, xpForLevel(5));
    expect(r.level).toBe(6);
    expect(r.evolved).toBe(false);
  });

  it("evolves into adult at Lv. 30", () => {
    const r = applyExpGain({ level: 29, exp: 0, stage: "teen" }, xpForLevel(29));
    expect(r.stage).toBe("adult");
    expect(r.evolved).toBe(true);
  });

  it("ignores EXP while the pet is still an egg", () => {
    const r = applyExpGain({ level: 0, exp: 0, stage: "egg" }, 500);
    expect(r).toMatchObject({ level: 0, exp: 0, stage: "egg", expApplied: 0, levelsGained: 0 });
  });

  it("ignores zero, negative, and non-finite gains", () => {
    const state = { level: 3, exp: 40, stage: "duckling" } as const;
    for (const delta of [0, -50, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(applyExpGain(state, delta)).toMatchObject({ level: 3, exp: 40, expApplied: 0 });
    }
  });

  it("caps at MAX_LEVEL", () => {
    const r = applyExpGain({ level: MAX_LEVEL - 1, exp: 0, stage: "adult" }, 1_000_000);
    expect(r.level).toBe(MAX_LEVEL);
    expect(r.exp).toBe(0);
    expect(r.expToNext).toBe(0);
  });

  it("does not mutate the input", () => {
    const state = { level: 1, exp: 0, stage: "duckling" as const };
    applyExpGain(state, 500);
    expect(state).toEqual({ level: 1, exp: 0, stage: "duckling" });
  });
});

describe("hatchEgg", () => {
  it("produces a Lv. 1 duckling", () => {
    expect(hatchEgg()).toEqual({ level: 1, exp: 0, stage: "duckling" });
  });
});

describe("daily caps and rewards", () => {
  it("defines the agreed per-day caps", () => {
    expect(DAILY_EXP_CAPS).toEqual({ checkin: 2, photo: 2, prompt: 1, moment: 2, pet: 1 });
  });

  it("pays the base reward until the cap, then nothing", () => {
    expect(getActivityReward("checkin", 0)).toEqual({ ...ACTIVITY_REWARDS.checkin, capped: false });
    expect(getActivityReward("checkin", 1)).toEqual({ ...ACTIVITY_REWARDS.checkin, capped: false });
    expect(getActivityReward("checkin", 2)).toEqual({ exp: 0, stars: 0, capped: true });
    expect(getActivityReward("prompt", 1).capped).toBe(true);
  });

  it("matches the plan's EXP values", () => {
    expect(ACTIVITY_REWARDS.checkin.exp).toBe(20);
    expect(ACTIVITY_REWARDS.photo.exp).toBe(30);
    expect(ACTIVITY_REWARDS.prompt.exp).toBe(25);
    expect(ACTIVITY_REWARDS.moment.exp).toBe(50);
  });

  it("supports bonus treat, feast, and gift rewards with caps and favorite boost", () => {
    expect(BONUS_ACTIVITY_TYPES).toEqual(["treat", "feast", "gift"]);
    expect(BONUS_DAILY_CAPS).toEqual({ treat: 3, feast: 1, gift: 2 });

    expect(getBonusReward("treat", 0)).toEqual({ ...BONUS_ACTIVITY_REWARDS.treat, capped: false });
    expect(getBonusReward("treat", 1, { favoriteTreat: true })).toEqual({
      exp: BONUS_ACTIVITY_REWARDS.treat.exp + FAVORITE_TREAT_BONUS.exp,
      stars: BONUS_ACTIVITY_REWARDS.treat.stars + FAVORITE_TREAT_BONUS.stars,
      capped: false,
    });
    expect(getBonusReward("treat", 3)).toEqual({ exp: 0, stars: 0, capped: true });

    expect(getBonusReward("feast", 0)).toEqual({ ...BONUS_ACTIVITY_REWARDS.feast, capped: false });
    expect(getBonusReward("feast", 1).capped).toBe(true);

    expect(getBonusReward("gift", 0)).toEqual({ ...BONUS_ACTIVITY_REWARDS.gift, capped: false });
    expect(getBonusReward("gift", 2).capped).toBe(true);
  });
});

describe("expBarFraction", () => {
  it("returns a 0..1 fill", () => {
    expect(expBarFraction(1, 40)).toBe(0.5);
    expect(expBarFraction(1, 0)).toBe(0);
    expect(expBarFraction(MAX_LEVEL, 0)).toBe(1);
  });
});
