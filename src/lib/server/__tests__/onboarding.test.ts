import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AVATAR_ASSET_PATH, MILESTONE_CATALOG, ROOM_ITEM_CATALOG, otherAvatarKey } from "@/db/catalog";
import type { CoupleState } from "@/db/schema";
import { ApiError } from "../errors";
import { generateInviteToken } from "../onboarding";
import { PENDING_PARTNER_ID, pendingInviteFor, pendingPartnerSummary } from "../room-state";
import { isInviteTokenShape, parseJoinInviteBody, parseOnboardingBody } from "../validation";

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

const validOnboarding = {
  name: "  Ruined   Sun ",
  cityLabel: "Montreal",
  timezone: "America/Toronto",
  avatarKey: "beanie",
  passcode: "duck1234",
  partnerName: "Lily",
  tripStartDate: "2026-12-18",
  returnDate: "2027-06-16",
};

const validJoin = {
  name: "Lily Blooming",
  cityLabel: "Saigon",
  timezone: "Asia/Ho_Chi_Minh",
  avatarKey: "lily",
  passcode: "quack42",
};

// ---------------------------------------------------------------------------
// Validation

describe("parseOnboardingBody", () => {
  it("accepts a valid body, cleans names, and defaults the partner city", () => {
    const input = parseOnboardingBody(validOnboarding);
    expect(input.name).toBe("Ruined Sun");
    expect(input.partnerCityLabel).toBe("Home");
    expect(input.avatarKey).toBe("beanie");
    expect(input.tripStartDate).toBeInstanceOf(Date);
    expect(input.returnDate.getTime()).toBeGreaterThan(input.tripStartDate.getTime());
  });

  it("keeps an explicit partner city and treats a blank one as Home", () => {
    expect(parseOnboardingBody({ ...validOnboarding, partnerCityLabel: "Hanoi" }).partnerCityLabel).toBe("Hanoi");
    expect(parseOnboardingBody({ ...validOnboarding, partnerCityLabel: "   " }).partnerCityLabel).toBe("Home");
  });

  it("accepts full ISO timestamps", () => {
    const input = parseOnboardingBody({
      ...validOnboarding,
      tripStartDate: "2026-12-18T05:00:00.000Z",
      returnDate: "2027-06-16T04:00:00.000Z",
    });
    expect(input.tripStartDate.toISOString()).toBe("2026-12-18T05:00:00.000Z");
  });

  it("rejects missing, blank, and over-long names and cities", () => {
    const { name: _name, ...noName } = validOnboarding;
    expectStatus(() => parseOnboardingBody(noName), 400, /Name is required/);
    expectStatus(() => parseOnboardingBody({ ...validOnboarding, name: "   " }), 400, /Name is required/);
    expectStatus(() => parseOnboardingBody({ ...validOnboarding, name: "x".repeat(41) }), 400, /at most 40/);
    expectStatus(() => parseOnboardingBody({ ...validOnboarding, cityLabel: "" }), 400, /City is required/);
    expectStatus(() => parseOnboardingBody({ ...validOnboarding, cityLabel: "y".repeat(41) }), 400, /at most 40/);
    expectStatus(() => parseOnboardingBody({ ...validOnboarding, partnerName: "" }), 400, /Partner name/);
    expectStatus(() => parseOnboardingBody({ ...validOnboarding, partnerCityLabel: 7 }), 400, /Partner city/);
    expect(parseOnboardingBody({ ...validOnboarding, name: "x".repeat(40) }).name).toHaveLength(40);
  });

  it("rejects bad timezones and avatar keys", () => {
    expectStatus(() => parseOnboardingBody({ ...validOnboarding, timezone: "Mars/Olympus" }), 400, /IANA/);
    expectStatus(() => parseOnboardingBody({ ...validOnboarding, timezone: 5 }), 400, /IANA/);
    expectStatus(() => parseOnboardingBody({ ...validOnboarding, avatarKey: "duck" }), 400, /avatarKey/);
    expectStatus(() => parseOnboardingBody({ ...validOnboarding, avatarKey: undefined }), 400, /avatarKey/);
  });

  it("enforces passcode length 4..64", () => {
    expectStatus(() => parseOnboardingBody({ ...validOnboarding, passcode: "abc" }), 400, /at least 4/);
    expectStatus(() => parseOnboardingBody({ ...validOnboarding, passcode: "p".repeat(65) }), 400, /at most 64/);
    expectStatus(() => parseOnboardingBody({ ...validOnboarding, passcode: 1234 }), 400, /Passcode/);
    expect(parseOnboardingBody({ ...validOnboarding, passcode: "abcd" }).passcode).toBe("abcd");
    expect(parseOnboardingBody({ ...validOnboarding, passcode: "p".repeat(64) }).passcode).toHaveLength(64);
  });

  it("requires valid dates with the return strictly after the start", () => {
    expectStatus(() => parseOnboardingBody({ ...validOnboarding, tripStartDate: "soon" }), 400, /tripStartDate/);
    expectStatus(() => parseOnboardingBody({ ...validOnboarding, returnDate: "2027-02-30" }), 400, /returnDate/);
    expectStatus(
      () => parseOnboardingBody({ ...validOnboarding, returnDate: validOnboarding.tripStartDate }),
      400,
      /after the trip start/,
    );
    expectStatus(() => parseOnboardingBody({ ...validOnboarding, returnDate: "2026-01-01" }), 400, /after/);
  });

  it("rejects non-object bodies", () => {
    expectStatus(() => parseOnboardingBody(null), 400);
    expectStatus(() => parseOnboardingBody([validOnboarding]), 400);
  });
});

describe("parseJoinInviteBody", () => {
  it("accepts a valid profile", () => {
    expect(parseJoinInviteBody(validJoin)).toEqual(validJoin);
  });

  it("rejects each invalid field", () => {
    expectStatus(() => parseJoinInviteBody({ ...validJoin, name: "" }), 400, /Name/);
    expectStatus(() => parseJoinInviteBody({ ...validJoin, cityLabel: undefined }), 400, /City/);
    expectStatus(() => parseJoinInviteBody({ ...validJoin, timezone: "Nowhere" }), 400, /timezone/);
    expectStatus(() => parseJoinInviteBody({ ...validJoin, avatarKey: "ruined" }), 400, /avatarKey/);
    expectStatus(() => parseJoinInviteBody({ ...validJoin, passcode: "12" }), 400, /Passcode/);
  });
});

// ---------------------------------------------------------------------------
// Tokens, avatars, and the pending partner

describe("invite tokens", () => {
  it("are 24-character base64url strings and unique", () => {
    const tokens = new Set(Array.from({ length: 200 }, () => generateInviteToken()));
    expect(tokens.size).toBe(200);
    for (const token of tokens) {
      expect(token).toMatch(/^[A-Za-z0-9_-]{24}$/);
      expect(isInviteTokenShape(token)).toBe(true);
    }
  });

  it("shape check rejects junk", () => {
    expect(isInviteTokenShape("")).toBe(false);
    expect(isInviteTokenShape("short")).toBe(false);
    expect(isInviteTokenShape("../../etc/passwd-aaaaaaa")).toBe(false);
    expect(isInviteTokenShape("a".repeat(65))).toBe(false);
    expect(isInviteTokenShape(42)).toBe(false);
  });
});

describe("avatars", () => {
  it("map to asset paths and pair up", () => {
    expect(AVATAR_ASSET_PATH.beanie).toBe("/assets/avatars/ruined.png");
    expect(AVATAR_ASSET_PATH.lily).toBe("/assets/avatars/lily-blooming.png");
    expect(otherAvatarKey("beanie")).toBe("lily");
    expect(otherAvatarKey("lily")).toBe("beanie");
  });
});

type InviteFields = Pick<CoupleState, "inviteToken" | "inviteUsedAt" | "invitedPartnerName" | "invitedPartnerCity">;

describe("pendingPartnerSummary", () => {
  const couple: InviteFields = {
    inviteToken: "tok_abcdefghijklmnopqrstu",
    inviteUsedAt: null,
    invitedPartnerName: "Lily",
    invitedPartnerCity: "Saigon",
  };

  it("synthesizes a not-joined placeholder from the invite", () => {
    expect(pendingPartnerSummary(couple, { avatarKey: "beanie" })).toEqual({
      id: PENDING_PARTNER_ID,
      slug: "partner",
      name: "Lily",
      cityLabel: "Saigon",
      timezone: "Asia/Ho_Chi_Minh",
      avatarKey: "lily",
      awakeStatus: "asleep",
      lastSeenAt: null,
      fedToday: false,
      joined: false,
    });
  });

  it("falls back to friendly defaults and the other avatar", () => {
    const summary = pendingPartnerSummary(
      { ...couple, invitedPartnerName: null, invitedPartnerCity: null },
      { avatarKey: "lily" },
    );
    expect(summary.name).toBe("Your Partner");
    expect(summary.cityLabel).toBe("Home");
    expect(summary.avatarKey).toBe("beanie");
  });
});

describe("pendingInviteFor", () => {
  const base: InviteFields = {
    inviteToken: "tok_abcdefghijklmnopqrstu",
    inviteUsedAt: null,
    invitedPartnerName: "Lily",
    invitedPartnerCity: null,
  };

  it("exposes an open invite with its join path", () => {
    expect(pendingInviteFor(base)).toEqual({
      token: base.inviteToken,
      joinPath: `/join/${base.inviteToken}`,
      invitedName: "Lily",
    });
  });

  it("is null once used or cleared", () => {
    expect(pendingInviteFor({ ...base, inviteUsedAt: new Date() })).toBeNull();
    expect(pendingInviteFor({ ...base, inviteToken: null })).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Database integration. Runs only against a dedicated *_test database:
//   TEST_DATABASE_URL=postgresql://.../meawake_test npm test

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DATABASE_URL)("onboarding + invite lifecycle (database)", () => {
  // Loaded lazily so the pure tests above never need a database.
  let db: typeof import("@/db");
  let onboarding: typeof import("../onboarding");
  let room: typeof import("../room-state");
  let sql: typeof import("drizzle-orm").sql;

  beforeAll(async () => {
    const dbName = new URL(TEST_DATABASE_URL!).pathname.replace(/^\//, "");
    if (!dbName.endsWith("_test")) {
      throw new Error(`Refusing to run destructive tests against "${dbName}". Use a *_test database.`);
    }
    process.env.SESSION_SECRET ??= "test-secret-test-secret-test-secret-0123";
    db = await import("@/db");
    await db.closeDb();
    process.env.DATABASE_URL = TEST_DATABASE_URL;
    onboarding = await import("../onboarding");
    room = await import("../room-state");
    ({ sql } = await import("drizzle-orm"));
  });

  beforeEach(async () => {
    await db
      .getDb()
      .execute(
        sql`truncate table activities, couple_state, quests, prompt_entries, room_items, milestones, partners restart identity cascade`,
      );
  });

  afterAll(async () => {
    await db?.closeDb();
  });

  async function createRoom() {
    return onboarding.createOnboarding(parseOnboardingBody({ ...validOnboarding, partnerCityLabel: "Saigon" }));
  }

  it("reports an uninitialized room, then creates a fully working 1-partner room", async () => {
    expect(await onboarding.getOnboardingStatus()).toEqual({ initialized: false, partnerCount: 0, hasPartner2: false });

    const created = await createRoom();
    expect(created.joinPath).toBe(`/join/${created.inviteToken}`);
    expect(created.partner.slug).toBe("you");
    expect(created.partner.passcodeHash).not.toContain(validOnboarding.passcode);

    const { state } = created;
    expect(state.currentPartner.slug).toBe("you");
    expect(state.partners.you).toMatchObject({ name: "Ruined Sun", avatarKey: "beanie", joined: true, awakeStatus: "awake" });
    expect(state.partners.partner).toMatchObject({
      id: "pending",
      name: "Lily",
      cityLabel: "Saigon",
      avatarKey: "lily",
      joined: false,
    });
    expect(state.pendingInvite).toEqual({ token: created.inviteToken, joinPath: created.joinPath, invitedName: "Lily" });
    expect(state.couple).toMatchObject({ petLevel: 0, petStage: "egg", starsBalance: 0 });
    expect(state.roomItems).toHaveLength(ROOM_ITEM_CATALOG.length);
    expect(state.milestones).toHaveLength(MILESTONE_CATALOG.length);
    expect(state.quests.length).toBeGreaterThan(0);
    expect(state.todayPrompt).not.toBeNull();

    expect(await onboarding.getOnboardingStatus()).toEqual({ initialized: true, partnerCount: 1, hasPartner2: false });
  });

  it("rejects a second onboarding with 409, even when submitted concurrently", async () => {
    const results = await Promise.allSettled([createRoom(), createRoom()]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(ok).toHaveLength(1);
    expect(failed[0]?.reason).toBeInstanceOf(ApiError);
    expect((failed[0]?.reason as ApiError).status).toBe(409);
    await expectRejects(createRoom(), 409, /already set up/);
  });

  it("lets Partner 1 play every action before Partner 2 joins", async () => {
    const { partner } = await createRoom();

    const warmed = await room.warmEgg(partner.id, { petName: "Mochi" });
    expect(warmed.state.couple.eggWarmedBy).toEqual(["you"]);
    expect(warmed.state.couple.petStage).toBe("egg");
    expect(warmed.state.couple.petName).toBe("Mochi");

    const checkin = await room.logActivity(partner.id, {
      type: "checkin",
      awakeStatus: "awake",
      mood: "cozy",
      note: "Good morning from the snowy city today",
      photoDataUrl: null,
    });
    expect(checkin.state.bowl).toMatchObject({ youFed: true, partnerFed: false, state: "half" });
    expect(checkin.state.partners.partner.joined).toBe(false);

    const answered = await room.answerPrompt(partner.id, { cycleDate: null, text: "Pho with you" });
    expect(answered.state.todayPrompt?.yourAnswer?.text).toBe("Pho with you");

    await room.shopAction(partner.id, { itemKey: "prop_food_bowl", action: "equip" });
    await expectRejects(room.shopAction(partner.id, { itemKey: "hat_golden_crown", action: "buy" }), 400, /more Stars/);

    const seen = await room.markEvolutionSeen(partner.id);
    expect(seen.ok).toBe(true);
    const settings = await room.updateSettings(partner.id, { petName: "Mochi II", timezone: "America/Toronto" });
    expect(settings.state.couple.petName).toBe("Mochi II");
    expect(settings.state.pendingInvite).not.toBeNull();
  });

  it("previews an open invite without leaking secrets", async () => {
    const { inviteToken } = await createRoom();
    const preview = await onboarding.getInvitePreview(inviteToken);
    expect(preview).toEqual({
      inviterName: "Ruined Sun",
      inviterCity: "Montreal",
      inviterAvatarKey: "beanie",
      suggestedName: "Lily",
      suggestedCity: "Saigon",
      suggestedAvatarKey: "lily",
      petName: null,
      tripStartDate: expect.any(String),
      returnDate: expect.any(String),
    });
    expect(JSON.stringify(preview)).not.toMatch(/scrypt|passcode|token/i);

    await expectRejects(onboarding.getInvitePreview(generateInviteToken()), 404, /no longer active/);
    await expectRejects(onboarding.getInvitePreview("bad"), 404, /no longer active/);
  });

  it("redeems an invite exactly once and then clears it", async () => {
    const { inviteToken } = await createRoom();
    await expectRejects(onboarding.joinInvite(generateInviteToken(), parseJoinInviteBody(validJoin)), 404);

    const joined = await onboarding.joinInvite(inviteToken, parseJoinInviteBody(validJoin));
    expect(joined.partner.slug).toBe("partner");
    expect(joined.state.currentPartner).toMatchObject({ slug: "partner", name: "Lily Blooming", joined: true });
    expect(joined.state.partners.partner).toMatchObject({ avatarKey: "lily", cityLabel: "Saigon", joined: true });
    expect(joined.state.pendingInvite).toBeNull();

    expect(await onboarding.getOnboardingStatus()).toEqual({ initialized: true, partnerCount: 2, hasPartner2: true });
    await expectRejects(onboarding.joinInvite(inviteToken, parseJoinInviteBody(validJoin)), 404, /no longer active/);
    await expectRejects(onboarding.getInvitePreview(inviteToken), 404, /no longer active/);

    const youState = await room.buildRoomState(joined.state.partners.you.id);
    expect(youState.pendingInvite).toBeNull();
    expect(youState.partners.partner.id).toBe(joined.partner.id);
  });

  it("lets only one of two concurrent joins win", async () => {
    const { inviteToken } = await createRoom();
    const results = await Promise.allSettled([
      onboarding.joinInvite(inviteToken, parseJoinInviteBody(validJoin)),
      onboarding.joinInvite(inviteToken, parseJoinInviteBody({ ...validJoin, name: "Impostor" })),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(rejected?.reason).toBeInstanceOf(ApiError);
    expect([404, 409]).toContain((rejected?.reason as ApiError).status);
  });

  it("regenerates the invite for Partner 1 only, invalidating the old link", async () => {
    const { partner, inviteToken } = await createRoom();
    await expectRejects(onboarding.regenerateInvite({ id: "x", slug: "partner" }), 403);

    const fresh = await onboarding.regenerateInvite(partner);
    expect(fresh.inviteToken).not.toBe(inviteToken);
    expect(fresh.joinPath).toBe(`/join/${fresh.inviteToken}`);
    await expectRejects(onboarding.getInvitePreview(inviteToken), 404);
    expect((await onboarding.getInvitePreview(fresh.inviteToken)).inviterName).toBe("Ruined Sun");

    await onboarding.joinInvite(fresh.inviteToken, parseJoinInviteBody(validJoin));
    await expectRejects(onboarding.regenerateInvite(partner), 409, /already joined/);
  });

  it("hatches the egg once both partners warm it after joining", async () => {
    const { partner, inviteToken } = await createRoom();
    await room.warmEgg(partner.id, { petName: null });
    const joined = await onboarding.joinInvite(inviteToken, parseJoinInviteBody(validJoin));
    const hatched = await room.warmEgg(joined.partner.id, { petName: "Mochi" });
    expect(hatched.feedback.hatched).toBe(true);
    expect(hatched.state.couple.petStage).toBe("duckling");
  });

  // Decorations share this block so the per-test truncate never races another file.
  it("unlocks starter decor unplaced and backfills new catalog items on room load", async () => {
    const { partner, state } = await createRoom();
    const lamp = state.roomItems.find((i) => i.itemKey === "decor_lamp");
    expect(lamp).toMatchObject({ unlocked: true, isEquipped: false, placedRoom: null, placedSlot: null, slot: "floor" });
    expect(state.roomItems.find((i) => i.itemKey === "decor_armchair")?.unlocked).toBe(false);

    // Simulate a room created before decorations existed.
    await db.getDb().execute(sql`delete from room_items where item_key like 'decor_%'`);
    const reloaded = await room.buildRoomState(partner.id);
    expect(reloaded.roomItems).toHaveLength(ROOM_ITEM_CATALOG.length);
    expect(reloaded.roomItems.find((i) => i.itemKey === "decor_plushie")?.unlocked).toBe(true);
  });

  it("buys, places, swaps, rejects bad slots, and puts decor away", async () => {
    const { partner } = await createRoom();
    await db.getDb().execute(sql`update couple_state set stars_balance = 200`);
    const item = (s: { roomItems: { itemKey: string }[] }, key: string) =>
      s.roomItems.find((i) => i.itemKey === key) as (typeof s.roomItems)[number] & Record<string, unknown>;

    const placed = await room.shopAction(partner.id, {
      itemKey: "decor_lamp",
      action: "place",
      placedRoom: "loft",
      placedSlot: "floor_left",
    });
    expect(item(placed.state, "decor_lamp")).toMatchObject({ isEquipped: true, placedRoom: "loft", placedSlot: "floor_left" });

    const swapped = await room.shopAction(partner.id, {
      itemKey: "decor_plushie",
      action: "place",
      placedRoom: "loft",
      placedSlot: "floor_left",
    });
    expect(swapped.feedback.message).toMatch(/Mushroom Lamp went back/);
    expect(item(swapped.state, "decor_plushie")).toMatchObject({ isEquipped: true, placedRoom: "loft", placedSlot: "floor_left" });
    expect(item(swapped.state, "decor_lamp")).toMatchObject({ isEquipped: false, placedRoom: null, placedSlot: null });

    const bought = await room.shopAction(partner.id, {
      itemKey: "decor_floatie",
      action: "buy",
      placedRoom: "garden",
      placedSlot: "pond",
    });
    expect(bought.state.couple.starsBalance).toBe(170);
    expect(item(bought.state, "decor_floatie")).toMatchObject({ unlocked: true, placedRoom: "garden", placedSlot: "pond" });

    // An incompatible spot on buy is rejected before any Stars are spent.
    await expectRejects(
      room.shopAction(partner.id, { itemKey: "decor_flower_rug", action: "buy", placedRoom: "garden", placedSlot: "pond" }),
      400,
      /needs a rug spot/,
    );
    await expectRejects(
      room.shopAction(partner.id, { itemKey: "decor_floatie", action: "place", placedRoom: "garden", placedSlot: "wall_left" }),
      400,
      /needs a pond spot/,
    );
    await expectRejects(
      room.shopAction(partner.id, { itemKey: "decor_armchair", action: "place", placedRoom: "loft", placedSlot: "floor_right" }),
      400,
      /Unlock/,
    );
    await expectRejects(room.shopAction(partner.id, { itemKey: "decor_lamp", action: "equip" }), 400, /Pick a spot/);

    const unplacedBuy = await room.shopAction(partner.id, { itemKey: "decor_wall_vine", action: "buy" });
    expect(unplacedBuy.state.couple.starsBalance).toBe(140);
    expect(item(unplacedBuy.state, "decor_wall_vine")).toMatchObject({ unlocked: true, isEquipped: false, placedRoom: null });

    const putAway = await room.shopAction(partner.id, { itemKey: "decor_floatie", action: "unequip" });
    expect(item(putAway.state, "decor_floatie")).toMatchObject({ isEquipped: false, placedRoom: null, placedSlot: null });

    // Hats keep auto-equip on buy.
    const hat = await room.shopAction(partner.id, { itemKey: "hat_beanie", action: "buy" });
    expect(item(hat.state, "hat_beanie")).toMatchObject({ unlocked: true, isEquipped: true, placedRoom: null });
  });

  // Pet room tests share this block for the same reason as the decor tests above.
  it("keeps the egg in 1F Living, then shares the duck's floor with both partners", async () => {
    const { partner: you, inviteToken } = await createRoom();
    const joined = await onboarding.joinInvite(inviteToken, parseJoinInviteBody(validJoin));
    const them = joined.partner;
    expect(joined.state.couple).toMatchObject({ petRoom: "living", petRoomMovedBy: null, petRoomMovedAt: null });

    await expectRejects(room.movePetToRoom(you.id, "loft"), 409, /egg stays cozy in 1F Living/);
    await expectRejects(room.movePetToRoom(them.id, "garden"), 409, /egg stays cozy/);
    const eggStay = await room.movePetToRoom(you.id, "living");
    expect(eggStay.moved).toBe(false);
    expect(eggStay.state.couple.petRoom).toBe("living");

    await room.warmEgg(you.id, { petName: "Mochi" });
    await room.warmEgg(them.id, { petName: null });

    const t1 = new Date(Date.now() - 60_000);
    const toLoft = await room.movePetToRoom(you.id, "loft", t1);
    expect(toLoft.moved).toBe(true);
    expect(toLoft.state.couple).toMatchObject({ petRoom: "loft", petRoomMovedBy: "you", petRoomMovedAt: t1.toISOString() });
    expect((await room.buildRoomState(them.id)).couple).toMatchObject({
      petRoom: "loft",
      petRoomMovedBy: "you",
      petRoomMovedAt: t1.toISOString(),
    });

    const t2 = new Date(Date.now() - 30_000);
    const toGarden = await room.movePetToRoom(them.id, "garden", t2);
    expect(toGarden.moved).toBe(true);
    expect(toGarden.state.couple).toMatchObject({ petRoom: "garden", petRoomMovedBy: "partner" });
    const youSee = await room.buildRoomState(you.id);
    expect(youSee.couple).toMatchObject({ petRoom: "garden", petRoomMovedBy: "partner", petRoomMovedAt: t2.toISOString() });

    // Same room again: no write, the original mover and time stay.
    const again = await room.movePetToRoom(you.id, "garden");
    expect(again.moved).toBe(false);
    expect(again.state.couple).toMatchObject({ petRoom: "garden", petRoomMovedBy: "partner", petRoomMovedAt: t2.toISOString() });
  });

  it("brings the duck down to 1F Living when a partner feeds it", async () => {
    const { partner: you, inviteToken } = await createRoom();
    const { partner: them } = await onboarding.joinInvite(inviteToken, parseJoinInviteBody(validJoin));
    await room.warmEgg(you.id, { petName: null });
    await room.warmEgg(them.id, { petName: null });
    await room.movePetToRoom(you.id, "garden", new Date(Date.now() - 60_000));

    // Petting is not a meal, so the duck stays upstairs.
    const petted = await room.logActivity(them.id, { type: "pet", awakeStatus: null, mood: null, note: null, photoDataUrl: null });
    expect(petted.state.couple.petRoom).toBe("garden");

    const fedAt = new Date();
    const fed = await room.logActivity(
      them.id,
      { type: "checkin", awakeStatus: "awake", mood: "cozy", note: null, photoDataUrl: null },
      fedAt,
    );
    expect(fed.state.couple).toMatchObject({ petRoom: "living", petRoomMovedBy: "partner", petRoomMovedAt: fedAt.toISOString() });
    expect((await room.buildRoomState(you.id)).couple).toMatchObject({ petRoom: "living", petRoomMovedBy: "partner" });

    // Answering the prompt is a meal too.
    await room.movePetToRoom(them.id, "loft");
    const answered = await room.answerPrompt(you.id, { cycleDate: null, text: "Sunset by the river" });
    expect(answered.state.couple).toMatchObject({ petRoom: "living", petRoomMovedBy: "you" });

    // Already in 1F Living: feeding leaves the last move untouched.
    const before = answered.state.couple.petRoomMovedAt;
    const again = await room.logActivity(you.id, { type: "moment", awakeStatus: null, mood: null, note: null, photoDataUrl: null });
    expect(again.state.couple).toMatchObject({ petRoom: "living", petRoomMovedBy: "you", petRoomMovedAt: before });
  });
});
