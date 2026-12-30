"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AVATAR_ASSET_PATH } from "@/db/catalog";
import type {
  AvatarKey,
  HiddenGiftSummaryDTO,
  LiveEmoteKind,
  LiveMemberPresence,
  MovePetResponse,
  MutationResponse,
  PendingInviteDTO,
  PetDTO,
  PresenceActivity,
  RoomItemDTO,
  RoomStateResponse,
  RoomUnchangedResponse,
} from "@/lib/api-types";
import { getDuckDialogue, getEvergreenDialogue, type CountdownPhase } from "@/lib/game/countdown";
import { SPECIES_CATALOG } from "@/lib/pets";
import {
  ROOMS,
  ROOM_SLOTS,
  itemSlotKind,
  wingForRoom,
  type RoomId,
  type RoomSlot,
  type WingId,
} from "@/lib/room-slots";
import type { ActionKind } from "./ActionModals";
import { ApiRequestError, apiRequest, errorMessage } from "./api-client";
import { msUntilNextCycleReset } from "./diegetic-helpers";
import { HouseSheet } from "./HouseSheet";
import { CopyInviteButton, useInviteUrl } from "./invite-ui";
import {
  ANNEX_FLOOR_ORDER,
  IsometricRoomStage,
  STACKED_FLOOR_ORDER,
  WarmEggCard,
  type HouseSheetKind,
  type PetMoveIntent,
  type StagePop,
} from "./IsometricRoomStage";
import { PixelButton, PixelImg, PixelStyles } from "./pixel-ui";
import {
  isSfxMuted,
  playChime,
  playDoorStep,
  playFeastFanfare,
  playGiftChime,
  playLevelUp,
  playPourKibble,
  playTap,
  setSfxMuted,
} from "./sound-fx";
import {
  useHouseRealtime,
  type IncomingEmote,
  type IncomingHouseUpdate,
  type IncomingPetPat,
} from "./useHouseRealtime";

function SheetSkeleton() {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
      <div className="h-7 w-7 animate-pulse rounded-full border-2 border-ink bg-butter" />
      <p className="font-pixel text-[11px] text-ink/60">Opening…</p>
    </div>
  );
}

// Code-split all 10 modal/sheet views out of the initial route bundle.
const ActionModals = dynamic(() => import("./ActionModals").then((m) => m.ActionModals), {
  ssr: false,
});
const AdoptionBasketSheet = dynamic(
  () => import("./AdoptionBasketSheet").then((m) => m.AdoptionBasketSheet),
  { ssr: false, loading: SheetSkeleton },
);
const HideGiftSheet = dynamic(() => import("./HideGiftSheet").then((m) => m.HideGiftSheet), {
  ssr: false,
  loading: SheetSkeleton,
});
const MemoriesTab = dynamic(() => import("./MemoriesTab").then((m) => m.MemoriesTab), {
  ssr: false,
  loading: SheetSkeleton,
});
const MilestonesTab = dynamic(() => import("./MilestonesTab").then((m) => m.MilestonesTab), {
  ssr: false,
  loading: SheetSkeleton,
});
const PantryFeastSheet = dynamic(
  () => import("./PantryFeastSheet").then((m) => m.PantryFeastSheet),
  { ssr: false, loading: SheetSkeleton },
);
const PetStatusSheet = dynamic(() => import("./PetStatusSheet").then((m) => m.PetStatusSheet), {
  ssr: false,
  loading: SheetSkeleton,
});
const QuestsSheet = dynamic(() => import("./QuestsSheet").then((m) => m.QuestsSheet), {
  ssr: false,
  loading: SheetSkeleton,
});
const ShopTab = dynamic(() => import("./ShopTab").then((m) => m.ShopTab), {
  ssr: false,
  loading: SheetSkeleton,
});
const SlotPickerSheet = dynamic(
  () => import("./SlotPickerSheet").then((m) => m.SlotPickerSheet),
  { ssr: false },
);

const LIVE_SAFETY_POLL_MS = 60_000;
const FALLBACK_POLL_MS = 12_000;
const PET_THROTTLE_MS = 1500;
const HATCH_MS = 2600;

const COTTAGE_TOP_DOWN: readonly RoomId[] = ["garden", "loft", "living"];
const ANNEX_TOP_DOWN: readonly RoomId[] = ["observatory", "kitchen", "courtyard"];
const ALL_FLOORS_TOP_DOWN: readonly RoomId[] = [...COTTAGE_TOP_DOWN, ...ANNEX_TOP_DOWN];

const PHASE_ICON: Record<CountdownPhase, string> = {
  settling_in: "❄️",
  mid_trip: "🍁",
  counting_down: "📅",
  final_stretch: "🧳",
  final_24h: "🎫",
  reunion: "🎉",
};

const SHEET_META: Record<HouseSheetKind, { title: string; icon: string }> = {
  memories: { title: "Memories", icon: "📔" },
  shop: { title: "Shop & Wardrobe", icon: "🛍️" },
  journey: { title: "Journey & Chapters", icon: "🗺️" },
  quests: { title: "Calendar & Quests", icon: "📅" },
  pet: { title: "Companions", icon: "🐥" },
  adoption: { title: "Adoption Basket", icon: "🧺" },
  pantry: { title: "Pantry & Feast", icon: "🧺" },
  gifts: { title: "Hidden Gifts", icon: "🎁" },
};

const QUICK_EMOTES: readonly { kind: LiveEmoteKind; emoji: string; label: string }[] = [
  { kind: "wave", emoji: "👋", label: "Wave" },
  { kind: "heart", emoji: "💛", label: "Love" },
  { kind: "hug", emoji: "🫂", label: "Hug" },
  { kind: "sparkle", emoji: "✨", label: "Sparkle" },
  { kind: "music", emoji: "🎵", label: "Jam" },
];

const ACTIVITY_LABELS: Readonly<Record<PresenceActivity, string | null>> = {
  viewing: null,
  decorating: "Decorating 🪄",
  prompt: "Prompt 💌",
  pantry: "Pantry 🧺",
  gifts: "Hiding gift 🎁",
  shop: "Shopping 🛍️",
  adoption: "Basket 🧺",
  memories: "Memories 📔",
  journey: "Chapters 🗺️",
  quests: "Quests 📅",
  pet: "Pets 🐾",
};

function guessAwakeStatus(timeZone: string): "awake" | "asleep" {
  try {
    const hourStr = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      hourCycle: "h23",
    }).format(new Date());
    const hour = Number(hourStr);
    if (Number.isFinite(hour)) return hour >= 6 && hour < 23 ? "awake" : "asleep";
  } catch {
    // Fallback to local clock.
  }
  const h = new Date().getHours();
  return h >= 6 && h < 23 ? "awake" : "asleep";
}

export function shouldAcceptPolledState(input: {
  versionAtStart: number;
  currentVersion: number;
  prevRevision: number;
  nextRevision: number;
}): boolean {
  if (input.currentVersion !== input.versionAtStart) return false;
  if (input.nextRevision < input.prevRevision) return false;
  return true;
}

function petDisplayName(pet: PetDTO): string {
  return (
    pet.name?.trim() ||
    (pet.species === "duck" && pet.stage === "egg" ? "Egg" : SPECIES_CATALOG[pet.species].label)
  );
}

function formatRelativeSeen(iso: string | null): string {
  if (!iso) return "Not visited yet";
  const diffMs = Math.max(0, Date.now() - new Date(iso).getTime());
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

function buildInitialPetRoomMap(initialRoom: RoomStateResponse | null): Map<string, RoomId> {
  const map = new Map<string, RoomId>();
  if (!initialRoom) return map;
  for (const p of initialRoom.pets) {
    map.set(p.id, p.isStarter && p.stage === "egg" ? "living" : p.room);
  }
  return map;
}

export interface MeAwakeAppProps {
  initialRoom?: RoomStateResponse | null;
}

export function MeAwakeApp({ initialRoom = null }: MeAwakeAppProps) {
  const router = useRouter();
  const [room, setRoom] = useState<RoomStateResponse | null>(initialRoom);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [decorateMode, setDecorateMode] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<RoomSlot | null>(null);
  const [sheet, setSheet] = useState<HouseSheetKind | null>(null);
  const [action, setAction] = useState<ActionKind | null>(null);
  const [selectedPetId, setSelectedPetId] = useState<string | null>(() => {
    if (!initialRoom) return null;
    const starter = initialRoom.pets.find((p) => p.isStarter) ?? initialRoom.pets[0];
    return starter?.id ?? null;
  });
  const [activeWing, setActiveWing] = useState<WingId>(() => {
    if (!initialRoom) return "cottage";
    const startFloor: RoomId =
      initialRoom.couple.petStage === "egg" ? "living" : initialRoom.couple.petRoom;
    return wingForRoom(startFloor);
  });
  const [isWide, setIsWide] = useState(false);
  const [sideBySidePref, setSideBySidePref] = useState(true);
  const [armedTreatId, setArmedTreatId] = useState<string | null>(null);
  const [giftDraft, setGiftDraft] = useState<{ room: RoomId; hotspotKey: string } | null>(null);
  const [revealedGift, setRevealedGift] = useState<HiddenGiftSummaryDTO | null>(null);
  const [presenceMenuOpen, setPresenceMenuOpen] = useState(false);

  const [speech, setSpeech] = useState<{
    text: string;
    key: number;
    cta?: "shop" | "journey" | "decorate";
  } | null>(null);
  const [pops, setPops] = useState<StagePop[]>([]);
  const [reactKey, setReactKey] = useState(0);
  const [feedReactKey, setFeedReactKey] = useState(0);
  const [confettiKey, setConfettiKey] = useState(0);
  const [hatching, setHatching] = useState(false);
  const [toast, setToast] = useState<{ text: string; key: number } | null>(null);
  const [muted, setMuted] = useState(false);
  const [remotePetPat, setRemotePetPat] = useState<{
    petId: string;
    actorName: string;
    key: number;
  } | null>(null);
  const [liveEmoteBurst, setLiveEmoteBurst] = useState<{
    id: number;
    emote: LiveEmoteKind;
    actorName: string;
    actorAvatarKey: AvatarKey;
    room: RoomId;
    wing: WingId;
  } | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const didInitialScrollRef = useRef(false);
  const revisionRef = useRef<number | null>(initialRoom?.house?.revision ?? null);
  const lastSyncTokenRef = useRef<string | null>(initialRoom?.house?.syncToken ?? null);
  const lastLoadedAtRef = useRef<number>(initialRoom ? Date.now() : 0);
  const prevPetRoomsRef = useRef<Map<string, RoomId>>(buildInitialPetRoomMap(initialRoom));
  const inFlightMoveRef = useRef(0);
  const quickPourPendingRef = useRef(false);
  const mutationVersionRef = useRef(0);
  const lastRealtimeToastAtRef = useRef<number>(0);
  const emoteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const floorRatiosRef = useRef<Record<RoomId, number>>({
    garden: 0,
    loft: 0,
    living: 0,
    observatory: 0,
    kitchen: 0,
    courtyard: 0,
  });
  const [visibleFloors, setVisibleFloors] = useState<Record<RoomId, boolean>>({
    garden: false,
    loft: false,
    living: true,
    observatory: false,
    kitchen: false,
    courtyard: false,
  });
  const [mostVisibleFloor, setMostVisibleFloor] = useState<RoomId>(() =>
    initialRoom && initialRoom.couple.petStage !== "egg" ? initialRoom.couple.petRoom : "living",
  );

  const sideBySide = isWide && sideBySidePref;

  const selectedPet: PetDTO | null = useMemo(() => {
    if (!room || room.pets.length === 0) return null;
    if (selectedPetId) {
      const hit = room.pets.find((p) => p.id === selectedPetId);
      if (hit) return hit;
    }
    return room.pets.find((p) => p.isStarter) ?? room.pets[0] ?? null;
  }, [room, selectedPetId]);

  const effectiveSelectedRoom: RoomId = useMemo(() => {
    if (!room) return "living";
    if (!selectedPet)
      return room.couple.petStage === "egg" || hatching ? "living" : room.couple.petRoom;
    if (selectedPet.isStarter && (selectedPet.stage === "egg" || hatching)) return "living";
    return selectedPet.room;
  }, [room, selectedPet, hatching]);

  useEffect(() => {
    setMuted(isSfxMuted());
  }, []);

  // Track wide desktop viewport (>= 900px) to default to side-by-side 2-wing homestead view
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(min-width: 900px)");
    setIsWide(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setIsWide(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const toggleMuted = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      setSfxMuted(next);
      if (!next) playTap();
      return next;
    });
  }, []);

  const toggleDecorate = useCallback((next?: boolean) => {
    setDecorateMode((prev) => {
      const target = typeof next === "boolean" ? next : !prev;
      if (!target) setSelectedSlot(null);
      return target;
    });
  }, []);

  const syncPetRoomTracking = useCallback((next: RoomStateResponse) => {
    revisionRef.current = next.house?.revision ?? null;
    lastSyncTokenRef.current = next.house?.syncToken ?? null;
    lastLoadedAtRef.current = Date.now();
    const map = new Map<string, RoomId>();
    for (const p of next.pets) {
      map.set(p.id, p.isStarter && p.stage === "egg" ? "living" : p.room);
    }
    prevPetRoomsRef.current = map;
  }, []);

  const syncState = useCallback(
    (next: RoomStateResponse) => {
      mutationVersionRef.current += 1;
      syncPetRoomTracking(next);
      setRoom(next);
    },
    [syncPetRoomTracking],
  );

  const scrollToFloor = useCallback(
    (floorId: RoomId, behavior: ScrollBehavior = "smooth") => {
      const scroller = scrollRef.current;
      if (!scroller) return;
      const targetWing = wingForRoom(floorId);
      const selector = sideBySide
        ? `[data-floor-id="${floorId}"]`
        : `[data-wing-panel="${targetWing}"] [data-floor-id="${floorId}"]`;
      const el = scroller.querySelector<HTMLElement>(selector);
      if (!el) return;
      const sRect = scroller.getBoundingClientRect();
      const eRect = el.getBoundingClientRect();
      const targetTop =
        scroller.scrollTop + (eRect.top - sRect.top) - (scroller.clientHeight - eRect.height) / 2;
      const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      const clampedTop = Math.max(0, Math.min(maxTop, targetTop));
      const reduced =
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      scroller.scrollTo({ top: clampedTop, behavior: reduced ? "instant" : behavior });
    },
    [sideBySide],
  );

  const focusRoom = useCallback(
    (roomId: RoomId, behavior: ScrollBehavior = "smooth") => {
      const wing = wingForRoom(roomId);
      if (!sideBySide && activeWing !== wing) {
        setActiveWing(wing);
      }
      requestAnimationFrame(() => scrollToFloor(roomId, behavior));
    },
    [activeWing, scrollToFloor, sideBySide],
  );

  const countdownTaps = useRef(0);
  const lastPetAt = useRef(0);

  const say = useCallback(
    (text: string, cta?: "shop" | "journey" | "decorate") =>
      setSpeech({ text, key: Date.now() + Math.random(), cta }),
    [],
  );
  const showToast = useCallback((text: string) => setToast({ text, key: Date.now() }), []);
  const handleAuthError = useCallback(
    (e: unknown) => {
      if (e instanceof ApiRequestError && e.status === 401) {
        router.replace("/login");
        return true;
      }
      return false;
    },
    [router],
  );

  // Composite syncToken / revision loader with stale-revision and in-flight mutation guards.
  const load = useCallback(
    async (opts?: { force?: boolean; suppressMoveToast?: boolean }) => {
      const versionAtStart = mutationVersionRef.current;
      const token = opts?.force ? null : lastSyncTokenRef.current;
      const rev = opts?.force ? null : revisionRef.current;
      const url = token
        ? `/api/room?sinceToken=${encodeURIComponent(token)}`
        : rev !== null
          ? `/api/room?sinceRev=${rev}`
          : "/api/room";
      try {
        const data = await apiRequest<RoomStateResponse | RoomUnchangedResponse>(url);
        if (mutationVersionRef.current !== versionAtStart) return;
        if ("unchanged" in data && data.unchanged) {
          if (typeof data.revision === "number") revisionRef.current = data.revision;
          if (data.syncToken) lastSyncTokenRef.current = data.syncToken;
          return;
        }

        const next = data as RoomStateResponse;
        const nextRev = next.house?.revision;
        const prevRev = revisionRef.current;
        if (
          !shouldAcceptPolledState({
            versionAtStart,
            currentVersion: mutationVersionRef.current,
            prevRevision: prevRev ?? -1,
            nextRevision: typeof nextRev === "number" ? nextRev : prevRev ?? -1,
          })
        ) {
          return;
        }

        const suppressMoveToast =
          opts?.suppressMoveToast || Date.now() - lastRealtimeToastAtRef.current < 1500;
        const prevMap = prevPetRoomsRef.current;
        if (!suppressMoveToast && prevMap.size > 0) {
          const other =
            next.currentPartner.slug === "you" ? next.partners.partner : next.partners.you;
          const otherFirst = other.name.split(/\s+/)[0] || other.name;
          for (const p of next.pets) {
            const prevRoom = prevMap.get(p.id);
            const nextRoom = p.isStarter && p.stage === "egg" ? "living" : p.room;
            if (
              prevRoom !== undefined &&
              prevRoom !== nextRoom &&
              p.movedBy &&
              p.movedBy !== next.currentPartner.slug
            ) {
              showToast(`${otherFirst} moved ${petDisplayName(p)} to ${ROOMS[nextRoom].label} 🐾`);
              break;
            }
          }
        }

        syncPetRoomTracking(next);
        setRoom(next);
        setLoadError(null);
      } catch (e) {
        if (!handleAuthError(e)) setLoadError(errorMessage(e));
      }
    },
    [handleAuthError, showToast, syncPetRoomTracking],
  );

  // Instant real-time multiplayer event handlers (SSE)
  const roomSlugRef = useRef(room?.currentPartner.slug ?? null);
  roomSlugRef.current = room?.currentPartner.slug ?? null;

  const handleRealtimeHouseUpdate = useCallback(
    (ev: IncomingHouseUpdate) => {
      if (ev.kind === "weather") {
        apiRequest<RoomStateResponse["house"]["weather"]>("/api/weather")
          .then((weather) => {
            setRoom((prev) =>
              prev ? { ...prev, house: { ...prev.house, weather } } : prev,
            );
          })
          .catch(() => undefined);
        return;
      }

      const mySlug = roomSlugRef.current;
      const isFromPartner = Boolean(mySlug && ev.actorSlug !== mySlug);

      // Skip redundant fetch if our own client mutation already applied this revision.
      if (
        !isFromPartner &&
        revisionRef.current !== null &&
        ev.revision <= revisionRef.current
      ) {
        return;
      }

      if (isFromPartner) {
        if (ev.summary) {
          lastRealtimeToastAtRef.current = Date.now();
          showToast(ev.summary);
        }
        if (ev.kind === "checkin" || ev.kind === "photo" || ev.kind === "moment" || ev.kind === "prompt") {
          playPourKibble();
          setFeedReactKey((k) => k + 1);
        } else if (ev.kind === "gift_hide" || ev.kind === "gift_find") {
          playGiftChime();
        } else if (ev.kind === "feast") {
          if (ev.celebrate) playFeastFanfare();
          else playChime();
        } else if (ev.kind === "pet_move") {
          playDoorStep();
        } else if (ev.kind === "egg_hatch" || ev.kind === "adoption_reveal" || ev.kind === "partner_joined") {
          playLevelUp();
        } else if (ev.kind !== "pet" && ev.kind !== "evolution") {
          playChime();
        }

        if (ev.celebrate) {
          setConfettiKey((k) => k + 1);
          setReactKey((k) => k + 1);
        }
      }

      void load({ force: true, suppressMoveToast: Boolean(isFromPartner && ev.summary) });
    },
    [load, showToast],
  );

  const handleRealtimeEmote = useCallback(
    (incoming: IncomingEmote) => {
      playChime();
      setLiveEmoteBurst({
        id: incoming.id,
        emote: incoming.emote,
        actorName: incoming.actorName,
        actorAvatarKey: incoming.actorAvatarKey,
        room: incoming.room,
        wing: incoming.wing,
      });
      if (emoteTimerRef.current) clearTimeout(emoteTimerRef.current);
      emoteTimerRef.current = setTimeout(() => {
        setLiveEmoteBurst(null);
      }, 2800);
      const first = incoming.actorName.split(/\s+/)[0] || incoming.actorName;
      const emoji = QUICK_EMOTES.find((q) => q.kind === incoming.emote)?.emoji ?? "💛";
      showToast(`${first} sent ${emoji} from ${ROOMS[incoming.room].label}`);
    },
    [showToast],
  );

  const handleRealtimePetPat = useCallback((pat: IncomingPetPat) => {
    setRemotePetPat({ petId: pat.petId, actorName: pat.actorName, key: pat.key });
  }, []);

  const { isLive, partnerPresence, reportFocus, sendEmote, sendPetPat } = useHouseRealtime({
    enabled: Boolean(room),
    currentMemberId: room?.currentPartner.id ?? null,
    currentSlug: room?.currentPartner.slug ?? null,
    initialRoom: mostVisibleFloor,
    onHouseUpdate: handleRealtimeHouseUpdate,
    onEmote: handleRealtimeEmote,
    onPetPat: handleRealtimePetPat,
    onAuthLost: () => router.replace("/login"),
  });

  // Report live room & activity focus to housemate whenever view state changes
  const currentPresenceActivity: PresenceActivity = useMemo(() => {
    if (decorateMode) return "decorating";
    if (action === "prompt") return "prompt";
    if (sheet) return sheet;
    return "viewing";
  }, [decorateMode, action, sheet]);

  useEffect(() => {
    if (!room) return;
    reportFocus(mostVisibleFloor, wingForRoom(mostVisibleFloor), currentPresenceActivity);
  }, [room, mostVisibleFloor, currentPresenceActivity, reportFocus]);

  // Initial client load ONLY if SSR didn't supply initialRoom; adaptive fallback poll when SSE is live vs offline
  useEffect(() => {
    if (!room) {
      void load();
    }
    const pollEveryMs = isLive ? LIVE_SAFETY_POLL_MS : FALLBACK_POLL_MS;
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, pollEveryMs);
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastLoadedAtRef.current > 3000) {
        void load();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [Boolean(room), isLive, load]);

  useEffect(() => {
    return () => {
      if (emoteTimerRef.current) clearTimeout(emoteTimerRef.current);
    };
  }, []);

  // Immediately refresh right after the viewer's 4:00 AM local cycle rollover so an open tab empties the bowl on time.
  const viewerTimezone = room?.currentPartner.timezone ?? null;
  useEffect(() => {
    if (!viewerTimezone) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let cancelled = false;
    const schedule = () => {
      const delayMs = Math.min(
        24 * 60 * 60 * 1000,
        Math.max(1500, msUntilNextCycleReset(new Date(), viewerTimezone) + 1500),
      );
      timer = setTimeout(() => {
        if (cancelled) return;
        void load({ force: true });
        schedule();
      }, delayMs);
    };
    schedule();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [viewerTimezone, load]);

  // Initial scroll centers the starter duck's floor
  useEffect(() => {
    if (!room || didInitialScrollRef.current) return;
    didInitialScrollRef.current = true;
    const starter = room.pets.find((p) => p.isStarter) ?? room.pets[0];
    if (starter) setSelectedPetId(starter.id);
    const targetFloor: RoomId = room.couple.petStage === "egg" ? "living" : room.couple.petRoom;
    setActiveWing(wingForRoom(targetFloor));
    requestAnimationFrame(() => scrollToFloor(targetFloor, "instant"));
  }, [room, scrollToFloor]);

  // Observe visible floors inside the active wing(s)
  useEffect(() => {
    if (!room) return;
    const scroller = scrollRef.current;
    if (!scroller || typeof IntersectionObserver === "undefined") return;
    const sections = Array.from(scroller.querySelectorAll<HTMLElement>("[data-floor-id]"));
    if (sections.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.floorId as RoomId | undefined;
          if (!id) continue;
          floorRatiosRef.current[id] = entry.isIntersecting ? entry.intersectionRatio : 0;
        }
        const ratios = floorRatiosRef.current;
        setVisibleFloors({
          garden: ratios.garden >= 0.5,
          loft: ratios.loft >= 0.5,
          living: ratios.living >= 0.5,
          observatory: ratios.observatory >= 0.5,
          kitchen: ratios.kitchen >= 0.5,
          courtyard: ratios.courtyard >= 0.5,
        });
        const pool = sideBySide
          ? ALL_FLOORS_TOP_DOWN
          : activeWing === "cottage"
            ? COTTAGE_TOP_DOWN
            : ANNEX_TOP_DOWN;
        let best: RoomId = pool[pool.length - 1]!;
        let bestRatio = -1;
        for (const id of pool) {
          if (ratios[id] > bestRatio) {
            bestRatio = ratios[id];
            best = id;
          }
        }
        setMostVisibleFloor(best);
      },
      { root: scroller, threshold: [0, 0.15, 0.35, 0.5, 0.75, 1] },
    );

    for (const s of sections) observer.observe(s);
    return () => observer.disconnect();
  }, [Boolean(room), activeWing, sideBySide]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  const pushPops = useCallback((items: Omit<StagePop, "id">[]) => {
    if (items.length === 0) return;
    const base = Date.now();
    const withIds = items.map((p, i) => ({ ...p, id: base + i + Math.random() }));
    setPops((prev) => [...prev, ...withIds]);
    setTimeout(() => setPops((prev) => prev.filter((p) => !withIds.some((w) => w.id === p.id))), 1900);
  }, []);

  /** Persisted move for ANY pet across all 6 rooms (`POST /api/pet/move`). */
  const onMovePet = useCallback(
    (targetRoom: RoomId, _intent?: PetMoveIntent, petIdArg?: string) => {
      if (!room) return;
      const targetPet =
        (petIdArg ? room.pets.find((p) => p.id === petIdArg) : selectedPet) ??
        room.pets.find((p) => p.isStarter);
      if (!targetPet) return;
      if (targetPet.isStarter && targetPet.stage === "egg") {
        showToast("The egg stays cozy in 1F Living until it hatches! 🥚");
        return;
      }
      if (targetPet.room === targetRoom || prevPetRoomsRef.current.get(targetPet.id) === targetRoom) return;

      const prevRoom = targetPet.room;
      const prevMovedBy = targetPet.movedBy;
      const prevMovedAt = targetPet.movedAt;
      const moveId = ++inFlightMoveRef.current;
      mutationVersionRef.current += 1;

      prevPetRoomsRef.current.set(targetPet.id, targetRoom);
      setRoom((prev) =>
        prev
          ? {
              ...prev,
              couple: targetPet.isStarter
                ? {
                    ...prev.couple,
                    petRoom: targetRoom,
                    petRoomMovedBy: prev.currentPartner.slug,
                    petRoomMovedAt: new Date().toISOString(),
                  }
                : prev.couple,
              pets: prev.pets.map((p) =>
                p.id === targetPet.id
                  ? {
                      ...p,
                      room: targetRoom,
                      movedBy: prev.currentPartner.slug,
                      movedAt: new Date().toISOString(),
                    }
                  : p,
              ),
            }
          : prev,
      );

      apiRequest<MovePetResponse>("/api/pet/move", "POST", { petId: targetPet.id, room: targetRoom })
        .then((res) => {
          if (inFlightMoveRef.current !== moveId) return;
          mutationVersionRef.current += 1;
          syncPetRoomTracking(res.state);
          setRoom(res.state);
        })
        .catch((e) => {
          if (handleAuthError(e)) return;
          if (inFlightMoveRef.current !== moveId) return;
          prevPetRoomsRef.current.set(targetPet.id, prevRoom);
          setRoom((prev) =>
            prev
              ? {
                  ...prev,
                  couple: targetPet.isStarter
                    ? {
                        ...prev.couple,
                        petRoom: prevRoom,
                        petRoomMovedBy: prevMovedBy,
                        petRoomMovedAt: prevMovedAt,
                      }
                    : prev.couple,
                  pets: prev.pets.map((p) =>
                    p.id === targetPet.id
                      ? { ...p, room: prevRoom, movedBy: prevMovedBy, movedAt: prevMovedAt }
                      : p,
                  ),
                }
              : prev,
          );
          showToast(errorMessage(e));
        });
    },
    [handleAuthError, room, selectedPet, showToast, syncPetRoomTracking],
  );

  const applyMutation = useCallback(
    (res: MutationResponse, opts: { quiet?: boolean } = {}) => {
      mutationVersionRef.current += 1;
      syncPetRoomTracking(res.state);
      setRoom(res.state);
      const fb = res.feedback;
      const items: Omit<StagePop, "id">[] = [];
      if (fb.expEarned > 0) items.push({ text: `+${fb.expEarned} EXP`, tone: "exp" });
      if (fb.starsEarned > 0) items.push({ text: `+${fb.starsEarned} ★`, tone: "star" });
      if (fb.leveledUp) items.push({ text: `LV ${fb.newLevel}!`, tone: "level" });
      pushPops(items);

      if (fb.hatched) {
        setSheet(null);
        setDecorateMode(false);
        setHatching(true);
        focusRoom("living", "smooth");
        say("*crack... crack...* 🐣");
        setTimeout(() => {
          setHatching(false);
          setConfettiKey((k) => k + 1);
          setReactKey((k) => k + 1);
          playLevelUp();
          say(`Quack! Hello, world! I'm ${res.state.couple.petName?.trim() || "your duckling"}! 💛`);
        }, HATCH_MS);
        return;
      }

      if (opts.quiet) return;
      setReactKey((k) => k + 1);
      if (fb.leveledUp) {
        playLevelUp();
        say(`✨ LEVEL UP! Lv. ${fb.newLevel}! ✨`);
        setConfettiKey((k) => k + 1);
      } else if (fb.message) {
        say(fb.message);
      }
      if (fb.completedQuests.length > 0) {
        playLevelUp();
        setConfettiKey((k) => k + 1);
        showToast(`Quest complete: ${fb.completedQuests.join(", ")} 🎉`);
      } else if (fb.message) {
        showToast(fb.message);
      }
    },
    [focusRoom, pushPops, say, showToast, syncPetRoomTracking],
  );

  const onMutation = useCallback(
    (res: MutationResponse) => {
      applyMutation(res);
      setFeedReactKey((k) => k + 1);
      setSheet(null);
      setDecorateMode(false);
      focusRoom("living", "smooth");
    },
    [applyMutation, focusRoom],
  );

  const handleSheetMutation = useCallback(
    (res: MutationResponse) => {
      applyMutation(res, { quiet: true });
      if (res.feedback.message) showToast(res.feedback.message);
      if (res.feedback.adoptedPetId) {
        setSelectedPetId(res.feedback.adoptedPetId);
        const adopted = res.state.pets.find((p) => p.id === res.feedback.adoptedPetId);
        if (adopted) focusRoom(adopted.room, "smooth");
      }
    },
    [applyMutation, focusRoom, showToast],
  );

  const onQuickPour = useCallback(async (): Promise<boolean> => {
    if (!room || quickPourPendingRef.current) return false;
    quickPourPendingRef.current = true;
    const guessed = guessAwakeStatus(room.currentPartner.timezone);
    try {
      const res = await apiRequest<MutationResponse>("/api/activities", "POST", {
        type: "checkin",
        awakeStatus: guessed,
      });
      applyMutation(res);
      setFeedReactKey((k) => k + 1);
      showToast(res.feedback.message || "Poured kibble! 🌾");
      return true;
    } catch (e) {
      if (!handleAuthError(e)) showToast(errorMessage(e));
      return false;
    } finally {
      quickPourPendingRef.current = false;
    }
  }, [applyMutation, handleAuthError, room, showToast]);

  const onPet = useCallback(() => {
    const now = Date.now();
    if (now - lastPetAt.current < PET_THROTTLE_MS) return;
    lastPetAt.current = now;
    apiRequest<MutationResponse>("/api/activities", "POST", { type: "pet" })
      .then((res) => applyMutation(res, { quiet: true }))
      .catch((e) => {
        handleAuthError(e);
      });
  }, [applyMutation, handleAuthError]);

  const onWarmEgg = useCallback(
    async (petName: string, soloHatch = false) => {
      try {
        const body: { petName?: string; soloHatch?: boolean } = {};
        if (petName) body.petName = petName;
        if (soloHatch) body.soloHatch = true;
        const res = await apiRequest<MutationResponse>("/api/egg/warm", "POST", body);
        applyMutation(res);
        if (!res.feedback.hatched) say("*the egg wiggles happily* 🔥");
      } catch (e) {
        if (!handleAuthError(e)) throw e;
      }
    },
    [applyMutation, handleAuthError, say],
  );

  const onEvolutionSeen = useCallback(async () => {
    mutationVersionRef.current += 1;
    const res = await apiRequest<{ ok: true; state: RoomStateResponse }>("/api/evolution/seen", "POST");
    syncState(res.state);
    setReactKey((k) => k + 1);
  }, [syncState]);

  const onCountdownTap = () => {
    if (!room) return "";
    const { countdown } = room;
    countdownTaps.current += 1;
    if (countdown.phase === "evergreen") {
      const kind = countdown.chapterType === "living_together" ? "living_together" : "open_ended";
      const line = getEvergreenDialogue(kind, countdown.tripDay + countdownTaps.current);
      const full = `Day ${countdown.tripDay} · ${countdown.title}. ${line}`;
      say(full);
      setReactKey((k) => k + 1);
      return full;
    }
    const line = getDuckDialogue(countdown.phase, countdown.tripDay + countdownTaps.current);
    const lead =
      countdown.phase === "reunion"
        ? "🎉 Reunited!"
        : countdown.phase === "final_24h"
          ? "🎫 Less than a day!"
          : `${PHASE_ICON[countdown.phase]} ${countdown.daysLeft ?? 0}d left.`;
    const full = `${lead} ${line}`;
    say(full);
    setReactKey((k) => k + 1);
    if (countdown.phase === "reunion" || countdown.phase === "final_24h") setConfettiKey((k) => k + 1);
    return full;
  };

  const onEnterDecorateMode = useCallback(() => {
    setSheet(null);
    setSelectedSlot(null);
    setDecorateMode(true);
  }, []);

  /** Close Shop, activate Decorate Mode across all 30 slots (6 rooms), and focus best compatible floor! */
  const onStartDecorateForItem = useCallback(
    (item: RoomItemDTO) => {
      const kind = itemSlotKind(item);
      if (!kind) return;
      const fitsCurrent = ROOM_SLOTS.some((s) => s.room === mostVisibleFloor && s.kind === kind);
      const fitsPet = ROOM_SLOTS.some((s) => s.room === effectiveSelectedRoom && s.kind === kind);
      const targetRoom: RoomId = fitsCurrent
        ? mostVisibleFloor
        : fitsPet
          ? effectiveSelectedRoom
          : (ALL_FLOORS_TOP_DOWN.find((r) => ROOM_SLOTS.some((s) => s.room === r && s.kind === kind)) ?? "living");
      setSheet(null);
      setSelectedSlot(null);
      setDecorateMode(true);
      focusRoom(targetRoom, "smooth");
      showToast(`Tap a glowing ${kind} spot for ${item.name} 🪄`);
    },
    [effectiveSelectedRoom, focusRoom, mostVisibleFloor, showToast],
  );

  const handleSendEmote = useCallback(
    (kind: LiveEmoteKind) => {
      const targetRoom = partnerPresence?.online ? partnerPresence.room : mostVisibleFloor;
      const sent = sendEmote(kind, targetRoom, wingForRoom(targetRoom));
      if (!sent) return;
      playTap();
      setPresenceMenuOpen(false);
      const emoji = QUICK_EMOTES.find((q) => q.kind === kind)?.emoji ?? "💛";
      const other = room
        ? room.currentPartner.slug === "you"
          ? room.partners.partner
          : room.partners.you
        : null;
      const otherFirst = other ? other.name.split(/\s+/)[0] || other.name : "your housemate";
      showToast(
        partnerPresence?.online
          ? `Sent ${emoji} live to ${otherFirst}!`
          : `Sent ${emoji} into the room!`,
      );
    },
    [mostVisibleFloor, partnerPresence, room, sendEmote, showToast],
  );

  // Badge dot indicators for the wing switcher pill
  const wingAlerts = useMemo(() => {
    if (!room) return { cottage: false, annex: false };
    const cottagePet = room.pets.some((p) => wingForRoom(p.room) === "cottage");
    const annexPet = room.pets.some((p) => wingForRoom(p.room) === "annex");
    const cottageGift = room.hiddenGifts.some(
      (g) => g.isForViewer && !g.foundAt && wingForRoom(g.room) === "cottage",
    );
    const annexGift = room.hiddenGifts.some(
      (g) => g.isForViewer && !g.foundAt && wingForRoom(g.room) === "annex",
    );
    const hasBasket = room.availableAdoptionCount > 0 || Boolean(room.house?.pendingAdoption);
    const hasFeast = Boolean(room.house?.feastTray);
    const partnerInCottage = Boolean(partnerPresence?.online && partnerPresence.wing === "cottage");
    const partnerInAnnex = Boolean(partnerPresence?.online && partnerPresence.wing === "annex");
    return {
      cottage:
        cottageGift ||
        hasBasket ||
        partnerInCottage ||
        (activeWing === "annex" && cottagePet && room.pets.length > 1),
      annex: annexGift || hasFeast || partnerInAnnex || (activeWing === "cottage" && annexPet),
    };
  }, [activeWing, partnerPresence, room]);

  // Contextual bottom floating pills
  const showWarmEggCard = Boolean(room && room.couple.petStage === "egg" && !hatching && !decorateMode);
  const selectedPetOnOtherWing = !sideBySide && wingForRoom(effectiveSelectedRoom) !== activeWing;
  const petFloorVisible = !selectedPetOnOtherWing && visibleFloors[effectiveSelectedRoom];
  const showFindPetChip = Boolean(
    room && !decorateMode && !showWarmEggCard && !armedTreatId && !petFloorVisible,
  );
  const allFloorEntries = [...STACKED_FLOOR_ORDER, ...ANNEX_FLOOR_ORDER];
  const petFloorBadge = allFloorEntries.find((f) => f.id === effectiveSelectedRoom)?.floor ?? "1F";
  const petFloorName = ROOMS[effectiveSelectedRoom].label;
  const chipPetName = selectedPet ? petDisplayName(selectedPet) : room?.couple.petName?.trim() || "Duck";
  const viewerOrderPool =
    wingForRoom(effectiveSelectedRoom) === "annex" ? ANNEX_TOP_DOWN : COTTAGE_TOP_DOWN;
  const petArrow = selectedPetOnOtherWing
    ? wingForRoom(effectiveSelectedRoom) === "annex"
      ? "→"
      : "←"
    : viewerOrderPool.indexOf(effectiveSelectedRoom) < viewerOrderPool.indexOf(mostVisibleFloor)
      ? "↑"
      : "↓";

  const otherPartner = room
    ? room.currentPartner.slug === "you"
      ? room.partners.partner
      : room.partners.you
    : null;

  const activeSheetIcon =
    sheet === "pet" ? (room?.couple.isRadiant ? "👑" : "🐥") : sheet ? SHEET_META[sheet].icon : "";

  return (
    <div className="min-h-[100dvh] sm:flex sm:items-center sm:justify-center sm:py-6 lg:py-3">
      <PixelStyles />
      <div
        className={`relative mx-auto flex h-[100dvh] w-full flex-col overflow-hidden bg-[#EEF6EB] text-ink sm:h-[min(860px,calc(100dvh-3rem))] lg:h-[min(900px,calc(100dvh-1.5rem))] sm:rounded-[22px] sm:border-2 sm:border-ink sm:shadow-[0_5px_0_var(--color-ink)] ${
          sideBySidePref
            ? "max-w-[430px] min-[900px]:max-w-[min(860px,calc((min(900px,100dvh-1.5rem)-20px)*0.92))]"
            : "max-w-[430px]"
        }`}
      >
        {!room ? (
          <LoadingRoom error={loadError} onRetry={() => void load()} />
        ) : (
          <>
            {/* Full-Bleed Scrollable 2-Wing 6-Room Homestead */}
            <main
              ref={scrollRef}
              data-dollhouse-scroll="true"
              className="mw-scroll-none relative h-full w-full overflow-y-auto overscroll-contain bg-[#EEF6EB]"
            >
              <div
                className={`flex min-h-full w-full flex-col ${room.pendingInvite ? "pt-[48px]" : ""} ${showWarmEggCard ? "pb-[132px]" : sideBySide ? "pb-1" : "pb-4"}`}
              >
                <div className="my-auto w-full shrink-0">
                  <IsometricRoomStage
                    room={room}
                    duckRoom={effectiveSelectedRoom}
                    selectedPetId={selectedPet?.id ?? null}
                    onSelectPet={setSelectedPetId}
                    activeWing={activeWing}
                    onChangeWing={setActiveWing}
                    sideBySide={sideBySide}
                    decorateMode={decorateMode}
                    onToggleDecorate={toggleDecorate}
                    onOpenSheet={setSheet}
                    onSelectSlot={setSelectedSlot}
                    onMovePet={onMovePet}
                    onNotify={showToast}
                    onRevealGift={(gift) => {
                      setRevealedGift(gift);
                      setGiftDraft(null);
                      setSheet("gifts");
                    }}
                    onHideGiftAt={(gRoom, hotspotKey) => {
                      setRevealedGift(null);
                      setGiftDraft({ room: gRoom, hotspotKey });
                    }}
                    onStateUpdate={syncState}
                    onMutation={(res) => applyMutation(res)}
                    onAuthError={handleAuthError}
                    onQuickPour={onQuickPour}
                    armedTreatId={armedTreatId}
                    onCancelArmedTreat={() => setArmedTreatId(null)}
                    scrollContainerRef={scrollRef}
                    speech={speech}
                    pops={pops}
                    reactKey={reactKey}
                    feedReactKey={feedReactKey}
                    confettiKey={confettiKey}
                    hatching={hatching}
                    partnerPresence={partnerPresence}
                    remotePetPat={remotePetPat}
                    liveEmoteBurst={liveEmoteBurst}
                    onLocalPetPat={sendPetPat}
                    onPet={onPet}
                    onEvolutionSeen={onEvolutionSeen}
                    onAction={setAction}
                  />
                </div>
              </div>
            </main>

            {/* Pending Invite Pill */}
            {room.pendingInvite ? <PendingInvitePill invite={room.pendingInvite} /> : null}

            {/* Top-Left Live Partner Presence & Quick Emote Pill */}
            {otherPartner?.joined ? (
              <PartnerPresencePill
                partner={otherPartner}
                presence={partnerPresence}
                hasPendingInvite={Boolean(room.pendingInvite)}
                menuOpen={presenceMenuOpen}
                onToggleMenu={() => {
                  playTap();
                  setPresenceMenuOpen((o) => !o);
                }}
                onCloseMenu={() => setPresenceMenuOpen(false)}
                onJumpToPartner={(targetRoom) => {
                  playDoorStep();
                  setPresenceMenuOpen(false);
                  focusRoom(targetRoom, "smooth");
                }}
                onSendEmote={handleSendEmote}
                onHideGift={() => {
                  playTap();
                  setPresenceMenuOpen(false);
                  setRevealedGift(null);
                  setGiftDraft({ room: mostVisibleFloor, hotspotKey: "shelf" });
                  setSheet("gifts");
                }}
              />
            ) : null}

            {/* Compact Floating Top-Right Wing Switcher Pill (+ Both Wings toggle on >= 900px) */}
            <div
              data-wing-switcher="true"
              className={`absolute right-2.5 z-30 flex items-center gap-1 rounded-full border-[1.5px] border-ink bg-[#FFF9E6]/92 p-0.5 shadow-[0_2px_0_var(--color-ink)] backdrop-blur-[2px] ${
                room.pendingInvite ? "top-[calc(52px+var(--safe-top))]" : "top-[calc(8px+var(--safe-top))]"
              }`}
            >
              {!sideBySide ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      if (activeWing !== "cottage") {
                        playDoorStep();
                        setActiveWing("cottage");
                      }
                    }}
                    aria-pressed={activeWing === "cottage"}
                    className={`relative cursor-pointer rounded-full px-2 py-1 text-[10px] font-extrabold whitespace-nowrap transition ${
                      activeWing === "cottage"
                        ? "border border-ink bg-butter text-ink"
                        : "text-ink/70 hover:text-ink"
                    }`}
                  >
                    🏡 Cottage
                    {activeWing !== "cottage" && wingAlerts.cottage ? (
                      <span
                        aria-hidden="true"
                        className="absolute top-0.5 right-0.5 h-2 w-2 rounded-full border border-ink bg-terracotta"
                      />
                    ) : null}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (activeWing !== "annex") {
                        playDoorStep();
                        setActiveWing("annex");
                      }
                    }}
                    aria-pressed={activeWing === "annex"}
                    className={`relative cursor-pointer rounded-full px-2 py-1 text-[10px] font-extrabold whitespace-nowrap transition ${
                      activeWing === "annex"
                        ? "border border-ink bg-butter text-ink"
                        : "text-ink/70 hover:text-ink"
                    }`}
                  >
                    🌻 Yard &amp; Annex
                    {activeWing !== "annex" && wingAlerts.annex ? (
                      <span
                        aria-hidden="true"
                        className="absolute top-0.5 right-0.5 h-2 w-2 rounded-full border border-ink bg-terracotta"
                      />
                    ) : null}
                  </button>
                </>
              ) : null}
              {isWide ? (
                <button
                  type="button"
                  data-toggle-side-by-side="true"
                  onClick={() => {
                    playTap();
                    setSideBySidePref((p) => !p);
                  }}
                  className="cursor-pointer rounded-full border border-ink/40 bg-sage/60 px-2 py-1 text-[10px] font-extrabold whitespace-nowrap text-ink hover:bg-sage"
                >
                  {sideBySide ? "Single Wing" : "Both Wings"}
                </button>
              ) : null}
            </div>

            {/* Contextual Armed Pantry Treat Toss Banner */}
            {armedTreatId ? (
              <div className="absolute bottom-[calc(12px+var(--safe-bottom))] left-1/2 z-30 flex -translate-x-1/2 animate-[mw-pop-in_.2s_ease-out] items-center gap-2 rounded-full border-2 border-ink bg-butter/95 px-3 py-1.5 shadow-[0_3px_0_var(--color-ink)]">
                <span className="text-[11px] font-extrabold whitespace-nowrap text-ink">
                  🎯 Drag anywhere on a floor to toss your treat!
                </span>
                <button
                  type="button"
                  onClick={() => setArmedTreatId(null)}
                  className="cursor-pointer rounded-full border border-ink bg-cream px-2 py-0.5 text-[10px] font-black text-ink"
                >
                  Cancel
                </button>
              </div>
            ) : null}

            {/* Contextual Decorate Mode Banner */}
            {decorateMode ? (
              <div
                data-decorate-banner="true"
                className="absolute bottom-[calc(12px+var(--safe-bottom))] left-1/2 z-30 flex w-max max-w-[calc(100%-20px)] -translate-x-1/2 animate-[mw-pop-in_.2s_ease-out] items-center gap-1.5 rounded-full border-2 border-ink bg-[#FFF9E6]/95 px-2.5 py-1.5 shadow-[0_3px_0_var(--color-ink)] backdrop-blur-[2px]"
              >
                <p className="min-w-0 truncate pl-1 text-[10.5px] font-extrabold text-ink">
                  🪄 Tap any glowing spot across all 6 rooms
                </p>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      playTap();
                      setSheet("shop");
                    }}
                    className="rounded-full border-[1.5px] border-ink bg-cream px-2.5 py-1 text-[10px] font-extrabold text-ink shadow-[0_1px_0_var(--color-ink)] active:translate-y-[1px]"
                  >
                    Wardrobe
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      playTap();
                      toggleDecorate(false);
                    }}
                    className="rounded-full border-[1.5px] border-ink bg-sage px-2.5 py-1 text-[10px] font-extrabold text-ink shadow-[0_1px_0_var(--color-ink)] active:translate-y-[1px]"
                  >
                    Done ✓
                  </button>
                </div>
              </div>
            ) : null}

            {/* Contextual Warm Egg Card */}
            {showWarmEggCard ? (
              <div className="absolute bottom-[calc(12px+var(--safe-bottom))] left-1/2 z-30 w-[calc(100%-24px)] max-w-[388px] -translate-x-1/2 animate-[mw-pop-in_.22s_ease-out]">
                <WarmEggCard room={room} onWarmEgg={onWarmEgg} />
              </div>
            ) : null}

            {/* Contextual "Find [SelectedPet]" Chip */}
            {showFindPetChip ? (
              <button
                type="button"
                data-find-duck-chip="true"
                onClick={() => {
                  playTap();
                  focusRoom(effectiveSelectedRoom, "smooth");
                }}
                className="absolute bottom-[calc(12px+var(--safe-bottom))] left-1/2 z-30 flex -translate-x-1/2 animate-[mw-pop-in_.2s_ease-out] items-center gap-1.5 rounded-full border-[1.5px] border-ink bg-[#FFF9E6]/95 px-3 py-1.5 text-[11px] font-extrabold whitespace-nowrap text-ink shadow-[0_2px_0_var(--color-ink)] backdrop-blur-[2px] active:translate-y-[1px]"
              >
                <span aria-hidden="true">{petArrow}</span>
                <span>
                  {chipPetName} is in {selectedPetOnOtherWing ? petFloorName : petFloorBadge}
                </span>
              </button>
            ) : null}

            {action !== null ? (
              <ActionModals open={action} room={room} onClose={() => setAction(null)} onMutation={onMutation} />
            ) : null}

            {/* Cozy Slide-Up House Sheets (Lazy-Loaded!) */}
            <HouseSheet
              open={sheet !== null}
              title={sheet ? SHEET_META[sheet].title : ""}
              icon={activeSheetIcon}
              onClose={() => {
                if (sheet === "gifts") {
                  setRevealedGift(null);
                  setGiftDraft(null);
                }
                setSheet(null);
              }}
            >
              {sheet === "memories" ? <MemoriesTab room={room} onAuthError={handleAuthError} /> : null}
              {sheet === "shop" ? (
                <ShopTab
                  room={room}
                  selectedPetId={selectedPet?.id ?? null}
                  onSelectPet={setSelectedPetId}
                  onMutation={(res) => {
                    applyMutation(res, { quiet: true });
                    if (res.feedback.message) showToast(res.feedback.message);
                  }}
                  onAuthError={handleAuthError}
                  onStartDecorateForItem={onStartDecorateForItem}
                  onOpenDecorate={() => {
                    playTap();
                    onEnterDecorateMode();
                  }}
                />
              ) : null}
              {sheet === "journey" ? (
                <MilestonesTab
                  room={room}
                  muted={muted}
                  onToggleMuted={toggleMuted}
                  onStateUpdate={(state) => {
                    syncState(state);
                    showToast("Saved! 💾");
                  }}
                  onAuthError={handleAuthError}
                  onInviteChange={(invite) => setRoom((prev) => (prev ? { ...prev, pendingInvite: invite } : prev))}
                />
              ) : null}
              {sheet === "quests" ? (
                <QuestsSheet
                  room={room}
                  onOpenAction={(kind) => {
                    playTap();
                    setSheet(null);
                    setAction(kind);
                  }}
                  onFocusDuck={() => {
                    playTap();
                    setSheet(null);
                    focusRoom(effectiveSelectedRoom, "smooth");
                  }}
                  onFocusEgg={() => {
                    playTap();
                    setSheet(null);
                    focusRoom("living", "smooth");
                  }}
                  onOpenJourney={() => {
                    playTap();
                    setSheet("journey");
                  }}
                  onCountdownTap={onCountdownTap}
                />
              ) : null}
              {sheet === "pet" ? (
                <PetStatusSheet
                  room={room}
                  selectedPetId={selectedPet?.id ?? null}
                  onSelectPet={(id: string) => {
                    setSelectedPetId(id);
                    const p = room.pets.find((x) => x.id === id);
                    if (p) focusRoom(p.room, "smooth");
                  }}
                  muted={muted}
                  onToggleMuted={toggleMuted}
                  onOpenDecorate={() => {
                    playTap();
                    onEnterDecorateMode();
                  }}
                  onOpenShop={() => {
                    playTap();
                    setSheet("shop");
                  }}
                  onOpenQuests={() => {
                    playTap();
                    setSheet("quests");
                  }}
                  onOpenJourney={() => {
                    playTap();
                    setSheet("journey");
                  }}
                  onOpenPantry={() => {
                    playTap();
                    setSheet("pantry");
                  }}
                  onOpenAdoption={() => {
                    playTap();
                    setSheet("adoption");
                  }}
                  onOpenGifts={() => {
                    playTap();
                    setRevealedGift(null);
                    setGiftDraft(null);
                    setSheet("gifts");
                  }}
                  onOpenAction={(kind) => {
                    playTap();
                    setSheet(null);
                    setAction(kind);
                  }}
                  onStateUpdate={syncState}
                  onAuthError={handleAuthError}
                />
              ) : null}
              {sheet === "adoption" ? (
                <AdoptionBasketSheet
                  room={room}
                  onMutation={handleSheetMutation}
                  onAuthError={handleAuthError}
                  onClose={() => setSheet(null)}
                />
              ) : null}
              {sheet === "pantry" ? (
                <PantryFeastSheet
                  room={room}
                  selectedPetId={selectedPet?.id ?? null}
                  onArmTreat={(treatId: string) => {
                    setSheet(null);
                    setArmedTreatId(treatId);
                  }}
                  onMutation={handleSheetMutation}
                  onAuthError={handleAuthError}
                  onClose={() => setSheet(null)}
                />
              ) : null}
              {sheet === "gifts" ? (
                <HideGiftSheet
                  room={room}
                  initialRoom={giftDraft?.room}
                  initialHotspot={giftDraft?.hotspotKey}
                  revealedGift={revealedGift}
                  onMutation={handleSheetMutation}
                  onAuthError={handleAuthError}
                  onClose={() => {
                    setRevealedGift(null);
                    setGiftDraft(null);
                    setSheet(null);
                  }}
                />
              ) : null}
            </HouseSheet>

            {/* Live In-Room Slot Picker Sheet */}
            {selectedSlot !== null ? (
              <SlotPickerSheet
                slot={selectedSlot}
                room={room}
                onClose={() => setSelectedSlot(null)}
                onMutation={(res) => {
                  applyMutation(res, { quiet: true });
                  if (res.feedback.message) showToast(res.feedback.message);
                }}
                onAuthError={handleAuthError}
              />
            ) : null}
          </>
        )}

        {toast ? (
          <div
            key={toast.key}
            role="status"
            className={`pointer-events-none fixed left-1/2 z-[60] w-max max-w-[min(390px,90vw)] -translate-x-1/2 animate-[mw-toast_3.2s_ease-out_forwards] motion-reduce:animate-none rounded-[12px] border-[1.5px] border-ink bg-ink px-3.5 py-2 text-center text-[12px] font-bold text-cream shadow-[0_3px_0_rgba(74,63,53,.35)] ${
              showWarmEggCard
                ? "bottom-[calc(132px+var(--safe-bottom))]"
                : decorateMode || showFindPetChip || armedTreatId
                  ? "bottom-[calc(68px+var(--safe-bottom))]"
                  : "bottom-[calc(18px+var(--safe-bottom))]"
            }`}
          >
            {toast.text}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/* ---------------------------------- Live Partner Presence Pill ---------------------------------- */

function PartnerPresencePill({
  partner,
  presence,
  hasPendingInvite,
  menuOpen,
  onToggleMenu,
  onCloseMenu,
  onJumpToPartner,
  onSendEmote,
  onHideGift,
}: {
  partner: RoomStateResponse["partners"]["partner"];
  presence: LiveMemberPresence | null;
  hasPendingInvite: boolean;
  menuOpen: boolean;
  onToggleMenu: () => void;
  onCloseMenu: () => void;
  onJumpToPartner: (room: RoomId) => void;
  onSendEmote: (emote: LiveEmoteKind) => void;
  onHideGift: () => void;
}) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const first = partner.name.split(/\s+/)[0] || partner.name;
  const isOnline = Boolean(presence?.online);
  const activeActivity = presence ? ACTIVITY_LABELS[presence.activity] : null;
  const floorLabel = presence ? ROOMS[presence.room].label : null;
  const avatarSrc = AVATAR_ASSET_PATH[presence?.avatarKey ?? partner.avatarKey] ?? AVATAR_ASSET_PATH.lily;

  useEffect(() => {
    if (!menuOpen) return;
    const onOutside = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) onCloseMenu();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseMenu();
    };
    window.addEventListener("pointerdown", onOutside, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onOutside, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen, onCloseMenu]);

  return (
    <div
      ref={wrapRef}
      data-partner-presence-pill="true"
      data-partner-online={isOnline ? "true" : "false"}
      className={`absolute left-2.5 z-30 ${
        hasPendingInvite ? "top-[calc(52px+var(--safe-top))]" : "top-[calc(8px+var(--safe-top))]"
      }`}
    >
      <button
        type="button"
        onClick={onToggleMenu}
        aria-expanded={menuOpen}
        aria-label={
          isOnline && floorLabel
            ? `${first} is live in ${floorLabel}. Tap to wave or join.`
            : `${first} is currently away. Tap to send a surprise.`
        }
        className={`flex max-w-[172px] cursor-pointer items-center gap-1.5 rounded-full border-[1.5px] border-ink py-0.5 pr-2 pl-1 text-[10px] font-extrabold shadow-[0_2px_0_var(--color-ink)] backdrop-blur-[2px] transition active:translate-y-[1px] sm:max-w-[230px] ${
          isOnline ? "bg-[#E9F9EE]/95 text-ink" : "bg-[#FFF9E6]/90 text-ink/80"
        }`}
      >
        <span className="relative h-5 w-5 shrink-0">
          <PixelImg
            src={avatarSrc}
            alt=""
            className="pixelated h-5 w-5 rounded-full border border-ink/40 bg-cream"
          />
          <span
            aria-hidden="true"
            className={`absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full border border-ink ${
              isOnline
                ? "animate-pulse bg-emerald-500"
                : partner.awakeStatus === "awake"
                  ? "bg-sage-deep"
                  : "bg-[#7D8FB8]"
            }`}
          />
        </span>
        <span className="min-w-0 truncate">
          {isOnline ? (
            <>
              <span className="text-emerald-900">{first}</span>
              <span className="text-ink/60"> · {activeActivity ?? floorLabel}</span>
            </>
          ) : (
            <span>{first}</span>
          )}
        </span>
      </button>

      {menuOpen ? (
        <div
          role="dialog"
          aria-label={`Live actions with ${first}`}
          data-partner-presence-menu="true"
          className="mt-1.5 w-[212px] animate-[mw-pop-in_.16s_ease-out] rounded-[14px] border-2 border-ink bg-[#FFFDF5]/98 p-2.5 shadow-[0_4px_0_var(--color-ink)]"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="truncate text-[11px] font-extrabold text-ink">
              {isOnline ? `${first} is here now` : `${first} is away`}
            </p>
            <span
              className={`rounded-full border border-ink px-1.5 py-0.5 text-[9px] font-black ${
                isOnline ? "bg-[#C7F2D4] text-emerald-950" : "bg-sage-mist text-ink/70"
              }`}
            >
              {isOnline ? "LIVE" : partner.awakeStatus === "awake" ? "AWAKE" : "ASLEEP"}
            </span>
          </div>
          <p className="mt-0.5 text-[10px] font-bold text-ink/65">
            {isOnline && presence
              ? `In ${ROOMS[presence.room].label}${activeActivity ? ` · ${activeActivity}` : ""}`
              : `Last active: ${formatRelativeSeen(partner.lastSeenAt)}`}
          </p>

          {isOnline && presence ? (
            <button
              type="button"
              data-jump-to-partner="true"
              onClick={() => onJumpToPartner(presence.room)}
              className="mt-2 flex w-full cursor-pointer items-center justify-center gap-1 rounded-[9px] border-[1.5px] border-ink bg-butter px-2.5 py-1.5 text-[11px] font-extrabold text-ink shadow-[0_1.5px_0_var(--color-ink)] active:translate-y-[1px]"
            >
              <span>Join {first} in {ROOMS[presence.room].label}</span>
            </button>
          ) : null}

          <div className="mt-2">
            <p className="mb-1 font-pixel text-[8.5px] tracking-wide text-ink/55 uppercase">
              {isOnline ? "Send live reaction" : "Quick wave"}
            </p>
            <div className="grid grid-cols-5 gap-1">
              {QUICK_EMOTES.map((q) => (
                <button
                  key={q.kind}
                  type="button"
                  data-send-emote={q.kind}
                  aria-label={`Send ${q.label} to ${first}`}
                  title={q.label}
                  onClick={() => onSendEmote(q.kind)}
                  className="grid h-8 cursor-pointer place-items-center rounded-[8px] border-[1.5px] border-ink bg-cream text-[14px] shadow-[0_1.5px_0_var(--color-ink)] transition hover:bg-butter active:translate-y-[1px]"
                >
                  {q.emoji}
                </button>
              ))}
            </div>
          </div>

          {!isOnline ? (
            <button
              type="button"
              onClick={onHideGift}
              className="mt-2 flex w-full cursor-pointer items-center justify-center gap-1 rounded-[9px] border-[1.5px] border-ink bg-sage/60 px-2.5 py-1.5 text-[11px] font-extrabold text-ink shadow-[0_1.5px_0_var(--color-ink)] active:translate-y-[1px]"
            >
              <span>🎁 Hide a surprise for later</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/* ---------------------------------- Loading ---------------------------------- */

function LoadingRoom({ error, onRetry }: { error: string | null; onRetry: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 py-24 text-center">
      <PixelImg
        src="/assets/duck/egg-idle.png"
        alt=""
        className="pixelated h-28 w-28 animate-[mw-bob_2.2s_ease-in-out_infinite]"
      />
      {error ? (
        <>
          <p className="text-sm font-bold text-ink/80">{error}</p>
          <PixelButton tone="butter" className="px-4 py-2 text-[13px]" onClick={onRetry}>
            Try again
          </PixelButton>
        </>
      ) : (
        <p className="font-pixel text-[12px] text-ink/70">Opening the room…</p>
      )}
    </div>
  );
}

/* ---------------------------------- Floating Invite Pill ---------------------------------- */

function PendingInvitePill({ invite }: { invite: PendingInviteDTO }) {
  const url = useInviteUrl(invite.joinPath);
  return (
    <div
      role="status"
      data-pending-invite-pill="true"
      className="absolute top-[calc(8px+var(--safe-top))] left-1/2 z-30 flex w-[calc(100%-24px)] max-w-[388px] -translate-x-1/2 animate-[mw-pop-in_.2s_ease-out] items-center gap-2 rounded-full border-2 border-ink bg-[linear-gradient(90deg,rgba(255,249,230,0.96),rgba(232,240,226,0.96))] py-1.5 pr-1.5 pl-2.5 shadow-[0_2px_0_var(--color-ink)] backdrop-blur-[2px]"
    >
      <span
        aria-hidden="true"
        className="grid h-6 w-6 shrink-0 place-items-center rounded-full border-[1.5px] border-ink bg-terracotta text-[12px] leading-none text-cream"
      >
        💌
      </span>
      <p className="min-w-0 flex-1 truncate text-[11px] font-extrabold leading-tight text-ink">
        Waiting for {invite.invitedName}
      </p>
      <CopyInviteButton url={url} className="shrink-0 rounded-full px-2.5 py-1 text-[10.5px]" />
    </div>
  );
}
