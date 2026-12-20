"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import type { RoomItemDTO, RoomStateResponse } from "@/lib/api-types";
import {
  ROOMS,
  effectivePlacement,
  slotsForRoom,
  type RoomId,
  type RoomSlot,
} from "@/lib/room-slots";
import type { ActionKind } from "./ActionModals";
import { errorMessage } from "./api-client";
import { DecorItemView, type DecorToggleState } from "./DecorItemView";
import {
  calendarHeaderLabel,
  computeQuestCounts,
  computeSpeechBubblePlacement,
  formatClock,
  isDaylightTime,
  isDuckNearBowl,
  type BoxRect,
  type SpeechBubbleObstacle,
} from "./diegetic-helpers";
import {
  CLIMB_SPEED,
  GARDEN_HOTSPOTS,
  GARDEN_POIS,
  LEFT_WINDOW_GLASS_CLIP,
  LOFT_HOTSPOTS,
  LOFT_POIS,
  NAP_MAX_MS,
  NAP_MIN_MS,
  POIS,
  POND_CENTER,
  PROMPT_ENVELOPE_ANCHOR,
  RIGHT_WINDOW_GLASS_CLIP,
  ROOM_FLOORS,
  ROOM_HOTSPOTS,
  RUN_SPEED,
  SWIM_MAX_MS,
  SWIM_MIN_MS,
  WALK_SPEED,
  canAutoRoamFrom,
  chooseNextRoomBehavior,
  clampToRoomFloor,
  createInitialDuckState,
  floorForY,
  getActiveObstacles,
  isInStairAlcove,
  isPointInPolygon,
  planFloorTransfer,
  planWalkTo,
  planZoomies,
  replanDuringClimb,
  roomHomePoint,
  stepDuckMovement,
  type DuckActivity,
  type DuckMotionState,
  type Facing,
  type ObstacleEllipse,
  type PoiId,
  type Point,
} from "./duck-ai";
import { ConfettiBurst, ErrorNote, PixelButton, inputClass } from "./pixel-ui";
import {
  playChime,
  playChirp,
  playClick,
  playEat,
  playEggWiggle,
  playFootstep,
  playNap,
  playQuack,
  playRustle,
  playSnowChime,
  playSplash,
  playSqueak,
  playSunbeam,
  playTap,
  playWindChime,
  playZoomies,
  startRecordPlayerMusic,
  stopRecordPlayerMusic,
} from "./sound-fx";
import {
  BOWL_ANCHOR,
  BOWL_HITBOX_PCT,
  COTTAGE_IMAGE,
  COTTAGE_WH_RATIO,
  COTTAGE_ZOOM,
  FLOOR_BANDS,
  HOUSE_LAYER_BED_RIM,
  HOUSE_LAYER_CALENDAR,
  HOUSE_LAYER_LEFT_WINDOW_FRAME,
  HOUSE_LAYER_PLANT,
  ROOM_BACKDROP,
  SOUVENIR_REACTIONS,
  STAGE_FULL_NAME,
  SUITCASE_ANCHOR,
  anchorStyle,
  decorItemAnchor,
  decorObstacleFor,
  duckAnchorAt,
  duckHitboxPct,
  duckSleepEyelids,
  duckSprite,
  hatKindFromAsset,
  hatStyle,
  headCenterPct,
  shelfAnchorFor,
  slotCenterPct,
  type DuckPose,
} from "./sprite-layout";

export interface StagePop {
  id: number;
  text: string;
  tone: "exp" | "star" | "level";
}

export type HouseSheetKind = "memories" | "shop" | "journey" | "quests" | "pet";

type SpeechCta = "shop" | "journey" | "decorate";

export type PetMoveIntent =
  | { kind: "home" }
  | {
      kind: "walk";
      point: Point;
      arriveActivity?: DuckActivity;
      arriveFacing?: Facing | null;
      targetPoi?: PoiId | null;
    }
  | { kind: "pond" }
  | { kind: "bed" }
  | { kind: "bowl"; openMenu?: boolean; munch?: boolean };

/** Top-to-bottom cottage floor order. */
export const STACKED_FLOOR_ORDER: readonly {
  id: RoomId;
  floor: string;
  name: string;
  icon: string;
  zStack: number;
}[] = [
  { id: "garden", floor: "3F", name: "Conservatory", icon: "🌿", zStack: 3 },
  { id: "loft", floor: "2F", name: "Attic Loft", icon: "📖", zStack: 2 },
  { id: "living", floor: "1F", name: "Living", icon: "🏠", zStack: 1 },
];

interface Props {
  room: RoomStateResponse;
  /** Shared persisted floor the duck (or egg) is currently on. */
  duckRoom: RoomId;
  decorateMode: boolean;
  onToggleDecorate: (next?: boolean) => void;
  onOpenSheet: (sheet: HouseSheetKind) => void;
  onSelectSlot: (slot: RoomSlot) => void;
  /** Called when the user taps a floor/object to move a hatched duck to another floor. */
  onMovePet: (targetRoom: RoomId, intent?: PetMoveIntent) => void;
  /** Called when the user tries to move an unhatched egg out of 1F Living. */
  onNotify: (text: string) => void;
  /** Scroll container ref so the 1F bowl menu closes cleanly on scroll. */
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  /** Transient line for the duck (feedback, countdown taps). Wins over the default bubble. */
  speech: { text: string; key: number; cta?: SpeechCta } | null;
  pops: StagePop[];
  /** Bump to make the duck hop happily. */
  reactKey: number;
  /** Bump after a feeding activity (check-in/photo/prompt/moment) to run to the bowl and munch! */
  feedReactKey: number;
  /** Bump to replay confetti over the duck's floor. */
  confettiKey: number;
  hatching: boolean;
  onPet: () => void;
  onEvolutionSeen: () => Promise<void>;
  onAction: (kind: ActionKind) => void;
}

const PET_LINES = [
  "Quack! 💛",
  "*happy waddle*",
  "Missed you both!",
  "*cozy chirp*",
  "Hehe, that tickles!",
  "More pats please!",
];
const EGG_LINES = [
  "*wiggle wiggle*",
  "*tap tap* Is it warm out there?",
  "*the egg feels cozy*",
  "*soft warm heartbeat*",
];
const SWIM_LINES = [
  "*splash splash!* Best pond ever! 💧",
  "Floating like a cloud! 🦆",
  "Cool toes, happy duck! 💦",
  "Lily pad life is so cozy! 🌿",
];
const EGG_STAY_TEXT = "The egg stays cozy in 1F Living until it hatches! 🥚";

interface Heart {
  id: number;
  drift: number;
  x: number;
  y: number;
}
interface RoomHeart {
  id: number;
  x: number;
  y: number;
  drift: number;
}
interface DustPuff {
  id: number;
  x: number;
  y: number;
  dx: number;
}
interface FloorRipple {
  id: number;
  x: number;
  y: number;
}
interface SnowBurst {
  id: number;
  flakes: { x: number; dx: number; delay: number; size: number }[];
}
interface LeafParticle {
  id: number;
  x: number;
  y: number;
  dx: number;
  delay: number;
  color: string;
}
interface CrumbParticle {
  id: number;
  x: number;
  y: number;
  dx: number;
  color: string;
}
interface SteamParticle {
  id: number;
  x: number;
  y: number;
  dx: number;
  delay: number;
}
interface SparkleTrailDot {
  id: number;
  x: number;
  y: number;
}
interface EmberParticle {
  id: number;
  x: number;
  dx: number;
}
interface SunMote {
  id: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  delay: number;
}
interface SplashDrop {
  id: number;
  x: number;
  y: number;
  dx: number;
}
interface StarSparkle {
  id: number;
  x: number;
  y: number;
  delay: number;
}
interface ArrivalPuff {
  id: number;
  x: number;
  y: number;
}

interface DuckVisualUi {
  activity: DuckActivity;
  facing: Facing;
  inBed: boolean;
  inPond: boolean;
  isZooming: boolean;
  isClimbing: boolean;
  climbingToRoom: RoomId | null;
}

function toVisualUi(s: DuckMotionState): DuckVisualUi {
  return {
    activity: s.activity,
    facing: s.facing,
    inBed: s.inBed,
    inPond: s.inPond,
    isZooming: s.isZooming,
    isClimbing: s.isClimbing,
    climbingToRoom: s.climbingToRoom,
  };
}

function sameVisualUi(a: DuckVisualUi, b: DuckVisualUi): boolean {
  return (
    a.activity === b.activity &&
    a.facing === b.facing &&
    a.inBed === b.inBed &&
    a.inPond === b.inPond &&
    a.isZooming === b.isZooming &&
    a.isClimbing === b.isClimbing &&
    a.climbingToRoom === b.climbingToRoom
  );
}

function useNow(intervalMs: number): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setReduced(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

/** Converts a pointer event on the zoomed cottage plane into % coordinates of 756x1344 art. */
function pointerToCottagePct(e: { clientX: number; clientY: number }, el: HTMLElement): Point {
  const rect = el.getBoundingClientRect();
  return {
    x: ((e.clientX - rect.left) / rect.width) * 100,
    y: ((e.clientY - rect.top) / rect.height) * 100,
  };
}

/** Maps a cottage Y% (of 1344) into the outer clipped wrapper's vertical %. */
function cottageYToWrapperPct(cottageY: number): number {
  const planeHeightRatio = COTTAGE_ZOOM.widthPct * (1344 / 756); // 224
  const topTrim = (-COTTAGE_ZOOM.topOffsetPct / 100) * COTTAGE_ZOOM.containerAspectPct; // 5.538
  return (((cottageY / 100) * planeHeightRatio - topTrim) / COTTAGE_ZOOM.containerAspectPct) * 100;
}

/** Computes fine-grained z-index ordered by cottage Y across all 3 stories (`0..1000`). */
function depthZ(y: number): number {
  return Math.round(y * 10);
}

/** Determines which floor's walkable slab a tap inside the unified cottage plane belongs to. */
function hitTestFloorTap(p: Point): RoomId | null {
  for (const floorId of ["garden", "loft", "living"] as const) {
    if (isPointInPolygon(p, ROOM_FLOORS[floorId])) return floorId;
  }
  // Allow slight forgiveness right near the edge of each walkable floor slab.
  if (p.y >= 76.5 && p.y <= 93.0) return "living";
  if (p.y >= 52.0 && p.y <= 67.2) return "loft";
  if (p.y >= 29.0 && p.y <= 45.0) return "garden";
  return null;
}

/** Guard ensuring a bumped reaction key triggers strictly once across stage transitions. */
export function shouldHandleKeyBump(nextKey: number, lastHandledKey: number): boolean {
  return nextKey > 0 && nextKey !== lastHandledKey;
}

interface PlacedEntry {
  item: RoomItemDTO;
  room: RoomId;
  slotId: string;
  kind: "floor" | "wall" | "rug" | "pond" | "shelf";
}

export function IsometricRoomStage({
  room,
  duckRoom,
  decorateMode,
  onToggleDecorate,
  onOpenSheet,
  onSelectSlot,
  onMovePet,
  onNotify,
  scrollContainerRef,
  speech,
  pops,
  reactKey,
  feedReactKey,
  confettiKey,
  hatching,
  onPet,
  onEvolutionSeen,
  onAction,
}: Props) {
  const { couple, bowl, countdown, latestPartnerNote, petMood, partners, currentPartner, quests } = room;
  const stage = couple.petStage;
  const isEgg = stage === "egg" && !hatching;
  const effectiveDuckRoom: RoomId = isEgg || hatching ? "living" : duckRoom;
  const petName = couple.petName?.trim() || (stage === "egg" ? "Egg" : "Duck");
  const reducedMotion = usePrefersReducedMotion();
  const showSuitcase = countdown.props.includes("suitcase");
  const now = useNow(10_000);

  const viewerIsYou = currentPartner.slug === "you";
  const otherPartner = viewerIsYou ? partners.partner : partners.you;
  const otherFirstName = otherPartner.name.split(/\s+/)[0] || otherPartner.name;
  const mineFed = viewerIsYou ? bowl.youFed : bowl.partnerFed;
  const otherFed = viewerIsYou ? bowl.partnerFed : bowl.youFed;
  const promptPending = Boolean(room.todayPrompt && !room.todayPrompt.yourAnswer);
  const questCounts = useMemo(() => computeQuestCounts(quests), [quests]);

  // Subtle golden shimmer pulse on the moving EXP plate whenever EXP or level increases
  const prevProgressRef = useRef<{ level: number; exp: number }>({
    level: couple.petLevel,
    exp: couple.petExp,
  });
  const [expPulseKey, setExpPulseKey] = useState(0);
  useEffect(() => {
    const prev = prevProgressRef.current;
    if (couple.petLevel > prev.level || (couple.petLevel === prev.level && couple.petExp > prev.exp)) {
      setExpPulseKey((k) => k + 1);
    }
    prevProgressRef.current = { level: couple.petLevel, exp: couple.petExp };
  }, [couple.petLevel, couple.petExp]);

  // Placed items grouped by floor
  const placedByRoom = useMemo(() => {
    const map: Record<RoomId, PlacedEntry[]> = { living: [], loft: [], garden: [] };
    for (const floorId of ["garden", "loft", "living"] as const) {
      const roomSlotList = slotsForRoom(floorId);
      for (const item of room.roomItems) {
        if (!item.unlocked) continue;
        if (item.category !== "furniture" && item.category !== "souvenir") continue;
        const p = effectivePlacement(item);
        if (!p || p.room !== floorId) continue;
        const slotDef = roomSlotList.find((s) => s.id === p.slot);
        if (!slotDef) continue;
        map[floorId].push({ item, room: floorId, slotId: p.slot, kind: slotDef.kind });
      }
    }
    return map;
  }, [room.roomItems]);

  const placedSlotMaps = useMemo(() => {
    const map: Record<RoomId, Map<string, RoomItemDTO>> = {
      living: new Map(),
      loft: new Map(),
      garden: new Map(),
    };
    for (const floorId of ["garden", "loft", "living"] as const) {
      for (const entry of placedByRoom[floorId]) map[floorId].set(entry.slotId, entry.item);
    }
    return map;
  }, [placedByRoom]);

  const obstaclesByRoom = useMemo<Record<RoomId, ObstacleEllipse[]>>(() => {
    const map: Record<RoomId, ObstacleEllipse[]> = { living: [], loft: [], garden: [] };
    for (const floorId of ["garden", "loft", "living"] as const) {
      for (const entry of placedByRoom[floorId]) {
        const o = decorObstacleFor(entry.item, floorId, entry.slotId);
        if (o) map[floorId].push(o);
      }
    }
    return map;
  }, [placedByRoom]);

  const allFurniture = useMemo(
    () =>
      (["garden", "loft", "living"] as const).flatMap((floorId) =>
        placedByRoom[floorId].filter((e) => e.item.category === "furniture"),
      ),
    [placedByRoom],
  );

  const livingSouvenirs = useMemo(
    () => placedByRoom.living.filter((e) => e.item.category === "souvenir"),
    [placedByRoom.living],
  );

  // Interactive decoration toggles (shared across the entire cottage)
  const [decorToggles, setDecorToggles] = useState<DecorToggleState>({
    lampOn: true,
    lanternOn: true,
    recordPlaying: false,
    fairyTwinkle: true,
  });

  // Stop looping vinyl music if paused, removed from all floors, or unmounted
  const hasRecordPlayerAnywhere = useMemo(
    () =>
      allFurniture.some(
        (e) => e.item.category === "furniture" && e.item.itemKey === "decor_record_player",
      ),
    [allFurniture],
  );
  useEffect(() => {
    if (!decorToggles.recordPlaying || !hasRecordPlayerAnywhere) {
      stopRecordPlayerMusic();
    }
  }, [decorToggles.recordPlaying, hasRecordPlayerAnywhere]);
  useEffect(() => () => stopRecordPlayerMusic(), []);

  // Refs kept fresh for rAF & stable callbacks
  const roomRef = useRef(room);
  roomRef.current = room;
  const duckRoomRef = useRef<RoomId>(effectiveDuckRoom);
  duckRoomRef.current = effectiveDuckRoom;
  const isEggRef = useRef(isEgg);
  isEggRef.current = isEgg;
  const hatchingRef = useRef(hatching);
  hatchingRef.current = hatching;
  const stageRef = useRef(stage);
  stageRef.current = stage;
  const reducedRef = useRef(reducedMotion);
  reducedRef.current = reducedMotion;
  const showSuitcaseRef = useRef(showSuitcase);
  showSuitcaseRef.current = showSuitcase;
  const obstaclesByRoomRef = useRef(obstaclesByRoom);
  obstaclesByRoomRef.current = obstaclesByRoom;
  const decorateModeRef = useRef(decorateMode);
  decorateModeRef.current = decorateMode;

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const cottagePlaneRef = useRef<HTMLDivElement | null>(null);
  const duckOuterRef = useRef<HTMLDivElement | null>(null);
  const expPlateRef = useRef<HTMLButtonElement | null>(null);
  const expPlatePointerDownRef = useRef(false);
  const expPlateResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bowlCarePipsRef = useRef<HTMLButtonElement | null>(null);
  const bubbleRef = useRef<HTMLDivElement | null>(null);
  const bubbleTailRef = useRef<HTMLSpanElement | null>(null);
  const bowlBtnRef = useRef<HTMLButtonElement | null>(null);
  const bowlMenuRef = useRef<HTMLDivElement | null>(null);
  const bowlMenuDismissedByOutsideRef = useRef(false);
  const bowlDismissResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bowlMenuOpenRef = useRef(false);
  const bowlPipsHiddenRef = useRef(false);
  const [bowlPipsHiddenByDuck, setBowlPipsHiddenByDuck] = useState(false);
  const fadedBadgesRef = useRef<Set<HTMLElement>>(new Set());

  const layoutCacheRef = useRef<{
    wrapW: number;
    wrapH: number;
    planeLeft: number;
    planeTop: number;
    planeW: number;
    planeH: number;
    badges: Array<{ id: string; rect: BoxRect; el: HTMLElement }>;
    bowlPipsRect: BoxRect | null;
    bowlRect: BoxRect | null;
    bubbleW: number;
    bubbleH: number;
    expPlateW: number;
    expPlateH: number;
  }>({
    wrapW: 0,
    wrapH: 0,
    planeLeft: 0,
    planeTop: 0,
    planeW: 0,
    planeH: 0,
    badges: [],
    bowlPipsRect: null,
    bowlRect: null,
    bubbleW: 0,
    bubbleH: 0,
    expPlateW: 72,
    expPlateH: 24,
  });

  // Motion ref drives rAF directly (ZERO 60fps React re-renders!)
  const motionRef = useRef<DuckMotionState>(createInitialDuckState(roomHomePoint(effectiveDuckRoom)));
  const [motionUi, setMotionUi] = useState<DuckVisualUi>(() => toVisualUi(motionRef.current));
  const motionUiRef = useRef<DuckVisualUi>(motionUi);
  motionUiRef.current = motionUi;

  const prevDuckRoomRef = useRef<RoomId>(effectiveDuckRoom);
  const pendingArrivalRef = useRef<{ room: RoomId; intent: PetMoveIntent } | null>(null);
  const nextRoamAtRef = useRef<number>(Date.now() + 4200);
  const lastPoiRef = useRef<PoiId | null>(effectiveDuckRoom === "garden" ? "deck" : "rug");
  const walkIsCommandedRef = useRef<boolean>(false);
  const dustAccumRef = useRef<number>(0);
  const sparkleAccumRef = useRef<number>(0);
  const eatTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const munchIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const splashIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const treatEatPosRef = useRef<Point | null>(null);
  const lastHandledFeedKeyRef = useRef<number>(feedReactKey);
  const lastHandledReactKeyRef = useRef<number>(reactKey);
  const lastHandledConfettiKeyRef = useRef<number>(confettiKey);
  const [activeConfettiKey, setActiveConfettiKey] = useState(0);

  /** Updates cached container, plane, badge, bubble, and EXP plate geometry (never called per walk tick!). */
  const measureLayoutCache = useCallback(() => {
    const wrap = wrapperRef.current;
    const plane = cottagePlaneRef.current;
    if (!wrap || !plane) return;
    const wRect = wrap.getBoundingClientRect();
    const pRect = plane.getBoundingClientRect();
    if (wRect.width <= 0 || wRect.height <= 0 || pRect.width <= 0 || pRect.height <= 0) return;

    const toRel = (r: DOMRect): BoxRect => ({
      left: r.left - wRect.left,
      top: r.top - wRect.top,
      right: r.right - wRect.left,
      bottom: r.bottom - wRect.top,
    });

    const badgeSelectors: Array<{ id: string; selector: string }> = [
      { id: "leftClock", selector: '[data-window-clock="left"]' },
      { id: "rightClock", selector: '[data-window-clock="right"]' },
      { id: "calendar", selector: '[data-calendar-badge="true"]' },
      { id: "envelope", selector: '[data-prompt-envelope="true"]' },
    ];
    const badges: Array<{ id: string; rect: BoxRect; el: HTMLElement }> = [];
    for (const { id, selector } of badgeSelectors) {
      const el = plane.querySelector<HTMLElement>(selector);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      badges.push({ id, rect: toRel(r), el });
    }

    const pipsEl = bowlCarePipsRef.current;
    const pipsRect = pipsEl ? toRel(pipsEl.getBoundingClientRect()) : null;
    const bowlEl = bowlBtnRef.current;
    const bowlRect = bowlEl ? toRel(bowlEl.getBoundingClientRect()) : null;
    const bEl = bubbleRef.current;
    const plateEl = expPlateRef.current;

    layoutCacheRef.current = {
      wrapW: wRect.width,
      wrapH: wRect.height,
      planeLeft: pRect.left - wRect.left,
      planeTop: pRect.top - wRect.top,
      planeW: pRect.width,
      planeH: pRect.height,
      badges,
      bowlPipsRect: pipsRect && pipsRect.right > pipsRect.left ? pipsRect : null,
      bowlRect: bowlRect && bowlRect.right > bowlRect.left ? bowlRect : null,
      bubbleW: bEl ? bEl.offsetWidth : layoutCacheRef.current.bubbleW,
      bubbleH: bEl ? bEl.offsetHeight : layoutCacheRef.current.bubbleH,
      expPlateW: plateEl && plateEl.offsetWidth > 0 ? plateEl.offsetWidth : layoutCacheRef.current.expPlateW,
      expPlateH: plateEl && plateEl.offsetHeight > 0 ? plateEl.offsetHeight : layoutCacheRef.current.expPlateH,
    };
  }, []);

  /** Syncs duck, EXP plate (zIndex 1035), bowl care pips proximity fade, and clamped speech bubble purely from cached geometry (ZERO per-frame reflow!). */
  const syncDuckDomPosition = useCallback(
    (pos: Point, napping: boolean, swimming: boolean, climbing: boolean, activity?: DuckActivity) => {
      const act = activity ?? motionUiRef.current.activity;
      const el = duckOuterRef.current;
      const st = hatchingRef.current ? "egg" : stageRef.current;
      const a = duckAnchorAt(st, pos.x, pos.y);
      const heightPct = a.size * COTTAGE_WH_RATIO;
      const tuckedInAlcove = isInStairAlcove(pos, climbing);

      if (el) {
        el.style.left = `${a.x - a.size / 2}%`;
        el.style.top = `${a.bottom - heightPct * (1 - a.padBottom)}%`;
        el.style.width = `${a.size}%`;
        el.style.opacity = tuckedInAlcove ? "0.38" : "1";
        el.style.zIndex = String(
          napping
            ? depthZ(77.6) // tucked behind bed-front-rim (782)
            : swimming
              ? depthZ(35.8) // above pond water & floatie
              : tuckedInAlcove
                ? 50 // behind wall plaster & stairs during hidden alcove climb
                : depthZ(pos.y),
        );
      }

      // Immediately hide/fade 1F bowl care pips when bowl menu is open or duck approaches/stands at bowl (0px² overlap!)
      const hidePipsForDuck = isDuckNearBowl(duckRoomRef.current, act, pos);
      const hidePips =
        isEggRef.current ||
        hatchingRef.current ||
        decorateModeRef.current ||
        bowlMenuOpenRef.current ||
        hidePipsForDuck;
      const pipsEl = bowlCarePipsRef.current;
      if (pipsEl) {
        pipsEl.style.opacity = hidePips ? "0" : "";
        pipsEl.style.pointerEvents = hidePips ? "none" : "";
      }
      if (bowlPipsHiddenRef.current !== hidePipsForDuck) {
        bowlPipsHiddenRef.current = hidePipsForDuck;
        setBowlPipsHiddenByDuck(hidePipsForDuck);
      }

      const cache = layoutCacheRef.current;
      if (cache.wrapW <= 0 || cache.wrapH <= 0 || cache.planeW <= 0 || cache.planeH <= 0) {
        return;
      }

      const duckCenterX = cache.planeLeft + (pos.x / 100) * cache.planeW;
      const duckBoxTopY =
        cache.planeTop + ((a.bottom - heightPct * (1 - a.padBottom)) / 100) * cache.planeH;
      const duckBoxH = (heightPct / 100) * cache.planeH;
      const duckBoxBottomY = duckBoxTopY + duckBoxH;

      // Top-level EXP plate positioned directly in wrapper coordinates (zIndex 1035, never behind furniture!)
      const showExpPlate =
        !isEggRef.current &&
        !hatchingRef.current &&
        !decorateModeRef.current &&
        !climbing &&
        !napping &&
        !swimming;
      const plateW = cache.expPlateW || 72;
      const plateH = cache.expPlateH || 24;
      let plateLeft = Math.max(6, Math.min(cache.wrapW - plateW - 6, duckCenterX - plateW / 2));
      const plateTop = Math.max(8, Math.min(cache.wrapH - plateH - 4, duckBoxBottomY + duckBoxH * 0.005));
      // Keep the entire 1F double food bowl tappable when the duck stands beside it.
      if (duckRoomRef.current === "living" && cache.bowlRect) {
        const br = cache.bowlRect;
        const overlapsY = plateTop < br.bottom + 2 && plateTop + plateH > br.top - 2;
        const overlapsX = plateLeft < br.right + 4 && plateLeft + plateW > br.left - 2;
        if (overlapsX && overlapsY) {
          plateLeft = Math.max(6, Math.min(cache.wrapW - plateW - 6, br.right + 4));
        }
      }
      const plateEl = expPlateRef.current;
      if (plateEl && showExpPlate) {
        plateEl.style.left = `${plateLeft}px`;
        plateEl.style.top = `${plateTop}px`;
      }

      // Speech bubble collision avoidance across all 1F diegetic badges using cached rects only
      const bEl = bubbleRef.current;
      if (bEl && !decorateModeRef.current) {
        const bw = cache.bubbleW || Math.min(210, cache.wrapW * 0.56);
        const bh = cache.bubbleH || 26;
        const duckClearBottomY = showExpPlate ? plateTop + plateH : duckBoxBottomY;
        const obstacles: SpeechBubbleObstacle[] = cache.badges.map((b) => ({
          id: b.id,
          rect: b.rect,
          isBadge: true,
        }));
        if (showExpPlate) {
          obstacles.push({
            id: "expPlate",
            rect: {
              left: plateLeft,
              top: plateTop,
              right: plateLeft + plateW,
              bottom: plateTop + plateH,
            },
            isBadge: false,
          });
        }
        // Keep the bubble off the duck's own head/body too.
        const bodyHalfW = (a.size / 100) * cache.planeW * 0.28;
        obstacles.push({
          id: "duckBody",
          rect: {
            left: duckCenterX - bodyHalfW,
            top: duckBoxTopY + duckBoxH * 0.14,
            right: duckCenterX + bodyHalfW,
            bottom: duckBoxBottomY,
          },
          isBadge: false,
        });
        if (!hidePips && cache.bowlPipsRect) {
          obstacles.push({
            id: "bowlCarePips",
            rect: cache.bowlPipsRect,
            isBadge: false,
          });
        }

        const placement = computeSpeechBubblePlacement({
          wrapW: cache.wrapW,
          wrapH: cache.wrapH,
          duckCenterX,
          duckTopY: duckBoxTopY,
          duckClearBottomY,
          bubbleW: bw,
          bubbleH: bh,
          obstacles,
        });

        bEl.style.left = `${placement.left}px`;
        bEl.style.top = `${placement.top}px`;
        bEl.dataset.tailSide = placement.tailSide;

        const tailEl = bubbleTailRef.current;
        if (tailEl) {
          tailEl.style.left = `${placement.tailLeft}px`;
          if (placement.tailSide === "top") {
            tailEl.style.top = "-5px";
            tailEl.style.bottom = "";
            tailEl.style.borderTopWidth = "1.5px";
            tailEl.style.borderLeftWidth = "1.5px";
            tailEl.style.borderRightWidth = "0px";
            tailEl.style.borderBottomWidth = "0px";
          } else {
            tailEl.style.bottom = "-5px";
            tailEl.style.top = "";
            tailEl.style.borderRightWidth = "1.5px";
            tailEl.style.borderBottomWidth = "1.5px";
            tailEl.style.borderLeftWidth = "0px";
            tailEl.style.borderTopWidth = "0px";
          }
        }

        // Last-resort gentle fade ONLY while a badge is actually covered by an extreme message.
        const occludedSet = new Set(placement.occludedBadgeIds);
        const nextFaded = new Set<HTMLElement>();
        for (const badge of cache.badges) {
          if (occludedSet.has(badge.id)) {
            nextFaded.add(badge.el);
            if (badge.el.style.opacity !== "0.15") {
              badge.el.style.opacity = "0.15";
            }
          }
        }
        for (const prevEl of fadedBadgesRef.current) {
          if (!nextFaded.has(prevEl)) {
            prevEl.style.opacity = "";
          }
        }
        fadedBadgesRef.current = nextFaded;
      } else if (fadedBadgesRef.current.size > 0) {
        for (const prevEl of fadedBadgesRef.current) {
          prevEl.style.opacity = "";
        }
        fadedBadgesRef.current = new Set();
      }
    },
    [],
  );

  const commitMotionUi = useCallback(
    (next: DuckMotionState) => {
      const ui = toVisualUi(next);
      if (!sameVisualUi(motionUiRef.current, ui)) {
        motionUiRef.current = ui;
        setMotionUi(ui);
      }
      syncDuckDomPosition(
        next.pos,
        ui.activity === "napping" && ui.inBed,
        ui.activity === "swimming" && ui.inPond,
        ui.isClimbing,
        ui.activity,
      );
    },
    [syncDuckDomPosition],
  );

  // Visual reaction states
  const [happy, setHappy] = useState(false);
  const [hopKey, setHopKey] = useState(0);
  const [localSpeech, setLocalSpeech] = useState<{ text: string; key: number; cta?: SpeechCta } | null>(null);
  const [bowlMenuOpen, setBowlMenuOpen] = useState(false);
  bowlMenuOpenRef.current = bowlMenuOpen;
  const [bowlMenuPos, setBowlMenuPos] = useState<{ leftPx: number; bottomPx: number; tailLeftPx: number }>({
    leftPx: 14,
    bottomPx: 120,
    tailLeftPx: 50,
  });

  // Track discovered props this session
  const [discovered, setDiscovered] = useState<Record<string, boolean>>({});
  const markDiscovered = useCallback((id: string) => {
    setDiscovered((prev) => (prev[id] ? prev : { ...prev, [id]: true }));
  }, []);

  // Drag-to-toss treat state (1F Living)
  const [dragTreatPct, setDragTreatPct] = useState<Point | null>(null);
  const [tossedTreat, setTossedTreat] = useState<{ id: number; x: number; y: number } | null>(null);
  const bowlDragRef = useRef<{
    id: number;
    startX: number;
    startY: number;
    dragging: boolean;
  } | null>(null);

  // Scroll-safe tap & 500ms floor long-press guard across the unified cottage plane
  const floorDownRef = useRef<{
    id: number;
    clientX: number;
    clientY: number;
    downAt: number;
    triggeredLongPress: boolean;
  } | null>(null);
  const floorLongPressRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Particle lists
  const [hearts, setHearts] = useState<Heart[]>([]);
  const [roomHearts, setRoomHearts] = useState<RoomHeart[]>([]);
  const [dust, setDust] = useState<DustPuff[]>([]);
  const [ripples, setRipples] = useState<FloorRipple[]>([]);
  const [snowBurst, setSnowBurst] = useState<SnowBurst | null>(null);
  const [leaves, setLeaves] = useState<LeafParticle[]>([]);
  const [crumbs, setCrumbs] = useState<CrumbParticle[]>([]);
  const [steams, setSteams] = useState<SteamParticle[]>([]);
  const [zoomSparkles, setZoomSparkles] = useState<SparkleTrailDot[]>([]);
  const [embers, setEmbers] = useState<EmberParticle[]>([]);
  const [sunPulseKey, setSunPulseKey] = useState(0);
  const [sunMotes, setSunMotes] = useState<SunMote[]>([]);
  const [splashes, setSplashes] = useState<SplashDrop[]>([]);
  const [starSparkles, setStarSparkles] = useState<StarSparkle[]>([]);
  const [arrivalPuffs, setArrivalPuffs] = useState<ArrivalPuff[]>([]);

  // Object jiggle keys
  const [jiggleKeys, setJiggleKeys] = useState<Record<string, number>>({});

  // Gesture tracking refs on the duck
  const tapCountRef = useRef(0);
  const happyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerDownRef = useRef<{
    id: number;
    x: number;
    y: number;
    lastX: number;
    lastDir: number;
    travel: number;
    reversals: number;
    triggeredRub: boolean;
    triggeredLong: boolean;
    downAt: number;
  } | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastDuckTapAtRef = useRef<number>(0);

  const bumpJiggle = useCallback((id: string) => {
    setJiggleKeys((prev) => ({ ...prev, [id]: (prev[id] ?? 0) + 1 }));
  }, []);

  const sayLocal = useCallback((text: string, cta?: SpeechCta) => {
    setLocalSpeech({ text, key: Date.now() + Math.random(), cta });
  }, []);

  const triggerHappy = useCallback((ms: number) => {
    setHappy(true);
    setHopKey((k) => k + 1);
    if (happyTimerRef.current) clearTimeout(happyTimerRef.current);
    happyTimerRef.current = setTimeout(() => setHappy(false), ms);
  }, []);

  const spawnArrivalPuff = useCallback((x: number, y: number) => {
    const id = Date.now() + Math.random();
    setArrivalPuffs((prev) => [...prev.slice(-4), { id, x, y }]);
    setTimeout(() => setArrivalPuffs((prev) => prev.filter((p) => p.id !== id)), 750);
  }, []);

  const spawnHearts = useCallback((count: number, originX?: number, originY?: number) => {
    const cur = motionRef.current;
    const head = headCenterPct(roomRef.current.couple.petStage, "happy");
    const baseX = originX ?? (cur.facing === "right" ? 100 - head.x : head.x);
    const baseY = originY ?? 18;
    const now = Date.now();
    const added: Heart[] = Array.from({ length: count }, (_, i) => ({
      id: now + i + Math.random(),
      drift: (Math.random() - 0.5) * 44,
      x: baseX + (Math.random() - 0.5) * 26,
      y: baseY + (Math.random() - 0.5) * 12,
    }));
    setHearts((h) => [...h.slice(-10), ...added]);
    setTimeout(() => {
      const ids = new Set(added.map((a) => a.id));
      setHearts((h) => h.filter((item) => !ids.has(item.id)));
    }, 1150);
  }, []);

  const spawnRoomHearts = useCallback((x: number, y: number, count = 3) => {
    const now = Date.now();
    const added: RoomHeart[] = Array.from({ length: count }, (_, i) => ({
      id: now + i + Math.random(),
      x: x + (Math.random() - 0.5) * 4.5,
      y: y + (Math.random() - 0.5) * 1.2,
      drift: (Math.random() - 0.5) * 28,
    }));
    setRoomHearts((prev) => [...prev.slice(-8), ...added]);
    setTimeout(() => {
      const ids = new Set(added.map((a) => a.id));
      setRoomHearts((prev) => prev.filter((item) => !ids.has(item.id)));
    }, 1150);
  }, []);

  const spawnCrumbs = useCallback((origin?: Point) => {
    const now = Date.now();
    const colors = ["#F4C95D", "#D9B382", "#FFF9E6", "#E67E5A"];
    const ox = origin?.x ?? BOWL_ANCHOR.x;
    const oy = origin?.y ?? BOWL_ANCHOR.bottom - 1.5;
    const added: CrumbParticle[] = Array.from({ length: 6 }, (_, i) => ({
      id: now + i + Math.random(),
      x: ox + (Math.random() - 0.5) * 4.5,
      y: oy,
      dx: (Math.random() - 0.5) * 28,
      color: colors[i % colors.length]!,
    }));
    setCrumbs((prev) => [...prev.slice(-12), ...added]);
    setTimeout(() => {
      const ids = new Set(added.map((a) => a.id));
      setCrumbs((prev) => prev.filter((item) => !ids.has(item.id)));
    }, 700);
  }, []);

  const spawnSteam = useCallback((x: number, y: number) => {
    const now = Date.now();
    const added: SteamParticle[] = [0, 1, 2].map((i) => ({
      id: now + i + Math.random(),
      x: x + (i - 1) * 1.4,
      y: y - 2.0,
      dx: (i - 1) * 5,
      delay: i * 160,
    }));
    setSteams((prev) => [...prev.slice(-9), ...added]);
    setTimeout(() => {
      const ids = new Set(added.map((a) => a.id));
      setSteams((prev) => prev.filter((item) => !ids.has(item.id)));
    }, 1300);
  }, []);

  const spawnSnow = useCallback(() => {
    const id = Date.now() + Math.random();
    const flakes = Array.from({ length: 20 }, (_, i) => ({
      x: 16 + ((i * 19) % 54),
      dx: -10 + (i % 5) * 5,
      delay: (i % 8) * 85,
      size: i % 3 === 0 ? 5 : 4,
    }));
    setSnowBurst({ id, flakes });
    setTimeout(() => {
      setSnowBurst((cur) => (cur?.id === id ? null : cur));
    }, 2400);
  }, []);

  const spawnLeavesAt = useCallback((originX: number, originY: number) => {
    const now = Date.now();
    const palette = ["#7FA37C", "#A8C3A4", "#5F855C"];
    const added: LeafParticle[] = Array.from({ length: 8 }, (_, i) => ({
      id: now + i + Math.random(),
      x: originX + (Math.random() - 0.5) * 8,
      y: originY + (Math.random() - 0.5) * 3,
      dx: (Math.random() - 0.5) * 34,
      delay: i * 65,
      color: palette[i % palette.length]!,
    }));
    setLeaves((prev) => [...prev.slice(-14), ...added]);
    setTimeout(() => {
      const ids = new Set(added.map((a) => a.id));
      setLeaves((prev) => prev.filter((item) => !ids.has(item.id)));
    }, 1550);
  }, []);

  const spawnEmbers = useCallback(() => {
    const now = Date.now();
    const added: EmberParticle[] = Array.from({ length: 5 }, (_, i) => ({
      id: now + i + Math.random(),
      x: 30 + Math.random() * 40,
      dx: (Math.random() - 0.5) * 26,
    }));
    setEmbers((prev) => [...prev.slice(-10), ...added]);
    setTimeout(() => {
      const ids = new Set(added.map((a) => a.id));
      setEmbers((prev) => prev.filter((item) => !ids.has(item.id)));
    }, 950);
  }, []);

  const spawnSunMotes = useCallback((originX: number, originY: number) => {
    const now = Date.now();
    const added: SunMote[] = Array.from({ length: 12 }, (_, i) => ({
      id: now + i + Math.random(),
      x: originX - 8 + Math.random() * 16,
      y: originY - 4 + Math.random() * 8,
      dx: -12 - Math.random() * 20,
      dy: 14 + Math.random() * 22,
      delay: i * 80,
    }));
    setSunMotes((prev) => [...prev.slice(-14), ...added]);
    setTimeout(() => {
      const ids = new Set(added.map((a) => a.id));
      setSunMotes((prev) => prev.filter((item) => !ids.has(item.id)));
    }, 2300);
  }, []);

  const spawnSplashes = useCallback((x = POND_CENTER.x, y = POND_CENTER.y - 0.8) => {
    const now = Date.now();
    const added: SplashDrop[] = Array.from({ length: 7 }, (_, i) => ({
      id: now + i + Math.random(),
      x: x + (Math.random() - 0.5) * 6,
      y: y + (Math.random() - 0.5) * 1.1,
      dx: (i - 3) * 8 + (Math.random() - 0.5) * 6,
    }));
    setSplashes((prev) => [...prev.slice(-16), ...added]);
    setTimeout(() => {
      const ids = new Set(added.map((a) => a.id));
      setSplashes((prev) => prev.filter((item) => !ids.has(item.id)));
    }, 760);
  }, []);

  const spawnStarSparkles = useCallback((originX: number, originY: number) => {
    const now = Date.now();
    const added: StarSparkle[] = Array.from({ length: 9 }, (_, i) => ({
      id: now + i + Math.random(),
      x: originX + (Math.random() - 0.5) * 12,
      y: originY + (Math.random() - 0.5) * 7,
      delay: i * 95,
    }));
    setStarSparkles((prev) => [...prev.slice(-16), ...added]);
    setTimeout(() => {
      const ids = new Set(added.map((a) => a.id));
      setStarSparkles((prev) => prev.filter((item) => !ids.has(item.id)));
    }, 1500);
  }, []);

  // Periodic gentle splashes while swimming in the 3F pond!
  useEffect(() => {
    if (motionUi.activity !== "swimming" || !motionUi.inPond) {
      if (splashIntervalRef.current) clearInterval(splashIntervalRef.current);
      splashIntervalRef.current = null;
      return;
    }
    spawnSplashes(POND_CENTER.x, POND_CENTER.y - 0.8);
    splashIntervalRef.current = setInterval(() => {
      if (!reducedRef.current) {
        spawnSplashes(POND_CENTER.x, POND_CENTER.y - 0.8);
      }
    }, 2600);
    return () => {
      if (splashIntervalRef.current) clearInterval(splashIntervalRef.current);
      splashIntervalRef.current = null;
    };
  }, [motionUi.activity, motionUi.inPond, spawnSplashes]);

  const stopEating = useCallback((keepTossedTreat = false) => {
    if (eatTimerRef.current) clearTimeout(eatTimerRef.current);
    if (munchIntervalRef.current) clearInterval(munchIntervalRef.current);
    eatTimerRef.current = null;
    munchIntervalRef.current = null;
    treatEatPosRef.current = null;
    if (!keepTossedTreat) setTossedTreat(null);
  }, []);

  const scheduleNextRoam = useCallback((minMs = 4500, maxMs = 9000) => {
    nextRoamAtRef.current = Date.now() + minMs + Math.random() * (maxMs - minMs);
  }, []);

  const startEatingChoreography = useCallback(
    (isTossedTreat = false) => {
      if (eatTimerRef.current) clearTimeout(eatTimerRef.current);
      if (munchIntervalRef.current) clearInterval(munchIntervalRef.current);
      const origin = treatEatPosRef.current ?? undefined;
      if (isTossedTreat) setTossedTreat(null);
      playEat();
      spawnCrumbs(origin);
      munchIntervalRef.current = setInterval(() => {
        spawnCrumbs(origin);
        playEat();
      }, 520);
      eatTimerRef.current = setTimeout(() => {
        if (munchIntervalRef.current) clearInterval(munchIntervalRef.current);
        munchIntervalRef.current = null;
        treatEatPosRef.current = null;
        const cur = motionRef.current;
        if (cur.activity === "eating") {
          const next: DuckMotionState = { ...cur, activity: "idle" };
          motionRef.current = next;
          commitMotionUi(next);
          triggerHappy(1200);
          spawnHearts(3);
          if (isTossedTreat) sayLocal("*nom nom!* Yummy treat! 💛");
        }
        scheduleNextRoam(5000, 8500);
      }, isTossedTreat ? 1500 : 2100);
    },
    [commitMotionUi, sayLocal, scheduleNextRoam, spawnCrumbs, spawnHearts, triggerHappy],
  );

  // Compute diegetic bowl menu coordinates right above the 1F bowl, horizontally clamped inside viewport!
  const computeBowlMenuAnchor = useCallback(() => {
    const wrapEl = wrapperRef.current;
    const bowlEl = bowlBtnRef.current;
    if (wrapEl && bowlEl) {
      const wRect = wrapEl.getBoundingClientRect();
      const bRect = bowlEl.getBoundingClientRect();
      if (wRect.width > 0 && wRect.height > 0) {
        const menuW = Math.min(204, wRect.width * 0.58);
        const bowlCenterX = bRect.left - wRect.left + bRect.width / 2;
        const bowlTopY = bRect.top - wRect.top;
        const rawLeft = bowlCenterX - menuW * 0.42;
        const clampedLeft = Math.max(8, Math.min(wRect.width - menuW - 8, rawLeft));
        const bottomPx = Math.max(12, wRect.height - bowlTopY + 14);
        const tailPx = Math.max(18, Math.min(menuW - 18, bowlCenterX - clampedLeft));
        setBowlMenuPos({
          leftPx: clampedLeft,
          bottomPx,
          tailLeftPx: tailPx,
        });
        return;
      }
    }
    setBowlMenuPos({ leftPx: 14, bottomPx: 120, tailLeftPx: 50 });
  }, []);

  /** Walk inside the duck's CURRENT floor (or climb stairs if opts.room differs!). */
  const commandWalk = useCallback(
    (
      target: Point,
      opts: Parameters<typeof planWalkTo>[2] & { treatPos?: Point } = {},
      userCommanded = true,
    ) => {
      if (isEggRef.current || hatchingRef.current) return;
      stopEating(Boolean(opts.treatPos));
      if (opts.treatPos) treatEatPosRef.current = opts.treatPos;
      walkIsCommandedRef.current = userCommanded;

      const curRoom = opts.room ?? duckRoomRef.current;
      const obstacles = getActiveObstacles({
        room: curRoom,
        hasSuitcase: curRoom === "living" && showSuitcaseRef.current,
        includeBed: false,
        extraObstacles: obstaclesByRoomRef.current[curRoom],
      });

      if (reducedRef.current) {
        const dest = opts.intoBed
          ? { ...POIS.bed }
          : opts.intoPond
            ? { ...POND_CENTER }
            : clampToRoomFloor(target, curRoom, obstacles);
        const next: DuckMotionState = {
          ...motionRef.current,
          pos: dest,
          queue: [],
          activity: opts.onArrive ?? "idle",
          facing: opts.arriveFacing ?? motionRef.current.facing,
          targetPoi: opts.targetPoi ?? null,
          isZooming: false,
          isClimbing: false,
          climbingToRoom: null,
          inBed: Boolean(opts.intoBed),
          inPond: Boolean(opts.intoPond),
        };
        motionRef.current = next;
        commitMotionUi(next);
        if (opts.targetPoi) lastPoiRef.current = opts.targetPoi;
        if (next.activity === "eating") startEatingChoreography(Boolean(treatEatPosRef.current));
        else if (next.activity === "napping") scheduleNextRoam(NAP_MIN_MS, NAP_MAX_MS);
        else if (next.activity === "swimming") {
          playSplash();
          spawnSplashes(POND_CENTER.x, POND_CENTER.y - 0.8);
          scheduleNextRoam(SWIM_MIN_MS, SWIM_MAX_MS);
        } else scheduleNextRoam(6500, 10500);
        return;
      }

      const next = motionRef.current.isClimbing
        ? replanDuringClimb(motionRef.current, curRoom, target, {
            speed: opts.speed,
            onArrive: opts.onArrive,
            arriveFacing: opts.arriveFacing,
            targetPoi: opts.targetPoi,
            intoBed: opts.intoBed,
            intoPond: opts.intoPond,
            hasSuitcase: showSuitcaseRef.current,
            extraObstaclesByRoom: obstaclesByRoomRef.current,
          })
        : planWalkTo(motionRef.current, target, {
            ...opts,
            room: curRoom,
            hasSuitcase: curRoom === "living" && showSuitcaseRef.current,
            extraObstacles: obstaclesByRoomRef.current[curRoom],
          });
      motionRef.current = next;
      commitMotionUi(next);
      if (opts.targetPoi) lastPoiRef.current = opts.targetPoi;
      scheduleNextRoam(6500, 10500);
    },
    [commitMotionUi, scheduleNextRoam, spawnSplashes, startEatingChoreography, stopEating],
  );

  /** Request moving the duck to a DIFFERENT floor via the wooden stairs (guards unhatched egg!). */
  const requestMovePet = useCallback(
    (targetRoom: RoomId, intent: PetMoveIntent = { kind: "home" }) => {
      if (isEggRef.current || hatchingRef.current) {
        playEggWiggle();
        sayLocal(EGG_STAY_TEXT);
        onNotify(EGG_STAY_TEXT);
        return;
      }
      if (targetRoom === duckRoomRef.current) return;
      pendingArrivalRef.current = { room: targetRoom, intent };
      onMovePet(targetRoom, intent);
    },
    [onMovePet, onNotify, sayLocal],
  );

  // Handle cross-floor duck move — VISIBLY CLIMBS THE WOODEN STAIRS between 1F, 2F, and 3F!
  useEffect(() => {
    const fromRoom = prevDuckRoomRef.current;
    if (fromRoom === effectiveDuckRoom) return;
    prevDuckRoomRef.current = effectiveDuckRoom;

    if (eatTimerRef.current) clearTimeout(eatTimerRef.current);
    if (munchIntervalRef.current) clearInterval(munchIntervalRef.current);
    eatTimerRef.current = null;
    munchIntervalRef.current = null;
    treatEatPosRef.current = null;
    setTossedTreat(null);
    setBowlMenuOpen(false);

    const pending =
      pendingArrivalRef.current?.room === effectiveDuckRoom ? pendingArrivalRef.current.intent : null;
    pendingArrivalRef.current = null;

    if (isEggRef.current || hatchingRef.current) {
      const home = roomHomePoint("living");
      const fresh = createInitialDuckState(home);
      motionRef.current = fresh;
      commitMotionUi(fresh);
      return;
    }

    const toObstacles = obstaclesByRoomRef.current[effectiveDuckRoom];
    const home = clampToRoomFloor(roomHomePoint(effectiveDuckRoom), effectiveDuckRoom, toObstacles);

    let finalTarget: Point = home;
    let arriveActivity: DuckActivity = "idle";
    let arriveFacing: Facing | null = effectiveDuckRoom === "garden" ? "right" : "left";
    let targetPoi: PoiId | null = effectiveDuckRoom === "garden" ? "deck" : "rug";
    let intoBed = false;
    let intoPond = false;

    if (pending) {
      if (pending.kind === "pond") {
        finalTarget = POND_CENTER;
        arriveActivity = "swimming";
        arriveFacing = "left";
        targetPoi = "pond";
        intoPond = true;
        sayLocal("Climbing up to the pond! 🦆💧");
      } else if (pending.kind === "bed") {
        finalTarget = POIS.bed;
        arriveActivity = "napping";
        arriveFacing = "left";
        targetPoi = "bed";
        intoBed = true;
        sayLocal("Heading downstairs for a nap…");
      } else if (pending.kind === "bowl") {
        finalTarget = POIS.bowl;
        arriveActivity = pending.munch ? "eating" : "idle";
        arriveFacing = "left";
        targetPoi = "bowl";
        if (pending.openMenu) {
          requestAnimationFrame(() => {
            setBowlMenuOpen(true);
            computeBowlMenuAnchor();
          });
        }
      } else if (pending.kind === "walk") {
        finalTarget = pending.point;
        arriveActivity = pending.arriveActivity ?? "idle";
        arriveFacing = pending.arriveFacing ?? null;
        targetPoi = pending.targetPoi ?? null;
      }
    }

    if (reducedRef.current) {
      const jumped: DuckMotionState = {
        ...createInitialDuckState(finalTarget),
        facing: arriveFacing ?? "left",
        activity: arriveActivity,
        targetPoi,
        inBed: intoBed,
        inPond: intoPond,
      };
      motionRef.current = jumped;
      lastPoiRef.current = targetPoi;
      commitMotionUi(jumped);
      spawnArrivalPuff(finalTarget.x, finalTarget.y - 2);
      if (intoPond) {
        playSplash();
        spawnSplashes(POND_CENTER.x, POND_CENTER.y - 0.8);
        scheduleNextRoam(SWIM_MIN_MS, SWIM_MAX_MS);
      } else if (arriveActivity === "eating") {
        startEatingChoreography(false);
      } else if (intoBed) {
        scheduleNextRoam(NAP_MIN_MS, NAP_MAX_MS);
      } else {
        scheduleNextRoam(5000, 9000);
      }
      return;
    }

    // Smooth stair climb from current position on `fromRoom` to `finalTarget` on `effectiveDuckRoom`!
    const currentActualFloor = motionRef.current.isClimbing
      ? floorForY(motionRef.current.pos.y)
      : fromRoom;
    playChirp();
    const climbing = planFloorTransfer(
      motionRef.current,
      currentActualFloor,
      effectiveDuckRoom,
      finalTarget,
      {
        speed: pending?.kind === "bowl" && pending.munch ? RUN_SPEED : CLIMB_SPEED,
        onArrive: arriveActivity,
        arriveFacing,
        targetPoi,
        intoBed,
        intoPond,
        hasSuitcase: showSuitcaseRef.current,
        extraObstaclesByRoom: obstaclesByRoomRef.current,
      },
    );
    walkIsCommandedRef.current = true;
    motionRef.current = climbing;
    lastPoiRef.current = targetPoi;
    commitMotionUi(climbing);
    scheduleNextRoam(6500, 10500);
  }, [
    commitMotionUi,
    computeBowlMenuAnchor,
    effectiveDuckRoom,
    sayLocal,
    scheduleNextRoam,
    spawnArrivalPuff,
    spawnSplashes,
    startEatingChoreography,
  ]);

  // Measure container/plane/badges via ResizeObserver + font readiness (ZERO per-frame reflow!)
  useLayoutEffect(() => {
    measureLayoutCache();
    const pos = isEgg || hatching ? { x: POIS.rug.x, y: POIS.rug.y } : motionRef.current.pos;
    syncDuckDomPosition(
      pos,
      motionUiRef.current.activity === "napping" && motionUiRef.current.inBed,
      motionUiRef.current.activity === "swimming" && motionUiRef.current.inPond,
      motionUiRef.current.isClimbing,
      motionUiRef.current.activity,
    );
  }, [
    bowlMenuOpen,
    couple.currentStreak,
    couple.isRadiant,
    couple.petLevel,
    decorateMode,
    effectiveDuckRoom,
    hatching,
    isEgg,
    measureLayoutCache,
    motionUi.activity,
    motionUi.inBed,
    motionUi.inPond,
    motionUi.isClimbing,
    partners.partner.cityLabel,
    partners.you.cityLabel,
    promptPending,
    questCounts.dailyDone,
    questCounts.dailyTotal,
    stage,
    syncDuckDomPosition,
  ]);

  useEffect(() => {
    const wrap = wrapperRef.current;
    const plane = cottagePlaneRef.current;
    const refresh = () => {
      measureLayoutCache();
      syncDuckDomPosition(
        isEggRef.current || hatchingRef.current ? { x: POIS.rug.x, y: POIS.rug.y } : motionRef.current.pos,
        motionUiRef.current.activity === "napping" && motionUiRef.current.inBed,
        motionUiRef.current.activity === "swimming" && motionUiRef.current.inPond,
        motionUiRef.current.isClimbing,
        motionUiRef.current.activity,
      );
    };

    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(refresh) : null;
    if (ro && wrap) ro.observe(wrap);
    if (ro && plane) ro.observe(plane);
    window.addEventListener("resize", refresh);

    let cancelled = false;
    if (typeof document !== "undefined" && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!cancelled) refresh();
      });
    }

    return () => {
      cancelled = true;
      ro?.disconnect();
      window.removeEventListener("resize", refresh);
    };
  }, [measureLayoutCache, syncDuckDomPosition]);

  /** Pause mid-walk immediately and turn to face where the user tapped. */
  const pauseAndFace = useCallback(
    (targetX?: number) => {
      const cur = motionRef.current;
      if (cur.isZooming || cur.inBed || cur.inPond || cur.isClimbing) return;
      const facing: Facing =
        targetX !== undefined && Math.abs(targetX - cur.pos.x) > 0.5
          ? targetX > cur.pos.x
            ? "right"
            : "left"
          : cur.facing;
      if (cur.queue.length > 0 || cur.activity === "walking" || cur.facing !== facing) {
        const paused: DuckMotionState = {
          ...cur,
          queue: [],
          activity: "idle",
          facing,
          isZooming: false,
        };
        motionRef.current = paused;
        commitMotionUi(paused);
        scheduleNextRoam(6000, 9500);
      }
    },
    [commitMotionUi, scheduleNextRoam],
  );

  const triggerZoomies = useCallback(() => {
    if (isEggRef.current || hatchingRef.current || motionRef.current.isClimbing) return;
    stopEating();
    walkIsCommandedRef.current = true;
    playZoomies();
    const next = planZoomies(motionRef.current, duckRoomRef.current);
    motionRef.current = next;
    commitMotionUi(next);
    triggerHappy(2400);
    spawnHearts(5);
    sayLocal("ZOOMIES!! *flap flap* ✨");
    scheduleNextRoam(6500, 9500);
    onPet();
  }, [commitMotionUi, onPet, sayLocal, scheduleNextRoam, spawnHearts, stopEating, triggerHappy]);

  // Parent reactions (stable lastHandled*Ref guards)
  useEffect(() => {
    if (!shouldHandleKeyBump(reactKey, lastHandledReactKeyRef.current)) return;
    lastHandledReactKeyRef.current = reactKey;
    triggerHappy(2200);
  }, [reactKey, triggerHappy]);

  useEffect(() => {
    if (!shouldHandleKeyBump(confettiKey, lastHandledConfettiKeyRef.current)) return;
    lastHandledConfettiKeyRef.current = confettiKey;
    setActiveConfettiKey(confettiKey);
  }, [confettiKey]);

  useEffect(() => {
    if (!shouldHandleKeyBump(feedReactKey, lastHandledFeedKeyRef.current)) return;
    lastHandledFeedKeyRef.current = feedReactKey;
    if (isEggRef.current || hatchingRef.current) return;
    setBowlMenuOpen(false);
    if (duckRoomRef.current !== "living") {
      pendingArrivalRef.current = { room: "living", intent: { kind: "bowl", munch: true } };
      return;
    }
    commandWalk(
      POIS.bowl,
      {
        room: "living",
        speed: RUN_SPEED,
        onArrive: "eating",
        arriveFacing: "left",
        targetPoi: "bowl",
      },
      true,
    );
  }, [commandWalk, feedReactKey]);

  // Escape, outside pointerdown, and scroll close the 1F bowl bubble menu cleanly.
  // Only mark outside dismissal when hitting the floor/background (never interactive controls!),
  // and auto-clear after the click cycle so the very next floor tap is NEVER swallowed.
  useEffect(() => {
    if (!bowlMenuOpen) return;
    bowlMenuDismissedByOutsideRef.current = false;
    const clearDismissFlag = () => {
      bowlMenuDismissedByOutsideRef.current = false;
      if (bowlDismissResetTimerRef.current) {
        clearTimeout(bowlDismissResetTimerRef.current);
        bowlDismissResetTimerRef.current = null;
      }
    };
    const scheduleClearAfterGesture = () => {
      window.removeEventListener("pointerup", scheduleClearAfterGesture);
      window.removeEventListener("pointercancel", scheduleClearAfterGesture);
      setTimeout(clearDismissFlag, 0);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setBowlMenuOpen(false);
    };
    const onOutside = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (bowlMenuRef.current?.contains(target) || bowlBtnRef.current?.contains(target)) return;
      const hitInteractive =
        target instanceof Element &&
        Boolean(
          target.closest(
            'button, a, input, select, textarea, [role="button"], [role="dialog"], [data-duck-exp-plate], [data-duck-hitbox], [data-portal], [data-window-clock], [data-calendar-badge], [data-prompt-envelope], [data-bowl-care-pips], [data-garden-pond], [data-decor-slot-badge]',
          ),
        );
      if (!hitInteractive) {
        bowlMenuDismissedByOutsideRef.current = true;
        if (bowlDismissResetTimerRef.current) clearTimeout(bowlDismissResetTimerRef.current);
        bowlDismissResetTimerRef.current = setTimeout(clearDismissFlag, 600);
        window.removeEventListener("pointerup", scheduleClearAfterGesture);
        window.removeEventListener("pointercancel", scheduleClearAfterGesture);
        window.addEventListener("pointerup", scheduleClearAfterGesture, { once: true });
        window.addEventListener("pointercancel", scheduleClearAfterGesture, { once: true });
      }
      setBowlMenuOpen(false);
    };
    const onScroll = () => setBowlMenuOpen(false);
    const scroller = scrollContainerRef.current;
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onOutside, true);
    scroller?.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onOutside, true);
      scroller?.removeEventListener("scroll", onScroll);
    };
  }, [bowlMenuOpen, scrollContainerRef]);

  // Ensure any faded badges / dismiss timer are cleaned up on unmount
  useEffect(() => {
    return () => {
      if (bowlDismissResetTimerRef.current) {
        clearTimeout(bowlDismissResetTimerRef.current);
        bowlDismissResetTimerRef.current = null;
      }
      for (const el of fadedBadgesRef.current) {
        el.style.opacity = "";
      }
      fadedBadgesRef.current.clear();
    };
  }, []);

  // Cleanup timers & cancel floor long-press whenever scroll container scrolls
  useEffect(() => {
    const scroller = scrollContainerRef.current;
    const cancelFloorPress = () => {
      if (floorLongPressRef.current) {
        clearTimeout(floorLongPressRef.current);
        floorLongPressRef.current = null;
      }
      floorDownRef.current = null;
    };
    scroller?.addEventListener("scroll", cancelFloorPress, { passive: true });
    return () => {
      scroller?.removeEventListener("scroll", cancelFloorPress);
      if (happyTimerRef.current) clearTimeout(happyTimerRef.current);
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
      if (floorLongPressRef.current) clearTimeout(floorLongPressRef.current);
      if (splashIntervalRef.current) clearInterval(splashIntervalRef.current);
      stopEating();
    };
  }, [scrollContainerRef, stopEating]);

  // Single frame-rate-independent rAF loop across the unified 3-story cottage!
  useEffect(() => {
    if (isEgg || hatching) {
      const reset = createInitialDuckState(POIS.rug);
      motionRef.current = reset;
      commitMotionUi(reset);
      return;
    }

    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.08, (now - lastTime) / 1000);
      lastTime = now;
      const cur = motionRef.current;
      const curRoom = duckRoomRef.current;

      if (
        !reducedRef.current &&
        !decorateModeRef.current &&
        cur.queue.length === 0 &&
        canAutoRoamFrom(cur.activity) &&
        Date.now() >= nextRoamAtRef.current
      ) {
        const wakingFromNap = cur.activity === "napping" && cur.inBed;
        const hoppingOutOfPond = cur.activity === "swimming" && cur.inPond;
        const choice = chooseNextRoomBehavior(curRoom, {
          bowlState: roomRef.current.bowl.state,
          petMood: roomRef.current.petMood,
          lastPoi: lastPoiRef.current,
          hasSuitcase: curRoom === "living" && showSuitcaseRef.current,
          inBed: cur.inBed,
          inPond: cur.inPond,
          extraObstacles: obstaclesByRoomRef.current[curRoom],
        });
        const planned = planWalkTo(cur, choice.target, {
          room: curRoom,
          speed: WALK_SPEED,
          onArrive: choice.arriveActivity,
          arriveFacing: choice.arriveFacing,
          targetPoi: choice.poi,
          intoBed: choice.intoBed,
          intoPond: choice.intoPond,
          hasSuitcase: curRoom === "living" && showSuitcaseRef.current,
          extraObstacles: obstaclesByRoomRef.current[curRoom],
        });
        walkIsCommandedRef.current = false;
        motionRef.current = planned;
        if (choice.poi) lastPoiRef.current = choice.poi;
        if (wakingFromNap) sayLocal("*big stretch* Back on my feet! ☀️");
        if (hoppingOutOfPond) sayLocal("*shake shake* All dry! 🦆");
        commitMotionUi(planned);
        scheduleNextRoam(5200, 9500);
      } else if (cur.queue.length > 0) {
        const step = stepDuckMovement(cur, dt);
        motionRef.current = step.state;
        syncDuckDomPosition(
          step.state.pos,
          step.state.activity === "napping" && step.state.inBed,
          step.state.activity === "swimming" && step.state.inPond,
          step.state.isClimbing,
          step.state.activity,
        );

        const ui = toVisualUi(step.state);
        if (!sameVisualUi(motionUiRef.current, ui)) {
          motionUiRef.current = ui;
          setMotionUi(ui);
        }

        if (step.moved && !reducedRef.current && !isInStairAlcove(step.state.pos, step.state.isClimbing)) {
          if (cur.isZooming) {
            sparkleAccumRef.current += step.distanceMoved;
            if (sparkleAccumRef.current >= 2.2) {
              sparkleAccumRef.current = 0;
              const id = Date.now() + Math.random();
              setZoomSparkles((prev) => [
                ...prev.slice(-10),
                { id, x: step.state.pos.x, y: step.state.pos.y - 2.0 },
              ]);
              setTimeout(() => setZoomSparkles((prev) => prev.filter((s) => s.id !== id)), 520);
            }
          } else {
            dustAccumRef.current += step.distanceMoved;
            if (dustAccumRef.current >= 3.2) {
              dustAccumRef.current = 0;
              const id = Date.now() + Math.random();
              const behind = step.state.facing === "right" ? -1.8 : 1.8;
              setDust((prev) => [
                ...prev.slice(-6),
                { id, x: step.state.pos.x + behind, y: step.state.pos.y - 0.25, dx: behind * 4 },
              ]);
              if (walkIsCommandedRef.current) playFootstep();
              setTimeout(() => setDust((prev) => prev.filter((d) => d.id !== id)), 520);
            }
          }
        }

        if (step.arrived) {
          walkIsCommandedRef.current = false;
          if (cur.isClimbing) {
            spawnArrivalPuff(step.state.pos.x, step.state.pos.y - 1.5);
          }
          if (step.state.activity === "eating") {
            startEatingChoreography(Boolean(treatEatPosRef.current));
          } else if (step.state.activity === "napping") {
            playNap();
            sayLocal("*curls up in the straw bed* zZz");
            scheduleNextRoam(NAP_MIN_MS, NAP_MAX_MS);
          } else if (step.state.activity === "swimming") {
            playSplash();
            spawnSplashes(POND_CENTER.x, POND_CENTER.y - 0.8);
            sayLocal(SWIM_LINES[Math.floor(Math.random() * SWIM_LINES.length)]!);
            scheduleNextRoam(SWIM_MIN_MS, SWIM_MAX_MS);
          } else if (step.finishedZoomies) {
            triggerHappy(900);
          } else {
            scheduleNextRoam(4500, 8800);
          }
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [
    commitMotionUi,
    hatching,
    isEgg,
    sayLocal,
    scheduleNextRoam,
    spawnArrivalPuff,
    spawnSplashes,
    startEatingChoreography,
    syncDuckDomPosition,
    triggerHappy,
  ]);

  // Speech bubble selection (newest of parent line or local interaction line wins)
  const lastSeenSpeechKeyRef = useRef<number>(speech?.key ?? 0);
  const transient = [speech, localSpeech]
    .filter((s): s is { text: string; key: number; cta?: SpeechCta } => s !== null)
    .sort((a, b) => b.key - a.key)[0];
  const [transientVisible, setTransientVisible] = useState(false);
  useEffect(() => {
    if (!transient) return;
    if (transient.key <= lastSeenSpeechKeyRef.current) return;
    lastSeenSpeechKeyRef.current = transient.key;
    setTransientVisible(true);
    const t = setTimeout(() => setTransientVisible(false), transient.cta ? 5600 : 4200);
    return () => clearTimeout(t);
  }, [transient?.key]);

  const defaultLine = (() => {
    if (hatching) return "*crack... crack...* 🐣";
    if (stage === "egg") return `Warm me together! ${couple.eggWarmedBy.length}/2 🥚`;
    if (motionUi.isClimbing && motionUi.climbingToRoom) {
      return `Climbing to ${ROOMS[motionUi.climbingToRoom].label}… 🐾`;
    }
    if (effectiveDuckRoom === "loft") return "Tap desk, trunk, or map! 📖";
    if (effectiveDuckRoom === "garden") {
      return motionUi.activity === "swimming"
        ? "*splash splash!* Floating in the pond! 💧"
        : "Tap the pond for a swim! 🦆";
    }
    if (motionUi.activity === "napping") return "*soft snores in the straw bed* zZz";
    if (latestPartnerNote) return `${latestPartnerNote.partnerName}: “${latestPartnerNote.note}”`;
    if (petMood === "hibernating") return "Zzz... a check-in would wake me up.";
    if (petMood === "sleepy") return "*yawn* I missed you two...";
    if (petMood === "waiting") {
      return bowl.youFed ? "Half a bowl! Waiting for the other half." : "Tap my bowl for a snack! 🥣";
    }
    return countdown.dialogue;
  })();
  const bubbleText = transientVisible && transient ? transient.text : defaultLine;
  const bubbleCta = transientVisible && transient?.cta ? transient.cta : null;
  const bubbleKey = transientVisible && transient ? `t${transient.key}` : `d${defaultLine}`;

  // Re-measure bubble dimensions once per text change (never per walk frame!) and re-place immediately before paint
  useLayoutEffect(() => {
    measureLayoutCache();
    const pos = isEgg || hatching ? { x: POIS.rug.x, y: POIS.rug.y } : motionRef.current.pos;
    syncDuckDomPosition(
      pos,
      motionUiRef.current.activity === "napping" && motionUiRef.current.inBed,
      motionUiRef.current.activity === "swimming" && motionUiRef.current.inPond,
      motionUiRef.current.isClimbing,
      motionUiRef.current.activity,
    );
  }, [bubbleKey, hatching, isEgg, measureLayoutCache, syncDuckDomPosition]);

  const isWalking = motionUi.activity === "walking";
  const isEating = motionUi.activity === "eating";
  const isClimbing = motionUi.isClimbing;
  const isNapping = effectiveDuckRoom === "living" && motionUi.activity === "napping" && motionUi.inBed;
  const isSwimming = effectiveDuckRoom === "garden" && motionUi.activity === "swimming" && motionUi.inPond;
  const isZooming = motionUi.activity === "zoomies";
  const sleepy = !isEgg && !happy && !isSwimming && !isClimbing && (isNapping || petMood === "sleepy" || petMood === "hibernating");
  const pose: DuckPose = happy || isZooming || isSwimming ? "happy" : "idle";

  // -------------------- Direct Duck / Egg Pointer & Keyboard Interactions --------------------

  const handleDuckSimpleTap = useCallback(
    (tapRoomX?: number) => {
      tapCountRef.current += 1;
      setBowlMenuOpen(false);

      if (isEgg) {
        playEggWiggle();
        spawnEmbers();
        setHopKey((k) => k + 1);
        sayLocal(EGG_LINES[tapCountRef.current % EGG_LINES.length] ?? "*wiggle*");
        return;
      }

      if (motionRef.current.activity === "napping" || motionRef.current.inBed) {
        playChirp();
        commandWalk(POIS.rug, { room: "living", speed: WALK_SPEED, onArrive: "idle", targetPoi: "rug" }, true);
        triggerHappy(1200);
        spawnHearts(2);
        sayLocal("*big wing stretch* I'm awake! ☀️");
        return;
      }

      if (motionRef.current.activity === "swimming" || motionRef.current.inPond) {
        playSplash();
        spawnSplashes(POND_CENTER.x, POND_CENTER.y - 0.8);
        spawnHearts(2);
        triggerHappy(1200);
        sayLocal(SWIM_LINES[tapCountRef.current % SWIM_LINES.length]!);
        onPet();
        return;
      }

      pauseAndFace(tapRoomX);
      playQuack();
      spawnHearts(2);
      sayLocal(PET_LINES[tapCountRef.current % PET_LINES.length] ?? "Quack!");
      triggerHappy(1400);
      onPet();
    },
    [commandWalk, isEgg, onPet, pauseAndFace, sayLocal, spawnEmbers, spawnHearts, spawnSplashes, triggerHappy],
  );

  const onDuckPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (decorateModeRef.current) return;
    e.stopPropagation();
    if (e.button !== 0 && e.pointerType === "mouse") return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without capture support.
    }
    pointerDownRef.current = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      lastX: e.clientX,
      lastDir: 0,
      travel: 0,
      reversals: 0,
      triggeredRub: false,
      triggeredLong: false,
      downAt: Date.now(),
    };
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    if (!isEgg && !hatching) {
      longPressTimerRef.current = setTimeout(() => {
        const p = pointerDownRef.current;
        if (!p || p.triggeredRub) return;
        p.triggeredLong = true;
        triggerZoomies();
      }, 450);
    }
  };

  const onDuckPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const p = pointerDownRef.current;
    if (!p || p.id !== e.pointerId) return;
    const distFromStart = Math.hypot(e.clientX - p.x, e.clientY - p.y);
    if (distFromStart > 12 && longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    const dx = e.clientX - p.lastX;
    if (Math.abs(dx) < 2) return;
    const dir = dx > 0 ? 1 : -1;
    p.travel += Math.abs(dx);
    if (p.lastDir !== 0 && dir !== p.lastDir) p.reversals += 1;
    p.lastDir = dir;
    p.lastX = e.clientX;

    if (p.travel > 12 && longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }

    if (!p.triggeredRub && p.travel >= 42 && (p.reversals >= 1 || p.travel >= 70)) {
      p.triggeredRub = true;
      if (isEgg) {
        playEggWiggle();
        spawnEmbers();
        setHopKey((k) => k + 1);
        sayLocal("So toasty warm!! Keep rubbing 🥚🔥");
        return;
      }
      const plane = cottagePlaneRef.current;
      const tapRoomX = plane ? pointerToCottagePct(e, plane).x : undefined;
      pauseAndFace(tapRoomX);
      playChirp();
      spawnHearts(6);
      triggerHappy(2200);
      sayLocal("Mmm, right behind the feathers! 💛");
      onPet();
    }
  };

  const onDuckPointerUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (decorateModeRef.current) return;
    e.stopPropagation();
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    const p = pointerDownRef.current;
    pointerDownRef.current = null;
    if (!p || p.id !== e.pointerId) return;
    if (p.triggeredRub || p.triggeredLong) return;
    const moved = Math.hypot(e.clientX - p.x, e.clientY - p.y);
    if (moved > 12 || p.travel > 12) return;

    const plane = cottagePlaneRef.current;
    const tapRoomX = plane ? pointerToCottagePct(e, plane).x : undefined;
    const now = Date.now();
    if (!isEgg && !hatching && now - lastDuckTapAtRef.current < 320) {
      lastDuckTapAtRef.current = 0;
      triggerZoomies();
      return;
    }
    lastDuckTapAtRef.current = now;
    handleDuckSimpleTap(tapRoomX);
  };

  const onDuckPointerCancel = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    pointerDownRef.current = null;
  };

  const onDuckClick = (e: ReactMouseEvent<HTMLButtonElement>) => {
    if (decorateModeRef.current || e.detail !== 0) return;
    handleDuckSimpleTap();
  };

  // -------------------- Scroll-Safe Cottage Floor Tap & Long-Press to Decorate --------------------

  const clearFloorLongPress = useCallback(() => {
    if (floorLongPressRef.current) {
      clearTimeout(floorLongPressRef.current);
      floorLongPressRef.current = null;
    }
  }, []);

  const onCottagePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (decorateModeRef.current) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (bowlMenuDismissedByOutsideRef.current) {
      bowlMenuDismissedByOutsideRef.current = false;
      floorDownRef.current = null;
      clearFloorLongPress();
      return;
    }
    if (e.target !== e.currentTarget && (e.target as HTMLElement).dataset.floorLayer !== "true") {
      return;
    }
    clearFloorLongPress();
    const startX = e.clientX;
    const startY = e.clientY;
    floorDownRef.current = {
      id: e.pointerId,
      clientX: startX,
      clientY: startY,
      downAt: Date.now(),
      triggeredLongPress: false,
    };

    const plane = cottagePlaneRef.current;
    if (plane && hitTestFloorTap(pointerToCottagePct(e, plane))) {
      floorLongPressRef.current = setTimeout(() => {
        floorLongPressRef.current = null;
        const cur = floorDownRef.current;
        if (!cur || decorateModeRef.current) return;
        cur.triggeredLongPress = true;
        setBowlMenuOpen(false);
        playChime();
        onToggleDecorate(true);
      }, 500);
    }
  };

  const onCottagePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const start = floorDownRef.current;
    if (!start || start.id !== e.pointerId) return;
    if (Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) > 8) {
      clearFloorLongPress();
    }
  };

  const onCottagePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    clearFloorLongPress();
    if (bowlMenuDismissedByOutsideRef.current) {
      bowlMenuDismissedByOutsideRef.current = false;
      floorDownRef.current = null;
      return;
    }
    const start = floorDownRef.current;
    floorDownRef.current = null;
    if (!start || start.id !== e.pointerId || decorateModeRef.current || start.triggeredLongPress) return;
    const elapsed = Date.now() - start.downAt;
    const moved = Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY);
    // Strict scroll-safe threshold so vertical thumb scrolling never moves the duck!
    if (elapsed >= 350 || moved >= 10) return;

    setBowlMenuOpen(false);
    const plane = cottagePlaneRef.current;
    if (!plane) return;
    const raw = pointerToCottagePct(e, plane);
    const floorId = hitTestFloorTap(raw);
    if (!floorId) return;

    if (isEgg || hatching) {
      if (floorId !== "living") {
        playEggWiggle();
        sayLocal(EGG_STAY_TEXT);
        onNotify(EGG_STAY_TEXT);
      }
      return;
    }

    const obstacles = getActiveObstacles({
      room: floorId,
      hasSuitcase: floorId === "living" && showSuitcaseRef.current,
      includeBed: false,
      extraObstacles: obstaclesByRoomRef.current[floorId],
    });
    const clamped = clampToRoomFloor(raw, floorId, obstacles);

    const id = Date.now() + Math.random();
    setRipples((prev) => [...prev.slice(-3), { id, x: clamped.x, y: clamped.y }]);
    setTimeout(() => setRipples((prev) => prev.filter((r) => r.id !== id)), 750);

    if (floorId !== duckRoomRef.current) {
      requestMovePet(floorId, {
        kind: "walk",
        point: clamped,
        arriveActivity: "idle",
        targetPoi: null,
      });
      return;
    }

    playFootstep();
    commandWalk(clamped, { room: floorId, speed: WALK_SPEED + 4, onArrive: "idle", targetPoi: null }, true);
  };

  const onCottagePointerCancel = () => {
    clearFloorLongPress();
    floorDownRef.current = null;
  };

  // -------------------- 1F Bowl Tap + Drag-to-Toss Treat --------------------

  const handleBowlShortTap = () => {
    markDiscovered("bowl");
    bumpJiggle("bowl");
    playTap();
    if (isEgg || hatching) {
      sayLocal("The bowl is waiting for when the egg hatches! 🥚");
      return;
    }
    if (duckRoomRef.current !== "living") {
      requestMovePet("living", { kind: "bowl", openMenu: true });
      return;
    }
    commandWalk(
      POIS.bowl,
      { room: "living", speed: RUN_SPEED, onArrive: "idle", arriveFacing: "left", targetPoi: "bowl" },
      true,
    );
    setBowlMenuOpen((o) => {
      const next = !o;
      if (next) computeBowlMenuAnchor();
      return next;
    });
  };

  const onBowlPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (decorateModeRef.current) return;
    e.stopPropagation();
    if (e.button !== 0 && e.pointerType === "mouse") return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without capture support.
    }
    bowlDragRef.current = { id: e.pointerId, startX: e.clientX, startY: e.clientY, dragging: false };
  };

  const onBowlPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = bowlDragRef.current;
    if (!d || d.id !== e.pointerId || isEgg || hatching || duckRoomRef.current !== "living") return;
    const dist = Math.hypot(e.clientX - d.startX, e.clientY - d.startY);
    if (!d.dragging && dist > 16) {
      d.dragging = true;
      setBowlMenuOpen(false);
    }
    const plane = cottagePlaneRef.current;
    if (d.dragging && plane) {
      setDragTreatPct(pointerToCottagePct(e, plane));
    }
  };

  const onBowlPointerUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const d = bowlDragRef.current;
    bowlDragRef.current = null;
    if (!d || d.id !== e.pointerId) return;

    if (!d.dragging) {
      handleBowlShortTap();
      return;
    }

    setDragTreatPct(null);
    const plane = cottagePlaneRef.current;
    if (!plane || isEgg || hatching) return;
    const raw = pointerToCottagePct(e, plane);
    if (raw.y < 76.5 || raw.y > 93.5) return;

    markDiscovered("bowl");
    const obstacles = getActiveObstacles({
      room: "living",
      hasSuitcase: showSuitcaseRef.current,
      includeBed: false,
      extraObstacles: obstaclesByRoomRef.current.living,
    });
    const landing = clampToRoomFloor(raw, "living", obstacles);
    const id = Date.now() + Math.random();
    setTossedTreat({ id, x: landing.x, y: landing.y });
    playChirp();
    sayLocal("Ooh! A tossed treat! 🌾");
    commandWalk(
      landing,
      {
        room: "living",
        speed: RUN_SPEED,
        onArrive: "eating",
        arriveFacing: landing.x >= motionRef.current.pos.x ? "right" : "left",
        targetPoi: null,
        treatPos: { x: landing.x, y: landing.y - 0.8 },
      },
      true,
    );
  };

  const onBowlPointerCancel = () => {
    bowlDragRef.current = null;
    setDragTreatPct(null);
  };

  const onBowlClick = (e: ReactMouseEvent<HTMLButtonElement>) => {
    if (decorateModeRef.current || e.detail !== 0) return;
    handleBowlShortTap();
  };

  // -------------------- 1F Living Hotspots --------------------

  const onBedTap = () => {
    if (decorateModeRef.current) return;
    setBowlMenuOpen(false);
    markDiscovered("bed");
    bumpJiggle("bed");
    if (isEgg || hatching) {
      playTap();
      sayLocal("A cozy straw bed is waiting once I hatch! 🪺");
      return;
    }
    if (duckRoomRef.current !== "living") {
      requestMovePet("living", { kind: "bed" });
      return;
    }
    if (motionRef.current.inBed || motionRef.current.targetPoi === "bed") {
      playChirp();
      commandWalk(POIS.rug, { room: "living", speed: WALK_SPEED, onArrive: "idle", targetPoi: "rug" }, true);
      triggerHappy(1100);
      sayLocal("*hop!* All rested and ready! 💛");
    } else {
      playTap();
      sayLocal("Heading to my straw bed for a nap…");
      commandWalk(
        POIS.bed,
        { room: "living", speed: WALK_SPEED, onArrive: "napping", arriveFacing: "left", targetPoi: "bed", intoBed: true },
        true,
      );
    }
  };

  const onMontrealWindowTap = () => {
    if (decorateModeRef.current) return;
    setBowlMenuOpen(false);
    markDiscovered("leftWindow");
    playSnowChime();
    spawnSnow();
    const mtl = partners.you;
    const t = formatClock(new Date(), mtl.timezone);
    const mtlDay = isDaylightTime(t);
    const status = mtl.awakeStatus === "awake" ? "awake" : "asleep";
    sayLocal(`${mtlDay ? "☀️" : "❄️🌙"} ${mtl.cityLabel} · ${t} — ${mtl.name} is ${status}`);
    if (isEgg || hatching) return;
    if (duckRoomRef.current !== "living") {
      requestMovePet("living", {
        kind: "walk",
        point: POIS.montrealWindow,
        arriveActivity: "gazing",
        arriveFacing: "left",
        targetPoi: "montrealWindow",
      });
      return;
    }
    commandWalk(
      POIS.montrealWindow,
      { room: "living", speed: WALK_SPEED + 2, onArrive: "gazing", arriveFacing: "left", targetPoi: "montrealWindow" },
      true,
    );
  };

  const onHomeWindowTap = () => {
    if (decorateModeRef.current) return;
    setBowlMenuOpen(false);
    markDiscovered("rightWindow");
    playSunbeam();
    setSunPulseKey((k) => k + 1);
    spawnSunMotes(62, 76);
    const home = partners.partner;
    const t = formatClock(new Date(), home.timezone);
    const homeDay = isDaylightTime(t);
    const status = home.awakeStatus === "awake" ? "awake" : "asleep";
    sayLocal(`${homeDay ? "☀️" : "🌙"} ${home.cityLabel} · ${t} — ${home.name} is ${status}`);
    if (isEgg || hatching) return;
    if (duckRoomRef.current !== "living") {
      requestMovePet("living", {
        kind: "walk",
        point: POIS.homeWindow,
        arriveActivity: "basking",
        arriveFacing: "right",
        targetPoi: "homeWindow",
      });
      return;
    }
    commandWalk(
      POIS.homeWindow,
      { room: "living", speed: WALK_SPEED + 2, onArrive: "basking", arriveFacing: "right", targetPoi: "homeWindow" },
      true,
    );
  };

  const onCalendarTap = () => {
    if (decorateModeRef.current) return;
    setBowlMenuOpen(false);
    markDiscovered("calendar");
    bumpJiggle("calendar");
    playTap();
    if (!isEgg && !hatching && duckRoomRef.current === "living") {
      commandWalk(
        POIS.calendar,
        { room: "living", speed: WALK_SPEED + 2, onArrive: "idle", arriveFacing: "right", targetPoi: "calendar" },
        true,
      );
    }
    onOpenSheet("quests");
  };

  const onPlantTap = () => {
    if (decorateModeRef.current) return;
    setBowlMenuOpen(false);
    markDiscovered("plant");
    bumpJiggle("plant");
    playRustle();
    spawnLeavesAt(71.96, 80.5);
    sayLocal("*rustle rustle* Who's hiding in the leaves? 🌿");
    if (!isEgg && !hatching && duckRoomRef.current === "living") {
      commandWalk(
        POIS.plant,
        { room: "living", speed: WALK_SPEED + 2, onArrive: "idle", arriveFacing: "right", targetPoi: "plant" },
        true,
      );
    }
  };

  const onShelfTap = () => {
    if (decorateModeRef.current) return;
    setBowlMenuOpen(false);
    markDiscovered("shelf");
    playTap();
    bumpJiggle("shelf");
    if (livingSouvenirs.length === 0) {
      sayLocal("Shelf looks bare! Decorate it or visit Shop?", "decorate");
    } else {
      sayLocal(`${livingSouvenirs.length} Montreal keepsake${livingSouvenirs.length === 1 ? "" : "s"} on display! 💛`, "shop");
    }
  };

  const onSouvenirTap = (item: RoomItemDTO, anchorX: number, anchorY: number) => {
    if (decorateModeRef.current) return;
    setBowlMenuOpen(false);
    markDiscovered("shelf");
    bumpJiggle(`souvenir-${item.id}`);
    const reaction = SOUVENIR_REACTIONS[item.itemKey] ?? {
      line: `${item.name}! So cozy 💛`,
      effect: "maple" as const,
    };
    if (reaction.effect === "snow") {
      playSnowChime();
      spawnSnow();
    } else if (reaction.effect === "steam") {
      playTap();
      spawnSteam(anchorX, anchorY);
    } else {
      playRustle();
      spawnLeavesAt(anchorX, anchorY - 1.2);
    }
    sayLocal(reaction.line);
  };

  const onSuitcaseTap = () => {
    if (decorateModeRef.current) return;
    setBowlMenuOpen(false);
    bumpJiggle("suitcase");
    playChirp();
    spawnRoomHearts(SUITCASE_ANCHOR.x, SUITCASE_ANCHOR.bottom - 3.8, 3);
    sayLocal("Packed my tiny scarf! Almost home 🧳");
  };

  // -------------------- 3F Garden Pond Hotspot --------------------

  const onPondTap = () => {
    if (decorateModeRef.current) return;
    markDiscovered("pond");
    if (isEgg || hatching) {
      playSplash();
      spawnSplashes(POND_CENTER.x, POND_CENTER.y - 0.8);
      sayLocal(EGG_STAY_TEXT);
      onNotify(EGG_STAY_TEXT);
      return;
    }
    if (duckRoomRef.current !== "garden") {
      requestMovePet("garden", { kind: "pond" });
      return;
    }
    if (motionRef.current.inPond) {
      playSplash();
      spawnSplashes(POND_CENTER.x, POND_CENTER.y - 0.8);
      triggerHappy(1000);
      sayLocal(SWIM_LINES[Math.floor(Math.random() * SWIM_LINES.length)]!);
      return;
    }
    playTap();
    sayLocal("Cannonball into the pond! 🦆💧");
    commandWalk(
      POND_CENTER,
      { room: "garden", speed: RUN_SPEED - 2, onArrive: "swimming", arriveFacing: "left", targetPoi: "pond", intoPond: true },
      true,
    );
  };

  // -------------------- All 12 Placed Decorations Interactions --------------------

  const onDecorTap = useCallback(
    (item: RoomItemDTO, roomId: RoomId, _slotId: string, anchorX: number, anchorY: number) => {
      bumpJiggle(`decor-${item.id}`);
      const key = item.itemKey;

      if (key === "decor_lamp") {
        playClick();
        setDecorToggles((prev) => {
          const next = !prev.lampOn;
          sayLocal(next ? "Warm mushroom lamp on! 🍄✨" : "Cozy dim lights… 🌙");
          return { ...prev, lampOn: next };
        });
        return;
      }

      if (key === "decor_lantern") {
        playClick();
        setDecorToggles((prev) => {
          const next = !prev.lanternOn;
          sayLocal(next ? "Fireflies gathering by the lantern! ✨" : "Lantern tucked out for now.");
          return { ...prev, lanternOn: next };
        });
        return;
      }

      if (key === "decor_record_player") {
        playClick();
        setDecorToggles((prev) => {
          const next = !prev.recordPlaying;
          if (next) {
            startRecordPlayerMusic();
            sayLocal("♪ Playing cozy lo-fi tunes… ♫");
          } else {
            stopRecordPlayerMusic();
            sayLocal("Vinyl paused. Quiet room time. 🎵");
          }
          return { ...prev, recordPlaying: next };
        });
        return;
      }

      if (key === "decor_tea_set") {
        playChirp();
        spawnSteam(anchorX, anchorY);
        sayLocal("Warm chamomile tea for two! 🍵");
        return;
      }

      if (key === "decor_plushie") {
        playSqueak();
        spawnRoomHearts(anchorX, anchorY - 2.0, 2);
        sayLocal("*squeak squeak!* My mini twin! 🐥");
        return;
      }

      if (key === "decor_bookshelf") {
        playTap();
        sayLocal("*flips through Montreal pages* 📚");
        if (isEgg || hatching) return;
        const target = { x: anchorX, y: anchorY + 2.2 };
        if (duckRoomRef.current !== roomId) {
          requestMovePet(roomId, {
            kind: "walk",
            point: target,
            arriveActivity: "idle",
            arriveFacing: anchorX < 50 ? "left" : "right",
          });
        } else {
          commandWalk(target, { room: roomId, speed: WALK_SPEED + 2, onArrive: "idle", arriveFacing: anchorX < 50 ? "left" : "right" }, true);
        }
        return;
      }

      if (key === "decor_armchair") {
        playChirp();
        sayLocal("Best plush armchair for lounging! 🛋️");
        if (isEgg || hatching) return;
        const target = { x: anchorX, y: anchorY + 2.4 };
        if (duckRoomRef.current !== roomId) {
          requestMovePet(roomId, {
            kind: "walk",
            point: target,
            arriveActivity: "idle",
            arriveFacing: "left",
          });
        } else {
          commandWalk(target, { room: roomId, speed: WALK_SPEED + 2, onArrive: "idle", arriveFacing: "left" }, true);
        }
        return;
      }

      if (key === "decor_wall_vine") {
        playRustle();
        spawnLeavesAt(anchorX, anchorY + 1.0);
        sayLocal("*gentle breeze* Trailing sage leaves! 🌿");
        return;
      }

      if (key === "decor_fairy_lights") {
        playChime();
        setDecorToggles((prev) => {
          const next = !prev.fairyTwinkle;
          sayLocal(next ? "Twinkling fairy lights on! ✨" : "Fairy lights dimmed softly.");
          return { ...prev, fairyTwinkle: next };
        });
        return;
      }

      if (key === "decor_flower_rug") {
        playTap();
        sayLocal("Soft daisy rug! Come sit on the flowers 🌼");
        if (isEgg || hatching) return;
        const target = { x: anchorX, y: anchorY + 0.8 };
        if (duckRoomRef.current !== roomId) {
          requestMovePet(roomId, {
            kind: "walk",
            point: target,
            arriveActivity: "idle",
            arriveFacing: "left",
          });
        } else {
          commandWalk(target, { room: roomId, speed: WALK_SPEED + 2, onArrive: "idle", arriveFacing: "left" }, true);
        }
        return;
      }

      if (key === "decor_floatie") {
        playSplash();
        spawnSplashes(POND_CENTER.x, POND_CENTER.y - 0.8);
        if (roomId === "garden" && !isEgg && !hatching) {
          if (duckRoomRef.current !== "garden") {
            requestMovePet("garden", { kind: "pond" });
          } else {
            sayLocal("Hopping into my ducky floatie! 🛟💧");
            commandWalk(
              POND_CENTER,
              { room: "garden", speed: RUN_SPEED - 2, onArrive: "swimming", arriveFacing: "left", targetPoi: "pond", intoPond: true },
              true,
            );
          }
        } else {
          sayLocal("Bouncy ducky floatie! 🛟");
        }
        return;
      }

      if (key === "decor_windchime") {
        playWindChime();
        sayLocal("*ting-a-ling!* Soft glass wind chime 🎐");
        return;
      }

      playTap();
      sayLocal(`${item.name}! So cozy 💛`);
    },
    [bumpJiggle, commandWalk, hatching, isEgg, requestMovePet, sayLocal, spawnLeavesAt, spawnRoomHearts, spawnSplashes, spawnSteam],
  );

  // -------------------- Equipped Hats & Duck Anchor --------------------

  const hats = room.roomItems
    .filter((i) => i.category === "hat" && i.isEquipped && i.unlocked)
    .map((i) => ({ item: i, kind: hatKindFromAsset(i.assetPath) }))
    .filter((h) => h.kind !== null)
    .sort((a, b) => (a.kind === "scarf" ? -1 : 0) - (b.kind === "scarf" ? -1 : 0));

  const initialPos = isEgg || hatching ? { x: POIS.rug.x, y: POIS.rug.y } : motionRef.current.pos;
  const initialDuck = duckAnchorAt(hatching ? "egg" : stage, initialPos.x, initialPos.y);
  const duckZ = isNapping
    ? depthZ(77.6)
    : isSwimming
      ? depthZ(35.8)
      : depthZ(initialPos.y);
  const bowlZ = depthZ(BOWL_ANCHOR.bottom);
  const plantZ = depthZ(84.67);
  const suitcaseZ = depthZ(SUITCASE_ANCHOR.bottom);
  const hitbox = duckHitboxPct(hatching ? "egg" : stage);
  const sleepEyes = sleepy ? duckSleepEyelids(stage) : null;
  const duckHead = headCenterPct(stage, "idle");

  const hitboxLeftPct =
    !isEgg && !hatching && motionUi.facing === "right" ? 100 - hitbox.left - hitbox.width : hitbox.left;

  const duckMotionClass = hatching
    ? "animate-[mw-wobble_.6s_ease-in-out_infinite]"
    : isEgg && hopKey > 0
      ? "animate-[mw-wobble_.7s_ease-in-out_1]"
      : isSwimming
        ? "animate-[mw-swim-bob_2.4s_ease-in-out_infinite]"
        : isNapping
          ? "animate-[mw-nap-breathe_3.4s_ease-in-out_infinite]"
          : isEating
            ? "animate-[mw-munch_.48s_ease-in-out_infinite]"
            : isZooming
              ? "animate-[mw-waddle_.2s_ease-in-out_infinite]"
              : isClimbing
                ? "animate-[mw-waddle_.28s_ease-in-out_infinite]"
                : isWalking
                  ? "animate-[mw-waddle_.38s_ease-in-out_infinite]"
                  : happy
                    ? "animate-[mw-hop_.7s_ease-out_2]"
                    : "animate-[mw-bob_2.6s_ease-in-out_infinite]";

  const flipStyle = !isEgg && !hatching && motionUi.facing === "right" ? "scaleX(-1)" : undefined;
  const leftTime = formatClock(now, partners.you.timezone);
  const leftAwake = partners.you.awakeStatus === "awake";
  const leftDaylight = isDaylightTime(leftTime);
  const leftIsYou = partners.you.id === currentPartner.id;

  const rightTime = formatClock(now, partners.partner.timezone);
  const rightAwake = partners.partner.awakeStatus === "awake";
  const rightDaylight = isDaylightTime(rightTime);
  const rightIsYou = partners.partner.id === currentPartner.id;

  const expPct =
    !isEgg && couple.expForNextLevel > 0
      ? Math.min(100, (couple.petExp / couple.expForNextLevel) * 100)
      : 0;
  const calHeader = calendarHeaderLabel(countdown.phase, countdown.daysLeft);
  const showExpPlate = !isEgg && !hatching && !decorateMode && !isClimbing && !isNapping && !isSwimming;
  const hideBowlCarePipsNow = isEgg || hatching || decorateMode || bowlMenuOpen || bowlPipsHiddenByDuck;

  useEffect(() => {
    if (!showExpPlate) {
      expPlatePointerDownRef.current = false;
      if (expPlateResetTimerRef.current) {
        clearTimeout(expPlateResetTimerRef.current);
        expPlateResetTimerRef.current = null;
      }
    }
    return () => {
      if (expPlateResetTimerRef.current) {
        clearTimeout(expPlateResetTimerRef.current);
        expPlateResetTimerRef.current = null;
      }
    };
  }, [showExpPlate]);

  // Keep cached badge rects fresh when clock minutes flip
  useLayoutEffect(() => {
    measureLayoutCache();
    const pos = isEgg || hatching ? { x: POIS.rug.x, y: POIS.rug.y } : motionRef.current.pos;
    syncDuckDomPosition(
      pos,
      motionUiRef.current.activity === "napping" && motionUiRef.current.inBed,
      motionUiRef.current.activity === "swimming" && motionUiRef.current.inPond,
      motionUiRef.current.isClimbing,
      motionUiRef.current.activity,
    );
  }, [leftTime, rightTime, calHeader, hatching, isEgg, measureLayoutCache, syncDuckDomPosition]);

  return (
    <div
      ref={wrapperRef}
      data-cottage-stage="true"
      onContextMenu={(e) => e.preventDefault()}
      className="mw-no-callout relative isolate z-0 w-full overflow-clip select-none"
      style={{
        aspectRatio: `100 / ${COTTAGE_ZOOM.containerAspectPct}`,
        background: ROOM_BACKDROP,
        WebkitTouchCallout: "none",
      }}
    >
      {/* Subtle architectural floor markers tucked gently outside the left cottage wall */}
      {STACKED_FLOOR_ORDER.map((floorMeta) => {
        const isDuckHere = effectiveDuckRoom === floorMeta.id;
        return (
          <div
            key={`marker-${floorMeta.id}`}
            data-floor-marker={floorMeta.id}
            aria-hidden="true"
            className={`pointer-events-none absolute left-1.5 z-[1050] inline-flex -translate-y-1/2 items-center gap-1 rounded-[6px] border px-1 py-0.5 font-pixel text-[8px] leading-none tracking-tight ${
              isDuckHere
                ? "border-ink/45 bg-[#FFF9E6]/92 text-ink shadow-[0_1px_0_rgba(74,63,53,0.12)]"
                : "border-ink/15 bg-[#EEF6EB]/80 text-ink/50"
            }`}
            style={{ top: `${cottageYToWrapperPct(FLOOR_BANDS[floorMeta.id].centerY)}%` }}
          >
            <span>{floorMeta.floor}</span>
            {isDuckHere ? <span className="inline-block h-1.5 w-1.5 rounded-full bg-terracotta" /> : null}
          </div>
        );
      })}

      {/* ONE SINGLE UNIFIED 756x1344 3-STORY CONNECTED COTTAGE PLANE */}
      <div
        ref={cottagePlaneRef}
        onPointerDown={onCottagePointerDown}
        onPointerMove={onCottagePointerMove}
        onPointerUp={onCottagePointerUp}
        onPointerCancel={onCottagePointerCancel}
        onContextMenu={(e) => e.preventDefault()}
        data-floor-layer="true"
        className="mw-no-callout absolute cursor-pointer touch-manipulation select-none"
        style={{
          left: `${COTTAGE_ZOOM.leftPct}%`,
          top: `${COTTAGE_ZOOM.topOffsetPct}%`,
          width: `${COTTAGE_ZOOM.widthPct}%`,
          aspectRatio: "756 / 1344",
          WebkitTouchCallout: "none",
        }}
      >
        <img
          src={COTTAGE_IMAGE}
          alt="Connected three-story isometric cottage"
          draggable={false}
          onContextMenu={(e) => e.preventDefault()}
          data-floor-layer="true"
          className="mw-no-callout pixelated pointer-events-auto absolute inset-0 h-full w-full select-none"
          style={{ WebkitTouchCallout: "none" }}
        />

        {/* Invisible semantic floor scroll bands for scrollToFloor, IntersectionObserver & "Find Mochi" */}
        {STACKED_FLOOR_ORDER.map((floorMeta) => {
          const band = FLOOR_BANDS[floorMeta.id];
          return (
            <div
              key={`band-${floorMeta.id}`}
              data-floor-id={floorMeta.id}
              aria-label={ROOMS[floorMeta.id].label}
              className="pointer-events-none absolute inset-x-0"
              style={{
                top: `${band.yMin}%`,
                height: `${band.yMax - band.yMin}%`,
              }}
            />
          );
        })}

        {/* ==================== 1F LIVING ROOM ==================== */}
        <div
          key={`sun-${sunPulseKey}`}
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 ${
            sunPulseKey > 0
              ? "animate-[mw-sunbeam_2.2s_ease-out_forwards]"
              : rightDaylight
                ? "opacity-[0.18]"
                : "opacity-[0.04]"
          }`}
          style={{
            zIndex: 660,
            background: rightDaylight
              ? "linear-gradient(218deg, rgba(255,232,128,0.88) 8%, rgba(255,238,162,0.5) 42%, rgba(255,243,184,0.06) 76%)"
              : "linear-gradient(218deg, rgba(164,186,232,0.65) 8%, rgba(120,145,204,0.28) 42%, rgba(90,115,175,0.04) 76%)",
            clipPath: "polygon(64.3% 67.4%, 72.2% 77.2%, 57.5% 86.5%, 43.0% 82.0%)",
          }}
        />

        <div
          key={`cal-layer-${jiggleKeys.calendar ?? 0}`}
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 ${
            jiggleKeys.calendar ? "animate-[mw-cal-bounce_.48s_ease-out]" : ""
          }`}
          style={{ zIndex: 690, transformOrigin: "56.28% 67.6%" }}
        >
          <img
            src={HOUSE_LAYER_CALENDAR}
            alt=""
            draggable={false}
            onContextMenu={(e) => e.preventDefault()}
            className="mw-no-callout pixelated h-full w-full select-none"
            style={{ WebkitTouchCallout: "none" }}
          />
        </div>

        {/* Bed front rim cleanly layers OVER the napping duck in the 1F bed (duck napping z=776, rim z=782) */}
        <img
          src={HOUSE_LAYER_BED_RIM}
          alt=""
          aria-hidden="true"
          draggable={false}
          onContextMenu={(e) => e.preventDefault()}
          className="mw-no-callout pixelated pointer-events-none absolute inset-0 h-full w-full select-none"
          style={{ zIndex: 782, WebkitTouchCallout: "none" }}
        />

        <div
          key={`plant-layer-${jiggleKeys.plant ?? 0}`}
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 ${
            jiggleKeys.plant ? "animate-[mw-plant-rustle_.55s_ease-out]" : ""
          }`}
          style={{ zIndex: plantZ, transformOrigin: "71.96% 84.67%" }}
        >
          <img
            src={HOUSE_LAYER_PLANT}
            alt=""
            draggable={false}
            onContextMenu={(e) => e.preventDefault()}
            className="mw-no-callout pixelated h-full w-full select-none"
            style={{ WebkitTouchCallout: "none" }}
          />
        </div>

        {/* Left window: Montreal snowy twilight / bright winter morning + diegetic clock plaque */}
        <button
          type="button"
          onClick={onMontrealWindowTap}
          aria-label={`Check ${partners.you.cityLabel} window (${partners.you.name}, ${leftTime}, ${leftAwake ? "awake" : "asleep"}${leftIsYou ? ", you" : ""})`}
          title={`${partners.you.name} · ${partners.you.cityLabel} ${leftTime} (${leftAwake ? "awake" : "asleep"})${leftIsYou ? " (you)" : ""}`}
          className={`absolute cursor-pointer outline-none ${decorateMode ? "pointer-events-none" : ""}`}
          style={{
            left: `${ROOM_HOTSPOTS.leftWindow.left}%`,
            top: `${ROOM_HOTSPOTS.leftWindow.top}%`,
            width: `${ROOM_HOTSPOTS.leftWindow.width}%`,
            height: `${ROOM_HOTSPOTS.leftWindow.height}%`,
            zIndex: 668,
          }}
        >
          {leftDaylight ? (
            <span
              aria-hidden="true"
              data-window-tint="left-day"
              className="pointer-events-none absolute inset-0 overflow-hidden bg-[#DCEEFF]/45"
              style={{
                clipPath: LEFT_WINDOW_GLASS_CLIP,
                backgroundImage:
                  "linear-gradient(155deg, rgba(255,253,240,0.48) 0%, rgba(220,238,255,0.42) 55%, rgba(190,224,255,0.28) 100%)",
              }}
            />
          ) : null}
          {!decorateMode ? (
            <span
              data-window-clock="left"
              className="absolute bottom-[calc(100%+4px)] left-[48%] inline-flex w-max max-w-[168px] -translate-x-1/2 items-center gap-[3px] rounded-[6px] border-[1.5px] border-ink bg-[#FFFDF5]/95 px-[4.5px] py-[2.5px] text-[8.5px] leading-none font-extrabold whitespace-nowrap text-ink shadow-[0_1.5px_0_var(--color-ink)] transition-opacity duration-150 select-none"
            >
              <span
                aria-hidden="true"
                className={`inline-block h-[5px] w-[5px] shrink-0 rounded-full border border-ink ${
                  leftAwake ? "bg-sage-deep" : "bg-[#7D8FB8]"
                }`}
              />
              <span className="max-w-[78px] truncate uppercase">{partners.you.cityLabel}</span>
              <span className="tabular-nums">{leftTime}</span>
              <span aria-hidden="true" className="text-[8px]">{leftDaylight ? "☀️" : "🌙"}</span>
              {leftIsYou ? (
                <span className="rounded-[3px] bg-ink px-[2.5px] py-[1px] text-[7px] font-black leading-none text-cream">
                  YOU
                </span>
              ) : null}
            </span>
          ) : null}
          {snowBurst ? (
            <span
              key={snowBurst.id}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 overflow-hidden"
              style={{ clipPath: LEFT_WINDOW_GLASS_CLIP }}
            >
              {snowBurst.flakes.map((f, i) => (
                <span
                  key={i}
                  className="absolute -top-1 rounded-[1px] bg-white animate-[mw-snow_2.1s_linear_forwards] shadow-[0_0_2px_rgba(255,255,255,.9)]"
                  style={{
                    left: `${f.x}%`,
                    width: `${f.size}px`,
                    height: `${f.size}px`,
                    animationDelay: `${f.delay}ms`,
                    ["--dx" as string]: `${f.dx}px`,
                  }}
                />
              ))}
            </span>
          ) : null}
          {!discovered.leftWindow && !decorateMode ? <AmbientGlint x={46} y={42} delayMs={600} /> : null}
        </button>

        <img
          src={HOUSE_LAYER_LEFT_WINDOW_FRAME}
          alt=""
          aria-hidden="true"
          draggable={false}
          onContextMenu={(e) => e.preventDefault()}
          className="mw-no-callout pixelated pointer-events-none absolute inset-0 h-full w-full select-none"
          style={{ zIndex: 685, WebkitTouchCallout: "none" }}
        />

        {/* Right window: Home golden sunbeam / cozy indigo night sky + diegetic clock plaque */}
        <button
          type="button"
          onClick={onHomeWindowTap}
          aria-label={`Check ${partners.partner.cityLabel} window (${partners.partner.name}, ${rightTime}, ${rightAwake ? "awake" : "asleep"}${rightIsYou ? ", you" : ""})`}
          title={`${partners.partner.name} · ${partners.partner.cityLabel} ${rightTime} (${rightAwake ? "awake" : "asleep"})${rightIsYou ? " (you)" : ""}`}
          className={`absolute cursor-pointer outline-none ${decorateMode ? "pointer-events-none" : ""}`}
          style={{
            left: `${ROOM_HOTSPOTS.rightWindow.left}%`,
            top: `${ROOM_HOTSPOTS.rightWindow.top}%`,
            width: `${ROOM_HOTSPOTS.rightWindow.width}%`,
            height: `${ROOM_HOTSPOTS.rightWindow.height}%`,
            zIndex: 668,
          }}
        >
          {!decorateMode ? (
            <span
              data-window-clock="right"
              className="absolute bottom-[calc(100%+4px)] left-[52%] inline-flex w-max max-w-[168px] -translate-x-1/2 items-center gap-[3px] rounded-[6px] border-[1.5px] border-ink bg-[#FFFDF5]/95 px-[4.5px] py-[2.5px] text-[8.5px] leading-none font-extrabold whitespace-nowrap text-ink shadow-[0_1.5px_0_var(--color-ink)] transition-opacity duration-150 select-none"
            >
              <span
                aria-hidden="true"
                className={`inline-block h-[5px] w-[5px] shrink-0 rounded-full border border-ink ${
                  rightAwake ? "bg-sage-deep" : "bg-[#7D8FB8]"
                }`}
              />
              <span className="max-w-[78px] truncate uppercase">{partners.partner.cityLabel}</span>
              <span className="tabular-nums">{rightTime}</span>
              <span aria-hidden="true" className="text-[8px]">{rightDaylight ? "☀️" : "🌙"}</span>
              {rightIsYou ? (
                <span className="rounded-[3px] bg-ink px-[2.5px] py-[1px] text-[7px] font-black leading-none text-cream">
                  YOU
                </span>
              ) : null}
            </span>
          ) : null}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden"
            style={{ clipPath: RIGHT_WINDOW_GLASS_CLIP }}
          >
            {!rightDaylight ? (
              <span
                data-window-tint="right-night"
                className="relative block h-full w-full bg-[#2C3A66]/55"
              >
                {[
                  { x: 32, y: 28, s: 2.5, d: 0 },
                  { x: 56, y: 36, s: 2, d: 550 },
                  { x: 72, y: 48, s: 2.5, d: 1100 },
                  { x: 40, y: 54, s: 2, d: 1650 },
                  { x: 64, y: 62, s: 1.5, d: 900 },
                ].map((st, idx) => (
                  <span
                    key={idx}
                    className="absolute rounded-[1px] bg-[#FFF7CC] animate-[mw-twinkle_2.8s_ease-in-out_infinite]"
                    style={{
                      left: `${st.x}%`,
                      top: `${st.y}%`,
                      width: `${st.s}px`,
                      height: `${st.s}px`,
                      animationDelay: `${st.d}ms`,
                    }}
                  />
                ))}
              </span>
            ) : null}
            {sunPulseKey > 0 ? (
              <span
                key={`glow-${sunPulseKey}`}
                className={`absolute inset-0 block h-full w-full animate-[mw-sunbeam_1.8s_ease-out_forwards] ${
                  rightDaylight ? "bg-[#FFF2A8]" : "bg-[#B8CCF5]/65"
                }`}
              />
            ) : null}
          </span>
          {!discovered.rightWindow && !decorateMode ? <AmbientGlint x={52} y={44} delayMs={1800} /> : null}
        </button>

        {/* Windowsill Daily Prompt Envelope */}
        {promptPending && !decorateMode ? (
          <button
            type="button"
            data-prompt-envelope="true"
            onClick={() => {
              setBowlMenuOpen(false);
              playChirp();
              onAction("prompt");
            }}
            aria-label="Open today's daily prompt"
            title="Daily prompt waiting!"
            className="absolute cursor-pointer touch-manipulation outline-none transition-[transform,opacity] duration-150 hover:scale-110 active:scale-95"
            style={{
              left: `${PROMPT_ENVELOPE_ANCHOR.x}%`,
              top: `${PROMPT_ENVELOPE_ANCHOR.y}%`,
              transform: "translate(-50%, -50%)",
              zIndex: 765,
            }}
          >
            <span className="relative grid h-[28px] w-[28px] place-items-center rounded-[6px] border-[1.5px] border-ink bg-[#FFFDF5] shadow-[0_2px_0_var(--color-ink)] animate-[mw-envelope-bob_2.1s_ease-in-out_infinite]">
              <PixelEnvelope />
              <span
                aria-hidden="true"
                className="absolute -top-1 -right-1 h-2 w-2 rounded-full border border-ink bg-terracotta"
              />
            </span>
          </button>
        ) : null}

        {/* Wall Calendar Hotspot + diegetic tear-off countdown & quest badge */}
        <button
          type="button"
          onClick={onCalendarTap}
          aria-label={`Open Calendar and Daily Quests (${countdown.phase === "reunion" ? "Reunited" : `${countdown.daysLeft} days left`}, ${couple.currentStreak} day streak, ${questCounts.dailyDone} of ${questCounts.dailyTotal} daily quests done)`}
          title="Calendar & Daily Quests"
          className={`absolute cursor-pointer outline-none ${decorateMode ? "pointer-events-none" : ""}`}
          style={{
            left: `${ROOM_HOTSPOTS.calendar.left}%`,
            top: `${ROOM_HOTSPOTS.calendar.top}%`,
            width: `${ROOM_HOTSPOTS.calendar.width}%`,
            height: `${ROOM_HOTSPOTS.calendar.height}%`,
            zIndex: 692,
          }}
        >
          {!decorateMode ? (
            <span
              data-calendar-badge="true"
              className="absolute top-1/2 left-1/2 flex w-[46px] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[5px] border-[1.5px] border-ink bg-[#FFFDF5] shadow-[0_1.5px_0_var(--color-ink)] transition-opacity duration-150 select-none"
            >
              <span className="flex items-center justify-center gap-[1px] border-b border-ink bg-terracotta px-[2px] py-[2px] text-[8px] leading-none font-black whitespace-nowrap text-cream tabular-nums">
                {calHeader}
              </span>
              <span
                className={`flex flex-col items-center justify-center gap-[1px] px-[2px] py-[2px] text-[7.5px] leading-none font-extrabold whitespace-nowrap tabular-nums ${
                  questCounts.allDailyDone ? "bg-butter text-ink" : "bg-[#FFFDF5] text-ink"
                }`}
              >
                <span>🔥{couple.currentStreak}d</span>
                <span className={questCounts.allDailyDone ? "font-black text-sage-deep" : "text-ink/80"}>
                  {questCounts.allDailyDone ? "✓" : ""}
                  {questCounts.dailyDone}/{questCounts.dailyTotal}
                </span>
              </span>
            </span>
          ) : null}
          {!discovered.calendar && !decorateMode ? <AmbientGlint x={52} y={40} delayMs={2600} /> : null}
        </button>

        {/* Wooden Wall Shelf Hotspot */}
        <button
          type="button"
          onClick={onShelfTap}
          aria-label="Check souvenir shelf"
          className={`absolute cursor-pointer outline-none ${decorateMode ? "pointer-events-none" : ""}`}
          style={{
            left: `${ROOM_HOTSPOTS.shelf.left}%`,
            top: `${ROOM_HOTSPOTS.shelf.top}%`,
            width: `${ROOM_HOTSPOTS.shelf.width}%`,
            height: `${ROOM_HOTSPOTS.shelf.height}%`,
            zIndex: 695,
          }}
        >
          {!discovered.shelf && livingSouvenirs.length === 0 && !decorateMode ? (
            <AmbientGlint x={50} y={48} delayMs={3200} />
          ) : null}
        </button>

        {/* Equipped Montreal Souvenirs */}
        {livingSouvenirs.map(({ item, slotId }, i) => {
          const anchor = shelfAnchorFor(slotId, i);
          const jKey = jiggleKeys[`souvenir-${item.id}`] ?? 0;
          return (
            <div
              key={item.id}
              className={`absolute aspect-square animate-[mw-pop-in_.4s_ease-out] ${decorateMode ? "pointer-events-none" : ""}`}
              style={{ ...anchorStyle(anchor), zIndex: 715 }}
            >
              <button
                key={`s-${jKey}`}
                type="button"
                tabIndex={decorateMode ? -1 : 0}
                onClick={() => onSouvenirTap(item, anchor.x, anchor.bottom)}
                aria-label={`Inspect ${item.name}`}
                title={item.name}
                className={`h-full w-full cursor-pointer outline-none transition-transform hover:scale-105 ${
                  jKey > 0 ? "animate-[mw-jiggle_.5s_ease-out]" : ""
                }`}
              >
                <img
                  src={item.assetPath}
                  alt={item.name}
                  draggable={false}
                  onContextMenu={(e) => e.preventDefault()}
                  className="mw-no-callout pixelated h-full w-full select-none"
                  style={{ WebkitTouchCallout: "none" }}
                />
              </button>
            </div>
          );
        })}

        {/* Woven Straw Bed Hotspot */}
        <button
          type="button"
          onClick={onBedTap}
          aria-label={isNapping ? "Wake duck from bed" : "Tuck duck into bed"}
          className={`absolute cursor-pointer outline-none ${decorateMode ? "pointer-events-none" : ""}`}
          style={{
            left: `${ROOM_HOTSPOTS.bed.left}%`,
            top: `${ROOM_HOTSPOTS.bed.top}%`,
            width: `${ROOM_HOTSPOTS.bed.width}%`,
            height: `${ROOM_HOTSPOTS.bed.height}%`,
            zIndex: 750,
          }}
        >
          {!discovered.bed && !isEgg && !decorateMode ? <AmbientGlint x={50} y={44} delayMs={1200} /> : null}
        </button>

        {/* Potted Plant Hotspot */}
        <button
          type="button"
          onClick={onPlantTap}
          aria-label="Rustle the potted plant"
          className={`absolute cursor-pointer outline-none ${decorateMode ? "pointer-events-none" : ""}`}
          style={{
            left: `${ROOM_HOTSPOTS.plant.left}%`,
            top: `${ROOM_HOTSPOTS.plant.top}%`,
            width: `${ROOM_HOTSPOTS.plant.width}%`,
            height: `${ROOM_HOTSPOTS.plant.height}%`,
            zIndex: plantZ + 1,
          }}
        >
          {!discovered.plant && !decorateMode ? <AmbientGlint x={46} y={32} delayMs={2100} /> : null}
        </button>

        {/* Double Food Bowl (tight lower-60% hitbox so empty top 38% passes taps through) */}
        <div
          className="pointer-events-none absolute aspect-square"
          style={{ ...anchorStyle(BOWL_ANCHOR), zIndex: bowlZ }}
        >
          <span
            key={`bowl-${jiggleKeys.bowl ?? 0}`}
            className={`pointer-events-none block h-full w-full ${jiggleKeys.bowl ? "animate-[mw-jiggle_.4s_ease-out]" : ""}`}
          >
            <img
              src={`/assets/props/bowl-${bowl.state}.png`}
              alt=""
              draggable={false}
              onContextMenu={(e) => e.preventDefault()}
              className="mw-no-callout pixelated h-full w-full select-none"
              style={{ WebkitTouchCallout: "none" }}
            />
          </span>
          <button
            ref={bowlBtnRef}
            type="button"
            data-bowl-hitbox="true"
            tabIndex={decorateMode ? -1 : 0}
            onPointerDown={onBowlPointerDown}
            onPointerMove={onBowlPointerMove}
            onPointerUp={onBowlPointerUp}
            onPointerCancel={onBowlPointerCancel}
            onClick={onBowlClick}
            aria-label={
              isEgg
                ? "Food bowl waiting for hatching"
                : `Food bowl (${bowl.state}). Tap to feed or drag out a treat.`
            }
            aria-expanded={!isEgg && bowlMenuOpen}
            className={`absolute cursor-pointer touch-none outline-none focus-visible:rounded-full focus-visible:ring-2 focus-visible:ring-yolk ${
              decorateMode ? "pointer-events-none" : "pointer-events-auto"
            }`}
            style={{
              left: `${BOWL_HITBOX_PCT.left}%`,
              top: `${BOWL_HITBOX_PCT.top}%`,
              width: `${BOWL_HITBOX_PCT.width}%`,
              height: `${BOWL_HITBOX_PCT.height}%`,
            }}
          />
          {!mineFed && !isEgg && !decorateMode ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -top-[16%] left-1/2 -translate-x-1/2 animate-[mw-sparkle_1.8s_ease-in-out_infinite] text-[13px] text-yolk [text-shadow:0_0_2px_#fff,0_1px_0_#4a3f35]"
            >
              ✦
            </span>
          ) : null}
          {!isEgg && !hatching && !decorateMode ? (
            <button
              ref={bowlCarePipsRef}
              type="button"
              data-bowl-care-pips="true"
              tabIndex={hideBowlCarePipsNow ? -1 : 0}
              aria-hidden={hideBowlCarePipsNow || undefined}
              onPointerDown={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                handleBowlShortTap();
              }}
              title={`You: ${mineFed ? "Fed" : "Hungry"} · ${otherFirstName}: ${otherFed ? "Fed" : "Waiting"}`}
              aria-label={`Feeding status: You ${mineFed ? "fed" : "hungry"}, ${otherFirstName} ${otherFed ? "fed" : "waiting"}. Open feed menu.`}
              className={`absolute top-[99%] left-1/2 flex min-h-[24px] min-w-[36px] -translate-x-1/2 cursor-pointer items-start justify-center pt-[2px] outline-none transition-opacity duration-150 select-none focus-visible:rounded-full focus-visible:ring-2 focus-visible:ring-yolk ${
                hideBowlCarePipsNow ? "pointer-events-none opacity-0" : "pointer-events-auto opacity-100"
              }`}
            >
              <span className="inline-flex items-center gap-[4px] rounded-full border-[1.5px] border-ink bg-[#FFFDF5]/95 px-[5px] py-[2.5px] shadow-[0_1.5px_0_var(--color-ink)]">
                <span
                  aria-hidden="true"
                  className={`inline-block h-[7px] w-[7px] rounded-full border border-ink ${
                    mineFed
                      ? "bg-yolk shadow-[0_0_4px_rgba(244,201,93,0.9)]"
                      : "bg-[#EAE3D2]"
                  }`}
                />
                <span
                  aria-hidden="true"
                  className={`inline-block h-[7px] w-[7px] rounded-full border border-ink ${
                    otherFed
                      ? "bg-yolk shadow-[0_0_4px_rgba(244,201,93,0.9)]"
                      : "bg-[#EAE3D2]"
                  }`}
                />
              </span>
            </button>
          ) : null}
        </div>

        {/* Tiny Suitcase (<= 14d left) */}
        {showSuitcase ? (
          <div
            className={`absolute aspect-square animate-[mw-pop-in_.5s_ease-out] ${decorateMode ? "pointer-events-none" : ""}`}
            style={{ ...anchorStyle(SUITCASE_ANCHOR), zIndex: suitcaseZ }}
          >
            <button
              key={`suitcase-${jiggleKeys.suitcase ?? 0}`}
              type="button"
              tabIndex={decorateMode ? -1 : 0}
              onClick={onSuitcaseTap}
              aria-label="Inspect packed suitcase"
              className={`h-full w-full cursor-pointer outline-none transition-transform hover:scale-105 ${
                jiggleKeys.suitcase ? "animate-[mw-jiggle_.45s_ease-out]" : ""
              }`}
            >
              <img
                src="/assets/props/suitcase.png"
                alt="Packed suitcase"
                draggable={false}
                onContextMenu={(e) => e.preventDefault()}
                className="mw-no-callout pixelated h-full w-full select-none"
                style={{ WebkitTouchCallout: "none" }}
              />
            </button>
          </div>
        ) : null}

        {/* Dragged & tossed treat nuggets (1F Living) */}
        {dragTreatPct ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute aspect-square w-[2.2%] -translate-x-1/2 -translate-y-1/2 rounded-[3px] border-[1.5px] border-ink bg-yolk shadow-[0_2px_0_rgba(74,63,53,.4)]"
            style={{ left: `${dragTreatPct.x}%`, top: `${dragTreatPct.y}%`, zIndex: 980 }}
          />
        ) : null}
        {tossedTreat ? (
          <span
            key={tossedTreat.id}
            aria-hidden="true"
            className="pointer-events-none absolute aspect-square w-[2.0%] rounded-[3px] border-[1.5px] border-ink bg-yolk shadow-[0_1px_0_rgba(74,63,53,.35)] animate-[mw-treat-bounce_.4s_ease-out_forwards]"
            style={{ left: `${tossedTreat.x}%`, top: `${tossedTreat.y}%`, zIndex: Math.max(10, depthZ(tossedTreat.y) - 2) }}
          />
        ) : null}

        {/* ==================== 2F ATTIC LOFT ==================== */}
        <button
          type="button"
          data-portal="memories"
          onClick={() => {
            markDiscovered("loftDesk");
            playTap();
            onOpenSheet("memories");
          }}
          aria-label="Open Memories scrapbook"
          className={`group absolute cursor-pointer outline-none ${decorateMode ? "pointer-events-none" : ""}`}
          style={{
            left: `${LOFT_HOTSPOTS.desk.left}%`,
            top: `${LOFT_HOTSPOTS.desk.top}%`,
            width: `${LOFT_HOTSPOTS.desk.width}%`,
            height: `${LOFT_HOTSPOTS.desk.height}%`,
            zIndex: 535,
          }}
        >
          {!decorateMode ? (
            <>
              <span
                data-portal-pill="memories"
                className="select-none absolute -top-[24%] left-[35%] -translate-x-1/2 rounded-full border border-ink bg-cream/95 px-1.5 py-0.5 text-[8.5px] font-black whitespace-nowrap text-ink shadow-[0_1px_0_var(--color-ink)] opacity-95 transition-opacity group-hover:opacity-100"
              >
                📔 Memories
              </span>
              {!discovered.loftDesk ? <AmbientGlint x={52} y={48} delayMs={700} /> : null}
            </>
          ) : null}
        </button>

        <button
          type="button"
          data-portal="memories-corkboard"
          onClick={() => {
            markDiscovered("loftDesk");
            playTap();
            onOpenSheet("memories");
          }}
          aria-label="Open Polaroid memories"
          className={`absolute cursor-pointer outline-none ${decorateMode ? "pointer-events-none" : ""}`}
          style={{
            left: `${LOFT_HOTSPOTS.corkboard.left}%`,
            top: `${LOFT_HOTSPOTS.corkboard.top}%`,
            width: `${LOFT_HOTSPOTS.corkboard.width}%`,
            height: `${LOFT_HOTSPOTS.corkboard.height}%`,
            zIndex: 535,
          }}
        />

        <button
          type="button"
          data-portal="shop"
          onClick={() => {
            markDiscovered("loftTrunk");
            playTap();
            onOpenSheet("shop");
          }}
          aria-label={`Open Shop and Wardrobe (${couple.starsBalance} shared stars)`}
          className={`group absolute cursor-pointer outline-none ${decorateMode ? "pointer-events-none" : ""}`}
          style={{
            left: `${LOFT_HOTSPOTS.trunk.left}%`,
            top: `${LOFT_HOTSPOTS.trunk.top}%`,
            width: `${LOFT_HOTSPOTS.trunk.width}%`,
            height: `${LOFT_HOTSPOTS.trunk.height}%`,
            zIndex: 535,
          }}
        >
          {!decorateMode ? (
            <>
              <span
                data-portal-pill="shop"
                className="select-none absolute top-[48%] left-[20%] -translate-x-1/2 rounded-full border border-ink bg-butter/95 px-1.5 py-0.5 text-[8.5px] font-black whitespace-nowrap text-ink tabular-nums shadow-[0_1px_0_var(--color-ink)] opacity-95 transition-opacity group-hover:opacity-100"
              >
                🛍️ ★ {couple.starsBalance}
              </span>
              {!discovered.loftTrunk ? <AmbientGlint x={52} y={48} delayMs={1500} /> : null}
            </>
          ) : null}
        </button>

        <button
          type="button"
          data-portal="journey"
          onClick={() => {
            markDiscovered("loftMap");
            playTap();
            onOpenSheet("journey");
          }}
          aria-label="Open Journey, Milestones and Settings"
          className={`group absolute cursor-pointer outline-none ${decorateMode ? "pointer-events-none" : ""}`}
          style={{
            left: `${LOFT_HOTSPOTS.map.left}%`,
            top: `${LOFT_HOTSPOTS.map.top}%`,
            width: `${LOFT_HOTSPOTS.map.width}%`,
            height: `${LOFT_HOTSPOTS.map.height}%`,
            zIndex: 535,
          }}
        >
          {!decorateMode ? (
            <>
              <span
                data-portal-pill="journey"
                className="select-none absolute top-[28%] left-[88%] -translate-x-1/2 rounded-full border border-ink bg-sage/95 px-1.5 py-0.5 text-[8.5px] font-black whitespace-nowrap text-ink shadow-[0_1px_0_var(--color-ink)] opacity-95 transition-opacity group-hover:opacity-100"
              >
                🗺️ Journey
              </span>
              {!discovered.loftMap ? <AmbientGlint x={50} y={44} delayMs={2300} /> : null}
            </>
          ) : null}
        </button>

        <button
          type="button"
          onClick={() => {
            markDiscovered("loftSkylight");
            playChime();
            spawnStarSparkles(31.5, 46.0);
            sayLocal("Same stars over Montreal & home tonight ✨");
            if (isEgg || hatching) return;
            if (duckRoomRef.current !== "loft") {
              requestMovePet("loft", {
                kind: "walk",
                point: LOFT_POIS.skylight,
                arriveActivity: "gazing",
                arriveFacing: "left",
                targetPoi: "skylight",
              });
            } else {
              commandWalk(LOFT_POIS.skylight, { room: "loft", speed: WALK_SPEED + 2, onArrive: "gazing", arriveFacing: "left", targetPoi: "skylight" }, true);
            }
          }}
          aria-label="Look through starry skylight"
          className={`absolute cursor-pointer outline-none ${decorateMode ? "pointer-events-none" : ""}`}
          style={{
            left: `${LOFT_HOTSPOTS.skylight.left}%`,
            top: `${LOFT_HOTSPOTS.skylight.top}%`,
            width: `${LOFT_HOTSPOTS.skylight.width}%`,
            height: `${LOFT_HOTSPOTS.skylight.height}%`,
            zIndex: 455,
          }}
        >
          {!discovered.loftSkylight && !decorateMode ? <AmbientGlint x={52} y={42} delayMs={1100} /> : null}
        </button>

        <button
          type="button"
          onClick={() => {
            markDiscovered("loftWindow");
            playSunbeam();
            spawnSunMotes(66, 48);
            const home = partners.partner;
            const homeTime = formatClock(new Date(), home.timezone);
            const homeDay = isDaylightTime(homeTime);
            sayLocal(
              `${homeDay ? "☀️" : "🌙"} ${home.cityLabel} · ${homeTime} — ${homeDay ? "Golden hour in the loft!" : "Quiet night sky over the loft!"}`,
            );
            if (isEgg || hatching) return;
            if (duckRoomRef.current !== "loft") {
              requestMovePet("loft", {
                kind: "walk",
                point: LOFT_POIS.loftWindow,
                arriveActivity: "basking",
                arriveFacing: "right",
                targetPoi: "loftWindow",
              });
            } else {
              commandWalk(LOFT_POIS.loftWindow, { room: "loft", speed: WALK_SPEED + 2, onArrive: "basking", arriveFacing: "right", targetPoi: "loftWindow" }, true);
            }
          }}
          aria-label="Check sunlit loft window"
          className={`absolute cursor-pointer outline-none ${decorateMode ? "pointer-events-none" : ""}`}
          style={{
            left: `${LOFT_HOTSPOTS.window.left}%`,
            top: `${LOFT_HOTSPOTS.window.top}%`,
            width: `${LOFT_HOTSPOTS.window.width}%`,
            height: `${LOFT_HOTSPOTS.window.height}%`,
            zIndex: 455,
          }}
        />

        {/* Starry skylight twinkling sparkles (2F Loft) */}
        {starSparkles.map((st) => (
          <span
            key={st.id}
            aria-hidden="true"
            className="pointer-events-none absolute text-[13px] text-[#FFF7BA] animate-[mw-star-twinkle_1.35s_ease-out_forwards] [text-shadow:0_0_5px_#FFD54F]"
            style={{ left: `${st.x}%`, top: `${st.y}%`, animationDelay: `${st.delay}ms`, zIndex: 960 }}
          >
            ✦
          </span>
        ))}

        {/* ==================== 3F CONSERVATORY & POND GARDEN ==================== */}
        <button
          type="button"
          data-garden-pond="true"
          onClick={onPondTap}
          aria-label={isSwimming ? "Splash with duck in pond" : "Send duck swimming in the pond"}
          className={`absolute cursor-pointer rounded-[50%] outline-none ${decorateMode ? "pointer-events-none" : ""}`}
          style={{
            left: `${GARDEN_HOTSPOTS.pond.left}%`,
            top: `${GARDEN_HOTSPOTS.pond.top}%`,
            width: `${GARDEN_HOTSPOTS.pond.width}%`,
            height: `${GARDEN_HOTSPOTS.pond.height}%`,
            zIndex: 335,
          }}
        >
          {!discovered.pond && !decorateMode ? <AmbientGlint x={46} y={48} delayMs={900} /> : null}
        </button>

        {/* Expanding water ripple rings around swimming duck */}
        {isSwimming ? (
          <>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute h-[3.8%] w-[14.5%] rounded-[50%] border-2 border-white/85 animate-[mw-water-ripple_1.9s_ease-out_infinite]"
              style={{
                left: `${POND_CENTER.x}%`,
                top: `${POND_CENTER.y + 0.15}%`,
                transform: "translate(-50%, -50%)",
                animationFillMode: "both",
                opacity: 0,
                zIndex: 350,
              }}
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute h-[3.8%] w-[14.5%] rounded-[50%] border-2 border-[#C8F3F8]/85 animate-[mw-water-ripple_1.9s_ease-out_infinite]"
              style={{
                left: `${POND_CENTER.x}%`,
                top: `${POND_CENTER.y + 0.15}%`,
                transform: "translate(-50%, -50%)",
                animationDelay: "950ms",
                animationFillMode: "both",
                opacity: 0,
                zIndex: 350,
              }}
            />
          </>
        ) : null}

        {/* Pond water splash droplets */}
        {splashes.map((sp) => (
          <span
            key={sp.id}
            aria-hidden="true"
            className="pointer-events-none absolute aspect-square w-[1.25%] rounded-[2px] border border-white/70 bg-[#9AE5F3] animate-[mw-splash-drop_.7s_ease-out_forwards]"
            style={{
              left: `${sp.x}%`,
              top: `${sp.y}%`,
              zIndex: 960,
              ["--dx" as string]: `${sp.dx}px`,
            }}
          />
        ))}

        <button
          type="button"
          onClick={() => {
            playRustle();
            spawnLeavesAt(36, 25);
            sayLocal("Fresh conservatory breeze & green vines 🌿");
            if (isEgg || hatching) return;
            if (duckRoomRef.current !== "garden") {
              requestMovePet("garden", {
                kind: "walk",
                point: GARDEN_POIS.gardenLeftWindow,
                arriveActivity: "gazing",
                arriveFacing: "left",
              });
            } else {
              commandWalk(GARDEN_POIS.gardenLeftWindow, { room: "garden", speed: WALK_SPEED + 2, onArrive: "gazing", arriveFacing: "left" }, true);
            }
          }}
          aria-label="Feel conservatory breeze"
          className={`absolute cursor-pointer outline-none ${decorateMode ? "pointer-events-none" : ""}`}
          style={{
            left: `${GARDEN_HOTSPOTS.leftWindows.left}%`,
            top: `${GARDEN_HOTSPOTS.leftWindows.top}%`,
            width: `${GARDEN_HOTSPOTS.leftWindows.width}%`,
            height: `${GARDEN_HOTSPOTS.leftWindows.height}%`,
            zIndex: 200,
          }}
        />
        <button
          type="button"
          onClick={() => {
            playSunbeam();
            spawnSunMotes(64, 26);
            sayLocal("Warm sunlit garden morning! ☀️🌿");
            if (isEgg || hatching) return;
            if (duckRoomRef.current !== "garden") {
              requestMovePet("garden", {
                kind: "walk",
                point: GARDEN_POIS.gardenRightWindow,
                arriveActivity: "basking",
                arriveFacing: "right",
              });
            } else {
              commandWalk(GARDEN_POIS.gardenRightWindow, { room: "garden", speed: WALK_SPEED + 2, onArrive: "basking", arriveFacing: "right" }, true);
            }
          }}
          aria-label="Bask in conservatory sunlight"
          className={`absolute cursor-pointer outline-none ${decorateMode ? "pointer-events-none" : ""}`}
          style={{
            left: `${GARDEN_HOTSPOTS.rightWindows.left}%`,
            top: `${GARDEN_HOTSPOTS.rightWindows.top}%`,
            width: `${GARDEN_HOTSPOTS.rightWindows.width}%`,
            height: `${GARDEN_HOTSPOTS.rightWindows.height}%`,
            zIndex: 200,
          }}
        />

        {/* ==================== ALL PLACED FURNITURE & DECOR (UNIFIED DEPTH SORT) ==================== */}
        {allFurniture.map(({ item, room: fRoom, slotId, kind }) => {
          const anchor = decorItemAnchor(fRoom, slotId, item.itemKey);
          const zIndex =
            kind === "rug"
              ? 420 // strictly below 2F portals (535) AND below 2F duck (min y=53.42 -> z=534)
              : kind === "wall"
                ? depthZ(anchor.bottom) - 20
                : kind === "pond"
                  ? 354 // right below swimming duck (z=358) & above pond ripples (z=350)
                  : depthZ(anchor.bottom);
          return (
            <DecorItemView
              key={`${fRoom}:${slotId}:${item.id}`}
              item={item}
              room={fRoom}
              slotId={slotId}
              slotKind={kind}
              zIndex={zIndex}
              jiggleKey={jiggleKeys[`decor-${item.id}`] ?? 0}
              toggles={decorToggles}
              decorateMode={decorateMode}
              onTap={onDecorTap}
            />
          );
        })}

        {/* ==================== LIVE DECORATE SLOT BADGES (ALL 16 ACROSS 3 FLOORS!) ==================== */}
        {decorateMode ? (
          <>
            {(["garden", "loft", "living"] as const).flatMap((floorId) =>
              slotsForRoom(floorId)
                .filter((slot) => slot.kind !== "shelf")
                .map((slot) => {
                  const pt = slotCenterPct(floorId, slot.id);
                  const occupied = placedSlotMaps[floorId].get(slot.id);
                  return (
                    <button
                      key={`${slot.room}:${slot.id}`}
                      type="button"
                      data-decor-slot-badge={`${slot.room}:${slot.id}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        playTap();
                        onSelectSlot(slot);
                      }}
                      aria-label={`${occupied ? `Change ${occupied.name} in` : "Place decor on"} ${ROOMS[floorId].label} ${slot.label}`}
                      title={occupied ? `${slot.label}: ${occupied.name}` : `Empty: ${slot.label}`}
                      className={`absolute grid h-[36px] w-[36px] min-h-[36px] min-w-[36px] cursor-pointer place-items-center rounded-[10px] border-2 border-dashed transition-transform active:scale-95 ${
                        occupied
                          ? "border-terracotta bg-cream/40 text-ink"
                          : "border-ink bg-cream/92 text-ink animate-[mw-slot-pulse_1.7s_ease-in-out_infinite]"
                      }`}
                      style={{
                        left: `${pt.x}%`,
                        top: `${pt.y}%`,
                        transform: "translate(-50%, -50%)",
                        zIndex: 1100,
                      }}
                    >
                      {occupied ? (
                        <span className="absolute -top-2 -right-2 grid h-5 w-5 place-items-center rounded-full border-[1.5px] border-ink bg-butter font-pixel text-[10px] leading-none font-black text-ink shadow-[0_1px_0_var(--color-ink)]">
                          ✎
                        </span>
                      ) : (
                        <span className="font-pixel text-[14px] leading-none font-black">+</span>
                      )}
                    </button>
                  );
                }),
            )}
            {/* Mini-shelf strip centered over the 1F shelf so all 4 shelf badges are 32×32px with zero overlap */}
            <div
              data-shelf-badge-strip="true"
              className="absolute flex items-center gap-[6px] rounded-[12px] border-[1.5px] border-ink/80 bg-[#FFFDF5]/92 px-1.5 py-1 shadow-[0_2px_0_rgba(74,63,53,0.22)]"
              style={{
                left: "44.2%",
                top: "69.5%",
                transform: "translate(-50%, -50%)",
                zIndex: 1110,
              }}
            >
              {slotsForRoom("living")
                .filter((slot) => slot.kind === "shelf")
                .map((slot, shelfIdx) => {
                  const occupied = placedSlotMaps.living.get(slot.id);
                  return (
                    <button
                      key={`${slot.room}:${slot.id}`}
                      type="button"
                      data-decor-slot-badge={`${slot.room}:${slot.id}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        playTap();
                        onSelectSlot(slot);
                      }}
                      aria-label={`${occupied ? `Change ${occupied.name} in` : "Place decor on"} ${ROOMS.living.label} ${slot.label}`}
                      title={occupied ? `${slot.label}: ${occupied.name}` : `Empty: ${slot.label}`}
                      className={`relative grid h-[32px] w-[32px] min-h-[32px] min-w-[32px] cursor-pointer place-items-center rounded-[8px] border-2 border-dashed transition-transform active:scale-95 ${
                        occupied
                          ? "border-terracotta bg-butter/85 text-ink"
                          : "border-ink bg-cream text-ink hover:bg-[#FFF5D6]"
                      }`}
                    >
                      <span className="font-pixel text-[11px] leading-none font-black">
                        {occupied ? "✎" : "+"}
                      </span>
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute right-[2px] bottom-[1px] font-pixel text-[6.5px] leading-none text-ink/55"
                      >
                        {shelfIdx + 1}
                      </span>
                    </button>
                  );
                })}
            </div>
          </>
        ) : null}

        {/* Tap ripple rings */}
        {ripples.map((r) => (
          <span
            key={r.id}
            aria-hidden="true"
            className="pointer-events-none absolute h-[2.4%] w-[8.5%] rounded-[50%] border-2 border-yolk bg-butter/30 animate-[mw-ripple_.7s_ease-out_forwards]"
            style={{ left: `${r.x}%`, top: `${r.y}%`, zIndex: Math.max(200, depthZ(r.y) - 5) }}
          />
        ))}

        {/* Sparkle arrival puff */}
        {arrivalPuffs.map((p) => (
          <span
            key={p.id}
            aria-hidden="true"
            className="pointer-events-none absolute flex aspect-square w-[10%] items-center justify-center rounded-full border-2 border-yolk bg-[#FFF9E6]/65 text-[15px] text-yolk animate-[mw-arrival-puff_.65s_ease-out_forwards] [text-shadow:0_0_4px_#fff]"
            style={{ left: `${p.x}%`, top: `${p.y}%`, zIndex: 980 }}
          >
            ✦
          </span>
        ))}

        {/* Room hearts */}
        {roomHearts.map((h) => (
          <span
            key={h.id}
            aria-hidden="true"
            className="pointer-events-none absolute animate-[mw-heart_1.1s_ease-out_forwards] text-[clamp(12px,3.4vw,15px)] text-terracotta"
            style={{ left: `${h.x}%`, top: `${h.y}%`, zIndex: 965, ["--drift" as string]: `${h.drift}px` }}
          >
            <PixelHeart />
          </span>
        ))}

        {/* Falling leaves */}
        {leaves.map((l) => (
          <span
            key={l.id}
            aria-hidden="true"
            className="pointer-events-none absolute h-[1.1%] w-[2.4%] rounded-[2px] border border-ink/40 animate-[mw-leaf_1.35s_ease-in-out_forwards]"
            style={{
              left: `${l.x}%`,
              top: `${l.y}%`,
              backgroundColor: l.color,
              animationDelay: `${l.delay}ms`,
              zIndex: 955,
              ["--dx" as string]: `${l.dx}px`,
            }}
          />
        ))}

        {/* Steam wisps */}
        {steams.map((s) => (
          <span
            key={s.id}
            aria-hidden="true"
            className="pointer-events-none absolute h-[0.95%] w-[1.2%] rounded-full bg-cream/90 animate-[mw-steam_1.05s_ease-out_forwards]"
            style={{
              left: `${s.x}%`,
              top: `${s.y}%`,
              animationDelay: `${s.delay}ms`,
              zIndex: 958,
              ["--dx" as string]: `${s.dx}px`,
            }}
          />
        ))}

        {/* Sunlit dust motes */}
        {sunMotes.map((m) => (
          <span
            key={m.id}
            aria-hidden="true"
            className="pointer-events-none absolute aspect-square w-[1.0%] rounded-[1px] bg-[#FFF5B2] animate-[mw-mote_2s_ease-out_forwards] shadow-[0_0_4px_#FFE878]"
            style={{
              left: `${m.x}%`,
              top: `${m.y}%`,
              animationDelay: `${m.delay}ms`,
              zIndex: 950,
              ["--dx" as string]: `${m.dx}px`,
              ["--dy" as string]: `${m.dy}px`,
            }}
          />
        ))}

        {/* Footstep dust puffs */}
        {dust.map((d) => (
          <span
            key={d.id}
            aria-hidden="true"
            className="pointer-events-none absolute h-[0.8%] w-[1.8%] rounded-[2px] bg-[#E8D5B5] animate-[mw-dust_.5s_ease-out_forwards]"
            style={{
              left: `${d.x}%`,
              top: `${d.y}%`,
              zIndex: Math.max(10, depthZ(d.y) - 2),
              ["--dx" as string]: `${d.dx}px`,
            }}
          />
        ))}

        {/* Zoomies sparkle trail */}
        {zoomSparkles.map((s) => (
          <span
            key={s.id}
            aria-hidden="true"
            className="pointer-events-none absolute text-[11px] text-yolk animate-[mw-zoom-sparkle_.5s_ease-out_forwards] [text-shadow:0_0_2px_#fff]"
            style={{ left: `${s.x}%`, top: `${s.y}%`, zIndex: Math.max(10, depthZ(s.y) - 2) }}
          >
            ✦
          </span>
        ))}

        {/* Flying pixel kibble crumbs */}
        {crumbs.map((c) => (
          <span
            key={c.id}
            aria-hidden="true"
            className="pointer-events-none absolute aspect-square w-[0.95%] rounded-[1px] border border-ink/35 animate-[mw-crumb_.62s_ease-out_forwards]"
            style={{
              left: `${c.x}%`,
              top: `${c.y}%`,
              backgroundColor: c.color,
              zIndex: 960,
              ["--dx" as string]: `${c.dx}px`,
            }}
          />
        ))}

        {/* ==================== ONE LIVING DUCK / EGG (WALKS & CLIMBS ACROSS ALL 3 FLOORS!) ==================== */}
        <div
          ref={duckOuterRef}
          data-duck-root="true"
          data-duck-room={effectiveDuckRoom}
          data-duck-climbing={isClimbing ? "true" : "false"}
          className="pointer-events-none absolute aspect-square transition-opacity duration-200"
          style={{ ...anchorStyle(initialDuck), zIndex: duckZ }}
        >
          {!isNapping && !isSwimming ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute bottom-[1%] left-1/2 h-[9%] w-[52%] rounded-[50%] bg-ink/15 transition-transform duration-150"
              style={{ transform: `translateX(-50%) scale(${isWalking || isZooming || isClimbing ? 0.9 : 1})` }}
            />
          ) : null}

          <span
            key={`hop-${hopKey}-${hatching ? "h" : "n"}`}
            className={`pointer-events-none absolute inset-0 block origin-bottom ${duckMotionClass}`}
            style={
              isNapping
                ? reducedMotion
                  ? { transform: "translateY(15%) scale(0.92, 0.80)", clipPath: "inset(0 0 22% 0)" }
                  : { clipPath: "inset(0 0 22% 0)" }
                : isSwimming
                  ? { clipPath: "inset(0 0 22% 0)" }
                  : undefined
            }
          >
            <span
              className={`absolute inset-0 block ${
                couple.isRadiant && !isEgg ? "animate-[mw-glow_2.4s_ease-in-out_infinite]" : ""
              }`}
              style={{ transform: flipStyle }}
            >
              <img
                src={duckSprite(stage, pose, hatching)}
                alt=""
                draggable={false}
                onContextMenu={(e) => e.preventDefault()}
                className={`mw-no-callout pixelated absolute inset-0 h-full w-full select-none ${
                  sleepy && petMood === "hibernating" ? "saturate-[.75]" : ""
                }`}
                style={{ WebkitTouchCallout: "none" }}
              />
              {sleepEyes && !happy ? <SleepEyelids spec={sleepEyes} /> : null}
              {!isEgg && !hatching
                ? hats.map(({ item, kind }) => {
                    const style = kind ? hatStyle(stage, pose, kind) : null;
                    if (!style) return null;
                    return (
                      <img
                        key={item.id}
                        src={item.assetPath}
                        alt=""
                        draggable={false}
                        onContextMenu={(e) => e.preventDefault()}
                        className="mw-no-callout pixelated absolute aspect-square select-none"
                        style={{ ...style, WebkitTouchCallout: "none" }}
                      />
                    );
                  })
                : null}
            </span>
          </span>

          {/* Tight body-only hit button */}
          <button
            type="button"
            data-duck-hitbox="true"
            tabIndex={decorateMode ? -1 : 0}
            onPointerDown={onDuckPointerDown}
            onPointerMove={onDuckPointerMove}
            onPointerUp={onDuckPointerUp}
            onPointerCancel={onDuckPointerCancel}
            onClick={onDuckClick}
            aria-label={isEgg ? "Tap or rub the egg" : `Pet, rub, or double-tap ${petName}`}
            className={`absolute cursor-pointer touch-none outline-none focus-visible:rounded-full focus-visible:ring-2 focus-visible:ring-yolk ${
              decorateMode ? "pointer-events-none" : "pointer-events-auto"
            }`}
            style={{
              left: `${hitboxLeftPct}%`,
              top: `${hitbox.top}%`,
              width: `${hitbox.width}%`,
              height: `${hitbox.height}%`,
            }}
          />

          {couple.isRadiant && !isEgg ? <RadiantSparkles /> : null}
          {sleepy ? (
            <Zzz
              leftPct={motionUi.facing === "right" ? 100 - duckHead.x : duckHead.x}
              topPct={Math.max(0, duckHead.y - (isNapping ? 10 : 18))}
            />
          ) : null}

          {embers.map((em) => (
            <span
              key={em.id}
              aria-hidden="true"
              className="pointer-events-none absolute top-[22%] h-[10px] w-[10px] rounded-[2px] bg-[#FF9E5A] animate-[mw-ember_.85s_ease-out_forwards] shadow-[0_0_4px_#FFD27A]"
              style={{ left: `${em.x}%`, ["--dx" as string]: `${em.dx}px` }}
            />
          ))}

          {hearts.map((h) => (
            <span
              key={h.id}
              aria-hidden="true"
              className="pointer-events-none absolute animate-[mw-heart_1.1s_ease-out_forwards] text-[clamp(12px,3.6vw,16px)] text-terracotta"
              style={{ left: `${h.x}%`, top: `${h.y}%`, ["--drift" as string]: `${h.drift}px` }}
            >
              <PixelHeart />
            </span>
          ))}

          {pops.map((p, i) => (
            <span
              key={p.id}
              aria-hidden="true"
              className={`pointer-events-none absolute left-1/2 animate-[mw-float-up_1.4s_ease-out_forwards] font-pixel text-[12px] whitespace-nowrap [text-shadow:1px_1px_0_#FFF9E6,-1px_-1px_0_#FFF9E6,1px_-1px_0_#FFF9E6,-1px_1px_0_#FFF9E6] ${
                p.tone === "star" ? "text-[#C99A1E]" : p.tone === "level" ? "text-sage-deep" : "text-[#D97830]"
              }`}
              style={{ top: `${2 - i * 12}%`, animationDelay: `${i * 150}ms` }}
            >
              {p.text}
            </span>
          ))}
        </div>
      </div>

      {/* Top-level Diegetic Duck EXP Plate (zIndex 1035 — never occluded behind foreground furniture!) */}
      {showExpPlate ? (
        <button
          ref={expPlateRef}
          type="button"
          data-duck-exp-plate="true"
          onPointerDown={(e) => {
            e.stopPropagation();
            if (expPlateResetTimerRef.current) {
              clearTimeout(expPlateResetTimerRef.current);
              expPlateResetTimerRef.current = null;
            }
            expPlatePointerDownRef.current = true;
          }}
          onPointerCancel={(e) => {
            e.stopPropagation();
            if (expPlateResetTimerRef.current) {
              clearTimeout(expPlateResetTimerRef.current);
              expPlateResetTimerRef.current = null;
            }
            expPlatePointerDownRef.current = false;
          }}
          onPointerUp={(e) => {
            e.stopPropagation();
            if (expPlateResetTimerRef.current) clearTimeout(expPlateResetTimerRef.current);
            expPlateResetTimerRef.current = setTimeout(() => {
              expPlatePointerDownRef.current = false;
              expPlateResetTimerRef.current = null;
            }, 500);
          }}
          onClick={(e) => {
            e.stopPropagation();
            if (expPlateResetTimerRef.current) {
              clearTimeout(expPlateResetTimerRef.current);
              expPlateResetTimerRef.current = null;
            }
            const hadPointerDown = expPlatePointerDownRef.current;
            expPlatePointerDownRef.current = false;
            const pointerType =
              "pointerType" in e.nativeEvent ? (e.nativeEvent as PointerEvent).pointerType : "";
            const isPointerClick = e.detail > 0 || Boolean(pointerType);
            if (isPointerClick && !hadPointerDown) return;
            setBowlMenuOpen(false);
            playTap();
            onOpenSheet("pet");
          }}
          aria-label={`${petName}, level ${couple.petLevel}, ${couple.petExp} of ${couple.expForNextLevel} EXP. Open pet status.`}
          className="pointer-events-auto absolute flex min-h-[24px] cursor-pointer items-start justify-center pt-[2px] outline-none select-none focus-visible:rounded-[8px] focus-visible:ring-2 focus-visible:ring-yolk"
          style={{ left: "10px", top: "10px", zIndex: 1035 }}
        >
          <span
            key={`exp-${expPulseKey}`}
            className={`inline-flex items-center gap-[4px] rounded-[7px] border-[1.5px] border-ink bg-[#FFFDF5]/95 px-[5px] py-[2px] shadow-[0_1.5px_0_var(--color-ink)] ${
              expPulseKey > 0 ? "animate-[mw-exp-shimmer_.9s_ease-out] motion-reduce:animate-none" : ""
            }`}
          >
            <span className="text-[7.5px] leading-none font-black whitespace-nowrap text-ink tabular-nums">
              {couple.isRadiant ? "👑" : ""}Lv.{couple.petLevel}
            </span>
            <span
              role="progressbar"
              aria-label="EXP"
              aria-valuemin={0}
              aria-valuemax={couple.expForNextLevel}
              aria-valuenow={couple.petExp}
              className="relative h-[6px] w-[42px] overflow-hidden rounded-[3px] border border-ink bg-[#E8EEDB]"
            >
              <span
                className="block h-full bg-[linear-gradient(90deg,#8BB985,#F4C95D)] transition-[width] duration-500 ease-[cubic-bezier(.22,1,.36,1)] motion-reduce:transition-none"
                style={{ width: `${expPct}%` }}
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-[repeating-linear-gradient(90deg,transparent_0_6px,rgba(74,63,53,.14)_6px_7px)]"
              />
            </span>
          </span>
        </button>
      ) : null}

      {/* Diegetic bowl feed menu (anchored cleanly above the 1F bowl, horizontally clamped inside viewport) */}
      {bowlMenuOpen && !isEgg && !decorateMode ? (
        <div
          ref={bowlMenuRef}
          role="group"
          aria-label="Feed your duck"
          data-bowl-menu="true"
          className="absolute w-[min(204px,58%)] animate-[mw-pop-in_.18s_ease-out]"
          style={{
            left: `${bowlMenuPos.leftPx}px`,
            bottom: `${bowlMenuPos.bottomPx}px`,
            zIndex: 1080,
          }}
        >
          <div className="relative flex flex-col gap-1.5 rounded-[12px] border-2 border-ink bg-[#FFFDF5] p-2 shadow-[0_3px_0_var(--color-ink)]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-pixel text-[9px] text-ink/65 uppercase">Feed</span>
              <button
                type="button"
                aria-label="Close feed menu"
                onClick={() => setBowlMenuOpen(false)}
                className="grid h-8 w-8 min-h-[32px] min-w-[32px] place-items-center rounded-[7px] border-[1.5px] border-ink bg-sage-mist text-[12px] font-black leading-none text-ink active:translate-y-[1px]"
              >
                ✕
              </button>
            </div>
            <p
              data-bowl-menu-care="true"
              className="truncate rounded-[7px] border border-ink/25 bg-[#F4F7EF] px-2 py-1 text-[9.5px] leading-tight font-bold text-[#6B5D4F]"
            >
              You: {mineFed ? "Fed 🌾" : "Hungry ○"} · {otherFirstName}: {otherFed ? "Fed 🌾" : "Waiting ○"}
            </p>
            <button
              type="button"
              onClick={() => {
                setBowlMenuOpen(false);
                playTap();
                onAction("checkin");
              }}
              className="flex min-h-[32px] items-center gap-1.5 rounded-[8px] border-[1.5px] border-ink bg-butter px-2.5 py-1.5 text-[11px] font-extrabold whitespace-nowrap text-ink transition active:translate-y-[1px]"
            >
              <span aria-hidden="true">☀️</span> Check-in
            </button>
            <button
              type="button"
              onClick={() => {
                setBowlMenuOpen(false);
                playTap();
                onAction("photo");
              }}
              className="flex min-h-[32px] items-center gap-1.5 rounded-[8px] border-[1.5px] border-ink bg-cream px-2.5 py-1.5 text-[11px] font-extrabold whitespace-nowrap text-ink transition hover:bg-[#FFF5D6] active:translate-y-[1px]"
            >
              <span aria-hidden="true">📸</span> Photo
            </button>
            <button
              type="button"
              onClick={() => {
                setBowlMenuOpen(false);
                playTap();
                onAction("moment");
              }}
              className="flex min-h-[32px] items-center gap-1.5 rounded-[8px] border-[1.5px] border-ink bg-cream px-2.5 py-1.5 text-[11px] font-extrabold whitespace-nowrap text-ink transition hover:bg-[#FFF5D6] active:translate-y-[1px]"
            >
              <span aria-hidden="true">🎬</span> Moment
            </button>
            <span
              aria-hidden="true"
              className="absolute -bottom-[6px] h-2.5 w-2.5 -translate-x-1/2 rotate-45 border-r-2 border-b-2 border-ink bg-[#FFFDF5]"
              style={{ left: `${bowlMenuPos.tailLeftPx}px` }}
            />
          </div>
        </div>
      ) : null}

      {/* Floating duck speech bubble (follows duck across 1F, 2F, 3F & stairs, avoids all 1F badges!) */}
      {!decorateMode ? (
        <div
          ref={bubbleRef}
          key={bubbleKey}
          aria-live="polite"
          data-duck-bubble="true"
          className={`absolute z-[1040] max-w-[min(210px,56%)] animate-[mw-fade-in_.2s_ease-out] ${
            bubbleCta ? "pointer-events-auto" : "pointer-events-none"
          }`}
          style={{ left: "10px", top: "10px" }}
        >
          <div className="relative flex flex-col items-center gap-1 rounded-[9px] border-[1.5px] border-ink bg-[#FFFDF5]/95 px-2 py-[3px] text-center text-[9.5px] leading-tight font-bold text-ink shadow-[0_2px_0_rgba(74,63,53,0.2)]">
            <span className="line-clamp-2 break-words">{bubbleText}</span>
            {bubbleCta === "shop" ? (
              <button
                type="button"
                onClick={() => {
                  setTransientVisible(false);
                  playTap();
                  onOpenSheet("shop");
                }}
                className="rounded-full border-[1.5px] border-ink bg-butter px-2.5 py-0.5 text-[10px] font-extrabold text-ink shadow-[0_1px_0_var(--color-ink)] active:translate-y-[1px]"
              >
                Shop &amp; Wardrobe 🛍️
              </button>
            ) : bubbleCta === "decorate" ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setTransientVisible(false);
                    playTap();
                    onToggleDecorate(true);
                  }}
                  className="rounded-full border-[1.5px] border-ink bg-butter px-2.5 py-0.5 text-[10px] font-extrabold text-ink shadow-[0_1px_0_var(--color-ink)] active:translate-y-[1px]"
                >
                  Decorate 🪄
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTransientVisible(false);
                    playTap();
                    onOpenSheet("shop");
                  }}
                  className="rounded-full border-[1.5px] border-ink bg-cream px-2 py-0.5 text-[10px] font-extrabold text-ink shadow-[0_1px_0_var(--color-ink)] active:translate-y-[1px]"
                >
                  Shop 🛍️
                </button>
              </div>
            ) : bubbleCta === "journey" ? (
              <button
                type="button"
                onClick={() => {
                  setTransientVisible(false);
                  playTap();
                  onOpenSheet("journey");
                }}
                className="rounded-full border-[1.5px] border-ink bg-sage px-2.5 py-0.5 text-[10px] font-extrabold text-ink shadow-[0_1px_0_var(--color-ink)] active:translate-y-[1px]"
              >
                Journey &amp; Settings 🗺️
              </button>
            ) : null}
            <span
              ref={bubbleTailRef}
              aria-hidden="true"
              className="absolute -bottom-[5px] left-1/2 h-2 w-2 -translate-x-1/2 rotate-45 border-solid border-ink bg-[#FFFDF5]"
              style={{ borderTopWidth: "0px", borderLeftWidth: "0px", borderRightWidth: "1.5px", borderBottomWidth: "1.5px" }}
            />
          </div>
        </div>
      ) : null}

      {activeConfettiKey > 0 ? (
        <div
          className="pointer-events-none absolute inset-x-0 z-[1060]"
          style={{
            top: `${cottageYToWrapperPct(FLOOR_BANDS[effectiveDuckRoom].yMin)}%`,
            height: `${cottageYToWrapperPct(FLOOR_BANDS[effectiveDuckRoom].yMax) - cottageYToWrapperPct(FLOOR_BANDS[effectiveDuckRoom].yMin)}%`,
          }}
        >
          <ConfettiBurst key={activeConfettiKey} originY="45%" />
        </div>
      ) : null}

      {couple.unseenEvolution && stage !== "egg" && !hatching ? (
        <EvolutionOverlay room={room} onSeen={onEvolutionSeen} />
      ) : null}
    </div>
  );
}

/** Gentle organic glint sparkle on undiscovered interactive objects (fades once tapped). */
function AmbientGlint({ x, y, delayMs }: { x: number; y: number; delayMs: number }) {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute animate-[mw-ambient-glint_4.4s_ease-in-out_infinite] text-[12px] text-yolk [text-shadow:0_0_2px_#fff,0_1px_0_#4a3f35]"
      style={{
        left: `${x}%`,
        top: `${y}%`,
        transform: "translate(-50%, -50%)",
        animationDelay: `${delayMs}ms`,
        zIndex: 26,
      }}
    >
      ✦
    </span>
  );
}

function SleepEyelids({ spec }: { spec: NonNullable<ReturnType<typeof duckSleepEyelids>> }) {
  const pct = (v: number) => `${(v / 256) * 100}%`;
  const renderEye = (eye: { cx: number; cy: number; rx: number; ry: number }, key: string) => (
    <g key={key}>
      <ellipse cx={eye.cx} cy={eye.cy} rx={eye.rx + 1.5} ry={eye.ry + 1.5} fill={spec.featherColor} />
      <rect x={eye.cx - eye.rx} y={eye.cy} width={eye.rx * 2} height={2.8} rx={1.2} fill="#4A3F35" />
    </g>
  );
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 256 256"
      shapeRendering="crispEdges"
      className="pointer-events-none absolute inset-0 h-full w-full"
      style={{ width: pct(256), height: pct(256) }}
    >
      {renderEye(spec.leftEye, "l")}
      {renderEye(spec.rightEye, "r")}
      <ellipse cx={spec.rightEye.cx + 12} cy={spec.rightEye.cy + 11} rx={7} ry={4} fill="#F29E8B" opacity={0.45} />
    </svg>
  );
}

function PixelHeart() {
  return (
    <svg viewBox="0 0 7 6" width="1em" height="1em" shapeRendering="crispEdges" aria-hidden="true">
      <path d="M1 0h2v1h1V0h2v1h1v2H6v1H5v1H4v1H3V5H2V4H1V3H0V1h1z" fill="#E67E5A" />
      <path d="M1 1h1v1H1z" fill="#FFF9E6" />
    </svg>
  );
}

function PixelEnvelope() {
  return (
    <svg viewBox="0 0 11 8" width="16" height="12" shapeRendering="crispEdges" aria-hidden="true">
      <rect x="0" y="0" width="11" height="8" fill="#FFF9E6" stroke="#4A3F35" strokeWidth="1" />
      <path d="M1 1 L5.5 4.5 L10 1" fill="none" stroke="#4A3F35" strokeWidth="1" />
      <rect x="4" y="3" width="3" height="2" fill="#E67E5A" />
    </svg>
  );
}

function RadiantSparkles() {
  const spots = [
    { x: 8, y: 30, d: 0 },
    { x: 88, y: 22, d: 400 },
    { x: 18, y: 66, d: 800 },
    { x: 82, y: 58, d: 1200 },
    { x: 50, y: 2, d: 1600 },
  ];
  return (
    <span aria-hidden="true" className="pointer-events-none absolute inset-0">
      {spots.map((s, i) => (
        <span
          key={i}
          className="absolute animate-[mw-sparkle_2s_ease-in-out_infinite] text-[12px] text-yolk [text-shadow:0_0_2px_#fff]"
          style={{ left: `${s.x}%`, top: `${s.y}%`, animationDelay: `${s.d}ms` }}
        >
          ✦
        </span>
      ))}
    </span>
  );
}

function Zzz({ leftPct, topPct }: { leftPct: number; topPct: number }) {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute font-pixel text-[10px] text-[#6478A6] [text-shadow:1px_1px_0_#FFFDF5]"
      style={{ left: `${leftPct}%`, top: `${topPct}%`, transform: "translate(-50%, -50%)" }}
    >
      <span className="absolute animate-[mw-zzz_2.4s_ease-out_infinite]">z</span>
      <span className="absolute animate-[mw-zzz_2.4s_ease-out_infinite] [animation-delay:.8s]">z</span>
      <span className="absolute animate-[mw-zzz_2.4s_ease-out_infinite] [animation-delay:1.6s]">Z</span>
    </span>
  );
}

export function WarmEggCard({
  room,
  onWarmEgg,
}: {
  room: RoomStateResponse;
  onWarmEgg: (petName: string) => Promise<void>;
}) {
  const { couple, currentPartner, partners } = room;
  const warmed = couple.eggWarmedBy.length;
  const other = currentPartner.slug === "you" ? partners.partner : partners.you;
  const youWarmed = couple.eggWarmedBy.includes(currentPartner.slug);
  const partnerWarmed = couple.eggWarmedBy.includes(other.slug);
  const [name, setName] = useState(couple.petName ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await onWarmEgg(name.trim());
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-warm-egg-card="true"
      className="rounded-[16px] border-2 border-ink bg-[#FFF9E6]/95 px-3 py-2.5 shadow-[0_4px_0_var(--color-ink)] backdrop-blur-[2px]"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-pixel text-[11px] text-ink">Warm Egg ({warmed}/2)</span>
        <span className="flex items-center gap-1" aria-label={`${warmed} of 2 warmed`}>
          {[youWarmed, partnerWarmed].map((on, i) => (
            <span
              key={i}
              className={`grid h-5 w-5 place-items-center rounded-[5px] border-[1.5px] border-ink text-[11px] ${on ? "bg-yolk" : "bg-[#EFE8D2]"}`}
              title={i === 0 ? "You" : other.name}
            >
              {on ? "🔥" : "·"}
            </span>
          ))}
        </span>
      </div>
      <div className="mt-1.5 flex gap-1.5">
        <input
          className={`${inputClass} flex-1 py-1.5 text-[12px]`}
          placeholder="Name your duck (optional)"
          value={name}
          maxLength={24}
          onChange={(e) => setName(e.target.value)}
          aria-label="Pet name"
          disabled={busy || youWarmed}
        />
        <PixelButton tone="butter" className="shrink-0 px-2.5 py-1.5 text-[11px]" onClick={submit} disabled={busy || youWarmed}>
          {busy ? "…" : youWarmed ? "Warmed ✓" : "🔥 Warm"}
        </PixelButton>
      </div>
      {youWarmed && !partnerWarmed && other.joined ? (
        <p className="mt-1 text-[10px] font-bold text-sage-deep">Waiting for {other.name} to warm it too…</p>
      ) : null}
      {!other.joined ? (
        <p className="mt-1 text-[10px] font-bold text-ink/65">
          Share your invite link so {other.name} can help hatch!
        </p>
      ) : null}
      <ErrorNote message={error} />
    </div>
  );
}

function EvolutionOverlay({ room, onSeen }: { room: RoomStateResponse; onSeen: () => Promise<void> }) {
  const { couple } = room;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = couple.petName?.trim() || "Your duck";

  const accept = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSeen();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-ink/55 px-5 animate-[mw-fade-in_.25s_ease-out]">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="evo-title"
        className="relative w-full max-w-[360px] animate-[mw-pop-in_.45s_ease-out] overflow-hidden rounded-[22px] border-2 border-ink bg-cream px-5 pt-5 pb-4 text-center shadow-[0_5px_0_var(--color-ink)]"
      >
        <ConfettiBurst count={36} originY="35%" />
        <p className="font-pixel text-[11px] tracking-widest text-sage-deep uppercase">Evolution!</p>
        <h2 id="evo-title" className="mt-1 font-pixel text-[18px] leading-tight text-ink">
          {name} grew into a {STAGE_FULL_NAME[couple.petStage]}!
        </h2>
        <div className="relative mx-auto mt-3 aspect-square w-40 rounded-full bg-[radial-gradient(circle,#FFF3B8_0%,#F7E396_45%,transparent_70%)]">
          <RadiantSparkles />
          <img
            src={duckSprite(couple.petStage, "happy")}
            alt={STAGE_FULL_NAME[couple.petStage]}
            className="pixelated absolute inset-0 h-full w-full animate-[mw-hop_.8s_ease-out_3]"
          />
        </div>
        <p className="mt-2 text-[13px] font-bold text-ink/80">
          Lv. {couple.petLevel} · Raised together across two timezones 💛
        </p>
        <PixelButton tone="butter" className="mt-4 w-full py-2.5 font-pixel text-[14px]" onClick={accept} disabled={busy}>
          {busy ? "…" : "Awesome!"}
        </PixelButton>
        <ErrorNote message={error} />
      </div>
    </div>,
    document.body,
  );
}
