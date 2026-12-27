/** Daily and weekly quest catalog plus a pure progress updater. */

import type { ActivityType, BonusActivityType } from "./progression";
import { startOfWeek, cycleDateToDayNumber, type CycleDate } from "./time";

export type QuestScope = "daily" | "weekly";
export type QuestKey =
  | "full_bowl"
  | "drop_photo"
  | "pet_three_times"
  | "morning_note"
  | "share_treat"
  | "host_feast"
  | "send_gift"
  | "weekly_moment";

export type QuestEventType = ActivityType | BonusActivityType;

/** Something that happened in the house which may move quest progress. */
export interface QuestEvent {
  type: QuestEventType;
  note?: string | null;
  /** Distinct people who have fed the shared bowl this cycle, after this event. */
  partnersFed?: number;
}

export interface QuestDefinition {
  key: QuestKey;
  scope: QuestScope;
  title: string;
  description: string;
  target: number;
  expReward: number;
  starsReward: number;
  /** Optional bonus pantry/social reward granted when the quest completes. */
  bonusReward?: BonusActivityType;
  /** Always offered (the core Full Bowl quest) rather than rotated in. */
  core: boolean;
  /** New progress value after `event`, given the current progress. */
  progressFor: (event: QuestEvent, progress: number) => number;
}

export const NOTE_MIN_WORDS = 5;

export function countWords(text: string | null | undefined): number {
  if (!text) return 0;
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export const QUEST_CATALOG: Readonly<Record<QuestKey, QuestDefinition>> = {
  full_bowl: {
    key: "full_bowl",
    scope: "daily",
    title: "Full Bowl",
    description: "Both people feed the pet today.",
    target: 2,
    expReward: 40,
    starsReward: 10,
    bonusReward: "treat",
    core: true,
    progressFor: (event, progress) =>
      event.partnersFed === undefined ? progress : Math.max(progress, event.partnersFed),
  },
  drop_photo: {
    key: "drop_photo",
    scope: "daily",
    title: "Drop a photo of your day",
    description: "Share one snapshot from your day.",
    target: 1,
    expReward: 30,
    starsReward: 5,
    bonusReward: "treat",
    core: false,
    progressFor: (event, progress) => (event.type === "photo" ? progress + 1 : progress),
  },
  pet_three_times: {
    key: "pet_three_times",
    scope: "daily",
    title: "Pet your companion 3 times",
    description: "Give a companion some head pats.",
    target: 3,
    expReward: 10,
    starsReward: 3,
    core: false,
    progressFor: (event, progress) => (event.type === "pet" ? progress + 1 : progress),
  },
  morning_note: {
    key: "morning_note",
    scope: "daily",
    title: "Leave a note",
    description: `Leave a note of ${NOTE_MIN_WORDS}+ words for your housemate.`,
    target: 1,
    expReward: 20,
    starsReward: 5,
    core: false,
    progressFor: (event, progress) =>
      countWords(event.note) >= NOTE_MIN_WORDS ? progress + 1 : progress,
  },
  share_treat: {
    key: "share_treat",
    scope: "daily",
    title: "Share a pantry treat",
    description: "Give a treat to any companion in the house.",
    target: 1,
    expReward: 15,
    starsReward: 4,
    bonusReward: "treat",
    core: false,
    progressFor: (event, progress) => (event.type === "treat" ? progress + 1 : progress),
  },
  host_feast: {
    key: "host_feast",
    scope: "daily",
    title: "Co-op Feast",
    description: "Both people combine pantry treats for a shared picnic.",
    target: 1,
    expReward: 45,
    starsReward: 15,
    bonusReward: "feast",
    core: false,
    progressFor: (event, progress) => (event.type === "feast" ? progress + 1 : progress),
  },
  send_gift: {
    key: "send_gift",
    scope: "daily",
    title: "Send a surprise gift",
    description: "Tuck a small gift into the house mail for your housemate.",
    target: 1,
    expReward: 25,
    starsReward: 8,
    bonusReward: "gift",
    core: false,
    progressFor: (event, progress) => (event.type === "gift" ? progress + 1 : progress),
  },
  weekly_moment: {
    key: "weekly_moment",
    scope: "weekly",
    title: "Shared Moment",
    description: "Log a call, movie night, or game session together this week.",
    target: 1,
    expReward: 100,
    starsReward: 30,
    bonusReward: "treat",
    core: true,
    progressFor: (event, progress) => (event.type === "moment" ? progress + 1 : progress),
  },
};

export const ROTATING_DAILY_QUESTS: readonly QuestKey[] = (
  Object.values(QUEST_CATALOG) as QuestDefinition[]
)
  .filter((q) => q.scope === "daily" && !q.core)
  .map((q) => q.key);

/**
 * Quests active for a cycle: Full Bowl plus 1 or 2 rotating dailies picked
 * deterministically from the date, so both people see the same set.
 */
export function pickDailyQuestKeys(cycleDate: CycleDate): QuestKey[] {
  const day = cycleDateToDayNumber(cycleDate);
  const pool = ROTATING_DAILY_QUESTS;
  const count = day % 3 === 0 ? 1 : 2;
  const picked: QuestKey[] = [];
  for (let i = 0; i < count && i < pool.length; i += 1) {
    const key = pool[(day + i) % pool.length];
    if (key) picked.push(key);
  }
  return ["full_bowl", ...picked];
}

/** Weekly quests key off the Monday of the cycle's week. */
export function weeklyCycleDate(cycleDate: CycleDate): CycleDate {
  return startOfWeek(cycleDate);
}

export interface QuestRowInit {
  cycleDate: CycleDate;
  scope: QuestScope;
  questKey: QuestKey;
  title: string;
  target: number;
  progress: number;
  expReward: number;
  starsReward: number;
}

function toRow(def: QuestDefinition, cycleDate: CycleDate): QuestRowInit {
  return {
    cycleDate,
    scope: def.scope,
    questKey: def.key,
    title: def.title,
    target: def.target,
    progress: 0,
    expReward: def.expReward,
    starsReward: def.starsReward,
  };
}

/** Rows to insert for a cycle (idempotent on scope + cycleDate + questKey). */
export function buildQuestRows(cycleDate: CycleDate): QuestRowInit[] {
  const daily = pickDailyQuestKeys(cycleDate).map((key) => toRow(QUEST_CATALOG[key], cycleDate));
  const weekly = toRow(QUEST_CATALOG.weekly_moment, weeklyCycleDate(cycleDate));
  return [...daily, weekly];
}

export interface QuestProgressState {
  questKey: string;
  progress: number;
  target: number;
  expReward: number;
  starsReward: number;
  completedAt: Date | null;
}

export interface QuestUpdate<T extends QuestProgressState> {
  quest: T;
  changed: boolean;
  justCompleted: boolean;
  reward: { exp: number; stars: number; bonus?: BonusActivityType };
}

/** Applies one event to one quest. Completed quests never change or pay twice. */
export function updateQuestProgress<T extends QuestProgressState>(
  quest: T,
  event: QuestEvent,
  now: Date = new Date(),
): QuestUpdate<T> {
  const def = QUEST_CATALOG[quest.questKey as QuestKey];
  const none = { exp: 0, stars: 0 };
  if (!def || quest.completedAt) {
    return { quest, changed: false, justCompleted: false, reward: none };
  }

  const progress = Math.min(quest.target, def.progressFor(event, quest.progress));
  if (progress === quest.progress) {
    return { quest, changed: false, justCompleted: false, reward: none };
  }

  const justCompleted = progress >= quest.target;
  const reward = justCompleted
    ? {
        exp: quest.expReward,
        stars: quest.starsReward,
        ...(def.bonusReward ? { bonus: def.bonusReward } : {}),
      }
    : none;
  return {
    quest: { ...quest, progress, completedAt: justCompleted ? now : null },
    changed: true,
    justCompleted,
    reward,
  };
}

/** Applies an event to every active quest and totals the rewards earned. */
export function applyQuestEvent<T extends QuestProgressState>(
  quests: readonly T[],
  event: QuestEvent,
  now: Date = new Date(),
): { quests: T[]; completed: T[]; reward: { exp: number; stars: number; bonuses: BonusActivityType[] } } {
  const updated: T[] = [];
  const completed: T[] = [];
  const reward: { exp: number; stars: number; bonuses: BonusActivityType[] } = {
    exp: 0,
    stars: 0,
    bonuses: [],
  };
  for (const quest of quests) {
    const result = updateQuestProgress(quest, event, now);
    updated.push(result.quest);
    if (result.justCompleted) {
      completed.push(result.quest);
      reward.exp += result.reward.exp;
      reward.stars += result.reward.stars;
      if (result.reward.bonus) reward.bonuses.push(result.reward.bonus);
    }
  }
  return { quests: updated, completed, reward };
}
