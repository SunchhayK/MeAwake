/**
 * Graceful Web Push helpers with zero external npm dependencies.
 * Validates stored browser PushSubscription payloads and safely no-ops when
 * VAPID keys are unconfigured, during tests, or when no push transport is installed.
 */

import type { StoredPushSubscription } from "@/db/schema";
import { badRequest } from "./errors";

export type { StoredPushSubscription } from "@/db/schema";

const MAX_ENDPOINT_LENGTH = 2048;
const BASE64URL_RE = /^[A-Za-z0-9\-_]+=*$/;

export interface PushPayload {
  title: string;
  body: string;
  tag?: string;
  url?: string;
}

export interface PushSendResult {
  sent: boolean;
  reason?: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Validates a browser PushSubscription#toJSON() payload. Throws ApiError(400) if invalid. */
export function parsePushSubscription(raw: unknown): StoredPushSubscription {
  if (!isPlainObject(raw)) {
    throw badRequest("Push subscription must be a JSON object.");
  }

  const endpoint = raw.endpoint;
  if (typeof endpoint !== "string" || endpoint.trim().length === 0 || endpoint.length > MAX_ENDPOINT_LENGTH) {
    throw badRequest("Push subscription endpoint is required.");
  }

  const trimmedEndpoint = endpoint.trim();
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmedEndpoint);
  } catch {
    throw badRequest("Push subscription endpoint must be a valid URL.");
  }
  if (parsedUrl.protocol !== "https:") {
    throw badRequest("Push subscription endpoint must use https.");
  }

  const rawExpiration = raw.expirationTime;
  let expirationTime: number | null = null;
  if (rawExpiration !== undefined && rawExpiration !== null) {
    if (typeof rawExpiration !== "number" || !Number.isFinite(rawExpiration) || rawExpiration < 0) {
      throw badRequest("Push subscription expirationTime must be a non-negative number or null.");
    }
    expirationTime = rawExpiration;
  }

  const keys = raw.keys;
  if (!isPlainObject(keys)) {
    throw badRequest("Push subscription keys are required.");
  }

  const p256dh = keys.p256dh;
  if (
    typeof p256dh !== "string" ||
    p256dh.length < 16 ||
    p256dh.length > 256 ||
    !BASE64URL_RE.test(p256dh)
  ) {
    throw badRequest("Push subscription keys.p256dh is invalid.");
  }

  const auth = keys.auth;
  if (
    typeof auth !== "string" ||
    auth.length < 8 ||
    auth.length > 128 ||
    !BASE64URL_RE.test(auth)
  ) {
    throw badRequest("Push subscription keys.auth is invalid.");
  }

  return {
    endpoint: trimmedEndpoint,
    expirationTime,
    keys: { p256dh, auth },
  };
}

/** Returns true when both VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY are set. */
export function isWebPushConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  const pub = env.VAPID_PUBLIC_KEY?.trim() ?? "";
  const priv = env.VAPID_PRIVATE_KEY?.trim() ?? "";
  return pub.length > 0 && priv.length > 0;
}

/**
 * Attempts to notify a partner via Web Push without ever throwing or blocking mutations.
 * Logs and no-ops cleanly in test mode, when VAPID is unconfigured, or when no transport is installed.
 */
export async function sendPartnerPush(
  subscription: StoredPushSubscription | null | undefined,
  payload: PushPayload,
  opts: { env?: NodeJS.ProcessEnv } = {},
): Promise<PushSendResult> {
  try {
    if (!subscription) {
      return { sent: false, reason: "no_subscription" };
    }

    try {
      parsePushSubscription(subscription);
    } catch {
      console.warn("[push] skipping delivery due to invalid subscription shape", {
        tag: payload.tag,
      });
      return { sent: false, reason: "invalid_subscription" };
    }

    const title = payload.title.trim();
    const body = payload.body.trim();
    if (title.length === 0 && body.length === 0) {
      return { sent: false, reason: "empty_payload" };
    }

    const env = opts.env ?? process.env;
    if (env.NODE_ENV === "test" || Boolean(env.VITEST)) {
      return { sent: false, reason: "test_mode" };
    }

    if (!isWebPushConfigured(env)) {
      console.info("[push] VAPID keys are not configured; skipping notification", {
        tag: payload.tag,
        title,
      });
      return { sent: false, reason: "vapid_unconfigured" };
    }

    // No external web-push package is installed in this project yet; avoid faking delivery.
    console.info("[push] VAPID configured but no web-push transport installed; skipping notification", {
      tag: payload.tag,
      title,
    });
    return { sent: false, reason: "transport_unavailable" };
  } catch (error) {
    console.warn("[push] unexpected error while handling notification", error);
    return { sent: false, reason: "send_failed" };
  }
}
