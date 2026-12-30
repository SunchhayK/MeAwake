/**
 * Placement data for sprites overlaid on the unified 3-story isometric cottage
 * `/assets/house-cottage.png` (756x1344, 9:16 portrait).
 *
 * Horizontal coordinates (`x`, `left`, `size`/`width`) are percentages of 756px.
 * Vertical coordinates (`y`, `top`, `bottom`, `height`) are percentages of 1344px.
 * For any square sprite (`aspect-square`, width = `size`% of 756), its rendered
 * height in `%` of the cottage height is `size * COTTAGE_WH_RATIO` (`0.5625`).
 */

import type { CSSProperties } from "react";
import type { PetStage } from "@/lib/game/progression";
import { SPECIES_CATALOG, type CompanionStage, type PetSpecies } from "@/lib/pets";
import { wingForRoom, type RoomId } from "@/lib/room-slots";
import type { ObstacleEllipse } from "./duck-ai";

export const COTTAGE_WIDTH = 756;
export const COTTAGE_HEIGHT = 1344;
export const COTTAGE_WH_RATIO = COTTAGE_WIDTH / COTTAGE_HEIGHT; // 0.5625
export const COTTAGE_HW_RATIO = COTTAGE_HEIGHT / COTTAGE_WIDTH; // 1.7777...

export const COTTAGE_IMAGE = "/assets/house-cottage.png";
export const ANNEX_IMAGE = "/assets/house-annex.png";
export const HOUSE_LAYER_BED_RIM = "/assets/house-layers/bed-front-rim.png";
export const HOUSE_LAYER_PLANT = "/assets/house-layers/plant.png";
export const HOUSE_LAYER_CALENDAR = "/assets/house-layers/calendar.png";
export const HOUSE_LAYER_LEFT_WINDOW_FRAME = "/assets/house-layers/left-window-frame.png";
export const ROOM_BACKDROP = "#EEF6EB";

/** Background image for the wing containing `room` (both wings share 756x1344 + COTTAGE_ZOOM). */
export function wingImageForRoom(room: RoomId): string {
  return wingForRoom(room) === "annex" ? ANNEX_IMAGE : COTTAGE_IMAGE;
}

/**
 * The cottage art spans x ≈ 17%..82.4% and y ≈ 4.24%..94.79%.
 * Zooming the plane to 126% width (centered at -13%) makes the connected
 * 3-story building fill mobile viewports edge-to-edge while keeping a clean
 * gutter on the left for subtle 3F / 2F / 1F architectural labels.
 * Outer container aspectRatio is 100 / 213, plane top offset is -2.6% of container height.
 */
export const COTTAGE_ZOOM = {
  widthPct: 126,
  leftPct: -13,
  containerAspectPct: 213,
  topOffsetPct: -2.6,
} as const;

export interface FloorBand {
  yMin: number;
  yMax: number;
  centerY: number;
  floorCenterY: number;
}

/** Exact vertical bands (% of 1344) for scroll-to-floor, IntersectionObserver, and "Find Pet". */
export const FLOOR_BANDS: Readonly<Record<RoomId, FloorBand>> = {
  garden: { yMin: 4.32, yMax: 45.54, centerY: 25.67, floorCenterY: 36.83 },
  loft: { yMin: 38.69, yMax: 68.6, centerY: 54.69, floorCenterY: 59.52 },
  living: { yMin: 63.24, yMax: 95.61, centerY: 79.99, floorCenterY: 84.23 },
  observatory: { yMin: 10.0, yMax: 45.0, centerY: 28.0, floorCenterY: 34.5 },
  kitchen: { yMin: 42.0, yMax: 69.0, centerY: 55.5, floorCenterY: 59.8 },
  courtyard: { yMin: 68.0, yMax: 95.5, centerY: 82.0, floorCenterY: 84.8 },
};

export interface FloorAnchor {
  /** Horizontal center, % of cottage width (756). */
  x: number;
  /** Where the sprite's visible content should touch the floor/shelf, % of cottage height (1344). */
  bottom: number;
  /** Rendered sprite box width, % of cottage width (756). */
  size: number;
  /** Share of the sprite box below the visible content (transparent padding). */
  padBottom: number;
}

/** Turns an anchor into aspect-corrected absolute-position styles inside the 756x1344 cottage plane. */
export function anchorStyle(a: FloorAnchor): CSSProperties {
  const heightPct = a.size * COTTAGE_WH_RATIO;
  return {
    left: `${a.x - a.size / 2}%`,
    top: `${a.bottom - heightPct * (1 - a.padBottom)}%`,
    width: `${a.size}%`,
  };
}

const PROP_PAD = (contentBottom: number) => 1 - contentBottom / 128;
export const DUCK_PAD = 1 - 248 / 256;

export const BOWL_ANCHOR: FloorAnchor = { x: 35.45, bottom: 86.61, size: 10.5, padBottom: PROP_PAD(119) };
export const SUITCASE_ANCHOR: FloorAnchor = { x: 29.37, bottom: 84.38, size: 8.8, padBottom: PROP_PAD(118) };

/** Four spots along the 1F left-wall wooden shelf. */
export const SHELF_ANCHORS: readonly FloorAnchor[] = [
  { x: 41.2, bottom: 71.4, size: 3.4, padBottom: PROP_PAD(118) },
  { x: 43.0, bottom: 70.9, size: 3.4, padBottom: PROP_PAD(118) },
  { x: 44.8, bottom: 70.4, size: 3.4, padBottom: PROP_PAD(118) },
  { x: 46.6, bottom: 69.9, size: 3.4, padBottom: PROP_PAD(118) },
];

export function shelfAnchorFor(slot: string | null, fallbackIndex: number): FloorAnchor {
  const match = slot?.match(/^shelf_(\d+)$/);
  const index = match ? Number(match[1]) - 1 : fallbackIndex;
  return SHELF_ANCHORS[Math.min(SHELF_ANCHORS.length - 1, Math.max(0, index))] ?? SHELF_ANCHORS[0]!;
}

/** Exact placement coordinates (% of 756x1344 wing art) for all 30 slots in ROOM_SLOTS. */
export const DECOR_SLOT_ANCHORS: Readonly<Record<string, FloorAnchor>> = {
  // West Wing: 1F Living
  "living:floor_right_front": { x: 63.23, bottom: 86.61, size: 11.4, padBottom: PROP_PAD(119) },
  "living:wall_right_upper": { x: 71.6, bottom: 71.2, size: 11.0, padBottom: PROP_PAD(119) },
  "living:shelf_1": SHELF_ANCHORS[0]!,
  "living:shelf_2": SHELF_ANCHORS[1]!,
  "living:shelf_3": SHELF_ANCHORS[2]!,
  "living:shelf_4": SHELF_ANCHORS[3]!,

  // West Wing: 2F Loft
  "loft:floor_left": { x: 34.13, bottom: 61.16, size: 11.4, padBottom: PROP_PAD(119) },
  "loft:floor_right": { x: 61.9, bottom: 61.76, size: 11.4, padBottom: PROP_PAD(119) },
  "loft:wall_left": { x: 31.0, bottom: 48.8, size: 11.2, padBottom: PROP_PAD(119) },
  "loft:wall_right": { x: 69.2, bottom: 50.8, size: 11.2, padBottom: PROP_PAD(119) },
  "loft:rug": { x: 49.74, bottom: 62.6, size: 25.5, padBottom: PROP_PAD(119) },

  // West Wing: 3F Garden
  "garden:floor_left": { x: 38.6, bottom: 36.4, size: 11.2, padBottom: PROP_PAD(119) },
  "garden:floor_front": { x: 52.5, bottom: 42.6, size: 10.6, padBottom: PROP_PAD(119) },
  "garden:pond": { x: 55.03, bottom: 36.2, size: 11.2, padBottom: PROP_PAD(119) },
  "garden:wall_left": { x: 41.01, bottom: 29.46, size: 11.0, padBottom: PROP_PAD(119) },
  "garden:wall_right": { x: 69.84, bottom: 32.29, size: 11.0, padBottom: PROP_PAD(119) },

  // East Wing: 1F Courtyard
  "courtyard:floor_lawn": { x: 64.5, bottom: 85.2, size: 11.2, padBottom: PROP_PAD(119) },
  "courtyard:floor_porch": { x: 35.5, bottom: 86.4, size: 10.8, padBottom: PROP_PAD(119) },
  "courtyard:wall_fence_left": { x: 36.2, bottom: 77.6, size: 10.6, padBottom: PROP_PAD(119) },
  "courtyard:wall_fence_right": { x: 66.5, bottom: 78.2, size: 10.8, padBottom: PROP_PAD(119) },
  "courtyard:rug": { x: 52.5, bottom: 88.2, size: 25.0, padBottom: PROP_PAD(119) },

  // East Wing: 2F Kitchen
  "kitchen:floor_left": { x: 41.8, bottom: 63.0, size: 10.8, padBottom: PROP_PAD(119) },
  "kitchen:floor_right": { x: 63.0, bottom: 61.2, size: 11.2, padBottom: PROP_PAD(119) },
  "kitchen:wall_left": { x: 42.5, bottom: 48.0, size: 10.6, padBottom: PROP_PAD(119) },
  "kitchen:wall_right": { x: 71.0, bottom: 52.2, size: 10.8, padBottom: PROP_PAD(119) },
  "kitchen:rug": { x: 52.0, bottom: 63.0, size: 24.5, padBottom: PROP_PAD(119) },

  // East Wing: 3F Observatory
  "observatory:floor_left": { x: 34.5, bottom: 35.2, size: 10.8, padBottom: PROP_PAD(119) },
  "observatory:floor_front": { x: 59.0, bottom: 35.6, size: 10.8, padBottom: PROP_PAD(119) },
  "observatory:wall_railing": { x: 64.2, bottom: 25.0, size: 10.4, padBottom: PROP_PAD(118) },
  "observatory:rug": { x: 49.8, bottom: 36.3, size: 19.0, padBottom: PROP_PAD(119) },
};

/** Per-item visual sizing, bottom padding, opaque sprite hitboxes (% of 128x128), and obstacle radii. */
const DECOR_ITEM_METRICS: Readonly<
  Record<
    string,
    { size: number; padBottom: number; hitbox: HitboxPct; obsRx?: number; obsRy?: number }
  >
> = {
  decor_lamp: {
    size: 10.2,
    padBottom: PROP_PAD(119),
    hitbox: { left: 26.6, top: 7.0, width: 46.9, height: 85.9 },
    obsRx: 3.0,
    obsRy: 0.95,
  },
  decor_plushie: {
    size: 9.2,
    padBottom: PROP_PAD(119),
    hitbox: { left: 17.2, top: 13.3, width: 64.8, height: 79.7 },
    obsRx: 2.8,
    obsRy: 0.95,
  },
  decor_bookshelf: {
    size: 13.0,
    padBottom: PROP_PAD(119),
    hitbox: { left: 16.4, top: 7.0, width: 67.2, height: 85.9 },
    obsRx: 4.0,
    obsRy: 1.25,
  },
  decor_armchair: {
    size: 13.4,
    padBottom: PROP_PAD(119),
    hitbox: { left: 10.9, top: 7.0, width: 78.1, height: 85.9 },
    obsRx: 4.2,
    obsRy: 1.35,
  },
  decor_record_player: {
    size: 10.8,
    padBottom: PROP_PAD(119),
    hitbox: { left: 7.0, top: 21.1, width: 85.9, height: 71.9 },
    obsRx: 3.6,
    obsRy: 1.15,
  },
  decor_tea_set: {
    size: 10.4,
    padBottom: PROP_PAD(119),
    hitbox: { left: 5.5, top: 35.9, width: 89.1, height: 57.0 },
    obsRx: 3.4,
    obsRy: 1.05,
  },
  decor_lantern: {
    size: 10.6,
    padBottom: PROP_PAD(119),
    hitbox: { left: 25.0, top: 7.0, width: 50.0, height: 85.9 },
    obsRx: 3.0,
    obsRy: 1.0,
  },
  decor_wall_vine: {
    size: 10.6,
    padBottom: PROP_PAD(120),
    hitbox: { left: 25.0, top: 6.2, width: 49.2, height: 87.5 },
  },
  decor_fairy_lights: {
    size: 12.6,
    padBottom: PROP_PAD(101),
    hitbox: { left: 4.7, top: 20.3, width: 90.6, height: 58.6 },
  },
  decor_windchime: {
    size: 10.0,
    padBottom: PROP_PAD(120),
    hitbox: { left: 35.9, top: 6.2, width: 27.3, height: 87.5 },
  },
  decor_flower_rug: {
    size: 25.5,
    padBottom: PROP_PAD(119),
    hitbox: { left: 5.5, top: 43.8, width: 89.1, height: 49.2 },
  },
  decor_floatie: {
    size: 11.2,
    padBottom: PROP_PAD(119),
    hitbox: { left: 7.0, top: 24.2, width: 85.9, height: 68.8 },
  },
  // East Wing & expansion decor (measured from actual 128x128 RGBA PNGs)
  decor_telescope: {
    size: 11.6,
    padBottom: 0.0703,
    hitbox: { left: 12.5, top: 7.0, width: 74.2, height: 85.9 },
    obsRx: 3.4,
    obsRy: 1.05,
  },
  decor_moon_lantern: {
    size: 10.4,
    padBottom: 0.0781,
    hitbox: { left: 23.4, top: 9.4, width: 53.1, height: 82.8 },
  },
  decor_picnic_blanket: {
    size: 25.0,
    padBottom: 0.0703,
    hitbox: { left: 4.7, top: 43.0, width: 90.6, height: 50.0 },
  },
  decor_herb_box: {
    size: 10.8,
    padBottom: 0.0703,
    hitbox: { left: 12.5, top: 8.6, width: 75.0, height: 84.4 },
    obsRx: 3.4,
    obsRy: 1.05,
  },
  decor_tea_kettle: {
    size: 9.8,
    padBottom: 0.0703,
    hitbox: { left: 14.1, top: 13.3, width: 71.9, height: 79.7 },
    obsRx: 2.9,
    obsRy: 0.95,
  },
  decor_picnic_basket: {
    size: 10.6,
    padBottom: 0.0703,
    hitbox: { left: 8.6, top: 10.2, width: 82.8, height: 82.8 },
    obsRx: 3.3,
    obsRy: 1.05,
  },
  decor_star_rug: {
    size: 19.0,
    padBottom: 0.0703,
    hitbox: { left: 4.7, top: 43.8, width: 90.6, height: 49.2 },
  },
  decor_corgi_cushion: {
    size: 10.8,
    padBottom: 0.0703,
    hitbox: { left: 8.6, top: 26.6, width: 82.8, height: 66.4 },
    obsRx: 3.3,
    obsRy: 1.05,
  },
  decor_birdbath: {
    size: 11.4,
    padBottom: 0.0703,
    hitbox: { left: 18.8, top: 7.0, width: 62.5, height: 85.9 },
    obsRx: 3.2,
    obsRy: 1.0,
  },
  decor_paper_lanterns: {
    size: 12.4,
    padBottom: 0.1562,
    hitbox: { left: 5.5, top: 18.8, width: 89.1, height: 65.6 },
  },
};

export const DEFAULT_DECOR_HITBOX: HitboxPct = { left: 10, top: 10, width: 80, height: 80 };

export function decorHitboxPct(itemKey: string): HitboxPct {
  return DECOR_ITEM_METRICS[itemKey]?.hitbox ?? DEFAULT_DECOR_HITBOX;
}

/** Tight hitbox for the visible lower 60% of the 1F food bowl sprite. */
export const BOWL_HITBOX_PCT: HitboxPct = { left: 6, top: 38, width: 88, height: 60 };

export function slotCenterPct(room: RoomId, slotId: string): { x: number; y: number } {
  const a = DECOR_SLOT_ANCHORS[`${room}:${slotId}`];
  if (!a) return { x: 50, y: FLOOR_BANDS[room]?.floorCenterY ?? 84 };
  const heightPct = a.size * COTTAGE_WH_RATIO;
  return { x: a.x, y: a.bottom - heightPct * 0.35 };
}

export function decorItemAnchor(room: RoomId, slotId: string, itemKey: string): FloorAnchor {
  const base = DECOR_SLOT_ANCHORS[`${room}:${slotId}`] ?? { x: 50, bottom: 84, size: 10.5, padBottom: PROP_PAD(119) };
  const metrics = DECOR_ITEM_METRICS[itemKey];
  if (!metrics) return base;
  return {
    x: base.x,
    bottom: base.bottom,
    size: metrics.size,
    padBottom: metrics.padBottom,
  };
}

/** Obstacle ellipse for placed floor furniture so the duck walks cleanly around it. */
export function decorObstacleFor(
  item: { itemKey: string; category: string; slot: string | null },
  room: RoomId,
  slotId: string,
): ObstacleEllipse | null {
  if (item.category !== "furniture" || item.slot !== "floor") return null;
  const anchor = DECOR_SLOT_ANCHORS[`${room}:${slotId}`];
  const metrics = DECOR_ITEM_METRICS[item.itemKey];
  if (!anchor) return null;
  return {
    id: `decor:${room}:${slotId}`,
    cx: anchor.x,
    cy: anchor.bottom - 0.7,
    rx: metrics?.obsRx ?? 3.4,
    ry: metrics?.obsRy ?? 1.05,
  };
}

/** The duck stands on the butter rug; bigger stages get a bigger box (% of 756 width). */
const DUCK_SIZE: Record<PetStage, number> = {
  egg: 15.0,
  duckling: 15.5,
  young: 17.0,
  teen: 18.5,
  adult: 19.5,
};

/** Tight body hitboxes (% of each 256x256 duck sprite) so transparent corners pass taps through. */
export interface HitboxPct {
  left: number;
  top: number;
  width: number;
  height: number;
}

const DUCK_HITBOX: Record<PetStage, HitboxPct> = {
  egg: { left: 17, top: 40, width: 66, height: 57 },
  duckling: { left: 26, top: 31, width: 48, height: 66 },
  young: { left: 22, top: 15, width: 56, height: 82 },
  teen: { left: 15, top: 12, width: 70, height: 85 },
  adult: { left: 13, top: 4, width: 74, height: 93 },
};

export function duckHitboxPct(stage: PetStage): HitboxPct {
  return DUCK_HITBOX[stage];
}

/** Exact closed-eyelid overlay coordinates (inside 256x256 idle sprite, pets facing left). */
export interface SleepEyelidSpec {
  leftEye: { cx: number; cy: number; rx: number; ry: number };
  rightEye: { cx: number; cy: number; rx: number; ry: number };
  featherColor: string;
  /** Optional left-eye fill when coats are asymmetric (e.g. corgi cheek fur). */
  leftFeatherColor?: string;
  /** Optional closed-lid line color for dark coats. */
  lidColor?: string;
}

const SLEEP_EYELIDS: Record<Exclude<PetStage, "egg">, SleepEyelidSpec> = {
  duckling: {
    leftEye: { cx: 80, cy: 118, rx: 6, ry: 8 },
    rightEye: { cx: 114, cy: 122, rx: 7, ry: 9 },
    featherColor: "#FDDE83",
  },
  young: {
    leftEye: { cx: 78, cy: 95, rx: 6, ry: 9 },
    rightEye: { cx: 114, cy: 98, rx: 8, ry: 10 },
    featherColor: "#FBE095",
  },
  teen: {
    leftEye: { cx: 68, cy: 66, rx: 6, ry: 8 },
    rightEye: { cx: 106, cy: 66, rx: 8, ry: 9 },
    featherColor: "#FCE49A",
  },
  adult: {
    leftEye: { cx: 65, cy: 46, rx: 6, ry: 9 },
    rightEye: { cx: 108, cy: 48, rx: 8, ry: 10 },
    featherColor: "#FDF4DA",
  },
};

export function duckSleepEyelids(stage: PetStage): SleepEyelidSpec | null {
  if (stage === "egg") return null;
  return SLEEP_EYELIDS[stage];
}

const COMPANION_BABY_SLEEP_EYELIDS: Readonly<
  Record<
    CompanionSpecies,
    {
      leftEye: { cx: number; cy: number; rx: number; ry: number };
      rightEye: { cx: number; cy: number; rx: number; ry: number };
      colors: Readonly<Record<string, string>>;
      leftColors?: Readonly<Record<string, string>>;
      lidColors?: Readonly<Record<string, string>>;
    }
  >
> = {
  cat: {
    leftEye: { cx: 85.5, cy: 155, rx: 9.5, ry: 10 },
    rightEye: { cx: 128.5, cy: 156, rx: 10.5, ry: 10.5 },
    colors: { ginger: "#EBAE6D", cream: "#F5E5C8", tuxedo: "#6E727D" },
    lidColors: { tuxedo: "#2A2522" },
  },
  bunny: {
    leftEye: { cx: 90.5, cy: 159.5, rx: 7.5, ry: 10.5 },
    rightEye: { cx: 132, cy: 160.5, rx: 9, ry: 10.5 },
    colors: { buttercream: "#FCE8C7", cinnamon: "#C9824C", snow: "#EFF4FB" },
  },
  frog: {
    leftEye: { cx: 74.5, cy: 136.5, rx: 9.5, ry: 11.5 },
    rightEye: { cx: 132.5, cy: 139.5, rx: 11, ry: 11 },
    colors: { matcha: "#B8CE8B", mint: "#9DD8BF", golden: "#E5CD8C" },
  },
  corgi: {
    leftEye: { cx: 78.5, cy: 159.5, rx: 8.5, ry: 9.5 },
    rightEye: { cx: 116, cy: 161, rx: 8.5, ry: 9.5 },
    colors: { pembroke: "#FDF3E1", tricolor: "#FCF8F0", toasted: "#FDF3E1" },
    leftColors: { pembroke: "#ECB778", tricolor: "#6B707D", toasted: "#CB7448" },
  },
};

export function companionBabySleepEyelids(
  species: PetSpecies,
  coat?: string | null,
): SleepEyelidSpec | null {
  if (species === "duck") return null;
  const spec = COMPANION_BABY_SLEEP_EYELIDS[species];
  const fallbackCoat = SPECIES_CATALOG[species].coats[0]!;
  const safeCoat = coat && spec.colors[coat] ? coat : fallbackCoat;
  return {
    leftEye: spec.leftEye,
    rightEye: spec.rightEye,
    featherColor: spec.colors[safeCoat]!,
    leftFeatherColor: spec.leftColors?.[safeCoat],
    lidColor: spec.lidColors?.[safeCoat],
  };
}

export function duckSizeForStage(stage: PetStage): number {
  return DUCK_SIZE[stage];
}

export function duckAnchor(stage: PetStage): FloorAnchor {
  return { x: 50, bottom: 70, size: DUCK_SIZE[stage], padBottom: DUCK_PAD };
}

/** Anchor for the duck at any dynamic floor coordinate (% of room). */
export function duckAnchorAt(stage: PetStage, x: number, bottom: number): FloorAnchor {
  return { x, bottom, size: DUCK_SIZE[stage], padBottom: DUCK_PAD };
}

export interface SouvenirReaction {
  line: string;
  effect: "snow" | "steam" | "maple";
}

export const SOUVENIR_REACTIONS: Record<string, SouvenirReaction> = {
  souvenir_snow_globe: { line: "Swirling little snowstorm! ❄️", effect: "snow" },
  souvenir_bagel: { line: "Still warm from the bakery! 🥯", effect: "steam" },
  souvenir_maple_leaf: { line: "Crisp autumn keepsake 🍁", effect: "maple" },
  souvenir_mini_poutine: { line: "Squeaky cheese curds! 🍟", effect: "steam" },
};

export type DuckPose = "idle" | "happy";
export type PetSpritePose = "idle" | "happy" | "move" | "sleep";

export const HAT_KINDS = [
  "sprout",
  "beanie",
  "scarf",
  "crown",
  "beret",
  "flower_crown",
  "bow",
  "chef",
] as const;
export type HatKind = (typeof HAT_KINDS)[number];
export type HatSlot = "head" | "neck";

interface HeadMetrics {
  /** Head center x. */
  cx: number;
  /** Top of the head. */
  top: number;
  /** Head width. */
  w: number;
  /** Where a scarf or bow should wrap. */
  neck: number;
  /** Optional throat horizontal center when different from head center (e.g. 3/4-facing ducks & moving pets). */
  neckCx?: number;
  /** Optional neck width for sizing scarves snugly without overhanging body edges. */
  neckW?: number;
}

/** Multi-pet rendered widths (% of 756px plane) so 2 pets per floor fit with zero crowding. */
export const PET_SIZE_PCT = {
  duck: {
    egg: 14.5,
    duckling: 14.5,
    young: 15.5,
    teen: 16.2,
    adult: 16.8,
  } satisfies Record<PetStage, number>,
  cat: { baby: 12.5, grown: 14.2 } satisfies Record<CompanionStage, number>,
  bunny: { baby: 12.5, grown: 14.2 } satisfies Record<CompanionStage, number>,
  frog: { baby: 12.5, grown: 14.2 } satisfies Record<CompanionStage, number>,
  corgi: { baby: 12.5, grown: 14.6 } satisfies Record<CompanionStage, number>,
} as const;

type CompanionSpriteKey = "baby-idle" | "baby-happy" | "grown-idle" | "grown-happy" | "grown-move" | "grown-sleep";
type CompanionSpecies = Exclude<PetSpecies, "duck">;

/** Measured opaque bounding boxes (% of 256x256 sprites, all padBottom = 1 - 248/256). */
const COMPANION_HITBOX: Readonly<Record<CompanionSpecies, Readonly<Record<CompanionSpriteKey, HitboxPct>>>> = {
  cat: {
    "baby-idle": { left: 21.5, top: 39.8, width: 56.6, height: 57.0 },
    "baby-happy": { left: 23.0, top: 35.9, width: 53.5, height: 60.9 },
    "grown-idle": { left: 15.2, top: 22.7, width: 69.5, height: 74.2 },
    "grown-happy": { left: 14.8, top: 20.3, width: 70.3, height: 76.6 },
    "grown-move": { left: 10.2, top: 23.8, width: 79.7, height: 73.0 },
    "grown-sleep": { left: 14.5, top: 52.3, width: 71.1, height: 44.5 },
  },
  bunny: {
    "baby-idle": { left: 21.5, top: 42.6, width: 57.0, height: 54.3 },
    "baby-happy": { left: 19.5, top: 44.9, width: 60.9, height: 52.0 },
    "grown-idle": { left: 15.6, top: 22.7, width: 68.8, height: 74.2 },
    "grown-happy": { left: 13.7, top: 20.3, width: 72.7, height: 76.6 },
    "grown-move": { left: 10.2, top: 18.8, width: 79.7, height: 78.1 },
    "grown-sleep": { left: 14.5, top: 56.6, width: 71.1, height: 40.2 },
  },
  frog: {
    "baby-idle": { left: 21.5, top: 44.5, width: 57.0, height: 52.3 },
    "baby-happy": { left: 19.5, top: 41.4, width: 60.9, height: 55.5 },
    "grown-idle": { left: 12.9, top: 29.3, width: 74.2, height: 67.6 },
    "grown-happy": { left: 11.7, top: 22.3, width: 76.6, height: 74.6 },
    "grown-move": { left: 10.2, top: 39.8, width: 79.7, height: 57.0 },
    "grown-sleep": { left: 14.5, top: 52.0, width: 71.1, height: 44.9 },
  },
  corgi: {
    "baby-idle": { left: 23.8, top: 39.8, width: 52.0, height: 57.0 },
    "baby-happy": { left: 22.3, top: 35.9, width: 55.1, height: 60.9 },
    "grown-idle": { left: 15.2, top: 22.7, width: 69.1, height: 74.2 },
    "grown-happy": { left: 13.3, top: 20.3, width: 73.0, height: 76.6 },
    "grown-move": { left: 10.2, top: 21.9, width: 79.7, height: 75.0 },
    "grown-sleep": { left: 14.5, top: 50.0, width: 71.1, height: 46.9 },
  },
};

/** Visually verified head/neck anchor metrics measured directly on 256x256 rulers (all pets face left). */
export const PET_HEADS = {
  duck: {
    duckling: {
      idle: { cx: 108, top: 84, w: 74, neck: 151, neckCx: 116, neckW: 66 },
      happy: { cx: 125, top: 96, w: 74, neck: 171, neckCx: 126, neckW: 72 },
    },
    young: {
      idle: { cx: 106, top: 56, w: 78, neck: 134, neckCx: 110, neckW: 66 },
      happy: { cx: 116, top: 46, w: 78, neck: 128, neckCx: 120, neckW: 68 },
    },
    teen: {
      idle: { cx: 98, top: 32, w: 82, neck: 117, neckCx: 103, neckW: 70 },
      happy: { cx: 119, top: 32, w: 82, neck: 120, neckCx: 122, neckW: 74 },
    },
    adult: {
      idle: { cx: 98, top: 16, w: 88, neck: 106, neckCx: 108, neckW: 80 },
      happy: { cx: 122, top: 16, w: 88, neck: 110, neckCx: 124, neckW: 82 },
    },
  } satisfies Record<Exclude<PetStage, "egg">, Record<DuckPose, HeadMetrics>>,
  cat: {
    "baby-idle": { cx: 110, top: 114, w: 72, neck: 194, neckCx: 108, neckW: 70 },
    "baby-happy": { cx: 116, top: 104, w: 72, neck: 186, neckCx: 116, neckW: 70 },
    "grown-idle": { cx: 106, top: 74, w: 84, neck: 164, neckCx: 106, neckW: 82 },
    "grown-happy": { cx: 116, top: 68, w: 84, neck: 164, neckCx: 118, neckW: 82 },
    "grown-move": { cx: 96, top: 80, w: 82, neck: 166, neckCx: 100, neckW: 78 },
    "grown-sleep": { cx: 94, top: 148, w: 76, neck: 214 },
  } satisfies Record<CompanionSpriteKey, HeadMetrics>,
  bunny: {
    "baby-idle": { cx: 110, top: 114, w: 74, neck: 196, neckCx: 108, neckW: 68 },
    "baby-happy": { cx: 110, top: 120, w: 74, neck: 200, neckCx: 112, neckW: 66 },
    "grown-idle": { cx: 116, top: 64, w: 88, neck: 162, neckCx: 116, neckW: 82 },
    "grown-happy": { cx: 126, top: 60, w: 88, neck: 162, neckCx: 126, neckW: 82 },
    "grown-move": { cx: 94, top: 82, w: 82, neck: 178, neckCx: 102, neckW: 74 },
    "grown-sleep": { cx: 98, top: 150, w: 82, neck: 224 },
  } satisfies Record<CompanionSpriteKey, HeadMetrics>,
  frog: {
    "baby-idle": { cx: 106, top: 122, w: 76, neck: 192, neckCx: 106, neckW: 68 },
    "baby-happy": { cx: 114, top: 114, w: 76, neck: 188, neckCx: 124, neckW: 60 },
    "grown-idle": { cx: 104, top: 86, w: 92, neck: 164, neckCx: 108, neckW: 84 },
    "grown-happy": { cx: 120, top: 70, w: 94, neck: 164, neckCx: 122, neckW: 84 },
    "grown-move": { cx: 96, top: 108, w: 86, neck: 184, neckCx: 108, neckW: 76 },
    "grown-sleep": { cx: 110, top: 144, w: 90, neck: 212 },
  } satisfies Record<CompanionSpriteKey, HeadMetrics>,
  corgi: {
    "baby-idle": { cx: 108, top: 124, w: 70, neck: 196, neckCx: 100, neckW: 68 },
    "baby-happy": { cx: 110, top: 116, w: 72, neck: 200, neckCx: 106, neckW: 68 },
    "grown-idle": { cx: 102, top: 84, w: 82, neck: 170, neckCx: 102, neckW: 80 },
    "grown-happy": { cx: 112, top: 78, w: 82, neck: 168, neckCx: 112, neckW: 78 },
    "grown-move": { cx: 94, top: 86, w: 82, neck: 172, neckCx: 100, neckW: 78 },
    "grown-sleep": { cx: 96, top: 152, w: 76, neck: 216 },
  } satisfies Record<CompanionSpriteKey, HeadMetrics>,
} as const;

export interface HatFit {
  /** Hat sprite size relative to head width before species scale multiplier. */
  scale: number;
  /** Fraction of the hat sprite above the attach point. */
  anchor: number;
  /** How far below head top the hat sits, relative to head width. */
  sink: number;
  /** Horizontal offset relative to head width. */
  dx: number;
  /** Layer/slot: neckwear renders under headwear and hides gently when sleeping. */
  slot: HatSlot;
}

/** Visually verified wearable fit table (zero clipping, snug between ears). */
export const HAT_FIT: Readonly<Record<HatKind, HatFit>> = {
  sprout: { scale: 0.66, anchor: 0.74, sink: 0.05, dx: 0.0, slot: "head" },
  beanie: { scale: 0.96, anchor: 0.86, sink: 0.22, dx: 0.0, slot: "head" },
  crown: { scale: 0.74, anchor: 0.73, sink: 0.06, dx: 0.0, slot: "head" },
  beret: { scale: 0.94, anchor: 0.76, sink: 0.16, dx: 0.02, slot: "head" },
  flower_crown: { scale: 1.14, anchor: 0.68, sink: 0.14, dx: 0.0, slot: "head" },
  chef: { scale: 0.9, anchor: 0.86, sink: 0.12, dx: 0.0, slot: "head" },
  scarf: { scale: 1.0, anchor: 0.26, sink: 0.0, dx: 0.0, slot: "neck" },
  bow: { scale: 0.6, anchor: 0.3, sink: 0.0, dx: 0.0, slot: "neck" },
};

/** Visually verified per-species cosmetic scale and neck offset multipliers. */
export const SPECIES_COSMETIC_FIT: Readonly<
  Record<PetSpecies, { headScale: number; neckScale: number; neckDx: number }>
> = {
  duck: { headScale: 1.04, neckScale: 1.0, neckDx: 0.0 },
  cat: { headScale: 0.88, neckScale: 0.92, neckDx: 0.0 },
  bunny: { headScale: 0.94, neckScale: 0.92, neckDx: 0.0 },
  frog: { headScale: 0.8, neckScale: 0.9, neckDx: 0.0 },
  corgi: { headScale: 0.88, neckScale: 0.92, neckDx: 0.0 },
};

const HAT_ASSET_TO_KIND: Readonly<Record<string, HatKind>> = {
  "hat-sprout.png": "sprout",
  "hat-beanie.png": "beanie",
  "hat-scarf.png": "scarf",
  "hat-crown.png": "crown",
  "hat-beret.png": "beret",
  "hat-flower-crown.png": "flower_crown",
  "hat-bow.png": "bow",
  "hat-chef.png": "chef",
};

function isDuckStage(stage: string): stage is PetStage {
  return stage === "egg" || stage === "duckling" || stage === "young" || stage === "teen" || stage === "adult";
}

function companionSpriteKey(stage: string, pose: PetSpritePose): CompanionSpriteKey {
  if (stage === "grown") {
    return `grown-${pose}`;
  }
  return pose === "happy" ? "baby-happy" : "baby-idle";
}

function resolvePetHead(species: PetSpecies, stage: string, pose: PetSpritePose): HeadMetrics | null {
  if (species === "duck") {
    if (stage === "egg") return null;
    const duckStage: Exclude<PetStage, "egg"> = isDuckStage(stage) && stage !== "egg" ? stage : "duckling";
    const duckPose: DuckPose = pose === "happy" ? "happy" : "idle";
    return PET_HEADS.duck[duckStage][duckPose];
  }
  return PET_HEADS[species][companionSpriteKey(stage, pose)];
}

/** Width (% of 756px wing plane) for any species/stage in the multi-pet layout. */
export function petSizeFor(species: PetSpecies, stage: string): number {
  if (species === "duck") {
    const duckStage: PetStage = isDuckStage(stage) ? stage : "duckling";
    return PET_SIZE_PCT.duck[duckStage];
  }
  const companionStage: CompanionStage = stage === "grown" ? "grown" : "baby";
  return PET_SIZE_PCT[species][companionStage];
}

/** Floor anchor for any species/stage at dynamic cottage/annex coordinates (% of 756x1344). */
export function petAnchorAt(species: PetSpecies, stage: string, x: number, bottom: number): FloorAnchor {
  return { x, bottom, size: petSizeFor(species, stage), padBottom: DUCK_PAD };
}

/** Tight opaque hitbox (% of 256x256 sprite) for any species/stage/pose. */
export function petHitboxPct(species: PetSpecies, stage: string, pose: PetSpritePose = "idle"): HitboxPct {
  if (species === "duck") {
    return DUCK_HITBOX[isDuckStage(stage) ? stage : "duckling"];
  }
  return COMPANION_HITBOX[species][companionSpriteKey(stage, pose)];
}

/** Top transparent headroom (px) added above 256x256 sprites in pre-fitted wearable overlays. */
export const FITTED_WEARABLE_PAD_TOP = 48;
export const FITTED_WEARABLE_HEIGHT = 256 + FITTED_WEARABLE_PAD_TOP; // 304

/**
 * Overlay positioning for 256x304 pre-fitted wearable sprites inside a 256x256
 * pet box (`48 / 256 = 18.75%` top headroom so tall hats never clip).
 */
export const FITTED_WEARABLE_STYLE: CSSProperties = {
  left: "0%",
  top: "-18.75%",
  width: "100%",
  height: "118.75%",
};

/**
 * Resolves the pre-fitted 256x304 wearable overlay PNG tailored to a specific
 * species, stage, and pose so wearables wrap naturally around the pet's 3/4
 * silhouette, ears, and eyes.
 */
export function fittedWearablePath(
  species: PetSpecies,
  stage: string,
  pose: PetSpritePose,
  kind: HatKind,
): string | null {
  if (species === "duck" && stage === "egg") return null;
  if (HAT_FIT[kind].slot === "neck" && pose === "sleep") return null;
  if (species === "duck") {
    const duckStage: Exclude<PetStage, "egg"> =
      isDuckStage(stage) && stage !== "egg" ? stage : "duckling";
    const duckPose: DuckPose = pose === "happy" ? "happy" : "idle";
    return `/assets/wearables/duck/${duckStage}-${duckPose}/${kind}.png`;
  }
  const key = companionSpriteKey(stage, pose);
  return `/assets/wearables/${species}/${key}/${kind}.png`;
}

/** Absolute-position styles (% of the 256x256 pet box) for any wearable on any pet. */
export function petHatStyle(
  species: PetSpecies,
  stage: string,
  pose: PetSpritePose,
  kind: HatKind,
): CSSProperties | null {
  if (species === "duck" && stage === "egg") return null;
  const fit = HAT_FIT[kind];
  if (fit.slot === "neck" && pose === "sleep") return null;
  const head = resolvePetHead(species, stage, pose);
  if (!head) return null;

  const speciesFit = SPECIES_COSMETIC_FIT[species];
  const isNeck = fit.slot === "neck";
  const speciesScale = isNeck ? speciesFit.neckScale : speciesFit.headScale;
  const dx = isNeck ? fit.dx + speciesFit.neckDx : fit.dx;
  const sink = species === "duck" && kind === "flower_crown" ? 0.22 : fit.sink;

  const baseW = isNeck ? (head.neckW ?? head.w) : head.w;
  const baseCx = isNeck ? (head.neckCx ?? head.cx) : head.cx;
  const size = baseW * fit.scale * speciesScale;
  const cx = baseCx + dx * head.w;
  const top = isNeck
    ? head.neck - fit.anchor * size
    : head.top + sink * head.w - fit.anchor * size;

  const pct = (v: number) => `${(v / 256) * 100}%`;
  return { left: pct(cx - size / 2), top: pct(top), width: pct(size) };
}

/** Head center (% of 256x256 pet box) used to aim hearts, sparkles, and Zzz. */
export function petHeadCenterPct(
  species: PetSpecies,
  stage: string,
  pose: PetSpritePose = "idle",
): { x: number; y: number } {
  const head = resolvePetHead(species, stage, pose);
  if (!head) return { x: 50, y: 45 };
  return { x: (head.cx / 256) * 100, y: ((head.top + head.w * 0.4) / 256) * 100 };
}

/** Resolves the generated sprite PNG path for any of the 5 species, coats, stages, and poses. */
export function petSpritePath(
  species: PetSpecies,
  coat: string | null | undefined,
  stage: string,
  pose: PetSpritePose,
  hatching = false,
): string {
  if (species === "duck") {
    const duckStage: PetStage = isDuckStage(stage) ? stage : "duckling";
    return duckSprite(duckStage, pose === "happy" ? "happy" : "idle", hatching);
  }
  const coats = SPECIES_CATALOG[species].coats;
  const safeCoat = coat && coats.includes(coat) ? coat : coats[0]!;
  const key = companionSpriteKey(stage, pose);
  return `/assets/pets/${species}/${safeCoat}/${key}.png`;
}

/** Orders equipped wearables so neckwear (`scarf`, `bow`) always renders under headwear. */
export function sortWearablesForRender<T extends { kind: HatKind }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    const aNeck = HAT_FIT[a.kind].slot === "neck" ? 0 : 1;
    const bNeck = HAT_FIT[b.kind].slot === "neck" ? 0 : 1;
    return aNeck - bNeck;
  });
}

/** Backwards-compatible absolute-position styles (% of the duck box) for an accessory. */
export function hatStyle(stage: PetStage, pose: DuckPose, kind: HatKind): CSSProperties | null {
  return petHatStyle("duck", stage, pose, kind);
}

/** Backwards-compatible duck head center, used to aim hearts and sparkles. */
export function headCenterPct(stage: PetStage, pose: DuckPose): { x: number; y: number } {
  return petHeadCenterPct("duck", stage, pose);
}

export function hatKindFromAsset(assetPath: string): HatKind | null {
  const m = assetPath.match(/(hat-[a-z-]+\.png)(?:$|\?)/);
  if (!m?.[1]) return null;
  return HAT_ASSET_TO_KIND[m[1]] ?? null;
}

export function duckSprite(stage: PetStage, pose: DuckPose, hatching = false): string {
  if (hatching) return "/assets/duck/egg-hatch.png";
  if (stage === "egg") return "/assets/duck/egg-idle.png";
  return `/assets/duck/${stage}-${pose}.png`;
}

export const STAGE_LABEL: Record<PetStage, string> = {
  egg: "Egg",
  duckling: "Duckling",
  young: "Young",
  teen: "Teen",
  adult: "Adult",
};

export const STAGE_FULL_NAME: Record<PetStage, string> = {
  egg: "Speckled Egg",
  duckling: "Duckling",
  young: "Young Duckling",
  teen: "Teen Duck",
  adult: "Adult Duck",
};
