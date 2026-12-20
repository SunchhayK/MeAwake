import { describe, expect, it } from "vitest";
import {
  MAX_FREEZE_TOKENS,
  countMissedDays,
  derivePetMood,
  evaluateDailyBowlAndStreak,
  getBowlState,
  getLocalCycleDate,
  type StreakState,
} from "@/lib/game/streak";
import { addDays, daysBetween, startOfWeek, zonedTimeToUtc } from "@/lib/game/time";

const MTL = "America/Toronto";
const HCM = "Asia/Ho_Chi_Minh";

const fresh: StreakState = { currentStreak: 0, longestStreak: 0, lastStreakCycle: null, freezeTokens: 0 };
const both = { you: true, partner: true };
const one = { you: true, partner: false };
const none = { you: false, partner: false };

describe("getLocalCycleDate", () => {
  it("rolls over at 4:00 AM local time, not midnight", () => {
    expect(getLocalCycleDate(new Date("2026-12-18T08:59:00Z"), MTL)).toBe("2026-12-17"); // 03:59 EST
    expect(getLocalCycleDate(new Date("2026-12-18T09:00:00Z"), MTL)).toBe("2026-12-18"); // 04:00 EST
  });

  it("counts a 1:30 AM check-in toward the previous day", () => {
    expect(getLocalCycleDate(new Date("2026-12-18T06:30:00Z"), MTL)).toBe("2026-12-17");
  });

  it("uses each partner's own timezone", () => {
    const instant = new Date("2026-12-18T20:00:00Z"); // 15:00 Montreal, 03:00 next day in HCM
    expect(getLocalCycleDate(instant, MTL)).toBe("2026-12-18");
    expect(getLocalCycleDate(instant, HCM)).toBe("2026-12-18");
    const later = new Date("2026-12-18T21:00:00Z"); // 04:00 in HCM on Dec 19
    expect(getLocalCycleDate(later, HCM)).toBe("2026-12-19");
  });

  it("handles DST transitions in Montreal", () => {
    // 2027-03-14: clocks jump 02:00 -> 03:00 EDT. 04:00 EDT is 08:00Z.
    expect(getLocalCycleDate(new Date("2027-03-14T07:59:00Z"), MTL)).toBe("2027-03-13");
    expect(getLocalCycleDate(new Date("2027-03-14T08:00:00Z"), MTL)).toBe("2027-03-14");
  });

  it("crosses month and year boundaries", () => {
    expect(getLocalCycleDate(new Date("2027-01-01T08:00:00Z"), MTL)).toBe("2026-12-31");
  });

  it("throws for unknown time zones", () => {
    expect(() => getLocalCycleDate(new Date(), "Mars/Olympus")).toThrow(RangeError);
  });
});

describe("time helpers", () => {
  it("adds days and diffs dates across leap years", () => {
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(daysBetween("2026-12-18", "2027-06-16")).toBe(180);
  });

  it("finds the Monday of a week", () => {
    expect(startOfWeek("2026-12-18")).toBe("2026-12-14"); // Friday
    expect(startOfWeek("2026-12-20")).toBe("2026-12-14"); // Sunday
    expect(startOfWeek("2026-12-14")).toBe("2026-12-14");
  });

  it("converts a zoned midnight to UTC", () => {
    expect(zonedTimeToUtc("2026-12-18", MTL).toISOString()).toBe("2026-12-18T05:00:00.000Z");
    expect(zonedTimeToUtc("2027-06-16", MTL).toISOString()).toBe("2027-06-16T04:00:00.000Z");
    expect(zonedTimeToUtc("2026-12-18", HCM).toISOString()).toBe("2026-12-17T17:00:00.000Z");
  });
});

describe("bowl and mood", () => {
  it("maps fed partners to bowl fill", () => {
    expect(getBowlState(0)).toBe("empty");
    expect(getBowlState(1)).toBe("half");
    expect(getBowlState(2)).toBe("full");
  });

  it("derives mood from bowl and missed days", () => {
    expect(derivePetMood("full", 10)).toBe("thriving");
    expect(derivePetMood("half", 10)).toBe("waiting");
    expect(derivePetMood("empty", 0)).toBe("waiting");
    expect(derivePetMood("empty", 1)).toBe("sleepy");
    expect(derivePetMood("empty", 2)).toBe("sleepy");
    expect(derivePetMood("empty", 3)).toBe("hibernating");
  });

  it("counts only fully missed cycles", () => {
    expect(countMissedDays(null, "2026-12-18")).toBe(0);
    expect(countMissedDays("2026-12-18", "2026-12-18")).toBe(0);
    expect(countMissedDays("2026-12-17", "2026-12-18")).toBe(0);
    expect(countMissedDays("2026-12-15", "2026-12-18")).toBe(2);
  });
});

describe("evaluateDailyBowlAndStreak", () => {
  it("starts a streak on the first full bowl", () => {
    const r = evaluateDailyBowlAndStreak({ cycleDate: "2026-12-18", fed: both, state: fresh });
    expect(r.bowl).toBe("full");
    expect(r.mood).toBe("thriving");
    expect(r.streakIncremented).toBe(true);
    expect(r.state).toEqual({ currentStreak: 1, longestStreak: 1, lastStreakCycle: "2026-12-18", freezeTokens: 0 });
  });

  it("does not move the streak on a half bowl", () => {
    const r = evaluateDailyBowlAndStreak({ cycleDate: "2026-12-18", fed: one, state: fresh });
    expect(r.bowl).toBe("half");
    expect(r.mood).toBe("waiting");
    expect(r.streakIncremented).toBe(false);
    expect(r.state).toEqual(fresh);
  });

  it("is idempotent within the same cycle", () => {
    const first = evaluateDailyBowlAndStreak({ cycleDate: "2026-12-18", fed: both, state: fresh });
    const again = evaluateDailyBowlAndStreak({ cycleDate: "2026-12-18", fed: both, state: first.state });
    expect(again.streakIncremented).toBe(false);
    expect(again.state).toEqual(first.state);
  });

  it("ignores cycles older than the last streak day (partner behind in time)", () => {
    const state: StreakState = { currentStreak: 5, longestStreak: 5, lastStreakCycle: "2026-12-19", freezeTokens: 0 };
    const r = evaluateDailyBowlAndStreak({ cycleDate: "2026-12-18", fed: both, state });
    expect(r.state).toEqual(state);
    expect(r.streakBroken).toBe(false);
  });

  it("increments on consecutive days", () => {
    const state: StreakState = { currentStreak: 3, longestStreak: 3, lastStreakCycle: "2026-12-17", freezeTokens: 0 };
    const r = evaluateDailyBowlAndStreak({ cycleDate: "2026-12-18", fed: both, state });
    expect(r.state.currentStreak).toBe(4);
    expect(r.state.longestStreak).toBe(4);
  });

  it("restarts at 1 after a gap with no freezes, keeping the longest streak", () => {
    const state: StreakState = { currentStreak: 9, longestStreak: 12, lastStreakCycle: "2026-12-15", freezeTokens: 0 };
    const r = evaluateDailyBowlAndStreak({ cycleDate: "2026-12-18", fed: both, state });
    expect(r.streakBroken).toBe(true);
    expect(r.state).toMatchObject({ currentStreak: 1, longestStreak: 12, lastStreakCycle: "2026-12-18" });
  });

  it("spends Cozy Blankets to bridge missed days", () => {
    const state: StreakState = { currentStreak: 20, longestStreak: 20, lastStreakCycle: "2026-12-15", freezeTokens: 2 };
    const r = evaluateDailyBowlAndStreak({ cycleDate: "2026-12-18", fed: both, state });
    expect(r.freezesUsed).toBe(2);
    expect(r.streakBroken).toBe(false);
    expect(r.state).toMatchObject({ currentStreak: 21, freezeTokens: 0 });
  });

  it("breaks the streak when missed days exceed stored blankets", () => {
    const state: StreakState = { currentStreak: 20, longestStreak: 20, lastStreakCycle: "2026-12-14", freezeTokens: 2 };
    const r = evaluateDailyBowlAndStreak({ cycleDate: "2026-12-18", fed: both, state });
    expect(r.freezesUsed).toBe(0);
    expect(r.streakBroken).toBe(true);
    expect(r.state).toMatchObject({ currentStreak: 1, freezeTokens: 2 });
  });

  it("resets the streak to 0 on an unfed day once the gap is uncoverable", () => {
    const state: StreakState = { currentStreak: 6, longestStreak: 6, lastStreakCycle: "2026-12-15", freezeTokens: 1 };
    const r = evaluateDailyBowlAndStreak({
      cycleDate: "2026-12-18",
      fed: none,
      state,
      lastFedCycleDate: "2026-12-15",
    });
    expect(r.streakBroken).toBe(true);
    expect(r.state.currentStreak).toBe(0);
    expect(r.state.freezeTokens).toBe(1);
    expect(r.mood).toBe("sleepy");
  });

  it("keeps the streak alive on an unfed day while blankets still cover it", () => {
    const state: StreakState = { currentStreak: 6, longestStreak: 6, lastStreakCycle: "2026-12-16", freezeTokens: 1 };
    const r = evaluateDailyBowlAndStreak({ cycleDate: "2026-12-18", fed: none, state, lastFedCycleDate: "2026-12-16" });
    expect(r.streakBroken).toBe(false);
    expect(r.state).toEqual(state);
  });

  it("earns a blanket every 14-day streak, capped at 2", () => {
    const at13: StreakState = { currentStreak: 13, longestStreak: 13, lastStreakCycle: "2026-12-17", freezeTokens: 0 };
    const r14 = evaluateDailyBowlAndStreak({ cycleDate: "2026-12-18", fed: both, state: at13 });
    expect(r14.freezeEarned).toBe(true);
    expect(r14.state).toMatchObject({ currentStreak: 14, freezeTokens: 1 });

    const at27: StreakState = { currentStreak: 27, longestStreak: 27, lastStreakCycle: "2026-12-17", freezeTokens: 2 };
    const r28 = evaluateDailyBowlAndStreak({ cycleDate: "2026-12-18", fed: both, state: at27 });
    expect(r28.freezeEarned).toBe(false);
    expect(r28.state.freezeTokens).toBe(MAX_FREEZE_TOKENS);
  });

  it("does not earn a blanket on non-multiples of 14", () => {
    const at14: StreakState = { currentStreak: 14, longestStreak: 14, lastStreakCycle: "2026-12-17", freezeTokens: 1 };
    const r = evaluateDailyBowlAndStreak({ cycleDate: "2026-12-18", fed: both, state: at14 });
    expect(r.freezeEarned).toBe(false);
    expect(r.state.freezeTokens).toBe(1);
  });

  it("hibernates after 3+ missed days and wakes on the next feed", () => {
    const sleeping = evaluateDailyBowlAndStreak({
      cycleDate: "2026-12-18",
      fed: none,
      state: fresh,
      lastFedCycleDate: "2026-12-14",
    });
    expect(sleeping.missedDays).toBe(3);
    expect(sleeping.mood).toBe("hibernating");

    const woken = evaluateDailyBowlAndStreak({
      cycleDate: "2026-12-18",
      fed: one,
      state: fresh,
      lastFedCycleDate: "2026-12-14",
    });
    expect(woken.mood).toBe("waiting");
    expect(woken.missedDays).toBe(0);
  });

  it("simulates a run of days end to end", () => {
    let state = fresh;
    let date = "2026-12-01";
    for (let i = 0; i < 14; i += 1) {
      state = evaluateDailyBowlAndStreak({ cycleDate: date, fed: both, state }).state;
      date = addDays(date, 1);
    }
    expect(state).toMatchObject({ currentStreak: 14, longestStreak: 14, freezeTokens: 1 });

    // Skip one day, then feed: the blanket covers the gap.
    date = addDays(date, 1);
    const r = evaluateDailyBowlAndStreak({ cycleDate: date, fed: both, state });
    expect(r.freezesUsed).toBe(1);
    expect(r.state).toMatchObject({ currentStreak: 15, freezeTokens: 0 });
  });
});
