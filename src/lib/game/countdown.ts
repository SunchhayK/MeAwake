/** The 6-month return countdown: phases, room props, and duck dialogue. */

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

export type CountdownProp =
  | "wall_calendar"
  | "suitcase"
  | "boarding_pass"
  | "halfway_banner"
  | "confetti";

/** Souvenirs unlocked every 30 trip days, in order. */
export const SOUVENIR_SCHEDULE = [
  { day: 30, itemKey: "souvenir_bagel" },
  { day: 60, itemKey: "souvenir_maple_leaf" },
  { day: 90, itemKey: "souvenir_snow_globe" },
  { day: 120, itemKey: "souvenir_metro_ticket" },
  { day: 150, itemKey: "souvenir_mini_poutine" },
] as const;

export const HALFWAY_DAY = 90;
/** How long the halfway celebration banner hangs in the room. */
export const HALFWAY_BANNER_DAYS = 7;

export const DUCK_DIALOGUE: Readonly<Record<CountdownPhase, readonly string[]>> = {
  settling_in: [
    "Brr! Montreal is chilly. Scarf on!",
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
    "Six months of care. Look how big I got!",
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

export function phaseForDaysLeft(daysLeft: number, msLeft: number): CountdownPhase {
  if (msLeft <= 0) return "reunion";
  if (msLeft <= MS_PER_DAY) return "final_24h";
  if (daysLeft <= 14) return "final_stretch";
  if (daysLeft <= 60) return "counting_down";
  if (daysLeft <= 120) return "mid_trip";
  return "settling_in";
}

/** Rotating line for a phase. `seed` can be a tap counter or the trip day. */
export function getDuckDialogue(phase: CountdownPhase, seed = 0): string {
  const lines = DUCK_DIALOGUE[phase];
  const index = ((Math.floor(seed) % lines.length) + lines.length) % lines.length;
  return lines[index] ?? lines[0] ?? "";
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
