import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ROOM_ITEM_CATALOG } from "@/db/catalog";
import { evaluatePairBowlDates, getLocalCycleDate } from "@/lib/game/streak";
import { ApiError } from "../errors";
import { resetAllRateLimits } from "../rate-limit";
import {
  parseAdoptPetBody,
  parseCreateChapterBody,
  parseCreateGiftBody,
  parseDeleteAccountBody,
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
    expect(parseTreatBody({ action: "feast", dismiss: true })).toEqual({ action: "feast", dismiss: true });
    expect(parseTreatBody({ action: "feast_seen" })).toEqual({ action: "feast_seen" });
    expect(parseTreatBody({ action: "feast_dismiss" })).toEqual({ action: "feast_dismiss" });
    expect(parseDeleteAccountBody({ passcode: "secret" })).toEqual({ passcode: "secret" });
    expect(parseDeleteAccountBody({ passcode: "secret", action: "leave" })).toEqual({
      passcode: "secret",
      action: "leave",
    });
    expect(parseDeleteAccountBody({})).toEqual({ passcode: "" });
    expectStatus(() => parseDeleteAccountBody({ passcode: "secret", action: "wipe" }), 400);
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

  it("P0 #2: locks the account bucket even when X-Forwarded-For rotates on every attempt", async () => {
    resetAllRateLimits();
    const prevTrust = process.env.TRUST_PROXY;
    process.env.TRUST_PROXY = "1";
    const authMod = await import("@/lib/auth");
    const spy = vi.spyOn(authMod, "authenticatePartner").mockResolvedValue(null);
    const { POST } = await import("@/app/api/auth/login/route");
    const houseId = "11111111-2222-4333-8444-555555555555";

    try {
      let lastStatus = 0;
      for (let i = 0; i < 8; i += 1) {
        const req = new Request("http://localhost/api/auth/login", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": `198.51.100.${i + 1}`,
          },
          body: JSON.stringify({ houseId, slug: "you", passcode: "wrong" }),
        });
        const res = await POST(req);
        lastStatus = res.status;
      }
      expect(lastStatus).toBe(429);

      // Even a brand-new IP and uppercase UUID still hit the account bucket!
      const stillBlocked = await POST(
        new Request("http://localhost/api/auth/login", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": "203.0.113.200",
          },
          body: JSON.stringify({ houseId: houseId.toUpperCase(), slug: "you", passcode: "wrong" }),
        }),
      );
      expect(stillBlocked.status).toBe(429);
    } finally {
      if (prevTrust === undefined) delete process.env.TRUST_PROXY;
      else process.env.TRUST_PROXY = prevTrust;
      spy.mockRestore();
      resetAllRateLimits();
    }
  });
});

describe("POST /api/onboarding/create rate limiting", () => {
  it("P0 #1: allows 5 creates per 15 min per IP and returns 429 on the 6th", async () => {
    resetAllRateLimits();
    const onboardingMod = await import("../onboarding");
    const authMod = await import("@/lib/auth");
    const createSpy = vi.spyOn(onboardingMod, "createOnboarding").mockResolvedValue({
      partner: { id: "m1", houseId: "h1", slug: "you" } as never,
      houseId: "h1",
      inviteToken: "tok_abcdefghijklmnopqrstuv",
      joinPath: "/join/tok_abcdefghijklmnopqrstuv",
      state: {} as never,
    });
    const sessionSpy = vi.spyOn(authMod, "startSession").mockResolvedValue(undefined);
    const { POST } = await import("@/app/api/onboarding/create/route");
    const payload = {
      name: "Alex",
      cityLabel: "Tokyo",
      timezone: "Asia/Tokyo",
      avatarKey: "beanie",
      passcode: "duck1234",
      partnerName: "Sam",
      chapterType: "open_ended",
      tripStartDate: "2026-12-10",
      returnDate: null,
    };

    try {
      for (let i = 0; i < 5; i += 1) {
        const res = await POST(
          new Request("http://localhost/api/onboarding/create", {
            method: "POST",
            headers: { "content-type": "application/json", "x-real-ip": "198.51.100.42" },
            body: JSON.stringify(payload),
          }),
        );
        expect(res.status).toBe(201);
      }

      const sixth = await POST(
        new Request("http://localhost/api/onboarding/create", {
          method: "POST",
          headers: { "content-type": "application/json", "x-real-ip": "198.51.100.42" },
          body: JSON.stringify(payload),
        }),
      );
      expect(sixth.status).toBe(429);
      expect(Number(sixth.headers.get("Retry-After"))).toBeGreaterThan(0);
    } finally {
      createSpy.mockRestore();
      sessionSpy.mockRestore();
      resetAllRateLimits();
    }
  });

  it("R2 Must-Fix #2: rotating X-Real-IP cannot bypass onboarding create, login IP, or DELETE /api/account limits", async () => {
    resetAllRateLimits();
    const prevTrust = process.env.TRUST_PROXY;
    delete process.env.TRUST_PROXY;

    const onboardingMod = await import("../onboarding");
    const authMod = await import("@/lib/auth");
    const roomMod = await import("../room-state");
    const createSpy = vi.spyOn(onboardingMod, "createOnboarding").mockResolvedValue({
      partner: { id: "m1", houseId: "h1", slug: "you" } as never,
      houseId: "h1",
      inviteToken: "tok_abcdefghijklmnopqrstuv",
      joinPath: "/join/tok_abcdefghijklmnopqrstuv",
      state: {} as never,
    });
    const sessionSpy = vi.spyOn(authMod, "startSession").mockResolvedValue(undefined);
    const endSessionSpy = vi.spyOn(authMod, "endSession").mockResolvedValue(undefined);
    const loginSpy = vi.spyOn(authMod, "authenticatePartner").mockResolvedValue(null);
    const currentSpy = vi.spyOn(authMod, "getCurrentPartner").mockResolvedValue({
      id: "member-1",
      houseId: "11111111-2222-4333-8444-555555555599",
      slug: "you",
    } as never);
    const deleteSpy = vi
      .spyOn(roomMod, "deleteHouseAccount")
      .mockRejectedValue(new ApiError(403, "Incorrect secret word."));

    const { POST: createHouse } = await import("@/app/api/onboarding/create/route");
    const { POST: login } = await import("@/app/api/auth/login/route");
    const { DELETE: deleteAccount } = await import("@/app/api/account/route");

    const createPayload = {
      name: "Alex",
      cityLabel: "Tokyo",
      timezone: "Asia/Tokyo",
      avatarKey: "beanie",
      passcode: "duck1234",
      partnerName: "Sam",
      chapterType: "open_ended",
      tripStartDate: "2026-12-10",
      returnDate: null,
    };

    try {
      // 1) Rotating X-Real-IP cannot bypass POST /api/onboarding/create (5 allowed, 6th -> 429).
      for (let i = 0; i < 5; i += 1) {
        const res = await createHouse(
          new Request("http://localhost/api/onboarding/create", {
            method: "POST",
            headers: { "content-type": "application/json", "x-real-ip": `198.51.100.${i + 1}` },
            body: JSON.stringify(createPayload),
          }),
        );
        expect(res.status).toBe(201);
      }
      const sixthCreate = await createHouse(
        new Request("http://localhost/api/onboarding/create", {
          method: "POST",
          headers: { "content-type": "application/json", "x-real-ip": "203.0.113.250" },
          body: JSON.stringify(createPayload),
        }),
      );
      expect(sixthCreate.status).toBe(429);
      expect(Number(sixthCreate.headers.get("Retry-After"))).toBeGreaterThan(0);

      // 2) Rotating X-Real-IP cannot bypass POST /api/auth/login IP limit (20 attempts across 3 houses).
      const houseIds = [
        "11111111-2222-4333-8444-555555555501",
        "11111111-2222-4333-8444-555555555502",
        "11111111-2222-4333-8444-555555555503",
      ];
      let lastLoginStatus = 0;
      let loginRetryAfter: string | null = null;
      for (let i = 0; i < 20; i += 1) {
        const res = await login(
          new Request("http://localhost/api/auth/login", {
            method: "POST",
            headers: { "content-type": "application/json", "x-real-ip": `198.51.100.${i + 10}` },
            body: JSON.stringify({ houseId: houseIds[i % houseIds.length], slug: "you", passcode: "wrong" }),
          }),
        );
        lastLoginStatus = res.status;
        loginRetryAfter = res.headers.get("Retry-After");
      }
      expect(lastLoginStatus).toBe(429);
      expect(Number(loginRetryAfter)).toBeGreaterThan(0);

      // 3) DELETE /api/account locks out after 8 wrong passcodes with Retry-After, and clears on success.
      let lastDeleteStatus = 0;
      let deleteRetryAfter: string | null = null;
      for (let i = 0; i < 8; i += 1) {
        const res = await deleteAccount(
          new Request("http://localhost/api/account", {
            method: "DELETE",
            headers: { "content-type": "application/json", "x-real-ip": `203.0.113.${i + 1}` },
            body: JSON.stringify({ passcode: "wrong", action: "delete" }),
          }),
        );
        lastDeleteStatus = res.status;
        deleteRetryAfter = res.headers.get("Retry-After");
      }
      expect(lastDeleteStatus).toBe(429);
      expect(Number(deleteRetryAfter)).toBeGreaterThan(0);

      // Confirm clearRateLimit on success path works.
      resetAllRateLimits();
      deleteSpy.mockRejectedValueOnce(new ApiError(403, "Incorrect secret word."));
      const firstFail = await deleteAccount(
        new Request("http://localhost/api/account", {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ passcode: "wrong", action: "delete" }),
        }),
      );
      expect(firstFail.status).toBe(403);
      deleteSpy.mockResolvedValueOnce({ action: "delete", deletedHouseId: "h1" });
      const okDelete = await deleteAccount(
        new Request("http://localhost/api/account", {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ passcode: "right", action: "delete" }),
        }),
      );
      expect(okDelete.status).toBe(200);
      expect(endSessionSpy).toHaveBeenCalledTimes(1);
    } finally {
      if (prevTrust === undefined) delete process.env.TRUST_PROXY;
      else process.env.TRUST_PROXY = prevTrust;
      createSpy.mockRestore();
      sessionSpy.mockRestore();
      endSessionSpy.mockRestore();
      loginSpy.mockRestore();
      currentSpy.mockRestore();
      deleteSpy.mockRestore();
      resetAllRateLimits();
    }
  });
});

describe("syncToken computation & catalog completeness", () => {
  it("P0 #4: computeSyncToken changes across revision, daily rollover, and 15-min bucket", async () => {
    const { computeSyncToken } = await import("../room-state");
    const pair = {
      you: { timezone: "America/Toronto" },
      partner: { timezone: "Asia/Phnom_Penh" },
    };
    const t0 = new Date("2026-12-27T08:59:00Z"); // 03:59 EST, 15:59 ICT
    const tBucket = new Date("2026-12-27T09:01:00Z"); // next 15-min bucket + past 4 AM EST rollover!
    const tNextDay = new Date("2026-12-27T21:01:00Z"); // past 4 AM ICT rollover!

    const tok0 = computeSyncToken({ revision: 1 }, pair, t0);
    const tokRev = computeSyncToken({ revision: 2 }, pair, t0);
    const tokRoll = computeSyncToken({ revision: 1 }, pair, tBucket);
    const tokNext = computeSyncToken({ revision: 1 }, pair, tNextDay);

    expect(tok0).not.toBe(tokRev);
    expect(tok0).not.toBe(tokRoll);
    expect(tokRoll).not.toBe(tokNext);
    expect(tok0).toContain("1:2026-12-26:2026-12-27:");
    expect(tokRoll).toContain("1:2026-12-27:2026-12-27:");
    expect(tokNext).toContain("1:2026-12-27:2026-12-28:");
  });

  it("includes souvenir_year_keepsake and has no Montreal display labels in catalog", () => {
    expect(ROOM_ITEM_CATALOG.some((item) => item.itemKey === "souvenir_year_keepsake")).toBe(true);
    for (const item of ROOM_ITEM_CATALOG) {
      expect(item.name).not.toMatch(/montreal/i);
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
  let and: typeof import("drizzle-orm").and;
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
    ({ sql, eq, and } = await import("drizzle-orm"));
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

    await room.deleteHouseAccount(houseB.you.id, { passcode: "duck1234", action: "delete" });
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

    // Adoption secret pick by partner -> Meet-Before-Name exposes species/coat/temperament when canReveal === true.
    const picked = await room.adoptPet(joined.partner.id, {
      action: "pick",
      species: "cat",
      coat: "ginger",
      temperament: "sleepy",
    });
    expect(picked.state.house.pendingAdoption?.species).toBe("cat");
    const youView = await room.buildRoomState(created.partner.id);
    expect(youView.house.pendingAdoption?.species).toBe("cat");
    expect(youView.house.pendingAdoption?.coat).toBe("ginger");
    expect(youView.house.pendingAdoption?.temperament).toBe("sleepy");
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

  it("P0 #1: allows ?house=<id> lookup with 6+ houses while hiding list and stripping city/awakeStatus", async () => {
    const { GET } = await import("@/app/api/auth/houses/route");
    const createdIds: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const h = await createPairHouse({ houseName: `Homestead ${i + 1}` });
      createdIds.push(h.houseId);
    }

    const listRes = await GET(new Request("http://localhost/api/auth/houses"));
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      hidden: boolean;
      restricted: boolean;
      houses: unknown[];
    };
    expect(listJson.hidden).toBe(true);
    expect(listJson.houses).toEqual([]);

    const targetId = createdIds[5]!;
    const singleRes = await GET(new Request(`http://localhost/api/auth/houses?house=${targetId}`));
    expect(singleRes.status).toBe(200);
    const singleJson = (await singleRes.json()) as {
      hidden: boolean;
      house: {
        id: string;
        houseName: string;
        petLevel: number;
        petStage: string;
        petName: string | null;
        currentStreak: number;
        members: Array<Record<string, unknown>>;
      };
    };
    expect(singleJson.hidden).toBe(false);
    expect(singleJson.house.id).toBe(targetId);
    expect(singleJson.house.houseName).toBe("Homestead 6");
    expect(typeof singleJson.house.petLevel).toBe("number");
    expect(singleJson.house.petStage).toBe("egg");
    expect(singleJson.house.currentStreak).toBe(0);
    for (const member of singleJson.house.members) {
      expect(member.cityLabel).toBeUndefined();
      expect(member.awakeStatus).toBeUndefined();
      expect(member.timezone).toBeUndefined();
      expect(Object.keys(member).sort()).toEqual(["avatarKey", "name", "slug"]);
    }
  });

  it("P0 #3: protects deletion with passcode and creator check, allows partner leave while preserving history", async () => {
    const pair = await createPairHouse({ houseName: "Shared Home", soloStart: true });
    await room.logActivity(pair.partner.id, {
      type: "photo",
      awakeStatus: null,
      mood: "happy",
      note: "Partner photo kept on leave",
      photoDataUrl: TINY_PNG,
    });

    await expectRejects(
      room.deleteHouseAccount(pair.you.id, { passcode: "" }),
      403,
      /Incorrect secret word/,
    );
    await expectRejects(
      room.deleteHouseAccount(pair.partner.id, { passcode: "wrongpass" }),
      403,
      /Incorrect secret word/,
    );
    await expectRejects(
      room.deleteHouseAccount(pair.partner.id, { passcode: "quack42", action: "delete" }),
      403,
      /Only the creator/,
    );
    await expectRejects(
      room.deleteHouseAccount(pair.you.id, { passcode: "duck1234", action: "leave" }),
      400,
    );

    const left = await room.deleteHouseAccount(pair.partner.id, {
      passcode: "quack42",
      action: "leave",
    });
    expect(left).toEqual({ action: "leave", leftHouseId: pair.houseId });

    const afterLeave = await room.buildRoomState(pair.you.id);
    expect(afterLeave.house.id).toBe(pair.houseId);
    expect(afterLeave.pets).toHaveLength(1);
    expect(afterLeave.pendingInvite?.token).toBeTruthy();
    expect(afterLeave.partners.partner.joined).toBe(false);
    expect(afterLeave.recentActivities.some((a) => a.note === "Partner photo kept on leave")).toBe(true);

    // Creator can now delete with valid passcode.
    const deleted = await room.deleteHouseAccount(pair.you.id, {
      passcode: "duck1234",
      action: "delete",
    });
    expect(deleted).toEqual({ action: "delete", deletedHouseId: pair.houseId });
  });

  it("P0 #5: applies feast recipe bonus and lets a completed tray be replaced or dismissed", async () => {
    const pair = await createPairHouse({ soloStart: true });
    const [cake1, cake2, milk, biscuit] = await db
      .getDb()
      .insert(schema.pantryTreats)
      .values([
        { houseId: pair.houseId, treatType: "cake_slice", earnedBySlug: "you" },
        { houseId: pair.houseId, treatType: "cake_slice", earnedBySlug: "partner" },
        { houseId: pair.houseId, treatType: "warm_milk", earnedBySlug: "you" },
        { houseId: pair.houseId, treatType: "biscuit", earnedBySlug: "partner" },
      ])
      .returning();

    await room.handleTreatAction(pair.you.id, { action: "feast", treatId: cake1!.id });
    const cakeFeast = await room.handleTreatAction(pair.partner.id, {
      action: "feast",
      treatId: cake2!.id,
    });
    // double_celebration_cake: base (35 EXP, 15 Stars) + recipe bonus (45 EXP, 16 Stars) = 80 EXP, 31 Stars
    expect(cakeFeast.feedback.expEarned).toBeGreaterThanOrEqual(80);
    expect(cakeFeast.feedback.starsEarned).toBeGreaterThanOrEqual(31);
    expect(cakeFeast.state.house.feastTray?.completedAt).toBeTruthy();

    // Finisher immediately starts a second feast without jamming!
    const restart = await room.handleTreatAction(pair.partner.id, {
      action: "feast",
      treatId: biscuit!.id,
    });
    expect(restart.state.house.feastTray?.completedAt).toBeUndefined();
    expect(restart.state.house.feastTray?.treatA).toBe("biscuit");

    const secondDone = await room.handleTreatAction(pair.you.id, {
      action: "feast",
      treatId: milk!.id,
    });
    expect(secondDone.state.house.feastTray?.completedRecipe).toBe("milk_and_biscuit_dippers");

    const dismissed = await room.handleTreatAction(pair.you.id, { action: "feast_dismiss" });
    expect(dismissed.state.house.feastTray).toBeNull();
  });

  it("P0 #6 & P0 #7: credits found gifts to sender and keeps real notes above treat system text", async () => {
    const pair = await createPairHouse({ soloStart: true });
    await room.logActivity(
      pair.partner.id,
      { type: "checkin", awakeStatus: "awake", mood: "cozy", note: "Miss you from Phnom Penh!", photoDataUrl: null },
      new Date("2026-12-27T10:00:00Z"),
    );

    const starterId = (await room.buildRoomState(pair.you.id)).pets[0]!.id;
    await room.handleTreatAction(
      pair.partner.id,
      { action: "feed", petId: starterId, treatId: null },
      new Date("2026-12-27T11:00:00Z"),
    );

    const youState = await room.buildRoomState(pair.you.id, new Date("2026-12-27T11:05:00Z"));
    expect(youState.latestPartnerNote?.note).toBe("Miss you from Phnom Penh!");

    // Partner hides a photo gift; creator finds it -> credited to partner (sender) + visible in photos filter!
    const hidden = await room.hideGift(
      pair.partner.id,
      {
        room: "loft",
        hotspotKey: "trunk",
        kind: "photo",
        note: "Found this photo for you",
        photoDataUrl: TINY_PNG,
        treatId: null,
      },
      new Date("2026-12-27T12:00:00Z"),
    );
    const found = await room.findGift(pair.you.id, hidden.gift.id, new Date("2026-12-27T12:10:00Z"));
    const giftActivity = found.state.recentActivities.find((a) => a.type === "gift");
    expect(giftActivity?.partnerSlug).toBe("partner");
    expect(giftActivity?.note).toContain("found by Alex");

    const photosPage = await room.getMemories(pair.you.id, { filter: "photos", cursor: null, limit: 30 });
    expect(photosPage.activities.some((a) => a.type === "gift" && a.photoKey)).toBe(true);
  });

  it("P0 #9: round-trips Asia/Tokyo and Asia/Phnom_Penh dates without day-early UTC shift", async () => {
    for (const tz of ["Asia/Tokyo", "Asia/Phnom_Penh"] as const) {
      const created = await onboarding.createOnboarding(
        parseOnboardingBody({
          name: "Ken",
          cityLabel: tz === "Asia/Tokyo" ? "Tokyo" : "Phnom Penh",
          timezone: tz,
          avatarKey: "beanie",
          passcode: "duck1234",
          partnerName: "May",
          chapterType: "countdown",
          tripStartDate: "2026-12-10",
          returnDate: "2027-06-10",
        }),
      );
      expect(created.state.house.houseTimezone).toBe(tz);
      expect(created.state.house.chapterStartDay).toBe("2026-12-10");
      expect(created.state.house.chapterEndDay).toBe("2027-06-10");
    }
  });

  it("P1s: saved-treat guard, gift 3/day cap & hotspot dedup, non-colliding shelf slots, and flashback title", async () => {
    const pair = await createPairHouse({ soloStart: true });
    const now = new Date("2026-12-27T12:00:00Z");

    // Saved-treat guard
    const [treat] = await db
      .getDb()
      .insert(schema.pantryTreats)
      .values({ houseId: pair.houseId, treatType: "warm_milk", earnedBySlug: "you" })
      .returning();
    await room.handleTreatAction(pair.you.id, { action: "save", treatId: treat!.id, note: "For Lily" }, now);
    const starterId = (await room.buildRoomState(pair.you.id, now)).pets[0]!.id;
    await expectRejects(
      room.handleTreatAction(pair.you.id, { action: "feed", petId: starterId, treatId: treat!.id }, now),
      400,
      /saved that treat/i,
    );
    await expectRejects(
      room.handleTreatAction(pair.you.id, { action: "feast", treatId: treat!.id }, now),
      400,
      /saved that treat/i,
    );

    // Gift hotspot dedup & 3/day cap
    await room.hideGift(
      pair.you.id,
      { room: "loft", hotspotKey: "trunk", kind: "note", note: "1", photoDataUrl: null, treatId: null },
      now,
    );
    await expectRejects(
      room.hideGift(
        pair.you.id,
        { room: "loft", hotspotKey: "trunk", kind: "note", note: "dup", photoDataUrl: null, treatId: null },
        now,
      ),
      409,
      /already tucked/,
    );
    await room.hideGift(
      pair.you.id,
      { room: "garden", hotspotKey: "bench", kind: "note", note: "2", photoDataUrl: null, treatId: null },
      now,
    );
    await room.hideGift(
      pair.you.id,
      { room: "living", hotspotKey: "shelf", kind: "note", note: "3", photoDataUrl: null, treatId: null },
      now,
    );
    await expectRejects(
      room.hideGift(
        pair.you.id,
        { room: "kitchen", hotspotKey: "jar", kind: "note", note: "4", photoDataUrl: null, treatId: null },
        now,
      ),
      409,
      /already tucked 3 surprises/,
    );

    // Non-colliding souvenir shelf slots at day 370 (all 7 evergreen souvenirs unlocked!)
    const day370 = new Date(new Date("2026-12-01T05:00:00Z").getTime() + 370 * 24 * 60 * 60 * 1000);
    const farState = await room.buildRoomState(pair.you.id, day370);
    const placedShelves = farState.roomItems
      .filter((i) => i.category === "souvenir" && i.unlocked && i.isEquipped && i.placedSlot)
      .map((i) => i.placedSlot!);
    expect(placedShelves.length).toBeLessThanOrEqual(4);
    expect(new Set(placedShelves).size).toBe(placedShelves.length);
    const yearKeepsake = farState.roomItems.find((i) => i.itemKey === "souvenir_year_keepsake");
    expect(yearKeepsake?.unlocked).toBe(true);
    expect(yearKeepsake?.isEquipped).toBe(false);

    // Friendly Cat flashback title
    await db.getDb().insert(schema.promptEntries).values({
      houseId: pair.houseId,
      cycleDate: "2026-12-23",
      promptText: "Favorite snack?",
      answers: { you: { text: "Dumplings", answeredAt: "2026-12-23T12:00:00.000Z" } },
    });
    const fb = await room.catMemoryFlashback(db.getDb(), pair.houseId, "you", "2026-12-27");
    expect(fb?.title).toBe("Memory from Dec 23");

    // Unfound gifts are never truncated at 40.
    const bulkGifts = Array.from({ length: 42 }, (_, idx) => ({
      houseId: pair.houseId,
      room: "courtyard" as const,
      hotspotKey: `spot_${idx}`,
      fromSlug: "partner" as const,
      kind: "note" as const,
      note: `Bulk ${idx}`,
      createdAt: now,
    }));
    await db.getDb().insert(schema.hiddenGifts).values(bulkGifts);
    const bulkState = await room.buildRoomState(pair.you.id, now);
    expect(bulkState.hiddenGifts.filter((g) => g.foundAt === null).length).toBeGreaterThanOrEqual(45);

    // Chapter-scoped stats on startNextChapter.
    await db.getDb().insert(schema.activities).values([
      {
        houseId: pair.houseId,
        partnerId: pair.you.id,
        localCycleDate: "2026-11-01",
        type: "photo",
        photoKey: "/api/photos/00000000-0000-4000-8000-000000000001.png",
        createdAt: new Date("2026-11-01T12:00:00Z"), // before chapterStartDate (2026-12-01)
      },
      {
        houseId: pair.houseId,
        partnerId: pair.you.id,
        localCycleDate: "2026-12-15",
        type: "photo",
        photoKey: "/api/photos/00000000-0000-4000-8000-000000000002.png",
        createdAt: new Date("2026-12-15T12:00:00Z"),
      },
      {
        houseId: pair.houseId,
        partnerId: pair.partner.id,
        localCycleDate: "2026-12-15",
        type: "checkin",
        createdAt: new Date("2026-12-15T14:00:00Z"),
      },
    ]);
    await db
      .getDb()
      .update(schema.houses)
      .set({ lifetimeFullBowls: 99 })
      .where(eq(schema.houses.id, pair.houseId));
    const archived = await room.startNextChapter(
      pair.you.id,
      {
        chapterType: "open_ended",
        title: "Chapter Two",
        startDate: new Date("2026-12-27T12:00:00Z"),
        endDate: null,
      },
      now,
    );
    expect(archived.chapter.summary.photoCount).toBe(1);
    expect(archived.chapter.summary.fullBowls).toBe(1);

    // 2-pet-per-room cap on adoption reveal overflows Bunny out of living.
    await db.getDb().insert(schema.pets).values({
      houseId: pair.houseId,
      species: "cat",
      coat: "ginger",
      temperament: "sleepy",
      name: "Miso",
      stage: "baby",
      level: 1,
      exp: 0,
      room: "living",
      isStarter: false,
      eggWarmedBy: [],
      stageSeenBy: [],
      fullBowlsWithPet: 0,
    });
    await room.adoptPet(pair.partner.id, {
      action: "pick",
      species: "bunny",
      coat: "buttercream",
      temperament: "shy",
    });
    const adoptedBunny = await room.adoptPet(pair.you.id, { action: "reveal", petName: "Clover" });
    const bunny = adoptedBunny.state.pets.find((p) => p.species === "bunny");
    expect(bunny?.room).not.toBe("living");
  });

  it("P0 #4: GET /api/room skips only on matching composite syncToken, never plain integer sinceRev", async () => {
    const pair = await createPairHouse({ soloStart: true });
    const authMod = await import("@/lib/auth");
    const spy = vi.spyOn(authMod, "getCurrentPartner").mockResolvedValue(pair.you);
    const { GET } = await import("@/app/api/room/route");

    try {
      const initial = await GET(new Request("http://localhost/api/room"));
      expect(initial.status).toBe(200);
      const initialJson = (await initial.json()) as {
        house: { revision: number; syncToken: string };
      };
      expect(initialJson.house.syncToken).toContain(":");

      // Plain integer sinceRev NEVER skips rollover.
      const plain = await GET(
        new Request(`http://localhost/api/room?sinceRev=${initialJson.house.revision}`),
      );
      const plainJson = (await plain.json()) as { unchanged?: boolean; house?: { revision: number } };
      expect(plainJson.unchanged).toBeUndefined();
      expect(plainJson.house?.revision).toBe(initialJson.house.revision);

      // Composite sinceToken returns unchanged: true.
      const tokenRes = await GET(
        new Request(
          `http://localhost/api/room?sinceToken=${encodeURIComponent(initialJson.house.syncToken)}`,
        ),
      );
      const tokenJson = (await tokenRes.json()) as { unchanged?: boolean; syncToken?: string };
      expect(tokenJson.unchanged).toBe(true);
      expect(tokenJson.syncToken).toBe(initialJson.house.syncToken);
    } finally {
      spy.mockRestore();
    }
  });

  it("R2 Must-Fix #1: partner chapter dates use house creator timezone and creator tz change preserves calendar days", async () => {
    const created = await onboarding.createOnboarding(
      parseOnboardingBody({
        name: "Alex",
        cityLabel: "Toronto",
        timezone: "America/Toronto",
        avatarKey: "beanie",
        passcode: "duck1234",
        partnerName: "Lily",
        partnerCityLabel: "Phnom Penh",
        houseName: "Cross-TZ Home",
        chapterType: "countdown",
        chapterTitle: "Initial Countdown",
        tripStartDate: "2026-12-01",
        returnDate: "2027-06-01",
      }),
    );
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

    const authMod = await import("@/lib/auth");
    const spy = vi.spyOn(authMod, "getCurrentPartner");
    const { PATCH } = await import("@/app/api/settings/route");
    const { POST } = await import("@/app/api/chapters/route");

    try {
      // (a) Partner in Asia/Phnom_Penh sets returnDate: "2027-03-20" -> stays "2027-03-20".
      spy.mockResolvedValue(joined.partner);
      const patchRes = await PATCH(
        new Request("http://localhost/api/settings", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ returnDate: "2027-03-20" }),
        }),
      );
      expect(patchRes.status).toBe(200);
      const patchJson = (await patchRes.json()) as { state: { house: { chapterEndDay: string } } };
      expect(patchJson.state.house.chapterEndDay).toBe("2027-03-20");

      // Even when partner updates their own timezone in the same PATCH, chapter dates stay anchored to creator's tz.
      const patchBothRes = await PATCH(
        new Request("http://localhost/api/settings", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ timezone: "Asia/Phnom_Penh", returnDate: "2027-03-21" }),
        }),
      );
      expect(patchBothRes.status).toBe(200);
      const patchBothJson = (await patchBothRes.json()) as { state: { house: { chapterEndDay: string } } };
      expect(patchBothJson.state.house.chapterEndDay).toBe("2027-03-21");

      // (b) Partner starts a new chapter with startDate/endDate -> stays exact calendar days.
      const chapRes = await POST(
        new Request("http://localhost/api/chapters", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            chapterType: "next_trip",
            title: "Winter to Spring",
            startDate: "2026-12-28",
            endDate: "2027-04-01",
          }),
        }),
      );
      expect(chapRes.status).toBe(201);
      const chapJson = (await chapRes.json()) as {
        state: { house: { chapterStartDay: string; chapterEndDay: string } };
      };
      expect(chapJson.state.house.chapterStartDay).toBe("2026-12-28");
      expect(chapJson.state.house.chapterEndDay).toBe("2027-04-01");

      // (c) Creator changes timezone from America/Toronto to America/Vancouver -> both days remain unchanged.
      spy.mockResolvedValue(created.partner);
      const tzRes = await PATCH(
        new Request("http://localhost/api/settings", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ timezone: "America/Vancouver" }),
        }),
      );
      expect(tzRes.status).toBe(200);
      const tzJson = (await tzRes.json()) as {
        state: { house: { houseTimezone: string; chapterStartDay: string; chapterEndDay: string } };
      };
      expect(tzJson.state.house.houseTimezone).toBe("America/Vancouver");
      expect(tzJson.state.house.chapterStartDay).toBe("2026-12-28");
      expect(tzJson.state.house.chapterEndDay).toBe("2027-04-01");
    } finally {
      spy.mockRestore();
    }
  });

  it("R2 Must-Fix #4: leave house preserves activity author and strips departed partner's prompts, gifts, and saved-treat notes", async () => {
    const created = await onboarding.createOnboarding(
      parseOnboardingBody({
        name: "Alex",
        cityLabel: "Toronto",
        timezone: "America/Toronto",
        avatarKey: "beanie",
        passcode: "duck1234",
        partnerName: "Pat",
        partnerCityLabel: "Vancouver",
        houseName: "Fresh Start House",
        chapterType: "open_ended",
        tripStartDate: "2026-12-01",
        returnDate: null,
        soloStart: true,
      }),
    );
    const patJoined = await onboarding.joinInvite(
      created.inviteToken,
      parseJoinInviteBody({
        name: "Pat",
        cityLabel: "Vancouver",
        timezone: "America/Vancouver",
        avatarKey: "lily",
        passcode: "patpass1",
      }),
    );

    const now = new Date("2026-12-27T17:00:00Z");
    const todayCycle = getLocalCycleDate(now, "America/Vancouver");
    const pastCycle = "2026-12-20";

    // Pat answers today's prompt and posts a check-in.
    await room.answerPrompt(patJoined.partner.id, { cycleDate: todayCycle, text: "Pat private prompt answer" }, now);
    await room.logActivity(
      patJoined.partner.id,
      { type: "checkin", awakeStatus: "awake", mood: "cozy", note: "Pat check-in note", photoDataUrl: null },
      now,
    );

    // Seed a past prompt answered ONLY by Pat so we verify it does not show up as an empty card or leak.
    await db.getDb().insert(schema.promptEntries).values({
      houseId: created.houseId,
      cycleDate: pastCycle,
      promptText: "Pat past prompt?",
      answers: {
        partner: { text: "Pat secret past answer", answeredAt: "2026-12-20T18:00:00.000Z" },
      },
    });

    // Pat hides a gift, AND Alex hides an unfound gift for Pat.
    await room.hideGift(
      patJoined.partner.id,
      { room: "loft", hotspotKey: "trunk", kind: "note", note: "Pat hidden note", photoDataUrl: null, treatId: null },
      now,
    );
    await room.hideGift(
      created.partner.id,
      { room: "garden", hotspotKey: "bench", kind: "note", note: "Private gift for Pat", photoDataUrl: null, treatId: null },
      now,
    );

    // Alex saves a pantry treat for Pat with a private note.
    const [treat] = await db
      .getDb()
      .insert(schema.pantryTreats)
      .values({ houseId: created.houseId, treatType: "warm_milk", earnedBySlug: "you" })
      .returning();
    await room.handleTreatAction(created.partner.id, { action: "save", treatId: treat!.id, note: "For Pat tonight" }, now);

    // Pat leaves the house.
    const left = await room.deleteHouseAccount(patJoined.partner.id, { passcode: "patpass1", action: "leave" }, now);
    expect(left).toEqual({ action: "leave", leftHouseId: created.houseId });

    const creatorAfterLeave = await room.buildRoomState(created.partner.id, now);
    const inviteToken = creatorAfterLeave.pendingInvite?.token;
    expect(inviteToken).toBeTruthy();

    // Pat's old check-in keeps Pat's name and partnerSlug in history, not as a live speech bubble.
    const patActivityForCreator = creatorAfterLeave.recentActivities.find((a) => a.note === "Pat check-in note");
    expect(patActivityForCreator?.partnerName).toBe("Pat");
    expect(patActivityForCreator?.partnerSlug).toBe("partner");
    expect(creatorAfterLeave.latestPartnerNote).toBeNull();

    // Newbie joins via the fresh invite link.
    const newbieJoined = await onboarding.joinInvite(
      inviteToken!,
      parseJoinInviteBody({
        name: "Newbie",
        cityLabel: "Ottawa",
        timezone: "America/Toronto",
        avatarKey: "sprout",
        passcode: "newbie12",
      }),
      now,
    );

    const newbieState = await room.buildRoomState(newbieJoined.partner.id, now);
    const newbieMemories = await room.getMemories(newbieJoined.partner.id, { filter: "all", cursor: null, limit: 30 }, now);

    // 1) Newbie sees no private prompt answers from Pat on today's prompt or in Memories.
    expect(newbieState.todayPrompt?.yourAnswer).toBeNull();
    expect(newbieState.todayPrompt?.partnerAnswered).toBe(false);
    expect(newbieMemories.prompts.every((p) => p.yourAnswer === null)).toBe(true);
    expect(newbieMemories.prompts.some((p) => p.cycleDate === pastCycle)).toBe(false);
    expect(JSON.stringify(newbieMemories.prompts)).not.toContain("Pat private prompt answer");
    expect(JSON.stringify(newbieMemories.prompts)).not.toContain("Pat secret past answer");

    // Raw DB row archived Pat's answer under formerAnswers without leaving "partner".
    const [rawToday] = await db
      .getDb()
      .select()
      .from(schema.promptEntries)
      .where(eq(schema.promptEntries.cycleDate, todayCycle));
    expect(rawToday?.answers.partner).toBeUndefined();
    expect(rawToday?.answers.formerAnswers).toEqual([
      expect.objectContaining({ authorName: "Pat", text: "Pat private prompt answer" }),
    ]);

    // 2) Pat's old check-in still appears with partnerName === "Pat" (not "Alex").
    const patActivityForNewbie = newbieState.recentActivities.find((a) => a.note === "Pat check-in note");
    expect(patActivityForNewbie?.partnerName).toBe("Pat");
    expect(patActivityForNewbie?.partnerSlug).toBe("partner");
    const patMemoryForNewbie = newbieMemories.activities.find((a) => a.note === "Pat check-in note");
    expect(patMemoryForNewbie?.partnerName).toBe("Pat");
    expect(patMemoryForNewbie?.partnerSlug).toBe("partner");

    // 3) Newbie sees NO unfound hidden gifts from/for Pat.
    expect(newbieState.hiddenGifts.filter((g) => g.foundAt === null)).toHaveLength(0);

    // 4) Saved-treat note and recipient for Pat are cleared.
    const clearedTreat = newbieState.pantryTreats.find((t) => t.id === treat!.id);
    expect(clearedTreat?.savedForSlug).toBeNull();
    expect(clearedTreat?.note).toBeNull();
    // 5) Newbie does not inherit Pat's departed check-in note as a live speech bubble.
    expect(newbieState.latestPartnerNote).toBeNull();
  });

  it("R3 P2: departed partner check-in does not count as creator's fedToday or fill the bowl for a new partner", async () => {
    const created = await onboarding.createOnboarding(
      parseOnboardingBody({
        name: "Alex",
        cityLabel: "Toronto",
        timezone: "America/Toronto",
        avatarKey: "beanie",
        passcode: "duck1234",
        partnerName: "Pat",
        partnerCityLabel: "Vancouver",
        houseName: "Fresh Bowl House",
        chapterType: "open_ended",
        tripStartDate: "2026-12-01",
        returnDate: null,
        soloStart: true,
      }),
    );
    const patJoined = await onboarding.joinInvite(
      created.inviteToken,
      parseJoinInviteBody({
        name: "Pat",
        cityLabel: "Vancouver",
        timezone: "America/Vancouver",
        avatarKey: "lily",
        passcode: "patpass1",
      }),
    );

    const now = new Date("2026-12-27T17:00:00Z");

    // Partner checks in, then leaves the house.
    await room.logActivity(
      patJoined.partner.id,
      { type: "checkin", awakeStatus: "awake", mood: "cozy", note: "Pat morning check-in", photoDataUrl: null },
      now,
    );
    await room.deleteHouseAccount(patJoined.partner.id, { passcode: "patpass1", action: "leave" }, now);

    const creatorAfterLeave = await room.buildRoomState(created.partner.id, now);
    expect(creatorAfterLeave.currentPartner.fedToday).toBe(false);
    expect(creatorAfterLeave.partners.you.fedToday).toBe(false);
    expect(creatorAfterLeave.partners.partner.fedToday).toBe(false);
    expect(creatorAfterLeave.bowl.state).toBe("empty");
    expect(creatorAfterLeave.latestPartnerNote).toBeNull();
    expect(creatorAfterLeave.recentActivities.some((a) => a.note === "Pat morning check-in" && a.partnerName === "Pat")).toBe(true);
    expect((await room.getPartnerSummary(created.partner, now)).fedToday).toBe(false);

    // A new partner joins and checks in; bowl must be half (1/2), not full.
    const samJoined = await onboarding.joinInvite(
      creatorAfterLeave.pendingInvite!.token,
      parseJoinInviteBody({
        name: "Sam",
        cityLabel: "Ottawa",
        timezone: "America/Toronto",
        avatarKey: "sprout",
        passcode: "sampass1",
      }),
      now,
    );
    await room.logActivity(
      samJoined.partner.id,
      { type: "checkin", awakeStatus: "awake", mood: "happy", note: "Sam checking in", photoDataUrl: null },
      now,
    );

    const creatorAfterSam = await room.buildRoomState(created.partner.id, now);
    expect(creatorAfterSam.currentPartner.fedToday).toBe(false);
    expect(creatorAfterSam.partners.you.fedToday).toBe(false);
    expect(creatorAfterSam.partners.partner.fedToday).toBe(true);
    expect(creatorAfterSam.bowl.state).toBe("half");

    // Once the creator checks in as well, the bowl reaches full (2/2).
    await room.logActivity(
      created.partner.id,
      { type: "checkin", awakeStatus: "awake", mood: "happy", note: "Alex checking in", photoDataUrl: null },
      now,
    );

    const creatorAfterAlex = await room.buildRoomState(created.partner.id, now);
    expect(creatorAfterAlex.currentPartner.fedToday).toBe(true);
    expect(creatorAfterAlex.bowl.state).toBe("full");
  });

  it("exposes bowl cycles, blocks pet from completing full_bowl quest, and suppresses repeat full-bowl celebration", async () => {
    const pair = await createPairHouse({
      soloStart: true,
      youTz: "America/Toronto",
      partnerTz: "Asia/Phnom_Penh",
    });
    const realtime = await import("../realtime");
    const publishSpy = vi.spyOn(realtime, "publishHouseUpdate");

    try {
      const dec27Pnh = new Date("2026-12-27T13:00:00Z"); // 20:00 ICT Dec 27, 08:00 EST Dec 27
      const dec27Mtl = new Date("2026-12-28T01:00:00Z"); // 20:00 EST Dec 27, 08:00 ICT Dec 28

      // Partner feeds Dec 27 -> bowl half (1/2), not yet full.
      await room.logActivity(
        pair.partner.id,
        { type: "checkin", awakeStatus: "awake", mood: "happy", note: "PNH Dec 27", photoDataUrl: null },
        dec27Pnh,
      );

      // Creator pets the duck before feeding -> must NOT advance or complete full_bowl quest.
      const beforePet = await room.buildRoomState(pair.you.id, dec27Mtl);
      expect(beforePet.bowl).toMatchObject({
        youFed: false,
        partnerFed: true,
        state: "half",
        activeCycle: "2026-12-27",
        lastCompletedCycle: null,
      });
      const petRes = await room.logActivity(
        pair.you.id,
        { type: "pet", awakeStatus: null, mood: null, note: null, photoDataUrl: null },
        dec27Mtl,
      );
      const fullBowlAfterPet = petRes.state.quests.find((q) => q.questKey === "full_bowl");
      // Partner's earlier check-in legitimately moved full_bowl to 1; petting must not advance it.
      expect(fullBowlAfterPet?.progress).toBe(1);
      expect(fullBowlAfterPet?.completedAt).toBeNull();

      // Even if full_bowl started at 0 while the bowl is already half/full, petting never moves it.
      await db
        .getDb()
        .update(schema.quests)
        .set({ progress: 0, completedAt: null })
        .where(eq(schema.quests.id, fullBowlAfterPet!.id));
      const petAtZero = await room.logActivity(
        pair.you.id,
        { type: "pet", awakeStatus: null, mood: null, note: null, photoDataUrl: null },
        dec27Mtl,
      );
      expect(petAtZero.state.quests.find((q) => q.questKey === "full_bowl")).toMatchObject({
        progress: 0,
        completedAt: null,
      });

      // Creator feeds Dec 27 -> bowl transitions to full and celebrates once.
      publishSpy.mockClear();
      const fillRes = await room.logActivity(
        pair.you.id,
        { type: "checkin", awakeStatus: "awake", mood: "happy", note: "MTL Dec 27", photoDataUrl: null },
        dec27Mtl,
      );
      expect(fillRes.state.bowl).toMatchObject({
        youFed: true,
        partnerFed: true,
        state: "full",
        activeCycle: "2026-12-27",
        lastCompletedCycle: "2026-12-27",
      });
      expect(fillRes.state.quests.find((q) => q.questKey === "full_bowl")?.completedAt).not.toBeNull();
      expect(publishSpy).toHaveBeenCalledTimes(1);
      // Recipient (Phnom Penh) is already on Dec 28 while Montreal just finished Dec 27's bowl,
      // so the live summary clarifies "Yesterday's bowl filled!" instead of saying today's bowl is full.
      expect(publishSpy.mock.calls[0]?.[0]).toMatchObject({
        celebrate: true,
        summary: expect.stringContaining("Yesterday's bowl filled!"),
      });

      // Second check-in on already-full Dec 27 bowl -> no repeat celebrate or bowl-full summary.
      publishSpy.mockClear();
      await room.logActivity(
        pair.you.id,
        { type: "checkin", awakeStatus: "awake", mood: "cozy", note: "Extra check-in", photoDataUrl: null },
        new Date("2026-12-28T01:30:00Z"),
      );
      expect(publishSpy).toHaveBeenCalledTimes(1);
      expect(publishSpy.mock.calls[0]?.[0]?.celebrate).toBeUndefined();
      expect(publishSpy.mock.calls[0]?.[0]?.summary).not.toMatch(/Bowl full!|Yesterday's bowl filled!/i);

      // Answering today's prompt to complete a same-day bowl triggers celebrate + "Bowl full!" summary.
      const dec29SameDay = new Date("2026-12-29T15:00:00Z"); // 10:00 AM Montreal & 10:00 PM Phnom Penh (both Dec 29)
      await room.logActivity(
        pair.you.id,
        { type: "moment", awakeStatus: null, mood: null, note: "Shared call", photoDataUrl: null },
        dec29SameDay,
      );
      publishSpy.mockClear();
      await room.answerPrompt(
        pair.partner.id,
        { cycleDate: "2026-12-29", text: "Always coffee first!" },
        dec29SameDay,
      );
      expect(publishSpy).toHaveBeenCalledTimes(1);
      expect(publishSpy.mock.calls[0]?.[0]).toMatchObject({
        celebrate: true,
        summary: expect.stringContaining("Bowl full!"),
      });

      // Roll back Dec 29 activities so the Dec 28 rollover checks below keep their original setup.
      await db
        .getDb()
        .delete(schema.activities)
        .where(and(eq(schema.activities.houseId, pair.houseId), eq(schema.activities.localCycleDate, "2026-12-29")));
      await db
        .getDb()
        .update(schema.houses)
        .set({ lastStreakCycle: "2026-12-27" })
        .where(eq(schema.houses.id, pair.houseId));

      // Ahead partner (Phnom Penh on Dec 28) immediately sees empty bowl for Dec 28
      // while lastCompletedCycle remains Dec 27 so the UI can celebrate yesterday's bowl.
      const pnhNextMorning = await room.buildRoomState(pair.partner.id, dec27Mtl);
      expect(pnhNextMorning.bowl).toMatchObject({
        youFed: false,
        partnerFed: false,
        state: "empty",
        activeCycle: "2026-12-28",
        lastCompletedCycle: "2026-12-27",
      });
      expect(pnhNextMorning.petMood).toBe("waiting");

      // Petting on Dec 28 does not complete Dec 28's full_bowl quest either.
      const pnhPet = await room.logActivity(
        pair.partner.id,
        { type: "pet", awakeStatus: null, mood: null, note: null, photoDataUrl: null },
        dec27Mtl,
      );
      expect(pnhPet.state.quests.find((q) => q.questKey === "full_bowl")).toMatchObject({
        progress: 0,
        completedAt: null,
      });

      // Also verify petting while bowl is already full (2/2) cannot advance a fresh full_bowl quest.
      await db
        .getDb()
        .update(schema.quests)
        .set({ progress: 0, completedAt: null })
        .where(eq(schema.quests.id, fullBowlAfterPet!.id));
      const petWhileFull = await room.logActivity(
        pair.you.id,
        { type: "pet", awakeStatus: null, mood: null, note: null, photoDataUrl: null },
        new Date("2026-12-28T01:45:00Z"),
      );
      expect(petWhileFull.state.quests.find((q) => q.questKey === "full_bowl")).toMatchObject({
        progress: 0,
        completedAt: null,
      });
    } finally {
      publishSpy.mockRestore();
    }
  });
});
