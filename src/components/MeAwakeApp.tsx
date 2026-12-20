"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type {
  MovePetResponse,
  MutationResponse,
  PendingInviteDTO,
  RoomItemDTO,
  RoomStateResponse,
} from "@/lib/api-types";
import { getDuckDialogue, type CountdownPhase } from "@/lib/game/countdown";
import { ROOMS, ROOM_SLOTS, itemSlotKind, type RoomId, type RoomSlot } from "@/lib/room-slots";
import { ActionModals, type ActionKind } from "./ActionModals";
import { ApiRequestError, apiRequest, errorMessage } from "./api-client";
import { HouseSheet } from "./HouseSheet";
import { CopyInviteButton, useInviteUrl } from "./invite-ui";
import {
  IsometricRoomStage,
  STACKED_FLOOR_ORDER,
  WarmEggCard,
  type HouseSheetKind,
  type StagePop,
} from "./IsometricRoomStage";
import { MemoriesTab } from "./MemoriesTab";
import { MilestonesTab } from "./MilestonesTab";
import { PetStatusSheet } from "./PetStatusSheet";
import { PixelButton, PixelStyles } from "./pixel-ui";
import { QuestsSheet } from "./QuestsSheet";
import { ShopTab } from "./ShopTab";
import { SlotPickerSheet } from "./SlotPickerSheet";
import { isSfxMuted, playLevelUp, playTap, setSfxMuted } from "./sound-fx";

const POLL_MS = 12_000;
const PET_THROTTLE_MS = 1500;
const HATCH_MS = 2600;

const FLOOR_ORDER_TOP_DOWN: readonly RoomId[] = ["garden", "loft", "living"];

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
  journey: { title: "Journey & Settings", icon: "🗺️" },
  quests: { title: "Calendar & Quests", icon: "📅" },
  pet: { title: "Pet Status", icon: "🐥" },
};

export function MeAwakeApp() {
  const router = useRouter();
  const [room, setRoom] = useState<RoomStateResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [decorateMode, setDecorateMode] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<RoomSlot | null>(null);
  const [sheet, setSheet] = useState<HouseSheetKind | null>(null);
  const [action, setAction] = useState<ActionKind | null>(null);

  const [speech, setSpeech] = useState<{ text: string; key: number; cta?: "shop" | "journey" | "decorate" } | null>(null);
  const [pops, setPops] = useState<StagePop[]>([]);
  const [reactKey, setReactKey] = useState(0);
  const [feedReactKey, setFeedReactKey] = useState(0);
  const [confettiKey, setConfettiKey] = useState(0);
  const [hatching, setHatching] = useState(false);
  const [toast, setToast] = useState<{ text: string; key: number } | null>(null);
  const [muted, setMuted] = useState(false);

  // Scroll viewport & floating "Find [PetName]" chip state
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const didInitialScrollRef = useRef(false);
  const prevServerPetRoomRef = useRef<RoomId | null>(null);
  const inFlightMoveRef = useRef(0);
  const floorRatiosRef = useRef<Record<RoomId, number>>({ garden: 0, loft: 0, living: 0 });
  const [visibleFloors, setVisibleFloors] = useState<Record<RoomId, boolean>>({
    garden: false,
    loft: false,
    living: true,
  });
  const [mostVisibleFloor, setMostVisibleFloor] = useState<RoomId>("living");

  const effectiveDuckRoom: RoomId =
    !room || room.couple.petStage === "egg" || hatching ? "living" : room.couple.petRoom;

  useEffect(() => {
    setMuted(isSfxMuted());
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

  const scrollToFloor = useCallback((floorId: RoomId, behavior: ScrollBehavior = "smooth") => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const el = scroller.querySelector<HTMLElement>(`[data-floor-id="${floorId}"]`);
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
  }, []);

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

  const load = useCallback(async () => {
    const moveVersionAtStart = inFlightMoveRef.current;
    try {
      const next = await apiRequest<RoomStateResponse>("/api/room");
      // Ignore stale polls that raced an optimistic movePet call.
      if (inFlightMoveRef.current !== moveVersionAtStart) return;

      const prevRoom = prevServerPetRoomRef.current;
      const nextRoom = next.couple.petStage === "egg" ? "living" : next.couple.petRoom;
      prevServerPetRoomRef.current = nextRoom;

      if (
        prevRoom !== null &&
        prevRoom !== nextRoom &&
        next.couple.petRoomMovedBy &&
        next.couple.petRoomMovedBy !== next.currentPartner.slug
      ) {
        const other = next.currentPartner.slug === "you" ? next.partners.partner : next.partners.you;
        const otherFirst = other.name.split(/\s+/)[0] || other.name;
        const petName = next.couple.petName?.trim() || "your duck";
        showToast(`${otherFirst} moved ${petName} to ${ROOMS[nextRoom].label} 🐾`);
      }

      setRoom(next);
      setLoadError(null);
    } catch (e) {
      if (!handleAuthError(e)) setLoadError(errorMessage(e));
    }
  }, [handleAuthError, showToast]);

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

  // Initial auto-scroll immediately centers the floor where couple.petRoom currently sits
  useEffect(() => {
    if (!room || didInitialScrollRef.current) return;
    didInitialScrollRef.current = true;
    const targetFloor: RoomId = room.couple.petStage === "egg" ? "living" : room.couple.petRoom;
    requestAnimationFrame(() => {
      scrollToFloor(targetFloor, "instant");
    });
  }, [room, scrollToFloor]);

  // Observe which dollhouse floors are visible in the scroll viewport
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
          garden: ratios.garden >= 0.55,
          loft: ratios.loft >= 0.55,
          living: ratios.living >= 0.55,
        });
        let best: RoomId = "living";
        let bestRatio = -1;
        for (const id of FLOOR_ORDER_TOP_DOWN) {
          if (ratios[id] > bestRatio) {
            bestRatio = ratios[id];
            best = id;
          }
        }
        setMostVisibleFloor(best);
      },
      {
        root: scroller,
        threshold: [0, 0.15, 0.35, 0.55, 0.75, 1],
      },
    );

    for (const s of sections) observer.observe(s);
    return () => observer.disconnect();
  }, [Boolean(room)]);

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

  /** Shared persisted duck move across both partners (`POST /api/pet/move`). */
  const onMovePet = useCallback(
    (targetRoom: RoomId) => {
      if (!room) return;
      if (room.couple.petStage === "egg") {
        showToast("The egg stays cozy in 1F Living until it hatches! 🥚");
        return;
      }
      if (room.couple.petRoom === targetRoom) return;

      const prevRoom = room.couple.petRoom;
      const prevMovedBy = room.couple.petRoomMovedBy;
      const prevMovedAt = room.couple.petRoomMovedAt;
      const moveId = ++inFlightMoveRef.current;

      // Optimistic update so the duck hops floors instantaneously!
      prevServerPetRoomRef.current = targetRoom;
      setRoom((prev) =>
        prev
          ? {
              ...prev,
              couple: {
                ...prev.couple,
                petRoom: targetRoom,
                petRoomMovedBy: prev.currentPartner.slug,
                petRoomMovedAt: new Date().toISOString(),
              },
            }
          : prev,
      );

      apiRequest<MovePetResponse>("/api/pet/move", "POST", { room: targetRoom })
        .then((res) => {
          if (inFlightMoveRef.current !== moveId) return;
          prevServerPetRoomRef.current = res.state.couple.petRoom;
          setRoom(res.state);
        })
        .catch((e) => {
          if (handleAuthError(e)) return;
          if (inFlightMoveRef.current !== moveId) return;
          prevServerPetRoomRef.current = prevRoom;
          setRoom((prev) =>
            prev
              ? {
                  ...prev,
                  couple: {
                    ...prev.couple,
                    petRoom: prevRoom,
                    petRoomMovedBy: prevMovedBy,
                    petRoomMovedAt: prevMovedAt,
                  },
                }
              : prev,
          );
          showToast(errorMessage(e));
        });
    },
    [handleAuthError, room, showToast],
  );

  const applyMutation = useCallback(
    (res: MutationResponse, opts: { quiet?: boolean } = {}) => {
      prevServerPetRoomRef.current = res.state.couple.petStage === "egg" ? "living" : res.state.couple.petRoom;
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
        scrollToFloor("living", "smooth");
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
    [pushPops, say, scrollToFloor, showToast],
  );

  const onMutation = useCallback(
    (res: MutationResponse) => {
      applyMutation(res);
      setFeedReactKey((k) => k + 1);
      setSheet(null);
      setDecorateMode(false);
      // Feeding activities move the duck back to 1F Living — smoothly scroll down to watch!
      requestAnimationFrame(() => scrollToFloor("living", "smooth"));
    },
    [applyMutation, scrollToFloor],
  );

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
    async (petName: string) => {
      try {
        const res = await apiRequest<MutationResponse>("/api/egg/warm", "POST", petName ? { petName } : {});
        applyMutation(res);
        if (!res.feedback.hatched) say("*the egg wiggles happily* 🔥");
      } catch (e) {
        if (!handleAuthError(e)) throw e;
      }
    },
    [applyMutation, handleAuthError, say],
  );

  const onEvolutionSeen = useCallback(async () => {
    const res = await apiRequest<{ ok: true; state: RoomStateResponse }>("/api/evolution/seen", "POST");
    prevServerPetRoomRef.current = res.state.couple.petRoom;
    setRoom(res.state);
    setReactKey((k) => k + 1);
  }, []);

  const onCountdownTap = () => {
    if (!room) return "";
    const { countdown } = room;
    countdownTaps.current += 1;
    const line = getDuckDialogue(countdown.phase, countdown.tripDay + countdownTaps.current);
    const lead =
      countdown.phase === "reunion"
        ? "🎉 Reunited!"
        : countdown.phase === "final_24h"
          ? "🎫 Less than a day!"
          : `${PHASE_ICON[countdown.phase]} ${countdown.daysLeft}d left.`;
    const full = `${lead} ${line}`;
    say(full);
    setReactKey((k) => k + 1);
    if (countdown.phase === "reunion" || countdown.phase === "final_24h") setConfettiKey((k) => k + 1);
    return full;
  };

  /** Close any sheet and activate Decorate Mode across all 3 floors. */
  const onEnterDecorateMode = useCallback(() => {
    setSheet(null);
    setSelectedSlot(null);
    setDecorateMode(true);
  }, []);

  /** Close Shop, activate Decorate Mode across all 3 floors, and scroll to the best compatible floor! */
  const onStartDecorateForItem = useCallback(
    (item: RoomItemDTO) => {
      const kind = itemSlotKind(item);
      if (!kind) return;
      const fitsCurrent = ROOM_SLOTS.some((s) => s.room === mostVisibleFloor && s.kind === kind);
      const fitsDuck = ROOM_SLOTS.some((s) => s.room === effectiveDuckRoom && s.kind === kind);
      const targetRoom: RoomId = fitsCurrent
        ? mostVisibleFloor
        : fitsDuck
          ? effectiveDuckRoom
          : (FLOOR_ORDER_TOP_DOWN.find((r) => ROOM_SLOTS.some((s) => s.room === r && s.kind === kind)) ?? "living");
      setSheet(null);
      setSelectedSlot(null);
      setDecorateMode(true);
      requestAnimationFrame(() => scrollToFloor(targetRoom, "smooth"));
      showToast(`Tap a glowing ${kind} spot for ${item.name} 🪄`);
    },
    [effectiveDuckRoom, mostVisibleFloor, scrollToFloor, showToast],
  );

  // Contextual bottom floating pills — NEVER permanent bars!
  const showWarmEggCard = Boolean(room && room.couple.petStage === "egg" && !hatching && !decorateMode);
  const duckFloorVisible = visibleFloors[effectiveDuckRoom];
  const showFindDuckChip = Boolean(room && !decorateMode && !showWarmEggCard && !duckFloorVisible);
  const duckFloorIdx = FLOOR_ORDER_TOP_DOWN.indexOf(effectiveDuckRoom);
  const viewerFloorIdx = FLOOR_ORDER_TOP_DOWN.indexOf(mostVisibleFloor);
  const duckArrow = duckFloorIdx < viewerFloorIdx ? "↑" : "↓";
  const duckFloorBadge =
    STACKED_FLOOR_ORDER.find((f) => f.id === effectiveDuckRoom)?.floor ?? "1F";
  const chipPetName = room?.couple.petName?.trim() || (room?.couple.petStage === "egg" ? "Egg" : "Duck");
  const activeSheetIcon =
    sheet === "pet" ? (room?.couple.isRadiant ? "👑" : "🐥") : sheet ? SHEET_META[sheet].icon : "";

  return (
    <div className="min-h-[100dvh] sm:flex sm:items-center sm:justify-center sm:py-6">
      <PixelStyles />
      <div className="relative mx-auto flex h-[100dvh] w-full max-w-[430px] flex-col overflow-hidden bg-[#EEF6EB] text-ink sm:h-[min(860px,calc(100dvh-3rem))] sm:rounded-[22px] sm:border-2 sm:border-ink sm:shadow-[0_5px_0_var(--color-ink)]">
        {!room ? (
          <LoadingRoom error={loadError} onRetry={() => void load()} />
        ) : (
          <>
            {/* 100% Full-Bleed Scrollable 3-Story Connected Isometric Cottage (Zero TopBar / Zero StatusFooter!) */}
            <main
              ref={scrollRef}
              data-dollhouse-scroll="true"
              className="mw-scroll-none relative h-full w-full overflow-y-auto overscroll-contain bg-[#EEF6EB]"
            >
              <div
                className={`flex min-h-full w-full flex-col ${room.pendingInvite ? "pt-[48px]" : ""} ${showWarmEggCard ? "pb-[124px]" : ""}`}
              >
                <div className="my-auto w-full shrink-0">
                  <IsometricRoomStage
                    room={room}
                    duckRoom={effectiveDuckRoom}
                    decorateMode={decorateMode}
                    onToggleDecorate={toggleDecorate}
                    onOpenSheet={setSheet}
                    onSelectSlot={setSelectedSlot}
                    onMovePet={onMovePet}
                    onNotify={showToast}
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

            {/* Contextual Floating Pending Invite Pill (gone permanently once both partners join) */}
            {room.pendingInvite ? <PendingInvitePill invite={room.pendingInvite} /> : null}

            {/* Contextual Floating Decorate Mode Bottom Pill (ONLY when decorateMode === true) */}
            {decorateMode ? (
              <div
                data-decorate-banner="true"
                className="absolute bottom-[calc(12px+var(--safe-bottom))] left-1/2 z-30 flex w-max max-w-[calc(100%-20px)] -translate-x-1/2 animate-[mw-pop-in_.2s_ease-out] items-center gap-1.5 rounded-full border-2 border-ink bg-[#FFF9E6]/95 px-2.5 py-1.5 shadow-[0_3px_0_var(--color-ink)] backdrop-blur-[2px]"
              >
                <p className="min-w-0 truncate pl-1 text-[10.5px] font-extrabold text-ink">
                  🪄 Tap a glowing spot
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

            {/* Contextual Floating Warm Egg Card (ONLY when petStage === "egg" && !hatching) */}
            {showWarmEggCard ? (
              <div className="absolute bottom-[calc(12px+var(--safe-bottom))] left-1/2 z-30 w-[calc(100%-24px)] max-w-[388px] -translate-x-1/2 animate-[mw-pop-in_.22s_ease-out]">
                <WarmEggCard room={room} onWarmEgg={onWarmEgg} />
              </div>
            ) : null}

            {/* Contextual Floating "Find [PetName]" chip (ONLY when duck's floor is scrolled out of view) */}
            {showFindDuckChip ? (
              <button
                type="button"
                data-find-duck-chip="true"
                onClick={() => {
                  playTap();
                  scrollToFloor(effectiveDuckRoom, "smooth");
                }}
                className="absolute bottom-[calc(12px+var(--safe-bottom))] left-1/2 z-30 flex -translate-x-1/2 animate-[mw-pop-in_.2s_ease-out] items-center gap-1.5 rounded-full border-[1.5px] border-ink bg-[#FFF9E6]/95 px-3 py-1.5 text-[11px] font-extrabold whitespace-nowrap text-ink shadow-[0_2px_0_var(--color-ink)] backdrop-blur-[2px] active:translate-y-[1px]"
              >
                <span aria-hidden="true">{duckArrow}</span>
                <span>
                  {chipPetName} is on {duckFloorBadge}
                </span>
              </button>
            ) : null}

            <ActionModals open={action} room={room} onClose={() => setAction(null)} onMutation={onMutation} />

            {/* Cozy Slide-Up House Sheets (Memories, Shop & Wardrobe, Journey & Settings, Calendar & Quests, Pet Status) */}
            <HouseSheet
              open={sheet !== null}
              title={sheet ? SHEET_META[sheet].title : ""}
              icon={activeSheetIcon}
              onClose={() => setSheet(null)}
            >
              {sheet === "memories" ? <MemoriesTab room={room} /> : null}
              {sheet === "shop" ? (
                <ShopTab
                  room={room}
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
                    prevServerPetRoomRef.current = state.couple.petRoom;
                    setRoom(state);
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
                    requestAnimationFrame(() => scrollToFloor(effectiveDuckRoom, "smooth"));
                  }}
                  onFocusEgg={() => {
                    playTap();
                    setSheet(null);
                    requestAnimationFrame(() => scrollToFloor("living", "smooth"));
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
                  onOpenAction={(kind) => {
                    playTap();
                    setSheet(null);
                    setAction(kind);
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
                : decorateMode || showFindDuckChip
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
