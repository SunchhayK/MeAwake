import { describe, expect, it } from "vitest";
import {
  QUEST_CATALOG,
  applyQuestEvent,
  buildQuestRows,
  countWords,
  pickDailyQuestKeys,
  updateQuestProgress,
} from "@/lib/game/quests";
import { promptForCycle, visiblePromptAnswers } from "@/lib/game/prompts";

const quest = (key: keyof typeof QUEST_CATALOG, progress = 0) => ({
  questKey: key,
  progress,
  target: QUEST_CATALOG[key].target,
  expReward: QUEST_CATALOG[key].expReward,
  starsReward: QUEST_CATALOG[key].starsReward,
  completedAt: null as Date | null,
});

describe("quest selection", () => {
  it("always includes Full Bowl plus 1-2 rotating dailies", () => {
    for (const date of ["2026-12-18", "2026-12-19", "2026-12-20", "2027-01-01"]) {
      const keys = pickDailyQuestKeys(date);
      expect(keys[0]).toBe("full_bowl");
      expect(keys.length).toBeGreaterThanOrEqual(2);
      expect(keys.length).toBeLessThanOrEqual(3);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it("is deterministic per date", () => {
    expect(pickDailyQuestKeys("2026-12-18")).toEqual(pickDailyQuestKeys("2026-12-18"));
  });

  it("keys the weekly quest to Monday", () => {
    const rows = buildQuestRows("2026-12-18");
    const weekly = rows.find((r) => r.scope === "weekly");
    expect(weekly).toMatchObject({ questKey: "weekly_moment", cycleDate: "2026-12-14", expReward: 100, starsReward: 30 });
  });
});

describe("quest progress", () => {
  it("completes Full Bowl when both partners fed and pays once", () => {
    const half = updateQuestProgress(quest("full_bowl"), { type: "checkin", partnersFed: 1 });
    expect(half).toMatchObject({ changed: true, justCompleted: false });
    const full = updateQuestProgress(half.quest, { type: "photo", partnersFed: 2 });
    expect(full.justCompleted).toBe(true);
    expect(full.reward).toEqual({ exp: 40, stars: 10 });
    const again = updateQuestProgress(full.quest, { type: "checkin", partnersFed: 2 });
    expect(again).toMatchObject({ changed: false, justCompleted: false, reward: { exp: 0, stars: 0 } });
  });

  it("counts pets up to the target", () => {
    let q = quest("pet_three_times");
    let completed = false;
    for (let i = 0; i < 3; i += 1) {
      const r = updateQuestProgress(q, { type: "pet" });
      q = r.quest;
      completed = r.justCompleted;
    }
    expect(q.progress).toBe(3);
    expect(completed).toBe(true);
  });

  it("only accepts notes with 5+ words", () => {
    expect(countWords("  hi  there ")).toBe(2);
    expect(updateQuestProgress(quest("morning_note"), { type: "checkin", note: "miss you lots" }).changed).toBe(false);
    expect(
      updateQuestProgress(quest("morning_note"), { type: "checkin", note: "good morning, miss you lots" }).justCompleted,
    ).toBe(true);
  });

  it("applies one event across all quests and totals rewards", () => {
    const r = applyQuestEvent(
      [quest("drop_photo"), quest("full_bowl", 1), quest("weekly_moment")],
      { type: "photo", partnersFed: 2 },
    );
    expect(r.completed.map((q) => q.questKey)).toEqual(["drop_photo", "full_bowl"]);
    expect(r.reward).toEqual({ exp: 70, stars: 15 });
  });

  it("ignores unknown quest keys", () => {
    const r = updateQuestProgress({ ...quest("drop_photo"), questKey: "mystery" }, { type: "photo" });
    expect(r.changed).toBe(false);
  });
});

describe("prompts", () => {
  it("gives both partners the same prompt per cycle", () => {
    expect(promptForCycle("2026-12-18")).toBe(promptForCycle("2026-12-18"));
    expect(promptForCycle("2026-12-18")).not.toBe(promptForCycle("2026-12-19"));
  });

  it("locks the partner's answer until the viewer answers", () => {
    const answers = { partner: { text: "Snow!", answeredAt: "2026-12-18T10:00:00Z" } };
    expect(visiblePromptAnswers(answers, "you")).toEqual({ mine: null, theirs: null, theirsLocked: true });
    const both = { ...answers, you: { text: "Sun!", answeredAt: "2026-12-18T11:00:00Z" } };
    expect(visiblePromptAnswers(both, "you").theirs?.text).toBe("Snow!");
    expect(visiblePromptAnswers(answers, "you", true).theirs?.text).toBe("Snow!");
  });
});
