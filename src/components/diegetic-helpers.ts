import type { QuestDTO } from "@/lib/api-types";
import {
  PET_STAGES,
  RADIANT_FLAIR_LEVEL,
  STAGE_UNLOCK_LEVELS,
  type PetStage,
} from "@/lib/game/progression";
import { CYCLE_RESET_HOUR } from "@/lib/game/streak";
import {
  addDays,
  formatCycleDate,
  getZonedParts,
  isValidTimeZone,
  zonedTimeToUtc,
} from "@/lib/game/time";
import type { RoomId } from "@/lib/room-slots";
import { STAGE_FULL_NAME } from "./sprite-layout";

const clockFormatters = new Map<string, Intl.DateTimeFormat>();

/** Formats `date` in HH:MM (24h) for an IANA timezone, falling back to local time on invalid TZ. */
export function formatClock(date: Date, timeZone: string): string {
  let formatter = clockFormatters.get(timeZone);
  if (!formatter) {
    try {
      formatter = new Intl.DateTimeFormat("en-GB", {
        timeZone,
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      });
    } catch {
      formatter = new Intl.DateTimeFormat("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      });
    }
    clockFormatters.set(timeZone, formatter);
  }
  return formatter.format(date);
}

/** Returns the split bowl prop image matching the viewer's side (front-left) vs partner's side (back-right). */
export function bowlAssetPath(mineFed: boolean, otherFed: boolean): string {
  if (mineFed && otherFed) return "/assets/props/bowl-full.png";
  if (mineFed && !otherFed) return "/assets/props/bowl-half.png";
  if (!mineFed && otherFed) return "/assets/props/bowl-half-right.png";
  return "/assets/props/bowl-empty.png";
}

function resolveCycleTimeZone(timeZone: string): string {
  if (isValidTimeZone(timeZone)) return timeZone;
  try {
    const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (localTz && isValidTimeZone(localTz)) return localTz;
  } catch {
    // Fallback below.
  }
  return "UTC";
}

/** Milliseconds until the next 4:00 AM local cycle rollover in `timeZone`. */
export function msUntilNextCycleReset(now: Date, timeZone: string): number {
  const effectiveTz = resolveCycleTimeZone(timeZone);
  const parts = getZonedParts(now, effectiveTz);
  const today = formatCycleDate(parts.year, parts.month, parts.day);
  const nextResetDate = parts.hour < CYCLE_RESET_HOUR ? today : addDays(today, 1);
  let nextResetUtc = zonedTimeToUtc(nextResetDate, effectiveTz, CYCLE_RESET_HOUR, 0);
  let diff = nextResetUtc.getTime() - now.getTime();
  if (diff <= 0) {
    nextResetUtc = zonedTimeToUtc(addDays(nextResetDate, 1), effectiveTz, CYCLE_RESET_HOUR, 0);
    diff = nextResetUtc.getTime() - now.getTime();
  }
  return Math.max(0, diff);
}

/** Human-friendly countdown until the next 4:00 AM local rollover (e.g. "in 8h 20m", "in 45m", "in 9h"). */
export function formatTimeUntilCycleReset(now: Date, timeZone: string): string {
  const totalMinutes = Math.max(1, Math.ceil(msUntilNextCycleReset(now, timeZone) / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours <= 0) return `in ${mins}m`;
  if (mins === 0) return `in ${hours}h`;
  return `in ${hours}h ${mins}m`;
}

/** True between 06:00 and 18:59 in the formatted `HH:MM` clock string. */
export function isDaylightTime(hhmm: string): boolean {
  const hour = Number(hhmm.slice(0, 2));
  return Number.isFinite(hour) && hour >= 6 && hour < 19;
}

export interface QuestCounts {
  dailyDone: number;
  dailyTotal: number;
  allDailyDone: boolean;
  totalDone: number;
  total: number;
}

/** Computes daily and overall quest completion counts. */
export function computeQuestCounts(quests: readonly QuestDTO[]): QuestCounts {
  let dailyDone = 0;
  let dailyTotal = 0;
  let totalDone = 0;
  for (const q of quests) {
    const done = Boolean(q.completedAt);
    if (done) totalDone += 1;
    if (q.scope === "daily") {
      dailyTotal += 1;
      if (done) dailyDone += 1;
    }
  }
  return {
    dailyDone,
    dailyTotal,
    allDailyDone: dailyTotal > 0 && dailyDone === dailyTotal,
    totalDone,
    total: quests.length,
  };
}

/** Human-readable next evolution / radiant flair milestone target for the Pet Status sheet. */
export function nextEvolutionTarget(
  stage: PetStage,
  level: number,
  isRadiant: boolean,
): string {
  if (stage === "egg") {
    return "Hatches into Duckling at Lv. 1";
  }
  const idx = PET_STAGES.indexOf(stage);
  const nextStage = idx >= 0 ? PET_STAGES[idx + 1] : undefined;
  if (nextStage) {
    return `Next evolution: ${STAGE_FULL_NAME[nextStage]} at Lv. ${STAGE_UNLOCK_LEVELS[nextStage]}`;
  }
  if (!isRadiant && level < RADIANT_FLAIR_LEVEL) {
    return `Next flair: Radiant Crown at Lv. ${RADIANT_FLAIR_LEVEL}`;
  }
  return "Radiant Flair unlocked! Maximum cozy glow";
}

export type QuestActionTarget = "checkin" | "photo" | "moment" | "focusDuck" | "focusEgg";

export interface QuestActionMeta {
  target: QuestActionTarget;
  label: string;
  tone: "butter" | "sage" | "cream";
}

/** Returns the 1-tap shortcut button for an incomplete quest, or null when completed or waiting on partner. */
export function questActionMeta(
  quest: QuestDTO,
  opts: { isEgg: boolean; mineFed: boolean; petName: string },
): QuestActionMeta | null {
  if (quest.completedAt) return null;

  if (opts.isEgg) {
    return { target: "focusEgg", label: "Warm Egg 🔥", tone: "butter" };
  }

  switch (quest.questKey) {
    case "full_bowl":
      return opts.mineFed
        ? null
        : { target: "checkin", label: "Feed Bowl 🌾", tone: "butter" };
    case "drop_photo":
      return { target: "photo", label: "Add Photo 📸", tone: "sage" };
    case "morning_note":
      return { target: "checkin", label: "Write Note 💌", tone: "butter" };
    case "weekly_moment":
      return { target: "moment", label: "Log Moment 🎬", tone: "sage" };
    case "pet_three_times":
      return { target: "focusDuck", label: `Pet ${opts.petName} 💛`, tone: "cream" };
    default:
      return null;
  }
}

/** Compact countdown text for the 1F wall calendar header. */
export function calendarHeaderLabel(phase: string, daysLeft: number): string {
  if (phase === "reunion") return "🎉";
  if (phase === "final_24h") return "<1d";
  return `${daysLeft}d`;
}

export interface BoxRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface SpeechBubbleObstacle {
  id: string;
  rect: BoxRect;
  /** True for 1F diegetic badges (clocks, calendar, envelope) that must never be covered. */
  isBadge: boolean;
}

export interface SpeechBubblePlacement {
  left: number;
  top: number;
  tailLeft: number;
  tailSide: "bottom" | "top";
  occludedBadgeIds: string[];
}

export function rectOverlapArea(a: BoxRect, b: BoxRect): number {
  const ox = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const oy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  return ox * oy;
}

function expandRect(r: BoxRect, pad: number): BoxRect {
  return { left: r.left - pad, top: r.top - pad, right: r.right + pad, bottom: r.bottom + pad };
}

/** True when a pet stands at or approaches the 1F food bowl and care pips should fade out. */
export function isDuckNearBowl(
  room: RoomId,
  activity: string,
  pos: { x: number; y: number },
): boolean {
  if (room !== "living") return false;
  return activity === "eating" || (pos.x < 43.2 && pos.y > 82.8);
}

/**
 * Places the duck speech bubble with multi-badge collision avoidance:
 * 1) Centered above duck
 * 2) Nudged horizontally away from overlapped badges (center clamped inside 12%..88%)
 * 3) Below the duck (and EXP plate) when top space is crowded
 * 4) Near-badge vertical escape bands
 * Falls back to the minimum-overlap placement and reports any still-covered badges.
 */
export function computeSpeechBubblePlacement(input: {
  wrapW: number;
  wrapH: number;
  duckCenterX: number;
  duckTopY: number;
  duckClearBottomY: number;
  bubbleW: number;
  bubbleH: number;
  obstacles: readonly SpeechBubbleObstacle[];
  avoidBottomPx?: number;
}): SpeechBubblePlacement {
  const {
    wrapW,
    wrapH,
    duckCenterX,
    duckTopY,
    duckClearBottomY,
    bubbleW,
    bubbleH,
    obstacles,
  } = input;
  const avoidBottomPx = input.avoidBottomPx ?? 8;
  const edgePad = 8;
  const gap = 5;

  const clampLeft = (rawLeft: number): number => {
    const boxMin = edgePad;
    const boxMax = Math.max(boxMin, wrapW - bubbleW - edgePad);
    const centerMin = wrapW * 0.12 - bubbleW / 2;
    const centerMax = wrapW * 0.88 - bubbleW / 2;
    const minLeft = Math.max(boxMin, centerMin);
    const maxLeft = Math.min(boxMax, centerMax);
    if (minLeft > maxLeft) return Math.max(boxMin, Math.min(boxMax, rawLeft));
    return Math.max(minLeft, Math.min(maxLeft, rawLeft));
  };
  const clampTop = (rawTop: number): number => {
    const minTop = edgePad;
    const maxTop = Math.max(minTop, wrapH - bubbleH - avoidBottomPx);
    return Math.max(minTop, Math.min(maxTop, rawTop));
  };

  const makeRect = (left: number, top: number): BoxRect => ({
    left,
    top,
    right: left + bubbleW,
    bottom: top + bubbleH,
  });

  const badgeObs = obstacles.filter((o) => o.isBadge);
  const softObs = obstacles.filter((o) => !o.isBadge);

  const aboveY = clampTop(duckTopY - bubbleH - gap);
  const belowY = clampTop(duckClearBottomY + gap);
  const baseLeft = clampLeft(duckCenterX - bubbleW / 2);

  const candidates: Array<{ left: number; top: number }> = [];
  const seen = new Set<string>();
  const push = (rawLeft: number, rawTop: number) => {
    const left = clampLeft(rawLeft);
    const top = clampTop(rawTop);
    const key = `${Math.round(left)}:${Math.round(top)}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ left, top });
  };

  // (1) Centered above duck
  push(baseLeft, aboveY);

  // (2) Nudged horizontally away from any overlapped badge (above duck)
  const baseRect = makeRect(baseLeft, aboveY);
  const overlappingAtBase = badgeObs.filter(
    (o) => rectOverlapArea(baseRect, expandRect(o.rect, 2)) > 0,
  );
  for (const o of overlappingAtBase) {
    push(o.rect.left - bubbleW - gap, aboveY);
    push(o.rect.right + gap, aboveY);
  }
  push(wrapW / 2 - bubbleW / 2, aboveY);
  for (const o of badgeObs) {
    push(o.rect.left - bubbleW - gap, aboveY);
    push(o.rect.right + gap, aboveY);
  }
  push(edgePad, aboveY);
  push(wrapW - bubbleW - edgePad, aboveY);

  // (3) Below the duck (clear of EXP plate & top-wall clocks/calendar/envelope)
  push(baseLeft, belowY);
  for (const o of badgeObs) {
    push(o.rect.left - bubbleW - gap, belowY);
    push(o.rect.right + gap, belowY);
  }
  push(wrapW / 2 - bubbleW / 2, belowY);
  push(edgePad, belowY);
  push(wrapW - bubbleW - edgePad, belowY);

  // (4) Extra vertical clearance bands near badges (just below clocks or above calendar)
  for (const o of badgeObs) {
    push(baseLeft, o.rect.bottom + gap);
    push(wrapW / 2 - bubbleW / 2, o.rect.bottom + gap);
    push(edgePad, o.rect.bottom + gap);
    push(wrapW - bubbleW - edgePad, o.rect.bottom + gap);
    push(baseLeft, o.rect.top - bubbleH - gap);
    push(wrapW / 2 - bubbleW / 2, o.rect.top - bubbleH - gap);
  }

  let best = candidates[0]!;
  let bestBadgeArea = Infinity;
  let bestSoftArea = Infinity;

  for (const c of candidates) {
    const r = makeRect(c.left, c.top);
    let badgeArea = 0;
    for (const o of badgeObs) {
      badgeArea += rectOverlapArea(r, expandRect(o.rect, 2));
    }
    let softArea = 0;
    for (const o of softObs) {
      softArea += rectOverlapArea(r, expandRect(o.rect, 1));
    }
    if (badgeArea === 0 && softArea === 0) {
      best = c;
      bestBadgeArea = 0;
      bestSoftArea = 0;
      break;
    }
    if (
      badgeArea < bestBadgeArea ||
      (badgeArea === bestBadgeArea && softArea < bestSoftArea)
    ) {
      best = c;
      bestBadgeArea = badgeArea;
      bestSoftArea = softArea;
    }
  }

  const finalRect = makeRect(best.left, best.top);
  const occludedBadgeIds: string[] = [];
  for (const o of badgeObs) {
    if (rectOverlapArea(finalRect, o.rect) > 0) {
      occludedBadgeIds.push(o.id);
    }
  }

  const bubbleMidY = best.top + bubbleH / 2;
  const duckMidY = (duckTopY + duckClearBottomY) / 2;
  const tailSide: "bottom" | "top" = bubbleMidY <= duckMidY ? "bottom" : "top";
  const tailLeft = Math.max(14, Math.min(Math.max(14, bubbleW - 14), duckCenterX - best.left));

  return {
    left: best.left,
    top: best.top,
    tailLeft,
    tailSide,
    occludedBadgeIds,
  };
}
