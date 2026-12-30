/**
 * Pure isometric geometry, POIs, hotspots, staircase waypoints, and autonomous
 * duck movement logic for the unified 3-story connected cottage:
 * `/assets/house-cottage.png` (756x1344, 9:16 portrait).
 *
 * Horizontal coordinates (`x`) are percentages of 756px.
 * Vertical coordinates (`y`) are percentages of 1344px.
 * Distance & speed math operates in aspect-corrected space (`dy * COTTAGE_HW_RATIO`)
 * so the duck moves at a uniform visual pixel speed horizontally, vertically, and diagonally.
 */

import { adjacentRoomAcrossWing, wingForRoom, type RoomId, type WingId } from "@/lib/room-slots";

export const COTTAGE_WIDTH = 756;
export const COTTAGE_HEIGHT = 1344;
export const COTTAGE_WH_RATIO = COTTAGE_WIDTH / COTTAGE_HEIGHT; // 0.5625
export const COTTAGE_HW_RATIO = COTTAGE_HEIGHT / COTTAGE_WIDTH; // 1.7777...

export interface Point {
  x: number;
  y: number;
}

export type Facing = "left" | "right";

export type PoiId =
  | "rug"
  | "bowl"
  | "bed"
  | "montrealWindow"
  | "homeWindow"
  | "plant"
  | "calendar"
  // 2F Loft
  | "desk"
  | "trunk"
  | "skylight"
  | "loftWindow"
  | "map"
  // 3F Garden
  | "deck"
  | "pondEdge"
  | "pond"
  | "frontDeck"
  | "gardenLeftWindow"
  | "gardenRightWindow"
  // East Wing: 1F Courtyard
  | "picnic"
  | "gate"
  | "lawn"
  | "porch"
  // East Wing: 2F Kitchen
  | "kitchenCenter"
  | "hearth"
  | "counter"
  | "kitchenDoor"
  // East Wing: 3F Observatory
  | "starMat"
  | "telescopeSpot"
  | "railing";

export interface RoomPoi extends Point {
  id: PoiId;
  facing: Facing;
  /** "floor" stays strictly inside the room's walkable polygon; "bed" sits inside the straw cushion; "pond" sits in water. */
  kind: "floor" | "bed" | "pond";
}

export interface ObstacleEllipse {
  id: string;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
}

export interface MotionWaypoint extends Point {
  /** True for staircase segments and mid-stair pass-throughs that must never be bypassed diagonally. */
  isClimbStep?: boolean;
  /** Set on a cross-wing doorway threshold waypoint when transitioning to the opposite wing. */
  portalToRoom?: RoomId;
}

/** Visual distance between two cottage-% points in width-percent units (uniform visual pixels). */
export function visualDistance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, (b.y - a.y) * COTTAGE_HW_RATIO);
}

/**
 * Walkable isometric floor polygon for 1F Living (% of 756x1344 house-cottage.png).
 */
export const FLOOR_DIAMOND: readonly Point[] = [
  { x: 24.07, y: 84.6 },
  { x: 42.86, y: 79.46 },
  { x: 45.5, y: 80.06 },
  { x: 54.5, y: 80.06 },
  { x: 57.41, y: 79.46 },
  { x: 67.2, y: 82.14 },
  { x: 66.67, y: 84.52 },
  { x: 71.69, y: 85.71 },
  { x: 50.0, y: 91.37 },
];

/** Clear walkable floor polygon for 2F Loft (clears desk & wardrobe trunk). */
export const LOFT_FLOOR_POLYGON: readonly Point[] = [
  { x: 25.4, y: 59.23 },
  { x: 33.73, y: 59.23 },
  { x: 42.99, y: 56.25 },
  { x: 46.96, y: 54.91 },
  { x: 55.29, y: 54.61 },
  { x: 56.88, y: 53.42 },
  { x: 67.72, y: 56.4 },
  { x: 64.02, y: 58.41 },
  { x: 68.25, y: 60.86 },
  { x: 50.0, y: 65.77 },
];

/** Clear walkable cedar deck polygon for 3F Garden (pond rim excluded via POND_RIM_OBSTACLE). */
export const GARDEN_FLOOR_POLYGON: readonly Point[] = [
  { x: 30.16, y: 37.35 },
  { x: 36.38, y: 33.93 },
  { x: 50.0, y: 30.21 },
  { x: 74.6, y: 37.05 },
  { x: 50.0, y: 43.6 },
];

/** Verified walkable floor polygon for East Wing 3F Observatory (% of 756x1344 house-annex.png). */
export const OBSERVATORY_FLOOR_POLYGON: readonly Point[] = [
  { x: 26.5, y: 34.2 },
  { x: 42.5, y: 30.2 },
  { x: 56.0, y: 31.5 },
  { x: 72.5, y: 34.8 },
  { x: 50.0, y: 38.5 },
];

/** Verified walkable floor polygon for East Wing 2F Kitchen (% of 756x1344 house-annex.png). */
export const KITCHEN_FLOOR_POLYGON: readonly Point[] = [
  { x: 32.0, y: 61.2 },
  { x: 39.0, y: 56.8 },
  { x: 54.5, y: 53.6 },
  { x: 74.5, y: 60.0 },
  { x: 50.0, y: 66.6 },
];

/** Verified walkable floor polygon for East Wing 1F Courtyard (% of 756x1344 house-annex.png). */
export const COURTYARD_FLOOR_POLYGON: readonly Point[] = [
  { x: 26.0, y: 84.2 },
  { x: 39.5, y: 80.4 },
  { x: 58.5, y: 80.5 },
  { x: 74.0, y: 84.5 },
  { x: 50.0, y: 91.5 },
];

export const ROOM_FLOORS: Record<RoomId, readonly Point[]> = {
  living: FLOOR_DIAMOND,
  loft: LOFT_FLOOR_POLYGON,
  garden: GARDEN_FLOOR_POLYGON,
  courtyard: COURTYARD_FLOOR_POLYGON,
  kitchen: KITCHEN_FLOOR_POLYGON,
  observatory: OBSERVATORY_FLOOR_POLYGON,
};

/** Exact staircase climb waypoints going UP (reverse to climb DOWN). */
export const STAIRS_1_TO_2: readonly Point[] = [
  { x: 66.4, y: 82.74 },
  { x: 72.49, y: 75.89 },
  { x: 74.87, y: 67.86 },
  { x: 73.81, y: 61.46 },
  { x: 70.9, y: 59.23 },
  { x: 65.08, y: 57.59 },
];

export const STAIRS_2_TO_3: readonly Point[] = [
  { x: 32.01, y: 59.82 },
  { x: 24.07, y: 56.92 },
  { x: 24.07, y: 46.28 },
  { x: 25.93, y: 38.24 },
  { x: 29.37, y: 36.31 },
  { x: 35.45, y: 34.67 },
];

/** Exact Annex staircase climb waypoints going UP (reverse to climb DOWN). */
export const ANNEX_STAIRS_1_TO_2: readonly Point[] = [
  { x: 34.0, y: 80.5 },
  { x: 26.5, y: 74.0 },
  { x: 25.5, y: 63.5 },
  { x: 31.0, y: 60.8 },
  { x: 36.5, y: 60.2 },
];

export const ANNEX_STAIRS_2_TO_3: readonly Point[] = [
  { x: 67.5, y: 59.2 },
  { x: 74.5, y: 52.0 },
  { x: 74.5, y: 41.5 },
  { x: 69.5, y: 36.2 },
  { x: 63.0, y: 34.8 },
];

export interface DoorwayPortal {
  from: RoomId;
  to: RoomId;
  exit: Point;
  entry: Point;
}

/** Verified horizontal doorway portals connecting the West Wing cottage and East Wing annex. */
export const CROSS_WING_PORTALS: Readonly<Record<RoomId, DoorwayPortal>> = {
  living: { from: "living", to: "courtyard", exit: { x: 69.5, y: 84.2 }, entry: { x: 34.8, y: 81.2 } },
  courtyard: { from: "courtyard", to: "living", exit: { x: 34.8, y: 81.2 }, entry: { x: 69.5, y: 84.2 } },
  loft: { from: "loft", to: "kitchen", exit: { x: 65.8, y: 59.2 }, entry: { x: 34.0, y: 57.5 } },
  kitchen: { from: "kitchen", to: "loft", exit: { x: 34.0, y: 57.5 }, entry: { x: 65.8, y: 59.2 } },
  garden: { from: "garden", to: "observatory", exit: { x: 70.5, y: 37.0 }, entry: { x: 29.5, y: 34.2 } },
  observatory: { from: "observatory", to: "garden", exit: { x: 29.5, y: 34.2 }, entry: { x: 70.5, y: 37.0 } },
};

/** Mid-floor landing used when chaining 1F <-> 3F across the 2F Loft or 2F Kitchen. */
export const LOFT_PASS_THROUGH: Point = { x: 49.74, y: 59.52 };
export const KITCHEN_PASS_THROUGH: Point = { x: 52.0, y: 60.2 };

/** True while a climbing pet is tucked inside a hidden stairwell alcove between floor slabs. */
export function isInStairAlcove(p: Point, isClimbing: boolean, wing: WingId = "cottage"): boolean {
  if (!isClimbing) return false;
  if (wing === "annex") {
    const inLeftAlcove = p.x < 29.0 && p.y > 62.0 && p.y < 78.0;
    const inRightAlcove = p.x > 71.0 && p.y > 38.0 && p.y < 56.0;
    return inLeftAlcove || inRightAlcove;
  }
  const inRightAlcove = p.x > 70.5 && p.y > 60.8 && p.y < 78.2;
  const inLeftAlcove = p.x < 27.5 && p.y > 37.8 && p.y < 57.4;
  return inRightAlcove || inLeftAlcove;
}

/** Floor band helper returning the closest architectural floor label for a wing Y coordinate. */
export function floorForY(y: number, wing: WingId = "cottage"): RoomId {
  if (wing === "annex") {
    if (y < 46.0) return "observatory";
    if (y < 70.0) return "kitchen";
    return "courtyard";
  }
  if (y < 46.0) return "garden";
  if (y < 70.0) return "loft";
  return "living";
}

function isPointOnSegment(p: Point, a: Point, b: Point, eps = 1e-4): boolean {
  const cross = Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
  if (cross > eps * (Math.hypot(b.x - a.x, b.y - a.y) + 1)) return false;
  const minX = Math.min(a.x, b.x) - eps;
  const maxX = Math.max(a.x, b.x) + eps;
  const minY = Math.min(a.y, b.y) - eps;
  const maxY = Math.max(a.y, b.y) + eps;
  return p.x >= minX && p.x <= maxX && p.y >= minY && p.y <= maxY;
}

/** Exact point-in-polygon check supporting both convex and concave simple polygons. */
export function isPointInPolygon(p: Point, poly: readonly Point[]): boolean {
  if (poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j]!;
    const b = poly[i]!;
    if (isPointOnSegment(p, a, b)) return true;
    const intersects = a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function isPointInObstacle(p: Point, obs: ObstacleEllipse, padding = 0): boolean {
  const rx = obs.rx + padding;
  const ry = obs.ry + padding * COTTAGE_WH_RATIO;
  if (rx <= 0 || ry <= 0) return false;
  const nx = (p.x - obs.cx) / rx;
  const ny = (p.y - obs.cy) / ry;
  return nx * nx + ny * ny < 1;
}

/** Stone rim obstacle for the 3F pond so deck walking naturally excludes water & stones. */
export const POND_RIM_OBSTACLE: ObstacleEllipse = {
  id: "pond_rim",
  cx: 55.03,
  cy: 35.49,
  rx: 10.85,
  ry: 2.75,
};

/** Inner turquoise water ellipse for the 3F pond. */
export const POND_WATER_ELLIPSE = {
  cx: 55.03,
  cy: 35.42,
  rx: 8.2,
  ry: 1.79,
  lilyPad: { cx: 59.79, cy: 35.04 },
} as const;

export function isPointInRoomFloor(p: Point, room: RoomId): boolean {
  if (!isPointInPolygon(p, ROOM_FLOORS[room])) return false;
  if (room === "garden" && isPointInObstacle(p, POND_RIM_OBSTACLE, -0.05)) return false;
  return true;
}

export function isPointInFloor(p: Point): boolean {
  return isPointInRoomFloor(p, "living");
}

/** Closest point on segment AB to P in aspect-corrected visual space. */
function closestPointOnSegment(p: Point, a: Point, b: Point): Point {
  const dx = b.x - a.x;
  const dy = (b.y - a.y) * COTTAGE_HW_RATIO;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return { x: a.x, y: a.y };
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * COTTAGE_HW_RATIO * dy) / lenSq));
  return { x: a.x + t * dx, y: a.y + t * (b.y - a.y) };
}

/** Static obstacle footprints (% of 756x1344 house-cottage.png / house-annex.png) so pets walk cleanly around props. */
export const OBSTACLES: Record<
  "bowl" | "bed" | "suitcase" | "adoptionBasket" | "feastTray",
  ObstacleEllipse
> = {
  bowl: { id: "bowl", cx: 35.45, cy: 85.9, rx: 4.5, ry: 1.35 },
  bed: { id: "bed", cx: 50.0, cy: 78.6, rx: 6.4, ry: 1.2 },
  suitcase: { id: "suitcase", cx: 29.37, cy: 83.6, rx: 4.2, ry: 1.3 },
  adoptionBasket: { id: "adoptionBasket", cx: 56.5, cy: 89.3, rx: 4.8, ry: 1.4 },
  feastTray: { id: "feastTray", cx: 52.0, cy: 86.3, rx: 5.0, ry: 1.45 },
};

export interface ActiveObstaclesInput {
  room?: RoomId;
  hasSuitcase?: boolean;
  hasAdoptionBasket?: boolean;
  hasFeastTray?: boolean;
  includeBed?: boolean;
  extraObstacles?: readonly ObstacleEllipse[];
}

export function getActiveObstacles(opts: ActiveObstaclesInput = {}): ObstacleEllipse[] {
  const room = opts.room ?? "living";
  const list: ObstacleEllipse[] = [];
  if (room === "living") {
    list.push(OBSTACLES.bowl);
    if (opts.includeBed !== false) list.push(OBSTACLES.bed);
    if (opts.hasSuitcase) list.push(OBSTACLES.suitcase);
    if (opts.hasAdoptionBasket) list.push(OBSTACLES.adoptionBasket);
  } else if (room === "garden") {
    list.push(POND_RIM_OBSTACLE);
  } else if (room === "courtyard") {
    if (opts.hasFeastTray) list.push(OBSTACLES.feastTray);
  }
  if (opts.extraObstacles) {
    for (const obs of opts.extraObstacles) {
      if (!list.some((existing) => existing.id === obs.id)) list.push(obs);
    }
  }
  return list;
}

/** Pushes `p` strictly outside an ellipse along its radial vector (or downward if centered). */
function pushOutsideEllipse(p: Point, obs: ObstacleEllipse, padding = 0.25): Point {
  const rx = obs.rx + padding;
  const ry = obs.ry + padding * COTTAGE_WH_RATIO;
  const dx = p.x - obs.cx;
  const dy = p.y - obs.cy;
  const nx = dx / rx;
  const ny = dy / ry;
  const norm = Math.hypot(nx, ny);
  if (norm >= 1) return p;
  if (norm < 1e-4) return { x: obs.cx, y: obs.cy + ry };
  return {
    x: obs.cx + (nx / norm) * rx,
    y: obs.cy + (ny / norm) * ry,
  };
}

/** True if segment AB passes inside the obstacle ellipse (sampling check). */
function segmentHitsObstacle(a: Point, b: Point, obs: ObstacleEllipse, margin = 0.2): boolean {
  const steps = 16;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    if (isPointInObstacle(p, obs, -margin)) return true;
  }
  return false;
}

/** Computes a single clear detour waypoint around an obstacle in aspect-corrected space. */
function detourAroundObstacle(
  a: Point,
  b: Point,
  obs: ObstacleEllipse,
  allObstacles: readonly ObstacleEllipse[],
  room: RoomId,
): Point {
  const dx = b.x - a.x;
  const dy = (b.y - a.y) * COTTAGE_HW_RATIO;
  const len = Math.hypot(dx, dy) || 1;
  const px = -dy / len;
  const py = dx / len;
  const spreadX = obs.rx + 1.4;
  const spreadY = obs.ry + 1.4 * COTTAGE_WH_RATIO;
  const wideX = obs.rx + 2.2;
  const wideY = obs.ry + 2.2 * COTTAGE_WH_RATIO;

  const candidates: Point[] = [
    { x: obs.cx + px * spreadX, y: obs.cy + py * spreadY },
    { x: obs.cx - px * spreadX, y: obs.cy - py * spreadY },
    { x: obs.cx + px * wideX, y: obs.cy + py * wideY },
    { x: obs.cx - px * wideX, y: obs.cy - py * wideY },
    { x: obs.cx, y: obs.cy + spreadY },
    { x: obs.cx, y: obs.cy - spreadY },
    { x: obs.cx - spreadX, y: obs.cy },
    { x: obs.cx + spreadX, y: obs.cy },
    { x: obs.cx - obs.rx * 0.9, y: obs.cy + spreadY },
    { x: obs.cx + obs.rx * 0.9, y: obs.cy + spreadY },
    { x: obs.cx - obs.rx * 0.9, y: obs.cy - spreadY },
    { x: obs.cx + obs.rx * 0.9, y: obs.cy - spreadY },
  ].map((c) => clampToRoomFloor(c, room));

  const pointClear = candidates.filter((c) => !allObstacles.some((o) => isPointInObstacle(c, o, -0.05)));
  const legHitCount = (c: Point) =>
    allObstacles.reduce(
      (sum, o) => sum + (segmentHitsObstacle(a, c, o) ? 1 : 0) + (segmentHitsObstacle(c, b, o) ? 1 : 0),
      0,
    );
  const bothLegsClear = pointClear.filter((c) => legHitCount(c) === 0);

  const sortByDistance = (u: Point, v: Point) =>
    visualDistance(a, u) + visualDistance(u, b) - (visualDistance(a, v) + visualDistance(v, b));

  if (bothLegsClear.length > 0) {
    bothLegsClear.sort(sortByDistance);
    return bothLegsClear[0]!;
  }

  const pool = pointClear.length > 0 ? pointClear : candidates;
  pool.sort((u, v) => {
    const hu = legHitCount(u);
    const hv = legHitCount(v);
    if (hu !== hv) return hu - hv;
    return sortByDistance(u, v);
  });
  return pool[0]!;
}

/**
 * Returns `p` unchanged if it is already inside `room`'s walkable polygon and clear of
 * any provided obstacles; otherwise projects it onto the nearest walkable point.
 */
export function clampToRoomFloor(
  p: Point,
  room: RoomId,
  obstacles: readonly ObstacleEllipse[] = [],
): Point {
  const poly = ROOM_FLOORS[room];
  const fallback = roomHomePoint(room);
  const safe = {
    x: Number.isFinite(p.x) ? p.x : fallback.x,
    y: Number.isFinite(p.y) ? p.y : fallback.y,
  };

  const clampPolyOnly = (pt: Point): Point => {
    if (isPointInPolygon(pt, poly)) return pt;
    let best = closestPointOnSegment(pt, poly[0]!, poly[1]!);
    let bestDist = visualDistance(pt, best);
    for (let i = 1; i < poly.length; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % poly.length]!;
      const cand = closestPointOnSegment(pt, a, b);
      const d = visualDistance(pt, cand);
      if (d < bestDist) {
        best = cand;
        bestDist = d;
      }
    }
    return best;
  };

  const effectiveObs =
    room === "garden" && !obstacles.some((o) => o.id === POND_RIM_OBSTACLE.id)
      ? [POND_RIM_OBSTACLE, ...obstacles]
      : obstacles;

  let out = clampPolyOnly(safe);
  for (let iter = 0; iter < 4; iter++) {
    let pushed = false;
    for (const obs of effectiveObs) {
      if (isPointInObstacle(out, obs)) {
        out = clampPolyOnly(pushOutsideEllipse(out, obs, 0.35));
        pushed = true;
      }
    }
    if (!pushed) break;
  }
  return out;
}

export function clampToFloor(p: Point, obstacles: readonly ObstacleEllipse[] = []): Point {
  return clampToRoomFloor(p, "living", obstacles);
}

/** Named points of interest inside 1F Living (% of 756x1344 house-cottage.png). */
export const POIS: Record<
  "rug" | "bowl" | "bed" | "montrealWindow" | "homeWindow" | "plant" | "calendar",
  RoomPoi
> = {
  rug: { id: "rug", x: 49.74, y: 84.23, facing: "left", kind: "floor" },
  bowl: { id: "bowl", x: 41.2, y: 86.2, facing: "left", kind: "floor" },
  /** Cozy cushion center inside the woven straw bed (hopped into from BED_ENTRY). */
  bed: { id: "bed", x: 50.0, y: 79.6, facing: "left", kind: "bed" },
  montrealWindow: { id: "montrealWindow", x: 35.2, y: 82.6, facing: "left", kind: "floor" },
  homeWindow: { id: "homeWindow", x: 61.5, y: 81.8, facing: "right", kind: "floor" },
  plant: { id: "plant", x: 65.5, y: 84.8, facing: "right", kind: "floor" },
  calendar: { id: "calendar", x: 55.8, y: 80.9, facing: "right", kind: "floor" },
};

/** Named points of interest inside 2F Loft (% of 756x1344 house-cottage.png). */
export const LOFT_POIS: Record<"rug" | "desk" | "trunk" | "skylight" | "loftWindow" | "map", RoomPoi> = {
  rug: { id: "rug", x: 49.74, y: 59.52, facing: "left", kind: "floor" },
  desk: { id: "desk", x: 41.2, y: 58.6, facing: "left", kind: "floor" },
  trunk: { id: "trunk", x: 49.8, y: 55.4, facing: "right", kind: "floor" },
  skylight: { id: "skylight", x: 34.5, y: 60.0, facing: "left", kind: "floor" },
  loftWindow: { id: "loftWindow", x: 62.5, y: 57.5, facing: "right", kind: "floor" },
  map: { id: "map", x: 56.2, y: 55.0, facing: "right", kind: "floor" },
};

/** Named points of interest inside 3F Garden (% of 756x1344 house-cottage.png). */
export const GARDEN_POIS: Record<
  "deck" | "pondEdge" | "pond" | "frontDeck" | "gardenLeftWindow" | "gardenRightWindow",
  RoomPoi
> = {
  deck: { id: "deck", x: 63.5, y: 39.2, facing: "left", kind: "floor" },
  pondEdge: { id: "pondEdge", x: 44.8, y: 39.2, facing: "right", kind: "floor" },
  pond: { id: "pond", x: 55.03, y: 35.42, facing: "left", kind: "pond" },
  frontDeck: { id: "frontDeck", x: 50.0, y: 41.6, facing: "left", kind: "floor" },
  gardenLeftWindow: { id: "gardenLeftWindow", x: 39.5, y: 34.5, facing: "left", kind: "floor" },
  gardenRightWindow: { id: "gardenRightWindow", x: 68.5, y: 37.2, facing: "right", kind: "floor" },
};

/** Named points of interest inside East Wing 1F Courtyard (% of 756x1344 house-annex.png). */
export const COURTYARD_POIS: Record<"picnic" | "gate" | "lawn" | "porch", RoomPoi> = {
  picnic: { id: "picnic", x: 52.0, y: 86.2, facing: "left", kind: "floor" },
  gate: { id: "gate", x: 34.8, y: 82.8, facing: "left", kind: "floor" },
  lawn: { id: "lawn", x: 63.0, y: 84.8, facing: "right", kind: "floor" },
  porch: { id: "porch", x: 38.0, y: 85.0, facing: "left", kind: "floor" },
};

/** Named points of interest inside East Wing 2F Kitchen (% of 756x1344 house-annex.png). */
export const KITCHEN_POIS: Record<"kitchenCenter" | "hearth" | "counter" | "kitchenDoor", RoomPoi> = {
  kitchenCenter: { id: "kitchenCenter", x: 52.0, y: 60.2, facing: "left", kind: "floor" },
  hearth: { id: "hearth", x: 42.5, y: 58.2, facing: "left", kind: "floor" },
  counter: { id: "counter", x: 62.5, y: 60.0, facing: "right", kind: "floor" },
  kitchenDoor: { id: "kitchenDoor", x: 35.5, y: 59.8, facing: "left", kind: "floor" },
};

/** Named points of interest inside East Wing 3F Observatory (% of 756x1344 house-annex.png). */
export const OBSERVATORY_POIS: Record<"starMat" | "telescopeSpot" | "railing", RoomPoi> = {
  starMat: { id: "starMat", x: 49.5, y: 34.6, facing: "left", kind: "floor" },
  telescopeSpot: { id: "telescopeSpot", x: 36.5, y: 34.0, facing: "left", kind: "floor" },
  railing: { id: "railing", x: 61.5, y: 34.5, facing: "right", kind: "floor" },
};

/** Walkable spot directly in front of the 1F woven straw bed cushion. */
export const BED_ENTRY: Point = { x: 50.0, y: 80.51 };

/** Walkable cedar deck edge right beside the 3F turquoise pond. */
export const POND_ENTRY: Point = { x: 42.2, y: 36.6 };

/** Center of the turquoise duck pond water in 3F Garden. */
export const POND_CENTER: Point = { x: 55.03, y: 35.42 };

export function roomHomePoint(room: RoomId): Point {
  if (room === "loft") return { ...LOFT_POIS.rug };
  if (room === "garden") return { ...GARDEN_POIS.deck };
  if (room === "courtyard") return { ...COURTYARD_POIS.picnic };
  if (room === "kitchen") return { ...KITCHEN_POIS.kitchenCenter };
  if (room === "observatory") return { ...OBSERVATORY_POIS.starMat };
  return { ...POIS.rug };
}

/** Cheerful oval zoomies path around the 1F butter-yellow rug (all inside FLOOR_DIAMOND). */
export const ZOOMIES_LOOP: readonly Point[] = [
  { x: 40.0, y: 84.5 },
  { x: 49.74, y: 81.2 },
  { x: 60.0, y: 84.5 },
  { x: 49.74, y: 88.8 },
  { x: 49.74, y: 84.23 },
];

export const ROOM_ZOOMIES_LOOP: Record<RoomId, readonly Point[]> = {
  living: ZOOMIES_LOOP,
  loft: [
    { x: 40.0, y: 59.5 },
    { x: 49.74, y: 56.2 },
    { x: 60.5, y: 59.5 },
    { x: 49.74, y: 63.4 },
    { x: 49.74, y: 59.52 },
  ],
  garden: [
    { x: 35.5, y: 37.6 },
    { x: 42.8, y: 34.4 },
    { x: 42.5, y: 38.6 },
    { x: 50.0, y: 41.8 },
    { x: 39.2, y: 37.8 },
  ],
  courtyard: [
    { x: 40.0, y: 85.2 },
    { x: 50.0, y: 82.2 },
    { x: 62.0, y: 85.0 },
    { x: 50.0, y: 89.0 },
    { x: 52.0, y: 86.2 },
  ],
  kitchen: [
    { x: 40.5, y: 60.6 },
    { x: 51.0, y: 57.0 },
    { x: 62.5, y: 60.2 },
    { x: 51.0, y: 63.8 },
    { x: 52.0, y: 60.2 },
  ],
  observatory: [
    { x: 37.5, y: 34.2 },
    { x: 48.5, y: 32.2 },
    { x: 61.0, y: 34.6 },
    { x: 49.5, y: 36.8 },
    { x: 49.5, y: 34.6 },
  ],
};

/**
 * Generates a random point strictly inside the room's walkable polygon using
 * rejection sampling against the polygon's bounding box.
 */
export function randomRoomFloorPoint(
  room: RoomId,
  rng: () => number = Math.random,
  obstacles: readonly ObstacleEllipse[] = [],
): Point {
  const poly = ROOM_FLOORS[room];
  const minX = Math.min(...poly.map((p) => p.x));
  const maxX = Math.max(...poly.map((p) => p.x));
  const minY = Math.min(...poly.map((p) => p.y));
  const maxY = Math.max(...poly.map((p) => p.y));
  const effectiveObs = room === "garden" ? [POND_RIM_OBSTACLE, ...obstacles] : obstacles;

  for (let attempt = 0; attempt < 32; attempt++) {
    const pt = {
      x: minX + 1.5 + rng() * Math.max(1, maxX - minX - 3),
      y: minY + 0.6 + rng() * Math.max(0.5, maxY - minY - 1.2),
    };
    if (!isPointInPolygon(pt, poly)) continue;
    if (effectiveObs.some((o) => isPointInObstacle(pt, o, 0.25))) continue;
    return pt;
  }
  return clampToRoomFloor(roomHomePoint(room), room, obstacles);
}

export function randomFloorPoint(
  rng: () => number = Math.random,
  obstacles: readonly ObstacleEllipse[] = [],
): Point {
  return randomRoomFloorPoint("living", rng, obstacles);
}

export type DuckActivity =
  | "idle"
  | "walking"
  | "eating"
  | "napping"
  | "zoomies"
  | "basking"
  | "gazing"
  | "swimming";

export interface DuckMotionState {
  pos: Point;
  facing: Facing;
  activity: DuckActivity;
  queue: MotionWaypoint[];
  speed: number; // % of cottage width per second (aspect-corrected uniform visual speed)
  /** Optional behavior to enter upon finishing the movement queue. */
  onArrive: DuckActivity;
  /** Optional final facing to adopt upon arriving (e.g., face left toward bowl). */
  arriveFacing: Facing | null;
  /** Optional POI that triggered this walk. */
  targetPoi: PoiId | null;
  /** True while running zoomies loop. */
  isZooming: boolean;
  /** True while climbing wooden stairs between floors. */
  isClimbing: boolean;
  /** Destination room when climbing stairs between floors. */
  climbingToRoom: RoomId | null;
  /** True while duck has hopped up onto the straw bed cushion (1F Living). */
  inBed: boolean;
  /** True while duck has hopped into the turquoise duck pond (3F Garden). */
  inPond: boolean;
}

export const WALK_SPEED = 11.5;
export const CLIMB_SPEED = 16.5;
export const RUN_SPEED = 20.0;
export const ZOOM_SPEED = 31.0;

export function createInitialDuckState(at: Point = POIS.rug): DuckMotionState {
  return {
    pos: { ...at },
    facing: "left",
    activity: "idle",
    queue: [],
    speed: WALK_SPEED,
    onArrive: "idle",
    arriveFacing: null,
    targetPoi: "rug",
    isZooming: false,
    isClimbing: false,
    climbingToRoom: null,
    inBed: false,
    inPond: false,
  };
}

function pushRouted(
  queue: MotionWaypoint[],
  from: Point,
  to: Point,
  room: RoomId,
  floorObstacles: readonly ObstacleEllipse[],
  markLastAsClimb = false,
) {
  const dest = clampToRoomFloor(to, room, floorObstacles);
  for (const obs of floorObstacles) {
    if (segmentHitsObstacle(from, dest, obs)) {
      const wp = detourAroundObstacle(from, dest, obs, floorObstacles, room);
      if (visualDistance(from, wp) > 0.6 && visualDistance(wp, dest) > 0.6) {
        queue.push(wp);
        // Check second leg for a remaining collision (e.g., routing wide around 3F pond rim).
        for (const obs2 of floorObstacles) {
          if (segmentHitsObstacle(wp, dest, obs2)) {
            const wp2 = detourAroundObstacle(wp, dest, obs2, floorObstacles, room);
            if (visualDistance(wp, wp2) > 0.6 && visualDistance(wp2, dest) > 0.6) {
              queue.push(wp2);
            }
            break;
          }
        }
      }
      break;
    }
  }
  queue.push(markLastAsClimb ? { x: dest.x, y: dest.y, isClimbStep: true } : dest);
}

export interface FloorTransferOptions {
  speed?: number;
  onArrive?: DuckActivity;
  arriveFacing?: Facing | null;
  targetPoi?: PoiId | null;
  intoBed?: boolean;
  intoPond?: boolean;
  hasSuitcase?: boolean;
  hasAdoptionBasket?: boolean;
  hasFeastTray?: boolean;
  extraObstaclesByRoom?: Partial<Record<RoomId, readonly ObstacleEllipse[]>>;
}

function appendFloorDestination(
  queue: MotionWaypoint[],
  from: Point,
  toRoom: RoomId,
  finalTarget: Point,
  toObs: readonly ObstacleEllipse[],
  opts: FloorTransferOptions,
) {
  if (opts.intoBed && toRoom === "living") {
    pushRouted(queue, from, BED_ENTRY, toRoom, toObs);
    queue.push({ ...POIS.bed });
  } else if (opts.intoPond && toRoom === "garden") {
    pushRouted(queue, from, POND_ENTRY, toRoom, toObs);
    queue.push({ ...POND_CENTER });
  } else {
    pushRouted(queue, from, finalTarget, toRoom, toObs);
  }
}

function findClosestStairSegment(
  pos: Point,
  stair: readonly Point[],
): { segIndex: number; dist: number } {
  let bestIdx = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < stair.length - 1; i++) {
    const closest = closestPointOnSegment(pos, stair[i]!, stair[i + 1]!);
    const d = visualDistance(pos, closest);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return { segIndex: bestIdx, dist: bestDist };
}

function stairWaypoint(p: Point): MotionWaypoint {
  return { x: p.x, y: p.y, isClimbStep: true };
}

function buildFloorTransfer(
  state: DuckMotionState,
  fromRoom: RoomId,
  toRoom: RoomId,
  finalTarget: Point,
  opts: FloorTransferOptions = {},
): DuckMotionState {
  if (fromRoom === toRoom) {
    return planWalkTo(
      { ...state, isClimbing: false, climbingToRoom: null },
      finalTarget,
      {
        room: toRoom,
        speed: opts.speed,
        onArrive: opts.onArrive,
        arriveFacing: opts.arriveFacing,
        targetPoi: opts.targetPoi,
        intoBed: opts.intoBed,
        intoPond: opts.intoPond,
        hasSuitcase: opts.hasSuitcase,
        hasAdoptionBasket: opts.hasAdoptionBasket,
        hasFeastTray: opts.hasFeastTray,
        extraObstacles: opts.extraObstaclesByRoom?.[toRoom],
      },
    );
  }

  const queue: MotionWaypoint[] = [];
  let start: Point = state.pos;

  // Exit bed or pond cleanly before heading to the stairs.
  if (fromRoom === "living" && state.inBed) {
    queue.push({ ...BED_ENTRY });
    start = BED_ENTRY;
  }
  if (fromRoom === "garden" && state.inPond) {
    queue.push({ ...POND_ENTRY });
    start = POND_ENTRY;
  }

  const fromObs = getActiveObstacles({
    room: fromRoom,
    hasSuitcase: fromRoom === "living" && opts.hasSuitcase,
    hasAdoptionBasket: fromRoom === "living" && opts.hasAdoptionBasket,
    hasFeastTray: fromRoom === "courtyard" && opts.hasFeastTray,
    includeBed: false,
    extraObstacles: opts.extraObstaclesByRoom?.[fromRoom],
  });
  const toObs = getActiveObstacles({
    room: toRoom,
    hasSuitcase: toRoom === "living" && opts.hasSuitcase,
    hasAdoptionBasket: toRoom === "living" && opts.hasAdoptionBasket,
    hasFeastTray: toRoom === "courtyard" && opts.hasFeastTray,
    includeBed: false,
    extraObstacles: opts.extraObstaclesByRoom?.[toRoom],
  });

  // Build ordered staircase segments for any same-wing floor pair.
  const segments: (readonly Point[])[] = [];
  if (fromRoom === "living" && toRoom === "loft") {
    segments.push(STAIRS_1_TO_2);
  } else if (fromRoom === "loft" && toRoom === "living") {
    segments.push([...STAIRS_1_TO_2].reverse());
  } else if (fromRoom === "loft" && toRoom === "garden") {
    segments.push(STAIRS_2_TO_3);
  } else if (fromRoom === "garden" && toRoom === "loft") {
    segments.push([...STAIRS_2_TO_3].reverse());
  } else if (fromRoom === "living" && toRoom === "garden") {
    segments.push(STAIRS_1_TO_2, [LOFT_PASS_THROUGH], STAIRS_2_TO_3);
  } else if (fromRoom === "garden" && toRoom === "living") {
    segments.push([...STAIRS_2_TO_3].reverse(), [LOFT_PASS_THROUGH], [...STAIRS_1_TO_2].reverse());
  } else if (fromRoom === "courtyard" && toRoom === "kitchen") {
    segments.push(ANNEX_STAIRS_1_TO_2);
  } else if (fromRoom === "kitchen" && toRoom === "courtyard") {
    segments.push([...ANNEX_STAIRS_1_TO_2].reverse());
  } else if (fromRoom === "kitchen" && toRoom === "observatory") {
    segments.push(ANNEX_STAIRS_2_TO_3);
  } else if (fromRoom === "observatory" && toRoom === "kitchen") {
    segments.push([...ANNEX_STAIRS_2_TO_3].reverse());
  } else if (fromRoom === "courtyard" && toRoom === "observatory") {
    segments.push(ANNEX_STAIRS_1_TO_2, [KITCHEN_PASS_THROUGH], ANNEX_STAIRS_2_TO_3);
  } else if (fromRoom === "observatory" && toRoom === "courtyard") {
    segments.push([...ANNEX_STAIRS_2_TO_3].reverse(), [KITCHEN_PASS_THROUGH], [...ANNEX_STAIRS_1_TO_2].reverse());
  }

  // Cross-wing transfer fallback: walk to this room's horizontal doorway portal.
  if (wingForRoom(fromRoom) !== wingForRoom(toRoom)) {
    const portal = CROSS_WING_PORTALS[fromRoom];
    pushRouted(queue, start, portal.exit, fromRoom, fromObs);
    queue.push({ x: portal.exit.x, y: portal.exit.y, portalToRoom: portal.to });
    return {
      ...state,
      queue,
      speed: opts.speed ?? WALK_SPEED,
      onArrive: opts.onArrive ?? "idle",
      arriveFacing: opts.arriveFacing ?? null,
      targetPoi: opts.targetPoi ?? null,
      activity: "walking",
      isZooming: false,
      isClimbing: false,
      climbingToRoom: null,
      inBed: false,
      inPond: false,
    };
  }

  const firstStair = segments[0]?.[0];
  if (firstStair) {
    pushRouted(queue, start, firstStair, fromRoom, fromObs, true);
    const last = queue[queue.length - 1];
    if (!last || visualDistance(last, firstStair) > 0.05) {
      queue.push(stairWaypoint(firstStair));
    }
  }

  // Append stair climb waypoints (skipping duplicate head already pushed above).
  for (let s = 0; s < segments.length; s++) {
    const seg = segments[s]!;
    for (let i = s === 0 ? 1 : 0; i < seg.length; i++) {
      queue.push(stairWaypoint(seg[i]!));
    }
  }

  const landing = queue[queue.length - 1] ?? roomHomePoint(toRoom);
  appendFloorDestination(queue, landing, toRoom, finalTarget, toObs, opts);

  return {
    ...state,
    queue,
    speed: opts.speed ?? CLIMB_SPEED,
    onArrive: opts.onArrive ?? "idle",
    arriveFacing: opts.arriveFacing ?? null,
    targetPoi: opts.targetPoi ?? null,
    activity: "walking",
    isZooming: false,
    isClimbing: true,
    climbingToRoom: toRoom,
    inBed: false,
    inPond: false,
  };
}

/**
 * Replans a duck's walk while `state.isClimbing === true` WITHOUT ever cutting diagonally
 * across walls or floor slabs:
 * - Same destination floor: keeps all remaining `isClimbStep` waypoints up to the landing and
 *   replaces only the post-landing floor walk leg.
 * - Different destination floor: if still on a floor polygon, plans a clean transfer from that
 *   floor; if currently inside a staircase, reverses/continues strictly along the stair waypoints.
 */
export function replanDuringClimb(
  state: DuckMotionState,
  targetRoom: RoomId,
  finalTarget: Point,
  opts: FloorTransferOptions = {},
): DuckMotionState {
  if (!state.isClimbing) {
    return buildFloorTransfer(state, floorForY(state.pos.y), targetRoom, finalTarget, opts);
  }

  const toObs = getActiveObstacles({
    room: targetRoom,
    hasSuitcase: targetRoom === "living" && opts.hasSuitcase,
    hasAdoptionBasket: targetRoom === "living" && opts.hasAdoptionBasket,
    hasFeastTray: targetRoom === "courtyard" && opts.hasFeastTray,
    includeBed: false,
    extraObstacles: opts.extraObstaclesByRoom?.[targetRoom],
  });

  // Find the last remaining stair waypoint in the active climb queue.
  let lastClimbIdx = -1;
  for (let i = state.queue.length - 1; i >= 0; i--) {
    if (state.queue[i]?.isClimbStep) {
      lastClimbIdx = i;
      break;
    }
  }

  // Same destination floor: keep every remaining climb waypoint through the landing.
  if (state.climbingToRoom === targetRoom && lastClimbIdx >= 0) {
    const prefix = state.queue.slice(0, lastClimbIdx + 1).map((wp) => ({ ...wp }));
    const landing = prefix[prefix.length - 1]!;
    const post: MotionWaypoint[] = [];
    appendFloorDestination(post, landing, targetRoom, finalTarget, toObs, opts);
    return {
      ...state,
      queue: [...prefix, ...post],
      speed: opts.speed ?? state.speed,
      onArrive: opts.onArrive ?? "idle",
      arriveFacing: opts.arriveFacing ?? null,
      targetPoi: opts.targetPoi ?? null,
      activity: "walking",
      isZooming: false,
      isClimbing: true,
      climbingToRoom: targetRoom,
      inBed: false,
      inPond: false,
    };
  }

  // If the duck is currently standing cleanly inside a room floor (e.g. approaching stairs
  // or crossing 2F LOFT_PASS_THROUGH / KITCHEN_PASS_THROUGH), plan cleanly from that floor.
  const activeWing: WingId = state.climbingToRoom ? wingForRoom(state.climbingToRoom) : "cottage";
  const candidateRooms: readonly RoomId[] =
    activeWing === "annex"
      ? (["observatory", "kitchen", "courtyard"] as const)
      : (["garden", "loft", "living"] as const);
  for (const room of candidateRooms) {
    if (isPointInRoomFloor(state.pos, room)) {
      return buildFloorTransfer(
        { ...state, isClimbing: false, climbingToRoom: null },
        room,
        targetRoom,
        finalTarget,
        opts,
      );
    }
  }

  // Otherwise follow exact stair waypoints on the active wing.
  const wingTarget: RoomId =
    wingForRoom(targetRoom) === activeWing ? targetRoom : adjacentRoomAcrossWing(targetRoom);
  const queue: MotionWaypoint[] = [];
  if (activeWing === "annex") {
    const hit12 = findClosestStairSegment(state.pos, ANNEX_STAIRS_1_TO_2);
    const hit23 = findClosestStairSegment(state.pos, ANNEX_STAIRS_2_TO_3);
    if (hit12.dist <= hit23.dist) {
      const idx = hit12.segIndex;
      if (wingTarget === "courtyard") {
        for (let i = idx; i >= 0; i--) queue.push(stairWaypoint(ANNEX_STAIRS_1_TO_2[i]!));
      } else {
        for (let i = idx + 1; i < ANNEX_STAIRS_1_TO_2.length; i++) queue.push(stairWaypoint(ANNEX_STAIRS_1_TO_2[i]!));
        if (wingTarget === "observatory") {
          queue.push(stairWaypoint(KITCHEN_PASS_THROUGH));
          for (const wp of ANNEX_STAIRS_2_TO_3) queue.push(stairWaypoint(wp));
        }
      }
    } else {
      const idx = hit23.segIndex;
      if (wingTarget === "observatory") {
        for (let i = idx + 1; i < ANNEX_STAIRS_2_TO_3.length; i++) queue.push(stairWaypoint(ANNEX_STAIRS_2_TO_3[i]!));
      } else {
        for (let i = idx; i >= 0; i--) queue.push(stairWaypoint(ANNEX_STAIRS_2_TO_3[i]!));
        if (wingTarget === "courtyard") {
          queue.push(stairWaypoint(KITCHEN_PASS_THROUGH));
          for (let i = ANNEX_STAIRS_1_TO_2.length - 1; i >= 0; i--) queue.push(stairWaypoint(ANNEX_STAIRS_1_TO_2[i]!));
        }
      }
    }
  } else {
    const hit12 = findClosestStairSegment(state.pos, STAIRS_1_TO_2);
    const hit23 = findClosestStairSegment(state.pos, STAIRS_2_TO_3);

    if (hit12.dist <= hit23.dist) {
      const idx = hit12.segIndex;
      if (wingTarget === "living") {
        for (let i = idx; i >= 0; i--) queue.push(stairWaypoint(STAIRS_1_TO_2[i]!));
      } else {
        for (let i = idx + 1; i < STAIRS_1_TO_2.length; i++) queue.push(stairWaypoint(STAIRS_1_TO_2[i]!));
        if (wingTarget === "garden") {
          queue.push(stairWaypoint(LOFT_PASS_THROUGH));
          for (const wp of STAIRS_2_TO_3) queue.push(stairWaypoint(wp));
        }
      }
    } else {
      const idx = hit23.segIndex;
      if (wingTarget === "garden") {
        for (let i = idx + 1; i < STAIRS_2_TO_3.length; i++) queue.push(stairWaypoint(STAIRS_2_TO_3[i]!));
      } else {
        for (let i = idx; i >= 0; i--) queue.push(stairWaypoint(STAIRS_2_TO_3[i]!));
        if (wingTarget === "living") {
          queue.push(stairWaypoint(LOFT_PASS_THROUGH));
          for (let i = STAIRS_1_TO_2.length - 1; i >= 0; i--) queue.push(stairWaypoint(STAIRS_1_TO_2[i]!));
        }
      }
    }
  }

  const landing = queue[queue.length - 1] ?? roomHomePoint(wingTarget);
  if (wingTarget !== targetRoom) {
    const portal = CROSS_WING_PORTALS[wingTarget];
    const bridgeObs = getActiveObstacles({
      room: wingTarget,
      hasSuitcase: wingTarget === "living" && opts.hasSuitcase,
      hasAdoptionBasket: wingTarget === "living" && opts.hasAdoptionBasket,
      hasFeastTray: wingTarget === "courtyard" && opts.hasFeastTray,
      includeBed: false,
      extraObstacles: opts.extraObstaclesByRoom?.[wingTarget],
    });
    pushRouted(queue, landing, portal.exit, wingTarget, bridgeObs);
    queue.push({ x: portal.exit.x, y: portal.exit.y, portalToRoom: portal.to });
  } else {
    appendFloorDestination(queue, landing, targetRoom, finalTarget, toObs, opts);
  }

  return {
    ...state,
    queue,
    speed: opts.speed ?? CLIMB_SPEED,
    onArrive: opts.onArrive ?? "idle",
    arriveFacing: opts.arriveFacing ?? null,
    targetPoi: opts.targetPoi ?? null,
    activity: "walking",
    isZooming: false,
    isClimbing: true,
    climbingToRoom: targetRoom,
    inBed: false,
    inPond: false,
  };
}

export function planWalkTo(
  state: DuckMotionState,
  target: Point,
  opts: {
    room?: RoomId;
    speed?: number;
    onArrive?: DuckActivity;
    arriveFacing?: Facing | null;
    targetPoi?: PoiId | null;
    intoBed?: boolean;
    intoPond?: boolean;
    hasSuitcase?: boolean;
    hasAdoptionBasket?: boolean;
    hasFeastTray?: boolean;
    obstacles?: readonly ObstacleEllipse[];
    extraObstacles?: readonly ObstacleEllipse[];
  } = {},
): DuckMotionState {
  const room = opts.room ?? "living";
  const floorObstacles =
    opts.obstacles ??
    getActiveObstacles({
      room,
      hasSuitcase: opts.hasSuitcase,
      hasAdoptionBasket: opts.hasAdoptionBasket,
      hasFeastTray: opts.hasFeastTray,
      includeBed: false,
      extraObstacles: opts.extraObstacles,
    });
  const queue: Point[] = [];
  let floorStart: Point = state.pos;

  // Step out of the bed cushion onto the floor before walking elsewhere.
  if (state.inBed && !opts.intoBed) {
    queue.push({ ...BED_ENTRY });
    floorStart = BED_ENTRY;
  }

  // Hop out of the pond onto the cedar deck before walking elsewhere.
  if (state.inPond && !opts.intoPond) {
    queue.push({ ...POND_ENTRY });
    floorStart = POND_ENTRY;
  }

  if (opts.intoBed) {
    if (!state.inBed) pushRouted(queue, floorStart, BED_ENTRY, room, floorObstacles);
    queue.push({ ...POIS.bed });
  } else if (opts.intoPond) {
    if (!state.inPond) pushRouted(queue, floorStart, POND_ENTRY, room, floorObstacles);
    queue.push({ ...POND_CENTER });
  } else {
    pushRouted(queue, floorStart, target, room, floorObstacles);
  }

  return {
    ...state,
    queue,
    speed: opts.speed ?? WALK_SPEED,
    onArrive: opts.onArrive ?? "idle",
    arriveFacing: opts.arriveFacing ?? null,
    targetPoi: opts.targetPoi ?? null,
    activity: "walking",
    isZooming: false,
    isClimbing: false,
    climbingToRoom: null,
    inBed: opts.intoBed ? state.inBed : false,
    inPond: opts.intoPond ? state.inPond : false,
  };
}

/**
 * Plans a continuous multi-floor walk using the cottage's actual wooden staircases:
 * - Current floor position -> stair entrance -> stair climb waypoints -> target floor landing -> finalTarget.
 * - For `1F -> 3F` (and reverse), chains `STAIRS_1_TO_2` -> `LOFT_PASS_THROUGH` -> `STAIRS_2_TO_3`.
 */
export function planFloorTransfer(
  state: DuckMotionState,
  fromRoom: RoomId,
  toRoom: RoomId,
  finalTarget: Point,
  opts: FloorTransferOptions = {},
): DuckMotionState {
  if (state.isClimbing) {
    return replanDuringClimb(state, toRoom, finalTarget, opts);
  }
  return buildFloorTransfer(state, fromRoom, toRoom, finalTarget, opts);
}

export function planZoomies(state: DuckMotionState, room: RoomId = "living"): DuckMotionState {
  const queue: Point[] = [];
  if (state.inBed) queue.push({ ...BED_ENTRY });
  if (state.inPond) queue.push({ ...POND_ENTRY });
  for (const pt of ROOM_ZOOMIES_LOOP[room]) queue.push({ ...pt });
  return {
    ...state,
    queue,
    speed: ZOOM_SPEED,
    onArrive: "idle",
    arriveFacing: "left",
    targetPoi: room === "garden" ? "deck" : "rug",
    activity: "zoomies",
    isZooming: true,
    isClimbing: false,
    climbingToRoom: null,
    inBed: false,
    inPond: false,
  };
}

export interface StepResult {
  state: DuckMotionState;
  moved: boolean;
  arrived: boolean;
  finishedZoomies: boolean;
  distanceMoved: number;
}

/**
 * Advances duck movement by `dtSeconds` in aspect-corrected visual space
 * so horizontal, vertical, and diagonal movement share the exact same pixel speed.
 */
export function stepDuckMovement(state: DuckMotionState, dtSeconds: number): StepResult {
  const dt = Math.max(0, Math.min(0.1, dtSeconds));
  if (state.queue.length === 0 || dt === 0) {
    return { state, moved: false, arrived: false, finishedZoomies: false, distanceMoved: 0 };
  }

  const next = state.queue[0]!;
  const dx = next.x - state.pos.x;
  const dy = next.y - state.pos.y;
  const dist = visualDistance(state.pos, next);
  const step = state.speed * dt;

  const facing: Facing =
    Math.abs(dx) > 0.25 ? (dx > 0 ? "right" : "left") : state.facing;

  if (dist <= step || dist < 0.08) {
    const rest = state.queue.slice(1);
    const done = rest.length === 0;
    const stillClimbing = state.isClimbing && !done && rest.some((wp) => wp.isClimbStep);
    const enteringBed = done && state.targetPoi === "bed" && state.onArrive === "napping";
    const enteringPond = done && state.targetPoi === "pond" && state.onArrive === "swimming";
    return {
      state: {
        ...state,
        pos: { x: next.x, y: next.y },
        queue: rest,
        facing: done && state.arriveFacing ? state.arriveFacing : facing,
        activity: done ? state.onArrive : state.isZooming ? "zoomies" : "walking",
        isZooming: done ? false : state.isZooming,
        isClimbing: stillClimbing,
        climbingToRoom: stillClimbing ? state.climbingToRoom : null,
        inBed: enteringBed ? true : state.inBed,
        inPond: enteringPond ? true : state.inPond,
      },
      moved: dist > 0.001,
      arrived: done,
      finishedZoomies: done && state.isZooming,
      distanceMoved: dist,
    };
  }

  const ratio = step / dist;
  return {
    state: {
      ...state,
      pos: { x: state.pos.x + dx * ratio, y: state.pos.y + dy * ratio },
      facing,
      activity: state.isZooming ? "zoomies" : "walking",
    },
    moved: true,
    arrived: false,
    finishedZoomies: false,
    distanceMoved: step,
  };
}

/** Activities from which the autonomous scheduler can pick a new destination. */
export const AUTONOMOUS_WAKE_ACTIVITIES: readonly DuckActivity[] = [
  "idle",
  "basking",
  "gazing",
  "napping",
  "swimming",
];

export function canAutoRoamFrom(activity: DuckActivity): boolean {
  return AUTONOMOUS_WAKE_ACTIVITIES.includes(activity);
}

/** Cozy nap duration window (ms) before the duck naturally wakes up and hops out of the bed. */
export const NAP_MIN_MS = 12_000;
export const NAP_MAX_MS = 18_000;

/** Cozy pond swim duration window (ms) before the duck naturally hops back onto the cedar deck. */
export const SWIM_MIN_MS = 11_000;
export const SWIM_MAX_MS = 16_000;

export interface RoamContext {
  bowlState: "empty" | "half" | "full";
  petMood: "radiant" | "happy" | "waiting" | "sleepy" | "hibernating" | string;
  lastPoi: PoiId | null;
  hasSuitcase?: boolean;
  hasAdoptionBasket?: boolean;
  hasFeastTray?: boolean;
  inBed?: boolean;
  inPond?: boolean;
  extraObstacles?: readonly ObstacleEllipse[];
}

export interface RoamChoice {
  poi: PoiId | null;
  target: Point;
  arriveActivity: DuckActivity;
  arriveFacing: Facing | null;
  intoBed?: boolean;
  intoPond?: boolean;
}

/** Picks the next cozy autonomous destination for the duck on any floor. */
export function chooseNextRoomBehavior(
  room: RoomId,
  ctx: RoamContext,
  rng: () => number = Math.random,
): RoamChoice {
  if (room === "living") {
    return chooseNextBehavior(ctx, rng);
  }

  const r = rng();
  const obstacles = getActiveObstacles({
    room,
    hasFeastTray: room === "courtyard" && ctx.hasFeastTray,
    extraObstacles: ctx.extraObstacles,
  });

  if (room === "garden") {
    if (ctx.inPond) {
      return {
        poi: "deck",
        target: clampToRoomFloor(GARDEN_POIS.deck, "garden", obstacles),
        arriveActivity: "idle",
        arriveFacing: "left",
      };
    }
    if (ctx.lastPoi !== "pond" && r < 0.35) {
      return {
        poi: "pond",
        target: POND_CENTER,
        arriveActivity: "swimming",
        arriveFacing: "left",
        intoPond: true,
      };
    }
    if (rng() < 0.32) {
      return {
        poi: null,
        target: randomRoomFloorPoint("garden", rng, obstacles),
        arriveActivity: "idle",
        arriveFacing: null,
      };
    }
    const candidates: RoamChoice[] = [
      { poi: "deck", target: clampToRoomFloor(GARDEN_POIS.deck, "garden", obstacles), arriveActivity: "idle", arriveFacing: "left" },
      { poi: "pondEdge", target: clampToRoomFloor(GARDEN_POIS.pondEdge, "garden", obstacles), arriveActivity: "gazing", arriveFacing: "right" },
      { poi: "frontDeck", target: clampToRoomFloor(GARDEN_POIS.frontDeck, "garden", obstacles), arriveActivity: "basking", arriveFacing: "left" },
      { poi: "gardenLeftWindow", target: clampToRoomFloor(GARDEN_POIS.gardenLeftWindow, "garden", obstacles), arriveActivity: "gazing", arriveFacing: "left" },
      { poi: "gardenRightWindow", target: clampToRoomFloor(GARDEN_POIS.gardenRightWindow, "garden", obstacles), arriveActivity: "basking", arriveFacing: "right" },
    ];
    const filtered = candidates.filter((c) => c.poi !== ctx.lastPoi);
    const pool = filtered.length > 0 ? filtered : candidates;
    return pool[Math.floor(rng() * pool.length) % pool.length]!;
  }

  // East Wing: 1F Courtyard
  if (room === "courtyard") {
    if (rng() < 0.32) {
      return {
        poi: null,
        target: randomRoomFloorPoint("courtyard", rng, obstacles),
        arriveActivity: "idle",
        arriveFacing: null,
      };
    }
    const candidates: RoamChoice[] = [
      { poi: "picnic", target: clampToRoomFloor(COURTYARD_POIS.picnic, "courtyard", obstacles), arriveActivity: "idle", arriveFacing: "left" },
      { poi: "gate", target: clampToRoomFloor(COURTYARD_POIS.gate, "courtyard", obstacles), arriveActivity: "gazing", arriveFacing: "left" },
      { poi: "lawn", target: clampToRoomFloor(COURTYARD_POIS.lawn, "courtyard", obstacles), arriveActivity: "basking", arriveFacing: "right" },
      { poi: "porch", target: clampToRoomFloor(COURTYARD_POIS.porch, "courtyard", obstacles), arriveActivity: "idle", arriveFacing: "left" },
    ];
    const filtered = candidates.filter((c) => c.poi !== ctx.lastPoi);
    const pool = filtered.length > 0 ? filtered : candidates;
    return pool[Math.floor(rng() * pool.length) % pool.length]!;
  }

  // East Wing: 2F Kitchen
  if (room === "kitchen") {
    if (rng() < 0.32) {
      return {
        poi: null,
        target: randomRoomFloorPoint("kitchen", rng, obstacles),
        arriveActivity: "idle",
        arriveFacing: null,
      };
    }
    const candidates: RoamChoice[] = [
      { poi: "kitchenCenter", target: clampToRoomFloor(KITCHEN_POIS.kitchenCenter, "kitchen", obstacles), arriveActivity: "idle", arriveFacing: "left" },
      { poi: "hearth", target: clampToRoomFloor(KITCHEN_POIS.hearth, "kitchen", obstacles), arriveActivity: "basking", arriveFacing: "left" },
      { poi: "counter", target: clampToRoomFloor(KITCHEN_POIS.counter, "kitchen", obstacles), arriveActivity: "idle", arriveFacing: "right" },
      { poi: "kitchenDoor", target: clampToRoomFloor(KITCHEN_POIS.kitchenDoor, "kitchen", obstacles), arriveActivity: "gazing", arriveFacing: "left" },
    ];
    const filtered = candidates.filter((c) => c.poi !== ctx.lastPoi);
    const pool = filtered.length > 0 ? filtered : candidates;
    return pool[Math.floor(rng() * pool.length) % pool.length]!;
  }

  // East Wing: 3F Observatory
  if (room === "observatory") {
    if (rng() < 0.32) {
      return {
        poi: null,
        target: randomRoomFloorPoint("observatory", rng, obstacles),
        arriveActivity: "idle",
        arriveFacing: null,
      };
    }
    const candidates: RoamChoice[] = [
      { poi: "starMat", target: clampToRoomFloor(OBSERVATORY_POIS.starMat, "observatory", obstacles), arriveActivity: "gazing", arriveFacing: "left" },
      { poi: "telescopeSpot", target: clampToRoomFloor(OBSERVATORY_POIS.telescopeSpot, "observatory", obstacles), arriveActivity: "gazing", arriveFacing: "left" },
      { poi: "railing", target: clampToRoomFloor(OBSERVATORY_POIS.railing, "observatory", obstacles), arriveActivity: "basking", arriveFacing: "right" },
    ];
    const filtered = candidates.filter((c) => c.poi !== ctx.lastPoi);
    const pool = filtered.length > 0 ? filtered : candidates;
    return pool[Math.floor(rng() * pool.length) % pool.length]!;
  }

  // 2F Loft
  if (rng() < 0.32) {
    return {
      poi: null,
      target: randomRoomFloorPoint("loft", rng, obstacles),
      arriveActivity: "idle",
      arriveFacing: null,
    };
  }
  const loftCandidates: RoamChoice[] = [
    { poi: "rug", target: clampToRoomFloor(LOFT_POIS.rug, "loft", obstacles), arriveActivity: "idle", arriveFacing: "left" },
    { poi: "desk", target: clampToRoomFloor(LOFT_POIS.desk, "loft", obstacles), arriveActivity: "idle", arriveFacing: "left" },
    { poi: "trunk", target: clampToRoomFloor(LOFT_POIS.trunk, "loft", obstacles), arriveActivity: "idle", arriveFacing: "right" },
    { poi: "skylight", target: clampToRoomFloor(LOFT_POIS.skylight, "loft", obstacles), arriveActivity: "gazing", arriveFacing: "left" },
    { poi: "loftWindow", target: clampToRoomFloor(LOFT_POIS.loftWindow, "loft", obstacles), arriveActivity: "basking", arriveFacing: "right" },
    { poi: "map", target: clampToRoomFloor(LOFT_POIS.map, "loft", obstacles), arriveActivity: "idle", arriveFacing: "right" },
  ];
  const filtered = loftCandidates.filter((c) => c.poi !== ctx.lastPoi);
  const pool = filtered.length > 0 ? filtered : loftCandidates;
  return pool[Math.floor(rng() * pool.length) % pool.length]!;
}

/** Picks the next cozy autonomous destination for the duck in 1F Living. */
export function chooseNextBehavior(ctx: RoamContext, rng: () => number = Math.random): RoamChoice {
  const sleepy = ctx.petMood === "sleepy" || ctx.petMood === "hibernating";
  const r = rng();

  if (sleepy && !ctx.inBed && ctx.lastPoi !== "bed" && r < 0.55) {
    return {
      poi: "bed",
      target: POIS.bed,
      arriveActivity: "napping",
      arriveFacing: "left",
      intoBed: true,
    };
  }

  if (ctx.inBed && r < 0.6) {
    return {
      poi: "rug",
      target: POIS.rug,
      arriveActivity: "idle",
      arriveFacing: "left",
    };
  }

  const canSnack = ctx.bowlState !== "empty";
  const candidates: RoamChoice[] = [
    { poi: "rug", target: POIS.rug, arriveActivity: "idle", arriveFacing: null },
    { poi: "montrealWindow", target: POIS.montrealWindow, arriveActivity: "gazing", arriveFacing: "left" },
    { poi: "homeWindow", target: POIS.homeWindow, arriveActivity: "basking", arriveFacing: "right" },
    { poi: "plant", target: POIS.plant, arriveActivity: "idle", arriveFacing: "right" },
    { poi: "calendar", target: POIS.calendar, arriveActivity: "idle", arriveFacing: "right" },
  ];
  if (canSnack) {
    candidates.push({
      poi: "bowl",
      target: POIS.bowl,
      arriveActivity: "eating",
      arriveFacing: "left",
    });
  }

  if (rng() < 0.3) {
    const obstacles = getActiveObstacles({
      room: "living",
      hasSuitcase: ctx.hasSuitcase,
      hasAdoptionBasket: ctx.hasAdoptionBasket,
      includeBed: false,
      extraObstacles: ctx.extraObstacles,
    });
    return {
      poi: null,
      target: randomRoomFloorPoint("living", rng, obstacles),
      arriveActivity: "idle",
      arriveFacing: null,
    };
  }

  const filtered = candidates.filter((c) => c.poi !== ctx.lastPoi);
  const pool = filtered.length > 0 ? filtered : candidates;
  return pool[Math.floor(rng() * pool.length) % pool.length]!;
}

/** Interactive cottage hotspot rectangles (% of 756x1344 house-cottage.png). */
export interface HotspotBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export const ROOM_HOTSPOTS: Record<
  "leftWindow" | "rightWindow" | "calendar" | "shelf" | "bed" | "plant",
  HotspotBox
> = {
  leftWindow: { left: 26.06, top: 65.92, width: 12.3, height: 12.57 },
  rightWindow: { left: 61.9, top: 66.07, width: 11.77, height: 12.13 },
  calendar: { left: 53.31, top: 67.56, width: 5.82, height: 6.18 },
  shelf: { left: 39.15, top: 68.9, width: 10.45, height: 3.79 },
  bed: { left: 43.78, top: 74.78, width: 12.57, height: 5.13 },
  plant: { left: 67.59, top: 77.6, width: 8.73, height: 7.37 },
};

export const LOFT_HOTSPOTS: Record<
  "desk" | "corkboard" | "trunk" | "map" | "skylight" | "window",
  HotspotBox
> = {
  desk: { left: 25.53, top: 50.3, width: 16.93, height: 8.93 },
  corkboard: { left: 39.68, top: 43.97, width: 7.94, height: 4.46 },
  trunk: { left: 43.65, top: 49.03, width: 11.51, height: 5.88 },
  map: { left: 52.38, top: 43.9, width: 9.66, height: 4.91 },
  skylight: { left: 25.13, top: 41.82, width: 13.62, height: 9.3 },
  window: { left: 62.43, top: 42.56, width: 9.52, height: 9.97 },
};

export const GARDEN_HOTSPOTS: Record<"pond" | "leftWindows" | "rightWindows", HotspotBox> = {
  pond: { left: 44.18, top: 32.74, width: 21.7, height: 5.5 },
  leftWindows: { left: 21.5, top: 18.0, width: 27.5, height: 15.0 },
  rightWindows: { left: 51.0, top: 18.0, width: 27.5, height: 15.0 },
};

/** Tight isometric glass pane polygons (% inside their parent window HotspotBox). */
export const LEFT_WINDOW_GLASS_CLIP = "polygon(8.6% 27.3%, 74.2% 10.1%, 74.2% 74.6%, 8.6% 91.8%)";
export const RIGHT_WINDOW_GLASS_CLIP = "polygon(20.3% 11.0%, 87.7% 28.9%, 87.7% 91.4%, 20.3% 73.6%)";

/** Windowsill love-letter envelope anchor (% of 756x1344 cottage) when Daily Prompt is waiting. */
export const PROMPT_ENVELOPE_ANCHOR = { x: 67.2, y: 76.49 };
