"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type {
  HiddenGiftSummaryDTO,
  MovePetResponse,
  MutationResponse,
  PendingInviteDTO,
  PetDTO,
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
import { ActionModals, type ActionKind } from "./ActionModals";
import { AdoptionBasketSheet } from "./AdoptionBasketSheet";
import { ApiRequestError, apiRequest, errorMessage } from "./api-client";
import { HideGiftSheet } from "./HideGiftSheet";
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
import { MemoriesTab } from "./MemoriesTab";
import { MilestonesTab } from "./MilestonesTab";
import { PantryFeastSheet } from "./PantryFeastSheet";
import { PetStatusSheet } from "./PetStatusSheet";
import { PixelButton, PixelStyles } from "./pixel-ui";
import { QuestsSheet } from "./QuestsSheet";
import { ShopTab } from "./ShopTab";
import { SlotPickerSheet } from "./SlotPickerSheet";
import { isSfxMuted, playDoorStep, playLevelUp, playTap, setSfxMuted } from "./sound-fx";

const POLL_MS = 12_000;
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
  return pet.name?.trim() || (pet.species === "duck" && pet.stage === "egg" ? "Egg" : SPECIES_CATALOG[pet.species].label);
}

export function MeAwakeApp() {
  const router = useRouter();
  const [room, setRoom] = useState<RoomStateResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [decorateMode, setDecorateMode] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<RoomSlot | null>(null);
  const [sheet, setSheet] = useState<HouseSheetKind | null>(null);
  const [action, setAction] = useState<ActionKind | null>(null);
  const [selectedPetId, setSelectedPetId] = useState<string | null>(null);
  const [activeWing, setActiveWing] = useState<WingId>("cottage");
  const [isWide, setIsWide] = useState(false);
  const [sideBySidePref, setSideBySidePref] = useState(true);
  const [armedTreatId, setArmedTreatId] = useState<string | null>(null);
  const [giftDraft, setGiftDraft] = useState<{ room: RoomId; hotspotKey: string } | null>(null);
  const [revealedGift, setRevealedGift] = useState<HiddenGiftSummaryDTO | null>(null);

  const [speech, setSpeech] = useState<{ text: string; key: number; cta?: "shop" | "journey" | "decorate" } | null>(null);
  const [pops, setPops] = useState<StagePop[]>([]);
  const [reactKey, setReactKey] = useState(0);
  const [feedReactKey, setFeedReactKey] = useState(0);
  const [confettiKey, setConfettiKey] = useState(0);
  const [hatching, setHatching] = useState(false);
  const [toast, setToast] = useState<{ text: string; key: number } | null>(null);
  const [muted, setMuted] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const didInitialScrollRef = useRef(false);
  const revisionRef = useRef<number | null>(null);
  const lastSyncTokenRef = useRef<string | null>(null);
  const prevPetRoomsRef = useRef<Map<string, RoomId>>(new Map());
  const inFlightMoveRef = useRef(0);
  const mutationVersionRef = useRef(0);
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
  const [mostVisibleFloor, setMostVisibleFloor] = useState<RoomId>("living");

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
    if (!selectedPet) return room.couple.petStage === "egg" || hatching ? "living" : room.couple.petRoom;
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
        typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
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

  // Composite syncToken / revision polling with stale-revision and in-flight mutation guards.
  const load = useCallback(async () => {
    const versionAtStart = mutationVersionRef.current;
    const token = lastSyncTokenRef.current;
    const rev = revisionRef.current;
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

      const prevMap = prevPetRoomsRef.current;
      if (prevMap.size > 0) {
        const other = next.currentPartner.slug === "you" ? next.partners.partner : next.partners.you;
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
  }, [handleAuthError, showToast, syncPetRoomTracking]);

  useEffect(() => {
    void load();
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [load]);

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
      if (targetPet.room === targetRoom) return;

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
                    ? { ...prev.couple, petRoom: prevRoom, petRoomMovedBy: prevMovedBy, petRoomMovedAt: prevMovedAt }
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

  const onQuickPour = useCallback(() => {
    if (!room) return;
    const guessed = guessAwakeStatus(room.currentPartner.timezone);
    apiRequest<MutationResponse>("/api/activities", "POST", { type: "checkin", awakeStatus: guessed })
      .then((res) => {
        applyMutation(res);
        setFeedReactKey((k) => k + 1);
        showToast(res.feedback.message || "Poured kibble! 🌾");
      })
      .catch((e) => {
        if (!handleAuthError(e)) showToast(errorMessage(e));
      });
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

  // Badge dot indicators for the wing switcher pill
  const wingAlerts = useMemo(() => {
    if (!room) return { cottage: false, annex: false };
    const cottagePet = room.pets.some((p) => wingForRoom(p.room) === "cottage");
    const annexPet = room.pets.some((p) => wingForRoom(p.room) === "annex");
    const cottageGift = room.hiddenGifts.some((g) => g.isForViewer && !g.foundAt && wingForRoom(g.room) === "cottage");
    const annexGift = room.hiddenGifts.some((g) => g.isForViewer && !g.foundAt && wingForRoom(g.room) === "annex");
    const hasBasket = room.availableAdoptionCount > 0 || Boolean(room.house?.pendingAdoption);
    const hasFeast = Boolean(room.house?.feastTray);
    return {
      cottage: cottageGift || hasBasket || (activeWing === "annex" && cottagePet && room.pets.length > 1),
      annex: annexGift || hasFeast || (activeWing === "cottage" && annexPet),
    };
  }, [activeWing, room]);

  // Contextual bottom floating pills
  const showWarmEggCard = Boolean(room && room.couple.petStage === "egg" && !hatching && !decorateMode);
  const selectedPetOnOtherWing = !sideBySide && wingForRoom(effectiveSelectedRoom) !== activeWing;
  const petFloorVisible = !selectedPetOnOtherWing && visibleFloors[effectiveSelectedRoom];
  const showFindPetChip = Boolean(room && !decorateMode && !showWarmEggCard && !armedTreatId && !petFloorVisible);
  const allFloorEntries = [...STACKED_FLOOR_ORDER, ...ANNEX_FLOOR_ORDER];
  const petFloorBadge = allFloorEntries.find((f) => f.id === effectiveSelectedRoom)?.floor ?? "1F";
  const petFloorName = ROOMS[effectiveSelectedRoom].label;
  const chipPetName = selectedPet ? petDisplayName(selectedPet) : room?.couple.petName?.trim() || "Duck";
  const viewerOrderPool = wingForRoom(effectiveSelectedRoom) === "annex" ? ANNEX_TOP_DOWN : COTTAGE_TOP_DOWN;
  const petArrow = selectedPetOnOtherWing
    ? wingForRoom(effectiveSelectedRoom) === "annex"
      ? "→"
      : "←"
    : viewerOrderPool.indexOf(effectiveSelectedRoom) < viewerOrderPool.indexOf(mostVisibleFloor)
      ? "↑"
      : "↓";

  const activeSheetIcon =
    sheet === "pet" ? (room?.couple.isRadiant ? "👑" : "🐥") : sheet ? SHEET_META[sheet].icon : "";

  return (
    <div className="min-h-[100dvh] sm:flex sm:items-center sm:justify-center sm:py-6 lg:py-3">
      <PixelStyles />
      <div
        className={`relative mx-auto flex h-[100dvh] w-full flex-col overflow-hidden bg-[#EEF6EB] text-ink transition-[max-width] duration-200 sm:h-[min(860px,calc(100dvh-3rem))] lg:h-[min(900px,calc(100dvh-1.5rem))] sm:rounded-[22px] sm:border-2 sm:border-ink sm:shadow-[0_5px_0_var(--color-ink)] ${
          sideBySide ? "max-w-[min(860px,calc((min(900px,100dvh-1.5rem)-20px)*0.92))]" : "max-w-[430px]"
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
                    onPet={onPet}
                    onEvolutionSeen={onEvolutionSeen}
                    onAction={setAction}
                  />
                </div>
              </div>
            </main>

            {/* Pending Invite Pill */}
            {room.pendingInvite ? <PendingInvitePill invite={room.pendingInvite} /> : null}

            {/* Compact Floating Top-Right Wing Switcher Pill (+ Both Wings toggle on >= 900px; stays visible in decorateMode on mobile) */}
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
                      activeWing === "cottage" ? "bg-butter text-ink border border-ink" : "text-ink/70 hover:text-ink"
                    }`}
                  >
                    🏡 Cottage
                    {activeWing !== "cottage" && wingAlerts.cottage ? (
                      <span aria-hidden="true" className="absolute top-0.5 right-0.5 h-2 w-2 rounded-full border border-ink bg-terracotta" />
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
                      activeWing === "annex" ? "bg-butter text-ink border border-ink" : "text-ink/70 hover:text-ink"
                    }`}
                  >
                    🌻 Yard &amp; Annex
                    {activeWing !== "annex" && wingAlerts.annex ? (
                      <span aria-hidden="true" className="absolute top-0.5 right-0.5 h-2 w-2 rounded-full border border-ink bg-terracotta" />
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

            <ActionModals open={action} room={room} onClose={() => setAction(null)} onMutation={onMutation} />

            {/* Cozy Slide-Up House Sheets (All 8 Sheet Kinds!) */}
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

/* ---------------------------------- Loading ---------------------------------- */

function LoadingRoom({ error, onRetry }: { error: string | null; onRetry: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 py-24 text-center">
      <img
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
