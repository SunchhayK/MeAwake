import { describe, expect, it } from "vitest";
import { AVATAR_ASSET_PATH, otherAvatarKey } from "@/db/catalog";
import type { House } from "@/db/schema";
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
  cityLabel: "Phnom Penh",
  timezone: "Asia/Phnom_Penh",
  avatarKey: "lily",
  passcode: "quack42",
};

describe("parseOnboardingBody", () => {
  it("accepts a valid body, cleans names, and applies defaults", () => {
    const input = parseOnboardingBody(validOnboarding);
    expect(input.name).toBe("Ruined Sun");
    expect(input.partnerCityLabel).toBe("Home");
    expect(input.avatarKey).toBe("beanie");
    expect(input.relationshipType).toBe("couple");
    expect(input.chapterType).toBe("countdown");
    expect(input.soloStart).toBe(false);
    expect(input.tripStartDate).toBeInstanceOf(Date);
    expect(input.returnDate).toBeInstanceOf(Date);
    expect(input.returnDate!.getTime()).toBeGreaterThan(input.tripStartDate.getTime());
  });

  it("supports open-ended / living-together chapters without returnDate, soloStart, and all 8 avatars", () => {
    const input = parseOnboardingBody({
      name: "Sam",
      cityLabel: "Tokyo",
      timezone: "Asia/Tokyo",
      avatarKey: "sprout",
      passcode: "cozy1234",
      partnerName: "Jo",
      houseName: "Moss Terrace",
      relationshipType: "roommates",
      chapterType: "living_together",
      chapterTitle: "Same Roof",
      tripStartDate: "2026-12-18",
      returnDate: null,
      soloStart: true,
      petName: "Pip",
      petCoat: "mallard",
      petTemperament: "sleepy",
    });
    expect(input).toMatchObject({
      avatarKey: "sprout",
      houseName: "Moss Terrace",
      relationshipType: "roommates",
      chapterType: "living_together",
      chapterTitle: "Same Roof",
      returnDate: null,
      soloStart: true,
      petName: "Pip",
      petCoat: "mallard",
      petTemperament: "sleepy",
    });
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

  it("rejects bad timezones and invalid avatar keys", () => {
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

  it("requires valid return dates on countdown chapters with return strictly after start", () => {
    expectStatus(() => parseOnboardingBody({ ...validOnboarding, returnDate: null }), 400, /Return date is required/);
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
  it("accepts a valid profile including duplicate/new avatar keys", () => {
    expect(parseJoinInviteBody(validJoin)).toEqual(validJoin);
    expect(parseJoinInviteBody({ ...validJoin, avatarKey: "beanie" }).avatarKey).toBe("beanie");
    expect(parseJoinInviteBody({ ...validJoin, avatarKey: "headphones" }).avatarKey).toBe("headphones");
  });

  it("rejects each invalid field", () => {
    expectStatus(() => parseJoinInviteBody({ ...validJoin, name: "" }), 400, /Name/);
    expectStatus(() => parseJoinInviteBody({ ...validJoin, cityLabel: undefined }), 400, /City/);
    expectStatus(() => parseJoinInviteBody({ ...validJoin, timezone: "Nowhere" }), 400, /timezone/);
    expectStatus(() => parseJoinInviteBody({ ...validJoin, avatarKey: "ruined" }), 400, /avatarKey/);
    expectStatus(() => parseJoinInviteBody({ ...validJoin, passcode: "12" }), 400, /Passcode/);
  });
});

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
    expect(AVATAR_ASSET_PATH.beret).toBe("/assets/avatars/beret.png");
    expect(otherAvatarKey("beanie")).toBe("lily");
    expect(otherAvatarKey("lily")).toBe("beanie");
  });
});

type InviteFields = Pick<House, "inviteToken" | "inviteUsedAt" | "invitedPartnerName" | "invitedPartnerCity">;

describe("pendingPartnerSummary", () => {
  const house: InviteFields = {
    inviteToken: "tok_abcdefghijklmnopqrstu",
    inviteUsedAt: null,
    invitedPartnerName: "Lily",
    invitedPartnerCity: "Phnom Penh",
  };

  it("synthesizes a not-joined placeholder from the invite", () => {
    expect(pendingPartnerSummary(house, { avatarKey: "beanie", timezone: "America/Toronto" })).toEqual({
      id: PENDING_PARTNER_ID,
      slug: "partner",
      name: "Lily",
      cityLabel: "Phnom Penh",
      timezone: "UTC",
      avatarKey: "lily",
      awakeStatus: "asleep",
      lastSeenAt: null,
      fedToday: false,
      joined: false,
    });
  });

  it("falls back to friendly defaults and the other avatar", () => {
    const summary = pendingPartnerSummary(
      { ...house, invitedPartnerName: null, invitedPartnerCity: null },
      { avatarKey: "lily", timezone: "UTC" },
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
