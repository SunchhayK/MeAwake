/** Flexible chapters and the return countdown: phases, room props, and duck dialogue. */

import { MS_PER_DAY } from "./time";

export const COUNTDOWN_PHASES = [
  "settling_in",
  "mid_trip",
  "counting_down",
  "final_stretch",
  "final_24h",
  "reunion",
] as const;
export type CountdownPhase = (typeof COUNTDOWN_PHASES)[number];

export const CHAPTER_TYPES = [
  "countdown",
  "open_ended",
  "living_together",
  "next_trip",
] as const;
export type ChapterType = (typeof CHAPTER_TYPES)[number];

export type ChapterPhase = CountdownPhase | "evergreen";

export type CountdownProp =
  | "wall_calendar"
  | "suitcase"
  | "boarding_pass"
  | "halfway_banner"
  | "confetti";

/** Souvenirs unlocked on countdown chapters, in order. */
export const SOUVENIR_SCHEDULE = [
  { day: 30, itemKey: "souvenir_bagel" },
  { day: 60, itemKey: "souvenir_maple_leaf" },
  { day: 90, itemKey: "souvenir_golden_duck" },
  { day: 120, itemKey: "souvenir_metro_ticket" },
  { day: 150, itemKey: "souvenir_mini_poutine" },
  { day: 180, itemKey: "souvenir_snow_globe" },
] as const;

/** Milestone days for open-ended and living-together chapters. */
export const EVERGREEN_SOUVENIR_SCHEDULE = [
  { day: 30, itemKey: "souvenir_bagel" },
  { day: 60, itemKey: "souvenir_maple_leaf" },
  { day: 90, itemKey: "souvenir_golden_duck" },
  { day: 120, itemKey: "souvenir_metro_ticket" },
  { day: 150, itemKey: "souvenir_mini_poutine" },
  { day: 180, itemKey: "souvenir_snow_globe" },
  { day: 365, itemKey: "souvenir_year_keepsake" },
] as const;

export const EVERGREEN_MILESTONE_DAYS = [30, 60, 90, 120, 150, 180, 365] as const;

export const HALFWAY_DAY = 90;
/** How long the halfway celebration banner hangs in the room. */
export const HALFWAY_BANNER_DAYS = 7;

export const DUCK_DIALOGUE: Readonly<Record<CountdownPhase, readonly string[]>> = {
  settling_in: [
    "Fresh air out there! Scarf on!",
    "New routine, same us. Quack.",
    "I'm still learning where the snacks are.",
    "Every day here is a tiny adventure.",
  ],
  mid_trip: [
    "Look at our streak! I'm so proud.",
    "Want to see my souvenir shelf?",
    "Halfway feelings: cozy and strong.",
    "Our room feels more like home every day.",
  ],
  counting_down: [
    "Another day crossed off the calendar!",
    "I drew a little heart on the reunion day.",
    "The calendar is getting shorter, quack!",
    "Counting sleeps until we're together.",
  ],
  final_stretch: [
    "I'm packing the suitcase. Socks first!",
    "Is the snow globe allowed in carry-on?",
    "Almost time. Pack the hugs too.",
    "I can't sit still. Suitcase check!",
  ],
  final_24h: [
    "Boarding pass ready! Quack quack!",
    "Less than a day. I'm bouncing!",
    "Tomorrow, no more timezones.",
  ],
  reunion: [
    "You're together! Best day ever!",
    "Confetti time! We made it!",
    "Every day of care adds up. Look how big I got!",
  ],
};

export const EVERGREEN_DIALOGUE: Readonly<Record<"open_ended" | "living_together", readonly string[]>> = {
  open_ended: [
    "No rush, no countdown. Just us showing up today.",
    "Our shelf is filling up with small memories.",
    "Another quiet day turned into a cozy keepsake.",
    "I saved you a warm spot by the window.",
  ],
  living_together: [
    "Same roof, same kettle, still checking in. Quack!",
    "Who's on snack duty tonight?",
    "Home sounds better when we build it a day at a time.",
    "Little rituals make the week feel softer.",
  ],
};

export interface CountdownState {
  phase: CountdownPhase;
  /** Whole days left, rounded up. 1 during the final 24 hours, 0 at reunion. */
  daysLeft: number;
  msLeft: number;
  totalDays: number;
  /** 1-based trip day, clamped to [1, totalDays]. */
  tripDay: number;
  daysElapsed: number;
  /** Elapsed share of the trip, 0..100 with one decimal. */
  progressPct: number;
  props: CountdownProp[];
  /** Item keys of souvenirs reached so far. */
  souvenirsUnlocked: string[];
  halfwayReached: boolean;
  dialogue: string;
}

export interface ChapterStateInput {
  now: Date;
  chapterType: ChapterType;
  title: string;
  startDate: Date | string;
  endDate?: Date | string | null;
  dialogueSeed?: number;
}

export interface ChapterState {
  chapterType: ChapterType;
  title: string;
  hasEndDate: boolean;
  isEvergreen: boolean;
  phase: ChapterPhase;
  /** Null for evergreen chapters that have no end date. */
  daysLeft: number | null;
  /** Null for evergreen chapters that have no end date. */
  msLeft: number | null;
  /** Null for evergreen chapters that have no end date. */
  totalDays: number | null;
  /** 1-based chapter day. Keeps counting upward for evergreen chapters. */
  tripDay: number;
  daysElapsed: number;
  /** Elapsed share of the chapter (or progress to the next milestone for evergreen), 0..100. */
  progressPct: number;
  props: CountdownProp[];
  souvenirsUnlocked: string[];
  halfwayReached: boolean;
  nextMilestoneDay: number | null;
  dialogue: string;
}

export function phaseForDaysLeft(daysLeft: number, msLeft: number): CountdownPhase {
  if (msLeft <= 0) return "reunion";
  if (msLeft <= MS_PER_DAY) return "final_24h";
  if (daysLeft <= 14) return "final_stretch";
  if (daysLeft <= 60) return "counting_down";
  if (daysLeft <= 120) return "mid_trip";
  return "settling_in";
}

function pickLine(lines: readonly string[], seed: number): string {
  const index = ((Math.floor(seed) % lines.length) + lines.length) % lines.length;
  return lines[index] ?? lines[0] ?? "";
}

/** Rotating line for a countdown phase. `seed` can be a tap counter or the trip day. */
export function getDuckDialogue(phase: CountdownPhase, seed = 0): string {
  return pickLine(DUCK_DIALOGUE[phase], seed);
}

/** Rotating evergreen dialogue for open-ended and living-together chapters. */
export function getEvergreenDialogue(
  chapterType: "open_ended" | "living_together",
  seed = 0,
): string {
  return pickLine(EVERGREEN_DIALOGUE[chapterType], seed);
}

function toDate(value: Date | string): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new RangeError(`Invalid date: ${String(value)}`);
  return date;
}

export function getCountdownState(
  now: Date,
  tripStartDate: Date | string,
  returnDate: Date | string,
  options: { dialogueSeed?: number } = {},
): CountdownState {
  const start = toDate(tripStartDate).getTime();
  const end = toDate(returnDate).getTime();
  if (end <= start) throw new RangeError("returnDate must be after tripStartDate");

  const nowMs = now.getTime();
  const totalMs = end - start;
  const totalDays = Math.round(totalMs / MS_PER_DAY);
  const msLeft = Math.max(0, end - nowMs);
  const daysLeft = Math.ceil(msLeft / MS_PER_DAY);
  const elapsedMs = Math.min(totalMs, Math.max(0, nowMs - start));
  const daysElapsed = Math.floor(elapsedMs / MS_PER_DAY);
  const tripDay = Math.min(Math.max(1, totalDays), daysElapsed + 1);
  const progressPct = Math.round((elapsedMs / totalMs) * 1000) / 10;
  const phase = phaseForDaysLeft(daysLeft, msLeft);

  const souvenirsUnlocked = SOUVENIR_SCHEDULE.filter((s) => daysElapsed >= s.day).map(
    (s) => s.itemKey,
  );
  const halfwayDay = Math.min(HALFWAY_DAY, Math.floor(totalDays / 2));
  const halfwayReached = daysElapsed >= halfwayDay;

  const props: CountdownProp[] = [];
  if (halfwayReached && daysElapsed < halfwayDay + HALFWAY_BANNER_DAYS && phase !== "reunion") {
    props.push("halfway_banner");
  }
  if (daysLeft <= 60 && phase !== "reunion") props.push("wall_calendar");
  if (daysLeft <= 14 && msLeft > 0) props.push("suitcase");
  if (phase === "final_24h") props.push("boarding_pass");
  if (phase === "reunion") props.push("confetti");

  return {
    phase,
    daysLeft,
    msLeft,
    totalDays,
    tripDay,
    daysElapsed,
    progressPct,
    props,
    souvenirsUnlocked,
    halfwayReached,
    dialogue: getDuckDialogue(phase, options.dialogueSeed ?? tripDay),
  };
}

/**
 * Computes chapter progress for both timed chapters (`countdown`, `next_trip`
 * with an `endDate`) and evergreen chapters (`open_ended`, `living_together`,
 * or timed chapters missing an `endDate`).
 *
 * Evergreen chapters never hit a Day 0 dead-end and unlock milestone souvenirs
 * at days 30, 60, 90, 120, 150, 180, and 365.
 */
export function getChapterState(input: ChapterStateInput): ChapterState {
  const { now, chapterType, title, startDate, endDate, dialogueSeed } = input;
  const isTimedType = chapterType === "countdown" || chapterType === "next_trip";
  const hasEndDate = endDate !== null && endDate !== undefined;

  if (isTimedType && hasEndDate) {
    const countdown = getCountdownState(now, startDate, endDate, { dialogueSeed });
    const nextMilestoneDay =
      SOUVENIR_SCHEDULE.find((s) => s.day > countdown.daysElapsed)?.day ?? null;
    return {
      chapterType,
      title,
      hasEndDate: true,
      isEvergreen: false,
      ...countdown,
      nextMilestoneDay,
    };
  }

  const start = toDate(startDate).getTime();
  const elapsedMs = Math.max(0, now.getTime() - start);
  const daysElapsed = Math.floor(elapsedMs / MS_PER_DAY);
  const tripDay = daysElapsed + 1;

  const souvenirsUnlocked = EVERGREEN_SOUVENIR_SCHEDULE.filter(
    (s) => daysElapsed >= s.day,
  ).map((s) => s.itemKey);

  let prevMilestoneDay = 0;
  let nextMilestoneDay: number | null = null;
  for (const milestone of EVERGREEN_MILESTONE_DAYS) {
    if (daysElapsed >= milestone) {
      prevMilestoneDay = milestone;
    } else {
      nextMilestoneDay = milestone;
      break;
    }
  }

  const progressPct =
    nextMilestoneDay === null
      ? 100
      : Math.round(((daysElapsed - prevMilestoneDay) / (nextMilestoneDay - prevMilestoneDay)) * 1000) /
        10;

  const halfwayReached = daysElapsed >= HALFWAY_DAY;
  const props: CountdownProp[] = [];
  if (halfwayReached && daysElapsed < HALFWAY_DAY + HALFWAY_BANNER_DAYS) {
    props.push("halfway_banner");
  }

  const dialogueKind = chapterType === "living_together" ? "living_together" : "open_ended";
  return {
    chapterType,
    title,
    hasEndDate: false,
    isEvergreen: true,
    phase: "evergreen",
    daysLeft: null,
    msLeft: null,
    totalDays: null,
    tripDay,
    daysElapsed,
    progressPct,
    props,
    souvenirsUnlocked,
    halfwayReached,
    nextMilestoneDay,
    dialogue: getEvergreenDialogue(dialogueKind, dialogueSeed ?? tripDay),
  };
}
