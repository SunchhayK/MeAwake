import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  CLIENT_AVATAR_ASSET_PATH,
  CLIENT_AVATAR_KEYS,
  avatarSrc,
} from "@/components/avatar-paths";
import { defaultPetSpawnPoint } from "@/components/pet-ai";
import { duckCoatFilter, petImmersionClipPath, resolveRenderableWearables } from "@/components/PetActorView";
import {
  ANNEX_IMAGE,
  COTTAGE_IMAGE,
  COTTAGE_WH_RATIO,
  DECOR_SLOT_ANCHORS,
  FITTED_WEARABLE_HEIGHT,
  FITTED_WEARABLE_PAD_TOP,
  FITTED_WEARABLE_STYLE,
  FLOOR_BANDS,
  HAT_FIT,
  HAT_KINDS,
  PET_SIZE_PCT,
  SHELF_ANCHORS,
  SOUVENIR_REACTIONS,
  SPECIES_COSMETIC_FIT,
  companionBabySleepEyelids,
  decorHitboxPct,
  decorItemAnchor,
  decorObstacleFor,
  duckAnchorAt,
  duckHitboxPct,
  duckSprite,
  fittedWearablePath,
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
import { PET_SPECIES, SPECIES_CATALOG, type PetSpecies } from "@/lib/pets";
import { ROOM_IDS, ROOM_SLOTS } from "@/lib/room-slots";

interface DecodedPng {
  width: number;
  height: number;
  rgba: Uint8Array;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePng(urlPath: string): DecodedPng {
  const buf = readFileSync(resolve(PUBLIC_DIR, `.${urlPath}`));
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!buf.subarray(0, 8).equals(sig)) {
    throw new Error(`Invalid PNG signature: ${urlPath}`);
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 6;
  let bitDepth = 8;
  const idatChunks: Buffer[] = [];
  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString("ascii");
    const data = buf.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8]!;
      colorType = data[9]!;
    } else if (type === "IDAT") {
      idatChunks.push(data);
    } else if (type === "IEND") {
      break;
    }
  }
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
    throw new Error(`Unsupported PNG format (${bitDepth}bpp, colorType=${colorType}): ${urlPath}`);
  }
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idatChunks));
  const unfiltered = new Uint8Array(height * stride);

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const rowStart = y * (stride + 1) + 1;
    const outStart = y * stride;
    const prevStart = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const value = raw[rowStart + x]!;
      const a = x >= bpp ? unfiltered[outStart + x - bpp]! : 0;
      const b = y > 0 ? unfiltered[prevStart + x]! : 0;
      const c = y > 0 && x >= bpp ? unfiltered[prevStart + x - bpp]! : 0;
      if (filter === 0) unfiltered[outStart + x] = value;
      else if (filter === 1) unfiltered[outStart + x] = (value + a) & 0xff;
      else if (filter === 2) unfiltered[outStart + x] = (value + b) & 0xff;
      else if (filter === 3) unfiltered[outStart + x] = (value + Math.floor((a + b) / 2)) & 0xff;
      else if (filter === 4) unfiltered[outStart + x] = (value + paethPredictor(a, b, c)) & 0xff;
      else throw new Error(`Unsupported PNG filter ${filter} in ${urlPath}`);
    }
  }

  if (colorType === 6) return { width, height, rgba: unfiltered };
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = unfiltered[i * 3]!;
    rgba[i * 4 + 1] = unfiltered[i * 3 + 1]!;
    rgba[i * 4 + 2] = unfiltered[i * 3 + 2]!;
    rgba[i * 4 + 3] = 255;
  }
  return { width, height, rgba };
}

function opaqueBbox(png: DecodedPng, alphaThreshold = 128): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = png.width;
  let y0 = png.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      if (png.rgba[(y * png.width + x) * 4 + 3]! > alphaThreshold) {
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (x > x1) x1 = x;
        if (y > y1) y1 = y;
      }
    }
  }
  return { x0, y0, x1, y1 };
}

function alphaAt(png: DecodedPng, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= png.width || y >= png.height) return 0;
  return png.rgba[(y * png.width + x) * 4 + 3]!;
}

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
    expect(SPECIES_COSMETIC_FIT.cat.headScale).toBe(0.88);
    expect(SPECIES_COSMETIC_FIT.corgi.headScale).toBe(0.88);
    expect(HAT_FIT.flower_crown).toMatchObject({ scale: 1.14, anchor: 0.68, sink: 0.14 });

    const duckCrownTop = parsePct(petHatStyle("duck", "teen", "idle", "flower_crown")!.top);
    const duckCrownExpectedBase = ((32 + 0.22 * 82 - 0.68 * (82 * 1.14 * 1.04)) / 256) * 100;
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

  it("uses negative top/side immersion clip paths and duck coat filters without clipping tall hats", () => {
    expect(petImmersionClipPath(true, false)).toBe("inset(-75% -40% 22% -40%)");
    expect(petImmersionClipPath(false, true)).toBe("inset(-75% -40% 28% -40%)");
    expect(petImmersionClipPath(false, false)).toBeUndefined();

    // Tallest duck headwear (chef, crown, beanie, sprout, flower_crown, beret) sits well below -75%.
    for (const kind of ["chef", "crown", "beanie", "sprout", "flower_crown", "beret"] as const) {
      const topPct = parsePct(petHatStyle("duck", "adult", "idle", kind)!.top);
      expect(topPct, `duck adult ${kind} top`).toBeGreaterThan(-75);
    }

    expect(duckCoatFilter("duck", "cream")).toBe("brightness(1.06) saturate(0.68)");
    expect(duckCoatFilter("duck", "mallard")).toBe("hue-rotate(16deg) saturate(1.12) contrast(1.03)");
    expect(duckCoatFilter("duck", "butter")).toBeUndefined();
    expect(duckCoatFilter("cat", "cream")).toBeUndefined();
  });

  it("keeps updated decor/shelf anchors and neutral souvenir copy", () => {
    expect(DECOR_SLOT_ANCHORS["loft:wall_left"]).toMatchObject({ x: 31.0, bottom: 48.8 });
    expect(DECOR_SLOT_ANCHORS["loft:wall_right"]).toMatchObject({ x: 69.2, bottom: 50.8 });
    expect(DECOR_SLOT_ANCHORS["courtyard:wall_fence_left"]).toMatchObject({ x: 36.2, bottom: 77.6 });
    expect(DECOR_SLOT_ANCHORS["kitchen:floor_left"]).toMatchObject({ x: 41.8, bottom: 63.0 });
    expect(DECOR_SLOT_ANCHORS["observatory:rug"]).toMatchObject({ x: 49.8, bottom: 36.3, size: 19.0 });
    expect(decorItemAnchor("observatory", "rug", "decor_star_rug")).toMatchObject({
      x: 49.8,
      bottom: 36.3,
      size: 19.0,
    });
    expect(DECOR_SLOT_ANCHORS["observatory:wall_railing"]).toMatchObject({ x: 64.2, bottom: 25.0, size: 10.4 });
    expect(DECOR_SLOT_ANCHORS["garden:floor_left"]).toMatchObject({ x: 38.6, bottom: 36.4, size: 11.2 });
    expect(DECOR_SLOT_ANCHORS["garden:floor_front"]).toMatchObject({ x: 52.5, bottom: 42.6 });
    expect(DECOR_SLOT_ANCHORS["observatory:floor_front"]).toMatchObject({ x: 59.0, bottom: 35.6, size: 10.8 });
    expect(SHELF_ANCHORS.map((s) => ({ x: s.x, bottom: s.bottom, size: s.size }))).toEqual([
      { x: 41.2, bottom: 71.4, size: 3.4 },
      { x: 43.0, bottom: 70.9, size: 3.4 },
      { x: 44.8, bottom: 70.4, size: 3.4 },
      { x: 46.6, bottom: 69.9, size: 3.4 },
    ]);
    for (const [i, s] of SHELF_ANCHORS.entries()) {
      expect(s.x, `shelf_${i + 1}.x`).toBeGreaterThanOrEqual(40.5);
      expect(s.x, `shelf_${i + 1}.x`).toBeLessThanOrEqual(47.2);
      expect(s.bottom, `shelf_${i + 1}.bottom`).toBeGreaterThanOrEqual(69.5);
      expect(s.bottom, `shelf_${i + 1}.bottom`).toBeLessThanOrEqual(71.8);
      const top = s.bottom - s.size * COTTAGE_WH_RATIO * (1 - s.padBottom);
      expect(top, `shelf_${i + 1}.top`).toBeGreaterThanOrEqual(67.8);
    }
    expect(SOUVENIR_REACTIONS.souvenir_bagel?.line).toBe("Still warm from the bakery! 🥯");
    expect(SOUVENIR_REACTIONS.souvenir_maple_leaf?.line).toBe("Crisp autumn keepsake 🍁");
    expect(SOUVENIR_REACTIONS.souvenir_mini_poutine?.line).toBe("Squeaky cheese curds! 🍟");
    expect(defaultPetSpawnPoint("duck", "living")).toEqual({ x: 50.5, y: 84.8 });
    expect(defaultPetSpawnPoint("bunny", "living")).toEqual({ x: 59.0, y: 83.4 });
    expect(defaultPetSpawnPoint("cat", "loft")).toEqual({ x: 46.5, y: 58.6 });
    expect(defaultPetSpawnPoint("frog", "garden")).toEqual({ x: 63.5, y: 39.2 });
    expect(defaultPetSpawnPoint("corgi", "living")).toEqual({ x: 45.0, y: 86.2 });
    expect(defaultPetSpawnPoint("corgi", "courtyard")).toEqual({ x: 45.0, y: 86.2 });
  });

  it("hides neckwear while sleeping, napping, or swimming while keeping headwear visible", () => {
    const equipped = [
      { id: "h1", assetPath: HAT_ASSETS.beret },
      { id: "n1", assetPath: HAT_ASSETS.scarf },
      { id: "n2", assetPath: HAT_ASSETS.bow },
    ];
    expect(resolveRenderableWearables("cat", "grown", "idle", equipped).map((w) => w.kind)).toEqual([
      "scarf",
      "bow",
      "beret",
    ]);
    expect(resolveRenderableWearables("cat", "grown", "sleep", equipped).map((w) => w.kind)).toEqual([
      "beret",
    ]);
    expect(
      resolveRenderableWearables("duck", "adult", "idle", equipped, false, { isNapping: true }).map(
        (w) => w.kind,
      ),
    ).toEqual(["beret"]);
    expect(
      resolveRenderableWearables("frog", "grown", "idle", equipped, false, { isSwimming: true }).map(
        (w) => w.kind,
      ),
    ).toEqual(["beret"]);
  });

  it("enforces pixel-level open scarf collar, zero face overlaps, bowl silhouette alignment, and baby sleep eyelids", () => {
    const scarfPng = decodePng(HAT_ASSETS.scarf);
    const bowPng = decodePng(HAT_ASSETS.bow);

    // Prevent regression to a closed back-collar donut hoop above the front U-dip.
    let backHoopPixels = 0;
    for (let y = 0; y <= 26; y++) {
      for (let x = 46; x <= 82; x++) {
        if (alphaAt(scarfPng, x, y) > 128) backHoopPixels++;
      }
    }
    expect(backHoopPixels, "hat-scarf.png must not have back-collar loop pixels above y=26").toBe(0);

    // Visually verified forbidden eye/beak/mouth/tongue rects in 256x256 sprite space.
    const faceZones: ReadonlyArray<{
      species: PetSpecies;
      stage: string;
      pose: PetSpritePose;
      zone: readonly [number, number, number, number];
    }> = [
      { species: "duck", stage: "duckling", pose: "idle", zone: [68, 108, 128, 137] },
      { species: "duck", stage: "duckling", pose: "happy", zone: [86, 120, 148, 156] },
      { species: "duck", stage: "young", pose: "idle", zone: [64, 80, 124, 118] },
      { species: "duck", stage: "young", pose: "happy", zone: [72, 70, 136, 114] },
      { species: "duck", stage: "teen", pose: "idle", zone: [52, 52, 118, 101] },
      { species: "duck", stage: "teen", pose: "happy", zone: [68, 52, 138, 105] },
      { species: "duck", stage: "adult", pose: "idle", zone: [46, 36, 118, 86] },
      { species: "duck", stage: "adult", pose: "happy", zone: [72, 36, 140, 94] },

      { species: "cat", stage: "baby", pose: "idle", zone: [74, 144, 138, 178] },
      { species: "cat", stage: "baby", pose: "happy", zone: [82, 132, 146, 172] },
      { species: "cat", stage: "grown", pose: "idle", zone: [68, 104, 138, 148] },
      { species: "cat", stage: "grown", pose: "happy", zone: [76, 98, 148, 146] },
      { species: "cat", stage: "grown", pose: "move", zone: [56, 110, 126, 152] },

      { species: "bunny", stage: "baby", pose: "idle", zone: [78, 148, 142, 180] },
      { species: "bunny", stage: "baby", pose: "happy", zone: [78, 152, 138, 184] },
      { species: "bunny", stage: "grown", pose: "idle", zone: [82, 100, 146, 146] },
      { species: "bunny", stage: "grown", pose: "happy", zone: [92, 96, 156, 146] },
      { species: "bunny", stage: "grown", pose: "move", zone: [54, 116, 124, 162] },

      { species: "frog", stage: "baby", pose: "idle", zone: [64, 122, 140, 168] },
      { species: "frog", stage: "baby", pose: "happy", zone: [72, 116, 146, 160] },
      { species: "frog", stage: "grown", pose: "idle", zone: [54, 86, 144, 144] },
      { species: "frog", stage: "grown", pose: "happy", zone: [74, 78, 160, 140] },
      { species: "frog", stage: "grown", pose: "move", zone: [54, 112, 138, 166] },

      { species: "corgi", stage: "baby", pose: "idle", zone: [68, 142, 128, 180] },
      { species: "corgi", stage: "baby", pose: "happy", zone: [72, 134, 132, 187] },
      { species: "corgi", stage: "grown", pose: "idle", zone: [60, 110, 128, 156] },
      { species: "corgi", stage: "grown", pose: "happy", zone: [70, 106, 138, 152] },
      { species: "corgi", stage: "grown", pose: "move", zone: [52, 112, 122, 158] },
    ];

    for (const { species, stage, pose, zone } of faceZones) {
      const [fx0, fy0, fx1, fy1] = zone;
      const defaultCoat = SPECIES_CATALOG[species].coats[0]!;
      const spritePng = decodePng(petSpritePath(species, defaultCoat, stage, pose));
      const bodyBox = opaqueBbox(spritePng);
      const bodyW = bodyBox.x1 - bodyBox.x0 + 1;

      for (const [kind, png] of [
        ["scarf", scarfPng],
        ["bow", bowPng],
      ] as const) {
        const style = petHatStyle(species, stage, pose, kind)!;
        const left = (parsePct(style.left) / 100) * 256;
        const top = (parsePct(style.top) / 100) * 256;
        const size = (parsePct(style.width) / 100) * 256;
        const rw = Math.max(1, Math.round(size));
        const rh = Math.max(1, Math.round(size));
        const ox0 = Math.round(left);
        const oy0 = Math.round(top);

        let overlaps = 0;
        let minX = rw;
        let maxX = -1;
        for (let y = 0; y < rh; y++) {
          for (let x = 0; x < rw; x++) {
            const sx = Math.min(png.width - 1, Math.floor((x * png.width) / rw));
            const sy = Math.min(png.height - 1, Math.floor((y * png.height) / rh));
            if (alphaAt(png, sx, sy) > 128) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              const px = ox0 + x;
              const py = oy0 + y;
              if (px >= fx0 && px <= fx1 && py >= fy0 && py <= fy1) {
                overlaps++;
              }
            }
          }
        }
        expect(overlaps, `${species}/${stage}/${pose}/${kind} overlaps face zone [${zone.join(",")}]`).toBe(0);

        const placedW = maxX - minX + 1;
        const ratio = placedW / bodyW;
        if (kind === "scarf") {
          expect(ratio, `${species}/${stage}/${pose} scarf width ratio`).toBeGreaterThanOrEqual(0.28);
          expect(ratio, `${species}/${stage}/${pose} scarf width ratio`).toBeLessThanOrEqual(0.56);
        } else {
          expect(ratio, `${species}/${stage}/${pose} bow width ratio`).toBeGreaterThanOrEqual(0.12);
          expect(ratio, `${species}/${stage}/${pose} bow width ratio`).toBeLessThanOrEqual(0.28);
        }
      }
    }

    // Verify bowl-half-right PNG & WebP exist and match bowl-empty silhouette bbox.
    expect(assetExists("/assets/props/bowl-half-right.png")).toBe(true);
    expect(assetExists("/assets/props/bowl-half-right.webp")).toBe(true);
    expect(statSync(resolve(PUBLIC_DIR, "./assets/props/bowl-half-right.webp")).size).toBeGreaterThan(0);
    const bowlEmpty = decodePng("/assets/props/bowl-empty.png");
    const bowlRight = decodePng("/assets/props/bowl-half-right.png");
    expect({ width: bowlRight.width, height: bowlRight.height }).toEqual({
      width: bowlEmpty.width,
      height: bowlEmpty.height,
    });
    expect(opaqueBbox(bowlRight)).toEqual(opaqueBbox(bowlEmpty));

    // Verify sleeping baby eyelid overlays cover all companion species & coats, null for duck.
    expect(companionBabySleepEyelids("duck", "butter")).toBeNull();
    for (const species of PET_SPECIES) {
      if (species === "duck") continue;
      for (const coat of SPECIES_CATALOG[species].coats) {
        const spec = companionBabySleepEyelids(species, coat);
        expect(spec, `${species}/${coat} eyelid spec`).not.toBeNull();
        for (const eye of [spec!.leftEye, spec!.rightEye]) {
          expect(eye.cx - eye.rx).toBeGreaterThan(0);
          expect(eye.cx + eye.rx).toBeLessThan(256);
          expect(eye.cy - eye.ry).toBeGreaterThan(0);
          expect(eye.cy + eye.ry).toBeLessThan(256);
        }
      }
    }
  });

  it("serves 256x304 pre-fitted PNG+WebP overlays for every pet pose and protects face/eye regions", () => {
    expect(FITTED_WEARABLE_PAD_TOP).toBe(48);
    expect(FITTED_WEARABLE_HEIGHT).toBe(304);
    expect(FITTED_WEARABLE_STYLE).toEqual({
      left: "0%",
      top: "-18.75%",
      width: "100%",
      height: "118.75%",
    });

    // Helper: count enclosed transparent holes and connected opaque components on a 256x304 overlay.
    const analyzeSolidMask = (png: DecodedPng): { holes: number; components: number } => {
      const { width: w, height: h } = png;
      const opaque = new Uint8Array(w * h);
      for (let i = 0; i < w * h; i++) {
        opaque[i] = png.rgba[i * 4 + 3]! > 128 ? 1 : 0;
      }
      // BFS exterior transparent pixels from border
      const ext = new Uint8Array(w * h);
      const q = new Int32Array(w * h);
      let head = 0;
      let tail = 0;
      const pushExt = (idx: number) => {
        if (!opaque[idx] && !ext[idx]) {
          ext[idx] = 1;
          q[tail++] = idx;
        }
      };
      for (let x = 0; x < w; x++) {
        pushExt(x);
        pushExt((h - 1) * w + x);
      }
      for (let y = 0; y < h; y++) {
        pushExt(y * w);
        pushExt(y * w + (w - 1));
      }
      while (head < tail) {
        const cur = q[head++]!;
        const cx = cur % w;
        const cy = (cur - cx) / w;
        if (cx > 0) pushExt(cur - 1);
        if (cx + 1 < w) pushExt(cur + 1);
        if (cy > 0) pushExt(cur - w);
        if (cy + 1 < h) pushExt(cur + w);
      }
      let holes = 0;
      for (let i = 0; i < w * h; i++) {
        if (!opaque[i] && !ext[i]) holes++;
      }
      // Count 4-connected opaque components
      const seen = new Uint8Array(w * h);
      let components = 0;
      for (let i = 0; i < w * h; i++) {
        if (!opaque[i] || seen[i]) continue;
        components++;
        let ch = 0;
        let ct = 0;
        seen[i] = 1;
        q[ct++] = i;
        while (ch < ct) {
          const cur = q[ch++]!;
          const cx = cur % w;
          const cy = (cur - cx) / w;
          const nbrs = [
            cx > 0 ? cur - 1 : -1,
            cx + 1 < w ? cur + 1 : -1,
            cy > 0 ? cur - w : -1,
            cy + 1 < h ? cur + w : -1,
          ];
          for (const n of nbrs) {
            if (n >= 0 && opaque[n] && !seen[n]) {
              seen[n] = 1;
              q[ct++] = n;
            }
          }
        }
      }
      return { holes, components };
    };

    // Unused grown-sleep neckwear files must NOT be shipped on disk.
    for (const species of PET_SPECIES) {
      if (species === "duck") continue;
      for (const neckKind of ["scarf", "bow"] as const) {
        expect(assetExists(`/assets/wearables/${species}/grown-sleep/${neckKind}.png`)).toBe(false);
        expect(assetExists(`/assets/wearables/${species}/grown-sleep/${neckKind}.webp`)).toBe(false);
      }
    }

    const baseCache = new Map<string, DecodedPng>();
    const loadBase = (species: PetSpecies, stage: string, pose: PetSpritePose): DecodedPng => {
      const coat = SPECIES_CATALOG[species].coats[0]!;
      const p = petSpritePath(species, coat, stage, pose);
      let cached = baseCache.get(p);
      if (!cached) {
        cached = decodePng(p);
        baseCache.set(p, cached);
      }
      return cached;
    };

    const checkedPaths = new Set<string>();
    for (const species of PET_SPECIES) {
      for (const stage of SPECIES_CATALOG[species].stages) {
        for (const pose of ALL_POSES) {
          for (const kind of HAT_KINDS) {
            const path = fittedWearablePath(species, stage, pose, kind);
            const isEgg = species === "duck" && stage === "egg";
            const isSleepingNeck = pose === "sleep" && HAT_FIT[kind].slot === "neck";
            if (isEgg || isSleepingNeck) {
              expect(path, `${species}/${stage}/${pose}/${kind}`).toBeNull();
              continue;
            }
            expect(path, `${species}/${stage}/${pose}/${kind}`).toMatch(
              /^\/assets\/wearables\/[a-z]+\/[a-z-]+\/[a-z_]+\.png$/,
            );
            if (!checkedPaths.has(path!)) {
              checkedPaths.add(path!);
              expect(assetExists(path!), `missing fitted png ${path}`).toBe(true);
              const webpPath = `${path!.slice(0, -4)}.webp`;
              expect(assetExists(webpPath), `missing fitted webp ${webpPath}`).toBe(true);
              expect(statSync(resolve(PUBLIC_DIR, `.${webpPath}`)).size).toBeGreaterThan(0);

              const decoded = decodePng(path!);
              expect(decoded.width, `${path} width`).toBe(256);
              expect(decoded.height, `${path} height`).toBe(FITTED_WEARABLE_HEIGHT);
              const box = opaqueBbox(decoded);
              expect(box.x1, `${path} non-empty`).toBeGreaterThan(box.x0);
              expect(box.y1, `${path} non-empty`).toBeGreaterThan(box.y0);

              // Solid headwear must have zero enclosed brim holes and a single intact component.
              if (kind === "beanie" || kind === "beret" || kind === "chef" || kind === "crown") {
                const { holes, components } = analyzeSolidMask(decoded);
                expect(holes, `${path} enclosed transparent holes`).toBe(0);
                expect(components, `${path} disconnected components`).toBe(1);
              }

              // Duck beanies must have an intact front brim (reject notch-opened brim holes that
              // bypass enclosed-hole checks; normal arched brims score <= 74, broken ones score 300+).
              if (species === "duck" && kind === "beanie") {
                let colSpanGaps = 0;
                for (let x = 0; x < decoded.width; x++) {
                  let firstY = -1;
                  let lastY = -1;
                  for (let y = 0; y < decoded.height; y++) {
                    if (alphaAt(decoded, x, y) > 128) {
                      if (firstY < 0) firstY = y;
                      lastY = y;
                    }
                  }
                  if (firstY >= 0 && lastY > firstY) {
                    for (let y = firstY + 1; y < lastY; y++) {
                      if (alphaAt(decoded, x, y) <= 128) colSpanGaps++;
                    }
                  }
                }
                expect(colSpanGaps, `${path} brim column-span hole pixels`).toBeLessThanOrEqual(120);
              }

              // Flower crowns must be a single intact garland with zero detached fragments.
              if (kind === "flower_crown") {
                const { components } = analyzeSolidMask(decoded);
                expect(components, `${path} fragmented flower crown`).toBe(1);
              }

              // Zero magenta chroma-key pixels allowed in any shipped wearable overlay.
              let magentaCount = 0;
              for (let i = 0; i < decoded.rgba.length; i += 4) {
                const a = decoded.rgba[i + 3]!;
                if (a <= 64) continue;
                const r = decoded.rgba[i]!;
                const g = decoded.rgba[i + 1]!;
                const b = decoded.rgba[i + 2]!;
                if (r > 135 && b > 135 && g < 115 && r + b - 2 * g > 110) {
                  magentaCount++;
                }
              }
              expect(magentaCount, `${path} leaked magenta background pixels`).toBe(0);

              // Reject flat horizontal guillotine cuts on neckwear top edges and headwear bottom brims.
              if (kind === "scarf" || kind === "bow") {
                let topRowOpaque = 0;
                for (let x = 0; x < decoded.width; x++) {
                  if (alphaAt(decoded, x, box.y0) > 128) topRowOpaque++;
                }
                expect(topRowOpaque, `${path} flat guillotine top edge`).toBeLessThan(20);
              }
              if (kind === "beanie" || kind === "beret" || kind === "chef" || kind === "crown") {
                let botRowOpaque = 0;
                for (let x = 0; x < decoded.width; x++) {
                  if (alphaAt(decoded, x, box.y1) > 128) botRowOpaque++;
                }
                expect(botRowOpaque, `${path} flat guillotine bottom edge`).toBeLessThan(28);
              }

              // Headwear (except narrow-stem sprout) must rest flush on the pet's head (no floating halo).
              if (
                kind === "beanie" ||
                kind === "beret" ||
                kind === "chef" ||
                kind === "crown" ||
                kind === "flower_crown"
              ) {
                const base = loadBase(species, stage, pose);
                const c0 = box.x0 + Math.floor((box.x1 - box.x0) * 0.25);
                const c1 = box.x1 - Math.floor((box.x1 - box.x0) * 0.25);
                const gaps: number[] = [];
                for (let x = c0; x <= c1; x++) {
                  let hatBot = -1;
                  for (let y = decoded.height - 1; y >= 0; y--) {
                    if (alphaAt(decoded, x, y) > 128) {
                      hatBot = y;
                      break;
                    }
                  }
                  let headTop = -1;
                  for (let y = 0; y < base.height; y++) {
                    if (alphaAt(base, x, y) > 128) {
                      headTop = y + FITTED_WEARABLE_PAD_TOP;
                      break;
                    }
                  }
                  if (hatBot >= 0 && headTop >= 0) {
                    gaps.push(headTop - hatBot);
                  }
                }
                if (gaps.length > 0) {
                  gaps.sort((a, b) => a - b);
                  const medGap = gaps[Math.floor(gaps.length / 2)]!;
                  expect(medGap, `${path} floating head gap`).toBeLessThanOrEqual(3);
                }
              }
            }
          }
        }
      }
    }
    // 8 duck poses * 8 wearables + 4 companions * (5 awake poses * 8 + 1 sleep pose * 6 headwear) = 248 active overlays
    expect(checkedPaths.size).toBe(248);

    // Resolve uses fitted overlays with exact -18.75% top headroom and hides neckwear on sleep/nap/swim.
    const duckResolved = resolveRenderableWearables("duck", "young", "idle", [
      { id: "h1", assetPath: HAT_ASSETS.beanie },
      { id: "n1", assetPath: HAT_ASSETS.scarf },
    ]);
    expect(duckResolved.map((w) => ({ kind: w.kind, fitted: w.fitted, renderSrc: w.renderSrc }))).toEqual([
      { kind: "scarf", fitted: true, renderSrc: "/assets/wearables/duck/young-idle/scarf.png" },
      { kind: "beanie", fitted: true, renderSrc: "/assets/wearables/duck/young-idle/beanie.png" },
    ]);
    expect(duckResolved[0]!.style).toEqual(FITTED_WEARABLE_STYLE);
    expect(duckResolved[1]!.style).toEqual(FITTED_WEARABLE_STYLE);

    const nappingDuck = resolveRenderableWearables(
      "duck",
      "young",
      "idle",
      [
        { id: "h1", assetPath: HAT_ASSETS.chef },
        { id: "n1", assetPath: HAT_ASSETS.scarf },
      ],
      false,
      { isNapping: true },
    );
    expect(nappingDuck.map((w) => w.renderSrc)).toEqual(["/assets/wearables/duck/young-idle/chef.png"]);

    // Verify duck/teen-happy/chef stays cleanly above the duck's eyes.
    const teenHappyChef = decodePng("/assets/wearables/duck/teen-happy/chef.png");
    const chefBox = opaqueBbox(teenHappyChef);
    expect(chefBox.y1 - FITTED_WEARABLE_PAD_TOP).toBeLessThanOrEqual(72);

    // Verify ALL 28 awake poses' fitted scarf & bow overlays clear core eye/beak/mouth rects.
    // Note: bunny/grown-{idle,happy} and frog/grown-{happy,move} rects tightly bound eyes/nose/mouth
    // (above the lower chin/throat) so curved collars and full bow loops wrap naturally under the jaw.
    const awakeCoreFaceRects: ReadonlyArray<{
      species: PetSpecies;
      stage: string;
      pose: PetSpritePose;
      rect: readonly [number, number, number, number];
    }> = [
      { species: "duck", stage: "duckling", pose: "idle", rect: [68, 108, 128, 134] },
      { species: "duck", stage: "duckling", pose: "happy", rect: [86, 120, 148, 152] },
      { species: "duck", stage: "young", pose: "idle", rect: [64, 80, 124, 114] },
      { species: "duck", stage: "young", pose: "happy", rect: [72, 70, 136, 110] },
      { species: "duck", stage: "teen", pose: "idle", rect: [52, 52, 118, 98] },
      { species: "duck", stage: "teen", pose: "happy", rect: [68, 52, 138, 102] },
      { species: "duck", stage: "adult", pose: "idle", rect: [46, 36, 118, 84] },
      { species: "duck", stage: "adult", pose: "happy", rect: [72, 36, 140, 86] },

      { species: "cat", stage: "baby", pose: "idle", rect: [74, 144, 138, 175] },
      { species: "cat", stage: "baby", pose: "happy", rect: [82, 132, 146, 168] },
      { species: "cat", stage: "grown", pose: "idle", rect: [68, 104, 138, 144] },
      { species: "cat", stage: "grown", pose: "happy", rect: [76, 98, 148, 143] },
      { species: "cat", stage: "grown", pose: "move", rect: [56, 110, 126, 148] },

      { species: "bunny", stage: "baby", pose: "idle", rect: [78, 148, 142, 177] },
      { species: "bunny", stage: "baby", pose: "happy", rect: [78, 152, 138, 181] },
      { species: "bunny", stage: "grown", pose: "idle", rect: [82, 100, 146, 138] },
      { species: "bunny", stage: "grown", pose: "happy", rect: [92, 96, 156, 137] },
      { species: "bunny", stage: "grown", pose: "move", rect: [54, 116, 124, 158] },

      { species: "frog", stage: "baby", pose: "idle", rect: [64, 122, 140, 164] },
      { species: "frog", stage: "baby", pose: "happy", rect: [72, 116, 146, 156] },
      { species: "frog", stage: "grown", pose: "idle", rect: [54, 86, 144, 139] },
      { species: "frog", stage: "grown", pose: "happy", rect: [74, 78, 160, 127] },
      { species: "frog", stage: "grown", pose: "move", rect: [54, 112, 122, 151] },

      { species: "corgi", stage: "baby", pose: "idle", rect: [68, 142, 128, 177] },
      { species: "corgi", stage: "baby", pose: "happy", rect: [72, 134, 132, 184] },
      { species: "corgi", stage: "grown", pose: "idle", rect: [60, 110, 128, 153] },
      { species: "corgi", stage: "grown", pose: "happy", rect: [70, 106, 138, 149] },
      { species: "corgi", stage: "grown", pose: "move", rect: [52, 112, 122, 155] },
    ];
    for (const { species, stage, pose, rect } of awakeCoreFaceRects) {
      const [fx0, fy0, fx1, fy1] = rect;
      for (const neckKind of ["scarf", "bow"] as const) {
        const path = fittedWearablePath(species, stage, pose, neckKind)!;
        const decoded = decodePng(path);
        let hit = 0;
        for (let y = fy0 + FITTED_WEARABLE_PAD_TOP; y <= fy1 + FITTED_WEARABLE_PAD_TOP; y++) {
          for (let x = fx0; x <= fx1; x++) {
            if (alphaAt(decoded, x, y) > 128) hit++;
          }
        }
        expect(hit, `fitted overlay ${path} overlapped core face rect [${rect.join(",")}]`).toBe(0);
      }
    }

    // Verify ALL 32 poses x 6 headwear kinds (192 overlays) keep 0 pixels inside measured eye boxes.
    const headwearEyeBoxes: ReadonlyArray<{
      species: PetSpecies;
      stage: string;
      pose: PetSpritePose;
      eyes: ReadonlyArray<readonly [number, number, number, number]>;
    }> = [
      { species: "duck", stage: "duckling", pose: "idle", eyes: [[77, 108, 90, 121], [105, 111, 119, 124]] },
      { species: "duck", stage: "duckling", pose: "happy", eyes: [[97, 123, 111, 132], [129, 125, 142, 134]] },
      { species: "duck", stage: "young", pose: "idle", eyes: [[74, 83, 86, 97], [103, 86, 117, 99]] },
      { species: "duck", stage: "young", pose: "happy", eyes: [[86, 73, 100, 84], [118, 76, 132, 86]] },
      { species: "duck", stage: "teen", pose: "idle", eyes: [[63, 58, 74, 71], [95, 62, 109, 75]] },
      { species: "duck", stage: "teen", pose: "happy", eyes: [[85, 63, 91, 70], [122, 66, 136, 74]] },
      { species: "duck", stage: "adult", pose: "idle", eyes: [[60, 41, 71, 55], [94, 44, 109, 59]] },
      { species: "duck", stage: "adult", pose: "happy", eyes: [[92, 43, 105, 53], [124, 46, 137, 56]] },

      { species: "frog", stage: "baby", pose: "idle", eyes: [[66, 126, 80, 146], [125, 128, 145, 148]] },
      { species: "frog", stage: "baby", pose: "happy", eyes: [[75, 122, 89, 129], [127, 124, 145, 133]] },
      { species: "frog", stage: "grown", pose: "idle", eyes: [[49, 91, 61, 106], [115, 92, 137, 109]] },
      { species: "frog", stage: "grown", pose: "happy", eyes: [[67, 76, 85, 86], [136, 77, 160, 90]] },
      { species: "frog", stage: "grown", pose: "move", eyes: [[48, 113, 57, 126], [104, 115, 121, 129]] },
      { species: "frog", stage: "grown", pose: "sleep", eyes: [[49, 170, 64, 176], [103, 173, 125, 181]] },

      { species: "cat", stage: "baby", pose: "idle", eyes: [[84, 150, 98, 165], [118, 152, 134, 167]] },
      { species: "cat", stage: "baby", pose: "happy", eyes: [[90, 139, 106, 148], [125, 140, 141, 150]] },
      { species: "cat", stage: "grown", pose: "idle", eyes: [[75, 115, 93, 132], [115, 117, 133, 134]] },
      { species: "cat", stage: "grown", pose: "happy", eyes: [[85, 108, 103, 119], [125, 110, 143, 121]] },
      { species: "cat", stage: "grown", pose: "move", eyes: [[64, 120, 80, 135], [102, 122, 119, 137]] },
      { species: "cat", stage: "grown", pose: "sleep", eyes: [[66, 186, 84, 195], [99, 188, 118, 196]] },

      { species: "bunny", stage: "baby", pose: "idle", eyes: [[87, 152, 99, 167], [120, 154, 134, 169]] },
      { species: "bunny", stage: "baby", pose: "happy", eyes: [[86, 156, 100, 166], [117, 158, 131, 168]] },
      { species: "bunny", stage: "grown", pose: "idle", eyes: [[87, 108, 101, 125], [124, 110, 140, 127]] },
      { species: "bunny", stage: "grown", pose: "happy", eyes: [[97, 103, 113, 115], [132, 105, 148, 117]] },
      { species: "bunny", stage: "grown", pose: "move", eyes: [[64, 122, 77, 138], [100, 124, 115, 140]] },
      { species: "bunny", stage: "grown", pose: "sleep", eyes: [[64, 188, 78, 196], [92, 190, 108, 198]] },

      { species: "corgi", stage: "baby", pose: "idle", eyes: [[78, 148, 90, 163], [106, 151, 120, 166]] },
      { species: "corgi", stage: "baby", pose: "happy", eyes: [[80, 142, 92, 152], [108, 145, 122, 155]] },
      { species: "corgi", stage: "grown", pose: "idle", eyes: [[68, 116, 82, 132], [102, 119, 116, 135]] },
      { species: "corgi", stage: "grown", pose: "happy", eyes: [[79, 112, 93, 123], [112, 115, 127, 126]] },
      { species: "corgi", stage: "grown", pose: "move", eyes: [[60, 118, 73, 133], [94, 121, 108, 136]] },
      { species: "corgi", stage: "grown", pose: "sleep", eyes: [[68, 182, 82, 190], [96, 184, 111, 192]] },
    ];
    for (const { species, stage, pose, eyes } of headwearEyeBoxes) {
      for (const headKind of ["beanie", "beret", "chef", "crown", "flower_crown", "sprout"] as const) {
        const path = fittedWearablePath(species, stage, pose, headKind)!;
        const decoded = decodePng(path);
        for (const [ex0, ey0, ex1, ey1] of eyes) {
          let hit = 0;
          for (let y = ey0 + FITTED_WEARABLE_PAD_TOP; y <= ey1 + FITTED_WEARABLE_PAD_TOP; y++) {
            for (let x = ex0; x <= ex1; x++) {
              if (alphaAt(decoded, x, y) > 128) hit++;
            }
          }
          expect(hit, `headwear ${path} overlapped eye box [${ex0},${ey0},${ex1},${ey1}]`).toBe(0);
        }
      }
    }
  });

  it("keeps legacy duck helpers backwards-compatible", () => {
    expect(duckSprite("adult", "idle")).toBe("/assets/duck/adult-idle.png");
    expect(duckAnchorAt("adult", 50, 84).size).toBe(19.5);
    expect(duckHitboxPct("duckling")).toEqual({ left: 26, top: 31, width: 48, height: 66 });
    expect(headCenterPct("egg", "idle")).toEqual({ x: 50, y: 45 });
    expect(hatStyle("adult", "idle", "beret")).toEqual(petHatStyle("duck", "adult", "idle", "beret"));
  });
});
