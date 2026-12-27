/**
 * Seeds a rich "Cozy Homestead" demo house for local development and UI review:
 * - Two housemates: you (Montreal, passcode `1234`) & partner (Phnom Penh, passcode `1234`)
 * - All 5 pets adopted and dressed up across rooms (max 2 per room)
 * - Furniture & souvenirs placed across ALL 6 rooms (living, loft, garden, courtyard, kitchen, observatory)
 * - Pantry treats, a hidden gift waiting in the 2F Loft trunk, a vinyl song, past prompts, and memories
 *
 * Pass `--fresh` to delete and recreate an existing "Cozy Homestead" demo house.
 * Refuses to run in production unless `--force` is passed.
 */

import { config } from "dotenv";

config({ path: ".env.local", quiet: true });
config({ quiet: true });

import { eq } from "drizzle-orm";
import { unlockHouseMilestones } from "../src/db/catalog";
import { closeDb, getDb } from "../src/db/index";
import {
  activities,
  hiddenGifts,
  houseItems,
  houseMembers,
  houses,
  pantryTreats,
  pets,
  promptEntries,
  quests,
} from "../src/db/schema";
import { hashPasscode } from "../src/lib/auth";
import { promptForCycle } from "../src/lib/game/prompts";
import { buildQuestRows } from "../src/lib/game/quests";
import { getLocalCycleDate } from "../src/lib/game/streak";
import { addDays, MS_PER_DAY } from "../src/lib/game/time";

const DEMO_HOUSE_NAME = "Cozy Homestead";
const DEMO_PASSCODE = "1234";

async function seedDemo(): Promise<void> {
  if (process.env.NODE_ENV === "production" && !process.argv.includes("--force")) {
    throw new Error("Refusing to seed demo data in production without --force.");
  }

  const db = getDb();
  const fresh = process.argv.includes("--fresh");
  const existing = await db.select().from(houses).where(eq(houses.houseName, DEMO_HOUSE_NAME)).limit(1);

  if (existing[0]) {
    if (!fresh) {
      console.log(`Demo house "${DEMO_HOUSE_NAME}" already exists (${existing[0].id}). Pass --fresh to recreate it.`);
      return;
    }
    await db.delete(houses).where(eq(houses.id, existing[0].id));
    console.log(`Removed existing "${DEMO_HOUSE_NAME}" house.`);
  }

  const now = new Date();
  const chapterStartDate = new Date(now.getTime() - 95 * MS_PER_DAY);
  const chapterEndDate = new Date(now.getTime() + 85 * MS_PER_DAY);
  const youCycle = getLocalCycleDate(now, "America/Toronto");
  const passcodeHash = hashPasscode(DEMO_PASSCODE);

  await db.transaction(async (tx) => {
    const [house] = await tx
      .insert(houses)
      .values({
        houseName: DEMO_HOUSE_NAME,
        relationshipType: "couple",
        chapterType: "countdown",
        chapterTitle: "Montreal ↔ Phnom Penh",
        chapterStartDate,
        chapterEndDate,
        currentStreak: 14,
        longestStreak: 21,
        lastStreakCycle: addDays(youCycle, -1),
        lifetimeFullBowls: 65,
        freezeTokens: 1,
        starsBalance: 420,
        revision: 1,
        soloStarted: false,
        housewarmingUnlocked: false,
        vinylSong: {
          title: "Rainy Afternoon Tea",
          artist: "Homestead Lofi Trio",
          url: "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC",
          setBySlug: "partner",
          setAt: new Date(now.getTime() - 3 * 60 * 60 * 1000).toISOString(),
        },
        inviteUsedAt: new Date(now.getTime() - 94 * MS_PER_DAY),
      })
      .returning();
    if (!house) throw new Error("Could not create demo house.");

    const [you, partner] = await tx
      .insert(houseMembers)
      .values([
        {
          houseId: house.id,
          slug: "you",
          name: "Alex",
          cityLabel: "Montreal",
          timezone: "America/Toronto",
          avatarKey: "beanie",
          awakeStatus: "awake",
          lastSeenAt: now,
          passcodeHash,
        },
        {
          houseId: house.id,
          slug: "partner",
          name: "Lily",
          cityLabel: "Phnom Penh",
          timezone: "Asia/Phnom_Penh",
          avatarKey: "lily",
          awakeStatus: "asleep",
          lastSeenAt: new Date(now.getTime() - 4 * 60 * 60 * 1000),
          passcodeHash,
        },
      ])
      .returning();
    if (!you || !partner) throw new Error("Could not create demo housemates.");

    // All 5 pets adopted (max 2 per room: living has Duck + Bunny, loft has Cat, garden has Frog, courtyard has Corgi).
    await tx.insert(pets).values([
      {
        houseId: house.id,
        species: "duck",
        coat: "butter",
        temperament: "bold",
        name: "Mochi",
        stage: "adult",
        level: 32,
        exp: 240,
        room: "living",
        movedBy: "you",
        movedAt: now,
        isStarter: true,
        eggWarmedBy: ["you", "partner"],
        stageSeenBy: ["you", "partner"],
        equippedHeadKey: "hat_golden_crown",
        equippedNeckKey: "hat_scarf",
        fullBowlsWithPet: 65,
        pickedBySlug: "you",
        namedBySlug: "partner",
        adoptedAt: chapterStartDate,
      },
      {
        houseId: house.id,
        species: "cat",
        coat: "ginger",
        temperament: "sleepy",
        name: "Miso",
        stage: "grown",
        level: 1,
        exp: 0,
        room: "loft",
        movedBy: "partner",
        movedAt: new Date(now.getTime() - 10 * MS_PER_DAY),
        isStarter: false,
        eggWarmedBy: [],
        stageSeenBy: ["you", "partner"],
        equippedHeadKey: "hat_beret",
        fullBowlsWithPet: 30,
        pickedBySlug: "you",
        namedBySlug: "partner",
        favoriteTreatDiscoveredBy: "partner",
        adoptedAt: new Date(now.getTime() - 75 * MS_PER_DAY),
      },
      {
        houseId: house.id,
        species: "bunny",
        coat: "buttercream",
        temperament: "shy",
        name: "Clover",
        stage: "grown",
        level: 1,
        exp: 0,
        room: "living",
        movedBy: "you",
        movedAt: new Date(now.getTime() - 8 * MS_PER_DAY),
        isStarter: false,
        eggWarmedBy: [],
        stageSeenBy: ["you", "partner"],
        equippedNeckKey: "hat_ribbon_bow",
        fullBowlsWithPet: 28,
        pickedBySlug: "partner",
        namedBySlug: "you",
        adoptedAt: new Date(now.getTime() - 55 * MS_PER_DAY),
      },
      {
        houseId: house.id,
        species: "frog",
        coat: "matcha",
        temperament: "bold",
        name: "Boba",
        stage: "grown",
        level: 1,
        exp: 0,
        room: "garden",
        movedBy: "partner",
        movedAt: new Date(now.getTime() - 6 * MS_PER_DAY),
        isStarter: false,
        eggWarmedBy: [],
        stageSeenBy: ["you", "partner"],
        equippedHeadKey: "hat_sprout",
        fullBowlsWithPet: 24,
        pickedBySlug: "you",
        namedBySlug: "partner",
        adoptedAt: new Date(now.getTime() - 35 * MS_PER_DAY),
      },
      {
        houseId: house.id,
        species: "corgi",
        coat: "pembroke",
        temperament: "bold",
        name: "Biscuit",
        stage: "grown",
        level: 1,
        exp: 0,
        room: "courtyard",
        movedBy: "you",
        movedAt: new Date(now.getTime() - 4 * MS_PER_DAY),
        isStarter: false,
        eggWarmedBy: [],
        stageSeenBy: ["you", "partner"],
        equippedHeadKey: "hat_flower_crown",
        fullBowlsWithPet: 22,
        pickedBySlug: "partner",
        namedBySlug: "you",
        adoptedAt: new Date(now.getTime() - 25 * MS_PER_DAY),
      },
    ]);

    // Owned items, souvenirs, hats, and furniture placed across ALL 6 rooms.
    await tx.insert(houseItems).values([
      // Core bowl prop
      { houseId: house.id, itemKey: "prop_food_bowl", isEquipped: true, placedRoom: null, placedSlot: null, unlockedAt: chapterStartDate },
      // Worn + spare hats
      { houseId: house.id, itemKey: "hat_golden_crown", isEquipped: false, unlockedAt: new Date(now.getTime() - 30 * MS_PER_DAY) },
      { houseId: house.id, itemKey: "hat_scarf", isEquipped: false, unlockedAt: new Date(now.getTime() - 70 * MS_PER_DAY) },
      { houseId: house.id, itemKey: "hat_beret", isEquipped: false, unlockedAt: new Date(now.getTime() - 50 * MS_PER_DAY) },
      { houseId: house.id, itemKey: "hat_ribbon_bow", isEquipped: false, unlockedAt: new Date(now.getTime() - 45 * MS_PER_DAY) },
      { houseId: house.id, itemKey: "hat_sprout", isEquipped: false, unlockedAt: new Date(now.getTime() - 80 * MS_PER_DAY) },
      { houseId: house.id, itemKey: "hat_flower_crown", isEquipped: false, unlockedAt: new Date(now.getTime() - 20 * MS_PER_DAY) },
      { houseId: house.id, itemKey: "hat_beanie", isEquipped: false, unlockedAt: new Date(now.getTime() - 60 * MS_PER_DAY) },
      { houseId: house.id, itemKey: "hat_chef_hat", isEquipped: false, unlockedAt: new Date(now.getTime() - 12 * MS_PER_DAY) },
      // 1F Living (furniture + shelves)
      { houseId: house.id, itemKey: "decor_lamp", isEquipped: true, placedRoom: "living", placedSlot: "floor_right_front", unlockedAt: chapterStartDate },
      { houseId: house.id, itemKey: "decor_wall_vine", isEquipped: true, placedRoom: "living", placedSlot: "wall_right_upper", unlockedAt: chapterStartDate },
      { houseId: house.id, itemKey: "souvenir_golden_duck", isEquipped: true, placedRoom: "living", placedSlot: "shelf_1", unlockedAt: new Date(now.getTime() - 5 * MS_PER_DAY) },
      { houseId: house.id, itemKey: "souvenir_maple_leaf", isEquipped: true, placedRoom: "living", placedSlot: "shelf_2", unlockedAt: new Date(now.getTime() - 35 * MS_PER_DAY) },
      { houseId: house.id, itemKey: "souvenir_bagel", isEquipped: true, placedRoom: "living", placedSlot: "shelf_3", unlockedAt: new Date(now.getTime() - 65 * MS_PER_DAY) },
      { houseId: house.id, itemKey: "souvenir_mini_poutine", isEquipped: true, placedRoom: "living", placedSlot: "shelf_4", unlockedAt: new Date(now.getTime() - 15 * MS_PER_DAY) },
      // Unplaced extra souvenirs & decor in inventory
      { houseId: house.id, itemKey: "souvenir_snow_globe", isEquipped: false, unlockedAt: new Date(now.getTime() - 40 * MS_PER_DAY) },
      { houseId: house.id, itemKey: "souvenir_metro_ticket", isEquipped: false, unlockedAt: new Date(now.getTime() - 10 * MS_PER_DAY) },
      { houseId: house.id, itemKey: "decor_armchair", isEquipped: false, unlockedAt: new Date(now.getTime() - 28 * MS_PER_DAY) },
      { houseId: house.id, itemKey: "decor_tea_set", isEquipped: false, unlockedAt: new Date(now.getTime() - 22 * MS_PER_DAY) },
      // 2F Loft
      { houseId: house.id, itemKey: "decor_bookshelf", isEquipped: true, placedRoom: "loft", placedSlot: "floor_left", unlockedAt: new Date(now.getTime() - 62 * MS_PER_DAY) },
      { houseId: house.id, itemKey: "decor_record_player", isEquipped: true, placedRoom: "loft", placedSlot: "floor_right", unlockedAt: new Date(now.getTime() - 48 * MS_PER_DAY) },
      { houseId: house.id, itemKey: "decor_fairy_lights", isEquipped: true, placedRoom: "loft", placedSlot: "wall_left", unlockedAt: new Date(now.getTime() - 52 * MS_PER_DAY) },
      { houseId: house.id, itemKey: "decor_flower_rug", isEquipped: true, placedRoom: "loft", placedSlot: "rug", unlockedAt: new Date(now.getTime() - 58 * MS_PER_DAY) },
      // 3F Garden
      { houseId: house.id, itemKey: "decor_lantern", isEquipped: true, placedRoom: "garden", placedSlot: "floor_left", unlockedAt: new Date(now.getTime() - 44 * MS_PER_DAY) },
      { houseId: house.id, itemKey: "decor_birdbath", isEquipped: true, placedRoom: "garden", placedSlot: "floor_front", unlockedAt: new Date(now.getTime() - 18 * MS_PER_DAY) },
      { houseId: house.id, itemKey: "decor_floatie", isEquipped: true, placedRoom: "garden", placedSlot: "pond", unlockedAt: new Date(now.getTime() - 36 * MS_PER_DAY) },
      { houseId: house.id, itemKey: "decor_windchime", isEquipped: true, placedRoom: "garden", placedSlot: "wall_left", unlockedAt: new Date(now.getTime() - 32 * MS_PER_DAY) },
      // 1F Courtyard
      { houseId: house.id, itemKey: "decor_plushie", isEquipped: true, placedRoom: "courtyard", placedSlot: "floor_lawn", unlockedAt: chapterStartDate },
      { houseId: house.id, itemKey: "decor_picnic_basket", isEquipped: true, placedRoom: "courtyard", placedSlot: "floor_porch", unlockedAt: new Date(now.getTime() - 16 * MS_PER_DAY) },
      { houseId: house.id, itemKey: "decor_picnic_blanket", isEquipped: true, placedRoom: "courtyard", placedSlot: "rug", unlockedAt: new Date(now.getTime() - 19 * MS_PER_DAY) },
      { houseId: house.id, itemKey: "decor_paper_lanterns", isEquipped: true, placedRoom: "courtyard", placedSlot: "wall_fence_left", unlockedAt: new Date(now.getTime() - 11 * MS_PER_DAY) },
      // 2F Kitchen
      { houseId: house.id, itemKey: "decor_herb_box", isEquipped: true, placedRoom: "kitchen", placedSlot: "floor_left", unlockedAt: new Date(now.getTime() - 21 * MS_PER_DAY) },
      { houseId: house.id, itemKey: "decor_tea_kettle", isEquipped: true, placedRoom: "kitchen", placedSlot: "floor_right", unlockedAt: new Date(now.getTime() - 24 * MS_PER_DAY) },
      // 3F Observatory (uses built-in observatory telescope instead of placing a duplicate decor_telescope)
      { houseId: house.id, itemKey: "decor_moon_lantern", isEquipped: true, placedRoom: "observatory", placedSlot: "wall_railing", unlockedAt: new Date(now.getTime() - 9 * MS_PER_DAY) },
      { houseId: house.id, itemKey: "decor_star_rug", isEquipped: true, placedRoom: "observatory", placedSlot: "rug", unlockedAt: new Date(now.getTime() - 7 * MS_PER_DAY) },
      { houseId: house.id, itemKey: "decor_corgi_cushion", isEquipped: true, placedRoom: "observatory", placedSlot: "floor_front", unlockedAt: new Date(now.getTime() - 14 * MS_PER_DAY) },
    ]);

    await unlockHouseMilestones(
      tx,
      house.id,
      [
        "egg_hatch",
        "stage_young",
        "stage_teen",
        "stage_adult",
        "day_30_souvenir",
        "day_60_souvenir",
        "halfway",
        "streak_7",
        "companion_adopted",
        "companion_grown",
        "favorite_treat",
        "first_feast",
        "all_pets",
      ],
      now,
    );

    // Pantry treats
    await tx.insert(pantryTreats).values([
      { houseId: house.id, treatType: "warm_milk", earnedBySlug: "partner", savedForSlug: "you", note: "Save this for Miso tonight!", createdAt: new Date(now.getTime() - 2 * 3_600_000) },
      { houseId: house.id, treatType: "dumpling", earnedBySlug: "you", createdAt: new Date(now.getTime() - 8 * 3_600_000) },
      { houseId: house.id, treatType: "biscuit", earnedBySlug: "partner", createdAt: new Date(now.getTime() - 12 * 3_600_000) },
      { houseId: house.id, treatType: "sweet_berry", earnedBySlug: "you", createdAt: new Date(now.getTime() - 20 * 3_600_000) },
      { houseId: house.id, treatType: "cake_slice", earnedBySlug: "partner", createdAt: new Date(now.getTime() - 26 * 3_600_000) },
    ]);

    // Hidden gift waiting in 2F Loft trunk
    await tx.insert(hiddenGifts).values({
      houseId: house.id,
      room: "loft",
      hotspotKey: "trunk",
      fromSlug: "partner",
      kind: "note",
      note: "Found your spare wool scarf in my bag — counting down the days until I give it back in person!",
      createdAt: new Date(now.getTime() - 5 * 3_600_000),
    });

    // Past prompt pairs (5 days) with matching cozy prompts + today ready to answer
    const pastPrompts: Array<{ promptText: string; you: string; partner: string }> = [
      {
        promptText: "What breakfast or morning drink would make today immediately better?",
        you: "Fresh sesame bagels straight out of the oven.",
        partner: "Iced coconut coffee from the corner stall.",
      },
      {
        promptText: "What was the coziest moment of your day?",
        you: "Watching rain hit the loft window with Miso.",
        partner: "Stargazing from the observatory rug.",
      },
      {
        promptText: "If we had a free afternoon together, how would you spend it?",
        you: "A quiet Sunday making dumplings from scratch.",
        partner: "Walking along the river right before sunset.",
      },
      {
        promptText: "What's a small thing that always makes you smile?",
        you: "Your sleepy laugh on late-night calls.",
        partner: "The tiny scarf you picked for Mochi.",
      },
      {
        promptText: "What's a cozy memory of us you replayed recently?",
        you: "Building our picnic blanket corner together.",
        partner: "Sharing our first full bowl across 12 hours!",
      },
    ];
    await tx.insert(promptEntries).values([
      ...pastPrompts.map(({ promptText, you: youAns, partner: partnerAns }, idx) => {
        const d = addDays(youCycle, -(idx + 1));
        return {
          houseId: house.id,
          cycleDate: d,
          promptText,
          answers: {
            you: { text: youAns, answeredAt: new Date(now.getTime() - (idx + 1) * MS_PER_DAY).toISOString() },
            partner: { text: partnerAns, answeredAt: new Date(now.getTime() - (idx + 1) * MS_PER_DAY + 3_600_000).toISOString() },
          },
        };
      }),
      {
        houseId: house.id,
        cycleDate: youCycle,
        promptText: promptForCycle(youCycle, "couple"),
        answers: {},
      },
    ]);

    await tx.insert(quests).values(buildQuestRows(youCycle).map((row) => ({ ...row, houseId: house.id })));

    // Rich memory feed
    await tx.insert(activities).values([
      {
        houseId: house.id,
        partnerId: partner.id,
        localCycleDate: addDays(youCycle, -1),
        type: "checkin",
        mood: "cozy",
        note: "Evening tea in Phnom Penh while checking on Miso upstairs.",
        expEarned: 20,
        starsEarned: 5,
        createdAt: new Date(now.getTime() - 10 * 3_600_000),
      },
      {
        houseId: house.id,
        partnerId: you.id,
        localCycleDate: addDays(youCycle, -1),
        type: "checkin",
        mood: "happy",
        note: "Crisp morning walk in Montreal, grabbed two warm bagels!",
        expEarned: 20,
        starsEarned: 5,
        createdAt: new Date(now.getTime() - 22 * 3_600_000),
      },
      {
        houseId: house.id,
        partnerId: partner.id,
        localCycleDate: addDays(youCycle, -2),
        type: "feast",
        mood: "thriving",
        note: "Milk & Biscuit Dippers: Warm mugs and crispy honey biscuits laid out on the lawn.",
        expEarned: 35,
        starsEarned: 15,
        createdAt: new Date(now.getTime() - 2 * MS_PER_DAY),
      },
      {
        houseId: house.id,
        partnerId: you.id,
        localCycleDate: addDays(youCycle, -3),
        type: "moment",
        mood: "loved",
        note: "Two-hour Sunday video call while rearranging the observatory rug!",
        expEarned: 50,
        starsEarned: 15,
        createdAt: new Date(now.getTime() - 3 * MS_PER_DAY),
      },
      {
        houseId: house.id,
        partnerId: partner.id,
        localCycleDate: addDays(youCycle, -4),
        type: "treat",
        mood: "thriving",
        note: "Discovered Miso's favorite treat: Warm Milk!",
        expEarned: 30,
        starsEarned: 15,
        createdAt: new Date(now.getTime() - 4 * MS_PER_DAY),
      },
    ]);

    console.log(`Seeded "${DEMO_HOUSE_NAME}" (${house.id}).`);
    console.log(`  Members: Alex (you, Montreal) & Lily (partner, Phnom Penh)`);
    console.log(`  Passcode for both: ${DEMO_PASSCODE}`);
    console.log(`  Pets: Mochi (Adult Duck), Miso (Grown Cat), Clover (Grown Bunny), Boba (Grown Frog), Biscuit (Grown Corgi)`);
    console.log(`  Decor placed across all 6 rooms, hidden gift waiting in 2F Loft trunk.`);
  });
}

seedDemo()
  .catch((error: unknown) => {
    console.error("Demo seed failed:", error);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
