/**
 * Private two-partner auth: a scrypt-hashed passcode per partner and an
 * HMAC-SHA256 signed session cookie. No public sign-up exists.
 */

import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { Partner, PartnerSlug } from "@/db/schema";

export const SESSION_COOKIE_NAME = "meawake_session";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 90; // 90 days
export const MIN_SECRET_LENGTH = 32;
export const MIN_PASSCODE_LENGTH = 4;

const SCRYPT_KEY_LENGTH = 32;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 } as const;
const PARTNER_SLUGS: readonly PartnerSlug[] = ["you", "partner"];

export interface SessionPayload {
  /** Partner id (uuid). */
  sub: string;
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
  partner: { id: string; slug: PartnerSlug },
  options: TokenOptions & { maxAgeSeconds?: number } = {},
): string {
  const secret = getSessionSecret(options.secret);
  const iat = Math.floor((options.now ?? new Date()).getTime() / 1000);
  const payload: SessionPayload = {
    sub: partner.id,
    slug: partner.slug,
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
    !isPartnerSlug(p.slug) ||
    typeof p.iat !== "number" ||
    typeof p.exp !== "number"
  ) {
    return null;
  }

  const nowSeconds = Math.floor((options.now ?? new Date()).getTime() / 1000);
  if (p.exp <= nowSeconds) return null;
  return { sub: p.sub, slug: p.slug, iat: p.iat, exp: p.exp };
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
 * Checks a partner's passcode against the database.
 * Returns the partner on success, null otherwise.
 */
export async function authenticatePartner(
  slug: string,
  passcode: string,
): Promise<Partner | null> {
  if (!isPartnerSlug(slug)) return null;
  const [{ getDb }, { partners }, { eq }] = await Promise.all([
    import("@/db"),
    import("@/db/schema"),
    import("drizzle-orm"),
  ]);
  const [partner] = await getDb().select().from(partners).where(eq(partners.slug, slug)).limit(1);
  if (!partner || !verifyPasscode(passcode, partner.passcodeHash)) return null;
  return partner;
}

/** Sets the session cookie. Call from a Server Action or Route Handler. */
export async function startSession(partner: { id: string; slug: PartnerSlug }): Promise<void> {
  const { cookies } = await import("next/headers");
  const store = await cookies();
  store.set(SESSION_COOKIE_NAME, createSessionToken(partner), sessionCookieOptions());
}

export async function endSession(): Promise<void> {
  const { cookies } = await import("next/headers");
  const store = await cookies();
  store.delete(SESSION_COOKIE_NAME);
}

/** The signed-in partner for the current request, or null. */
export async function getCurrentPartner(): Promise<Partner | null> {
  const { cookies } = await import("next/headers");
  const store = await cookies();
  const session = verifySessionToken(store.get(SESSION_COOKIE_NAME)?.value);
  if (!session) return null;

  const [{ getDb }, { partners }, { eq }] = await Promise.all([
    import("@/db"),
    import("@/db/schema"),
    import("drizzle-orm"),
  ]);
  const [partner] = await getDb()
    .select()
    .from(partners)
    .where(eq(partners.id, session.sub))
    .limit(1);
  return partner && partner.slug === session.slug ? partner : null;
}
