/**
 * Static game catalog shared by onboarding, room state, and seeds:
 * shop/room items, milestone definitions, and avatar choices.
 */

import type { Database } from "./index";
import { houseItems, houseMilestones } from "./schema";

export type DbTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type DbExecutor = Database | DbTransaction;

// ---------------------------------------------------------------------------
// Avatars

export const AVATAR_KEYS = [
  "beanie",
  "lily",
  "glasses",
  "scarf",
  "headphones",
  "beret",
  "sprout",
  "nightcap",
] as const;

export type AvatarKey = (typeof AVATAR_KEYS)[number];

export const AVATAR_ASSET_PATH: Record<AvatarKey, string> = {
  beanie: "/assets/avatars/ruined.png",
  lily: "/assets/avatars/lily-blooming.png",
  glasses: "/assets/avatars/glasses.png",
  scarf: "/assets/avatars/scarf.png",
  headphones: "/assets/avatars/headphones.png",
  beret: "/assets/avatars/beret.png",
  sprout: "/assets/avatars/sprout.png",
  nightcap: "/assets/avatars/nightcap.png",
};

export const AVATAR_OPTIONS: readonly { key: AvatarKey; assetPath: string }[] = AVATAR_KEYS.map((key) => ({
  key,
  assetPath: AVATAR_ASSET_PATH[key],
}));

export function isAvatarKey(value: unknown): value is AvatarKey {
  return typeof value === "string" && (AVATAR_KEYS as readonly string[]).includes(value);
}

/** Suggested contrasting avatar for an invite preview (duplicates are still allowed). */
export function otherAvatarKey(key: AvatarKey): AvatarKey {
  return key === "beanie" ? "lily" : "beanie";
}

// ---------------------------------------------------------------------------
// Room items

export type ItemCategory = "hat" | "souvenir" | "furniture" | "prop";

export interface RoomItemSeed {
  itemKey: string;
  name: string;
  category: ItemCategory;
  slot: string | null;
  price: number;
  assetPath: string;
  starter?: boolean;
}

const prop = (file: string) => `/assets/props/${file}.png`;
const decor = (file: string) => `/assets/decor/${file}.png`;

export const ROOM_ITEM_CATALOG: readonly RoomItemSeed[] = [
  // Starter food bowl (swaps dynamically between bowl-empty, bowl-half, and bowl-full).
  { itemKey: "prop_food_bowl", name: "Split Food Bowl", category: "prop", slot: "floor_bowl", price: 0, assetPath: prop("bowl-empty"), starter: true },

  // Original hats and accessories.
  { itemKey: "hat_sprout", name: "Tiny Sprout", category: "hat", slot: "head", price: 20, assetPath: prop("hat-sprout") },
  { itemKey: "hat_beanie", name: "Cozy Knit Beanie", category: "hat", slot: "head", price: 45, assetPath: prop("hat-beanie") },
  { itemKey: "hat_scarf", name: "Knitted Scarf", category: "hat", slot: "neck", price: 45, assetPath: prop("hat-scarf") },
  { itemKey: "hat_golden_crown", name: "Golden Crown", category: "hat", slot: "head", price: 120, assetPath: prop("hat-crown") },

  // New hats and accessories.
  { itemKey: "hat_beret", name: "Artist Beret", category: "hat", slot: "head", price: 50, assetPath: prop("hat-beret") },
  { itemKey: "hat_flower_crown", name: "Flower Crown", category: "hat", slot: "head", price: 65, assetPath: prop("hat-flower-crown") },
  { itemKey: "hat_ribbon_bow", name: "Ribbon Bow", category: "hat", slot: "neck", price: 40, assetPath: prop("hat-bow") },
  { itemKey: "hat_chef_hat", name: "Chef Hat", category: "hat", slot: "head", price: 60, assetPath: prop("hat-chef") },

  // Shelf souvenirs (auto-unlock at milestone days, or buy early with Stars).
  { itemKey: "souvenir_snow_globe", name: "Snow Globe", category: "souvenir", slot: "shelf_1", price: 35, assetPath: prop("snow-globe") },
  { itemKey: "souvenir_maple_leaf", name: "Autumn Maple Leaf", category: "souvenir", slot: "shelf_2", price: 40, assetPath: prop("maple-leaf") },
  { itemKey: "souvenir_bagel", name: "Artisan Sesame Bagel", category: "souvenir", slot: "shelf_3", price: 35, assetPath: prop("bagel") },
  { itemKey: "souvenir_mini_poutine", name: "Golden Poutine Bowl", category: "souvenir", slot: "shelf_4", price: 50, assetPath: prop("poutine") },

  // Additional milestone souvenirs.
  { itemKey: "souvenir_golden_duck", name: "Golden Duck Trophy", category: "souvenir", slot: "shelf_1", price: 80, assetPath: prop("golden-duck") },
  { itemKey: "souvenir_metro_ticket", name: "Metro Ticket", category: "souvenir", slot: "shelf_2", price: 45, assetPath: prop("metro-ticket") },
  { itemKey: "souvenir_year_keepsake", name: "One-Year Keepsake", category: "souvenir", slot: "shelf_4", price: 100, assetPath: prop("golden-duck") },

  // Countdown prop shown automatically when <= 14 days remain.
  { itemKey: "prop_suitcase", name: "Tiny Suitcase", category: "prop", slot: "floor_side", price: 0, assetPath: prop("suitcase") },

  // Original room decorations. `slot` holds the DecorSlotKind they fit (see @/lib/room-slots);
  // the chosen spot lives in placedRoom/placedSlot. Starters unlock unplaced.
  { itemKey: "decor_lamp", name: "Mushroom Lamp", category: "furniture", slot: "floor", price: 25, assetPath: decor("lamp"), starter: true },
  { itemKey: "decor_plushie", name: "Mini Duck Plushie", category: "furniture", slot: "floor", price: 15, assetPath: decor("plushie"), starter: true },
  { itemKey: "decor_bookshelf", name: "Birch Bookshelf", category: "furniture", slot: "floor", price: 45, assetPath: decor("bookshelf") },
  { itemKey: "decor_armchair", name: "Butter Armchair", category: "furniture", slot: "floor", price: 60, assetPath: decor("armchair") },
  { itemKey: "decor_record_player", name: "Vinyl Record Player", category: "furniture", slot: "floor", price: 55, assetPath: decor("record-player") },
  { itemKey: "decor_tea_set", name: "Cozy Tea Set", category: "furniture", slot: "floor", price: 35, assetPath: decor("tea-set") },
  { itemKey: "decor_wall_vine", name: "Macramé Wall Vine", category: "furniture", slot: "wall", price: 30, assetPath: decor("wall-vine") },
  { itemKey: "decor_fairy_lights", name: "Fairy String Lights", category: "furniture", slot: "wall", price: 40, assetPath: decor("fairy-lights") },
  { itemKey: "decor_flower_rug", name: "Daisy Woven Rug", category: "furniture", slot: "rug", price: 35, assetPath: decor("flower-rug") },
  { itemKey: "decor_floatie", name: "Ducky Pond Floatie", category: "furniture", slot: "pond", price: 30, assetPath: decor("floatie") },
  { itemKey: "decor_lantern", name: "Stone Garden Lantern", category: "furniture", slot: "floor", price: 40, assetPath: decor("lantern") },
  { itemKey: "decor_windchime", name: "Glass Wind Chime", category: "furniture", slot: "wall", price: 30, assetPath: decor("windchime") },

  // New East Wing & cozy expansion furniture.
  { itemKey: "decor_telescope", name: "Brass Telescope", category: "furniture", slot: "floor", price: 70, assetPath: decor("telescope") },
  { itemKey: "decor_moon_lantern", name: "Moon Lantern", category: "furniture", slot: "wall", price: 55, assetPath: decor("moon-lantern") },
  { itemKey: "decor_picnic_blanket", name: "Gingham Picnic Blanket", category: "furniture", slot: "rug", price: 45, assetPath: decor("picnic-blanket") },
  { itemKey: "decor_herb_box", name: "Kitchen Herb Box", category: "furniture", slot: "floor", price: 35, assetPath: decor("herb-box") },
  { itemKey: "decor_tea_kettle", name: "Copper Tea Kettle", category: "furniture", slot: "floor", price: 40, assetPath: decor("tea-kettle") },
  { itemKey: "decor_picnic_basket", name: "Woven Picnic Basket", category: "furniture", slot: "floor", price: 50, assetPath: decor("picnic-basket") },
  { itemKey: "decor_star_rug", name: "Starry Round Rug", category: "furniture", slot: "rug", price: 55, assetPath: decor("star-rug") },
  { itemKey: "decor_corgi_cushion", name: "Plush Corgi Cushion", category: "furniture", slot: "floor", price: 45, assetPath: decor("corgi-cushion") },
  { itemKey: "decor_birdbath", name: "Stone Birdbath", category: "furniture", slot: "floor", price: 60, assetPath: decor("birdbath") },
  { itemKey: "decor_paper_lanterns", name: "Paper Lantern String", category: "furniture", slot: "wall", price: 50, assetPath: decor("paper-lanterns") },
];

export const ROOM_ITEM_BY_KEY: ReadonlyMap<string, RoomItemSeed> = new Map(
  ROOM_ITEM_CATALOG.map((item) => [item.itemKey, item]),
);

export function findCatalogItem(itemKey: string): RoomItemSeed | undefined {
  return ROOM_ITEM_BY_KEY.get(itemKey);
}

export const STARTER_ITEM_KEYS: readonly string[] = ROOM_ITEM_CATALOG.filter((item) => item.starter).map(
  (item) => item.itemKey,
);

// ---------------------------------------------------------------------------
// Milestones

export interface MilestoneSeed {
  milestoneKey: string;
  title: string;
  description: string;
}

export const MILESTONE_CATALOG: readonly MilestoneSeed[] = [
  { milestoneKey: "egg_hatch", title: "Egg Hatch", description: "You warmed the egg together and it hatched." },
  { milestoneKey: "stage_young", title: "Young Duckling", description: "Your duckling reached Lv. 5." },
  { milestoneKey: "stage_teen", title: "Teen Duck", description: "Your duck reached Lv. 15." },
  { milestoneKey: "stage_adult", title: "Adult Duck", description: "Your duck reached Lv. 30." },
  { milestoneKey: "radiant_flair", title: "Radiant Flair", description: "Lv. 45 and still glowing." },
  { milestoneKey: "day_30_souvenir", title: "Day 30: Artisan Sesame Bagel", description: "One month of cozy check-ins." },
  { milestoneKey: "day_60_souvenir", title: "Day 60: Autumn Maple Leaf", description: "Two months of cozy routines." },
  { milestoneKey: "halfway", title: "Halfway There", description: "Halfway through your chapter. The golden duck joins the shelf." },
  { milestoneKey: "day_120_souvenir", title: "Day 120: Metro Ticket", description: "Four months of showing up." },
  { milestoneKey: "day_150_souvenir", title: "Day 150: Golden Poutine Bowl", description: "Five months of cozy memories." },
  { milestoneKey: "streak_7", title: "Week-long Streak", description: "Seven full bowls in a row." },
  { milestoneKey: "streak_30", title: "Month-long Streak", description: "Thirty full bowls in a row." },
  { milestoneKey: "reunion", title: "Reunion Day", description: "Day 0. No more timezones." },
  { milestoneKey: "housewarming", title: "Housewarming", description: "Your first full bowl together unlocked a surprise basket." },
  { milestoneKey: "companion_adopted", title: "New Companion", description: "A second friend moved into the homestead." },
  { milestoneKey: "companion_grown", title: "All Grown Up", description: "A companion shared 20 full bowls with you." },
  { milestoneKey: "favorite_treat", title: "Favorite Treat", description: "You discovered a companion's favorite pantry treat." },
  { milestoneKey: "first_feast", title: "Co-op Feast", description: "You combined two pantry treats for a shared picnic." },
  { milestoneKey: "first_gift", title: "Hidden Surprise", description: "You discovered a secret gift tucked in the house." },
  { milestoneKey: "all_pets", title: "Full Homestead", description: "All five companions now live under one roof." },
];

export const MILESTONE_BY_KEY: ReadonlyMap<string, MilestoneSeed> = new Map(
  MILESTONE_CATALOG.map((item) => [item.milestoneKey, item]),
);

export function findCatalogMilestone(milestoneKey: string): MilestoneSeed | undefined {
  return MILESTONE_BY_KEY.get(milestoneKey);
}

/** True when any catalog item key is missing from `existingKeys`. */
export function isCatalogIncomplete(existingKeys: Iterable<string>): boolean {
  const have = new Set(existingKeys);
  return ROOM_ITEM_CATALOG.some((item) => !have.has(item.itemKey));
}

/**
 * Idempotently grants a house its starter item rows in `house_items`.
 * Catalog metadata stays static in code; only per-house ownership lives in DB.
 */
export async function ensureHouseStarterItems(
  exec: DbExecutor,
  houseId: string,
  now: Date = new Date(),
): Promise<void> {
  const rows = ROOM_ITEM_CATALOG.filter((item) => item.starter).map((item) => ({
    houseId,
    itemKey: item.itemKey,
    unlockedAt: now,
    // Starter decor unlocks into the inventory unplaced; the food bowl starts equipped.
    isEquipped: item.category !== "furniture",
    placedRoom: null,
    placedSlot: null,
  }));
  if (rows.length === 0) return;
  await exec
    .insert(houseItems)
    .values(rows)
    .onConflictDoNothing({ target: [houseItems.houseId, houseItems.itemKey] });
}

/** Unlocks a set of milestone keys for a specific house without overwriting existing timestamps. */
export async function unlockHouseMilestones(
  exec: DbExecutor,
  houseId: string,
  keys: readonly string[],
  now: Date = new Date(),
): Promise<string[]> {
  const validKeys = Array.from(new Set(keys.filter((key) => MILESTONE_BY_KEY.has(key))));
  if (validKeys.length === 0) return [];
  const inserted = await exec
    .insert(houseMilestones)
    .values(
      validKeys.map((milestoneKey) => ({
        houseId,
        milestoneKey,
        unlockedAt: now,
        seenByMemberIds: [],
      })),
    )
    .onConflictDoNothing({ target: [houseMilestones.houseId, houseMilestones.milestoneKey] })
    .returning({ key: houseMilestones.milestoneKey });
  return inserted.map((r) => r.key);
}
