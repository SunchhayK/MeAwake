import { describe, expect, it } from "vitest";
import type { QuestDTO } from "@/lib/api-types";
import {
  bowlAssetPath,
  calendarHeaderLabel,
  computeQuestCounts,
  computeSpeechBubblePlacement,
  formatClock,
  formatTimeUntilCycleReset,
  isDaylightTime,
  isDuckNearBowl,
  msUntilNextCycleReset,
  nextEvolutionTarget,
  questActionMeta,
  rectOverlapArea,
  type SpeechBubbleObstacle,
} from "@/components/diegetic-helpers";

function quest(overrides: Partial<QuestDTO>): QuestDTO {
  return {
    id: overrides.id ?? "q1",
    cycleDate: "2026-12-20",
    scope: "daily",
    questKey: "full_bowl",
    title: "Full Bowl",
    target: 2,
    progress: 0,
    expReward: 40,
    starsReward: 10,
    completedAt: null,
    ...overrides,
  };
}

describe("diegetic-helpers", () => {
  it("formats HH:MM in target timezone and falls back gracefully on invalid tz", () => {
    const sample = new Date("2026-12-20T05:58:00.000Z");
    expect(formatClock(sample, "America/Montreal")).toBe("00:58");
    expect(formatClock(sample, "Asia/Phnom_Penh")).toBe("12:58");
    expect(formatClock(sample, "Invalid/Zone")).toMatch(/^\d{2}:\d{2}$/);
  });

  it("maps viewer/partner feeding state to matching split bowl sprites", () => {
    expect(bowlAssetPath(false, false)).toBe("/assets/props/bowl-empty.png");
    expect(bowlAssetPath(true, false)).toBe("/assets/props/bowl-half.png");
    expect(bowlAssetPath(false, true)).toBe("/assets/props/bowl-half-right.png");
    expect(bowlAssetPath(true, true)).toBe("/assets/props/bowl-full.png");
  });

  it("computes ms and human labels until the next 4:00 AM rollover across timezones", () => {
    // 2026-12-29 02:30 EST in Montreal -> 1h 30m until 04:00 EST
    const montrealBefore = new Date("2026-12-29T07:30:00.000Z");
    expect(msUntilNextCycleReset(montrealBefore, "America/Montreal")).toBe(90 * 60_000);
    expect(formatTimeUntilCycleReset(montrealBefore, "America/Montreal")).toBe("in 1h 30m");

    // 2026-12-29 05:00 EST in Montreal -> 23h until next day's 04:00 EST
    const montrealAfter = new Date("2026-12-29T10:00:00.000Z");
    expect(msUntilNextCycleReset(montrealAfter, "America/Montreal")).toBe(23 * 60 * 60_000);
    expect(formatTimeUntilCycleReset(montrealAfter, "America/Montreal")).toBe("in 23h");

    // 2026-12-29 19:40 EST in Montreal -> 8h 20m until 04:00 EST
    const montrealEvening = new Date("2026-12-30T00:40:00.000Z");
    expect(formatTimeUntilCycleReset(montrealEvening, "America/Montreal")).toBe("in 8h 20m");

    // 2026-12-30 03:15 ICT (UTC+7) in Phnom Penh -> 45m until 04:00 ICT
    const phnomPenhBefore = new Date("2026-12-29T20:15:00.000Z");
    expect(msUntilNextCycleReset(phnomPenhBefore, "Asia/Phnom_Penh")).toBe(45 * 60_000);
    expect(formatTimeUntilCycleReset(phnomPenhBefore, "Asia/Phnom_Penh")).toBe("in 45m");

    // 2026-12-30 04:00 ICT exact boundary -> rolls to next day (24h)
    const phnomPenhExact = new Date("2026-12-29T21:00:00.000Z");
    expect(msUntilNextCycleReset(phnomPenhExact, "Asia/Phnom_Penh")).toBe(24 * 60 * 60_000);
    expect(formatTimeUntilCycleReset(phnomPenhExact, "Asia/Phnom_Penh")).toBe("in 24h");

    // Invalid timezone still resolves safely within (0, 24h]
    const fallbackMs = msUntilNextCycleReset(montrealBefore, "Invalid/Zone");
    expect(fallbackMs).toBeGreaterThan(0);
    expect(fallbackMs).toBeLessThanOrEqual(24 * 60 * 60_000);
    expect(formatTimeUntilCycleReset(montrealBefore, "Invalid/Zone")).toMatch(/^in \d+[hm]/);

    // DST spring-forward in Montreal (2026-03-08 01:00 EST -> 04:00 EDT is 2h wall elapsed)
    const dstBefore = new Date("2026-03-08T06:00:00.000Z");
    expect(msUntilNextCycleReset(dstBefore, "America/Montreal")).toBe(2 * 60 * 60_000);
    expect(formatTimeUntilCycleReset(dstBefore, "America/Montreal")).toBe("in 2h");
  });

  it("classifies daylight strictly for 06:00..18:59", () => {
    expect(isDaylightTime("05:59")).toBe(false);
    expect(isDaylightTime("06:00")).toBe(true);
    expect(isDaylightTime("18:59")).toBe(true);
    expect(isDaylightTime("19:00")).toBe(false);
  });

  it("counts daily vs total quests and sets allDailyDone accurately", () => {
    const list = [
      quest({ id: "1", scope: "daily", questKey: "full_bowl", completedAt: "2026-12-20T01:00:00Z" }),
      quest({ id: "2", scope: "daily", questKey: "drop_photo", completedAt: null }),
      quest({ id: "3", scope: "weekly", questKey: "weekly_moment", completedAt: null }),
    ];
    expect(computeQuestCounts(list)).toEqual({
      dailyDone: 1,
      dailyTotal: 2,
      allDailyDone: false,
      totalDone: 1,
      total: 3,
    });

    const allDone = [
      quest({ id: "1", scope: "daily", completedAt: "2026-12-20T01:00:00Z" }),
      quest({ id: "2", scope: "daily", completedAt: "2026-12-20T02:00:00Z" }),
      quest({ id: "3", scope: "weekly", questKey: "weekly_moment", completedAt: null }),
    ];
    expect(computeQuestCounts(allDone)).toEqual({
      dailyDone: 2,
      dailyTotal: 2,
      allDailyDone: true,
      totalDone: 2,
      total: 3,
    });
  });

  it("computes next evolution and radiant flair targets", () => {
    expect(nextEvolutionTarget("egg", 0, false)).toBe("Hatches into Duckling at Lv. 1");
    expect(nextEvolutionTarget("duckling", 2, false)).toBe("Next evolution: Young Duckling at Lv. 5");
    expect(nextEvolutionTarget("young", 5, false)).toBe("Next evolution: Teen Duck at Lv. 15");
    expect(nextEvolutionTarget("teen", 18, false)).toBe("Next evolution: Adult Duck at Lv. 30");
    expect(nextEvolutionTarget("adult", 35, false)).toBe("Next flair: Radiant Crown at Lv. 45");
    expect(nextEvolutionTarget("adult", 45, true)).toMatch(/Radiant Flair unlocked/);
  });

  it("maps quest shortcuts cleanly across egg, waiting, and active states", () => {
    expect(
      questActionMeta(quest({ questKey: "full_bowl" }), { isEgg: true, mineFed: false, petName: "Egg" }),
    ).toEqual({ target: "focusEgg", label: "Warm Egg 🔥", tone: "butter" });

    expect(
      questActionMeta(quest({ questKey: "full_bowl" }), { isEgg: false, mineFed: false, petName: "Mochi" }),
    ).toEqual({ target: "checkin", label: "Feed Bowl 🌾", tone: "butter" });

    expect(
      questActionMeta(quest({ questKey: "full_bowl" }), { isEgg: false, mineFed: true, petName: "Mochi" }),
    ).toBeNull();

    expect(
      questActionMeta(quest({ questKey: "drop_photo" }), { isEgg: false, mineFed: true, petName: "Mochi" })?.target,
    ).toBe("photo");
    expect(
      questActionMeta(quest({ questKey: "morning_note" }), { isEgg: false, mineFed: true, petName: "Mochi" })?.target,
    ).toBe("checkin");
    expect(
      questActionMeta(quest({ questKey: "weekly_moment", scope: "weekly" }), {
        isEgg: false,
        mineFed: true,
        petName: "Mochi",
      })?.target,
    ).toBe("moment");
    expect(
      questActionMeta(quest({ questKey: "pet_three_times" }), { isEgg: false, mineFed: true, petName: "Mochi" }),
    ).toEqual({ target: "focusDuck", label: "Pet Mochi 💛", tone: "cream" });
    expect(
      questActionMeta(quest({ questKey: "drop_photo", completedAt: "2026-12-20T01:00:00Z" }), {
        isEgg: false,
        mineFed: false,
        petName: "Mochi",
      }),
    ).toBeNull();
  });

  it("formats compact calendar countdown header labels", () => {
    expect(calendarHeaderLabel("reunion", 0)).toBe("🎉");
    expect(calendarHeaderLabel("final_24h", 0)).toBe("<1d");
    expect(calendarHeaderLabel("counting_down", 178)).toBe("178d");
  });

  it("hides bowl care pips only when duck stands closely at or eats from the 1F bowl", () => {
    expect(isDuckNearBowl("living", "idle", { x: 41.2, y: 86.2 })).toBe(true);
    expect(isDuckNearBowl("living", "walking", { x: 43.1, y: 83.0 })).toBe(true);
    expect(isDuckNearBowl("living", "eating", { x: 60.0, y: 85.0 })).toBe(true);
    expect(isDuckNearBowl("living", "walking", { x: 45.0, y: 84.5 })).toBe(false);
    expect(isDuckNearBowl("living", "idle", { x: 47.0, y: 82.0 })).toBe(false);
    expect(isDuckNearBowl("living", "idle", { x: 49.74, y: 84.23 })).toBe(false);
    expect(isDuckNearBowl("living", "napping", { x: 50.0, y: 79.6 })).toBe(false);
    expect(isDuckNearBowl("loft", "idle", { x: 40.0, y: 86.0 })).toBe(false);
    expect(isDuckNearBowl("garden", "swimming", { x: 35.0, y: 86.0 })).toBe(false);
    expect(isDuckNearBowl("courtyard", "idle", { x: 40.0, y: 86.0 })).toBe(false);
    expect(isDuckNearBowl("kitchen", "eating", { x: 40.0, y: 86.0 })).toBe(false);
    expect(isDuckNearBowl("observatory", "idle", { x: 40.0, y: 86.0 })).toBe(false);
  });

  it("places speech bubbles with zero overlap against 1F badges at 360px", () => {
    const badges: SpeechBubbleObstacle[] = [
      { id: "leftClock", rect: { left: 26, top: 490, right: 170, bottom: 509 }, isBadge: true },
      { id: "rightClock", rect: { left: 198, top: 490, right: 326, bottom: 509 }, isBadge: true },
      { id: "calendar", rect: { left: 185, top: 532, right: 231, bottom: 569 }, isBadge: true },
      { id: "envelope", rect: { left: 244, top: 583, right: 272, bottom: 611 }, isBadge: true },
    ];
    const duckCenterX = 179;
    const duckTopY = 591;
    const duckClearBottomY = 683;

    const placed = computeSpeechBubblePlacement({
      wrapW: 360,
      wrapH: 767,
      duckCenterX,
      duckTopY,
      duckClearBottomY,
      bubbleW: 198,
      bubbleH: 34,
      obstacles: badges,
    });

    const bubbleRect = {
      left: placed.left,
      top: placed.top,
      right: placed.left + 198,
      bottom: placed.top + 34,
    };
    for (const b of badges) {
      expect(rectOverlapArea(bubbleRect, b.rect)).toBe(0);
    }
    expect(placed.occludedBadgeIds).toEqual([]);
    const center = placed.left + 198 / 2;
    expect(center).toBeGreaterThanOrEqual(360 * 0.12 - 0.1);
    expect(center).toBeLessThanOrEqual(360 * 0.88 + 0.1);
  });

  it("reports occluded badges only when no zero-overlap spot exists", () => {
    const hugeWall: SpeechBubbleObstacle[] = [
      { id: "leftClock", rect: { left: 0, top: 0, right: 360, bottom: 200 }, isBadge: true },
    ];
    const placed = computeSpeechBubblePlacement({
      wrapW: 360,
      wrapH: 200,
      duckCenterX: 180,
      duckTopY: 120,
      duckClearBottomY: 180,
      bubbleW: 180,
      bubbleH: 40,
      obstacles: hugeWall,
    });
    expect(placed.occludedBadgeIds).toEqual(["leftClock"]);
  });
});
