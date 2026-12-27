/** Small helpers shared by the App Router route handlers. */

import { NextResponse } from "next/server";
import type { HouseMember } from "@/db/schema";
import { getCurrentPartner } from "@/lib/auth";
import { ApiError, badRequest, unauthorized } from "./errors";

/** Photos are capped at ~800 KB decoded, so 2 MB of JSON leaves ample headroom. */
export const MAX_JSON_BODY_BYTES = 2 * 1024 * 1024;

export function jsonError(
  status: number,
  message: string,
  extraHeaders?: Record<string, string>,
  extraBody?: Record<string, unknown>,
): NextResponse {
  return NextResponse.json(
    { error: message, ...extraBody },
    { status, headers: { "Cache-Control": "no-store", ...extraHeaders } },
  );
}

export function jsonOk<T>(data: T, status = 200): NextResponse {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

/** Parses a JSON body with a size limit. An empty body parses as `{}` when allowed. */
export async function readJson(request: Request, options: { allowEmpty?: boolean } = {}): Promise<unknown> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > MAX_JSON_BODY_BYTES) throw new ApiError(413, "Request is too large.");
  const text = await request.text();
  if (text.length > MAX_JSON_BODY_BYTES) throw new ApiError(413, "Request is too large.");
  if (text.trim().length === 0) {
    if (options.allowEmpty) return {};
    throw badRequest("Request body is required.");
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw badRequest("Request body must be valid JSON.");
  }
}

export async function requirePartner(): Promise<HouseMember> {
  const member = await getCurrentPartner();
  if (!member) throw unauthorized();
  return member;
}

/** Runs a handler and maps ApiError to its status; anything else is a logged 500. */
export async function handle(fn: () => Promise<NextResponse>): Promise<NextResponse> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof ApiError) return jsonError(error.status, error.message);
    console.error("[api] unexpected error", error);
    return jsonError(500, "Something went wrong. Please try again.");
  }
}
