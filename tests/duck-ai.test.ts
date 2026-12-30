import { describe, expect, it } from "vitest";
import {
  BED_ENTRY,
  CLIMB_SPEED,
  COTTAGE_HW_RATIO,
  COTTAGE_WH_RATIO,
  FLOOR_DIAMOND,
  GARDEN_FLOOR_POLYGON,
  GARDEN_HOTSPOTS,
  GARDEN_POIS,
  LOFT_FLOOR_POLYGON,
  LOFT_HOTSPOTS,
  LOFT_PASS_THROUGH,
  LOFT_POIS,
  OBSTACLES,
  POIS,
  POND_CENTER,
  POND_ENTRY,
  POND_RIM_OBSTACLE,
  ROOM_FLOORS,
  ROOM_HOTSPOTS,
  ROOM_ZOOMIES_LOOP,
  STAIRS_1_TO_2,
  STAIRS_2_TO_3,
  WALK_SPEED,
  ZOOMIES_LOOP,
  canAutoRoamFrom,
  chooseNextBehavior,
  chooseNextRoomBehavior,
  clampToFloor,
  clampToRoomFloor,
  createInitialDuckState,
  getActiveObstacles,
  isInStairAlcove,
  isPointInFloor,
  isPointInObstacle,
  isPointInRoomFloor,
  planFloorTransfer,
  planWalkTo,
  planZoomies,
  randomFloorPoint,
  randomRoomFloorPoint,
  replanDuringClimb,
  stepDuckMovement,
  visualDistance,
} from "@/components/duck-ai";
import { shouldHandleKeyBump } from "@/components/IsometricRoomStage";
import {
  BOWL_HITBOX_PCT,
  COTTAGE_HEIGHT,
  COTTAGE_WIDTH,
  DECOR_SLOT_ANCHORS,
  FLOOR_BANDS,
  anchorStyle,
  decorHitboxPct,
  decorItemAnchor,
  decorObstacleFor,
  duckHitboxPct,
  duckSizeForStage,
  duckSleepEyelids,
} from "@/components/sprite-layout";
import { ROOM_SLOTS } from "@/lib/room-slots";

describe("unified cottage aspect ratio & anchorStyle", () => {
  it("computes heightPct using 756/1344 portrait ratio for square sprites", () => {
    expect(COTTAGE_WIDTH).toBe(756);
    expect(COTTAGE_HEIGHT).toBe(1344);
    expect(COTTAGE_WH_RATIO).toBeCloseTo(0.5625, 4);
    expect(COTTAGE_HW_RATIO).toBeCloseTo(16 / 9, 4);

    const style = anchorStyle({ x: 50, bottom: 84, size: 16, padBottom: 0 });
    expect(style.width).toBe("16%");
    expect(style.left).toBe("42%");
    // heightPct = 16 * 0.5625 = 9.0%, so top = 84 - 9 = 75%
    expect(style.top).toBe("75%");
  });

  it("orders floor bands cleanly from 3F Garden down to 1F Living", () => {
    expect(FLOOR_BANDS.garden.centerY).toBeLessThan(FLOOR_BANDS.loft.centerY);
    expect(FLOOR_BANDS.loft.centerY).toBeLessThan(FLOOR_BANDS.living.centerY);
    expect(FLOOR_BANDS.garden.yMin).toBeGreaterThan(0);
    expect(FLOOR_BANDS.living.yMax).toBeLessThan(100);
  });
});

describe("1F Living FLOOR_DIAMOND geometry (756x1344)", () => {
  it("contains rug center and all polygon vertices", () => {
    expect(isPointInFloor(POIS.rug)).toBe(true);
    for (const v of FLOOR_DIAMOND) {
      expect(isPointInFloor(v)).toBe(true);
    }
  });

  it("rejects upper floors, walls, bed interior, potted plant, and outside margins", () => {
    const outOfBounds = [
      { x: 50, y: 20 }, // 3F glass roof
      { x: 50, y: 59 }, // 2F loft rug
      { x: 31, y: 72 }, // 1F left window
      { x: 67, y: 72 }, // 1F right window
      { x: 72, y: 81 }, // 1F potted plant
      { x: 50, y: 77.6 }, // inside straw bed cushion
      { x: 50, y: 94.5 }, // stone foundation
      { x: 10, y: 84 }, // left sage margin
      { x: 90, y: 84 }, // right sage margin
      { x: 0, y: 0 },
      { x: 100, y: 100 },
    ];
    for (const p of outOfBounds) {
      expect(isPointInFloor(p), `expected (${p.x}, ${p.y}) to be outside 1F`).toBe(false);
    }
  });
});

describe("clampToFloor", () => {
  it("leaves interior points unchanged", () => {
    const inside = { x: 49.74, y: 84.23 };
    expect(clampToFloor(inside)).toEqual(inside);
  });

  it("projects out-of-bounds taps cleanly onto the nearest walkable boundary point", () => {
    const cases = [
      { x: 50, y: 60 }, // above bed / 2F
      { x: 50, y: 98 }, // below foundation
      { x: 12, y: 84.5 }, // left of cottage
      { x: 86, y: 84.5 }, // right of cottage
      { x: 75, y: 78 }, // right plant area
    ];
    for (const raw of cases) {
      const clamped = clampToFloor(raw);
      expect(isPointInFloor(clamped), `clamped (${clamped.x.toFixed(2)}, ${clamped.y.toFixed(2)})`).toBe(true);
    }

    const bottomSnap = clampToFloor({ x: 50, y: 99 });
    expect(bottomSnap.x).toBeCloseTo(50.0, 1);
    expect(bottomSnap.y).toBeCloseTo(91.37, 1);
  });

  it("falls back safely on NaN or Infinity inputs", () => {
    const fallback = clampToFloor({ x: Number.NaN, y: Number.POSITIVE_INFINITY });
    expect(isPointInFloor(fallback)).toBe(true);
  });
});

describe("POIs, zoomies path, and hotspots", () => {
  it("places every floor POI and BED_ENTRY strictly inside FLOOR_DIAMOND", () => {
    expect(isPointInFloor(BED_ENTRY)).toBe(true);
    for (const poi of Object.values(POIS)) {
      if (poi.kind === "floor") {
        expect(isPointInFloor(poi), `POI ${poi.id} (${poi.x}, ${poi.y})`).toBe(true);
      } else {
        const b = ROOM_HOTSPOTS.bed;
        expect(poi.x).toBeGreaterThanOrEqual(b.left);
        expect(poi.x).toBeLessThanOrEqual(b.left + b.width);
        expect(poi.y).toBeGreaterThanOrEqual(b.top);
        expect(poi.y).toBeLessThanOrEqual(b.top + b.height);
      }
    }
  });

  it("places every ZOOMIES_LOOP waypoint inside FLOOR_DIAMOND", () => {
    expect(ZOOMIES_LOOP.length).toBeGreaterThanOrEqual(4);
    for (const pt of ZOOMIES_LOOP) {
      expect(isPointInFloor(pt), `zoomies (${pt.x}, ${pt.y})`).toBe(true);
    }
  });

  it("keeps every hotspot rectangle within [0, 100] cottage bounds", () => {
    for (const [groupName, group] of Object.entries({
      living: ROOM_HOTSPOTS,
      loft: LOFT_HOTSPOTS,
      garden: GARDEN_HOTSPOTS,
    })) {
      for (const [name, box] of Object.entries(group)) {
        expect(box.left, `${groupName}.${name}.left`).toBeGreaterThanOrEqual(0);
        expect(box.top, `${groupName}.${name}.top`).toBeGreaterThanOrEqual(0);
        expect(box.left + box.width, `${groupName}.${name}.right`).toBeLessThanOrEqual(100);
        expect(box.top + box.height, `${groupName}.${name}.bottom`).toBeLessThanOrEqual(100);
        expect(box.width, `${groupName}.${name}.width`).toBeGreaterThan(0);
        expect(box.height, `${groupName}.${name}.height`).toBeGreaterThan(0);
      }
    }
  });

  it("samples random floor points strictly inside FLOOR_DIAMOND", () => {
    let seed = 42;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let i = 0; i < 200; i++) {
      expect(isPointInFloor(randomFloorPoint(rng))).toBe(true);
    }
  });
});

describe("duck movement & aspect-corrected speed", () => {
  it("moves at uniform visual pixel speed horizontally and vertically", () => {
    const start = createInitialDuckState({ x: 50, y: 85 });
    const horiz = planWalkTo(start, { x: 60, y: 85 }, { speed: WALK_SPEED });
    const vert = planWalkTo(start, { x: 50, y: 90 }, { speed: WALK_SPEED });

    const sH = stepDuckMovement(horiz, 0.05);
    const sV = stepDuckMovement(vert, 0.05);

    const dH = visualDistance(start.pos, sH.state.pos);
    const dV = visualDistance(start.pos, sV.state.pos);
    expect(dH).toBeCloseTo(WALK_SPEED * 0.05, 4);
    expect(dV).toBeCloseTo(WALK_SPEED * 0.05, 4);
    expect(dH).toBeCloseTo(dV, 4);
  });

  it("flips facing right when walking right and left when walking left", () => {
    const start = createInitialDuckState({ x: 40, y: 84 });
    const goRight = planWalkTo(start, { x: 60, y: 84 }, { speed: WALK_SPEED });
    const stepR = stepDuckMovement(goRight, 0.05);
    expect(stepR.state.facing).toBe("right");
    expect(stepR.moved).toBe(true);
    expect(stepR.state.pos.x).toBeGreaterThan(40);

    const goLeft = planWalkTo(stepR.state, { x: 35, y: 84 }, { speed: WALK_SPEED });
    const stepL = stepDuckMovement(goLeft, 0.05);
    expect(stepL.state.facing).toBe("left");
    expect(stepL.state.pos.x).toBeLessThan(stepR.state.pos.x);
  });

  it("clamps out-of-bounds walk targets and snaps cleanly on arrival", () => {
    const start = createInitialDuckState(POIS.rug);
    const planned = planWalkTo(start, { x: 95, y: 95 }, { speed: 100 });
    expect(isPointInFloor(planned.queue[0]!)).toBe(true);
    let cur = planned;
    let arrived = false;
    for (let i = 0; i < 25; i++) {
      const res = stepDuckMovement(cur, 0.1);
      cur = res.state;
      if (res.arrived) {
        arrived = true;
        break;
      }
    }
    expect(arrived).toBe(true);
    expect(cur.activity).toBe("idle");
    expect(isPointInFloor(cur.pos)).toBe(true);
  });

  it("hops into the bed via BED_ENTRY and exits via BED_ENTRY", () => {
    const start = createInitialDuckState(POIS.rug);
    const toBed = planWalkTo(start, POIS.bed, {
      speed: 50,
      onArrive: "napping",
      arriveFacing: "left",
      targetPoi: "bed",
      intoBed: true,
    });
    expect(toBed.queue).toEqual([BED_ENTRY, POIS.bed]);

    let cur = toBed;
    for (let i = 0; i < 30; i++) {
      const res = stepDuckMovement(cur, 0.05);
      cur = res.state;
      if (res.arrived) break;
    }
    expect(cur.inBed).toBe(true);
    expect(cur.activity).toBe("napping");
    expect(cur.pos.x).toBeCloseTo(POIS.bed.x, 2);
    expect(cur.pos.y).toBeCloseTo(POIS.bed.y, 2);

    const leaveBed = planWalkTo(cur, POIS.rug, { speed: 50 });
    expect(leaveBed.queue[0]).toEqual(BED_ENTRY);
    expect(leaveBed.inBed).toBe(false);
  });

  it("completes a zoomies loop and returns to idle facing left", () => {
    const start = createInitialDuckState(POIS.rug);
    let cur = planZoomies(start);
    expect(cur.activity).toBe("zoomies");
    expect(cur.isZooming).toBe(true);

    let finished = false;
    for (let i = 0; i < 80; i++) {
      const res = stepDuckMovement(cur, 0.05);
      cur = res.state;
      if (res.finishedZoomies) {
        finished = true;
        break;
      }
    }
    expect(finished).toBe(true);
    expect(cur.activity).toBe("idle");
    expect(cur.isZooming).toBe(false);
    expect(cur.facing).toBe("left");
  });

  it("chooseNextBehavior favors bed when sleepy and avoids empty bowl", () => {
    const bedPick = chooseNextBehavior({ bowlState: "empty", petMood: "sleepy", lastPoi: "rug" }, () => 0.1);
    expect(bedPick.poi).toBe("bed");
    expect(bedPick.intoBed).toBe(true);

    for (let i = 0; i < 50; i++) {
      const emptyPick = chooseNextBehavior(
        { bowlState: "empty", petMood: "happy", lastPoi: "rug" },
        () => (i * 0.019 + 0.5) % 1,
      );
      expect(emptyPick.poi).not.toBe("bowl");
      expect(emptyPick.poi).not.toBe("rug");
    }
  });

  it("wakes naturally from napping and exits the bed via BED_ENTRY", () => {
    expect(canAutoRoamFrom("napping")).toBe(true);
    expect(canAutoRoamFrom("eating")).toBe(false);
    expect(canAutoRoamFrom("walking")).toBe(false);

    for (let i = 0; i < 40; i++) {
      const wake = chooseNextBehavior(
        { bowlState: "empty", petMood: "sleepy", lastPoi: "bed", inBed: true, hasSuitcase: true },
        () => (i * 0.023) % 1,
      );
      expect(wake.intoBed).not.toBe(true);
      expect(wake.poi).not.toBe("bed");
      expect(isPointInFloor(wake.target)).toBe(true);
    }
  });
});

describe("stair-climbing floor transfers (planFloorTransfer)", () => {
  it("climbs 1F -> 2F via STAIRS_1_TO_2 waypoints", () => {
    const start = createInitialDuckState(POIS.rug);
    const plan = planFloorTransfer(start, "living", "loft", LOFT_POIS.rug);
    expect(plan.isClimbing).toBe(true);
    expect(plan.climbingToRoom).toBe("loft");
    expect(plan.speed).toBe(CLIMB_SPEED);
    // Contains every STAIRS_1_TO_2 waypoint in ascending order
    let cursor = -1;
    for (const wp of STAIRS_1_TO_2) {
      const idx = plan.queue.findIndex((p, i) => i > cursor && p.x === wp.x && p.y === wp.y);
      expect(idx, `missing stair waypoint (${wp.x}, ${wp.y})`).toBeGreaterThan(cursor);
      cursor = idx;
    }

    let cur = plan;
    let sawAlcove = false;
    for (let i = 0; i < 200; i++) {
      const res = stepDuckMovement(cur, 0.05);
      cur = res.state;
      if (isInStairAlcove(cur.pos, cur.isClimbing)) sawAlcove = true;
      if (res.arrived) break;
    }
    expect(sawAlcove).toBe(true);
    expect(cur.isClimbing).toBe(false);
    expect(cur.climbingToRoom).toBeNull();
    expect(cur.pos.x).toBeCloseTo(LOFT_POIS.rug.x, 1);
    expect(cur.pos.y).toBeCloseTo(LOFT_POIS.rug.y, 1);
  });

  it("chains 1F -> 3F through STAIRS_1_TO_2, LOFT_PASS_THROUGH, STAIRS_2_TO_3, and pond entry", () => {
    const start = {
      ...createInitialDuckState(POIS.bed),
      activity: "napping" as const,
      inBed: true,
    };
    const plan = planFloorTransfer(start, "living", "garden", POND_CENTER, {
      onArrive: "swimming",
      targetPoi: "pond",
      intoPond: true,
    });
    expect(plan.queue[0]).toEqual(BED_ENTRY);
    expect(plan.queue.some((p) => p.x === STAIRS_1_TO_2[0]!.x && p.y === STAIRS_1_TO_2[0]!.y)).toBe(true);
    expect(plan.queue.some((p) => p.x === LOFT_PASS_THROUGH.x && p.y === LOFT_PASS_THROUGH.y)).toBe(true);
    expect(plan.queue.some((p) => p.x === STAIRS_2_TO_3[0]!.x && p.y === STAIRS_2_TO_3[0]!.y)).toBe(true);
    expect(plan.queue[plan.queue.length - 1]).toEqual(POND_CENTER);

    let cur = plan;
    for (let i = 0; i < 400; i++) {
      const res = stepDuckMovement(cur, 0.05);
      cur = res.state;
      if (res.arrived) break;
    }
    expect(cur.isClimbing).toBe(false);
    expect(cur.inPond).toBe(true);
    expect(cur.activity).toBe("swimming");
    expect(cur.pos.x).toBeCloseTo(POND_CENTER.x, 1);
    expect(cur.pos.y).toBeCloseTo(POND_CENTER.y, 1);
  });

  it("descends 3F -> 1F exiting the pond first and reversing both staircases", () => {
    const start = {
      ...createInitialDuckState(POND_CENTER),
      activity: "swimming" as const,
      inPond: true,
    };
    const plan = planFloorTransfer(start, "garden", "living", POIS.bowl, {
      onArrive: "eating",
      targetPoi: "bowl",
    });
    expect(plan.queue[0]).toEqual(POND_ENTRY);
    const rev23 = [...STAIRS_2_TO_3].reverse();
    const rev12 = [...STAIRS_1_TO_2].reverse();
    expect(plan.queue.some((p) => p.x === rev23[0]!.x && p.y === rev23[0]!.y)).toBe(true);
    expect(plan.queue.some((p) => p.x === rev12[0]!.x && p.y === rev12[0]!.y)).toBe(true);

    let cur = plan;
    for (let i = 0; i < 400; i++) {
      const res = stepDuckMovement(cur, 0.05);
      cur = res.state;
      if (res.arrived) break;
    }
    expect(cur.isClimbing).toBe(false);
    expect(cur.inPond).toBe(false);
    expect(cur.activity).toBe("eating");
    expect(cur.pos.x).toBeCloseTo(POIS.bowl.x, 1);
    expect(cur.pos.y).toBeCloseTo(POIS.bowl.y, 1);
  });
});

describe("obstacle footprints and routing", () => {
  it("keeps homeWindow and plant POIs cleanly off obstacles", () => {
    expect(isPointInObstacle(POIS.homeWindow, OBSTACLES.suitcase, 0.2)).toBe(false);
    expect(isPointInObstacle(POIS.plant, OBSTACLES.suitcase, 0.2)).toBe(false);
    expect(isPointInObstacle(POIS.bowl, OBSTACLES.bowl, 0.2)).toBe(false);
    expect(isPointInObstacle(BED_ENTRY, OBSTACLES.bed, 0.2)).toBe(false);
    expect(isPointInObstacle(POND_ENTRY, POND_RIM_OBSTACLE, 0.2)).toBe(false);
  });

  it("pushes clamped targets outside bowl and suitcase obstacles", () => {
    const obstacles = getActiveObstacles({ hasSuitcase: true, includeBed: false });
    const onBowl = clampToFloor({ x: OBSTACLES.bowl.cx, y: OBSTACLES.bowl.cy }, obstacles);
    expect(isPointInFloor(onBowl)).toBe(true);
    expect(isPointInObstacle(onBowl, OBSTACLES.bowl)).toBe(false);

    const onSuitcase = clampToFloor({ x: OBSTACLES.suitcase.cx, y: OBSTACLES.suitcase.cy }, obstacles);
    expect(isPointInFloor(onSuitcase)).toBe(true);
    expect(isPointInObstacle(onSuitcase, OBSTACLES.suitcase)).toBe(false);
  });

  it("inserts a smooth detour waypoint so walks never cut through the bowl", () => {
    const startLeft = createInitialDuckState({ x: 30.0, y: 86.2 });
    const aroundBowl = planWalkTo(startLeft, { x: 43.0, y: 85.8 }, { hasSuitcase: false });
    expect(aroundBowl.queue.length).toBeGreaterThanOrEqual(2);
    expect(isPointInObstacle(aroundBowl.queue[0]!, OBSTACLES.bowl)).toBe(false);
  });

  it("handles feed key bumps strictly once and validates tight hitboxes + adult scale", () => {
    expect(shouldHandleKeyBump(0, 0)).toBe(false);
    expect(shouldHandleKeyBump(1, 0)).toBe(true);
    expect(shouldHandleKeyBump(1, 1)).toBe(false);
    expect(shouldHandleKeyBump(2, 1)).toBe(true);

    expect(duckSizeForStage("adult")).toBe(19.5);
    for (const st of ["egg", "duckling", "young", "teen", "adult"] as const) {
      const hb = duckHitboxPct(st);
      expect(hb.width).toBeLessThan(80);
      expect(hb.height).toBeLessThan(96);
    }
    expect(duckSleepEyelids("egg")).toBeNull();
    expect(duckSleepEyelids("duckling")?.featherColor).toMatch(/^#/);
  });
});

describe("multi-room floors, pond swimming, and decor obstacles", () => {
  it("supports all 3 floor polygons and excludes the 3F pond rim from deck walking", () => {
    expect(LOFT_FLOOR_POLYGON.length).toBeGreaterThanOrEqual(4);
    expect(GARDEN_FLOOR_POLYGON.length).toBeGreaterThanOrEqual(4);

    expect(isPointInRoomFloor(LOFT_POIS.rug, "loft")).toBe(true);
    expect(isPointInRoomFloor({ x: 30, y: 52 }, "loft")).toBe(false);
    expect(isPointInRoomFloor({ x: 49, y: 50 }, "loft")).toBe(false);

    expect(isPointInRoomFloor(GARDEN_POIS.deck, "garden")).toBe(true);
    expect(isPointInRoomFloor(POND_ENTRY, "garden")).toBe(true);
    expect(isPointInRoomFloor(POND_CENTER, "garden")).toBe(false);

    for (const poi of Object.values(LOFT_POIS)) {
      expect(isPointInRoomFloor(poi, "loft"), `loft POI ${poi.id}`).toBe(true);
    }
    for (const poi of Object.values(GARDEN_POIS)) {
      if (poi.kind === "floor") {
        expect(isPointInRoomFloor(poi, "garden"), `garden POI ${poi.id}`).toBe(true);
      }
    }

    for (const room of ["living", "loft", "garden"] as const) {
      for (const pt of ROOM_ZOOMIES_LOOP[room]) {
        expect(isPointInRoomFloor(pt, room), `${room} zoomies (${pt.x}, ${pt.y})`).toBe(true);
      }
      for (const v of ROOM_FLOORS[room]) {
        if (room !== "garden") {
          expect(isPointInRoomFloor(v, room), `${room} vertex`).toBe(true);
        }
      }
    }
  });

  it("maps every ROOM_SLOTS entry to a DECOR_SLOT_ANCHORS coordinate", () => {
    expect(ROOM_SLOTS.length).toBe(30);
    for (const slot of ROOM_SLOTS) {
      const key = `${slot.room}:${slot.id}`;
      expect(DECOR_SLOT_ANCHORS[key], `missing anchor for ${key}`).toBeDefined();
    }
  });

  it("samples random floor points strictly inside loft and garden polygons", () => {
    let seed = 1337;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
    for (let i = 0; i < 120; i++) {
      expect(isPointInRoomFloor(randomRoomFloorPoint("loft", rng), "loft")).toBe(true);
      const gp = randomRoomFloorPoint("garden", rng);
      expect(isPointInRoomFloor(gp, "garden")).toBe(true);
      expect(isPointInObstacle(gp, POND_RIM_OBSTACLE)).toBe(false);
    }
  });

  it("handles pond swimming entry, bobbing state, and deck exit cleanly", () => {
    expect(canAutoRoamFrom("swimming")).toBe(true);
    const start = createInitialDuckState(GARDEN_POIS.deck);
    const toPond = planWalkTo(start, POND_CENTER, {
      room: "garden",
      speed: 60,
      onArrive: "swimming",
      arriveFacing: "left",
      targetPoi: "pond",
      intoPond: true,
    });
    expect(toPond.queue[toPond.queue.length - 1]).toEqual(POND_CENTER);

    let cur = toPond;
    for (let i = 0; i < 40; i++) {
      const res = stepDuckMovement(cur, 0.05);
      cur = res.state;
      if (res.arrived) break;
    }
    expect(cur.inPond).toBe(true);
    expect(cur.activity).toBe("swimming");
    expect(cur.pos.x).toBeCloseTo(POND_CENTER.x, 1);

    const leave = planWalkTo(cur, GARDEN_POIS.deck, { room: "garden", speed: 60 });
    expect(leave.inPond).toBe(false);
    expect(leave.queue[0]).toEqual(POND_ENTRY);

    const exitChoice = chooseNextRoomBehavior(
      "garden",
      { bowlState: "full", petMood: "happy", lastPoi: "pond", inPond: true },
      () => 0.1,
    );
    expect(exitChoice.intoPond).not.toBe(true);
    expect(isPointInRoomFloor(exitChoice.target, "garden")).toBe(true);
  });

  it("avoids dynamically placed floor furniture obstacles (and ignores rugs/wall/pond)", () => {
    const rugObs = decorObstacleFor(
      { itemKey: "decor_flower_rug", category: "furniture", slot: "rug" },
      "loft",
      "rug",
    );
    expect(rugObs).toBeNull();

    const vineObs = decorObstacleFor(
      { itemKey: "decor_wall_vine", category: "furniture", slot: "wall" },
      "loft",
      "wall_left",
    );
    expect(vineObs).toBeNull();

    const lampObs = decorObstacleFor(
      { itemKey: "decor_lamp", category: "furniture", slot: "floor" },
      "loft",
      "floor_right",
    );
    expect(lampObs).not.toBeNull();
    const obstacles = getActiveObstacles({ room: "loft", extraObstacles: [lampObs!] });

    const clamped = clampToRoomFloor({ x: lampObs!.cx, y: lampObs!.cy }, "loft", obstacles);
    expect(isPointInRoomFloor(clamped, "loft")).toBe(true);
    expect(isPointInObstacle(clamped, lampObs!)).toBe(false);

    const start = createInitialDuckState({ x: lampObs!.cx - 8, y: lampObs!.cy });
    const routed = planWalkTo(start, { x: lampObs!.cx + 5, y: lampObs!.cy }, {
      room: "loft",
      extraObstacles: [lampObs!],
    });
    expect(routed.queue.length).toBeGreaterThanOrEqual(2);
    expect(isPointInObstacle(routed.queue[0]!, lampObs!)).toBe(false);
  });

  it("routes around the 3F POND_RIM_OBSTACLE with both first and second legs clear", () => {
    const pairs = [
      { from: { x: 38.0, y: 36.2 }, to: { x: 69.5, y: 36.2 } },
      { from: { x: 40.0, y: 34.0 }, to: { x: 68.5, y: 37.8 } },
      { from: { x: 69.0, y: 36.8 }, to: { x: 37.0, y: 36.0 } },
    ];
    for (const { from, to } of pairs) {
      const start = createInitialDuckState(from);
      const planned = planWalkTo(start, to, { room: "garden" });
      expect(planned.queue.length).toBeGreaterThanOrEqual(2);
      const path = [from, ...planned.queue];
      for (let i = 0; i < path.length - 1; i++) {
        const a = path[i]!;
        const b = path[i + 1]!;
        for (let s = 1; s < 16; s++) {
          const t = s / 16;
          const mid = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
          expect(
            isPointInObstacle(mid, POND_RIM_OBSTACLE, -0.25),
            `segment (${a.x.toFixed(1)},${a.y.toFixed(1)})->(${b.x.toFixed(1)},${b.y.toFixed(1)}) hit pond at (${mid.x.toFixed(1)},${mid.y.toFixed(1)})`,
          ).toBe(false);
        }
      }
    }
  });
});

/** Helper: true if point lies near a staircase segment or inside a valid room floor polygon. */
function isOnValidCottagePath(p: { x: number; y: number }, allowPondHop = false): boolean {
  if (isPointInRoomFloor(p, "living") || isPointInRoomFloor(p, "loft") || isPointInRoomFloor(p, "garden")) {
    return true;
  }
  const nearSeg = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const dx = b.x - a.x;
    const dy = (b.y - a.y) * COTTAGE_HW_RATIO;
    const lenSq = dx * dx + dy * dy;
    const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * COTTAGE_HW_RATIO * dy) / lenSq));
    const proj = { x: a.x + t * dx, y: a.y + t * (b.y - a.y) };
    return visualDistance(p, proj) <= 0.65;
  };
  if (allowPondHop && nearSeg(POND_ENTRY, POND_CENTER)) return true;
  const nearStair = (stair: readonly { x: number; y: number }[]) => {
    for (let i = 0; i < stair.length - 1; i++) {
      if (nearSeg(stair[i]!, stair[i + 1]!)) return true;
    }
    return false;
  };
  return nearStair(STAIRS_1_TO_2) || nearStair(STAIRS_2_TO_3);
}

describe("mid-climb replanning (replanDuringClimb)", () => {
  it("keeps all remaining stair waypoints on mid-climb feed command (3F -> 1F bowl)", () => {
    const start = createInitialDuckState(GARDEN_POIS.deck);
    let cur = planFloorTransfer(start, "garden", "living", POIS.rug);
    // Advance until halfway down STAIRS_2_TO_3 (off the 3F floor polygon!)
    for (let i = 0; i < 60; i++) {
      cur = stepDuckMovement(cur, 0.05).state;
      if (cur.isClimbing && !isPointInRoomFloor(cur.pos, "garden") && cur.pos.y < 52) break;
    }
    expect(cur.isClimbing).toBe(true);
    expect(cur.climbingToRoom).toBe("living");
    const remainingClimbBefore = cur.queue.filter((w) => w.isClimbStep);
    expect(remainingClimbBefore.length).toBeGreaterThan(3);

    const replanned = replanDuringClimb(cur, "living", POIS.bowl, {
      onArrive: "eating",
      arriveFacing: "left",
      targetPoi: "bowl",
    });
    expect(replanned.isClimbing).toBe(true);
    expect(replanned.climbingToRoom).toBe("living");
    expect(replanned.onArrive).toBe("eating");
    expect(replanned.targetPoi).toBe("bowl");
    // Every single stair waypoint before the landing is preserved verbatim!
    const remainingClimbAfter = replanned.queue.filter((w) => w.isClimbStep);
    expect(remainingClimbAfter).toEqual(remainingClimbBefore);

    // Simulate all the way down: every sampled point must stay on stairs or valid floor!
    let sim = replanned;
    for (let i = 0; i < 500; i++) {
      const res = stepDuckMovement(sim, 0.05);
      sim = res.state;
      expect(
        isOnValidCottagePath(sim.pos),
        `off-path at (${sim.pos.x.toFixed(2)}, ${sim.pos.y.toFixed(2)})`,
      ).toBe(true);
      if (res.arrived) break;
    }
    expect(sim.isClimbing).toBe(false);
    expect(sim.activity).toBe("eating");
    expect(sim.pos.x).toBeCloseTo(POIS.bowl.x, 1);
    expect(sim.pos.y).toBeCloseTo(POIS.bowl.y, 1);
  });

  it("keeps remaining stairs on mid-climb double-tap on the same target floor (2F -> 1F)", () => {
    const start = createInitialDuckState(LOFT_POIS.rug);
    let cur = planFloorTransfer(start, "loft", "living", POIS.rug);
    for (let i = 0; i < 60; i++) {
      cur = stepDuckMovement(cur, 0.05).state;
      if (cur.isClimbing && cur.pos.y > 62 && cur.pos.y < 76) break;
    }
    expect(cur.isClimbing).toBe(true);
    const climbBefore = cur.queue.filter((w) => w.isClimbStep);
    expect(climbBefore.length).toBeGreaterThan(1);

    const newTarget = { x: 56.0, y: 86.5 };
    const replanned = replanDuringClimb(cur, "living", newTarget, { targetPoi: null });
    expect(replanned.queue.filter((w) => w.isClimbStep)).toEqual(climbBefore);

    let sim = replanned;
    for (let i = 0; i < 300; i++) {
      const res = stepDuckMovement(sim, 0.05);
      sim = res.state;
      expect(isOnValidCottagePath(sim.pos)).toBe(true);
      if (res.arrived) break;
    }
    expect(sim.pos.x).toBeCloseTo(newTarget.x, 1);
    expect(sim.pos.y).toBeCloseTo(newTarget.y, 1);
  });

  it("reverses strictly along stair waypoints when redirected to a different floor mid-climb", () => {
    // 1) Halfway down STAIRS_1_TO_2 (loft -> living), reverse up to 3F garden!
    const start1 = createInitialDuckState(LOFT_POIS.rug);
    let cur1 = planFloorTransfer(start1, "loft", "living", POIS.rug);
    for (let i = 0; i < 60; i++) {
      cur1 = stepDuckMovement(cur1, 0.05).state;
      if (cur1.isClimbing && cur1.pos.y > 64 && cur1.pos.y < 74) break;
    }
    expect(cur1.isClimbing).toBe(true);
    const revToGarden = planFloorTransfer(cur1, "living", "garden", GARDEN_POIS.deck);
    expect(revToGarden.isClimbing).toBe(true);
    expect(revToGarden.climbingToRoom).toBe("garden");

    let sim1 = revToGarden;
    for (let i = 0; i < 600; i++) {
      const res = stepDuckMovement(sim1, 0.05);
      sim1 = res.state;
      expect(
        isOnValidCottagePath(sim1.pos),
        `rev1 off-path at (${sim1.pos.x.toFixed(2)}, ${sim1.pos.y.toFixed(2)})`,
      ).toBe(true);
      if (res.arrived) break;
    }
    expect(sim1.isClimbing).toBe(false);
    expect(sim1.pos.x).toBeCloseTo(GARDEN_POIS.deck.x, 1);
    expect(sim1.pos.y).toBeCloseTo(GARDEN_POIS.deck.y, 1);

    // 2) Halfway down STAIRS_2_TO_3 (garden -> living), reverse back up to 3F pond!
    const start2 = createInitialDuckState(GARDEN_POIS.deck);
    let cur2 = planFloorTransfer(start2, "garden", "living", POIS.bowl);
    for (let i = 0; i < 60; i++) {
      cur2 = stepDuckMovement(cur2, 0.05).state;
      if (cur2.isClimbing && cur2.pos.y > 42 && cur2.pos.y < 52) break;
    }
    expect(cur2.isClimbing).toBe(true);
    const backToPond = replanDuringClimb(cur2, "garden", POND_CENTER, {
      onArrive: "swimming",
      targetPoi: "pond",
      intoPond: true,
    });
    expect(backToPond.isClimbing).toBe(true);
    expect(backToPond.climbingToRoom).toBe("garden");

    let sim2 = backToPond;
    for (let i = 0; i < 400; i++) {
      const res = stepDuckMovement(sim2, 0.05);
      sim2 = res.state;
      expect(
        isOnValidCottagePath(sim2.pos, true),
        `rev2 off-path at (${sim2.pos.x.toFixed(2)}, ${sim2.pos.y.toFixed(2)})`,
      ).toBe(true);
      if (res.arrived) break;
    }
    expect(sim2.inPond).toBe(true);
    expect(sim2.activity).toBe("swimming");
  });

  it("clears isClimbing as soon as the final stair landing is reached", () => {
    const start = createInitialDuckState(POIS.rug);
    let cur = planFloorTransfer(start, "living", "loft", LOFT_POIS.desk);
    let landedWithClimbingOff = false;
    for (let i = 0; i < 200; i++) {
      const res = stepDuckMovement(cur, 0.05);
      cur = res.state;
      if (!res.arrived && !cur.isClimbing && isPointInRoomFloor(cur.pos, "loft")) {
        landedWithClimbingOff = true;
        break;
      }
    }
    expect(landedWithClimbingOff).toBe(true);
  });
});

describe("tight decor/bowl hitboxes & tucked-in bed anchor", () => {
  it("tucks the 1F bed nap duck behind bed-front-rim (POIS.bed.y = 79.6)", () => {
    expect(POIS.bed.y).toBe(79.6);
  });

  it("defines tight opaque hitboxes for all 12 decorations and the 1F bowl", () => {
    const keys = [
      "decor_lamp",
      "decor_plushie",
      "decor_bookshelf",
      "decor_armchair",
      "decor_record_player",
      "decor_tea_set",
      "decor_lantern",
      "decor_wall_vine",
      "decor_fairy_lights",
      "decor_windchime",
      "decor_flower_rug",
      "decor_floatie",
    ];
    for (const key of keys) {
      const hb = decorHitboxPct(key);
      expect(hb.width, `${key}.width`).toBeLessThan(95);
      expect(hb.height, `${key}.height`).toBeLessThan(92);
      expect(hb.left + hb.width, `${key}.right`).toBeLessThanOrEqual(100);
      expect(hb.top + hb.height, `${key}.bottom`).toBeLessThanOrEqual(100);
    }
    expect(BOWL_HITBOX_PCT).toEqual({ left: 6, top: 38, width: 88, height: 60 });
    expect(decorItemAnchor("loft", "rug", "decor_flower_rug")).toMatchObject({
      bottom: 62.6,
      size: 25.5,
    });
  });

  it("includes adoption basket and feast tray obstacles only when active in their rooms", () => {
    const livingWithout = getActiveObstacles({ room: "living" });
    expect(livingWithout.some((o) => o.id === "adoptionBasket")).toBe(false);

    const livingWith = getActiveObstacles({ room: "living", hasAdoptionBasket: true });
    expect(livingWith).toContainEqual(OBSTACLES.adoptionBasket);

    // Deduplicates if also provided via extraObstacles.
    const livingDeduped = getActiveObstacles({
      room: "living",
      hasAdoptionBasket: true,
      extraObstacles: [OBSTACLES.adoptionBasket],
    });
    expect(livingDeduped.filter((o) => o.id === "adoptionBasket")).toHaveLength(1);

    const courtyardWithout = getActiveObstacles({ room: "courtyard" });
    expect(courtyardWithout.some((o) => o.id === "feastTray")).toBe(false);

    const courtyardWith = getActiveObstacles({ room: "courtyard", hasFeastTray: true });
    expect(courtyardWith).toContainEqual(OBSTACLES.feastTray);

    // Neither obstacle leaks into other rooms.
    const kitchenWithBoth = getActiveObstacles({
      room: "kitchen",
      hasAdoptionBasket: true,
      hasFeastTray: true,
    });
    expect(kitchenWithBoth).toEqual([]);
  });
});
