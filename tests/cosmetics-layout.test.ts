import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CLIENT_AVATAR_ASSET_PATH,
  CLIENT_AVATAR_KEYS,
  avatarSrc,
} from "@/components/avatar-paths";
import { resolveRenderableWearables } from "@/components/PetActorView";
import {
  ANNEX_IMAGE,
  COTTAGE_IMAGE,
  DECOR_SLOT_ANCHORS,
  FLOOR_BANDS,
  HAT_FIT,
  HAT_KINDS,
  PET_SIZE_PCT,
  SPECIES_COSMETIC_FIT,
  decorHitboxPct,
  decorItemAnchor,
  decorObstacleFor,
  duckAnchorAt,
  duckHitboxPct,
  duckSprite,
  hatKindFromAsset,
  hatStyle,
  headCenterPct,
  petAnchorAt,
  petHatStyle,
  petHeadCenterPct,
  petHitboxPct,
  petSizeFor,
  petSpritePath,
  sortWearablesForRender,
  wingImageForRoom,
  type HatKind,
  type PetSpritePose,
} from "@/components/sprite-layout";
import { PET_SPECIES, SPECIES_CATALOG } from "@/lib/pets";
import { ROOM_IDS, ROOM_SLOTS } from "@/lib/room-slots";

const PUBLIC_DIR = resolve(process.cwd(), "public");

function assetExists(urlPath: string): boolean {
  return existsSync(resolve(PUBLIC_DIR, `.${urlPath}`));
}

function parsePct(value: string | number | undefined): number {
  if (typeof value === "number") return value;
  if (typeof value !== "string" || !value.endsWith("%")) return Number.NaN;
  return Number.parseFloat(value.slice(0, -1));
}

const HAT_ASSETS: Readonly<Record<HatKind, string>> = {
  sprout: "/assets/props/hat-sprout.png",
  beanie: "/assets/props/hat-beanie.png",
  scarf: "/assets/props/hat-scarf.png",
  crown: "/assets/props/hat-crown.png",
  beret: "/assets/props/hat-beret.png",
  flower_crown: "/assets/props/hat-flower-crown.png",
  bow: "/assets/props/hat-bow.png",
  chef: "/assets/props/hat-chef.png",
};

const ALL_POSES: readonly PetSpritePose[] = ["idle", "happy", "move", "sleep"];

describe("avatars, East Wing annex image, and 30 decor slots", () => {
  it("maps all 8 avatars to existing PNG assets", () => {
    expect(CLIENT_AVATAR_KEYS).toHaveLength(8);
    expect(CLIENT_AVATAR_ASSET_PATH).toEqual({
      beanie: "/assets/avatars/ruined.png",
      lily: "/assets/avatars/lily-blooming.png",
      glasses: "/assets/avatars/glasses.png",
      scarf: "/assets/avatars/scarf.png",
      headphones: "/assets/avatars/headphones.png",
      beret: "/assets/avatars/beret.png",
      sprout: "/assets/avatars/sprout.png",
      nightcap: "/assets/avatars/nightcap.png",
    });
    for (const key of CLIENT_AVATAR_KEYS) {
      const path = avatarSrc(key);
      expect(assetExists(path), `missing avatar asset ${path}`).toBe(true);
    }
  });

  it("exposes verified annex asset, 6 floor bands, and 30 slot anchors", () => {
    expect(ANNEX_IMAGE).toBe("/assets/house-annex.png");
    expect(assetExists(COTTAGE_IMAGE)).toBe(true);
    expect(assetExists(ANNEX_IMAGE)).toBe(true);

    expect(wingImageForRoom("living")).toBe(COTTAGE_IMAGE);
    expect(wingImageForRoom("loft")).toBe(COTTAGE_IMAGE);
    expect(wingImageForRoom("garden")).toBe(COTTAGE_IMAGE);
    expect(wingImageForRoom("courtyard")).toBe(ANNEX_IMAGE);
    expect(wingImageForRoom("kitchen")).toBe(ANNEX_IMAGE);
    expect(wingImageForRoom("observatory")).toBe(ANNEX_IMAGE);

    for (const room of ROOM_IDS) {
      const band = FLOOR_BANDS[room];
      expect(band.yMin).toBeLessThan(band.centerY);
      expect(band.centerY).toBeLessThan(band.yMax);
      expect(band.floorCenterY).toBeGreaterThanOrEqual(band.yMin);
      expect(band.floorCenterY).toBeLessThanOrEqual(band.yMax);
    }
    expect(FLOOR_BANDS.observatory.centerY).toBeLessThan(FLOOR_BANDS.kitchen.centerY);
    expect(FLOOR_BANDS.kitchen.centerY).toBeLessThan(FLOOR_BANDS.courtyard.centerY);

    expect(ROOM_SLOTS).toHaveLength(30);
    for (const slot of ROOM_SLOTS) {
      expect(DECOR_SLOT_ANCHORS[`${slot.room}:${slot.id}`], `${slot.room}:${slot.id}`).toBeDefined();
    }
  });

  it("defines pixel-measured hitboxes and obstacle metrics for all 10 new decor items", () => {
    const newDecorKeys = [
      "decor_telescope",
      "decor_moon_lantern",
      "decor_picnic_blanket",
      "decor_herb_box",
      "decor_tea_kettle",
      "decor_picnic_basket",
      "decor_star_rug",
      "decor_corgi_cushion",
      "decor_birdbath",
      "decor_paper_lanterns",
    ];
    for (const key of newDecorKeys) {
      const hb = decorHitboxPct(key);
      expect(hb.width, `${key}.width`).toBeGreaterThan(20);
      expect(hb.height, `${key}.height`).toBeGreaterThan(20);
      expect(hb.left + hb.width, `${key}.right`).toBeLessThanOrEqual(100);
      expect(hb.top + hb.height, `${key}.bottom`).toBeLessThanOrEqual(100);
    }

    expect(decorItemAnchor("observatory", "floor_left", "decor_telescope")).toMatchObject({
      size: 11.6,
      padBottom: 0.0703,
    });
    expect(decorItemAnchor("courtyard", "rug", "decor_picnic_blanket")).toMatchObject({
      size: 25.0,
      padBottom: 0.0703,
    });
    expect(decorItemAnchor("kitchen", "wall_left", "decor_paper_lanterns")).toMatchObject({
      size: 12.4,
      padBottom: 0.1562,
    });
    expect(
      decorObstacleFor(
        { itemKey: "decor_telescope", category: "furniture", slot: "floor" },
        "observatory",
        "floor_left",
      ),
    ).toMatchObject({ rx: 3.4, ry: 1.05 });
    expect(
      decorObstacleFor(
        { itemKey: "decor_picnic_blanket", category: "furniture", slot: "rug" },
        "courtyard",
        "rug",
      ),
    ).toBeNull();
  });
});

describe("multi-pet sprites, sizes, and pixel-verified cosmetics engine", () => {
  it("maps every species, coat, stage, and pose to an existing PNG on disk", () => {
    for (const species of PET_SPECIES) {
      const def = SPECIES_CATALOG[species];
      for (const coat of def.coats) {
        for (const stage of def.stages) {
          for (const pose of ALL_POSES) {
            const path = petSpritePath(species, coat, stage, pose);
            expect(assetExists(path), `missing sprite ${path}`).toBe(true);
          }
        }
      }
    }
    expect(petSpritePath("duck", "butter", "egg", "idle", true)).toBe("/assets/duck/egg-hatch.png");
    expect(assetExists(petSpritePath("duck", "butter", "egg", "idle", true))).toBe(true);
  });

  it("uses verified PET_SIZE_PCT widths and valid non-NaN anchors/hitboxes/head centers", () => {
    expect(PET_SIZE_PCT.duck).toEqual({
      egg: 14.5,
      duckling: 14.5,
      young: 15.5,
      teen: 16.2,
      adult: 16.8,
    });
    expect(PET_SIZE_PCT.cat).toEqual({ baby: 12.5, grown: 14.2 });
    expect(PET_SIZE_PCT.bunny).toEqual({ baby: 12.5, grown: 14.2 });
    expect(PET_SIZE_PCT.frog).toEqual({ baby: 12.5, grown: 14.2 });
    expect(PET_SIZE_PCT.corgi).toEqual({ baby: 12.5, grown: 14.6 });

    for (const species of PET_SPECIES) {
      for (const stage of SPECIES_CATALOG[species].stages) {
        const size = petSizeFor(species, stage);
        expect(Number.isFinite(size)).toBe(true);
        const anchor = petAnchorAt(species, stage, 50, 84);
        expect(anchor.size).toBe(size);
        for (const pose of ALL_POSES) {
          const hb = petHitboxPct(species, stage, pose);
          expect(hb.left).toBeGreaterThanOrEqual(0);
          expect(hb.top).toBeGreaterThanOrEqual(0);
          expect(hb.left + hb.width).toBeLessThanOrEqual(100);
          expect(hb.top + hb.height).toBeLessThanOrEqual(100);
          const head = petHeadCenterPct(species, stage, pose);
          expect(head.x).toBeGreaterThan(0);
          expect(head.x).toBeLessThan(100);
          expect(head.y).toBeGreaterThan(0);
          expect(head.y).toBeLessThan(100);
        }
      }
    }
  });

  it("maps all 8 wearables to existing PNGs and fits all 5 species x all poses cleanly", () => {
    expect(HAT_KINDS).toHaveLength(8);
    for (const kind of HAT_KINDS) {
      const asset = HAT_ASSETS[kind];
      expect(assetExists(asset), `missing wearable asset ${asset}`).toBe(true);
      expect(hatKindFromAsset(asset)).toBe(kind);
    }
    expect(hatKindFromAsset("/assets/props/bagel.png")).toBeNull();

    for (const species of PET_SPECIES) {
      expect(SPECIES_COSMETIC_FIT[species].headScale).toBeGreaterThan(0.5);
      for (const stage of SPECIES_CATALOG[species].stages) {
        for (const pose of ALL_POSES) {
          for (const kind of HAT_KINDS) {
            const style = petHatStyle(species, stage, pose, kind);
            const isEgg = species === "duck" && stage === "egg";
            const isSleepingNeckwear = pose === "sleep" && HAT_FIT[kind].slot === "neck";

            if (isEgg || isSleepingNeckwear) {
              expect(style, `${species}/${stage}/${pose}/${kind}`).toBeNull();
              continue;
            }

            expect(style, `${species}/${stage}/${pose}/${kind}`).not.toBeNull();
            const left = parsePct(style!.left);
            const top = parsePct(style!.top);
            const width = parsePct(style!.width);

            expect(Number.isFinite(left), `${species}/${stage}/${pose}/${kind} left`).toBe(true);
            expect(Number.isFinite(top), `${species}/${stage}/${pose}/${kind} top`).toBe(true);
            expect(Number.isFinite(width), `${species}/${stage}/${pose}/${kind} width`).toBe(true);

            expect(width, `${species}/${stage}/${pose}/${kind} width>0`).toBeGreaterThan(10);
            expect(width, `${species}/${stage}/${pose}/${kind} width<55`).toBeLessThan(55);
            expect(left, `${species}/${stage}/${pose}/${kind} left range`).toBeGreaterThan(-15);
            expect(left + width, `${species}/${stage}/${pose}/${kind} right range`).toBeLessThan(110);
            expect(top, `${species}/${stage}/${pose}/${kind} top range`).toBeGreaterThan(-25);
            expect(top, `${species}/${stage}/${pose}/${kind} top<95`).toBeLessThan(95);
          }
        }
      }
    }
  });

  it("uses deeper flower_crown sink for duck and orders neckwear under headwear", () => {
    const duckCrownTop = parsePct(petHatStyle("duck", "teen", "idle", "flower_crown")!.top);
    const duckCrownExpectedBase = (34 + 0.14 * 86 - 0.76 * (86 * 1.02 * 1.04)) / 256 * 100;
    expect(duckCrownTop).toBeCloseTo(duckCrownExpectedBase, 3);

    const ordered = sortWearablesForRender([
      { kind: "beanie" as HatKind },
      { kind: "bow" as HatKind },
      { kind: "chef" as HatKind },
      { kind: "scarf" as HatKind },
    ]);
    expect(ordered.slice(0, 2).map((o) => o.kind).sort()).toEqual(["bow", "scarf"]);
    expect(ordered.slice(2).map((o) => o.kind).sort()).toEqual(["beanie", "chef"]);

    const awake = resolveRenderableWearables("cat", "grown", "idle", [
      { id: "h1", assetPath: HAT_ASSETS.beret },
      { id: "n1", assetPath: HAT_ASSETS.scarf },
    ]);
    expect(awake.map((w) => w.kind)).toEqual(["scarf", "beret"]);

    const asleep = resolveRenderableWearables("cat", "grown", "sleep", [
      { id: "h1", assetPath: HAT_ASSETS.beret },
      { id: "n1", assetPath: HAT_ASSETS.scarf },
    ]);
    expect(asleep.map((w) => w.kind)).toEqual(["beret"]);
  });

  it("keeps legacy duck helpers backwards-compatible", () => {
    expect(duckSprite("adult", "idle")).toBe("/assets/duck/adult-idle.png");
    expect(duckAnchorAt("adult", 50, 84).size).toBe(19.5);
    expect(duckHitboxPct("duckling")).toEqual({ left: 26, top: 31, width: 48, height: 66 });
    expect(headCenterPct("egg", "idle")).toEqual({ x: 50, y: 45 });
    expect(hatStyle("adult", "idle", "beret")).toEqual(petHatStyle("duck", "adult", "idle", "beret"));
  });
});
