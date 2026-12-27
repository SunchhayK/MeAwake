import { describe, expect, it } from "vitest";
import {
  ADOPTION_THRESHOLDS,
  COMPANION_GROWN_FULL_BOWLS,
  PET_SPECIES,
  PET_TEMPERAMENTS,
  SPECIALTY_TREATS,
  SPECIES_CATALOG,
  TREAT_TYPES,
  availableAdoptionSlots,
  companionStageForBowls,
  feastRecipeForPair,
  isFavoriteTreat,
  isPetSpecies,
  isPetTemperament,
  isTreatType,
  nextAdoptionThreshold,
  treatRewardForActivity,
} from "@/lib/pets";
import {
  ROOMS,
  ROOM_IDS,
  ROOM_SLOTS,
  WINGS,
  adjacentRoomAcrossWing,
  isDecorSlotKind,
  isWingId,
  roomsInWing,
  slotsForRoom,
  wingForRoom,
} from "@/lib/room-slots";

describe("5-pet catalog", () => {
  it("defines all 5 species, 3 temperaments, and 7 treats", () => {
    expect(PET_SPECIES).toEqual(["duck", "cat", "bunny", "frog", "corgi"]);
    expect(PET_TEMPERAMENTS).toEqual(["bold", "shy", "sleepy"]);
    expect(TREAT_TYPES).toEqual([
      "kibble",
      "warm_treat",
      "sweet_berry",
      "cake_slice",
      "warm_milk",
      "dumpling",
      "biscuit",
    ]);
    expect(isPetSpecies("corgi")).toBe(true);
    expect(isPetSpecies("hamster")).toBe(false);
    expect(isPetTemperament("sleepy")).toBe(true);
    expect(isPetTemperament("grumpy")).toBe(false);
    expect(isTreatType("dumpling")).toBe(true);
    expect(isTreatType("pizza")).toBe(false);
  });

  it("configures home rooms, jobs, coats, stages, and favorite treats", () => {
    for (const species of PET_SPECIES) {
      const def = SPECIES_CATALOG[species];
      expect(def.species).toBe(species);
      expect(def.allowedRooms).toEqual(ROOM_IDS);
      expect(def.allowedRooms).toHaveLength(6);
      expect(ROOM_IDS).toContain(def.homeRoom);
      expect(def.coats.length).toBeGreaterThanOrEqual(3);
      expect(isFavoriteTreat(species, def.favoriteTreat)).toBe(true);
    }

    expect(SPECIES_CATALOG.duck).toMatchObject({
      homeRoom: "living",
      job: "meal",
      starter: true,
      favoriteTreat: "kibble",
      stages: ["egg", "duckling", "young", "teen", "adult"],
    });
    expect(SPECIES_CATALOG.cat).toMatchObject({
      homeRoom: "loft",
      job: "memories",
      starter: false,
      favoriteTreat: "warm_milk",
      stages: ["baby", "grown"],
    });
    expect(SPECIES_CATALOG.bunny).toMatchObject({
      homeRoom: "living",
      job: "mail",
      starter: false,
      favoriteTreat: "sweet_berry",
      stages: ["baby", "grown"],
    });
    expect(SPECIES_CATALOG.frog).toMatchObject({
      homeRoom: "garden",
      job: "weather",
      starter: false,
      favoriteTreat: "dumpling",
      stages: ["baby", "grown"],
    });
    expect(SPECIES_CATALOG.corgi).toMatchObject({
      homeRoom: "courtyard",
      job: "greeter",
      starter: false,
      favoriteTreat: "biscuit",
      stages: ["baby", "grown"],
    });
  });

  it("grows companions from baby to grown at 20 full bowls together", () => {
    expect(COMPANION_GROWN_FULL_BOWLS).toBe(20);
    expect(companionStageForBowls(0)).toBe("baby");
    expect(companionStageForBowls(19)).toBe("baby");
    expect(companionStageForBowls(20)).toBe("grown");
    expect(companionStageForBowls(50)).toBe("grown");
  });
});

describe("adoption unlocks", () => {
  it("uses [7, 25, 60, 95] thresholds and handles housewarming unlock", () => {
    expect(ADOPTION_THRESHOLDS).toEqual([7, 25, 60, 95]);

    expect(availableAdoptionSlots(0, 1, false)).toBe(0);
    expect(availableAdoptionSlots(6, 1, false)).toBe(0);
    expect(availableAdoptionSlots(7, 1, false)).toBe(1);
    expect(availableAdoptionSlots(24, 2, false)).toBe(0);
    expect(availableAdoptionSlots(25, 2, false)).toBe(1);
    expect(availableAdoptionSlots(60, 3, false)).toBe(1);
    expect(availableAdoptionSlots(95, 4, false)).toBe(1);
    expect(availableAdoptionSlots(95, 1, false)).toBe(4);
    expect(availableAdoptionSlots(150, 5, false)).toBe(0);

    // Solo-to-pair housewarming trigger unlocks companion #2 early without exceeding cap.
    expect(availableAdoptionSlots(1, 1, true)).toBe(1);
    expect(availableAdoptionSlots(7, 2, true)).toBe(0);
    expect(availableAdoptionSlots(25, 2, true)).toBe(1);
    expect(availableAdoptionSlots(100, 5, true)).toBe(0);
  });

  it("reports the next adoption threshold", () => {
    expect(nextAdoptionThreshold(0)).toBe(0);
    expect(nextAdoptionThreshold(1)).toBe(7);
    expect(nextAdoptionThreshold(2)).toBe(25);
    expect(nextAdoptionThreshold(3)).toBe(60);
    expect(nextAdoptionThreshold(4)).toBe(95);
    expect(nextAdoptionThreshold(5)).toBeNull();
  });
});

describe("treats and feasts", () => {
  it("awards treats per activity type", () => {
    expect(treatRewardForActivity("photo")).toBe("warm_treat");
    expect(treatRewardForActivity("prompt")).toBe("sweet_berry");
    expect(treatRewardForActivity("moment")).toBe("cake_slice");
    expect(treatRewardForActivity("checkin")).toBeNull();
    expect(treatRewardForActivity("pet")).toBeNull();

    expect(treatRewardForActivity("full_bowl", () => 0)).toBe("warm_milk");
    expect(treatRewardForActivity("full_bowl", () => 0.4)).toBe("dumpling");
    expect(treatRewardForActivity("full_bowl", () => 0.99)).toBe("biscuit");
    expect(SPECIALTY_TREATS).toContain(treatRewardForActivity("full_bowl"));
  });

  it("checks favorite treats accurately", () => {
    expect(isFavoriteTreat("cat", "warm_milk")).toBe(true);
    expect(isFavoriteTreat("cat", "biscuit")).toBe(false);
    expect(isFavoriteTreat("frog", "dumpling")).toBe(true);
    expect(isFavoriteTreat("corgi", "biscuit")).toBe(true);
  });

  it("builds order-independent co-op feast recipes", () => {
    const a = feastRecipeForPair("warm_milk", "cake_slice");
    const b = feastRecipeForPair("cake_slice", "warm_milk");
    expect(a).toEqual(b);
    expect(a.expBonus).toBeGreaterThan(20);
    expect(a.starsBonus).toBeGreaterThan(0);
    expect(a.moodBoost).toBe(true);

    const fallback = feastRecipeForPair("kibble", "dumpling");
    expect(fallback.name.length).toBeGreaterThan(0);
    expect(fallback.expBonus).toBeGreaterThan(0);
    expect(fallback.starsBonus).toBeGreaterThan(0);
  });
});

describe("2 wings, 6 rooms, 30 decor slots", () => {
  it("defines cottage and annex wings with 3 rooms each", () => {
    expect(isWingId("cottage")).toBe(true);
    expect(isWingId("annex")).toBe(true);
    expect(isWingId("basement")).toBe(false);

    expect(ROOM_IDS).toEqual(["living", "loft", "garden", "courtyard", "kitchen", "observatory"]);
    expect(WINGS.cottage.rooms).toEqual(["garden", "loft", "living"]);
    expect(WINGS.annex.rooms).toEqual(["observatory", "kitchen", "courtyard"]);
    expect(roomsInWing("cottage")).toEqual(["garden", "loft", "living"]);
    expect(roomsInWing("annex")).toEqual(["observatory", "kitchen", "courtyard"]);

    expect(wingForRoom("living")).toBe("cottage");
    expect(wingForRoom("loft")).toBe("cottage");
    expect(wingForRoom("garden")).toBe("cottage");
    expect(wingForRoom("courtyard")).toBe("annex");
    expect(wingForRoom("kitchen")).toBe("annex");
    expect(wingForRoom("observatory")).toBe("annex");

    for (const room of ROOM_IDS) {
      expect(ROOMS[room].shortLabel.length).toBeGreaterThan(0);
      expect(ROOMS[room].icon.length).toBeGreaterThan(0);
    }

    expect(adjacentRoomAcrossWing("living")).toBe("courtyard");
    expect(adjacentRoomAcrossWing("courtyard")).toBe("living");
    expect(adjacentRoomAcrossWing("loft")).toBe("kitchen");
    expect(adjacentRoomAcrossWing("kitchen")).toBe("loft");
    expect(adjacentRoomAcrossWing("garden")).toBe("observatory");
    expect(adjacentRoomAcrossWing("observatory")).toBe("garden");
  });

  it("keeps all 16 original slots and adds 14 annex slots (30 total)", () => {
    expect(ROOM_SLOTS).toHaveLength(30);
    expect(slotsForRoom("living").map((s) => s.id)).toEqual([
      "floor_right_front",
      "wall_right_upper",
      "shelf_1",
      "shelf_2",
      "shelf_3",
      "shelf_4",
    ]);
    expect(slotsForRoom("loft").map((s) => `${s.id}:${s.kind}`)).toEqual([
      "floor_left:floor",
      "floor_right:floor",
      "wall_left:wall",
      "wall_right:wall",
      "rug:rug",
    ]);
    expect(slotsForRoom("garden").map((s) => `${s.id}:${s.kind}`)).toEqual([
      "floor_left:floor",
      "floor_front:floor",
      "pond:pond",
      "wall_left:wall",
      "wall_right:wall",
    ]);
    expect(slotsForRoom("courtyard").map((s) => `${s.id}:${s.kind}`)).toEqual([
      "floor_lawn:floor",
      "floor_porch:floor",
      "wall_fence_left:wall",
      "wall_fence_right:wall",
      "rug:rug",
    ]);
    expect(slotsForRoom("kitchen").map((s) => `${s.id}:${s.kind}`)).toEqual([
      "floor_left:floor",
      "floor_right:floor",
      "wall_left:wall",
      "wall_right:wall",
      "rug:rug",
    ]);
    expect(slotsForRoom("observatory").map((s) => `${s.id}:${s.kind}`)).toEqual([
      "floor_left:floor",
      "floor_front:floor",
      "wall_railing:wall",
      "rug:rug",
    ]);

    const keys = ROOM_SLOTS.map((s) => `${s.room}/${s.id}`);
    expect(new Set(keys).size).toBe(30);
    expect(ROOM_SLOTS.every((s) => isDecorSlotKind(s.kind) && s.label.length > 0)).toBe(true);
  });
});
