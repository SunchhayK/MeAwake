import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ROOM_ITEM_CATALOG } from "@/db/catalog";
import { evaluatePairBowlDates, getLocalCycleDate } from "@/lib/game/streak";
import { ApiError } from "../errors";
import { resetAllRateLimits } from "../rate-limit";
import {
  parseAdoptPetBody,
  parseCreateChapterBody,
  parseCreateGiftBody,
  parseFindGiftBody,
  parseMemoriesQuery,
  parseSinceRev,
  parseTreatBody,
  parseVinylSong,
} from "../validation";

function expectStatus(fn: () => unknown, status: number, message?: RegExp) {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(status);
    if (message) expect((error as ApiError).message).toMatch(message);
    return;
  }
  throw new Error(`expected a ${status} ApiError`);
}

async function expectRejects(promise: Promise<unknown>, status: number, message?: RegExp) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error, `expected a ${status} ApiError`).toBeInstanceOf(ApiError);
  expect((error as ApiError).status).toBe(status);
  if (message) expect((error as ApiError).message).toMatch(message);
}

describe("expansion request parsers", () => {
  const petId = "7f2b1c8e-1111-4a4a-9c9c-000000000001";
  const treatId = "7f2b1c8e-1111-4a4a-9c9c-000000000002";
  const giftId = "7f2b1c8e-1111-4a4a-9c9c-000000000003";

  it("validates adoption pick and reveal payloads", () => {
    expect(
      parseAdoptPetBody({
        action: "pick",
        species: "cat",
        coat: "ginger",
        temperament: "sleepy",
      }),
    ).toEqual({
      action: "pick",
      species: "cat",
      coat: "ginger",
      temperament: "sleepy",
    });
    expect(parseAdoptPetBody({ action: "reveal", petName: "  Miso  " })).toEqual({
      action: "reveal",
      petName: "Miso",
    });
    expectStatus(() => parseAdoptPetBody({ action: "pick", species: "duck", coat: "butter", temperament: "bold" }), 400);
    expectStatus(() => parseAdoptPetBody({ action: "pick", species: "cat", coat: "neon", temperament: "bold" }), 400);
    expectStatus(() => parseAdoptPetBody({ action: "reveal", petName: "   " }), 400);
  });

  it("validates treat feed, save, feast, and feast_seen payloads", () => {
    expect(parseTreatBody({ action: "feed", petId })).toEqual({ action: "feed", petId, treatId: null });
    expect(parseTreatBody({ action: "feed", petId, treatId })).toEqual({ action: "feed", petId, treatId });
    expect(parseTreatBody({ action: "save", treatId, note: "For tonight" })).toEqual({
      action: "save",
      treatId,
      note: "For tonight",
    });
    expect(parseTreatBody({ action: "feast", treatId })).toEqual({ action: "feast", treatId });
    expect(parseTreatBody({ action: "feast_seen" })).toEqual({ action: "feast_seen" });
    expectStatus(() => parseTreatBody({ action: "feed", petId: "nope" }), 400);
    expectStatus(() => parseTreatBody({ action: "feast" }), 400);
  });

  it("validates hidden gift hide and find payloads", () => {
    expect(
      parseCreateGiftBody({
        room: "loft",
        hotspotKey: "trunk",
        kind: "note",
        note: "Peek under the blanket!",
      }),
    ).toEqual({
      room: "loft",
      hotspotKey: "trunk",
      kind: "note",
      note: "Peek under the blanket!",
      photoDataUrl: null,
      treatId: null,
    });
    expect(parseFindGiftBody({ giftId })).toEqual({ giftId });
    expectStatus(() => parseCreateGiftBody({ room: "attic", hotspotKey: "x", kind: "note", note: "hi" }), 400);
    expectStatus(() => parseCreateGiftBody({ room: "loft", hotspotKey: "../bad", kind: "note", note: "hi" }), 400);
    expectStatus(() => parseCreateGiftBody({ room: "loft", hotspotKey: "trunk", kind: "note" }), 400);
    expectStatus(() => parseCreateGiftBody({ room: "loft", hotspotKey: "trunk", kind: "treat" }), 400);
  });

  it("validates flexible chapter creation and vinyl songs", () => {
    const evergreen = parseCreateChapterBody({ chapterType: "open_ended", title: "Forever Cozy" });
    expect(evergreen.endDate).toBeNull();
    expect(evergreen.title).toBe("Forever Cozy");

    const timed = parseCreateChapterBody(
      { chapterType: "next_trip", title: "Kyoto", startDate: "2027-01-01", endDate: "2027-03-01" },
      "Asia/Phnom_Penh",
    );
    expect(timed.endDate).not.toBeNull();
    expectStatus(() => parseCreateChapterBody({ chapterType: "countdown", title: "Missing End" }), 400);

    expect(parseVinylSong({ title: "Tea Time", artist: "Lo-fi", url: "https://example.com/song" })).toEqual({
      title: "Tea Time",
      artist: "Lo-fi",
      url: "https://example.com/song",
    });
    expect(parseVinylSong(null)).toBeNull();
    expectStatus(() => parseVinylSong({ title: "Bad", url: "javascript:alert(1)" }), 400);
  });

  it("validates memories query and sinceRev parameter", () => {
    expect(parseMemoriesQuery(new URLSearchParams("filter=photos&limit=15"))).toEqual({
      filter: "photos",
      cursor: null,
      limit: 15,
    });
    const ts = "2026-12-20T12:00:00.000Z";
    const parsed = parseMemoriesQuery(new URLSearchParams(`filter=all&cursor=${ts}|${giftId}`));
    expect(parsed.cursor?.createdAt.toISOString()).toBe(ts);
    expect(parsed.cursor?.id).toBe(giftId);
    expectStatus(() => parseMemoriesQuery(new URLSearchParams("filter=pet")), 400);
    expectStatus(() => parseMemoriesQuery(new URLSearchParams("limit=999")), 400);

    expect(parseSinceRev(new URLSearchParams("sinceRev=12"))).toBe(12);
    expect(parseSinceRev(new URLSearchParams("sinceRev=abc"))).toBeNull();
    expect(parseSinceRev(new URLSearchParams(""))).toBeNull();
  });
});

describe("12-hour timezone date-label bowl matching", () => {
  it("matches Montreal 8 PM and Phnom Penh 8 PM on the same date label D", () => {
    const phnomPenh8pm = new Date("2026-12-27T13:00:00Z"); // 20:00 ICT (Dec 27)
    const montreal8pm = new Date("2026-12-28T01:00:00Z"); // 20:00 EST (Dec 27), already 08:00 Dec 28 ICT

    const phnomCycleAtFeed = getLocalCycleDate(phnomPenh8pm, "Asia/Phnom_Penh");
    const montrealCycleAtFeed = getLocalCycleDate(montreal8pm, "America/Toronto");
    expect(phnomCycleAtFeed).toBe("2026-12-27");
    expect(montrealCycleAtFeed).toBe("2026-12-27");

    const res = evaluatePairBowlDates({
      viewerCycle: montrealCycleAtFeed,
      partnerCycle: getLocalCycleDate(montreal8pm, "Asia/Phnom_Penh"),
      viewerFedCycles: [montrealCycleAtFeed],
      partnerFedCycles: [phnomCycleAtFeed],
      state: { currentStreak: 4, longestStreak: 4, lastStreakCycle: "2026-12-26", freezeTokens: 0 },
    });

    expect(res.bowl).toBe("full");
    expect(res.newlyCompletedCycles).toEqual(["2026-12-27"]);
    expect(res.state.currentStreak).toBe(5);
    expect(res.state.longestStreak).toBe(5);
    expect(res.state.lastStreakCycle).toBe("2026-12-27");
  });
});

describe("POST /api/auth/login rate limiting", () => {
  it("returns HTTP 429 with Retry-After after repeated failed attempts", async () => {
    resetAllRateLimits();
    const authMod = await import("@/lib/auth");
    const spy = vi.spyOn(authMod, "authenticatePartner").mockResolvedValue(null);
    const { POST } = await import("@/app/api/auth/login/route");

    try {
      let lastStatus = 0;
      let retryAfter: string | null = null;
      for (let i = 0; i < 8; i += 1) {
        const req = new Request("http://localhost/api/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.55" },
          body: JSON.stringify({ slug: "you", passcode: "wrong" }),
        });
        const res = await POST(req);
        lastStatus = res.status;
        retryAfter = res.headers.get("Retry-After");
      }
      expect(lastStatus).toBe(429);
      expect(Number(retryAfter)).toBeGreaterThan(0);

      const blocked = await POST(
        new Request("http://localhost/api/auth/login", {
          method: "POST",
          headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.55" },
          body: JSON.stringify({ slug: "you", passcode: "wrong" }),
        }),
      );
      expect(blocked.status).toBe(429);
    } finally {
      spy.mockRestore();
      resetAllRateLimits();
    }
  });
});

// ---------------------------------------------------------------------------
// Database integration suite: runs only against a dedicated *_test database.
//   TEST_DATABASE_URL=postgresql://.../meawake_test npx vitest run

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DATABASE_URL)("multi-tenant homestead lifecycle (database)", () => {
  let db: typeof import("@/db");
  let schema: typeof import("@/db/schema");
  let onboarding: typeof import("../onboarding");
  let room: typeof import("../room-state");
  let sql: typeof import("drizzle-orm").sql;
  let eq: typeof import("drizzle-orm").eq;
  let parseOnboardingBody: typeof import("../validation").parseOnboardingBody;
  let parseJoinInviteBody: typeof import("../validation").parseJoinInviteBody;

  const TINY_PNG =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

  beforeAll(async () => {
    const dbName = new URL(TEST_DATABASE_URL!).pathname.replace(/^\//, "");
    if (!dbName.endsWith("_test")) {
      throw new Error(`Refusing to run destructive tests against "${dbName}". Use a *_test database.`);
    }
    process.env.SESSION_SECRET ??= "test-secret-test-secret-test-secret-0123";
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    db = await import("@/db");
    await db.closeDb();
    schema = await import("@/db/schema");
    onboarding = await import("../onboarding");
    room = await import("../room-state");
    ({ sql, eq } = await import("drizzle-orm"));
    ({ parseOnboardingBody, parseJoinInviteBody } = await import("../validation"));
  });

  beforeEach(async () => {
    await db
      .getDb()
      .execute(
        sql`truncate table chapters, hidden_gifts, pantry_treats, house_milestones, house_items, prompt_entries, quests, activities, pets, house_members, houses restart identity cascade`,
      );
  });

  afterAll(async () => {
    await db?.closeDb();
  });

  async function createPairHouse(opts?: {
    houseName?: string;
    soloStart?: boolean;
    youTz?: string;
    partnerTz?: string;
    avatarKey?: string;
    partnerAvatarKey?: string;
  }) {
    const created = await onboarding.createOnboarding(
      parseOnboardingBody({
        name: "Alex",
        cityLabel: "Montreal",
        timezone: opts?.youTz ?? "America/Toronto",
        avatarKey: opts?.avatarKey ?? "beanie",
        passcode: "duck1234",
        partnerName: "Lily",
        partnerCityLabel: "Phnom Penh",
        houseName: opts?.houseName ?? "House One",
        relationshipType: "couple",
        chapterType: "open_ended",
        chapterTitle: "Our Chapter",
        tripStartDate: "2026-12-01",
        returnDate: null,
        soloStart: opts?.soloStart ?? false,
      }),
    );
    const joined = await onboarding.joinInvite(
      created.inviteToken,
      parseJoinInviteBody({
        name: "Lily",
        cityLabel: "Phnom Penh",
        timezone: opts?.partnerTz ?? "Asia/Phnom_Penh",
        avatarKey: opts?.partnerAvatarKey ?? "lily",
        passcode: "quack42",
      }),
    );
    return { houseId: created.houseId, you: created.partner, partner: joined.partner };
  }

  it("isolates two houses completely including photos and allows duplicate avatars", async () => {
    const houseA = await createPairHouse({
      houseName: "House A",
      avatarKey: "beret",
      partnerAvatarKey: "beret",
    });
    const houseB = await createPairHouse({
      houseName: "House B",
      avatarKey: "sprout",
      partnerAvatarKey: "sprout",
    });

    expect(houseA.houseId).not.toBe(houseB.houseId);
    const photoDrop = await room.logActivity(houseA.you.id, {
      type: "photo",
      awakeStatus: null,
      mood: "happy",
      note: "Secret House A snapshot",
      photoDataUrl: TINY_PNG,
    });
    const photoKey = photoDrop.state.recentActivities[0]?.photoKey;
    expect(photoKey).toMatch(/^\/api\/photos\/.+\.png$/);
    const filename = photoKey!.replace("/api/photos/", "");

    expect(await room.photoBelongsToMemberHouse(houseA.you, filename)).toBe(true);
    expect(await room.photoBelongsToMemberHouse(houseA.partner, filename)).toBe(true);
    expect(await room.photoBelongsToMemberHouse(houseB.you, filename)).toBe(false);

    const stateB = await room.buildRoomState(houseB.you.id);
    expect(stateB.recentActivities).toHaveLength(0);
    expect(stateB.roomItems).toHaveLength(ROOM_ITEM_CATALOG.length);

    const memB = await room.getMemories(houseB.you.id, { filter: "all", cursor: null, limit: 30 });
    expect(memB.activities).toHaveLength(0);

    await room.deleteHouseAccount(houseB.you.id);
    const stillA = await room.buildRoomState(houseA.you.id);
    expect(stillA.house.id).toBe(houseA.houseId);
  });

  it("supports solo start, housewarming unlock on first pair bowl, adoption pick->reveal, treats, feast, and gifts", async () => {
    const created = await onboarding.createOnboarding(
      parseOnboardingBody({
        name: "Alex",
        cityLabel: "Montreal",
        timezone: "America/Toronto",
        avatarKey: "beanie",
        passcode: "duck1234",
        partnerName: "Lily",
        houseName: "Solo House",
        chapterType: "open_ended",
        tripStartDate: "2026-12-01",
        returnDate: null,
        soloStart: true,
        petName: "Pip",
      }),
    );

    expect(created.state.couple.petStage).toBe("duckling");
    expect(created.state.house.soloStarted).toBe(true);
    const rev0 = created.state.house.revision;

    // Solo feed earns EXP/Stars but does NOT increment lifetimeFullBowls.
    const soloFeed = await room.logActivity(
      created.partner.id,
      { type: "checkin", awakeStatus: "awake", mood: "cozy", note: "Solo morning", photoDataUrl: null },
      new Date("2026-12-27T13:00:00Z"),
    );
    expect(soloFeed.state.house.lifetimeFullBowls).toBe(0);
    expect(soloFeed.state.house.revision).toBeGreaterThan(rev0);

    // Partner 2 joins in Phnom Penh and feeds on same date label "2026-12-27" 12 hours apart.
    const joined = await onboarding.joinInvite(
      created.inviteToken,
      parseJoinInviteBody({
        name: "Lily",
        cityLabel: "Phnom Penh",
        timezone: "Asia/Phnom_Penh",
        avatarKey: "lily",
        passcode: "quack42",
      }),
    );
    const pairFeed = await room.logActivity(
      joined.partner.id,
      { type: "checkin", awakeStatus: "awake", mood: "happy", note: "Evening feed", photoDataUrl: null },
      new Date("2026-12-27T13:00:00Z"),
    );
    expect(pairFeed.state.house.lifetimeFullBowls).toBe(1);
    expect(pairFeed.state.house.housewarmingUnlocked).toBe(true);
    expect(pairFeed.state.availableAdoptionCount).toBe(1);
    expect(pairFeed.state.pantryTreats.length).toBeGreaterThanOrEqual(1);

    // Adoption secret pick by partner -> hidden species from namer -> reveal by you.
    const picked = await room.adoptPet(joined.partner.id, {
      action: "pick",
      species: "cat",
      coat: "ginger",
      temperament: "sleepy",
    });
    expect(picked.state.house.pendingAdoption?.species).toBe("cat");
    const youView = await room.buildRoomState(created.partner.id);
    expect(youView.house.pendingAdoption?.species).toBeUndefined();
    expect(youView.house.pendingAdoption?.canReveal).toBe(true);

    await expectRejects(room.adoptPet(joined.partner.id, { action: "reveal", petName: "Nope" }), 403);
    const revealed = await room.adoptPet(created.partner.id, { action: "reveal", petName: "Miso" });
    const cat = revealed.state.pets.find((p) => p.species === "cat");
    expect(cat).toMatchObject({ name: "Miso", stage: "baby", room: "loft" });

    // Favorite treat discovery (+15 EXP, +10 Stars bonus!).
    const [milk] = await db
      .getDb()
      .insert(schema.pantryTreats)
      .values({ houseId: created.houseId, treatType: "warm_milk", earnedBySlug: "you" })
      .returning();
    const fedFav = await room.handleTreatAction(created.partner.id, {
      action: "feed",
      petId: cat!.id,
      treatId: milk!.id,
    });
    expect(fedFav.feedback.favoriteDiscovered).toBe(true);

    // Co-op feast (+35 EXP, +15 Stars!).
    const [treatA, treatB] = await db
      .getDb()
      .insert(schema.pantryTreats)
      .values([
        { houseId: created.houseId, treatType: "warm_milk", earnedBySlug: "you" },
        { houseId: created.houseId, treatType: "biscuit", earnedBySlug: "partner" },
      ])
      .returning();
    await room.handleTreatAction(created.partner.id, { action: "feast", treatId: treatA!.id });
    const feastDone = await room.handleTreatAction(joined.partner.id, { action: "feast", treatId: treatB!.id });
    expect(feastDone.feedback.expEarned).toBeGreaterThanOrEqual(35);
    expect(feastDone.feedback.starsEarned).toBeGreaterThanOrEqual(15);
    expect(feastDone.state.house.feastTray?.completedRecipe).toBe("milk_and_biscuit_dippers");

    // Hidden gift hide -> redacted for recipient -> found (+10 EXP, +5 Stars!).
    const hidden = await room.hideGift(joined.partner.id, {
      room: "loft",
      hotspotKey: "trunk",
      kind: "note",
      note: "Secret scarf note!",
      photoDataUrl: null,
      treatId: null,
    });
    const recipientView = await room.buildRoomState(created.partner.id);
    const pendingGift = recipientView.hiddenGifts.find((g) => g.id === hidden.gift.id);
    expect(pendingGift?.isForViewer).toBe(true);
    expect(pendingGift?.note).toBeUndefined();

    const found = await room.findGift(created.partner.id, hidden.gift.id);
    expect(found.gift.note).toBe("Secret scarf note!");
    expect(found.feedback.expEarned).toBe(10);
    expect(found.feedback.starsEarned).toBe(5);

    // Head pats never evict real memories.
    for (let i = 0; i < 35; i += 1) {
      await room.logActivity(created.partner.id, {
        type: "pet",
        awakeStatus: null,
        mood: null,
        note: null,
        photoDataUrl: null,
      });
    }
    const afterPats = await room.buildRoomState(created.partner.id);
    expect(afterPats.recentActivities.some((a) => a.type === "checkin")).toBe(true);
    expect(afterPats.recentActivities.every((a) => a.type !== "pet")).toBe(true);

    // Revision polling check.
    const latestRev = await room.getHouseRevision(created.houseId);
    expect(latestRev).toBe(afterPats.house.revision);

    // Companion grows from baby -> grown at 20 full bowls.
    await db
      .getDb()
      .update(schema.pets)
      .set({ fullBowlsWithPet: 19 })
      .where(eq(schema.pets.id, cat!.id));
    await room.logActivity(
      created.partner.id,
      { type: "checkin", awakeStatus: "awake", mood: "cozy", note: "Day 20 morning", photoDataUrl: null },
      new Date("2026-12-28T13:00:00Z"),
    );
    const grownCheck = await room.logActivity(
      joined.partner.id,
      { type: "checkin", awakeStatus: "awake", mood: "happy", note: "Day 20 evening", photoDataUrl: null },
      new Date("2026-12-28T13:00:00Z"),
    );
    expect(grownCheck.state.pets.find((p) => p.id === cat!.id)?.stage).toBe("grown");
  });
});
