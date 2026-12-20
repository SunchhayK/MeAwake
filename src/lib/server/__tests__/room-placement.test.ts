import { describe, expect, it } from "vitest";
import { ROOM_ITEM_CATALOG, isCatalogIncomplete } from "@/db/catalog";
import {
  ROOMS,
  ROOM_IDS,
  ROOM_SLOTS,
  canPlaceInSlot,
  effectivePlacement,
  findRoomSlot,
  isDecorSlotKind,
  itemSlotKind,
  slotsForRoom,
} from "@/lib/room-slots";
import { ApiError } from "../errors";
import { planPlacement, planUnequip, type PlacementCandidate } from "../room-logic";
import { parseShopBody } from "../validation";

function expect400(fn: () => unknown, message?: RegExp) {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(400);
    if (message) expect((error as ApiError).message).toMatch(message);
    return;
  }
  throw new Error("expected a 400 ApiError");
}

function candidate(
  itemKey: string,
  overrides: Partial<PlacementCandidate> = {},
): PlacementCandidate {
  const seed = ROOM_ITEM_CATALOG.find((i) => i.itemKey === itemKey);
  if (!seed) throw new Error(`unknown item ${itemKey}`);
  return {
    itemKey,
    name: seed.name,
    category: seed.category,
    slot: seed.slot ?? null,
    unlocked: true,
    isEquipped: false,
    placedRoom: null,
    placedSlot: null,
    ...overrides,
  };
}

describe("ROOM_SLOTS", () => {
  it("defines the three rooms and their decor slots", () => {
    expect(ROOM_IDS).toEqual(["living", "loft", "garden"]);
    expect(Object.values(ROOMS).map((r) => r.label)).toEqual(["1F Living", "2F Loft", "3F Garden"]);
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
  });

  it("has unique slot ids within each room and only known kinds", () => {
    const keys = ROOM_SLOTS.map((s) => `${s.room}/${s.id}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(ROOM_SLOTS.every((s) => isDecorSlotKind(s.kind) && s.label.length > 0)).toBe(true);
  });

  it("looks up slots per room", () => {
    expect(findRoomSlot("garden", "pond")?.kind).toBe("pond");
    expect(findRoomSlot("loft", "pond")).toBeNull();
    expect(findRoomSlot("attic", "rug")).toBeNull();
    expect(findRoomSlot(null, "rug")).toBeNull();
  });

  it("maps every catalog decoration to a slot kind that some room offers", () => {
    const decor = ROOM_ITEM_CATALOG.filter((i) => i.category === "furniture");
    expect(decor).toHaveLength(12);
    for (const item of decor) {
      expect(item.assetPath).toMatch(/^\/assets\/decor\/[a-z-]+\.png$/);
      const kind = itemSlotKind({ category: item.category, slot: item.slot ?? null });
      expect(kind, item.itemKey).not.toBeNull();
      expect(ROOM_SLOTS.some((s) => s.kind === kind)).toBe(true);
    }
    expect(decor.filter((i) => i.starter).map((i) => i.itemKey)).toEqual(["decor_lamp", "decor_plushie"]);
  });

  it("knows which items fit which slots", () => {
    expect(itemSlotKind({ category: "souvenir", slot: "shelf_2" })).toBe("shelf");
    expect(itemSlotKind({ category: "hat", slot: "head" })).toBeNull();
    expect(itemSlotKind({ category: "prop", slot: "floor_bowl" })).toBeNull();
    expect(canPlaceInSlot({ category: "furniture", slot: "pond" }, "garden", "pond")).toBe(true);
    expect(canPlaceInSlot({ category: "furniture", slot: "pond" }, "loft", "wall_left")).toBe(false);
    expect(canPlaceInSlot({ category: "souvenir", slot: "shelf_1" }, "living", "shelf_4")).toBe(true);
  });

  it("treats an equipped, unplaced souvenir as sitting on its default shelf", () => {
    const base = { category: "souvenir", slot: "shelf_3", placedRoom: null, placedSlot: null };
    expect(effectivePlacement({ ...base, isEquipped: true })).toEqual({ room: "living", slot: "shelf_3" });
    expect(effectivePlacement({ ...base, isEquipped: false })).toBeNull();
    expect(effectivePlacement({ ...base, isEquipped: true, placedRoom: "living", placedSlot: "shelf_1" })).toEqual({
      room: "living",
      slot: "shelf_1",
    });
  });

  it("detects a catalog missing new items", () => {
    const all = ROOM_ITEM_CATALOG.map((i) => i.itemKey);
    expect(isCatalogIncomplete(all)).toBe(false);
    expect(isCatalogIncomplete(all.filter((k) => !k.startsWith("decor_")))).toBe(true);
  });
});

describe("planPlacement", () => {
  it("places an unplaced decoration", () => {
    const items = [candidate("decor_lamp")];
    expect(planPlacement(items, "decor_lamp", "loft", "floor_left")).toEqual([
      { itemKey: "decor_lamp", isEquipped: true, placedRoom: "loft", placedSlot: "floor_left" },
    ]);
  });

  it("swaps out the decoration already in that slot", () => {
    const items = [
      candidate("decor_lamp", { isEquipped: true, placedRoom: "loft", placedSlot: "floor_left" }),
      candidate("decor_plushie"),
      candidate("decor_armchair", { isEquipped: true, placedRoom: "garden", placedSlot: "floor_left" }),
    ];
    expect(planPlacement(items, "decor_plushie", "loft", "floor_left")).toEqual([
      { itemKey: "decor_lamp", isEquipped: false, placedRoom: null, placedSlot: null },
      { itemKey: "decor_plushie", isEquipped: true, placedRoom: "loft", placedSlot: "floor_left" },
    ]);
  });

  it("moves an item between slots without touching other rooms' same-named slot", () => {
    const items = [
      candidate("decor_lamp", { isEquipped: true, placedRoom: "loft", placedSlot: "floor_left" }),
      candidate("decor_lantern", { isEquipped: true, placedRoom: "garden", placedSlot: "floor_left" }),
    ];
    expect(planPlacement(items, "decor_lamp", "loft", "floor_right")).toEqual([
      { itemKey: "decor_lamp", isEquipped: true, placedRoom: "loft", placedSlot: "floor_right" },
    ]);
    // Already there: nothing to do.
    expect(planPlacement(items, "decor_lantern", "garden", "floor_left")).toEqual([]);
  });

  it("swaps a souvenir sitting on its default shelf", () => {
    const items = [candidate("souvenir_bagel", { isEquipped: true }), candidate("souvenir_snow_globe")];
    expect(planPlacement(items, "souvenir_snow_globe", "living", "shelf_3")).toEqual([
      { itemKey: "souvenir_bagel", isEquipped: false, placedRoom: null, placedSlot: null },
      { itemKey: "souvenir_snow_globe", isEquipped: true, placedRoom: "living", placedSlot: "shelf_3" },
    ]);
  });

  it("rejects incompatible slot kinds, unknown slots, unplaceable and locked items", () => {
    const items = [
      candidate("decor_floatie"),
      candidate("decor_wall_vine"),
      candidate("hat_beanie"),
      candidate("decor_armchair", { unlocked: false }),
    ];
    expect400(() => planPlacement(items, "decor_floatie", "garden", "wall_left"), /needs a pond spot/);
    expect400(() => planPlacement(items, "decor_wall_vine", "loft", "rug"), /needs a wall spot/);
    expect400(() => planPlacement(items, "decor_floatie", "loft", "pond"), /isn't in the 2F Loft/);
    expect400(() => planPlacement(items, "hat_beanie", "loft", "floor_left"), /can't be placed/);
    expect400(() => planPlacement(items, "decor_armchair", "loft", "floor_left"), /Unlock/);
    expect400(() => planPlacement(items, "missing", "loft", "floor_left"));
  });
});

describe("planUnequip", () => {
  it("clears equip and placement, and is a no-op when already put away", () => {
    const items = [
      candidate("decor_lamp", { isEquipped: true, placedRoom: "living", placedSlot: "floor_right_front" }),
      candidate("hat_beanie", { isEquipped: true }),
      candidate("decor_plushie"),
    ];
    const cleared = { isEquipped: false, placedRoom: null, placedSlot: null };
    expect(planUnequip(items, "decor_lamp")).toEqual([{ itemKey: "decor_lamp", ...cleared }]);
    expect(planUnequip(items, "hat_beanie")).toEqual([{ itemKey: "hat_beanie", ...cleared }]);
    expect(planUnequip(items, "decor_plushie")).toEqual([]);
    expect(planUnequip(items, "missing")).toEqual([]);
  });
});

describe("parseShopBody placement", () => {
  it("accepts place and buy with a known room slot", () => {
    expect(parseShopBody({ itemKey: "decor_lamp", action: "place", placedRoom: "loft", placedSlot: "rug" })).toEqual({
      itemKey: "decor_lamp",
      action: "place",
      placedRoom: "loft",
      placedSlot: "rug",
    });
    expect(
      parseShopBody({ itemKey: "decor_floatie", action: "buy", placedRoom: "garden", placedSlot: "pond" }),
    ).toMatchObject({ placedRoom: "garden", placedSlot: "pond" });
    expect(parseShopBody({ itemKey: "decor_floatie", action: "buy", placedRoom: null, placedSlot: null })).toEqual({
      itemKey: "decor_floatie",
      action: "buy",
    });
  });

  it("drops placement for equip and unequip", () => {
    expect(parseShopBody({ itemKey: "decor_lamp", action: "unequip", placedRoom: "loft", placedSlot: "rug" })).toEqual({
      itemKey: "decor_lamp",
      action: "unequip",
    });
  });

  it("rejects missing, partial, or unknown placement", () => {
    expect400(() => parseShopBody({ itemKey: "decor_lamp", action: "place" }), /required/);
    expect400(() => parseShopBody({ itemKey: "decor_lamp", action: "place", placedRoom: "loft" }), /placedSlot/);
    expect400(() => parseShopBody({ itemKey: "decor_lamp", action: "place", placedSlot: "rug" }), /placedRoom/);
    expect400(() => parseShopBody({ itemKey: "decor_lamp", action: "place", placedRoom: "attic", placedSlot: "rug" }));
    expect400(
      () => parseShopBody({ itemKey: "decor_lamp", action: "place", placedRoom: "living", placedSlot: "rug" }),
      /1F Living/,
    );
    expect400(() => parseShopBody({ itemKey: "decor_lamp", action: "buy", placedRoom: "loft", placedSlot: 3 }));
  });
});
