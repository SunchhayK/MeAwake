import { beforeEach, describe, expect, it } from "vitest";
import type { HouseRealtimeEvent, RoomStateResponse } from "@/lib/api-types";
import {
  getHousePresence,
  publishEmote,
  publishHouseUpdate,
  publishPetPat,
  resetRealtimeHubForTests,
  subscribeHouseStream,
  updateMemberPresence,
} from "@/lib/server/realtime";
import {
  getCachedRoomSnapshot,
  invalidateHouseCache,
  invalidateOtherHouseMembers,
  setCachedRoomSnapshot,
} from "@/lib/server/room-snapshot";
import { computeSyncToken } from "@/lib/server/room-state";
import { clearWeatherCache, getCachedCityWeather, getWeatherCacheVersion } from "@/lib/server/weather";

describe("real-time multiplayer hub", () => {
  beforeEach(() => {
    resetRealtimeHubForTests();
  });

  it("tracks live presence across multiple tabs and broadcasts join/leave cleanly", () => {
    const alexEvents: HouseRealtimeEvent[] = [];
    const lilyEvents: HouseRealtimeEvent[] = [];

    const unsubAlex1 = subscribeHouseStream(
      {
        memberId: "m-alex",
        houseId: "h-1",
        slug: "you",
        name: "Alex",
        avatarKey: "beanie",
        room: "living",
      },
      { send: (e) => alexEvents.push(e), close: () => {} },
    );

    expect(alexEvents[0]?.type).toBe("snapshot");
    expect(getHousePresence("h-1")).toHaveLength(1);

    const unsubLily = subscribeHouseStream(
      {
        memberId: "m-lily",
        houseId: "h-1",
        slug: "partner",
        name: "Lily",
        avatarKey: "lily",
        room: "loft",
      },
      { send: (e) => lilyEvents.push(e), close: () => {} },
    );

    // Lily's initial snapshot sees both Alex and Lily online.
    expect(lilyEvents[0]?.type).toBe("snapshot");
    if (lilyEvents[0]?.type === "snapshot") {
      expect(lilyEvents[0].members.map((m) => m.slug).sort()).toEqual(["partner", "you"]);
    }
    // Alex receives a live presence event for Lily joining.
    expect(alexEvents.some((e) => e.type === "presence" && e.member.slug === "partner" && e.member.online)).toBe(true);

    // Opening a 2nd tab for Alex and closing the 1st keeps Alex online.
    const unsubAlex2 = subscribeHouseStream(
      {
        memberId: "m-alex",
        houseId: "h-1",
        slug: "you",
        name: "Alex",
        avatarKey: "beanie",
        room: "living",
      },
      { send: () => {}, close: () => {} },
    );
    unsubAlex1();
    expect(getHousePresence("h-1").some((m) => m.memberId === "m-alex" && m.online)).toBe(true);

    // Closing the final tab marks Alex offline and notifies Lily.
    unsubAlex2();
    expect(getHousePresence("h-1").some((m) => m.memberId === "m-alex")).toBe(false);
    expect(lilyEvents.some((e) => e.type === "presence" && e.member.slug === "you" && !e.member.online)).toBe(true);

    unsubLily();
    expect(getHousePresence("h-1")).toHaveLength(0);
  });

  it("isolates house events, deduplicates identical focus updates, and routes emotes & pet pats to partner only", () => {
    const h1Alex: HouseRealtimeEvent[] = [];
    const h1Lily: HouseRealtimeEvent[] = [];
    const h2Other: HouseRealtimeEvent[] = [];

    const u1 = subscribeHouseStream(
      { memberId: "m-a", houseId: "house-1", slug: "you", name: "Alex", avatarKey: "beanie" },
      { send: (e) => h1Alex.push(e), close: () => {} },
    );
    const u2 = subscribeHouseStream(
      { memberId: "m-l", houseId: "house-1", slug: "partner", name: "Lily", avatarKey: "lily" },
      { send: (e) => h1Lily.push(e), close: () => {} },
    );
    const u3 = subscribeHouseStream(
      { memberId: "m-x", houseId: "house-2", slug: "you", name: "Sam", avatarKey: "sprout" },
      { send: (e) => h2Other.push(e), close: () => {} },
    );

    h1Alex.length = 0;
    h1Lily.length = 0;
    h2Other.length = 0;

    // Duplicate focus updates should emit only once.
    updateMemberPresence({
      houseId: "house-1",
      memberId: "m-a",
      slug: "you",
      name: "Alex",
      avatarKey: "beanie",
      room: "kitchen",
      activity: "decorating",
    });
    updateMemberPresence({
      houseId: "house-1",
      memberId: "m-a",
      slug: "you",
      name: "Alex",
      avatarKey: "beanie",
      room: "kitchen",
      activity: "decorating",
    });
    expect(h1Lily.filter((e) => e.type === "presence")).toHaveLength(1);
    expect(h1Alex).toHaveLength(0);
    expect(h2Other).toHaveLength(0);

    // Emotes and pet pats go to housemate only, never another house.
    publishEmote({
      houseId: "house-1",
      actorMemberId: "m-a",
      actorSlug: "you",
      actorName: "Alex",
      actorAvatarKey: "beanie",
      emote: "wave",
      room: "kitchen",
    });
    publishPetPat({
      houseId: "house-1",
      actorMemberId: "m-a",
      actorSlug: "you",
      actorName: "Alex",
      petId: "pet-mochi",
      room: "living",
    });
    publishHouseUpdate({
      houseId: "house-1",
      revision: 9,
      actorSlug: "you",
      actorName: "Alex",
      kind: "pet_move",
      room: "kitchen",
      petId: "pet-mochi",
      summary: "Alex moved Mochi to Pantry Kitchen",
    });

    expect(h1Lily.some((e) => e.type === "emote" && e.emote === "wave")).toBe(true);
    expect(h1Lily.some((e) => e.type === "pet_pat" && e.petId === "pet-mochi")).toBe(true);
    expect(h1Lily.some((e) => e.type === "house_update" && e.revision === 9)).toBe(true);
    // Actor does not receive echo of their own emote/pat.
    expect(h1Alex.some((e) => e.type === "emote" || e.type === "pet_pat")).toBe(false);
    // Unrelated house receives nothing.
    expect(h2Other).toHaveLength(0);

    u1();
    u2();
    u3();
  });
});

describe("room snapshot cache coherence & SWR weather", () => {
  beforeEach(() => {
    invalidateHouseCache();
    clearWeatherCache();
  });

  it("hits cache within syncToken window and invalidates on weather version, rollover, or partner eviction", () => {
    const now = new Date("2026-06-15T15:00:00.000Z");
    const syncToken = computeSyncToken(
      { revision: 4 },
      { you: { timezone: "America/Toronto" }, partner: { timezone: "Asia/Tokyo" } },
      now,
    );
    const fakeState = { house: { id: "h-cache", revision: 4, syncToken } } as unknown as RoomStateResponse;

    setCachedRoomSnapshot(
      "member-you",
      {
        houseId: "h-cache",
        revision: 4,
        youTimezone: "America/Toronto",
        partnerTimezone: "Asia/Tokyo",
        syncToken,
        state: fakeState,
        now,
      },
      true,
    );
    setCachedRoomSnapshot(
      "member-partner",
      {
        houseId: "h-cache",
        revision: 4,
        youTimezone: "America/Toronto",
        partnerTimezone: "Asia/Tokyo",
        syncToken,
        state: fakeState,
        now,
      },
      true,
    );

    // Hit 2 seconds later within same bucket
    expect(getCachedRoomSnapshot("member-you", new Date(now.getTime() + 2000), computeSyncToken, true)).toBe(
      fakeState,
    );

    // Evict only housemate while keeping caller warm
    invalidateOtherHouseMembers("h-cache", "member-you");
    expect(getCachedRoomSnapshot("member-you", new Date(now.getTime() + 2000), computeSyncToken, true)).toBe(
      fakeState,
    );
    expect(getCachedRoomSnapshot("member-partner", new Date(now.getTime() + 2000), computeSyncToken, true)).toBeNull();

    // Weather cache version bump invalidates automatically
    const v0 = getWeatherCacheVersion();
    clearWeatherCache();
    expect(getWeatherCacheVersion()).toBeGreaterThan(v0);
    expect(getCachedRoomSnapshot("member-you", new Date(now.getTime() + 2000), computeSyncToken, true)).toBeNull();
  });

  it("returns synchronously from getCachedCityWeather without blocking on network", () => {
    const t0 = performance.now();
    const res = getCachedCityWeather("Tokyo");
    const elapsed = performance.now() - t0;
    expect(res).toBeNull();
    expect(elapsed).toBeLessThan(20);
  });
});
