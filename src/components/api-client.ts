"use client";

/** Thin JSON fetch wrapper for the MeAwake route handlers. */

export class ApiRequestError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
  }
}

type Method = "GET" | "POST" | "PATCH";

const REQUEST_TIMEOUT_MS = 15_000;

export async function apiRequest<T>(path: string, method: Method = "GET", body?: unknown): Promise<T> {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      cache: "no-store",
      credentials: "same-origin",
      signal: controller?.signal,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiRequestError(0, "Can't reach the room right now. Check your connection.");
  } finally {
    if (timer) clearTimeout(timer);
  }

  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const record = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
    const message =
      (typeof record.error === "string" && record.error) ||
      (typeof record.message === "string" && record.message) ||
      `Request failed (${res.status}).`;
    throw new ApiRequestError(res.status, message);
  }
  return data as T;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong. Try again?";
}

/**
 * Resolve a stored photo key to an image URL. Data URLs and absolute paths are
 * used as-is; bare keys are served by the photos route.
 */
export function photoSrc(photoKey: string): string {
  if (/^(data:|https?:|blob:|\/)/.test(photoKey)) return photoKey;
  return `/api/photos/${encodeURIComponent(photoKey)}`;
}
