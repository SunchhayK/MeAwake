import { describe, expect, it } from "vitest";
import {
  QUEST_CATALOG,
  applyQuestEvent,
  buildQuestRows,
  countWords,
  pickDailyQuestKeys,
  updateQuestProgress,
} from "@/lib/game/quests";
import {
  PROMPT_POOL,
  RELATIONSHIP_TYPES,
  TAGGED_PROMPTS,
  promptForCycle,
  promptsForRelationship,
  visiblePromptAnswers,
} from "@/lib/game/prompts";
import { addDays } from "@/lib/game/time";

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

  it("uses neutral pair wording across quest descriptions", () => {
    expect(QUEST_CATALOG.full_bowl.description).toMatch(/both people/i);
    expect(QUEST_CATALOG.morning_note.description).toMatch(/housemate/i);
    for (const def of Object.values(QUEST_CATALOG)) {
      expect(def.description).not.toMatch(/\bpartner\b|\bduck\b/i);
    }
  });
});

describe("quest progress", () => {
  it("completes Full Bowl when both people fed and pays once", () => {
    const half = updateQuestProgress(quest("full_bowl"), { type: "checkin", partnersFed: 1 });
    expect(half).toMatchObject({ changed: true, justCompleted: false });
    const full = updateQuestProgress(half.quest, { type: "photo", partnersFed: 2 });
    expect(full.justCompleted).toBe(true);
    expect(full.reward).toEqual({ exp: 40, stars: 10, bonus: "treat" });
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

  it("supports treat, feast, and gift bonus quests", () => {
    const treat = updateQuestProgress(quest("share_treat"), { type: "treat" });
    expect(treat.justCompleted).toBe(true);
    expect(treat.reward).toEqual({ exp: 15, stars: 4, bonus: "treat" });

    const feast = updateQuestProgress(quest("host_feast"), { type: "feast" });
    expect(feast.justCompleted).toBe(true);
    expect(feast.reward).toEqual({ exp: 45, stars: 15, bonus: "feast" });

    const gift = updateQuestProgress(quest("send_gift"), { type: "gift" });
    expect(gift.justCompleted).toBe(true);
    expect(gift.reward).toEqual({ exp: 25, stars: 8, bonus: "gift" });
  });

  it("applies one event across all quests and totals rewards", () => {
    const r = applyQuestEvent(
      [quest("drop_photo"), quest("full_bowl", 1), quest("weekly_moment")],
      { type: "photo", partnersFed: 2 },
    );
    expect(r.completed.map((q) => q.questKey)).toEqual(["drop_photo", "full_bowl"]);
    expect(r.reward).toEqual({ exp: 70, stars: 15, bonuses: ["treat", "treat"] });
  });

  it("ignores unknown quest keys", () => {
    const r = updateQuestProgress({ ...quest("drop_photo"), questKey: "mystery" }, { type: "photo" });
    expect(r.changed).toBe(false);
  });
});

describe("prompts", () => {
  it("contains at least 365 unique, Montreal-free, tagged prompts with majority 'any'", () => {
    expect(PROMPT_POOL.length).toBeGreaterThanOrEqual(365);
    expect(TAGGED_PROMPTS.length).toBe(PROMPT_POOL.length);
    expect(new Set(PROMPT_POOL).size).toBe(PROMPT_POOL.length);

    const anyCount = TAGGED_PROMPTS.filter((p) => p.tags.includes("any")).length;
    expect(anyCount).toBeGreaterThan(TAGGED_PROMPTS.length / 2);
    expect(anyCount).toBeGreaterThanOrEqual(365);

    for (const entry of TAGGED_PROMPTS) {
      expect(entry.text.trim().length).toBeGreaterThan(0);
      expect(entry.text).not.toMatch(/montreal/i);
      expect(entry.tags.length).toBeGreaterThan(0);
    }

    for (const rel of ["couple", "friends", "family", "roommates"] as const) {
      expect(TAGGED_PROMPTS.filter((p) => p.tags.includes(rel)).length).toBeGreaterThanOrEqual(15);
    }
  });

  it("gives both people the same prompt per cycle and never repeats in 365 days", () => {
    expect(promptForCycle("2026-12-18")).toBe(promptForCycle("2026-12-18"));
    expect(promptForCycle("2026-12-18")).not.toBe(promptForCycle("2026-12-19"));

    for (const rel of [undefined, ...RELATIONSHIP_TYPES] as const) {
      const seen = new Set<string>();
      for (let i = 0; i < 365; i += 1) {
        seen.add(promptForCycle(addDays("2026-01-01", i), rel));
      }
      expect(seen.size, `relationshipType=${String(rel)}`).toBe(365);
      expect(promptsForRelationship(rel).length).toBeGreaterThanOrEqual(365);
    }
  });

  it("locks the other person's answer until the viewer answers", () => {
    const answers = { partner: { text: "Snow!", answeredAt: "2026-12-18T10:00:00Z" } };
    expect(visiblePromptAnswers(answers, "you")).toEqual({ mine: null, theirs: null, theirsLocked: true });
    const both = { ...answers, you: { text: "Sun!", answeredAt: "2026-12-18T11:00:00Z" } };
    expect(visiblePromptAnswers(both, "you").theirs?.text).toBe("Snow!");
    expect(visiblePromptAnswers(answers, "you", true).theirs?.text).toBe("Snow!");
  });
});
