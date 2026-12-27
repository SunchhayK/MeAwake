import { describe, expect, it } from "vitest";
import {
  SESSION_MAX_AGE_SECONDS,
  createSessionToken,
  getSessionSecret,
  hashPasscode,
  isPartnerSlug,
  sessionCookieOptions,
  verifyPasscode,
  verifySessionToken,
} from "@/lib/auth";

const secret = "test-secret-that-is-definitely-long-enough-123";
const member = {
  id: "7f2b1c8e-1111-4a4a-9c9c-000000000001",
  houseId: "9a4d2f00-2222-4b4b-8d8d-000000000099",
  slug: "you" as const,
};

describe("session tokens", () => {
  it("round-trips a valid house-scoped token", () => {
    const now = new Date("2026-12-18T12:00:00Z");
    const token = createSessionToken(member, { secret, now });
    const payload = verifySessionToken(token, { secret, now });
    expect(payload).toEqual({
      sub: member.id,
      houseId: member.houseId,
      slug: "you",
      iat: Math.floor(now.getTime() / 1000),
      exp: Math.floor(now.getTime() / 1000) + SESSION_MAX_AGE_SECONDS,
    });
  });

  it("rejects a token signed with another secret", () => {
    const token = createSessionToken(member, { secret });
    expect(verifySessionToken(token, { secret: `${secret}-other` })).toBeNull();
  });

  it("rejects a tampered payload", () => {
    const token = createSessionToken(member, { secret });
    const [, sig] = token.split(".");
    const forged = Buffer.from(
      JSON.stringify({ sub: "x", houseId: member.houseId, slug: "partner", iat: 0, exp: 9_999_999_999 }),
    ).toString("base64url");
    expect(verifySessionToken(`${forged}.${sig}`, { secret })).toBeNull();
  });

  it("rejects a legacy token missing houseId", async () => {
    const { createHmac } = await import("node:crypto");
    const body = Buffer.from(JSON.stringify({ sub: member.id, slug: "you", iat: 1, exp: 9_999_999_999 })).toString(
      "base64url",
    );
    const sig = createHmac("sha256", secret).update(body).digest("base64url");
    expect(verifySessionToken(`${body}.${sig}`, { secret })).toBeNull();
  });

  it("rejects a tampered signature", () => {
    const token = createSessionToken(member, { secret });
    const flipped = token.slice(0, -1) + (token.endsWith("A") ? "B" : "A");
    expect(verifySessionToken(flipped, { secret })).toBeNull();
  });

  it("expires tokens", () => {
    const now = new Date("2026-12-18T12:00:00Z");
    const token = createSessionToken(member, { secret, now, maxAgeSeconds: 60 });
    expect(verifySessionToken(token, { secret, now: new Date(now.getTime() + 59_000) })).not.toBeNull();
    expect(verifySessionToken(token, { secret, now: new Date(now.getTime() + 60_000) })).toBeNull();
  });

  it.each([undefined, null, "", "abc", "a.b.c", ".", "x."])("rejects malformed token %s", (token) => {
    expect(verifySessionToken(token as string | null | undefined, { secret })).toBeNull();
  });

  it("rejects a correctly signed payload with an unknown slug", async () => {
    const { createHmac } = await import("node:crypto");
    const body = Buffer.from(
      JSON.stringify({ sub: "x", houseId: member.houseId, slug: "stranger", iat: 1, exp: 9_999_999_999 }),
    ).toString("base64url");
    const sig = createHmac("sha256", secret).update(body).digest("base64url");
    expect(verifySessionToken(`${body}.${sig}`, { secret })).toBeNull();
  });

  it("requires a strong secret", () => {
    expect(() => getSessionSecret("short")).toThrow();
    expect(() => getSessionSecret(undefined)).toThrow();
    expect(() => createSessionToken(member, { secret: "short" })).toThrow();
    expect(getSessionSecret(secret)).toBe(secret);
  });
});

describe("passcodes", () => {
  it("verifies the right passcode and rejects others", () => {
    const hash = hashPasscode("duck-1234");
    expect(hash.startsWith("scrypt$")).toBe(true);
    expect(verifyPasscode("duck-1234", hash)).toBe(true);
    expect(verifyPasscode("duck-1235", hash)).toBe(false);
    expect(verifyPasscode("", hash)).toBe(false);
  });

  it("salts each hash", () => {
    expect(hashPasscode("duck-1234")).not.toBe(hashPasscode("duck-1234"));
  });

  it("normalizes unicode so composed and decomposed forms match", () => {
    const hash = hashPasscode("cafe\u0301-duck");
    expect(verifyPasscode("caf\u00e9-duck", hash)).toBe(true);
  });

  it("rejects malformed stored hashes", () => {
    for (const stored of [null, undefined, "", "plain", "bcrypt$a$b", "scrypt$$", "scrypt$c2FsdA$c2hvcnQ"]) {
      expect(verifyPasscode("duck-1234", stored)).toBe(false);
    }
  });

  it("refuses very short passcodes", () => {
    expect(() => hashPasscode("123")).toThrow();
  });
});

describe("helpers", () => {
  it("recognizes partner slugs", () => {
    expect(isPartnerSlug("you")).toBe(true);
    expect(isPartnerSlug("partner")).toBe(true);
    expect(isPartnerSlug("admin")).toBe(false);
    expect(isPartnerSlug(1)).toBe(false);
  });

  it("builds httpOnly lax cookies", () => {
    expect(sessionCookieOptions()).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/" });
  });
});
