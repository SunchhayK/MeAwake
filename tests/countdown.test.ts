import { describe, expect, it } from "vitest";
import {
  CHAPTER_TYPES,
  DUCK_DIALOGUE,
  EVERGREEN_DIALOGUE,
  EVERGREEN_SOUVENIR_SCHEDULE,
  SOUVENIR_SCHEDULE,
  getChapterState,
  getCountdownState,
  getDuckDialogue,
  getEvergreenDialogue,
  phaseForDaysLeft,
} from "@/lib/game/countdown";

const DAY = 24 * 60 * 60 * 1000;
const start = new Date("2026-12-18T05:00:00Z");
const end = new Date(start.getTime() + 180 * DAY);
const at = (daysLeft: number, extraMs = 0) => new Date(end.getTime() - daysLeft * DAY + extraMs);

describe("getCountdownState", () => {
  it("reports the start of the trip", () => {
    const s = getCountdownState(start, start, end);
    expect(s).toMatchObject({
      phase: "settling_in",
      daysLeft: 180,
      totalDays: 180,
      tripDay: 1,
      daysElapsed: 0,
      progressPct: 0,
      souvenirsUnlocked: [],
      halfwayReached: false,
    });
    expect(s.props).toEqual([]);
  });

  it.each([
    [180, "settling_in"],
    [121, "settling_in"],
    [120, "mid_trip"],
    [61, "mid_trip"],
    [60, "counting_down"],
    [15, "counting_down"],
    [14, "final_stretch"],
    [2, "final_stretch"],
  ] as const)("%i days left is %s", (daysLeft, phase) => {
    expect(getCountdownState(at(daysLeft), start, end).phase).toBe(phase);
  });

  it("enters the final 24 hours with a boarding pass and suitcase", () => {
    const s = getCountdownState(at(1), start, end);
    expect(s.phase).toBe("final_24h");
    expect(s.daysLeft).toBe(1);
    expect(s.props).toEqual(expect.arrayContaining(["boarding_pass", "suitcase", "wall_calendar"]));
  });

  it("rounds partial days up", () => {
    const s = getCountdownState(at(2, 1), start, end); // 1ms past "2 days left"
    expect(s.daysLeft).toBe(2);
    expect(s.phase).toBe("final_stretch");
  });

  it("shows the suitcase only within 14 days", () => {
    expect(getCountdownState(at(15), start, end).props).not.toContain("suitcase");
    expect(getCountdownState(at(14), start, end).props).toContain("suitcase");
  });

  it("shows the wall calendar from 60 days left", () => {
    expect(getCountdownState(at(61), start, end).props).not.toContain("wall_calendar");
    expect(getCountdownState(at(60), start, end).props).toContain("wall_calendar");
  });

  it("celebrates the reunion at and after the return time", () => {
    for (const now of [end, new Date(end.getTime() + 5 * DAY)]) {
      const s = getCountdownState(now, start, end);
      expect(s).toMatchObject({ phase: "reunion", daysLeft: 0, msLeft: 0, progressPct: 100, tripDay: 180 });
      expect(s.props).toEqual(["confetti"]);
    }
  });

  it("clamps before the trip starts", () => {
    const s = getCountdownState(new Date(start.getTime() - 3 * DAY), start, end);
    expect(s).toMatchObject({ progressPct: 0, tripDay: 1, daysElapsed: 0, daysLeft: 183 });
  });

  it("tracks progress and souvenirs every 30 days using catalog keys", () => {
    expect(SOUVENIR_SCHEDULE.map((s) => s.itemKey)).toEqual([
      "souvenir_bagel",
      "souvenir_maple_leaf",
      "souvenir_golden_duck",
      "souvenir_metro_ticket",
      "souvenir_mini_poutine",
      "souvenir_snow_globe",
    ]);

    const day30 = new Date(start.getTime() + 30 * DAY);
    expect(getCountdownState(day30, start, end)).toMatchObject({
      tripDay: 31,
      progressPct: 16.7,
      souvenirsUnlocked: ["souvenir_bagel"],
    });
    const day90 = new Date(start.getTime() + 90 * DAY);
    expect(getCountdownState(day90, start, end).souvenirsUnlocked).toContain("souvenir_golden_duck");
    const day120 = new Date(start.getTime() + 120 * DAY);
    expect(getCountdownState(day120, start, end).souvenirsUnlocked).toContain("souvenir_metro_ticket");
    const day150 = new Date(start.getTime() + 150 * DAY);
    expect(getCountdownState(day150, start, end).souvenirsUnlocked).toHaveLength(5);
    const day180 = new Date(start.getTime() + 180 * DAY);
    expect(getCountdownState(day180, start, end).souvenirsUnlocked).toContain("souvenir_snow_globe");
  });

  it("hangs the halfway banner for a week from day 90", () => {
    const day89 = getCountdownState(new Date(start.getTime() + 89 * DAY), start, end);
    const day90 = getCountdownState(new Date(start.getTime() + 90 * DAY), start, end);
    const day97 = getCountdownState(new Date(start.getTime() + 97 * DAY), start, end);
    expect(day89.halfwayReached).toBe(false);
    expect(day90.halfwayReached).toBe(true);
    expect(day90.progressPct).toBe(50);
    expect(day90.props).toContain("halfway_banner");
    expect(day97.props).not.toContain("halfway_banner");
    expect(day97.halfwayReached).toBe(true);
  });

  it("places halfway at 50% of a 365-day chapter instead of capping at day 90", () => {
    const yearEnd = new Date(start.getTime() + 365 * DAY);
    const day90 = getCountdownState(new Date(start.getTime() + 90 * DAY), start, yearEnd);
    const day181 = getCountdownState(new Date(start.getTime() + 181 * DAY), start, yearEnd);
    const day182 = getCountdownState(new Date(start.getTime() + 182 * DAY), start, yearEnd);
    expect(day90.halfwayReached).toBe(false);
    expect(day90.props).not.toContain("halfway_banner");
    expect(day181.halfwayReached).toBe(false);
    expect(day182.halfwayReached).toBe(true);
    expect(day182.props).toContain("halfway_banner");
  });

  it("accepts ISO strings", () => {
    const s = getCountdownState(start, start.toISOString(), end.toISOString());
    expect(s.daysLeft).toBe(180);
  });

  it("rejects invalid windows", () => {
    expect(() => getCountdownState(start, end, start)).toThrow(RangeError);
    expect(() => getCountdownState(start, "not-a-date", end)).toThrow(RangeError);
  });
});

describe("getChapterState", () => {
  it("lists all four chapter types", () => {
    expect(CHAPTER_TYPES).toEqual(["countdown", "open_ended", "living_together", "next_trip"]);
  });

  it("handles timed countdown and next_trip chapters with end dates", () => {
    const countdown = getChapterState({
      now: at(10),
      chapterType: "countdown",
      title: "Spring Reunion",
      startDate: start,
      endDate: end,
      dialogueSeed: 0,
    });
    expect(countdown).toMatchObject({
      chapterType: "countdown",
      title: "Spring Reunion",
      hasEndDate: true,
      isEvergreen: false,
      phase: "final_stretch",
      daysLeft: 10,
      nextMilestoneDay: 180,
    });
    expect(countdown.props).toContain("suitcase");

    const nextTrip = getChapterState({
      now: at(1),
      chapterType: "next_trip",
      title: "Autumn Visit",
      startDate: start,
      endDate: end,
    });
    expect(nextTrip).toMatchObject({
      chapterType: "next_trip",
      isEvergreen: false,
      phase: "final_24h",
      daysLeft: 1,
    });
    expect(nextTrip.props).toEqual(expect.arrayContaining(["boarding_pass", "suitcase"]));
  });

  it("runs open_ended and living_together chapters without dead-ending at Day 0", () => {
    expect(EVERGREEN_SOUVENIR_SCHEDULE.map((s) => s.day)).toEqual([30, 60, 90, 120, 150, 180, 365]);

    const day400 = new Date(start.getTime() + 400 * DAY);
    const openEnded = getChapterState({
      now: day400,
      chapterType: "open_ended",
      title: "Our Cozy Streak",
      startDate: start,
      dialogueSeed: 1,
    });
    expect(openEnded).toMatchObject({
      chapterType: "open_ended",
      hasEndDate: false,
      isEvergreen: true,
      phase: "evergreen",
      daysLeft: null,
      msLeft: null,
      totalDays: null,
      daysElapsed: 400,
      tripDay: 401,
      progressPct: 100,
      nextMilestoneDay: null,
      dialogue: getEvergreenDialogue("open_ended", 1),
    });
    expect(openEnded.souvenirsUnlocked).toHaveLength(7);
    expect(openEnded.props).not.toContain("confetti");

    const day45 = new Date(start.getTime() + 45 * DAY);
    const living = getChapterState({
      now: day45,
      chapterType: "living_together",
      title: "Home Base",
      startDate: start,
      endDate: end, // Ignored for evergreen modes.
      dialogueSeed: 0,
    });
    expect(living).toMatchObject({
      isEvergreen: true,
      phase: "evergreen",
      daysLeft: null,
      daysElapsed: 45,
      tripDay: 46,
      progressPct: 50,
      nextMilestoneDay: 60,
      souvenirsUnlocked: ["souvenir_bagel"],
      dialogue: getEvergreenDialogue("living_together", 0),
    });
  });

  it("gracefully runs next_trip without an endDate as evergreen and never emits halfway_banner", () => {
    const state = getChapterState({
      now: new Date(start.getTime() + 90 * DAY),
      chapterType: "next_trip",
      title: "Next Adventure TBD",
      startDate: start,
      endDate: null,
    });
    expect(state.isEvergreen).toBe(true);
    expect(state.phase).toBe("evergreen");
    expect(state.halfwayReached).toBe(false);
    expect(state.props).not.toContain("halfway_banner");
    expect(state.nextMilestoneDay).toBe(120);
  });
});

describe("duck dialogue", () => {
  it("rotates through the phase's lines and wraps", () => {
    const lines = DUCK_DIALOGUE.final_stretch;
    expect(getDuckDialogue("final_stretch", 0)).toBe(lines[0]);
    expect(getDuckDialogue("final_stretch", 1)).toBe(lines[1]);
    expect(getDuckDialogue("final_stretch", lines.length)).toBe(lines[0]);
    expect(getDuckDialogue("final_stretch", -1)).toBe(lines[lines.length - 1]);
  });

  it("has universal cozy lines with no Montreal hardcoding", () => {
    for (const lines of Object.values(DUCK_DIALOGUE)) {
      expect(lines.length).toBeGreaterThan(0);
      for (const line of lines) expect(line).not.toMatch(/montreal/i);
    }
    for (const lines of Object.values(EVERGREEN_DIALOGUE)) {
      expect(lines.length).toBeGreaterThan(0);
      for (const line of lines) expect(line).not.toMatch(/montreal/i);
    }
  });

  it("uses a caller-provided seed for tap-to-react", () => {
    const a = getCountdownState(at(100), start, end, { dialogueSeed: 0 });
    const b = getCountdownState(at(100), start, end, { dialogueSeed: 1 });
    expect(a.dialogue).not.toBe(b.dialogue);
    expect(DUCK_DIALOGUE.mid_trip).toContain(a.dialogue);
  });

  it("phaseForDaysLeft handles the 24h edge", () => {
    expect(phaseForDaysLeft(1, DAY)).toBe("final_24h");
    expect(phaseForDaysLeft(2, DAY + 1)).toBe("final_stretch");
    expect(phaseForDaysLeft(0, 0)).toBe("reunion");
  });
});
