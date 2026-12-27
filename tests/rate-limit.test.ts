import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_WINDOW_MS,
  checkRateLimit,
  clearRateLimit,
  clientIpFromHeaders,
  recordFailedAttempt,
  resetAllRateLimits,
} from "@/lib/server/rate-limit";

describe("rate-limit helper", () => {
  beforeEach(() => {
    resetAllRateLimits();
  });

  it("allows up to the default 8 attempts per 15 minutes and blocks the 9th", () => {
    const key = "203.0.113.10:you";
    const start = 1_700_000_000_000;

    expect(DEFAULT_MAX_ATTEMPTS).toBe(8);
    expect(DEFAULT_WINDOW_MS).toBe(15 * 60 * 1000);
    expect(checkRateLimit(key, { now: start })).toEqual({
      allowed: true,
      remaining: 8,
      retryAfterSeconds: 0,
    });

    for (let i = 1; i <= 7; i++) {
      const res = recordFailedAttempt(key, { now: start + i * 1000 });
      expect(res.allowed).toBe(true);
      expect(res.remaining).toBe(8 - i);
      expect(res.retryAfterSeconds).toBe(0);
    }

    const eighth = recordFailedAttempt(key, { now: start + 8_000 });
    expect(eighth.allowed).toBe(false);
    expect(eighth.remaining).toBe(0);
    expect(eighth.retryAfterSeconds).toBe(Math.ceil((DEFAULT_WINDOW_MS - 7_000) / 1000));

    const blockedCheck = checkRateLimit(key, { now: start + 10_000 });
    expect(blockedCheck.allowed).toBe(false);
    expect(blockedCheck.remaining).toBe(0);
    expect(blockedCheck.retryAfterSeconds).toBe(Math.ceil((DEFAULT_WINDOW_MS - 9_000) / 1000));
  });

  it("slides the window as older attempts expire", () => {
    const key = "203.0.113.11:partner";
    const start = 1_700_000_000_000;

    recordFailedAttempt(key, { now: start });
    recordFailedAttempt(key, { now: start + 1_000 });
    for (let i = 0; i < 6; i++) {
      recordFailedAttempt(key, { now: start + 5 * 60 * 1000 + i * 1000 });
    }

    expect(checkRateLimit(key, { now: start + 6 * 60 * 1000 }).allowed).toBe(false);

    const afterFirstTwoExpire = checkRateLimit(key, { now: start + DEFAULT_WINDOW_MS + 1_000 });
    expect(afterFirstTwoExpire.allowed).toBe(true);
    expect(afterFirstTwoExpire.remaining).toBe(2);
    expect(afterFirstTwoExpire.retryAfterSeconds).toBe(0);

    const afterAllExpire = checkRateLimit(key, { now: start + DEFAULT_WINDOW_MS + 6 * 60 * 1000 });
    expect(afterAllExpire).toEqual({
      allowed: true,
      remaining: 8,
      retryAfterSeconds: 0,
    });
  });

  it("tracks separate keys independently and clears one key without affecting others", () => {
    const start = 1_700_000_000_000;
    const keyA = "10.0.0.1:you";
    const keyB = "10.0.0.2:you";

    for (let i = 0; i < 8; i++) recordFailedAttempt(keyA, { now: start });
    recordFailedAttempt(keyB, { now: start });

    expect(checkRateLimit(keyA, { now: start }).allowed).toBe(false);
    expect(checkRateLimit(keyB, { now: start })).toEqual({
      allowed: true,
      remaining: 7,
      retryAfterSeconds: 0,
    });

    clearRateLimit(keyA);
    expect(checkRateLimit(keyA, { now: start }).remaining).toBe(8);
    expect(checkRateLimit(keyB, { now: start }).remaining).toBe(7);
  });

  it("supports custom limits, windows, and stays locked when extra failures are recorded", () => {
    const start = 1_000_000;
    const key = "custom:key";

    recordFailedAttempt(key, { maxAttempts: 2, windowMs: 10_000, now: start });
    recordFailedAttempt(key, { maxAttempts: 2, windowMs: 10_000, now: start + 2_000 });
    const third = recordFailedAttempt(key, { maxAttempts: 2, windowMs: 10_000, now: start + 4_000 });
    expect(third).toEqual({ allowed: false, remaining: 0, retryAfterSeconds: 8 });

    expect(checkRateLimit(key, { maxAttempts: 2, windowMs: 10_000, now: start + 10_500 })).toEqual({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 2,
    });

    expect(checkRateLimit(key, { maxAttempts: 2, windowMs: 10_000, now: start + 12_000 })).toEqual({
      allowed: true,
      remaining: 1,
      retryAfterSeconds: 0,
    });
  });

  it("prunes stale buckets across elapsed intervals without affecting active buckets", () => {
    const start = 10_000_000;
    recordFailedAttempt("stale:key", { windowMs: 60_000, now: start });
    recordFailedAttempt("active:key", { windowMs: 10 * 60 * 1000, now: start + 6 * 60 * 1000 });

    expect(checkRateLimit("stale:key", { windowMs: 60_000, now: start + 7 * 60 * 1000 }).remaining).toBe(8);
    expect(checkRateLimit("active:key", { windowMs: 10 * 60 * 1000, now: start + 7 * 60 * 1000 }).remaining).toBe(7);
  });

  it("ignores both x-forwarded-for and x-real-ip unless TRUST_PROXY=1", () => {
    const prev = process.env.TRUST_PROXY;
    try {
      delete process.env.TRUST_PROXY;
      expect(
        clientIpFromHeaders(new Headers({ "x-forwarded-for": "203.0.113.7" })),
      ).toBe("local");
      expect(
        clientIpFromHeaders(new Headers({ "x-real-ip": "198.51.100.9" })),
      ).toBe("local");
      expect(
        clientIpFromHeaders(
          new Headers({ "x-forwarded-for": "203.0.113.7", "x-real-ip": "198.51.100.9" }),
        ),
      ).toBe("local");
      expect(clientIpFromHeaders(new Headers())).toBe("local");

      process.env.TRUST_PROXY = "0";
      expect(
        clientIpFromHeaders(
          new Headers({ "x-forwarded-for": "203.0.113.8", "x-real-ip": "198.51.100.10" }),
        ),
      ).toBe("local");

      process.env.TRUST_PROXY = "1";
      expect(
        clientIpFromHeaders(new Headers({ "x-forwarded-for": " 203.0.113.7 , 198.51.100.2 " })),
      ).toBe("203.0.113.7");
      expect(clientIpFromHeaders(new Headers({ "x-forwarded-for": "203.0.113.7:54321" }))).toBe(
        "203.0.113.7",
      );
      expect(clientIpFromHeaders(new Headers({ "x-forwarded-for": "[2001:db8::1]:443" }))).toBe(
        "2001:db8::1",
      );
      expect(clientIpFromHeaders(new Headers({ "x-forwarded-for": "2001:db8::5" }))).toBe(
        "2001:db8::5",
      );
      expect(
        clientIpFromHeaders(new Headers({ "x-real-ip": "198.51.100.11" })),
      ).toBe("198.51.100.11");
      expect(
        clientIpFromHeaders(
          new Headers({ "x-forwarded-for": "not an ip!", "x-real-ip": "198.51.100.9" }),
        ),
      ).toBe("198.51.100.9");
    } finally {
      if (prev === undefined) delete process.env.TRUST_PROXY;
      else process.env.TRUST_PROXY = prev;
    }
  });
});
