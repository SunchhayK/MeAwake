import { describe, expect, it } from "vitest";
import {
  ANNEX_STAIRS_1_TO_2,
  ANNEX_STAIRS_2_TO_3,
  COURTYARD_FLOOR_POLYGON,
  COURTYARD_POIS,
  CROSS_WING_PORTALS,
  KITCHEN_FLOOR_POLYGON,
  KITCHEN_PASS_THROUGH,
  KITCHEN_POIS,
  OBSTACLES,
  OBSERVATORY_FLOOR_POLYGON,
  OBSERVATORY_POIS,
  POIS,
  ROOM_FLOORS,
  ROOM_ZOOMIES_LOOP,
  RUN_SPEED,
  chooseNextRoomBehavior,
  createInitialDuckState,
  floorForY,
  isInStairAlcove,
  isPointInObstacle,
  isPointInRoomFloor,
  planFloorTransfer,
  randomRoomFloorPoint,
  replanDuringClimb,
  roomHomePoint,
  stepDuckMovement,
  visualDistance,
} from "@/components/duck-ai";
import { buildTreatMoveIntent } from "@/components/IsometricRoomStage";
import { shouldAcceptPolledState } from "@/components/MeAwakeApp";
import {
  PAIR_SCENE_MAX_MS,
  PAIR_SCENE_MIN_MS,
  advanceRoomTransfer,
  applyPetSeparation,
  choosePetRoomBehavior,
  computePetSeparation,
  nextPairSceneDelayMs,
  pickPairScene,
  planCrossWingTransfer,
  planRoomTransfer,
  retargetRoomTransfer,
  speciesProfile,
  steerTowardDraggedTreat,
} from "@/components/pet-ai";
import { PET_SPECIES, PET_TEMPERAMENTS } from "@/lib/pets";
import { ROOM_IDS, wingForRoom, type RoomId } from "@/lib/room-slots";

function seededRng(seedStart = 12345): () => number {
  let seed = seedStart;
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

describe("6-room East Wing Annex geometry & stairs", () => {
  it("contains all East Wing floor polygons, POIs, home points, and zoomies loops", () => {
    expect(OBSERVATORY_FLOOR_POLYGON.length).toBeGreaterThanOrEqual(4);
    expect(KITCHEN_FLOOR_POLYGON.length).toBeGreaterThanOrEqual(4);
    expect(COURTYARD_FLOOR_POLYGON.length).toBeGreaterThanOrEqual(4);

    for (const room of ["courtyard", "kitchen", "observatory"] as const) {
      for (const v of ROOM_FLOORS[room]) {
        expect(isPointInRoomFloor(v, room), `${room} vertex (${v.x}, ${v.y})`).toBe(true);
      }
      expect(isPointInRoomFloor(roomHomePoint(room), room), `${room} home`).toBe(true);
      for (const pt of ROOM_ZOOMIES_LOOP[room]) {
        expect(isPointInRoomFloor(pt, room), `${room} zoomies (${pt.x}, ${pt.y})`).toBe(true);
      }
    }

    for (const poi of Object.values(COURTYARD_POIS)) {
      expect(isPointInRoomFloor(poi, "courtyard"), `courtyard.${poi.id}`).toBe(true);
    }
    for (const poi of Object.values(KITCHEN_POIS)) {
      expect(isPointInRoomFloor(poi, "kitchen"), `kitchen.${poi.id}`).toBe(true);
    }
    for (const poi of Object.values(OBSERVATORY_POIS)) {
      expect(isPointInRoomFloor(poi, "observatory"), `observatory.${poi.id}`).toBe(true);
    }
    expect(isPointInRoomFloor(KITCHEN_PASS_THROUGH, "kitchen")).toBe(true);
  });

  it("maps floorForY and stair alcoves across both wings", () => {
    expect(floorForY(34)).toBe("garden");
    expect(floorForY(60)).toBe("loft");
    expect(floorForY(84)).toBe("living");
    expect(floorForY(34, "annex")).toBe("observatory");
    expect(floorForY(60, "annex")).toBe("kitchen");
    expect(floorForY(84, "annex")).toBe("courtyard");

    expect(isInStairAlcove({ x: 25.5, y: 68.0 }, true, "annex")).toBe(true);
    expect(isInStairAlcove({ x: 74.5, y: 46.0 }, true, "annex")).toBe(true);
    expect(isInStairAlcove({ x: 50.0, y: 60.0 }, true, "annex")).toBe(false);
    expect(isInStairAlcove({ x: 25.5, y: 68.0 }, false, "annex")).toBe(false);
  });

  it("samples valid random floor points and autonomous behaviors in all 6 rooms", () => {
    const rng = seededRng(2026);
    for (const room of ROOM_IDS) {
      for (let i = 0; i < 40; i++) {
        expect(isPointInRoomFloor(randomRoomFloorPoint(room, rng), room), `${room} sample ${i}`).toBe(true);
      }
      const choice = chooseNextRoomBehavior(
        room,
        { bowlState: "full", petMood: "happy", lastPoi: null },
        rng,
      );
      if (!choice.intoBed && !choice.intoPond) {
        expect(isPointInRoomFloor(choice.target, room), `${room} choice`).toBe(true);
      }
    }
  });

  it("climbs Annex stairs courtyard -> kitchen -> observatory and reverses cleanly", () => {
    const start = createInitialDuckState(COURTYARD_POIS.picnic);
    const up = planFloorTransfer(start, "courtyard", "observatory", OBSERVATORY_POIS.starMat);
    expect(up.isClimbing).toBe(true);
    expect(up.climbingToRoom).toBe("observatory");

    let cursor = -1;
    for (const wp of [...ANNEX_STAIRS_1_TO_2, KITCHEN_PASS_THROUGH, ...ANNEX_STAIRS_2_TO_3]) {
      const idx = up.queue.findIndex((p, i) => i > cursor && p.x === wp.x && p.y === wp.y);
      expect(idx, `missing annex climb step (${wp.x}, ${wp.y})`).toBeGreaterThan(cursor);
      cursor = idx;
    }

    let cur = up;
    let sawAlcove = false;
    for (let i = 0; i < 500; i++) {
      const res = stepDuckMovement(cur, 0.05);
      cur = res.state;
      if (isInStairAlcove(cur.pos, cur.isClimbing, "annex")) sawAlcove = true;
      if (res.arrived) break;
    }
    expect(sawAlcove).toBe(true);
    expect(cur.isClimbing).toBe(false);
    expect(cur.pos.x).toBeCloseTo(OBSERVATORY_POIS.starMat.x, 1);
    expect(cur.pos.y).toBeCloseTo(OBSERVATORY_POIS.starMat.y, 1);

    const down = planFloorTransfer(cur, "observatory", "courtyard", COURTYARD_POIS.picnic);
    let sim = down;
    for (let i = 0; i < 500; i++) {
      const res = stepDuckMovement(sim, 0.05);
      sim = res.state;
      if (res.arrived) break;
    }
    expect(sim.isClimbing).toBe(false);
    expect(sim.pos.x).toBeCloseTo(COURTYARD_POIS.picnic.x, 1);
    expect(sim.pos.y).toBeCloseTo(COURTYARD_POIS.picnic.y, 1);
  });

  it("handles mid-climb replanning on Annex stairs including cross-wing redirection", () => {
    const start = createInitialDuckState(COURTYARD_POIS.picnic);
    let cur = planFloorTransfer(start, "courtyard", "observatory", OBSERVATORY_POIS.starMat);
    for (let i = 0; i < 80; i++) {
      cur = stepDuckMovement(cur, 0.05).state;
      if (cur.isClimbing && cur.pos.y > 64 && cur.pos.y < 76) break;
    }
    expect(cur.isClimbing).toBe(true);
    const sameDest = replanDuringClimb(cur, "observatory", OBSERVATORY_POIS.railing);
    expect(sameDest.isClimbing).toBe(true);
    expect(sameDest.climbingToRoom).toBe("observatory");
    expect(sameDest.queue.filter((w) => w.isClimbStep)).toEqual(cur.queue.filter((w) => w.isClimbStep));

    const toGarden = replanDuringClimb(cur, "garden", roomHomePoint("garden"));
    expect(toGarden.queue.some((w) => w.portalToRoom === "garden")).toBe(true);
  });
});

describe("cross-wing doorway transfer planning", () => {
  it("steps through horizontal doorway portals for all 3 floor pairs", () => {
    const pairs: Array<[RoomId, RoomId]> = [
      ["living", "courtyard"],
      ["courtyard", "living"],
      ["loft", "kitchen"],
      ["kitchen", "loft"],
      ["garden", "observatory"],
      ["observatory", "garden"],
    ];

    for (const [from, to] of pairs) {
      const start = createInitialDuckState(roomHomePoint(from));
      const dest = roomHomePoint(to);
      let plan = planCrossWingTransfer(start, from, to, dest);
      expect(plan.crossesWing, `${from}->${to}`).toBe(true);
      expect(plan.legs).toHaveLength(2);
      expect(plan.legs[0]?.portalToRoom).toBe(to);
      expect(plan.legs[0]?.portalEntry).toEqual(CROSS_WING_PORTALS[from].entry);

      let crossed = false;
      let arrived = false;
      let activeRoom: RoomId = from;
      for (let i = 0; i < 500; i++) {
        const res = advanceRoomTransfer(plan, 0.05);
        plan = res.plan;
        activeRoom = res.activeRoom;
        if (res.crossedPortal) {
          crossed = true;
          expect(res.activeWing).toBe(wingForRoom(to));
          expect(res.motion.pos).toEqual(CROSS_WING_PORTALS[from].entry);
        }
        if (res.arrived) {
          arrived = true;
          expect(res.motion.pos.x).toBeCloseTo(dest.x, 1);
          expect(res.motion.pos.y).toBeCloseTo(dest.y, 1);
          break;
        }
      }
      expect(crossed, `${from}->${to} crossed portal`).toBe(true);
      expect(arrived, `${from}->${to} arrived`).toBe(true);
      expect(activeRoom).toBe(to);
    }
  });

  it("chains stairs then cross-wing doorway when floors and wings both differ", () => {
    const start = createInitialDuckState(POIS.rug);
    const dest = OBSERVATORY_POIS.telescopeSpot;
    let plan = planRoomTransfer(start, "living", "observatory", dest);
    expect(plan.crossesWing).toBe(true);
    expect(plan.legs[0]?.motion.isClimbing).toBe(true);
    expect(plan.legs[0]?.portalToRoom).toBe("observatory");

    let crossed = false;
    let arrived = false;
    for (let i = 0; i < 800; i++) {
      const res = advanceRoomTransfer(plan, 0.05);
      plan = res.plan;
      if (res.crossedPortal) crossed = true;
      if (res.arrived) {
        arrived = true;
        expect(res.activeRoom).toBe("observatory");
        expect(res.motion.pos.x).toBeCloseTo(dest.x, 1);
        expect(res.motion.pos.y).toBeCloseTo(dest.y, 1);
        break;
      }
    }
    expect(crossed).toBe(true);
    expect(arrived).toBe(true);
  });

  it("handles same-room and same-wing transfers via planRoomTransfer", () => {
    const start = createInitialDuckState(COURTYARD_POIS.picnic);
    const local = planRoomTransfer(start, "courtyard", "courtyard", COURTYARD_POIS.lawn);
    expect(local.crossesWing).toBe(false);
    expect(local.legs).toHaveLength(1);

    const climb = planRoomTransfer(start, "courtyard", "kitchen", KITCHEN_POIS.hearth);
    expect(climb.crossesWing).toBe(false);
    expect(climb.legs[0]?.motion.isClimbing).toBe(true);
  });

  it("retargets cross-wing living->kitchen toss before climbing without stranding in living", () => {
    const start = createInitialDuckState(POIS.rug);
    const firstDest = KITCHEN_POIS.hearth;
    const secondDest = KITCHEN_POIS.counter;
    let plan = planRoomTransfer(start, "living", "kitchen", firstDest, {
      speed: RUN_SPEED,
      onArrive: "eating",
      arriveFacing: "left",
    });

    // Advance 0.5s while still walking across 1F Living before starting the climb.
    let activeRoom: RoomId = "living";
    let motion = plan.legs[0]!.motion;
    for (let i = 0; i < 10; i++) {
      const res = advanceRoomTransfer(plan, 0.05);
      plan = res.plan;
      activeRoom = res.activeRoom;
      motion = res.motion;
    }
    expect(activeRoom).toBe("living");
    // planFloorTransfer sets isClimbing immediately while heading to the stairs,
    // so verify the pet is still walking across 1F Living before entering the staircase.
    expect(isPointInRoomFloor(motion.pos, "living")).toBe(true);
    expect(isInStairAlcove(motion.pos, motion.isClimbing, "cottage")).toBe(false);
    expect(motion.pos.y).toBeGreaterThan(76);

    let retargeted = retargetRoomTransfer(plan, motion, activeRoom, "kitchen", secondDest, {
      speed: RUN_SPEED,
      onArrive: "eating",
      arriveFacing: "right",
    });
    expect(retargeted.crossesWing).toBe(true);
    expect(retargeted.legs).toHaveLength(2);
    expect(retargeted.legs[0]?.room).toBe("living");
    expect(retargeted.legs[0]?.wing).toBe("cottage");
    expect(retargeted.legs[0]?.motion).toEqual(motion);

    let crossed = false;
    let arrived = false;
    for (let i = 0; i < 800; i++) {
      const res = advanceRoomTransfer(retargeted, 0.05);
      retargeted = res.plan;
      if (res.crossedPortal) crossed = true;
      if (res.arrived) {
        arrived = true;
        expect(res.activeRoom).toBe("kitchen");
        expect(res.motion.pos.x).toBeCloseTo(secondDest.x, 1);
        expect(res.motion.pos.y).toBeCloseTo(secondDest.y, 1);
        expect(res.motion.activity).toBe("eating");
        expect(res.motion.facing).toBe("right");
        break;
      }
    }
    expect(crossed).toBe(true);
    expect(arrived).toBe(true);
  });

  it("retargets cross-wing living->kitchen toss mid-climb while preserving stair waypoints", () => {
    const start = createInitialDuckState(POIS.rug);
    const firstDest = KITCHEN_POIS.hearth;
    const secondDest = KITCHEN_POIS.counter;
    let plan = planRoomTransfer(start, "living", "kitchen", firstDest, {
      speed: RUN_SPEED,
      onArrive: "eating",
      arriveFacing: "left",
    });

    // Advance ~2s (or until clearly mid-climb on Living->Loft stairs).
    let activeRoom: RoomId = "living";
    let motion = plan.legs[0]!.motion;
    for (let i = 0; i < 60; i++) {
      const res = advanceRoomTransfer(plan, 0.05);
      plan = res.plan;
      activeRoom = res.activeRoom;
      motion = res.motion;
      if (i >= 35 && motion.isClimbing && motion.pos.y < 76 && motion.pos.y > 60) break;
    }
    expect(motion.isClimbing).toBe(true);
    const climbStepsBefore = motion.queue.filter((wp) => wp.isClimbStep);
    expect(climbStepsBefore.length).toBeGreaterThan(0);

    let retargeted = retargetRoomTransfer(plan, motion, activeRoom, "kitchen", secondDest, {
      speed: RUN_SPEED,
      onArrive: "eating",
      arriveFacing: "right",
    });
    expect(retargeted.legs).toHaveLength(2);
    expect(retargeted.legs[0]?.room).toBe("living");
    expect(retargeted.legs[0]?.motion.queue.filter((wp) => wp.isClimbStep)).toEqual(climbStepsBefore);

    let crossed = false;
    let arrived = false;
    for (let i = 0; i < 800; i++) {
      const res = advanceRoomTransfer(retargeted, 0.05);
      retargeted = res.plan;
      if (res.crossedPortal) crossed = true;
      if (res.arrived) {
        arrived = true;
        expect(res.activeRoom).toBe("kitchen");
        expect(res.motion.pos.x).toBeCloseTo(secondDest.x, 1);
        expect(res.motion.pos.y).toBeCloseTo(secondDest.y, 1);
        expect(res.motion.activity).toBe("eating");
        expect(res.motion.facing).toBe("right");
        break;
      }
    }
    expect(crossed).toBe(true);
    expect(arrived).toBe(true);
  });

  it("retargets same-wing living->loft toss mid-climb via replanDuringClimb", () => {
    const start = createInitialDuckState(POIS.rug);
    const firstDest = { x: 40.0, y: 58.6 };
    const secondDest = { x: 58.0, y: 59.0 };
    let plan = planRoomTransfer(start, "living", "loft", firstDest, {
      speed: RUN_SPEED,
      onArrive: "eating",
      arriveFacing: "left",
    });

    let activeRoom: RoomId = "living";
    let motion = plan.legs[0]!.motion;
    for (let i = 0; i < 60; i++) {
      const res = advanceRoomTransfer(plan, 0.05);
      plan = res.plan;
      activeRoom = res.activeRoom;
      motion = res.motion;
      if (motion.isClimbing && motion.pos.y < 76 && motion.pos.y > 60) break;
    }
    expect(motion.isClimbing).toBe(true);
    const climbStepsBefore = motion.queue.filter((wp) => wp.isClimbStep);
    expect(climbStepsBefore.length).toBeGreaterThan(0);

    let retargeted = retargetRoomTransfer(plan, motion, activeRoom, "loft", secondDest, {
      speed: RUN_SPEED,
      onArrive: "eating",
      arriveFacing: "right",
    });
    expect(retargeted.crossesWing).toBe(false);
    expect(retargeted.legs).toHaveLength(1);
    expect(retargeted.legs[0]?.motion.isClimbing).toBe(true);
    expect(retargeted.legs[0]?.motion.queue.filter((wp) => wp.isClimbStep)).toEqual(climbStepsBefore);

    let arrived = false;
    for (let i = 0; i < 600; i++) {
      const res = advanceRoomTransfer(retargeted, 0.05);
      retargeted = res.plan;
      if (res.arrived) {
        arrived = true;
        expect(res.activeRoom).toBe("loft");
        expect(res.motion.pos.x).toBeCloseTo(secondDest.x, 1);
        expect(res.motion.pos.y).toBeCloseTo(secondDest.y, 1);
        expect(res.motion.activity).toBe("eating");
        expect(res.motion.facing).toBe("right");
        break;
      }
    }
    expect(arrived).toBe(true);
  });

  it("rebuilds a stair-safe cross-wing plan when existingPlan is undefined mid-climb", () => {
    const start = createInitialDuckState(POIS.rug);
    let climbing = planFloorTransfer(start, "living", "loft", { x: 46.5, y: 58.6 }, { speed: RUN_SPEED });
    for (let i = 0; i < 80; i++) {
      climbing = stepDuckMovement(climbing, 0.05).state;
      if (climbing.isClimbing && climbing.pos.y < 69) break;
    }
    expect(climbing.isClimbing).toBe(true);
    // At y < 69, floorForY(y, "cottage") === "loft" === bridgeFromRoom for "kitchen",
    // exercising planCrossWingTransfer's mid-climb branch.
    expect(floorForY(climbing.pos.y, "cottage")).toBe("loft");
    const climbStepsBefore = climbing.queue.filter((wp) => wp.isClimbStep);
    expect(climbStepsBefore.length).toBeGreaterThan(0);

    const dest = KITCHEN_POIS.counter;
    let fallbackPlan = retargetRoomTransfer(undefined, climbing, "living", "kitchen", dest, {
      speed: RUN_SPEED,
      onArrive: "eating",
      arriveFacing: "right",
    });
    expect(fallbackPlan.crossesWing).toBe(true);
    expect(fallbackPlan.legs).toHaveLength(2);
    expect(fallbackPlan.legs[0]?.motion.isClimbing).toBe(true);
    expect(fallbackPlan.legs[0]?.motion.queue.filter((wp) => wp.isClimbStep)).toEqual(climbStepsBefore);

    let crossed = false;
    let arrived = false;
    for (let i = 0; i < 800; i++) {
      const res = advanceRoomTransfer(fallbackPlan, 0.05);
      fallbackPlan = res.plan;
      if (res.crossedPortal) crossed = true;
      if (res.arrived) {
        arrived = true;
        expect(res.activeRoom).toBe("kitchen");
        expect(res.motion.pos.x).toBeCloseTo(dest.x, 1);
        expect(res.motion.pos.y).toBeCloseTo(dest.y, 1);
        expect(res.motion.activity).toBe("eating");
        break;
      }
    }
    expect(crossed).toBe(true);
    expect(arrived).toBe(true);
  });
});

describe("species profiles, separation, pair scenes & treat drag", () => {
  it("defines distinct profiles for all 5 species adjusted by temperament", () => {
    const validGaits = new Set(["waddle", "trot", "hop", "loaf"]);
    for (const species of PET_SPECIES) {
      const base = speciesProfile(species);
      expect(validGaits.has(base.gait)).toBe(true);
      expect(base.walkSpeed).toBeGreaterThan(0);
      expect(base.runSpeed).toBeGreaterThan(base.walkSpeed);
      expect(base.favoriteRooms.length).toBeGreaterThan(0);
      for (const temp of PET_TEMPERAMENTS) {
        const tuned = speciesProfile(species, temp);
        expect(tuned.restBias).toBeGreaterThanOrEqual(0.05);
        expect(tuned.restBias).toBeLessThanOrEqual(0.95);
      }
      expect(speciesProfile(species, "sleepy").restBias).toBeGreaterThan(
        speciesProfile(species, "bold").restBias,
      );
    }

    const choice = choosePetRoomBehavior(
      "cat",
      "sleepy",
      "living",
      { bowlState: "empty", petMood: "happy", lastPoi: "rug" },
      () => 0.1,
    );
    expect(choice.target).toBeDefined();
  });

  it("separates overlapping pets deterministically and ignores well-spaced pets", () => {
    const sameSpot = computePetSeparation([
      { id: "a", pos: { x: 50, y: 84 } },
      { id: "b", pos: { x: 50, y: 84 } },
    ]);
    expect(Number.isFinite(sameSpot[0]!.dx)).toBe(true);
    expect(sameSpot[0]!.dx).toBeLessThan(0);
    expect(sameSpot[1]!.dx).toBeGreaterThan(0);

    const spaced = computePetSeparation([
      { id: "a", pos: { x: 38, y: 84 } },
      { id: "b", pos: { x: 62, y: 84 } },
    ]);
    expect(spaced).toEqual([
      { id: "a", dx: 0, dy: 0 },
      { id: "b", dx: 0, dy: 0 },
    ]);

    const adjusted = applyPetSeparation(
      [
        { id: "duck", pos: { x: 50, y: 85 } },
        { id: "corgi", pos: { x: 52, y: 85 } },
      ],
      "living",
    );
    for (const p of adjusted) {
      expect(isPointInRoomFloor(p.pos, "living")).toBe(true);
    }
    expect(visualDistance(adjusted[0]!.pos, adjusted[1]!.pos)).toBeGreaterThan(
      visualDistance({ x: 50, y: 85 }, { x: 52, y: 85 }),
    );
  });

  it("picks cozy pair scenes and schedules delays in 45-90s", () => {
    expect(pickPairScene([{ id: "only", species: "duck" }])).toBeNull();
    expect(nextPairSceneDelayMs(() => 0)).toBe(PAIR_SCENE_MIN_MS);
    expect(nextPairSceneDelayMs(() => 1)).toBe(PAIR_SCENE_MAX_MS);

    const rng = seededRng(77);
    const seen = new Set<string>();
    for (let i = 0; i < 80; i++) {
      const scene = pickPairScene(
        [
          { id: "p1", species: "cat", temperament: "sleepy" },
          { id: "p2", species: "frog", temperament: "bold" },
          { id: "p3", species: "corgi", temperament: "bold" },
        ],
        rng,
        "courtyard",
      );
      expect(scene).not.toBeNull();
      expect(scene!.actorId).not.toBe(scene!.targetId);
      expect(scene!.durationMs).toBeGreaterThan(0);
      seen.add(scene!.kind);
    }
    expect(seen.has("cat_watches_frog")).toBe(true);
    expect(seen.has("corgi_greets_yard")).toBe(true);
  });

  it("steers nearby pets toward dragged treats and ignores far-away treats", () => {
    const far = steerTowardDraggedTreat(
      { pos: { x: 30, y: 84 }, facing: "left", species: "corgi" },
      { x: 70, y: 84 },
      "living",
      { maxRange: 25 },
    );
    expect(far.interested).toBe(false);
    expect(far.pos).toEqual({ x: 30, y: 84 });

    const near = steerTowardDraggedTreat(
      { pos: { x: 46, y: 84 }, facing: "left", species: "bunny" },
      { x: 60, y: 84 },
      "living",
      { dtSeconds: 0.1 },
    );
    expect(near.interested).toBe(true);
    expect(near.facing).toBe("right");
    expect(near.hop).toBe(true);
    expect(near.pos.x).toBeGreaterThan(46);
    expect(isPointInRoomFloor(near.pos, "living")).toBe(true);
    expect(isPointInObstacle(near.pos, OBSTACLES.bowl)).toBe(false);

    const arrived = steerTowardDraggedTreat(
      { pos: { x: 52, y: 85 }, facing: "left", species: "duck" },
      { x: 54, y: 85 },
      "living",
    );
    expect(arrived.reached).toBe(true);
  });

  it("preserves treatId, treatPos, and eating arrival on cross-floor treat toss", () => {
    const rightIntent = buildTreatMoveIntent({ x: 61.5, y: 36.8 }, "treat-123");
    expect(rightIntent).toEqual({
      kind: "walk",
      point: { x: 61.5, y: 36.0 },
      arriveActivity: "eating",
      arriveFacing: "right",
      treatPos: { x: 61.5, y: 36.0 },
      treatId: "treat-123",
    });

    const leftIntent = buildTreatMoveIntent({ x: 39.0, y: 60.8 }, "treat-456");
    expect(leftIntent.arriveFacing).toBe("left");
    expect(leftIntent.treatPos).toEqual({ x: 39.0, y: 60.0 });
    expect(leftIntent.treatId).toBe("treat-456");
    expect(leftIntent.arriveActivity).toBe("eating");
  });

  it("rejects stale-revision and superseded in-flight polls", () => {
    expect(
      shouldAcceptPolledState({
        versionAtStart: 3,
        currentVersion: 4,
        prevRevision: 10,
        nextRevision: 11,
      }),
    ).toBe(false);

    expect(
      shouldAcceptPolledState({
        versionAtStart: 5,
        currentVersion: 5,
        prevRevision: 12,
        nextRevision: 11,
      }),
    ).toBe(false);

    expect(
      shouldAcceptPolledState({
        versionAtStart: 5,
        currentVersion: 5,
        prevRevision: 12,
        nextRevision: 12,
      }),
    ).toBe(true);

    expect(
      shouldAcceptPolledState({
        versionAtStart: 5,
        currentVersion: 5,
        prevRevision: 12,
        nextRevision: 13,
      }),
    ).toBe(true);
  });

  it("never schedules floor nap_beside with a duck as the napping actor", () => {
    const pets = [
      { id: "duck-1", species: "duck" as const, temperament: "sleepy" as const, room: "living" as const },
      { id: "bunny-1", species: "bunny" as const, temperament: "sleepy" as const, room: "living" as const },
    ];
    for (let i = 0; i < 60; i++) {
      let step = 0;
      const seq = [i / 60, ((i * 7) % 60) / 60, ((i * 13) % 60) / 60];
      const scene = pickPairScene(pets, () => seq[step++ % seq.length]!, "living");
      if (scene?.kind === "nap_beside") {
        expect(scene.actorId).not.toBe("duck-1");
      }
    }
  });
});
