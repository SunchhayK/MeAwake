/**
 * Room, wing, and decor slot definitions shared by the server and client components.
 * Browser-safe: no Drizzle or Node imports.
 */

export type WingId = "cottage" | "annex";

export const WING_IDS: readonly WingId[] = ["cottage", "annex"];

export type RoomId = "living" | "loft" | "garden" | "courtyard" | "kitchen" | "observatory";

export const ROOM_IDS: readonly RoomId[] = [
  "living",
  "loft",
  "garden",
  "courtyard",
  "kitchen",
  "observatory",
];

export interface WingMeta {
  id: WingId;
  label: string;
  shortLabel: string;
  /** Top-to-bottom floor order (3F -> 2F -> 1F). */
  rooms: readonly RoomId[];
}

export const WINGS: Readonly<Record<WingId, WingMeta>> = {
  cottage: {
    id: "cottage",
    label: "Main Cottage",
    shortLabel: "West Wing",
    rooms: ["garden", "loft", "living"],
  },
  annex: {
    id: "annex",
    label: "Yard & Annex",
    shortLabel: "East Wing",
    rooms: ["observatory", "kitchen", "courtyard"],
  },
};

export interface RoomMeta {
  id: RoomId;
  wing: WingId;
  floor: 1 | 2 | 3;
  label: string;
  shortLabel: string;
  icon: string;
}

export const ROOMS: Readonly<Record<RoomId, RoomMeta>> = {
  living: { id: "living", wing: "cottage", floor: 1, label: "1F Living", shortLabel: "Living", icon: "🛋️" },
  loft: { id: "loft", wing: "cottage", floor: 2, label: "2F Loft", shortLabel: "Loft", icon: "🛏️" },
  garden: { id: "garden", wing: "cottage", floor: 3, label: "3F Garden", shortLabel: "Garden", icon: "🌿" },
  courtyard: { id: "courtyard", wing: "annex", floor: 1, label: "1F Courtyard", shortLabel: "Courtyard", icon: "🧺" },
  kitchen: { id: "kitchen", wing: "annex", floor: 2, label: "2F Kitchen", shortLabel: "Kitchen", icon: "🍳" },
  observatory: { id: "observatory", wing: "annex", floor: 3, label: "3F Observatory", shortLabel: "Observatory", icon: "🔭" },
};

const ADJACENT_ROOMS: Readonly<Record<RoomId, RoomId>> = {
  living: "courtyard",
  courtyard: "living",
  loft: "kitchen",
  kitchen: "loft",
  garden: "observatory",
  observatory: "garden",
};

export type DecorSlotKind = "floor" | "wall" | "rug" | "pond" | "shelf";

export const DECOR_SLOT_KINDS: readonly DecorSlotKind[] = ["floor", "wall", "rug", "pond", "shelf"];

export interface RoomSlot {
  /** Unique within its room, not across rooms (e.g. both loft and garden have `floor_left`). */
  id: string;
  room: RoomId;
  kind: DecorSlotKind;
  label: string;
}

export const ROOM_SLOTS: readonly RoomSlot[] = [
  // West Wing: Main Cottage (16 existing slots, unchanged)
  { id: "floor_right_front", room: "living", kind: "floor", label: "Front right floor" },
  { id: "wall_right_upper", room: "living", kind: "wall", label: "Upper right wall" },
  { id: "shelf_1", room: "living", kind: "shelf", label: "Shelf 1" },
  { id: "shelf_2", room: "living", kind: "shelf", label: "Shelf 2" },
  { id: "shelf_3", room: "living", kind: "shelf", label: "Shelf 3" },
  { id: "shelf_4", room: "living", kind: "shelf", label: "Shelf 4" },

  { id: "floor_left", room: "loft", kind: "floor", label: "Left floor" },
  { id: "floor_right", room: "loft", kind: "floor", label: "Right floor" },
  { id: "wall_left", room: "loft", kind: "wall", label: "Left wall" },
  { id: "wall_right", room: "loft", kind: "wall", label: "Right wall" },
  { id: "rug", room: "loft", kind: "rug", label: "Rug" },

  { id: "floor_left", room: "garden", kind: "floor", label: "Left patio" },
  { id: "floor_front", room: "garden", kind: "floor", label: "Front patio" },
  { id: "pond", room: "garden", kind: "pond", label: "Pond" },
  { id: "wall_left", room: "garden", kind: "wall", label: "Left fence" },
  { id: "wall_right", room: "garden", kind: "wall", label: "Right fence" },

  // East Wing: Yard & Annex (14 new slots, 30 total)
  { id: "floor_lawn", room: "courtyard", kind: "floor", label: "Lawn spot" },
  { id: "floor_porch", room: "courtyard", kind: "floor", label: "Porch step" },
  { id: "wall_fence_left", room: "courtyard", kind: "wall", label: "Left fence" },
  { id: "wall_fence_right", room: "courtyard", kind: "wall", label: "Right fence" },
  { id: "rug", room: "courtyard", kind: "rug", label: "Picnic lawn spot" },

  { id: "floor_left", room: "kitchen", kind: "floor", label: "Left counter floor" },
  { id: "floor_right", room: "kitchen", kind: "floor", label: "Right nook floor" },
  { id: "wall_left", room: "kitchen", kind: "wall", label: "Left wall" },
  { id: "wall_right", room: "kitchen", kind: "wall", label: "Right wall" },
  { id: "rug", room: "kitchen", kind: "rug", label: "Kitchen rug" },

  { id: "floor_left", room: "observatory", kind: "floor", label: "Left terrace" },
  { id: "floor_front", room: "observatory", kind: "floor", label: "Front terrace" },
  { id: "wall_railing", room: "observatory", kind: "wall", label: "Railing" },
  { id: "rug", room: "observatory", kind: "rug", label: "Stargazing mat" },
];

export function isWingId(value: unknown): value is WingId {
  return typeof value === "string" && (WING_IDS as readonly string[]).includes(value);
}

export function isRoomId(value: unknown): value is RoomId {
  return typeof value === "string" && (ROOM_IDS as readonly string[]).includes(value);
}

export function isDecorSlotKind(value: unknown): value is DecorSlotKind {
  return typeof value === "string" && (DECOR_SLOT_KINDS as readonly string[]).includes(value);
}

export function wingForRoom(room: RoomId): WingId {
  return ROOMS[room].wing;
}

export function roomsInWing(wing: WingId): readonly RoomId[] {
  return WINGS[wing].rooms;
}

export function adjacentRoomAcrossWing(room: RoomId): RoomId {
  return ADJACENT_ROOMS[room];
}

export function slotsForRoom(room: RoomId): RoomSlot[] {
  return ROOM_SLOTS.filter((slot) => slot.room === room);
}

export function findRoomSlot(room: string | null | undefined, slotId: string | null | undefined): RoomSlot | null {
  if (!room || !slotId) return null;
  return ROOM_SLOTS.find((slot) => slot.room === room && slot.id === slotId) ?? null;
}

/**
 * The decor slot kind an item fits into, or null when it can't be placed.
 * Furniture stores its kind in `room_items.slot`; souvenirs keep their default
 * `shelf_N` slot and fit any shelf. Hats and props are never placed.
 */
export function itemSlotKind(item: { category: string; slot: string | null }): DecorSlotKind | null {
  if (item.category === "furniture") return isDecorSlotKind(item.slot) ? item.slot : null;
  if (item.category === "souvenir") return "shelf";
  return null;
}

export function canPlaceInSlot(
  item: { category: string; slot: string | null },
  room: string | null | undefined,
  slotId: string | null | undefined,
): boolean {
  const kind = itemSlotKind(item);
  const target = findRoomSlot(room, slotId);
  return kind !== null && target !== null && target.kind === kind;
}

/**
 * Where an equipped item actually shows up. Explicit placement wins; an
 * equipped souvenir without one sits on its default living-room shelf slot.
 */
export function effectivePlacement(item: {
  category: string;
  slot: string | null;
  isEquipped: boolean;
  placedRoom: RoomId | null;
  placedSlot: string | null;
}): { room: RoomId; slot: string } | null {
  if (!item.isEquipped) return null;
  if (item.placedRoom && item.placedSlot) return { room: item.placedRoom, slot: item.placedSlot };
  if (item.category === "souvenir" && findRoomSlot("living", item.slot)) {
    return { room: "living", slot: item.slot! };
  }
  return null;
}
