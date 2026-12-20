import { describe, expect, it } from "vitest";
import {
  DUCK_DIALOGUE,
  getCountdownState,
  getDuckDialogue,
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

  it("tracks progress and souvenirs every 30 days", () => {
    const day30 = new Date(start.getTime() + 30 * DAY);
    expect(getCountdownState(day30, start, end)).toMatchObject({
      tripDay: 31,
      progressPct: 16.7,
      souvenirsUnlocked: ["souvenir_bagel"],
    });
    const day150 = new Date(start.getTime() + 150 * DAY);
    expect(getCountdownState(day150, start, end).souvenirsUnlocked).toHaveLength(5);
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

  it("accepts ISO strings", () => {
    const s = getCountdownState(start, start.toISOString(), end.toISOString());
    expect(s.daysLeft).toBe(180);
  });

  it("rejects invalid windows", () => {
    expect(() => getCountdownState(start, end, start)).toThrow(RangeError);
    expect(() => getCountdownState(start, "not-a-date", end)).toThrow(RangeError);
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

  it("has lines for every phase", () => {
    for (const lines of Object.values(DUCK_DIALOGUE)) expect(lines.length).toBeGreaterThan(0);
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
