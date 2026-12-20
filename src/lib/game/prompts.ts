/** Daily prompt deck and the mutual-reveal rule. */

import { cycleDateToDayNumber, type CycleDate } from "./time";

export const PROMPT_POOL: readonly string[] = [
  "What made you smile today?",
  "What's one thing you wish we could do together right now?",
  "Describe your day in three emojis.",
  "What's a small thing I do that you miss?",
  "What song has been stuck in your head lately?",
  "What's something new you noticed around you today?",
  "If we had a free afternoon together, how would you spend it?",
  "What food are you craving the most right now?",
  "What's one thing you're proud of this week?",
  "What's a memory of us you replayed recently?",
  "What should we do first when we see each other again?",
  "What was the coziest moment of your day?",
  "What's something you learned recently that surprised you?",
  "If our duck could talk, what would it say about us?",
  "What's one tiny goal for tomorrow?",
  "Which place should we visit together one day?",
  "What made today hard, and what helped?",
  "What's a word that describes how you feel right now?",
  "What's the best thing you ate this week?",
  "What would you put in a care package for me?",
  "What's a movie or show we should watch together next?",
  "What's your favorite thing about mornings, or about nights?",
  "What's something you want to tell me but keep forgetting?",
  "What did the sky look like where you are today?",
];

/** Deterministic prompt for a cycle so both partners always get the same one. */
export function promptForCycle(cycleDate: CycleDate): string {
  const day = cycleDateToDayNumber(cycleDate);
  const index = ((day % PROMPT_POOL.length) + PROMPT_POOL.length) % PROMPT_POOL.length;
  return PROMPT_POOL[index] ?? PROMPT_POOL[0] ?? "";
}

export type PartnerSlug = "you" | "partner";

export interface PromptAnswer {
  text: string;
  answeredAt: string;
}

export type PromptAnswers = Partial<Record<PartnerSlug, PromptAnswer>>;

/**
 * Answers a viewer may see. The other partner's answer stays locked until the
 * viewer has answered too, or the cycle is over.
 */
export function visiblePromptAnswers(
  answers: PromptAnswers,
  viewer: PartnerSlug,
  cycleOver = false,
): { mine: PromptAnswer | null; theirs: PromptAnswer | null; theirsLocked: boolean } {
  const other: PartnerSlug = viewer === "you" ? "partner" : "you";
  const mine = answers[viewer] ?? null;
  const theirsRaw = answers[other] ?? null;
  const unlocked = cycleOver || mine !== null;
  return {
    mine,
    theirs: unlocked ? theirsRaw : null,
    theirsLocked: theirsRaw !== null && !unlocked,
  };
}
