/**
 * Multi-tenant house auth: a scrypt-hashed passcode per house member and an
 * HMAC-SHA256 signed session cookie scoped to `{ sub, houseId, slug }`.
 */

import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { HouseMember, PartnerSlug } from "@/db/schema";

export const SESSION_COOKIE_NAME = "meawake_session";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 90; // 90 days
export const MIN_SECRET_LENGTH = 32;
export const MIN_PASSCODE_LENGTH = 4;

const SCRYPT_KEY_LENGTH = 32;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;
const PARTNER_SLUGS: readonly PartnerSlug[] = ["you", "partner"];

export interface SessionPayload {
  /** House member id (uuid). */
  sub: string;
  /** Owning house id (uuid). */
  houseId: string;
  slug: PartnerSlug;
  /** Issued-at, seconds since epoch. */
  iat: number;
  /** Expiry, seconds since epoch. */
  exp: number;
}

interface TokenOptions {
  secret?: string;
  now?: Date;
}

export function getSessionSecret(secret = process.env.SESSION_SECRET): string {
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`SESSION_SECRET must be set and at least ${MIN_SECRET_LENGTH} characters long.`);
  }
  return secret;
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

function sign(data: string, secret: string): string {
  return createHmac("sha256", secret).update(data).digest("base64url");
}

function safeEqualStrings(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function isPartnerSlug(value: unknown): value is PartnerSlug {
  return typeof value === "string" && (PARTNER_SLUGS as readonly string[]).includes(value);
}

export function createSessionToken(
  member: { id: string; houseId: string; slug: PartnerSlug },
  options: TokenOptions & { maxAgeSeconds?: number } = {},
): string {
  const secret = getSessionSecret(options.secret);
  const iat = Math.floor((options.now ?? new Date()).getTime() / 1000);
  const payload: SessionPayload = {
    sub: member.id,
    houseId: member.houseId,
    slug: member.slug,
    iat,
    exp: iat + (options.maxAgeSeconds ?? SESSION_MAX_AGE_SECONDS),
  };
  const body = base64url(JSON.stringify(payload));
  return `${body}.${sign(body, secret)}`;
}

/** Returns the payload for a valid, unexpired token, otherwise null. Never throws on bad input. */
export function verifySessionToken(
  token: string | null | undefined,
  options: TokenOptions = {},
): SessionPayload | null {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, signature] = parts as [string, string];
  if (!body || !signature) return null;

  const secret = getSessionSecret(options.secret);
  if (!safeEqualStrings(signature, sign(body, secret))) return null;

  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!payload || typeof payload !== "object") return null;
  const p = payload as Record<string, unknown>;
  if (
    typeof p.sub !== "string" ||
    typeof p.houseId !== "string" ||
    p.houseId.length === 0 ||
    !isPartnerSlug(p.slug) ||
    typeof p.iat !== "number" ||
    typeof p.exp !== "number"
  ) {
    return null;
  }

  const nowSeconds = Math.floor((options.now ?? new Date()).getTime() / 1000);
  if (p.exp <= nowSeconds) return null;
  return { sub: p.sub, houseId: p.houseId, slug: p.slug, iat: p.iat, exp: p.exp };
}

/** `scrypt$<salt>$<hash>`, both base64url. */
export function hashPasscode(passcode: string): string {
  if (passcode.length < MIN_PASSCODE_LENGTH) {
    throw new Error(`Passcode must be at least ${MIN_PASSCODE_LENGTH} characters.`);
  }
  const salt = randomBytes(16);
  const hash = scryptSync(passcode.normalize("NFKC"), salt, SCRYPT_KEY_LENGTH, SCRYPT_PARAMS);
  return `scrypt$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export function verifyPasscode(passcode: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || typeof passcode !== "string") return false;
  const [scheme, saltText, hashText] = storedHash.split("$");
  if (scheme !== "scrypt" || !saltText || !hashText) return false;
  const expected = Buffer.from(hashText, "base64url");
  if (expected.length !== SCRYPT_KEY_LENGTH) return false;
  const actual = scryptSync(
    passcode.normalize("NFKC"),
    Buffer.from(saltText, "base64url"),
    SCRYPT_KEY_LENGTH,
    SCRYPT_PARAMS,
  );
  return timingSafeEqual(actual, expected);
}

export function sessionCookieOptions(maxAgeSeconds = SESSION_MAX_AGE_SECONDS) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: maxAgeSeconds,
  };
}

/**
 * Checks a house member's passcode against the database.
 * When `houseId` is omitted and exactly one house exists, authenticates against it.
 */
export async function authenticatePartner(
  slug: string,
  passcode: string,
  houseId?: string,
): Promise<HouseMember | null> {
  if (!isPartnerSlug(slug)) return null;
  const [{ getDb }, { houseMembers, houses }, { and, eq }] = await Promise.all([
    import("@/db"),
    import("@/db/schema"),
    import("drizzle-orm"),
  ]);
  const db = getDb();

  let targetHouseId = houseId;
  if (!targetHouseId) {
    const existingHouses = await db.select({ id: houses.id }).from(houses).limit(2);
    if (existingHouses.length !== 1 || !existingHouses[0]) return null;
    targetHouseId = existingHouses[0].id;
  }

  const [member] = await db
    .select()
    .from(houseMembers)
    .where(and(eq(houseMembers.houseId, targetHouseId), eq(houseMembers.slug, slug)))
    .limit(1);
  if (!member || !verifyPasscode(passcode, member.passcodeHash)) return null;
  return member;
}

/** Sets the session cookie. Call from a Server Action or Route Handler. */
export async function startSession(member: { id: string; houseId: string; slug: PartnerSlug }): Promise<void> {
  const { cookies } = await import("next/headers");
  const store = await cookies();
  store.set(SESSION_COOKIE_NAME, createSessionToken(member), sessionCookieOptions());
}

export async function endSession(): Promise<void> {
  const { cookies } = await import("next/headers");
  const store = await cookies();
  store.delete(SESSION_COOKIE_NAME);
}

/** The signed-in house member for the current request, or null. */
const AUTH_CACHE_TTL_MS = 15_000;
const AUTH_CACHE_MAX = 500;

interface AuthCacheEntry {
  member: HouseMember;
  expiresAt: number;
}

const globalForAuthCache = globalThis as unknown as {
  __meawakeAuthCache?: Map<string, AuthCacheEntry>;
};

function getAuthCache(): Map<string, AuthCacheEntry> {
  if (!globalForAuthCache.__meawakeAuthCache) {
    globalForAuthCache.__meawakeAuthCache = new Map();
  }
  return globalForAuthCache.__meawakeAuthCache;
}

function authCacheEnabled(): boolean {
  return !process.env.VITEST;
}

/** Invalidates cached auth entries for a single member, a whole house, or everyone. */
export function invalidateAuthCache(opts?: { memberId?: string; houseId?: string }): void {
  const cache = getAuthCache();
  if (!opts || (!opts.memberId && !opts.houseId)) {
    cache.clear();
    return;
  }
  for (const [key, entry] of cache) {
    if (
      (opts.memberId && entry.member.id === opts.memberId) ||
      (opts.houseId && entry.member.houseId === opts.houseId)
    ) {
      cache.delete(key);
    }
  }
}

export async function getCurrentPartner(): Promise<HouseMember | null> {
  const { cookies } = await import("next/headers");
  const store = await cookies();
  const session = verifySessionToken(store.get(SESSION_COOKIE_NAME)?.value);
  if (!session) return null;

  const cacheKey = `${session.sub}:${session.houseId}:${session.slug}`;
  const nowMs = Date.now();
  if (authCacheEnabled()) {
    const cached = getAuthCache().get(cacheKey);
    if (cached && cached.expiresAt > nowMs) {
      return cached.member;
    }
  }

  const [{ getDb }, { houseMembers }, { and, eq }] = await Promise.all([
    import("@/db"),
    import("@/db/schema"),
    import("drizzle-orm"),
  ]);
  const [member] = await getDb()
    .select()
    .from(houseMembers)
    .where(
      and(
        eq(houseMembers.id, session.sub),
        eq(houseMembers.houseId, session.houseId),
        eq(houseMembers.slug, session.slug),
      ),
    )
    .limit(1);
  if (!member) {
    getAuthCache().delete(cacheKey);
    return null;
  }
  if (authCacheEnabled()) {
    const cache = getAuthCache();
    if (cache.size >= AUTH_CACHE_MAX) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey) cache.delete(oldestKey);
    }
    cache.set(cacheKey, { member, expiresAt: nowMs + AUTH_CACHE_TTL_MS });
  }
  return member;
}
