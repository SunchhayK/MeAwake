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
import type { RoomId } from "@/lib/room-slots";
import type { ObstacleEllipse } from "./duck-ai";

export const COTTAGE_WIDTH = 756;
export const COTTAGE_HEIGHT = 1344;
export const COTTAGE_WH_RATIO = COTTAGE_WIDTH / COTTAGE_HEIGHT; // 0.5625
export const COTTAGE_HW_RATIO = COTTAGE_HEIGHT / COTTAGE_WIDTH; // 1.7777...

export const COTTAGE_IMAGE = "/assets/house-cottage.png";
export const HOUSE_LAYER_BED_RIM = "/assets/house-layers/bed-front-rim.png";
export const HOUSE_LAYER_PLANT = "/assets/house-layers/plant.png";
export const HOUSE_LAYER_CALENDAR = "/assets/house-layers/calendar.png";
export const HOUSE_LAYER_LEFT_WINDOW_FRAME = "/assets/house-layers/left-window-frame.png";
export const ROOM_BACKDROP = "#EEF6EB";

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

/** Exact vertical bands (% of 1344) for scroll-to-floor, IntersectionObserver, and "Find Mochi". */
export const FLOOR_BANDS: Readonly<Record<RoomId, FloorBand>> = {
  garden: { yMin: 4.32, yMax: 45.54, centerY: 25.67, floorCenterY: 36.83 },
  loft: { yMin: 38.69, yMax: 68.6, centerY: 54.69, floorCenterY: 59.52 },
  living: { yMin: 63.24, yMax: 95.61, centerY: 79.99, floorCenterY: 84.23 },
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
  { x: 41.01, bottom: 70.98, size: 5.4, padBottom: PROP_PAD(118) },
  { x: 43.12, bottom: 70.46, size: 5.4, padBottom: PROP_PAD(118) },
  { x: 45.24, bottom: 69.94, size: 5.4, padBottom: PROP_PAD(118) },
  { x: 47.35, bottom: 69.49, size: 5.4, padBottom: PROP_PAD(118) },
];

export function shelfAnchorFor(slot: string | null, fallbackIndex: number): FloorAnchor {
  const match = slot?.match(/^shelf_(\d+)$/);
  const index = match ? Number(match[1]) - 1 : fallbackIndex;
  return SHELF_ANCHORS[Math.min(SHELF_ANCHORS.length - 1, Math.max(0, index))] ?? SHELF_ANCHORS[0]!;
}

/** Exact placement coordinates (% of 756x1344 cottage art) for all 16 slots in ROOM_SLOTS. */
export const DECOR_SLOT_ANCHORS: Readonly<Record<string, FloorAnchor>> = {
  // 1F Living
  "living:floor_right_front": { x: 63.23, bottom: 86.61, size: 11.4, padBottom: PROP_PAD(119) },
  "living:wall_right_upper": { x: 71.6, bottom: 71.2, size: 11.0, padBottom: PROP_PAD(119) },
  "living:shelf_1": SHELF_ANCHORS[0]!,
  "living:shelf_2": SHELF_ANCHORS[1]!,
  "living:shelf_3": SHELF_ANCHORS[2]!,
  "living:shelf_4": SHELF_ANCHORS[3]!,

  // 2F Loft
  "loft:floor_left": { x: 34.13, bottom: 61.16, size: 11.4, padBottom: PROP_PAD(119) },
  "loft:floor_right": { x: 61.9, bottom: 61.76, size: 11.4, padBottom: PROP_PAD(119) },
  "loft:wall_left": { x: 24.4, bottom: 47.4, size: 11.2, padBottom: PROP_PAD(119) },
  "loft:wall_right": { x: 74.2, bottom: 49.7, size: 11.2, padBottom: PROP_PAD(119) },
  "loft:rug": { x: 49.74, bottom: 62.6, size: 25.5, padBottom: PROP_PAD(119) },

  // 3F Garden
  "garden:floor_left": { x: 39.42, bottom: 36.9, size: 11.2, padBottom: PROP_PAD(119) },
  "garden:floor_front": { x: 47.2, bottom: 42.1, size: 10.6, padBottom: PROP_PAD(119) },
  "garden:pond": { x: 55.03, bottom: 36.2, size: 11.2, padBottom: PROP_PAD(119) },
  "garden:wall_left": { x: 41.01, bottom: 29.46, size: 11.0, padBottom: PROP_PAD(119) },
  "garden:wall_right": { x: 69.84, bottom: 32.29, size: 11.0, padBottom: PROP_PAD(119) },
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
};

export const DEFAULT_DECOR_HITBOX: HitboxPct = { left: 10, top: 10, width: 80, height: 80 };

export function decorHitboxPct(itemKey: string): HitboxPct {
  return DECOR_ITEM_METRICS[itemKey]?.hitbox ?? DEFAULT_DECOR_HITBOX;
}

/** Tight hitbox for the visible lower 60% of the 1F food bowl sprite. */
export const BOWL_HITBOX_PCT: HitboxPct = { left: 6, top: 38, width: 88, height: 60 };

export function slotCenterPct(room: RoomId, slotId: string): { x: number; y: number } {
  const a = DECOR_SLOT_ANCHORS[`${room}:${slotId}`];
  if (!a) return { x: 50, y: 84 };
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

/** Exact closed-eyelid overlay coordinates (% of 256x256 idle sprite, beaks facing left). */
export interface SleepEyelidSpec {
  leftEye: { cx: number; cy: number; rx: number; ry: number };
  rightEye: { cx: number; cy: number; rx: number; ry: number };
  featherColor: string;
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
  souvenir_bagel: { line: "Still warm from St-Viateur! 🥯", effect: "steam" },
  souvenir_maple_leaf: { line: "Montreal autumn keepsake 🍁", effect: "maple" },
  souvenir_mini_poutine: { line: "Squeaky cheese curds! 🍟", effect: "steam" },
};

export type DuckPose = "idle" | "happy";
export type HatKind = "sprout" | "beanie" | "scarf" | "crown";

interface HeadMetrics {
  /** Head center x. */
  cx: number;
  /** Top of the head. */
  top: number;
  /** Head width. */
  w: number;
  /** Where a scarf loop should wrap. */
  neck: number;
}

/** Measured from each 256px duck sprite (beaks face left). */
const HEADS: Record<Exclude<PetStage, "egg">, Record<DuckPose, HeadMetrics>> = {
  duckling: {
    idle: { cx: 112, top: 84, w: 76, neck: 142 },
    happy: { cx: 124, top: 96, w: 76, neck: 152 },
  },
  young: {
    idle: { cx: 104, top: 56, w: 80, neck: 122 },
    happy: { cx: 114, top: 46, w: 80, neck: 116 },
  },
  teen: {
    idle: { cx: 100, top: 34, w: 86, neck: 110 },
    happy: { cx: 116, top: 34, w: 86, neck: 108 },
  },
  adult: {
    idle: { cx: 96, top: 12, w: 92, neck: 100 },
    happy: { cx: 124, top: 12, w: 92, neck: 100 },
  },
};

/**
 * scale: hat sprite size relative to head width.
 * anchor: fraction of the hat sprite above the attach point.
 * sink: how far below the head top the hat sits, relative to head width.
 */
const HAT_FIT: Record<HatKind, { scale: number; anchor: number; sink: number; dx: number }> = {
  sprout: { scale: 0.75, anchor: 0.76, sink: 0.06, dx: 0 },
  beanie: { scale: 1.3, anchor: 0.87, sink: 0.34, dx: 0 },
  crown: { scale: 1.05, anchor: 0.75, sink: 0.08, dx: 0 },
  scarf: { scale: 1.2, anchor: 0.3, sink: 0, dx: 0.1 },
};

/** Absolute-position styles (in % of the duck box) for an accessory. */
export function hatStyle(stage: PetStage, pose: DuckPose, kind: HatKind): CSSProperties | null {
  if (stage === "egg") return null;
  const head = HEADS[stage][pose];
  const fit = HAT_FIT[kind];
  const size = head.w * fit.scale;
  const cx = head.cx + fit.dx * head.w;
  const top = kind === "scarf" ? head.neck - fit.anchor * size : head.top + fit.sink * head.w - fit.anchor * size;
  const pct = (v: number) => `${(v / 256) * 100}%`;
  return { left: pct(cx - size / 2), top: pct(top), width: pct(size) };
}

/** The head center, used to aim hearts and sparkles. */
export function headCenterPct(stage: PetStage, pose: DuckPose): { x: number; y: number } {
  if (stage === "egg") return { x: 50, y: 45 };
  const head = HEADS[stage][pose];
  return { x: (head.cx / 256) * 100, y: ((head.top + head.w * 0.4) / 256) * 100 };
}

export function hatKindFromAsset(assetPath: string): HatKind | null {
  const m = assetPath.match(/hat-(sprout|beanie|scarf|crown)\.png$/);
  return (m?.[1] as HatKind | undefined) ?? null;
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
