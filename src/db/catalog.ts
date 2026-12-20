/**
 * Static game catalog shared by onboarding and the optional dev seed:
 * shop/room items, milestone definitions, and avatar choices.
 */

import { sql } from "drizzle-orm";
import type { Database } from "./index";
import { milestones, roomItems } from "./schema";

export type DbTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type DbExecutor = Database | DbTransaction;

// ---------------------------------------------------------------------------
// Avatars

export type AvatarKey = "beanie" | "lily";

export const AVATAR_KEYS: readonly AvatarKey[] = ["beanie", "lily"];

export const AVATAR_ASSET_PATH: Record<AvatarKey, string> = {
  beanie: "/assets/avatars/ruined.png",
  lily: "/assets/avatars/lily-blooming.png",
};

export const AVATAR_OPTIONS: readonly { key: AvatarKey; assetPath: string }[] = AVATAR_KEYS.map((key) => ({
  key,
  assetPath: AVATAR_ASSET_PATH[key],
}));

export function isAvatarKey(value: unknown): value is AvatarKey {
  return typeof value === "string" && (AVATAR_KEYS as readonly string[]).includes(value);
}

/** The avatar not taken by the other partner. */
export function otherAvatarKey(key: AvatarKey): AvatarKey {
  return key === "beanie" ? "lily" : "beanie";
}

// ---------------------------------------------------------------------------
// Room items

type ItemSeed = Pick<
  typeof roomItems.$inferInsert,
  "itemKey" | "name" | "category" | "slot" | "price" | "assetPath"
> & { starter?: boolean };

const prop = (file: string) => `/assets/props/${file}.png`;
const decor = (file: string) => `/assets/decor/${file}.png`;

export const ROOM_ITEM_CATALOG: ItemSeed[] = [
  // Starter food bowl (swaps dynamically between bowl-empty, bowl-half, and bowl-full).
  { itemKey: "prop_food_bowl", name: "Split Food Bowl", category: "prop", slot: "floor_bowl", price: 0, assetPath: prop("bowl-empty"), starter: true },
  // Hats and accessories.
  { itemKey: "hat_sprout", name: "Tiny Sprout", category: "hat", slot: "head", price: 20, assetPath: prop("hat-sprout") },
  { itemKey: "hat_beanie", name: "Montreal Beanie", category: "hat", slot: "head", price: 45, assetPath: prop("hat-beanie") },
  { itemKey: "hat_scarf", name: "Knitted Scarf", category: "hat", slot: "neck", price: 45, assetPath: prop("hat-scarf") },
  { itemKey: "hat_golden_crown", name: "Golden Crown", category: "hat", slot: "head", price: 120, assetPath: prop("hat-crown") },
  // Montreal shelf souvenirs (auto-unlock at 30-day trip milestones, or buy early with Stars).
  { itemKey: "souvenir_snow_globe", name: "Snow Globe", category: "souvenir", slot: "shelf_1", price: 35, assetPath: prop("snow-globe") },
  { itemKey: "souvenir_maple_leaf", name: "Maple Leaf", category: "souvenir", slot: "shelf_2", price: 40, assetPath: prop("maple-leaf") },
  { itemKey: "souvenir_bagel", name: "Sesame Bagel", category: "souvenir", slot: "shelf_3", price: 35, assetPath: prop("bagel") },
  { itemKey: "souvenir_mini_poutine", name: "Mini Poutine", category: "souvenir", slot: "shelf_4", price: 50, assetPath: prop("poutine") },
  // Countdown prop shown automatically when <= 14 days remain.
  { itemKey: "prop_suitcase", name: "Tiny Suitcase", category: "prop", slot: "floor_side", price: 0, assetPath: prop("suitcase") },
  // Room decorations. `slot` holds the DecorSlotKind they fit (see @/lib/room-slots);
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
];

// ---------------------------------------------------------------------------
// Milestones

type MilestoneSeed = Pick<typeof milestones.$inferInsert, "milestoneKey" | "title" | "description">;

export const MILESTONE_CATALOG: MilestoneSeed[] = [
  { milestoneKey: "egg_hatch", title: "Egg Hatch", description: "You warmed the egg together and it hatched." },
  { milestoneKey: "stage_young", title: "Young Duckling", description: "Your duckling reached Lv. 5." },
  { milestoneKey: "stage_teen", title: "Teen Duck", description: "Your duck reached Lv. 15." },
  { milestoneKey: "stage_adult", title: "Adult Duck", description: "Your duck reached Lv. 30." },
  { milestoneKey: "radiant_flair", title: "Radiant Flair", description: "Lv. 45 and still glowing." },
  { milestoneKey: "day_30_souvenir", title: "Day 30: Sesame Bagel", description: "One month in Montreal." },
  { milestoneKey: "day_60_souvenir", title: "Day 60: Maple Leaf", description: "Two months of cozy routines." },
  { milestoneKey: "halfway", title: "Halfway There", description: "Day 90. The golden duck joins the shelf." },
  { milestoneKey: "day_120_souvenir", title: "Day 120: Metro Ticket", description: "Four months down." },
  { milestoneKey: "day_150_souvenir", title: "Day 150: Mini Poutine", description: "The final month begins." },
  { milestoneKey: "streak_7", title: "Week-long Streak", description: "Seven full bowls in a row." },
  { milestoneKey: "streak_30", title: "Month-long Streak", description: "Thirty full bowls in a row." },
  { milestoneKey: "reunion", title: "Reunion Day", description: "Day 0. No more timezones." },
];

/** True when any catalog item key is missing from `existingKeys`. */
export function isCatalogIncomplete(existingKeys: Iterable<string>): boolean {
  const have = new Set(existingKeys);
  return ROOM_ITEM_CATALOG.some((item) => !have.has(item.itemKey));
}

/**
 * Idempotently upserts the room item catalog and milestone definitions.
 * Refreshes catalog fields but never resets unlock, equip, or seen state.
 */
export async function seedStaticCatalog(exec: DbExecutor, now: Date = new Date()): Promise<void> {
  await exec
    .insert(roomItems)
    .values(
      ROOM_ITEM_CATALOG.map(({ starter, ...item }) => ({
        ...item,
        unlockedAt: starter ? now : null,
        // Starter decor unlocks into the inventory; it has no spot until placed.
        isEquipped: Boolean(starter) && item.category !== "furniture",
      })),
    )
    .onConflictDoUpdate({
      target: roomItems.itemKey,
      set: {
        name: sql`excluded.name`,
        category: sql`excluded.category`,
        slot: sql`excluded.slot`,
        price: sql`excluded.price`,
        assetPath: sql`excluded.asset_path`,
      },
    });

  await exec
    .insert(milestones)
    .values(MILESTONE_CATALOG)
    .onConflictDoUpdate({
      target: milestones.milestoneKey,
      set: { title: sql`excluded.title`, description: sql`excluded.description` },
    });
}
