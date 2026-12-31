/**
 * Multi-pet autonomous AI, 6-room cross-wing transfer planning, species profiles,
 * separation steering, cozy pair scenes, and treat-drag attraction.
 * Pure TypeScript — safe in both browser components and Vitest node tests.
 */

import type { PetSpecies, PetTemperament } from "@/lib/pets";
import { ROOMS, adjacentRoomAcrossWing, wingForRoom, type RoomId, type WingId } from "@/lib/room-slots";
import {
  COTTAGE_HW_RATIO,
  COTTAGE_WH_RATIO,
  CROSS_WING_PORTALS,
  chooseNextRoomBehavior,
  clampToRoomFloor,
  createInitialDuckState,
  floorForY,
  getActiveObstacles,
  planFloorTransfer,
  planWalkTo,
  roomHomePoint,
  stepDuckMovement,
  visualDistance,
  type DuckMotionState,
  type Facing,
  type FloorTransferOptions,
  type ObstacleEllipse,
  type Point,
  type RoamChoice,
  type RoamContext,
} from "./duck-ai";

export type PetGait = "waddle" | "trot" | "hop" | "loaf";

export interface SpeciesProfile {
  species: PetSpecies;
  walkSpeed: number;
  runSpeed: number;
  gait: PetGait;
  favoriteRooms: readonly RoomId[];
  /** Base probability of favoring calm resting/loafing behaviors (0..1). */
  restBias: number;
}

const BASE_SPECIES_PROFILES: Readonly<Record<PetSpecies, SpeciesProfile>> = {
  duck: {
    species: "duck",
    walkSpeed: 11.5,
    runSpeed: 20.0,
    gait: "waddle",
    favoriteRooms: ["living", "garden", "courtyard"],
    restBias: 0.3,
  },
  cat: {
    species: "cat",
    walkSpeed: 10.5,
    runSpeed: 19.0,
    gait: "loaf",
    favoriteRooms: ["loft", "observatory", "kitchen"],
    restBias: 0.55,
  },
  bunny: {
    species: "bunny",
    walkSpeed: 13.0,
    runSpeed: 22.5,
    gait: "hop",
    favoriteRooms: ["living", "garden", "courtyard"],
    restBias: 0.25,
  },
  frog: {
    species: "frog",
    walkSpeed: 9.5,
    runSpeed: 18.0,
    gait: "hop",
    favoriteRooms: ["garden", "courtyard", "kitchen"],
    restBias: 0.42,
  },
  corgi: {
    species: "corgi",
    walkSpeed: 12.5,
    runSpeed: 21.5,
    gait: "trot",
    favoriteRooms: ["courtyard", "kitchen", "living"],
    restBias: 0.22,
  },
};

function clamp01(value: number): number {
  return Math.max(0.05, Math.min(0.95, value));
}

/**
 * Well-spaced default spawn spots so newly loaded or adopted pets start cleanly
 * clear of furniture (1F bowl/lamp, 2F record player, 3F pond/birdbath/lantern).
 */
export function defaultPetSpawnPoint(
  species: PetSpecies,
  room: RoomId,
  indexInRoom = 0,
  obstacles: readonly ObstacleEllipse[] = [],
): Point {
  let base: Point | null = null;
  if (species === "duck" && room === "living") base = { x: 50.5, y: 84.8 };
  else if (species === "bunny" && room === "living") base = { x: 59.0, y: 83.4 };
  else if (species === "cat" && room === "loft") base = { x: 46.5, y: 58.6 };
  else if (species === "frog" && room === "garden") base = { x: 63.5, y: 39.2 };
  else if (species === "corgi" && (room === "living" || room === "courtyard")) {
    base = { x: 45.0, y: 86.2 };
  }

  const origin = base ?? roomHomePoint(room);
  const offsetX = base
    ? 0
    : indexInRoom === 0
      ? 0
      : (indexInRoom % 2 === 0 ? -1 : 1) * (5 + (indexInRoom % 3) * 2.5);
  return clampToRoomFloor({ x: origin.x + offsetX, y: origin.y }, room, obstacles);
}

/** Returns a pet's movement and resting profile adjusted by its individual temperament. */
export function speciesProfile(
  species: PetSpecies,
  temperament?: PetTemperament,
): SpeciesProfile {
  const base = BASE_SPECIES_PROFILES[species];
  if (!temperament) return { ...base, favoriteRooms: [...base.favoriteRooms] };

  let speedMult = 1;
  let restDelta = 0;
  if (temperament === "sleepy") {
    speedMult = 0.92;
    restDelta = 0.2;
  } else if (temperament === "bold") {
    speedMult = 1.08;
    restDelta = -0.12;
  } else if (temperament === "shy") {
    speedMult = 0.95;
    restDelta = 0.06;
  }

  return {
    ...base,
    walkSpeed: Number((base.walkSpeed * speedMult).toFixed(2)),
    runSpeed: Number((base.runSpeed * speedMult).toFixed(2)),
    favoriteRooms: [...base.favoriteRooms],
    restBias: Number(clamp01(base.restBias + restDelta).toFixed(2)),
  };
}

/** Picks a cozy room-appropriate destination tuned by species and temperament. */
export function choosePetRoomBehavior(
  species: PetSpecies,
  temperament: PetTemperament | undefined,
  room: RoomId,
  ctx: RoamContext,
  rng: () => number = Math.random,
): RoamChoice {
  const profile = speciesProfile(species, temperament);
  const adjustedMood =
    ctx.petMood === "hibernating"
      ? ctx.petMood
      : profile.restBias >= 0.65 && rng() < profile.restBias
        ? "sleepy"
        : ctx.petMood;
  return chooseNextRoomBehavior(room, { ...ctx, petMood: adjustedMood }, rng);
}

// ---------------------------------------------------------------------------
// 6-room cross-wing doorway & staircase transfer planning

export interface RoomTransferLeg {
  room: RoomId;
  wing: WingId;
  motion: DuckMotionState;
  /** Set when completing this leg walks through a horizontal cross-wing portal. */
  portalToRoom: RoomId | null;
  portalEntry: Point | null;
}

export interface RoomTransferPlan {
  fromRoom: RoomId;
  toRoom: RoomId;
  legs: RoomTransferLeg[];
  crossesWing: boolean;
}

/**
 * Plans a horizontal cross-wing transfer between the West Wing (`cottage`) and
 * East Wing (`annex`). When floors differ, climbs the source wing's stairs to the
 * matching floor first, walks through the doorway portal, then finishes on the
 * destination wing's floor.
 */
export function planCrossWingTransfer(
  state: DuckMotionState,
  fromRoom: RoomId,
  toRoom: RoomId,
  finalTarget: Point,
  opts: FloorTransferOptions = {},
): RoomTransferPlan {
  if (wingForRoom(fromRoom) === wingForRoom(toRoom)) {
    const motion =
      fromRoom === toRoom
        ? planWalkTo(state, finalTarget, {
            room: toRoom,
            speed: opts.speed,
            onArrive: opts.onArrive,
            arriveFacing: opts.arriveFacing,
            targetPoi: opts.targetPoi,
            intoBed: opts.intoBed,
            intoPond: opts.intoPond,
            hasSuitcase: opts.hasSuitcase,
            extraObstacles: opts.extraObstaclesByRoom?.[toRoom],
          })
        : planFloorTransfer(state, fromRoom, toRoom, finalTarget, opts);
    return {
      fromRoom,
      toRoom,
      crossesWing: false,
      legs: [
        {
          room: fromRoom,
          wing: wingForRoom(fromRoom),
          motion,
          portalToRoom: null,
          portalEntry: null,
        },
      ],
    };
  }

  const bridgeFromRoom: RoomId =
    ROOMS[fromRoom].floor === ROOMS[toRoom].floor
      ? fromRoom
      : adjacentRoomAcrossWing(toRoom);
  const portal = CROSS_WING_PORTALS[bridgeFromRoom];

  const leg1Motion =
    fromRoom === bridgeFromRoom && !state.isClimbing
      ? planWalkTo(state, portal.exit, {
          room: fromRoom,
          speed: opts.speed,
          onArrive: "walking",
          arriveFacing: wingForRoom(fromRoom) === "cottage" ? "right" : "left",
          targetPoi: null,
          hasSuitcase: fromRoom === "living" && opts.hasSuitcase,
          extraObstacles: opts.extraObstaclesByRoom?.[fromRoom],
        })
      : planFloorTransfer(state, fromRoom, bridgeFromRoom, portal.exit, {
          speed: opts.speed,
          onArrive: "walking",
          arriveFacing: wingForRoom(fromRoom) === "cottage" ? "right" : "left",
          targetPoi: null,
          hasSuitcase: opts.hasSuitcase,
          extraObstaclesByRoom: opts.extraObstaclesByRoom,
        });

  // Ensure the pet visibly steps onto the exact doorway threshold before crossing wings.
  const leg1Queue = [...leg1Motion.queue];
  const lastWp = leg1Queue[leg1Queue.length - 1];
  if (!lastWp || visualDistance(lastWp, portal.exit) > 0.05) {
    leg1Queue.push({ x: portal.exit.x, y: portal.exit.y, portalToRoom: portal.to });
  } else {
    leg1Queue[leg1Queue.length - 1] = { ...lastWp, portalToRoom: portal.to };
  }

  const leg2Start = createInitialDuckState(portal.entry);
  leg2Start.facing = wingForRoom(toRoom) === "annex" ? "right" : "left";

  const leg2Motion = planWalkTo(leg2Start, finalTarget, {
    room: toRoom,
    speed: opts.speed,
    onArrive: opts.onArrive ?? "idle",
    arriveFacing: opts.arriveFacing ?? null,
    targetPoi: opts.targetPoi ?? null,
    intoBed: opts.intoBed,
    intoPond: opts.intoPond,
    hasSuitcase: toRoom === "living" && opts.hasSuitcase,
    extraObstacles: opts.extraObstaclesByRoom?.[toRoom],
  });

  return {
    fromRoom,
    toRoom,
    crossesWing: true,
    legs: [
      {
        room: fromRoom,
        wing: wingForRoom(fromRoom),
        motion: { ...leg1Motion, queue: leg1Queue },
        portalToRoom: portal.to,
        portalEntry: { ...portal.entry },
      },
      {
        room: toRoom,
        wing: wingForRoom(toRoom),
        motion: leg2Motion,
        portalToRoom: null,
        portalEntry: null,
      },
    ],
  };
}

/** Plans movement between any two of the 6 rooms (walk, wing stairs, or cross-wing doorway). */
export function planRoomTransfer(
  state: DuckMotionState,
  fromRoom: RoomId,
  toRoom: RoomId,
  finalTarget: Point = roomHomePoint(toRoom),
  opts: FloorTransferOptions = {},
): RoomTransferPlan {
  if (wingForRoom(fromRoom) !== wingForRoom(toRoom)) {
    return planCrossWingTransfer(state, fromRoom, toRoom, finalTarget, opts);
  }
  const motion =
    fromRoom === toRoom
      ? planWalkTo(state, finalTarget, {
          room: toRoom,
          speed: opts.speed,
          onArrive: opts.onArrive,
          arriveFacing: opts.arriveFacing,
          targetPoi: opts.targetPoi,
          intoBed: opts.intoBed,
          intoPond: opts.intoPond,
          hasSuitcase: opts.hasSuitcase,
          extraObstacles: opts.extraObstaclesByRoom?.[toRoom],
        })
      : planFloorTransfer(state, fromRoom, toRoom, finalTarget, opts);

  return {
    fromRoom,
    toRoom,
    crossesWing: false,
    legs: [
      {
        room: fromRoom,
        wing: wingForRoom(fromRoom),
        motion,
        portalToRoom: null,
        portalEntry: null,
      },
    ],
  };
}

/**
 * Retargets an in-flight or missing transfer toward `finalTarget` inside `targetRoom`
 * without losing origin-wing position, active climb waypoints, or the doorway crossing.
 */
export function retargetRoomTransfer(
  existingPlan: RoomTransferPlan | undefined,
  curMotion: DuckMotionState,
  curRoom: RoomId,
  targetRoom: RoomId,
  finalTarget: Point,
  opts: FloorTransferOptions = {},
): RoomTransferPlan {
  if (existingPlan && existingPlan.toRoom === targetRoom && existingPlan.legs.length >= 2) {
    const keptLegs = existingPlan.legs.slice(0, -1);
    const prevLeg = keptLegs[keptLegs.length - 1]!;
    const updatedFirstLeg: RoomTransferLeg = { ...keptLegs[0]!, motion: curMotion };
    const prefixLegs =
      keptLegs.length === 1 ? [updatedFirstLeg] : [updatedFirstLeg, ...keptLegs.slice(1)];

    const entryPoint = prevLeg.portalEntry ?? CROSS_WING_PORTALS[prevLeg.room].entry;
    const finalStart = createInitialDuckState(entryPoint);
    finalStart.facing = wingForRoom(targetRoom) === "annex" ? "right" : "left";

    const finalMotion = planWalkTo(finalStart, finalTarget, {
      room: targetRoom,
      speed: opts.speed,
      onArrive: opts.onArrive ?? "idle",
      arriveFacing: opts.arriveFacing ?? null,
      targetPoi: opts.targetPoi ?? null,
      intoBed: opts.intoBed,
      intoPond: opts.intoPond,
      hasSuitcase: targetRoom === "living" && opts.hasSuitcase,
      extraObstacles: opts.extraObstaclesByRoom?.[targetRoom],
    });

    return {
      ...existingPlan,
      legs: [
        ...prefixLegs,
        {
          room: targetRoom,
          wing: wingForRoom(targetRoom),
          motion: finalMotion,
          portalToRoom: null,
          portalEntry: null,
        },
      ],
    };
  }

  if (existingPlan && existingPlan.toRoom === targetRoom && existingPlan.legs.length === 1) {
    const motion =
      curMotion.isClimbing || curRoom !== targetRoom
        ? planFloorTransfer(curMotion, curRoom, targetRoom, finalTarget, opts)
        : planWalkTo(curMotion, finalTarget, {
            room: targetRoom,
            speed: opts.speed,
            onArrive: opts.onArrive,
            arriveFacing: opts.arriveFacing,
            targetPoi: opts.targetPoi,
            intoBed: opts.intoBed,
            intoPond: opts.intoPond,
            hasSuitcase: targetRoom === "living" && opts.hasSuitcase,
            extraObstacles: opts.extraObstaclesByRoom?.[targetRoom],
          });

    return {
      fromRoom: curRoom,
      toRoom: targetRoom,
      crossesWing: false,
      legs: [
        {
          room: existingPlan.legs[0]!.room,
          wing: wingForRoom(targetRoom),
          motion,
          portalToRoom: null,
          portalEntry: null,
        },
      ],
    };
  }

  const startFloor = curMotion.isClimbing
    ? floorForY(curMotion.pos.y, wingForRoom(curRoom))
    : curRoom;
  return planRoomTransfer(curMotion, startFloor, targetRoom, finalTarget, opts);
}

export interface TransferStepResult {
  plan: RoomTransferPlan;
  activeRoom: RoomId;
  activeWing: WingId;
  motion: DuckMotionState;
  crossedPortal: boolean;
  arrived: boolean;
}

/** Advances the active leg of a `RoomTransferPlan`, stepping seamlessly through cross-wing portals. */
export function advanceRoomTransfer(
  plan: RoomTransferPlan,
  dtSeconds: number,
): TransferStepResult {
  const activeLeg = plan.legs[0];
  if (!activeLeg) {
    return {
      plan,
      activeRoom: plan.toRoom,
      activeWing: wingForRoom(plan.toRoom),
      motion: createInitialDuckState(roomHomePoint(plan.toRoom)),
      crossedPortal: false,
      arrived: true,
    };
  }

  const step = stepDuckMovement(activeLeg.motion, dtSeconds);
  if (step.arrived && plan.legs.length > 1) {
    const remaining = plan.legs.slice(1);
    const nextLeg = remaining[0]!;
    return {
      plan: { ...plan, legs: remaining },
      activeRoom: nextLeg.room,
      activeWing: nextLeg.wing,
      motion: nextLeg.motion,
      crossedPortal: true,
      arrived: false,
    };
  }

  const activeRoom =
    plan.legs.length === 1 && !step.state.isClimbing ? plan.toRoom : activeLeg.room;
  const updatedLeg: RoomTransferLeg = { ...activeLeg, room: activeRoom, motion: step.state };
  const nextLegs = [updatedLeg, ...plan.legs.slice(1)];
  return {
    plan: { ...plan, legs: nextLegs },
    activeRoom,
    activeWing: updatedLeg.wing,
    motion: step.state,
    crossedPortal: false,
    arrived: step.arrived,
  };
}

// ---------------------------------------------------------------------------
// Soft pet-to-pet separation steering

export interface SeparablePet {
  id: string;
  pos: Point;
  species?: PetSpecies;
  /** Optional custom visual clearance radius in % of 756px width. */
  radius?: number;
}

export interface SeparationOffset {
  id: string;
  dx: number;
  dy: number;
}

export const DEFAULT_PET_SEPARATION_DIST = 11.5;

/**
 * Computes gentle repulsion offsets so multiple pets sharing a floor avoid
 * overlapping sprites. Operates in aspect-corrected visual space.
 */
export function computePetSeparation(
  petsOnFloor: readonly SeparablePet[],
  opts: { minDistance?: number; strength?: number; maxPush?: number } = {},
): SeparationOffset[] {
  const minDistance = opts.minDistance ?? DEFAULT_PET_SEPARATION_DIST;
  const strength = opts.strength ?? 0.5;
  const maxPush = opts.maxPush ?? 4.5;

  const accum = new Map<string, { dx: number; dy: number }>();
  for (const pet of petsOnFloor) accum.set(pet.id, { dx: 0, dy: 0 });

  for (let i = 0; i < petsOnFloor.length; i++) {
    for (let j = i + 1; j < petsOnFloor.length; j++) {
      const a = petsOnFloor[i]!;
      const b = petsOnFloor[j]!;
      const required =
        a.radius !== undefined && b.radius !== undefined
          ? a.radius + b.radius
          : minDistance;

      const rawDx = b.pos.x - a.pos.x;
      const rawDyVis = (b.pos.y - a.pos.y) * COTTAGE_HW_RATIO;
      const dist = Math.hypot(rawDx, rawDyVis);
      if (dist >= required) continue;

      const overlap = required - dist;
      const pushMag = Math.min(maxPush, overlap * strength);

      let ux = 0;
      let uyVis = 0;
      if (dist < 1e-4) {
        // Deterministic horizontal split when two pets share exact coordinates.
        const sign = a.id.localeCompare(b.id) <= 0 ? 1 : -1;
        ux = sign;
        uyVis = 0;
      } else {
        ux = rawDx / dist;
        uyVis = rawDyVis / dist;
      }

      const pushX = ux * pushMag;
      const pushY = uyVis * pushMag * COTTAGE_WH_RATIO;

      const aa = accum.get(a.id)!;
      const bb = accum.get(b.id)!;
      aa.dx -= pushX;
      aa.dy -= pushY;
      bb.dx += pushX;
      bb.dy += pushY;
    }
  }

  return petsOnFloor.map((pet) => {
    const v = accum.get(pet.id) ?? { dx: 0, dy: 0 };
    const len = Math.hypot(v.dx, v.dy * COTTAGE_HW_RATIO);
    if (len > maxPush && len > 0) {
      const scale = maxPush / len;
      return { id: pet.id, dx: v.dx * scale, dy: v.dy * scale };
    }
    return { id: pet.id, dx: v.dx, dy: v.dy };
  });
}

/** Applies separation offsets and clamps every adjusted pet back inside `room`. */
export function applyPetSeparation(
  petsOnFloor: readonly SeparablePet[],
  room: RoomId,
  opts: {
    minDistance?: number;
    strength?: number;
    maxPush?: number;
    obstacles?: readonly ObstacleEllipse[];
  } = {},
): Array<{ id: string; pos: Point }> {
  const offsets = computePetSeparation(petsOnFloor, opts);
  const byId = new Map(offsets.map((o) => [o.id, o]));
  const obstacles = opts.obstacles ?? getActiveObstacles({ room });
  return petsOnFloor.map((pet) => {
    const off = byId.get(pet.id) ?? { dx: 0, dy: 0 };
    const moved = { x: pet.pos.x + off.dx, y: pet.pos.y + off.dy };
    return { id: pet.id, pos: clampToRoomFloor(moved, room, obstacles) };
  });
}

// ---------------------------------------------------------------------------
// Staged cozy pet-to-pet pair scenes (every 45-90s)

export type PairSceneKind =
  | "follow"
  | "nap_beside"
  | "nose_boop"
  | "share_snack"
  | "startle_hop"
  | "cat_watches_frog"
  | "corgi_greets_yard";

export const PAIR_SCENE_MIN_MS = 45_000;
export const PAIR_SCENE_MAX_MS = 90_000;

export function nextPairSceneDelayMs(rng: () => number = Math.random): number {
  const r = Math.max(0, Math.min(1, rng()));
  return Math.round(PAIR_SCENE_MIN_MS + r * (PAIR_SCENE_MAX_MS - PAIR_SCENE_MIN_MS));
}

export interface RoomPetSnapshot {
  id: string;
  species: PetSpecies;
  temperament?: PetTemperament;
  name?: string;
  pos?: Point;
  activity?: string;
}

export interface PairScene {
  kind: PairSceneKind;
  actorId: string;
  targetId: string;
  durationMs: number;
  line: string;
}

const PAIR_SCENE_LINES: Readonly<Record<PairSceneKind, string>> = {
  follow: "trots right after their buddy",
  nap_beside: "curls up for a side-by-side nap",
  nose_boop: "shares a tiny nose boop",
  share_snack: "splits a cozy snack together",
  startle_hop: "does a surprised little hop",
  cat_watches_frog: "stares intently at every frog hop",
  corgi_greets_yard: "zooms over to welcome everyone to the yard",
};

/**
 * Picks a cozy staged moment between two pets sharing a room, or `null` when
 * fewer than two pets are present.
 */
export function pickPairScene(
  petsInRoom: readonly RoomPetSnapshot[],
  rng: () => number = Math.random,
  room?: RoomId,
): PairScene | null {
  if (petsInRoom.length < 2) return null;

  const candidates: Array<{ kind: PairSceneKind; actor: RoomPetSnapshot; target: RoomPetSnapshot; weight: number }> = [];
  const cat = petsInRoom.find((p) => p.species === "cat");
  const frog = petsInRoom.find((p) => p.species === "frog");
  const corgi = petsInRoom.find((p) => p.species === "corgi");

  if (cat && frog) {
    candidates.push({ kind: "cat_watches_frog", actor: cat, target: frog, weight: 2.2 });
  }
  if (corgi && (!room || room === "courtyard")) {
    const buddy = petsInRoom.find((p) => p.id !== corgi.id)!;
    candidates.push({ kind: "corgi_greets_yard", actor: corgi, target: buddy, weight: 2.0 });
  }

  const idxA = Math.floor(Math.max(0, Math.min(0.999999, rng())) * petsInRoom.length);
  const idxB = (idxA + 1 + Math.floor(Math.max(0, Math.min(0.999999, rng())) * (petsInRoom.length - 1))) % petsInRoom.length;
  const actor = petsInRoom[idxA]!;
  const target = petsInRoom[idxB]!;

  const napWeight =
    actor.temperament === "sleepy" || target.temperament === "sleepy" ? 1.8 : 1.0;

  candidates.push(
    { kind: "follow", actor, target, weight: 1.0 },
    ...(actor.species !== "duck" ? [{ kind: "nap_beside" as const, actor, target, weight: napWeight }] : []),
    { kind: "nose_boop", actor, target, weight: 1.1 },
    { kind: "share_snack", actor, target, weight: 1.0 },
    { kind: "startle_hop", actor, target, weight: 0.7 },
  );

  const totalWeight = candidates.reduce((sum, c) => sum + c.weight, 0);
  let pick = Math.max(0, Math.min(0.999999, rng())) * totalWeight;
  let chosen = candidates[candidates.length - 1]!;
  for (const c of candidates) {
    pick -= c.weight;
    if (pick <= 0) {
      chosen = c;
      break;
    }
  }

  const durationMs =
    chosen.kind === "nap_beside"
      ? 10_000
      : chosen.kind === "startle_hop"
        ? 3_200
        : chosen.kind === "nose_boop"
          ? 4_200
          : 6_500;

  return {
    kind: chosen.kind,
    actorId: chosen.actor.id,
    targetId: chosen.target.id,
    durationMs,
    line: PAIR_SCENE_LINES[chosen.kind],
  };
}

// ---------------------------------------------------------------------------
// Dragged treat attraction

export interface TreatSteerResult {
  pos: Point;
  facing: Facing;
  interested: boolean;
  reached: boolean;
  hop: boolean;
}

/**
 * Steers a nearby pet excitedly toward a treat while the user drags it over the room.
 * Clamps movement inside `ROOM_FLOORS[room]` and avoids room obstacles.
 */
export function steerTowardDraggedTreat(
  pet: {
    pos: Point;
    facing?: Facing;
    species?: PetSpecies;
    temperament?: PetTemperament;
  },
  treatPoint: Point,
  room: RoomId,
  opts: {
    dtSeconds?: number;
    maxRange?: number;
    stopDistance?: number;
    obstacles?: readonly ObstacleEllipse[];
  } = {},
): TreatSteerResult {
  const dt = Math.max(0, Math.min(0.25, opts.dtSeconds ?? 0.05));
  const maxRange = opts.maxRange ?? 42;
  const stopDistance = opts.stopDistance ?? 5.5;
  const obstacles = opts.obstacles ?? getActiveObstacles({ room });
  const target = clampToRoomFloor(treatPoint, room, obstacles);

  const dist = visualDistance(pet.pos, target);
  const currentFacing: Facing = pet.facing ?? "left";
  if (dist > maxRange) {
    return {
      pos: { ...pet.pos },
      facing: currentFacing,
      interested: false,
      reached: false,
      hop: false,
    };
  }

  const dx = target.x - pet.pos.x;
  const dy = target.y - pet.pos.y;
  const facing: Facing = Math.abs(dx) > 0.2 ? (dx > 0 ? "right" : "left") : currentFacing;
  const profile = speciesProfile(pet.species ?? "duck", pet.temperament);
  const bouncy = profile.gait === "hop" || dist < 16;

  if (dist <= stopDistance) {
    return {
      pos: { ...pet.pos },
      facing,
      interested: true,
      reached: true,
      hop: bouncy,
    };
  }

  const maxStep = profile.runSpeed * 0.8 * dt;
  const moveDist = Math.min(maxStep, dist - stopDistance);
  const ratio = dist > 0 ? moveDist / dist : 0;
  const next = clampToRoomFloor(
    { x: pet.pos.x + dx * ratio, y: pet.pos.y + dy * ratio },
    room,
    obstacles,
  );

  return {
    pos: next,
    facing,
    interested: true,
    reached: visualDistance(next, target) <= stopDistance + 0.15,
    hop: bouncy,
  };
}
