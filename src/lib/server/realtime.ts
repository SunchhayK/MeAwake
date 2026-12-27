/**
 * Real-time multiplayer hub for MeAwake houses.
 *
 * Delivers instant (<10ms) in-process pub/sub + live co-presence over SSE, and
 * bridges across multiple Node instances with a single shared Postgres
 * LISTEN/NOTIFY connection (never holding a DB connection per SSE client).
 */

import { randomBytes } from "node:crypto";
import { Client } from "pg";
import { sql } from "drizzle-orm";
import type { AvatarKey } from "@/db/catalog";
import type { PartnerSlug } from "@/db/schema";
import type {
  HouseRealtimeEvent,
  HouseUpdateKind,
  LiveEmoteKind,
  LiveMemberPresence,
  PresenceActivity,
  RoomId,
  WingId,
} from "@/lib/api-types";
import { wingForRoom } from "@/lib/room-slots";

const PG_CHANNEL = "meawake_house_events";
const MAX_CONNECTIONS_PER_MEMBER = 5;
const MAX_NOTIFY_BYTES = 7200;

interface Subscriber {
  id: string;
  houseId: string;
  memberId: string;
  slug: PartnerSlug;
  send: (event: HouseRealtimeEvent) => void;
  close: () => void;
}

interface PresenceEntry {
  connectionIds: Set<string>;
  member: LiveMemberPresence;
}

type CacheInvalidateHook = (houseId: string, memberId?: string) => void;

interface RealtimeHubState {
  originId: string;
  subscribersByHouse: Map<string, Set<Subscriber>>;
  presenceByHouse: Map<string, Map<string, PresenceEntry>>;
  pgListener: Client | null;
  pgConnecting: boolean;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
  reconnectAttempt: number;
  invalidateHooks: Set<CacheInvalidateHook>;
}

const globalForRealtime = globalThis as unknown as {
  __meawakeRealtimeHub?: RealtimeHubState;
};

function getHub(): RealtimeHubState {
  if (!globalForRealtime.__meawakeRealtimeHub) {
    globalForRealtime.__meawakeRealtimeHub = {
      originId: randomBytes(6).toString("hex"),
      subscribersByHouse: new Map(),
      presenceByHouse: new Map(),
      pgListener: null,
      pgConnecting: false,
      reconnectTimer: null,
      reconnectAttempt: 0,
      invalidateHooks: new Set(),
    };
  }
  return globalForRealtime.__meawakeRealtimeHub;
}

/** Register a hook invoked when another Node instance notifies of a house change. */
export function registerRemoteInvalidateHook(hook: CacheInvalidateHook): () => void {
  const hub = getHub();
  hub.invalidateHooks.add(hook);
  return () => {
    hub.invalidateHooks.delete(hook);
  };
}

function hasAnySubscribers(hub: RealtimeHubState): boolean {
  for (const set of hub.subscribersByHouse.values()) {
    if (set.size > 0) return true;
  }
  return false;
}

function deliverLocal(houseId: string, event: HouseRealtimeEvent, excludeMemberId?: string): void {
  const subs = getHub().subscribersByHouse.get(houseId);
  if (!subs || subs.size === 0) return;
  for (const sub of Array.from(subs)) {
    if (excludeMemberId && sub.memberId === excludeMemberId) continue;
    try {
      sub.send(event);
    } catch {
      // Stream already closed; cleanup happens on abort.
    }
  }
}

interface WirePayload {
  originId: string;
  houseId: string;
  event: HouseRealtimeEvent;
  excludeMemberId?: string;
  invalidateMemberId?: string;
}

function ensurePgListener(): void {
  if (process.env.NODE_ENV === "test" || Boolean(process.env.VITEST)) return;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) return;

  const hub = getHub();
  if (hub.pgListener || hub.pgConnecting || !hasAnySubscribers(hub)) return;

  hub.pgConnecting = true;
  const client = new Client({ connectionString });

  const scheduleReconnect = () => {
    if (hub.pgListener === client) hub.pgListener = null;
    hub.pgConnecting = false;
    if (!hasAnySubscribers(hub)) {
      hub.reconnectAttempt = 0;
      return;
    }
    if (hub.reconnectTimer) return;
    const delay = Math.min(30_000, 1000 * 2 ** Math.min(hub.reconnectAttempt, 5));
    hub.reconnectAttempt += 1;
    hub.reconnectTimer = setTimeout(() => {
      hub.reconnectTimer = null;
      ensurePgListener();
    }, delay);
  };

  client.on("error", () => {
    client.end().catch(() => {});
    scheduleReconnect();
  });
  client.on("end", () => {
    scheduleReconnect();
  });
  client.on("notification", (msg) => {
    if (msg.channel !== PG_CHANNEL || !msg.payload) return;
    try {
      const parsed = JSON.parse(msg.payload) as WirePayload;
      if (!parsed || parsed.originId === hub.originId || !parsed.houseId || !parsed.event) return;
      if (parsed.event.type === "house_update") {
        for (const hook of hub.invalidateHooks) {
          hook(parsed.houseId, parsed.invalidateMemberId);
        }
      }
      deliverLocal(parsed.houseId, parsed.event, parsed.excludeMemberId);
    } catch {
      // Ignore malformed notification payloads.
    }
  });

  client
    .connect()
    .then(() => client.query(`LISTEN ${PG_CHANNEL}`))
    .then(() => {
      hub.pgConnecting = false;
      hub.reconnectAttempt = 0;
      if (!hasAnySubscribers(hub)) {
        client.end().catch(() => {});
        return;
      }
      hub.pgListener = client;
    })
    .catch(() => {
      client.end().catch(() => {});
      scheduleReconnect();
    });
}

function maybeStopPgListener(): void {
  const hub = getHub();
  if (hasAnySubscribers(hub)) return;
  if (hub.reconnectTimer) {
    clearTimeout(hub.reconnectTimer);
    hub.reconnectTimer = null;
  }
  const client = hub.pgListener;
  hub.pgListener = null;
  if (client) {
    client.end().catch(() => {});
  }
}

async function notifyPostgres(payload: WirePayload): Promise<void> {
  if (process.env.NODE_ENV === "test" || Boolean(process.env.VITEST)) return;
  if (!process.env.DATABASE_URL) return;
  const serialized = JSON.stringify(payload);
  if (Buffer.byteLength(serialized, "utf8") > MAX_NOTIFY_BYTES) return;
  try {
    const { getDb } = await import("@/db");
    await getDb().execute(sql`SELECT pg_notify(${PG_CHANNEL}, ${serialized})`);
  } catch {
    // Best-effort cross-instance fan-out; local subscribers already received the event.
  }
}

/** Returns all currently online members for a house. */
export function getHousePresence(houseId: string): LiveMemberPresence[] {
  const houseMap = getHub().presenceByHouse.get(houseId);
  if (!houseMap) return [];
  const list: LiveMemberPresence[] = [];
  for (const entry of houseMap.values()) {
    if (entry.connectionIds.size > 0 && entry.member.online) {
      list.push(entry.member);
    }
  }
  return list;
}

export interface SubscribeMemberInfo {
  memberId: string;
  houseId: string;
  slug: PartnerSlug;
  name: string;
  avatarKey: AvatarKey;
  room?: RoomId;
  activity?: PresenceActivity;
}

/**
 * Registers an SSE subscriber for a house, marks the member online,
 * sends an immediate `snapshot`, notifies housemates, and returns an unsubscribe cleanup.
 */
export function subscribeHouseStream(
  info: SubscribeMemberInfo,
  handlers: {
    send: (event: HouseRealtimeEvent) => void;
    close: () => void;
  },
): () => void {
  const hub = getHub();
  const connId = randomBytes(8).toString("hex");
  let houseSubs = hub.subscribersByHouse.get(info.houseId);
  if (!houseSubs) {
    houseSubs = new Set();
    hub.subscribersByHouse.set(info.houseId, houseSubs);
  }

  // Cap concurrent SSE tabs per member so runaway tabs cannot exhaust resources.
  const memberSubs = Array.from(houseSubs).filter((s) => s.memberId === info.memberId);
  if (memberSubs.length >= MAX_CONNECTIONS_PER_MEMBER) {
    const oldest = memberSubs[0];
    if (oldest) {
      houseSubs.delete(oldest);
      try {
        oldest.close();
      } catch {
        // Ignore close error on stale connection.
      }
    }
  }

  const sub: Subscriber = {
    id: connId,
    houseId: info.houseId,
    memberId: info.memberId,
    slug: info.slug,
    send: handlers.send,
    close: handlers.close,
  };
  houseSubs.add(sub);

  let housePresence = hub.presenceByHouse.get(info.houseId);
  if (!housePresence) {
    housePresence = new Map();
    hub.presenceByHouse.set(info.houseId, housePresence);
  }

  const nowIso = new Date().toISOString();
  const existing = housePresence.get(info.memberId);
  const initialRoom: RoomId = info.room ?? existing?.member.room ?? "living";
  const wasOnline = Boolean(existing && existing.connectionIds.size > 0);
  const memberPresence: LiveMemberPresence = {
    memberId: info.memberId,
    slug: info.slug,
    name: info.name,
    avatarKey: info.avatarKey,
    online: true,
    room: initialRoom,
    wing: wingForRoom(initialRoom),
    activity: info.activity ?? existing?.member.activity ?? "viewing",
    updatedAt: nowIso,
  };

  if (existing) {
    existing.connectionIds.add(connId);
    existing.member = memberPresence;
  } else {
    housePresence.set(info.memberId, {
      connectionIds: new Set([connId]),
      member: memberPresence,
    });
  }

  // Send immediate snapshot to the newly connected client.
  try {
    handlers.send({
      type: "snapshot",
      members: getHousePresence(info.houseId),
      serverTime: nowIso,
    });
  } catch {
    // Ignore if already aborted.
  }

  // Broadcast member online status to housemate(s) if newly online or state refreshed.
  if (!wasOnline) {
    const presenceEvent: HouseRealtimeEvent = {
      type: "presence",
      houseId: info.houseId,
      member: memberPresence,
      serverTime: nowIso,
    };
    deliverLocal(info.houseId, presenceEvent, info.memberId);
    void notifyPostgres({
      originId: hub.originId,
      houseId: info.houseId,
      event: presenceEvent,
      excludeMemberId: info.memberId,
    });
  }

  ensurePgListener();

  let cleanedUp = false;
  return () => {
    if (cleanedUp) return;
    cleanedUp = true;

    const subs = hub.subscribersByHouse.get(info.houseId);
    if (subs) {
      subs.delete(sub);
      if (subs.size === 0) hub.subscribersByHouse.delete(info.houseId);
    }

    const pMap = hub.presenceByHouse.get(info.houseId);
    const entry = pMap?.get(info.memberId);
    if (entry) {
      entry.connectionIds.delete(connId);
      if (entry.connectionIds.size === 0) {
        const offlineIso = new Date().toISOString();
        const offlineMember: LiveMemberPresence = {
          ...entry.member,
          online: false,
          updatedAt: offlineIso,
        };
        pMap!.delete(info.memberId);
        if (pMap!.size === 0) hub.presenceByHouse.delete(info.houseId);

        const leaveEvent: HouseRealtimeEvent = {
          type: "presence",
          houseId: info.houseId,
          member: offlineMember,
          serverTime: offlineIso,
        };
        deliverLocal(info.houseId, leaveEvent, info.memberId);
        void notifyPostgres({
          originId: hub.originId,
          houseId: info.houseId,
          event: leaveEvent,
          excludeMemberId: info.memberId,
        });
      }
    }

    maybeStopPgListener();
  };
}

/** Updates a member's active room/wing/activity and notifies their housemate if changed. */
export function updateMemberPresence(input: {
  houseId: string;
  memberId: string;
  slug: PartnerSlug;
  name: string;
  avatarKey: AvatarKey;
  room: RoomId;
  wing?: WingId;
  activity: PresenceActivity;
}): LiveMemberPresence {
  const hub = getHub();
  let pMap = hub.presenceByHouse.get(input.houseId);
  if (!pMap) {
    pMap = new Map();
    hub.presenceByHouse.set(input.houseId, pMap);
  }
  const existing = pMap.get(input.memberId);
  const wing = input.wing ?? wingForRoom(input.room);
  const nowIso = new Date().toISOString();

  const unchanged =
    existing &&
    existing.member.online &&
    existing.member.room === input.room &&
    existing.member.wing === wing &&
    existing.member.activity === input.activity &&
    existing.member.name === input.name &&
    existing.member.avatarKey === input.avatarKey;

  const nextMember: LiveMemberPresence = {
    memberId: input.memberId,
    slug: input.slug,
    name: input.name,
    avatarKey: input.avatarKey,
    online: true,
    room: input.room,
    wing,
    activity: input.activity,
    updatedAt: nowIso,
  };

  if (existing) {
    existing.member = nextMember;
  } else {
    pMap.set(input.memberId, { connectionIds: new Set(), member: nextMember });
  }

  if (!unchanged) {
    const event: HouseRealtimeEvent = {
      type: "presence",
      houseId: input.houseId,
      member: nextMember,
      serverTime: nowIso,
    };
    deliverLocal(input.houseId, event, input.memberId);
    void notifyPostgres({
      originId: hub.originId,
      houseId: input.houseId,
      event,
      excludeMemberId: input.memberId,
    });
  }

  return nextMember;
}

/** Broadcasts an ephemeral live emote (wave, heart, hug, sparkle, music) to the housemate. */
export function publishEmote(input: {
  houseId: string;
  actorMemberId: string;
  actorSlug: PartnerSlug;
  actorName: string;
  actorAvatarKey: AvatarKey;
  emote: LiveEmoteKind;
  room: RoomId;
  wing?: WingId;
}): void {
  const hub = getHub();
  const event: HouseRealtimeEvent = {
    type: "emote",
    houseId: input.houseId,
    actorSlug: input.actorSlug,
    actorName: input.actorName,
    actorAvatarKey: input.actorAvatarKey,
    emote: input.emote,
    room: input.room,
    wing: input.wing ?? wingForRoom(input.room),
    serverTime: new Date().toISOString(),
  };
  deliverLocal(input.houseId, event, input.actorMemberId);
  void notifyPostgres({
    originId: hub.originId,
    houseId: input.houseId,
    event,
    excludeMemberId: input.actorMemberId,
  });
}

/** Broadcasts a live pet pat so an online housemate sees hearts & hop on that pet immediately. */
export function publishPetPat(input: {
  houseId: string;
  actorMemberId: string;
  actorSlug: PartnerSlug;
  actorName: string;
  petId: string;
  room: RoomId;
}): void {
  const hub = getHub();
  const event: HouseRealtimeEvent = {
    type: "pet_pat",
    houseId: input.houseId,
    actorSlug: input.actorSlug,
    actorName: input.actorName,
    petId: input.petId,
    room: input.room,
    serverTime: new Date().toISOString(),
  };
  deliverLocal(input.houseId, event, input.actorMemberId);
  void notifyPostgres({
    originId: hub.originId,
    houseId: input.houseId,
    event,
    excludeMemberId: input.actorMemberId,
  });
}

/** Broadcasts a committed house mutation so connected clients sync instantaneously. */
export function publishHouseUpdate(input: {
  houseId: string;
  revision: number;
  actorSlug: PartnerSlug;
  actorName: string;
  kind: HouseUpdateKind;
  summary?: string;
  room?: RoomId;
  petId?: string;
  celebrate?: boolean;
  invalidateMemberId?: string;
}): void {
  const hub = getHub();
  const event: HouseRealtimeEvent = {
    type: "house_update",
    houseId: input.houseId,
    revision: input.revision,
    actorSlug: input.actorSlug,
    actorName: input.actorName,
    kind: input.kind,
    ...(input.summary ? { summary: input.summary } : {}),
    ...(input.room ? { room: input.room } : {}),
    ...(input.petId ? { petId: input.petId } : {}),
    ...(input.celebrate ? { celebrate: true } : {}),
    serverTime: new Date().toISOString(),
  };
  deliverLocal(input.houseId, event);
  void notifyPostgres({
    originId: hub.originId,
    houseId: input.houseId,
    event,
    invalidateMemberId: input.invalidateMemberId,
  });
}

/** Test-only reset helper for deterministic unit tests. */
export function resetRealtimeHubForTests(): void {
  const hub = getHub();
  for (const subs of hub.subscribersByHouse.values()) {
    for (const sub of subs) {
      try {
        sub.close();
      } catch {
        // Ignore.
      }
    }
  }
  hub.subscribersByHouse.clear();
  hub.presenceByHouse.clear();
  maybeStopPgListener();
}
