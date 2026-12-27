/** Pure room rules shared by the room-state service and its tests. No database access. */

import type { PartnerSlug, StoredActivityType, StoredPetStage } from "@/db/schema";
import type { ActionFeedback, PromptDTO } from "@/lib/api-types";
import type { ChapterState } from "@/lib/game/countdown";
import {
  RADIANT_FLAIR_LEVEL,
  type ActivityType,
  type PetStage,
} from "@/lib/game/progression";
import { visiblePromptAnswers, type PromptAnswers } from "@/lib/game/prompts";
import { ROOMS, effectivePlacement, findRoomSlot, itemSlotKind, type RoomId } from "@/lib/room-slots";
import { badRequest } from "./errors";

/** Activities that fill a partner's half of the bowl. Tap-to-pet and bonus treats/gifts are not core feeds. */
export const FEEDING_ACTIVITY_TYPES = ["checkin", "photo", "prompt", "moment"] as const satisfies readonly ActivityType[];

export function isFeedingActivity(type: StoredActivityType): boolean {
  return (FEEDING_ACTIVITY_TYPES as readonly string[]).includes(type);
}

export function otherSlug(slug: PartnerSlug): PartnerSlug {
  return slug === "you" ? "partner" : "you";
}

/** Slots where only one item may be equipped per pet at a time. Shelf souvenirs stack. */
export const EXCLUSIVE_SLOTS: readonly string[] = ["head", "neck"];

export function isExclusiveSlot(slot: string | null): boolean {
  return slot !== null && EXCLUSIVE_SLOTS.includes(slot);
}

export interface EquipCandidate {
  itemKey: string;
  slot: string | null;
  unlocked: boolean;
  isEquipped: boolean;
}

/**
 * Equip-flag changes for equipping or unequipping `itemKey`.
 * Equipping an item in an exclusive slot takes the others in that slot off.
 */
export function planEquipChanges(
  items: readonly EquipCandidate[],
  itemKey: string,
  equip: boolean,
): { itemKey: string; isEquipped: boolean }[] {
  const target = items.find((item) => item.itemKey === itemKey);
  if (!target) return [];
  const changes: { itemKey: string; isEquipped: boolean }[] = [];
  if (target.isEquipped !== equip) changes.push({ itemKey, isEquipped: equip });
  if (equip && isExclusiveSlot(target.slot)) {
    for (const item of items) {
      if (item.itemKey !== itemKey && item.slot === target.slot && item.isEquipped) {
        changes.push({ itemKey: item.itemKey, isEquipped: false });
      }
    }
  }
  return changes;
}

export interface PlacementCandidate {
  itemKey: string;
  name: string;
  category: string;
  /** Hats: head/neck. Souvenirs: default shelf_N. Furniture: its DecorSlotKind. */
  slot: string | null;
  unlocked: boolean;
  isEquipped: boolean;
  placedRoom: RoomId | null;
  placedSlot: string | null;
}

export interface ItemChange {
  itemKey: string;
  isEquipped: boolean;
  placedRoom: RoomId | null;
  placedSlot: string | null;
}

/**
 * Changes for placing `itemKey` into `(room, slotId)`. Validates the slot exists
 * and fits the item's slot kind, and sends whatever already sat there (by
 * effective placement, so default-shelf souvenirs count) back to the inventory.
 * Displaced items come first, then the placed item.
 */
export function planPlacement(
  items: readonly PlacementCandidate[],
  itemKey: string,
  room: RoomId,
  slotId: string,
): ItemChange[] {
  const target = items.find((item) => item.itemKey === itemKey);
  if (!target) throw badRequest("That item isn't in the shop.");
  if (!target.unlocked) throw badRequest(`Unlock the ${target.name} first.`);
  const slot = findRoomSlot(room, slotId);
  if (!slot) throw badRequest(`That spot isn't in the ${ROOMS[room]?.label ?? "room"}.`);
  const kind = itemSlotKind(target);
  if (!kind) throw badRequest(`The ${target.name} can't be placed in a room.`);
  if (kind !== slot.kind) {
    throw badRequest(`The ${target.name} needs a ${kind} spot, and ${slot.label} is a ${slot.kind} spot.`);
  }

  const changes: ItemChange[] = [];
  for (const item of items) {
    if (item.itemKey === itemKey) continue;
    const at = effectivePlacement(item);
    if (at && at.room === room && at.slot === slotId) {
      changes.push({ itemKey: item.itemKey, isEquipped: false, placedRoom: null, placedSlot: null });
    }
  }
  if (!target.isEquipped || target.placedRoom !== room || target.placedSlot !== slotId) {
    changes.push({ itemKey, isEquipped: true, placedRoom: room, placedSlot: slotId });
  }
  return changes;
}

/** Puts an item away: unequipped and out of any room slot. */
export function planUnequip(items: readonly PlacementCandidate[], itemKey: string): ItemChange[] {
  const target = items.find((item) => item.itemKey === itemKey);
  if (!target || (!target.isEquipped && target.placedRoom === null && target.placedSlot === null)) return [];
  return [{ itemKey, isEquipped: false, placedRoom: null, placedSlot: null }];
}

/** Milestone keys earned by pet growth and streak length. */
export function progressMilestoneKeys(input: {
  stage: PetStage;
  level: number;
  longestStreak: number;
}): string[] {
  const keys: string[] = [];
  const rank: Record<PetStage, number> = { egg: 0, duckling: 1, young: 2, teen: 3, adult: 4 };
  const r = rank[input.stage];
  if (r >= 1) keys.push("egg_hatch");
  if (r >= 2) keys.push("stage_young");
  if (r >= 3) keys.push("stage_teen");
  if (r >= 4) keys.push("stage_adult");
  if (r >= 4 && input.level >= RADIANT_FLAIR_LEVEL) keys.push("radiant_flair");
  if (input.longestStreak >= 7) keys.push("streak_7");
  if (input.longestStreak >= 30) keys.push("streak_30");
  return keys;
}

const SOUVENIR_MILESTONES: Readonly<Record<string, string>> = {
  souvenir_bagel: "day_30_souvenir",
  souvenir_maple_leaf: "day_60_souvenir",
  souvenir_golden_duck: "halfway",
  souvenir_metro_ticket: "day_120_souvenir",
  souvenir_mini_poutine: "day_150_souvenir",
};

/** Milestone keys reached by the chapter timeline alone. */
export function countdownMilestoneKeys(
  countdown: Pick<ChapterState, "souvenirsUnlocked" | "halfwayReached" | "phase">,
): string[] {
  const keys: string[] = [];
  for (const itemKey of countdown.souvenirsUnlocked) {
    const key = SOUVENIR_MILESTONES[itemKey];
    if (key) keys.push(key);
  }
  if (countdown.halfwayReached && !keys.includes("halfway")) keys.push("halfway");
  if (countdown.phase === "reunion") keys.push("reunion");
  return keys;
}

export function isUnseenEvolution(
  stage: StoredPetStage,
  stageSeenBy: readonly string[],
  viewer: PartnerSlug,
): boolean {
  return stage !== "egg" && stage !== "baby" && !stageSeenBy.includes(viewer);
}

export interface NoteCandidate {
  partnerSlug: PartnerSlug;
  partnerName: string;
  note: string | null;
  mood: string | null;
  createdAt: Date;
}

export const PARTNER_NOTE_PRIORITY_MS = 24 * 60 * 60 * 1000;

/**
 * The speech-bubble note: the other partner's newest note if it is under 24h
 * old, otherwise the newest note from either partner.
 */
export function pickLatestPartnerNote<T extends NoteCandidate>(
  candidates: readonly T[],
  viewer: PartnerSlug,
  now: Date,
): (T & { note: string }) | null {
  const withNotes = candidates
    .filter((c): c is T & { note: string } => typeof c.note === "string" && c.note.trim().length > 0)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const other = otherSlug(viewer);
  const fromPartner = withNotes.find(
    (c) => c.partnerSlug === other && now.getTime() - c.createdAt.getTime() <= PARTNER_NOTE_PRIORITY_MS,
  );
  return fromPartner ?? withNotes[0] ?? null;
}

/** Prompt view for one partner, keeping the other answer hidden until the viewer answers or the cycle ends. */
export function toPromptDTO(
  entry: { id: string; cycleDate: string; promptText: string; answers: PromptAnswers },
  viewer: PartnerSlug,
  cycleOver = false,
): PromptDTO {
  const activeAnswers: PromptAnswers = {
    ...(entry.answers?.you ? { you: entry.answers.you } : {}),
    ...(entry.answers?.partner ? { partner: entry.answers.partner } : {}),
  };
  const visible = visiblePromptAnswers(activeAnswers, viewer, cycleOver);
  const theirsRaw = activeAnswers[otherSlug(viewer)] ?? null;
  return {
    id: entry.id,
    cycleDate: entry.cycleDate,
    promptText: entry.promptText,
    yourAnswer: visible.mine,
    partnerAnswered: theirsRaw !== null,
    partnerAnswer: visible.theirs,
  };
}

const ACTIVITY_LABELS: Readonly<Record<ActivityType, string>> = {
  checkin: "check-ins",
  photo: "photo drops",
  prompt: "prompt answers",
  moment: "shared moments",
  pet: "head pats",
};

/** Friendly feedback line for a logged activity. */
export function activityMessage(input: {
  type: ActivityType;
  capped: boolean;
  hatched: boolean;
  expEarned: number;
  starsEarned: number;
  evolvedTo: PetStage | null;
  leveledUp: boolean;
  newLevel: number;
  completedQuests: readonly string[];
}): string {
  const parts: string[] = [];
  if (input.type === "pet") parts.push("Quack! Your companion loved that.");
  else if (input.type === "photo") parts.push("Photo saved to your memories.");
  else if (input.type === "moment") parts.push("Shared moment logged. Feast time!");
  else if (input.type === "prompt") parts.push("Answer saved.");
  else parts.push("Checked in. Your half of the bowl is full.");

  if (!input.hatched) {
    parts.push("Warm the egg together to start earning EXP.");
  } else if (input.capped) {
    parts.push(`You've reached today's EXP cap for ${ACTIVITY_LABELS[input.type]}, so this one is just for memories.`);
  }
  if (input.completedQuests.length > 0) parts.push(`Quest complete: ${input.completedQuests.join(", ")}!`);
  if (input.evolvedTo) parts.push(`Your duck evolved into a ${stageLabel(input.evolvedTo)}!`);
  else if (input.leveledUp) parts.push(`Level up! Lv. ${input.newLevel}.`);
  return parts.join(" ");
}

export function stageLabel(stage: StoredPetStage): string {
  switch (stage) {
    case "egg":
      return "Egg";
    case "duckling":
      return "Duckling";
    case "young":
      return "Young Duckling";
    case "teen":
      return "Teen Duck";
    case "adult":
      return "Adult Duck";
    case "baby":
      return "Baby Companion";
    case "grown":
      return "Grown Companion";
  }
}

export function emptyFeedback(message: string, newLevel: number): ActionFeedback {
  return {
    expEarned: 0,
    starsEarned: 0,
    leveledUp: false,
    newLevel,
    evolvedTo: null,
    completedQuests: [],
    message,
  };
}
