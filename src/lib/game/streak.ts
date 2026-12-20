/** Timezone-safe daily cycles, the shared food bowl, streaks, and pet mood. */

import {
  addDays,
  daysBetween,
  formatCycleDate,
  getZonedParts,
  type CycleDate,
} from "./time";

/** Each partner's day rolls over at 4:00 AM local time. */
export const CYCLE_RESET_HOUR = 4;

/** One Cozy Blanket is earned at every multiple of this streak length. */
export const FREEZE_EARN_INTERVAL = 14;
export const MAX_FREEZE_TOKENS = 2;

export type BowlState = "empty" | "half" | "full";
export type PetMood = "thriving" | "waiting" | "sleepy" | "hibernating";

/**
 * The cycle date `now` belongs to for someone living in `timeZone`.
 * Anything before 4:00 AM local still counts as the previous day.
 */
export function getLocalCycleDate(now: Date, timeZone: string): CycleDate {
  const parts = getZonedParts(now, timeZone);
  const today = formatCycleDate(parts.year, parts.month, parts.day);
  return parts.hour < CYCLE_RESET_HOUR ? addDays(today, -1) : today;
}

export function getBowlState(partnersFed: number): BowlState {
  if (partnersFed >= 2) return "full";
  if (partnersFed === 1) return "half";
  return "empty";
}

export interface StreakState {
  currentStreak: number;
  longestStreak: number;
  /** Last cycle date where both partners fed the pet. */
  lastStreakCycle: CycleDate | null;
  freezeTokens: number;
}

export interface BowlAndStreakInput {
  /** The cycle being evaluated, usually the viewer's current local cycle. */
  cycleDate: CycleDate;
  /** Whether each partner has fed the pet in `cycleDate`. */
  fed: { you: boolean; partner: boolean };
  state: StreakState;
  /** Most recent cycle where anyone fed the pet (including `cycleDate`). */
  lastFedCycleDate?: CycleDate | null;
}

export interface BowlAndStreakResult {
  bowl: BowlState;
  mood: PetMood;
  state: StreakState;
  /** The streak went up by one during this evaluation. */
  streakIncremented: boolean;
  /** The streak was lost because missed days exceeded stored freezes. */
  streakBroken: boolean;
  freezesUsed: number;
  freezeEarned: boolean;
  /** Fully missed cycles since the last fed cycle (0 = fed today or yesterday). */
  missedDays: number;
}

/**
 * Fully missed cycles between the last feed and `cycleDate`.
 * Today does not count as missed while it is still in progress.
 */
export function countMissedDays(lastFedCycleDate: CycleDate | null | undefined, cycleDate: CycleDate): number {
  if (!lastFedCycleDate) return 0;
  return Math.max(0, daysBetween(lastFedCycleDate, cycleDate) - 1);
}

export function derivePetMood(bowl: BowlState, missedDays: number): PetMood {
  if (bowl === "full") return "thriving";
  if (bowl === "half") return "waiting";
  if (missedDays >= 3) return "hibernating";
  if (missedDays >= 1) return "sleepy";
  return "waiting";
}

/**
 * Pure evaluation of a cycle's bowl. Idempotent: running it twice for the same
 * cycle never double-counts the streak, so callers can re-run it after every feed.
 */
export function evaluateDailyBowlAndStreak(input: BowlAndStreakInput): BowlAndStreakResult {
  const { cycleDate, fed, state } = input;
  const partnersFed = Number(fed.you) + Number(fed.partner);
  const bowl = getBowlState(partnersFed);

  const lastFed =
    partnersFed > 0 ? cycleDate : (input.lastFedCycleDate ?? null);
  const missedDays = countMissedDays(lastFed, cycleDate);
  const mood = derivePetMood(bowl, missedDays);

  const next: StreakState = { ...state };
  let streakIncremented = false;
  let streakBroken = false;
  let freezesUsed = 0;
  let freezeEarned = false;

  // Cycles fully skipped since the last streak day, excluding today.
  const gap =
    state.lastStreakCycle === null ? null : daysBetween(state.lastStreakCycle, cycleDate);
  const skipped = gap === null ? 0 : Math.max(0, gap - 1);
  const alreadyCounted = gap !== null && gap <= 0;

  if (bowl === "full" && !alreadyCounted) {
    if (state.currentStreak > 0 && skipped > 0 && skipped <= state.freezeTokens) {
      freezesUsed = skipped;
      next.freezeTokens = state.freezeTokens - skipped;
      next.currentStreak = state.currentStreak + 1;
    } else if (state.currentStreak > 0 && skipped === 0) {
      next.currentStreak = state.currentStreak + 1;
    } else {
      streakBroken = state.currentStreak > 0;
      next.currentStreak = 1;
    }
    streakIncremented = true;
    next.lastStreakCycle = cycleDate;

    if (next.currentStreak % FREEZE_EARN_INTERVAL === 0) {
      const earned = Math.min(MAX_FREEZE_TOKENS, next.freezeTokens + 1);
      freezeEarned = earned > next.freezeTokens;
      next.freezeTokens = earned;
    }
    next.longestStreak = Math.max(state.longestStreak, next.currentStreak);
  } else if (!alreadyCounted && state.currentStreak > 0 && skipped > state.freezeTokens) {
    // Too many missed cycles to cover with blankets: the streak resets.
    // Stored blankets are kept for the next run.
    next.currentStreak = 0;
    streakBroken = true;
  }

  return {
    bowl,
    mood,
    state: next,
    streakIncremented,
    streakBroken,
    freezesUsed,
    freezeEarned,
    missedDays,
  };
}
