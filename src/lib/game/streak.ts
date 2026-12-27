/** Timezone-safe daily cycles, the shared food bowl, streaks, and pet mood. */

import {
  addDays,
  daysBetween,
  formatCycleDate,
  getZonedParts,
  type CycleDate,
} from "./time";

/** Each member's day rolls over at 4:00 AM local time. */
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
  /** Last cycle date where both people fed the pet. */
  lastStreakCycle: CycleDate | null;
  freezeTokens: number;
}

export interface BowlAndStreakInput {
  /** The cycle being evaluated, usually the viewer's current local cycle. */
  cycleDate: CycleDate;
  /** Whether each member has fed the pet in `cycleDate`. */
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

// ---------------------------------------------------------------------------
// Timezone-safe date-label bowl evaluation

/**
 * Picks which date label `D` represents the active shared bowl for a viewer.
 *
 * A cycle date `D` fills when BOTH members have at least one feeding activity
 * with `localCycleDate === D` (in their own 4:00 AM local cycle), regardless of
 * which partner finishes day `D` second.
 *
 * When both members are on the same cycle date (or the viewer is behind), the
 * viewer's own cycle is active. When the viewer has rolled ahead (`viewerCycle >
 * partnerCycle`) and neither person has started `viewerCycle` yet, we keep
 * `partnerCycle` active if it has activity so a half or just-completed bowl
 * stays visible until the viewer feeds their new day or the partner rolls over.
 */
function pickActiveCycle(
  viewerCycle: CycleDate,
  partnerCycle: CycleDate,
  viewerFedSet: ReadonlySet<CycleDate>,
  partnerFedSet: ReadonlySet<CycleDate>,
): CycleDate {
  if (viewerCycle <= partnerCycle) return viewerCycle;
  if (viewerFedSet.has(viewerCycle) || partnerFedSet.has(viewerCycle)) return viewerCycle;
  if (viewerFedSet.has(partnerCycle) || partnerFedSet.has(partnerCycle)) return partnerCycle;
  return viewerCycle;
}

function maxCycleDate(values: readonly (CycleDate | null | undefined)[]): CycleDate | null {
  let latest: CycleDate | null = null;
  for (const value of values) {
    if (!value) continue;
    if (latest === null || value > latest) latest = value;
  }
  return latest;
}

export interface ResolvePairBowlInput {
  now: Date;
  viewerTz: string;
  partnerTz: string;
  viewerFedCycles: readonly CycleDate[];
  partnerFedCycles: readonly CycleDate[];
}

export interface PairBowlView {
  viewerCycle: CycleDate;
  partnerCycle: CycleDate;
  /** The cycle date label `D` being displayed for the shared bowl. */
  activeCycle: CycleDate;
  /** Whether the viewer has logged a feed with `localCycleDate === activeCycle`. */
  viewerFed: boolean;
  /** Whether the partner has logged a feed with `localCycleDate === activeCycle`. */
  partnerFed: boolean;
  bowl: BowlState;
}

/**
 * Resolves the shared bowl view for one viewer without comparing mismatched
 * local cycle dates.
 *
 * A cycle date `D` fills when BOTH members have at least one feeding activity
 * with `localCycleDate === D` (in their own 4:00 AM local cycle), regardless of
 * which partner finishes day `D` second.
 */
export function resolvePairBowlForViewer(input: ResolvePairBowlInput): PairBowlView {
  const viewerCycle = getLocalCycleDate(input.now, input.viewerTz);
  const partnerCycle = getLocalCycleDate(input.now, input.partnerTz);
  const viewerFedSet = new Set(input.viewerFedCycles);
  const partnerFedSet = new Set(input.partnerFedCycles);
  const activeCycle = pickActiveCycle(viewerCycle, partnerCycle, viewerFedSet, partnerFedSet);
  const viewerFed = viewerFedSet.has(activeCycle);
  const partnerFed = partnerFedSet.has(activeCycle);
  return {
    viewerCycle,
    partnerCycle,
    activeCycle,
    viewerFed,
    partnerFed,
    bowl: getBowlState(Number(viewerFed) + Number(partnerFed)),
  };
}

export interface PairBowlDatesInput {
  viewerCycle: CycleDate;
  partnerCycle: CycleDate;
  viewerFedCycles: readonly CycleDate[];
  partnerFedCycles: readonly CycleDate[];
  state: StreakState;
  lastFedCycleDate?: CycleDate | null;
}

export interface PairBowlDatesResult extends BowlAndStreakResult {
  /** The cycle date label `D` being displayed/evaluated for the shared bowl. */
  activeCycle: CycleDate;
  viewerCycle: CycleDate;
  partnerCycle: CycleDate;
  /** Whether the viewer has fed `activeCycle` (in their own 4:00 AM cycle). */
  viewerFed: boolean;
  /** Whether the partner has fed `activeCycle` (in their own 4:00 AM cycle). */
  partnerFed: boolean;
  /**
   * Ordered list (oldest to newest) of cycle date labels `D` where BOTH members
   * have at least one feeding activity with `localCycleDate === D` and `D` is
   * newer than `state.lastStreakCycle`.
   */
  newlyCompletedCycles: CycleDate[];
}

/**
 * Date-label bowl and streak evaluator safe for any timezone offset (including
 * 12h+ pairs such as Montreal and Phnom Penh or Los Angeles and Tokyo).
 *
 * A cycle date `D` fills when BOTH members have at least one feeding activity
 * with `localCycleDate === D` (in their own 4:00 AM local cycle), regardless of
 * which partner finishes day `D` second.
 *
 * Every date `D` present in both `viewerFedCycles` and `partnerFedCycles` that
 * is strictly newer than `state.lastStreakCycle` is returned in
 * `newlyCompletedCycles` (ascending) and applied in order to advance the streak
 * so callers can also increment `lifetimeFullBowls` by
 * `newlyCompletedCycles.length`.
 */
export function evaluatePairBowlDates(input: PairBowlDatesInput): PairBowlDatesResult {
  const { viewerCycle, partnerCycle, viewerFedCycles, partnerFedCycles, state } = input;
  const viewerFedSet = new Set(viewerFedCycles);
  const partnerFedSet = new Set(partnerFedCycles);
  const activeCycle = pickActiveCycle(viewerCycle, partnerCycle, viewerFedSet, partnerFedSet);
  const viewerFed = viewerFedSet.has(activeCycle);
  const partnerFed = partnerFedSet.has(activeCycle);
  const bowl = getBowlState(Number(viewerFed) + Number(partnerFed));

  const newlyCompletedCycles: CycleDate[] = [];
  for (const cycle of viewerFedSet) {
    if (!partnerFedSet.has(cycle)) continue;
    if (state.lastStreakCycle === null || cycle > state.lastStreakCycle) {
      newlyCompletedCycles.push(cycle);
    }
  }
  newlyCompletedCycles.sort();

  let next: StreakState = { ...state };
  let streakIncremented = false;
  let streakBroken = false;
  let freezesUsed = 0;
  let freezeEarned = false;

  for (const cycle of newlyCompletedCycles) {
    const step = evaluateDailyBowlAndStreak({
      cycleDate: cycle,
      fed: { you: true, partner: true },
      state: next,
      lastFedCycleDate: cycle,
    });
    next = step.state;
    streakIncremented = streakIncremented || step.streakIncremented;
    streakBroken = streakBroken || step.streakBroken;
    freezesUsed += step.freezesUsed;
    freezeEarned = freezeEarned || step.freezeEarned;
  }

  // Only expire a streak against a date label both partners have moved into, so
  // the leading partner never breaks the streak while the lagging partner still
  // has hours left in the shared day.
  const streakCheckCycle = viewerCycle < partnerCycle ? viewerCycle : partnerCycle;
  const lastFed = maxCycleDate([
    input.lastFedCycleDate ?? null,
    ...viewerFedCycles,
    ...partnerFedCycles,
  ]);
  const missedDays = countMissedDays(lastFed, activeCycle);
  const mood = derivePetMood(bowl, missedDays);

  if (next.currentStreak > 0 && next.lastStreakCycle !== null) {
    const gap = daysBetween(next.lastStreakCycle, streakCheckCycle);
    const skipped = Math.max(0, gap - 1);
    if (gap > 0 && skipped > next.freezeTokens) {
      next = { ...next, currentStreak: 0 };
      streakBroken = true;
    }
  }

  return {
    activeCycle,
    viewerCycle,
    partnerCycle,
    viewerFed,
    partnerFed,
    bowl,
    mood,
    state: next,
    streakIncremented,
    streakBroken,
    freezesUsed,
    freezeEarned,
    missedDays,
    newlyCompletedCycles,
  };
}
