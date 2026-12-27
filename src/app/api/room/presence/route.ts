import type { LiveEmoteKind, PresenceActivity } from "@/lib/api-types";
import { isRoomId, wingForRoom, type WingId } from "@/lib/room-slots";
import { badRequest } from "@/lib/server/errors";
import { handle, jsonError, jsonOk, readJson, requirePartner } from "@/lib/server/http";
import { checkRateLimit, recordFailedAttempt } from "@/lib/server/rate-limit";
import { publishEmote, publishPetPat, updateMemberPresence } from "@/lib/server/realtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_ACTIVITIES = new Set<PresenceActivity>([
  "viewing",
  "decorating",
  "prompt",
  "pantry",
  "gifts",
  "shop",
  "adoption",
  "memories",
  "journey",
  "quests",
  "pet",
]);

const ALLOWED_EMOTES = new Set<LiveEmoteKind>(["wave", "heart", "hug", "sparkle", "music"]);
const ALLOWED_WINGS = new Set<WingId>(["cottage", "annex"]);

const PRESENCE_RATE_OPTS = { maxAttempts: 40, windowMs: 15_000 };

export async function POST(request: Request) {
  return handle(async () => {
    const member = await requirePartner();
    const rateKey = `presence:${member.id}`;
    const limit = checkRateLimit(rateKey, PRESENCE_RATE_OPTS);
    if (!limit.allowed) {
      return jsonError(429, "Slow down a tiny bit!", {
        "Retry-After": String(limit.retryAfterSeconds),
      });
    }
    recordFailedAttempt(rateKey, PRESENCE_RATE_OPTS);

    const raw = await readJson(request);
    if (!raw || typeof raw !== "object") throw badRequest("Invalid presence payload.");
    const body = raw as Record<string, unknown>;
    const action = body.action;

    if (action === "focus") {
      const room = body.room;
      if (typeof room !== "string" || !isRoomId(room)) {
        throw badRequest("Valid room is required.");
      }
      const rawActivity = typeof body.activity === "string" ? body.activity : "viewing";
      if (!ALLOWED_ACTIVITIES.has(rawActivity as PresenceActivity)) {
        throw badRequest("Invalid presence activity.");
      }
      const rawWing = typeof body.wing === "string" && ALLOWED_WINGS.has(body.wing as WingId)
        ? (body.wing as WingId)
        : wingForRoom(room);

      const presence = updateMemberPresence({
        houseId: member.houseId,
        memberId: member.id,
        slug: member.slug,
        name: member.name,
        avatarKey: member.avatarKey,
        room,
        wing: rawWing,
        activity: rawActivity as PresenceActivity,
      });
      return jsonOk({ ok: true, presence });
    }

    if (action === "emote") {
      const emote = body.emote;
      if (typeof emote !== "string" || !ALLOWED_EMOTES.has(emote as LiveEmoteKind)) {
        throw badRequest("Unsupported emote.");
      }
      const room = typeof body.room === "string" && isRoomId(body.room) ? body.room : "living";
      const wing = typeof body.wing === "string" && ALLOWED_WINGS.has(body.wing as WingId)
        ? (body.wing as WingId)
        : wingForRoom(room);

      publishEmote({
        houseId: member.houseId,
        actorMemberId: member.id,
        actorSlug: member.slug,
        actorName: member.name,
        actorAvatarKey: member.avatarKey,
        emote: emote as LiveEmoteKind,
        room,
        wing,
      });
      return jsonOk({ ok: true });
    }

    if (action === "pet_pat") {
      const petId = body.petId;
      if (typeof petId !== "string" || petId.trim().length === 0 || petId.length > 64) {
        throw badRequest("Valid petId is required.");
      }
      const room = typeof body.room === "string" && isRoomId(body.room) ? body.room : "living";
      publishPetPat({
        houseId: member.houseId,
        actorMemberId: member.id,
        actorSlug: member.slug,
        actorName: member.name,
        petId: petId.trim(),
        room,
      });
      return jsonOk({ ok: true });
    }

    throw badRequest("Unsupported presence action.");
  });
}
