/**
 * 5-pet companion catalog, pantry treats, adoption unlocks, and co-op feast recipes.
 * Browser-safe: no Drizzle or Node imports.
 */

import { ROOM_IDS, type RoomId } from "./room-slots";

export const PET_SPECIES = ["duck", "cat", "bunny", "frog", "corgi"] as const;
export type PetSpecies = (typeof PET_SPECIES)[number];

export const PET_TEMPERAMENTS = ["bold", "shy", "sleepy"] as const;
export type PetTemperament = (typeof PET_TEMPERAMENTS)[number];

export const TREAT_TYPES = [
  "kibble",
  "warm_treat",
  "sweet_berry",
  "cake_slice",
  "warm_milk",
  "dumpling",
  "biscuit",
] as const;
export type TreatType = (typeof TREAT_TYPES)[number];

export const SPECIALTY_TREATS = [
  "warm_milk",
  "dumpling",
  "biscuit",
] as const satisfies readonly TreatType[];
export type SpecialtyTreatType = (typeof SPECIALTY_TREATS)[number];

export type PetJob = "meal" | "memories" | "mail" | "weather" | "greeter";
export type CompanionStage = "baby" | "grown";

export interface SpeciesDefinition {
  species: PetSpecies;
  label: string;
  homeRoom: RoomId;
  allowedRooms: readonly RoomId[];
  job: PetJob;
  jobLabel: string;
  starter: boolean;
  favoriteTreat: TreatType;
  coats: readonly string[];
  stages: readonly string[];
}

export const SPECIES_CATALOG: Readonly<Record<PetSpecies, SpeciesDefinition>> = {
  duck: {
    species: "duck",
    label: "Duck",
    homeRoom: "living",
    allowedRooms: [...ROOM_IDS],
    job: "meal",
    jobLabel: "Shared Meal & House Growth",
    starter: true,
    favoriteTreat: "kibble",
    coats: ["butter", "cream", "mallard"],
    stages: ["egg", "duckling", "young", "teen", "adult"],
  },
  cat: {
    species: "cat",
    label: "Cat",
    homeRoom: "loft",
    allowedRooms: [...ROOM_IDS],
    job: "memories",
    jobLabel: "Memory Keeper — resurfaces old photos & prompts",
    starter: false,
    favoriteTreat: "warm_milk",
    coats: ["ginger", "cream", "tuxedo"],
    stages: ["baby", "grown"],
  },
  bunny: {
    species: "bunny",
    label: "Bunny",
    homeRoom: "living",
    allowedRooms: [...ROOM_IDS],
    job: "mail",
    jobLabel: "Mail Carrier — delivers notes, photos & gift hints",
    starter: false,
    favoriteTreat: "sweet_berry",
    coats: ["buttercream", "cinnamon", "snow"],
    stages: ["baby", "grown"],
  },
  frog: {
    species: "frog",
    label: "Frog",
    homeRoom: "garden",
    allowedRooms: [...ROOM_IDS],
    job: "weather",
    jobLabel: "Weather & Sleep Mirror · reflects your housemate's sky",
    starter: false,
    favoriteTreat: "dumpling",
    coats: ["matcha", "mint", "golden"],
    stages: ["baby", "grown"],
  },
  corgi: {
    species: "corgi",
    label: "Corgi",
    homeRoom: "courtyard",
    allowedRooms: [...ROOM_IDS],
    job: "greeter",
    jobLabel: "Yard Greeter & Feast Leader — hosts courtyard picnics",
    starter: false,
    favoriteTreat: "biscuit",
    coats: ["pembroke", "tricolor", "toasted"],
    stages: ["baby", "grown"],
  },
};

export const TREAT_META: Readonly<Record<TreatType, { key: TreatType; label: string; specialty: boolean }>> = {
  kibble: { key: "kibble", label: "Crispy Kibble", specialty: false },
  warm_treat: { key: "warm_treat", label: "Warm Treat", specialty: false },
  sweet_berry: { key: "sweet_berry", label: "Sweet Berry", specialty: false },
  cake_slice: { key: "cake_slice", label: "Cake Slice", specialty: false },
  warm_milk: { key: "warm_milk", label: "Warm Milk", specialty: true },
  dumpling: { key: "dumpling", label: "Steamed Dumpling", specialty: true },
  biscuit: { key: "biscuit", label: "Honey Biscuit", specialty: true },
};

/**
 * Lifetime full bowls needed to unlock companions #2, #3, #4, and #5.
 * A house that started solo also gets an early housewarming unlock at its 1st full bowl.
 */
export const ADOPTION_THRESHOLDS = [7, 25, 60, 95] as const;

/** Full bowls shared after adoption for a companion to grow from "baby" to "grown". */
export const COMPANION_GROWN_FULL_BOWLS = 20;

export function isPetSpecies(value: unknown): value is PetSpecies {
  return typeof value === "string" && (PET_SPECIES as readonly string[]).includes(value);
}

export function isPetTemperament(value: unknown): value is PetTemperament {
  return typeof value === "string" && (PET_TEMPERAMENTS as readonly string[]).includes(value);
}

export function isTreatType(value: unknown): value is TreatType {
  return typeof value === "string" && (TREAT_TYPES as readonly string[]).includes(value);
}

export function companionStageForBowls(fullBowlsTogether: number): CompanionStage {
  return fullBowlsTogether >= COMPANION_GROWN_FULL_BOWLS ? "grown" : "baby";
}

/**
 * Open adoption slots right now. The starter duck is pet #1.
 * Passing `housewarmingUnlocked = true` unlocks companion #2 early (solo-to-pair
 * housewarming trigger on the first full bowl) without pushing the cap past 5 pets.
 */
export function availableAdoptionSlots(
  lifetimeFullBowls: number,
  adoptedCount: number,
  housewarmingUnlocked = false,
): number {
  const bowls = Math.max(0, Math.floor(lifetimeFullBowls));
  const thresholdUnlocks = ADOPTION_THRESHOLDS.filter((t) => bowls >= t).length;
  const companionUnlocks = Math.max(thresholdUnlocks, housewarmingUnlocked ? 1 : 0);
  const totalUnlockedPets = Math.min(PET_SPECIES.length, 1 + companionUnlocks);
  return Math.max(0, totalUnlockedPets - Math.max(0, Math.floor(adoptedCount)));
}

/**
 * Lifetime full bowls needed for the next adoption milestone, or `null` when all
 * 5 species are adopted. Returns `0` if even the starter pet has not been adopted.
 */
export function nextAdoptionThreshold(adoptedCount: number): number | null {
  const count = Math.floor(adoptedCount);
  if (count <= 0) return 0;
  return ADOPTION_THRESHOLDS[count - 1] ?? null;
}

/**
 * Pantry treat dropped by an activity:
 * - photo -> warm_treat
 * - prompt -> sweet_berry
 * - moment -> cake_slice
 * - full_bowl -> random specialty treat (warm_milk, dumpling, or biscuit)
 */
export function treatRewardForActivity(
  type: "checkin" | "photo" | "prompt" | "moment" | "pet" | "full_bowl",
  randomFn: () => number = Math.random,
): TreatType | null {
  switch (type) {
    case "photo":
      return "warm_treat";
    case "prompt":
      return "sweet_berry";
    case "moment":
      return "cake_slice";
    case "full_bowl": {
      const idx = Math.min(
        SPECIALTY_TREATS.length - 1,
        Math.max(0, Math.floor(randomFn() * SPECIALTY_TREATS.length)),
      );
      return SPECIALTY_TREATS[idx] ?? "warm_milk";
    }
    default:
      return null;
  }
}

export function isFavoriteTreat(species: PetSpecies, treatType: TreatType): boolean {
  return SPECIES_CATALOG[species].favoriteTreat === treatType;
}

export interface FeastRecipe {
  key: string;
  name: string;
  description: string;
  expBonus: number;
  starsBonus: number;
  moodBoost: boolean;
}

const FEAST_RECIPES: Readonly<Record<string, FeastRecipe>> = {
  "biscuit+warm_milk": {
    key: "milk_and_biscuit_dippers",
    name: "Milk & Biscuit Dippers",
    description: "Warm mugs and crispy honey biscuits laid out on the lawn.",
    expBonus: 35,
    starsBonus: 12,
    moodBoost: true,
  },
  "cake_slice+warm_milk": {
    key: "milk_and_cake_tea",
    name: "Milk & Cake Tea Party",
    description: "A late-night slice paired with steamed cozy milk.",
    expBonus: 40,
    starsBonus: 14,
    moodBoost: true,
  },
  "cake_slice+sweet_berry": {
    key: "berry_shortcake_picnic",
    name: "Berry Shortcake Picnic",
    description: "Sweet berries stacked high on soft sponge cake.",
    expBonus: 35,
    starsBonus: 12,
    moodBoost: true,
  },
  "dumpling+warm_treat": {
    key: "cozy_dumpling_soup",
    name: "Cozy Dumpling Soup",
    description: "Steaming bowls shared around the courtyard blanket.",
    expBonus: 35,
    starsBonus: 12,
    moodBoost: true,
  },
  "biscuit+sweet_berry": {
    key: "jam_thumbprint_platter",
    name: "Jam Thumbprint Platter",
    description: "Crushed berries tucked into golden butter biscuits.",
    expBonus: 30,
    starsBonus: 10,
    moodBoost: true,
  },
  "biscuit+dumpling": {
    key: "courtyard_dim_sum_box",
    name: "Courtyard Dim Sum Box",
    description: "Sweet and savory bites packed for the whole crew.",
    expBonus: 38,
    starsBonus: 13,
    moodBoost: true,
  },
  "dumpling+warm_milk": {
    key: "midnight_comfort_tray",
    name: "Midnight Comfort Tray",
    description: "Hot broth and warm milk for winding down together.",
    expBonus: 35,
    starsBonus: 12,
    moodBoost: true,
  },
  "cake_slice+cake_slice": {
    key: "double_celebration_cake",
    name: "Double Celebration Cake",
    description: "Two slices stacked into a proper party centerpiece.",
    expBonus: 45,
    starsBonus: 16,
    moodBoost: true,
  },
  "dumpling+dumpling": {
    key: "steamer_tower_feast",
    name: "Steamer Tower Feast",
    description: "Double bamboo baskets for every hungry companion.",
    expBonus: 40,
    starsBonus: 14,
    moodBoost: true,
  },
  "biscuit+biscuit": {
    key: "corgi_bakery_spread",
    name: "Bakery Basket Spread",
    description: "Enough crunchy biscuits to keep tails wagging all afternoon.",
    expBonus: 38,
    starsBonus: 13,
    moodBoost: true,
  },
  "warm_milk+warm_milk": {
    key: "sleepy_cloud_latte_bar",
    name: "Sleepy Cloud Latte Bar",
    description: "Twin bowls of frothy warm milk for slow mornings.",
    expBonus: 36,
    starsBonus: 12,
    moodBoost: true,
  },
  "sweet_berry+warm_treat": {
    key: "sunny_granola_bowl",
    name: "Sunny Berry Crumble",
    description: "Toasty crumbs tossed with bright garden berries.",
    expBonus: 28,
    starsBonus: 9,
    moodBoost: true,
  },
  "kibble+warm_treat": {
    key: "hearth_kibble_mix",
    name: "Hearth Kibble Mix",
    description: "An upgraded house bowl that brings every pet running.",
    expBonus: 24,
    starsBonus: 8,
    moodBoost: true,
  },
};

/**
 * Order-independent co-op feast recipe brewed when two people contribute pantry treats.
 */
export function feastRecipeForPair(treatA: TreatType, treatB: TreatType): FeastRecipe {
  const [first, second] = [treatA, treatB].sort() as [TreatType, TreatType];
  const key = `${first}+${second}`;
  const recipe = FEAST_RECIPES[key];
  if (recipe) return recipe;

  const labelA = TREAT_META[first].label;
  const labelB = TREAT_META[second].label;
  return {
    key: `garden_picnic_${first}_${second}`,
    name: first === second ? `Double ${labelA} Picnic` : `${labelA} & ${labelB} Picnic`,
    description: "A cozy shared spread brewed from both pantries.",
    expBonus: 20,
    starsBonus: 8,
    moodBoost: true,
  };
}
