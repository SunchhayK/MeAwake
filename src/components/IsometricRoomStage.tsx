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
import { AVATAR_ASSET_PATH } from "@/db/catalog";
import type {
  ActionFeedback,
  AvatarKey,
  CityWeather,
  HiddenGiftSummaryDTO,
  LiveEmoteKind,
  LiveMemberPresence,
  MutationResponse,
  PetDTO,
  RoomItemDTO,
  RoomStateResponse,
  TreatType,
  VinylSongRecord,
} from "@/lib/api-types";
import { addDays } from "@/lib/game/time";
import { SPECIES_CATALOG, TREAT_META, companionStageForBowls, COMPANION_GROWN_FULL_BOWLS } from "@/lib/pets";
import {
  ROOMS,
  ROOM_IDS,
  effectivePlacement,
  slotsForRoom,
  wingForRoom,
  type RoomId,
  type RoomSlot,
  type WingId,
} from "@/lib/room-slots";
import type { ActionKind } from "./ActionModals";
import { apiRequest, errorMessage } from "./api-client";
import { DecorItemView, type DecorToggleState } from "./DecorItemView";
import {
  bowlAssetPath,
  computeQuestCounts,
  computeSpeechBubblePlacement,
  formatClock,
  formatTimeUntilCycleReset,
  isDaylightTime,
  isDuckNearBowl,
  type BoxRect,
  type SpeechBubbleObstacle,
} from "./diegetic-helpers";
import {
  CLIMB_SPEED,
  COURTYARD_POIS,
  GARDEN_HOTSPOTS,
  GARDEN_POIS,
  KITCHEN_POIS,
  LEFT_WINDOW_GLASS_CLIP,
  LOFT_HOTSPOTS,
  LOFT_POIS,
  NAP_MAX_MS,
  NAP_MIN_MS,
  OBSTACLES,
  OBSERVATORY_POIS,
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
  clampToRoomFloor,
  createInitialDuckState,
  floorForY,
  getActiveObstacles,
  isInStairAlcove,
  isPointInPolygon,
  planWalkTo,
  planZoomies,
  replanDuringClimb,
  roomHomePoint,
  stepDuckMovement,
  visualDistance,
  type DuckActivity,
  type DuckMotionState,
  type Facing,
  type ObstacleEllipse,
  type PoiId,
  type Point,
} from "./duck-ai";
import {
  advanceRoomTransfer,
  applyPetSeparation,
  choosePetRoomBehavior,
  defaultPetSpawnPoint,
  nextPairSceneDelayMs,
  pickPairScene,
  planRoomTransfer,
  retargetRoomTransfer,
  speciesProfile,
  steerTowardDraggedTreat,
  type RoomTransferPlan,
} from "./pet-ai";
import { PetActorView, type PetWearableInput } from "./PetActorView";
import { ConfettiBurst, ErrorNote, PixelButton, PixelImg, inputClass } from "./pixel-ui";
import {
  playBasketRustle,
  playChime,
  playChirp,
  playClick,
  playDoorStep,
  playEat,
  playEggWiggle,
  playFootstep,
  playGiftChime,
  playNap,
  playPetVoice,
  playPourKibble,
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
  ANNEX_IMAGE,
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
  duckSprite,
  petAnchorAt,
  petHeadCenterPct,
  shelfAnchorFor,
  slotCenterPct,
  type PetSpritePose,
} from "./sprite-layout";

export interface StagePop {
  id: number;
  text: string;
  tone: "exp" | "star" | "level";
}

export type HouseSheetKind =
  | "memories"
  | "shop"
  | "journey"
  | "quests"
  | "pet"
  | "adoption"
  | "pantry"
  | "gifts";

type SpeechCta =
  | { kind: "shop"; label: string }
  | { kind: "journey"; label: string }
  | { kind: "decorate"; label: string }
  | { kind: "memories"; label: string }
  | { kind: "pantry"; label: string }
  | { kind: "gifts"; label: string; room?: RoomId; hotspotKey?: string }
  | { kind: "adoption"; label: string }
  | { kind: "url"; label: string; href: string };

export type PetMoveIntent =
  | { kind: "home" }
  | {
      kind: "walk";
      point: Point;
      arriveActivity?: DuckActivity;
      arriveFacing?: Facing | null;
      targetPoi?: PoiId | null;
      treatPos?: Point;
      treatId?: string | null;
    }
  | { kind: "pond" }
  | { kind: "bed" }
  | { kind: "bowl"; openMenu?: boolean; munch?: boolean };

/** Builds a cross-floor walk intent that preserves the tossed pantry treat payload through arrival. */
export function buildTreatMoveIntent(
  landing: Point,
  treatId: string | null,
  fromX = 50,
): Extract<PetMoveIntent, { kind: "walk" }> {
  const treatPos: Point = { x: landing.x, y: landing.y - 0.8 };
  return {
    kind: "walk",
    point: treatPos,
    arriveActivity: "eating",
    arriveFacing: landing.x >= fromX ? "right" : "left",
    treatPos,
    treatId,
  };
}

function napSpeechLine(species: PetDTO["species"]): string {
  return species === "duck" ? "*soft sleepy quacks…* 💤" : "*cozy nap time…* 💤";
}

export interface FloorOrderEntry {
  id: RoomId;
  floor: string;
  name: string;
  icon: string;
  zStack: number;
}

/** Top-to-bottom West Wing (`cottage`) floor order. */
export const STACKED_FLOOR_ORDER: readonly FloorOrderEntry[] = [
  { id: "garden", floor: "3F", name: "Conservatory", icon: "🌿", zStack: 3 },
  { id: "loft", floor: "2F", name: "Attic Loft", icon: "📖", zStack: 2 },
  { id: "living", floor: "1F", name: "Living", icon: "🏠", zStack: 1 },
];

/** Top-to-bottom East Wing (`annex`) floor order. */
export const ANNEX_FLOOR_ORDER: readonly FloorOrderEntry[] = [
  { id: "observatory", floor: "3F", name: "Roof Deck", icon: "🔭", zStack: 3 },
  { id: "kitchen", floor: "2F", name: "Pantry", icon: "🧺", zStack: 2 },
  { id: "courtyard", floor: "1F", name: "Courtyard", icon: "🌻", zStack: 1 },
];

const ALL_WING_ROOMS: Readonly<Record<WingId, readonly RoomId[]>> = {
  cottage: ["garden", "loft", "living"],
  annex: ["observatory", "kitchen", "courtyard"],
};

const ANNEX_HOTSPOTS = {
  telescope: { left: 41.5, top: 21.5, width: 14.0, height: 11.5 },
  skybridge: { left: 22.0, top: 27.5, width: 11.0, height: 10.0 },
  kitchenCounter: { left: 37.5, top: 46.5, width: 17.5, height: 10.0 },
  kitchenDoor: { left: 26.5, top: 43.0, width: 11.5, height: 14.0 },
  kitchenWindow: { left: 61.0, top: 45.0, width: 12.0, height: 10.0 },
  mailbox: { left: 24.0, top: 76.0, width: 8.0, height: 9.0 },
  gate: { left: 30.0, top: 72.0, width: 10.0, height: 9.0 },
  doghouse: { left: 43.0, top: 72.0, width: 14.0, height: 9.5 },
  picnicLawn: { left: 44.0, top: 83.0, width: 16.0, height: 7.5 },
} as const;

const ADOPTION_BASKET_ANCHOR = { x: 56.5, bottom: 90.2, size: 11.2, padBottom: 0.08 };
const FEAST_TRAY_ANCHOR = { x: 52.0, bottom: 87.2, size: 11.8, padBottom: 0.08 };

/** Exact hotspot coordinates (% of 756x1344 wing art) for hidden gift sparkles across all 6 rooms. */
const GIFT_HOTSPOT_COORDS: Readonly<Record<string, Point>> = {
  // West Wing: 1F Living
  "living:leftwindow": { x: 32.0, y: 72.5 },
  "living:rightwindow": { x: 67.5, y: 72.5 },
  "living:calendar": { x: 56.0, y: 70.5 },
  "living:shelf": { x: 44.0, y: 70.0 },
  "living:bed": { x: 50.0, y: 77.2 },
  "living:plant": { x: 72.0, y: 80.5 },
  "living:bowl": { x: 26.8, y: 86.2 },
  "living:suitcase": { x: 29.4, y: 82.8 },
  "living:rug": { x: 49.8, y: 86.0 },
  // West Wing: 2F Loft
  "loft:desk": { x: 34.0, y: 54.0 },
  "loft:corkboard": { x: 43.5, y: 46.2 },
  "loft:trunk": { x: 55.2, y: 48.2 },
  "loft:map": { x: 57.0, y: 46.5 },
  "loft:skylight": { x: 32.0, y: 46.0 },
  "loft:window": { x: 67.0, y: 47.2 },
  "loft:rug": { x: 49.7, y: 60.0 },
  // West Wing: 3F Conservatory
  "garden:pond": { x: 55.0, y: 35.0 },
  "garden:leftwindows": { x: 35.0, y: 26.0 },
  "garden:rightwindows": { x: 64.5, y: 26.0 },
  "garden:deck": { x: 39.2, y: 37.8 },
  "garden:plants": { x: 36.0, y: 32.5 },
  // East Wing: 1F Courtyard
  "courtyard:mailbox": { x: 28.0, y: 80.0 },
  "courtyard:doghouse": { x: 50.0, y: 76.5 },
  "courtyard:gate": { x: 34.5, y: 76.5 },
  "courtyard:picnic": { x: 52.0, y: 86.5 },
  "courtyard:lawn": { x: 63.0, y: 84.5 },
  "courtyard:fence": { x: 66.0, y: 77.5 },
  // East Wing: 2F Pantry Kitchen
  "kitchen:counter": { x: 46.0, y: 51.2 },
  "kitchen:pantry": { x: 46.0, y: 51.2 },
  "kitchen:teapot": { x: 43.5, y: 49.8 },
  "kitchen:door": { x: 32.0, y: 49.5 },
  "kitchen:window": { x: 67.0, y: 50.5 },
  "kitchen:shelves": { x: 56.5, y: 47.2 },
  "kitchen:rug": { x: 52.0, y: 60.2 },
  // East Wing: 3F Observatory
  "observatory:telescope": { x: 48.0, y: 28.0 },
  "observatory:lantern": { x: 54.0, y: 29.8 },
  "observatory:skybridge": { x: 28.0, y: 33.0 },
  "observatory:railing": { x: 63.0, y: 29.5 },
  "observatory:mat": { x: 49.5, y: 34.6 },
};

function resolveGiftCoords(room: RoomId, hotspotKey: string): Point {
  const normalized = hotspotKey.toLowerCase().replace(/[^a-z0-9]/g, "");
  const exact = GIFT_HOTSPOT_COORDS[`${room}:${normalized}`];
  if (exact) return exact;
  // Fuzzy alias match for snake_case keys like left_window, dog_house, picnic_blanket
  for (const [k, pt] of Object.entries(GIFT_HOTSPOT_COORDS)) {
    const [r, key] = k.split(":");
    if (r === room && key && (normalized.includes(key) || key.includes(normalized))) {
      return pt;
    }
  }
  return roomHomePoint(room);
}

const PORTAL_EDGE_LABELS: Readonly<Record<RoomId, { targetRoom: RoomId; label: string; side: "left" | "right"; yPct: number }>> = {
  garden: { targetRoom: "observatory", label: "Roof Deck →", side: "right", yPct: 33.5 },
  loft: { targetRoom: "kitchen", label: "Kitchen →", side: "right", yPct: 55.5 },
  living: { targetRoom: "courtyard", label: "Yard →", side: "right", yPct: 79.0 },
  observatory: { targetRoom: "garden", label: "← Garden", side: "left", yPct: 33.5 },
  kitchen: { targetRoom: "loft", label: "← Loft", side: "left", yPct: 55.5 },
  courtyard: { targetRoom: "living", label: "← Living", side: "left", yPct: 79.0 },
};

const HOLD_POUR_MS = 550;
const SWIPE_MIN_X = 56;
const PAIR_SCENE_INTERVAL_MIN_MS = 45_000;
const EGG_STAY_TEXT = "The egg stays cozy in 1F Living until it hatches! 🥚";

const PET_LINES_BY_SPECIES: Readonly<Record<string, readonly string[]>> = {
  duck: ["Quack! 💛", "*happy waddle*", "Missed you both!", "*cozy chirp*", "More pats please!"],
  cat: ["Mrrp! 🐾", "*slow blink*", "*soft purr*", "Loaf mode engaged!"],
  bunny: ["*nose wiggle* 🐰", "*binky hop!*", "Got any sweet berries?", "*thump thump*"],
  frog: ["Ribbit! 🐸", "Checking the sky…", "*plop hop*", "Cozy damp vibes!"],
  corgi: ["Woof woof! 🐶", "*happy sploot*", "*tippy-taps!*", "Yard patrol reporting in!"],
};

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

function safeCalendarHeader(phase: string, daysLeft: number | null, tripDay: number): string {
  if (phase === "reunion") return "🎉";
  if (phase === "final_24h") return "<1d";
  if (phase === "evergreen" || daysLeft === null) return `D${tripDay}`;
  return `${daysLeft}d`;
}

function weatherEmoji(kind: CityWeather["kind"] | undefined, daylight: boolean): string {
  switch (kind) {
    case "clear":
      return daylight ? "☀️" : "🌙";
    case "partly_cloudy":
      return daylight ? "⛅" : "☁️";
    case "cloudy":
      return "☁️";
    case "rain":
      return "🌧️";
    case "storm":
      return "⛈️";
    case "snow":
      return "❄️";
    case "fog":
      return "🌫️";
    default:
      return daylight ? "☀️" : "🌙";
  }
}

function safeHttpsUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

function petLabel(pet: PetDTO): string {
  const trimmed = pet.name?.trim();
  if (trimmed) return trimmed;
  if (pet.species === "duck" && pet.stage === "egg") return "Egg";
  return SPECIES_CATALOG[pet.species].label;
}

/** Converts a pointer event on a zoomed 756x1344 wing plane into % coordinates. */
function pointerToWingPct(e: { clientX: number; clientY: number }, el: HTMLElement): Point {
  const rect = el.getBoundingClientRect();
  return {
    x: ((e.clientX - rect.left) / rect.width) * 100,
    y: ((e.clientY - rect.top) / rect.height) * 100,
  };
}

/** Maps a wing Y% (of 1344) into the outer clipped wrapper's vertical %. */
function wingYToWrapperPct(wingY: number): number {
  const planeHeightRatio = COTTAGE_ZOOM.widthPct * (1344 / 756); // 224
  const topTrim = (-COTTAGE_ZOOM.topOffsetPct / 100) * COTTAGE_ZOOM.containerAspectPct; // 5.538
  return (((wingY / 100) * planeHeightRatio - topTrim) / COTTAGE_ZOOM.containerAspectPct) * 100;
}

function depthZ(y: number): number {
  return Math.round(y * 10);
}

function hitTestWingFloor(p: Point, wing: WingId): RoomId | null {
  const rooms = ALL_WING_ROOMS[wing];
  for (const floorId of rooms) {
    if (isPointInPolygon(p, ROOM_FLOORS[floorId])) return floorId;
  }
  if (wing === "cottage") {
    if (p.y >= 76.5 && p.y <= 93.0) return "living";
    if (p.y >= 52.0 && p.y <= 67.2) return "loft";
    if (p.y >= 29.0 && p.y <= 45.0) return "garden";
  } else {
    if (p.y >= 77.5 && p.y <= 93.0) return "courtyard";
    if (p.y >= 52.0 && p.y <= 67.5) return "kitchen";
    if (p.y >= 28.5 && p.y <= 40.5) return "observatory";
  }
  return null;
}

function nearestWingFloorForY(y: number, wing: WingId): RoomId {
  const rooms = ALL_WING_ROOMS[wing];
  let best: RoomId = rooms[rooms.length - 1]!;
  let bestDist = Infinity;
  for (const r of rooms) {
    const d = Math.abs(y - FLOOR_BANDS[r].floorCenterY);
    if (d < bestDist) {
      bestDist = d;
      best = r;
    }
  }
  return best;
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

interface PetVisualUi {
  activity: DuckActivity;
  facing: Facing;
  inBed: boolean;
  inPond: boolean;
  isZooming: boolean;
  isClimbing: boolean;
  climbingToRoom: RoomId | null;
  visualRoom: RoomId;
}

function toVisualUi(s: DuckMotionState, visualRoom: RoomId): PetVisualUi {
  return {
    activity: s.activity,
    facing: s.facing,
    inBed: s.inBed,
    inPond: s.inPond,
    isZooming: s.isZooming,
    isClimbing: s.isClimbing,
    climbingToRoom: s.climbingToRoom,
    visualRoom,
  };
}

function sameVisualUi(a: PetVisualUi | undefined, b: PetVisualUi): boolean {
  if (!a) return false;
  return (
    a.activity === b.activity &&
    a.facing === b.facing &&
    a.inBed === b.inBed &&
    a.inPond === b.inPond &&
    a.isZooming === b.isZooming &&
    a.isClimbing === b.isClimbing &&
    a.climbingToRoom === b.climbingToRoom &&
    a.visualRoom === b.visualRoom
  );
}

interface Heart {
  id: number;
  drift: number;
  x: number;
  y: number;
}
interface RoomParticle {
  id: number;
  wing: WingId;
  x: number;
  y: number;
  dx?: number;
  dy?: number;
  delay?: number;
  color?: string;
}
interface SnowBurst {
  id: number;
  flakes: { x: number; dx: number; delay: number; size: number }[];
}

interface WingLayoutCache {
  wrapW: number;
  wrapH: number;
  planeLeft: number;
  planeTop: number;
  planeW: number;
  planeH: number;
  badges: Array<{ id: string; rect: BoxRect; el: HTMLElement }>;
  bowlPipsRect: BoxRect | null;
  bowlRect: BoxRect | null;
  rightFrontDecorRect: BoxRect | null;
  bubbleW: number;
  bubbleH: number;
  plateW: number;
  plateH: number;
}

function emptyLayoutCache(): WingLayoutCache {
  return {
    wrapW: 0,
    wrapH: 0,
    planeLeft: 0,
    planeTop: 0,
    planeW: 0,
    planeH: 0,
    badges: [],
    bowlPipsRect: null,
    bowlRect: null,
    rightFrontDecorRect: null,
    bubbleW: 0,
    bubbleH: 0,
    plateW: 86,
    plateH: 24,
  };
}

const EMPTY_HEARTS: readonly Heart[] = [];
const EMPTY_WEARABLES: readonly PetWearableInput[] = [];
const EMOTE_EMOJI: Readonly<Record<LiveEmoteKind, string>> = {
  wave: "👋",
  heart: "💛",
  hug: "🫂",
  sparkle: "✨",
  music: "🎵",
};

function useMinuteClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const scheduleNextMinute = () => {
      const d = new Date();
      const msUntilNextMinute = (60 - d.getSeconds()) * 1000 - d.getMilliseconds() + 60;
      timeoutId = setTimeout(() => {
        setNow(new Date());
        scheduleNextMinute();
      }, Math.max(250, msUntilNextMinute));
    };
    scheduleNextMinute();
    const onVisible = () => {
      if (document.visibilityState === "visible") setNow(new Date());
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      if (timeoutId) clearTimeout(timeoutId);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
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

interface StageSpeechInput {
  text: string;
  key: number;
  cta?: SpeechCta;
}

export interface IsometricRoomStageProps {
  room: RoomStateResponse;
  /** Shared persisted floor the selected pet (or starter duck/egg) is currently on. */
  duckRoom: RoomId;
  selectedPetId?: string | null;
  onSelectPet?: (petId: string) => void;
  activeWing?: WingId;
  onChangeWing?: (wing: WingId) => void;
  sideBySide?: boolean;
  decorateMode: boolean;
  onToggleDecorate: (next?: boolean) => void;
  onOpenSheet: (sheet: HouseSheetKind) => void;
  onSelectSlot: (slot: RoomSlot) => void;
  /** Called when the user taps a floor/object to move a hatched pet to another room. */
  onMovePet: (targetRoom: RoomId, intent?: PetMoveIntent, petId?: string) => void;
  onNotify: (text: string) => void;
  onRevealGift?: (gift: HiddenGiftSummaryDTO) => void;
  onHideGiftAt?: (room: RoomId, hotspotKey: string) => void;
  onStateUpdate?: (state: RoomStateResponse) => void;
  onMutation?: (res: MutationResponse) => void;
  onAuthError?: (e: unknown) => boolean;
  onQuickPour?: () => void | boolean | Promise<boolean | void>;
  armedTreatId?: string | null;
  onCancelArmedTreat?: () => void;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  speech: { text: string; key: number; cta?: "shop" | "journey" | "decorate" } | null;
  pops: StagePop[];
  reactKey: number;
  feedReactKey: number;
  confettiKey: number;
  hatching: boolean;
  partnerPresence?: LiveMemberPresence | null;
  remotePetPat?: { petId: string; actorName: string; key: number } | null;
  liveEmoteBurst?: {
    id: number;
    emote: LiveEmoteKind;
    actorName: string;
    actorAvatarKey: AvatarKey;
    room: RoomId;
    wing: WingId;
  } | null;
  onLocalPetPat?: (petId: string, room: RoomId) => void;
  onPet: () => void;
  onEvolutionSeen: () => Promise<void>;
  onAction: (kind: ActionKind) => void;
}

export function IsometricRoomStage({
  room,
  duckRoom,
  selectedPetId: selectedPetIdProp,
  onSelectPet: onSelectPetProp,
  activeWing: activeWingProp,
  onChangeWing: onChangeWingProp,
  sideBySide = false,
  decorateMode,
  onToggleDecorate,
  onOpenSheet,
  onSelectSlot,
  onMovePet,
  onNotify,
  onRevealGift,
  onHideGiftAt,
  onStateUpdate,
  onMutation,
  onAuthError,
  onQuickPour,
  armedTreatId = null,
  onCancelArmedTreat,
  scrollContainerRef,
  speech,
  pops,
  reactKey,
  feedReactKey,
  confettiKey,
  hatching,
  partnerPresence = null,
  remotePetPat = null,
  liveEmoteBurst = null,
  onLocalPetPat,
  onPet,
  onEvolutionSeen,
  onAction,
}: IsometricRoomStageProps) {
  const {
    couple,
    house,
    bowl,
    countdown,
    latestPartnerNote,
    petMood,
    partners,
    currentPartner,
    quests,
    pets,
    pantryTreats,
    hiddenGifts,
    catFlashback,
    availableAdoptionCount,
  } = room;

  const reducedMotion = usePrefersReducedMotion();
  const now = useMinuteClock();
  const showSuitcase = countdown.props.includes("suitcase");
  const promptPending = Boolean(room.todayPrompt && !room.todayPrompt.yourAnswer);
  const questCounts = useMemo(() => computeQuestCounts(quests), [quests]);

  const viewerIsYou = currentPartner.slug === "you";
  const otherPartner = viewerIsYou ? partners.partner : partners.you;
  const otherFirstName = otherPartner.name.split(/\s+/)[0] || otherPartner.name;
  const mineFed = viewerIsYou ? bowl.youFed : bowl.partnerFed;
  const otherFed = viewerIsYou ? bowl.partnerFed : bowl.youFed;
  const bowlExt = bowl as typeof bowl & {
    activeCycle?: string;
    lastCompletedCycle?: string | null;
  };
  const isoDateRe = /^\d{4}-\d{2}-\d{2}$/;
  const yesterdayBowlFilled = Boolean(
    bowlExt.activeCycle &&
      bowlExt.lastCompletedCycle &&
      isoDateRe.test(bowlExt.activeCycle) &&
      isoDateRe.test(bowlExt.lastCompletedCycle) &&
      addDays(bowlExt.lastCompletedCycle, 1) === bowlExt.activeCycle,
  );
  const showAdoptionBasket = availableAdoptionCount > 0 || Boolean(house?.pendingAdoption);
  const showFeastTray = Boolean(house?.feastTray);

  // Fallback starter pet synthesis just in case a legacy test omits pets[]
  const allPets: readonly PetDTO[] = useMemo(() => {
    if (pets && pets.length > 0) return pets;
    return [
      {
        id: "starter-duck",
        species: "duck",
        coat: "butter",
        temperament: "bold",
        name: couple.petName,
        stage: couple.petStage,
        level: couple.petLevel,
        exp: couple.petExp,
        expForNextLevel: couple.expForNextLevel,
        isRadiant: couple.isRadiant,
        room: duckRoom,
        movedBy: couple.petRoomMovedBy,
        movedAt: couple.petRoomMovedAt,
        equippedHeadKey: null,
        equippedNeckKey: null,
        fullBowlsWithPet: house?.lifetimeFullBowls ?? 0,
        pickedBySlug: null,
        namedBySlug: null,
        favoriteTreatDiscovered: false,
        favoriteTreatDiscoveredBy: null,
        isStarter: true,
        eggWarmedBy: couple.eggWarmedBy,
        unseenEvolution: couple.unseenEvolution,
        adoptedAt: couple.tripStartDate,
      },
    ];
  }, [pets, couple, duckRoom, house?.lifetimeFullBowls]);

  const starterPet = useMemo(() => allPets.find((p) => p.isStarter) ?? allPets[0]!, [allPets]);

  // Controlled/uncontrolled selected pet + wing state
  const [internalSelectedId, setInternalSelectedId] = useState<string>(starterPet.id);
  const selectedPetId =
    selectedPetIdProp && allPets.some((p) => p.id === selectedPetIdProp)
      ? selectedPetIdProp
      : allPets.some((p) => p.id === internalSelectedId)
        ? internalSelectedId
        : starterPet.id;
  const selectedPet = useMemo(
    () => allPets.find((p) => p.id === selectedPetId) ?? starterPet,
    [allPets, selectedPetId, starterPet],
  );
  const selectPet = useCallback(
    (petId: string) => {
      setInternalSelectedId(petId);
      onSelectPetProp?.(petId);
    },
    [onSelectPetProp],
  );

  const [internalWing, setInternalWing] = useState<WingId>("cottage");
  const activeWing: WingId = activeWingProp ?? internalWing;
  const changeWing = useCallback(
    (wing: WingId) => {
      setInternalWing(wing);
      onChangeWingProp?.(wing);
    },
    [onChangeWingProp],
  );

  const stage = couple.petStage;
  const isStarterEgg = stage === "egg" && !hatching;
  const selectedIsEgg = selectedPet.isStarter && selectedPet.stage === "egg" && !hatching;
  const selectedName = petLabel(selectedPet);
  const effectiveSelectedRoom: RoomId = selectedIsEgg ? "living" : selectedPet.room;

  // Map itemKey -> RoomItemDTO for per-pet wearables
  const roomItemsByKey = useMemo(() => {
    const map = new Map<string, RoomItemDTO>();
    for (const item of room.roomItems) map.set(item.itemKey, item);
    return map;
  }, [room.roomItems]);

  // Subtle shimmer pulse on selected pet plate when starter EXP or level increases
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

  // Placed items grouped across ALL 6 rooms (30 slots!)
  const placedByRoom = useMemo(() => {
    const map: Record<RoomId, PlacedEntry[]> = {
      living: [],
      loft: [],
      garden: [],
      courtyard: [],
      kitchen: [],
      observatory: [],
    };
    for (const floorId of ROOM_IDS) {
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
      courtyard: new Map(),
      kitchen: new Map(),
      observatory: new Map(),
    };
    for (const floorId of ROOM_IDS) {
      for (const entry of placedByRoom[floorId]) map[floorId].set(entry.slotId, entry.item);
    }
    return map;
  }, [placedByRoom]);

  const obstaclesByRoom = useMemo<Record<RoomId, ObstacleEllipse[]>>(() => {
    const map: Record<RoomId, ObstacleEllipse[]> = {
      living: [],
      loft: [],
      garden: [],
      courtyard: [],
      kitchen: [],
      observatory: [],
    };
    for (const floorId of ROOM_IDS) {
      for (const entry of placedByRoom[floorId]) {
        const o = decorObstacleFor(entry.item, floorId, entry.slotId);
        if (o) map[floorId].push(o);
      }
    }
    if (showAdoptionBasket) map.living.push(OBSTACLES.adoptionBasket);
    if (showFeastTray) map.courtyard.push(OBSTACLES.feastTray);
    return map;
  }, [placedByRoom, showAdoptionBasket, showFeastTray]);

  const furnitureByWing = useMemo<Record<WingId, PlacedEntry[]>>(
    () => ({
      cottage: (["garden", "loft", "living"] as const).flatMap((r) =>
        placedByRoom[r].filter((e) => e.item.category === "furniture"),
      ),
      annex: (["observatory", "kitchen", "courtyard"] as const).flatMap((r) =>
        placedByRoom[r].filter((e) => e.item.category === "furniture"),
      ),
    }),
    [placedByRoom],
  );

  const livingSouvenirs = useMemo(
    () => placedByRoom.living.filter((e) => e.item.category === "souvenir"),
    [placedByRoom.living],
  );

  // Interactive decoration toggles across both wings
  const [decorToggles, setDecorToggles] = useState<DecorToggleState>({
    lampOn: true,
    lanternOn: true,
    recordPlaying: false,
    fairyTwinkle: true,
    moonLanternOn: true,
    paperLanternsOn: true,
  });

  const hasRecordPlayerAnywhere = useMemo(
    () =>
      [...furnitureByWing.cottage, ...furnitureByWing.annex].some(
        (e) => e.item.category === "furniture" && e.item.itemKey === "decor_record_player",
      ),
    [furnitureByWing],
  );
  useEffect(() => {
    if (!decorToggles.recordPlaying || !hasRecordPlayerAnywhere) stopRecordPlayerMusic();
  }, [decorToggles.recordPlaying, hasRecordPlayerAnywhere]);
  useEffect(() => () => stopRecordPlayerMusic(), []);

  // Refs kept fresh for rAF & stable callbacks
  const roomRef = useRef(room);
  roomRef.current = room;
  const allPetsRef = useRef(allPets);
  allPetsRef.current = allPets;
  const selectedPetIdRef = useRef(selectedPetId);
  selectedPetIdRef.current = selectedPetId;
  const isStarterEggRef = useRef(isStarterEgg);
  isStarterEggRef.current = isStarterEgg;
  const hatchingRef = useRef(hatching);
  hatchingRef.current = hatching;
  const reducedRef = useRef(reducedMotion);
  reducedRef.current = reducedMotion;
  const showSuitcaseRef = useRef(showSuitcase);
  showSuitcaseRef.current = showSuitcase;
  const showAdoptionBasketRef = useRef(showAdoptionBasket);
  showAdoptionBasketRef.current = showAdoptionBasket;
  const showFeastTrayRef = useRef(showFeastTray);
  showFeastTrayRef.current = showFeastTray;
  const quickPourPendingRef = useRef(false);
  const obstaclesByRoomRef = useRef(obstaclesByRoom);
  obstaclesByRoomRef.current = obstaclesByRoom;
  const decorateModeRef = useRef(decorateMode);
  decorateModeRef.current = decorateMode;
  const activeWingRef = useRef(activeWing);
  activeWingRef.current = activeWing;
  const sideBySideRef = useRef(sideBySide);
  sideBySideRef.current = sideBySide;
  const armedTreatIdRef = useRef<string | null>(armedTreatId);
  armedTreatIdRef.current = armedTreatId;

  const wingWrapRefs = useRef<Record<WingId, HTMLDivElement | null>>({ cottage: null, annex: null });
  const wingPlaneRefs = useRef<Record<WingId, HTMLDivElement | null>>({ cottage: null, annex: null });
  const layoutCachesRef = useRef<Record<WingId, WingLayoutCache>>({
    cottage: emptyLayoutCache(),
    annex: emptyLayoutCache(),
  });
  const plateRef = useRef<HTMLButtonElement | null>(null);
  const bubbleRef = useRef<HTMLDivElement | null>(null);
  const bubbleTailRef = useRef<HTMLSpanElement | null>(null);
  const bowlBtnRef = useRef<HTMLButtonElement | null>(null);
  const bowlCarePipsRef = useRef<HTMLButtonElement | null>(null);
  const bowlMenuRef = useRef<HTMLDivElement | null>(null);
  const bowlMenuOpenRef = useRef(false);
  const bowlMenuDismissedRef = useRef(false);
  const bowlDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const platePointerDownRef = useRef(false);
  const plateResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fadedBadgesRef = useRef<Set<HTMLElement>>(new Set());
  const bowlPipsHiddenRef = useRef(false);
  const [bowlPipsHiddenByPet, setBowlPipsHiddenByPet] = useState(false);

  // Multi-pet motion state stored in Maps (ZERO 60fps React re-renders!)
  const motionsRef = useRef<Map<string, DuckMotionState>>(new Map());
  const petRoomsRef = useRef<Map<string, RoomId>>(new Map());
  const serverPetRoomsRef = useRef<Map<string, RoomId>>(new Map());
  const transferPlansRef = useRef<Map<string, RoomTransferPlan>>(new Map());
  const nextRoamAtRef = useRef<Map<string, number>>(new Map());
  const lastPoiRef = useRef<Map<string, PoiId | null>>(new Map());
  const walkCommandedRef = useRef<Map<string, boolean>>(new Map());
  const dustAccumRef = useRef<Map<string, number>>(new Map());
  const sparkleAccumRef = useRef<Map<string, number>>(new Map());
  const petDomRefs = useRef<Map<string, HTMLDivElement | null>>(new Map());
  const petStyleCacheRef = useRef<Map<string, { left: string; top: string; width: string; opacity: string; zIndex: string }>>(new Map());
  const overlayStyleCacheRef = useRef<{ plateLeft: string; plateTop: string; bubbleLeft: string; bubbleTop: string; tailSide: string; tailLeft: string }>({
    plateLeft: "",
    plateTop: "",
    bubbleLeft: "",
    bubbleTop: "",
    tailSide: "",
    tailLeft: "",
  });
  const domDirtyRef = useRef<boolean>(true);
  const petRefObjsRef = useRef<Map<string, RefObject<HTMLDivElement | null>>>(new Map());
  const getPetRefObj = useCallback((petId: string): RefObject<HTMLDivElement | null> => {
    let refObj = petRefObjsRef.current.get(petId);
    if (!refObj) {
      refObj = {
        get current() {
          return petDomRefs.current.get(petId) ?? null;
        },
        set current(node: HTMLDivElement | null) {
          petDomRefs.current.set(petId, node);
        },
      };
      petRefObjsRef.current.set(petId, refObj);
    }
    return refObj;
  }, []);
  const lastPetPointerUpAtRef = useRef<number>(0);
  const pendingArrivalRef = useRef<{ petId: string; room: RoomId; intent: PetMoveIntent } | null>(null);
  const eatTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const munchIntervalsRef = useRef<Map<string, ReturnType<typeof setInterval>>>(new Map());
  const treatEatTargetRef = useRef<Map<string, { pos: Point; treatId?: string | null; label?: string }>>(new Map());
  const feedingTreatIdsRef = useRef<Set<string>>(new Set());
  const splashIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const nextPairSceneAtRef = useRef<number>(Date.now() + PAIR_SCENE_INTERVAL_MIN_MS);
  const lastSepAtRef = useRef<number>(0);

  // Seed initial motion states for any newly adopted pets (well-spaced clear of furniture)
  const [petVisualUi, setPetVisualUi] = useState<Record<string, PetVisualUi>>(() => {
    const out: Record<string, PetVisualUi> = {};
    const roomCounts = new Map<RoomId, number>();
    allPets.forEach((pet, idx) => {
      const r: RoomId = pet.isStarter && pet.stage === "egg" ? "living" : pet.room;
      const indexInRoom = roomCounts.get(r) ?? 0;
      roomCounts.set(r, indexInRoom + 1);
      const startPos = defaultPetSpawnPoint(pet.species, r, indexInRoom, obstaclesByRoomRef.current[r]);
      const st = createInitialDuckState(startPos);
      motionsRef.current.set(pet.id, st);
      petRoomsRef.current.set(pet.id, r);
      serverPetRoomsRef.current.set(pet.id, r);
      nextRoamAtRef.current.set(pet.id, Date.now() + 2600 + idx * 1400);
      out[pet.id] = toVisualUi(st, r);
    });
    return out;
  });
  const petVisualUiRef = useRef<Record<string, PetVisualUi>>(petVisualUi);
  petVisualUiRef.current = petVisualUi;

  // Ensure newly adopted pets appearing after poll/reveal get seeded immediately
  useEffect(() => {
    const changed: Record<string, PetVisualUi> = {};
    let hasNew = false;
    for (const pet of allPets) {
      if (!motionsRef.current.has(pet.id)) {
        const r: RoomId = pet.isStarter && pet.stage === "egg" ? "living" : pet.room;
        let existingInRoom = 0;
        for (const roomVal of petRoomsRef.current.values()) {
          if (roomVal === r) existingInRoom += 1;
        }
        const startPos = defaultPetSpawnPoint(pet.species, r, existingInRoom, obstaclesByRoomRef.current[r]);
        const st = createInitialDuckState(startPos);
        motionsRef.current.set(pet.id, st);
        petRoomsRef.current.set(pet.id, r);
        serverPetRoomsRef.current.set(pet.id, r);
        nextRoamAtRef.current.set(pet.id, Date.now() + 2500 + Math.random() * 2500);
        changed[pet.id] = toVisualUi(st, r);
        hasNew = true;
      }
    }
    if (hasNew) {
      setPetVisualUi((prev) => ({ ...prev, ...changed }));
    }
  }, [allPets]);

  // Visual reaction states
  const [petHappy, setPetHappy] = useState<Record<string, boolean>>({});
  const [petHopKeys, setPetHopKeys] = useState<Record<string, number>>({});
  const [petHearts, setPetHearts] = useState<Record<string, Heart[]>>({});
  const petHappyTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const [localSpeech, setLocalSpeech] = useState<StageSpeechInput | null>(null);
  const [bowlMenuOpen, setBowlMenuOpen] = useState(false);
  bowlMenuOpenRef.current = bowlMenuOpen;
  const [bowlMenuPos, setBowlMenuPos] = useState<{ leftPx: number; bottomPx: number; tailLeftPx: number }>({
    leftPx: 14,
    bottomPx: 120,
    tailLeftPx: 50,
  });

  // Hold-to-pour ring state (1F bowl)
  const [holdPourPct, setHoldPourPct] = useState<number>(0);
  const holdPourTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdPourRafRef = useRef<number | null>(null);
  const holdPourStartRef = useRef<number | null>(null);
  const holdPourFiredRef = useRef<boolean>(false);

  // Drag-to-toss treat state (supports ANY floor across BOTH wings!)
  const [dragTreat, setDragTreat] = useState<{ wing: WingId; room: RoomId; pos: Point; treatId: string | null } | null>(null);
  const dragTreatRef = useRef<{ wing: WingId; room: RoomId; pos: Point; treatId: string | null } | null>(null);
  dragTreatRef.current = dragTreat;
  const [tossedTreats, setTossedTreats] = useState<
    Array<{
      id: string;
      petId: string;
      wing: WingId;
      room: RoomId;
      pos: Point;
      treatType: TreatType | null;
      treatId?: string | null;
    }>
  >([]);
  const bowlDragRef = useRef<{ id: number; startX: number; startY: number; dragging: boolean } | null>(null);

  // Discoveries & particles
  const [discovered, setDiscovered] = useState<Record<string, boolean>>({});
  const markDiscovered = useCallback((id: string) => {
    setDiscovered((prev) => (prev[id] ? prev : { ...prev, [id]: true }));
  }, []);
  const [jiggleKeys, setJiggleKeys] = useState<Record<string, number>>({});
  const [roomHearts, setRoomHearts] = useState<RoomParticle[]>([]);
  const [dust, setDust] = useState<RoomParticle[]>([]);
  const [ripples, setRipples] = useState<RoomParticle[]>([]);
  const [snowBurst, setSnowBurst] = useState<SnowBurst | null>(null);
  const [leaves, setLeaves] = useState<RoomParticle[]>([]);
  const [crumbs, setCrumbs] = useState<RoomParticle[]>([]);
  const [steams, setSteams] = useState<RoomParticle[]>([]);
  const [zoomSparkles, setZoomSparkles] = useState<RoomParticle[]>([]);
  const [embers, setEmbers] = useState<Array<{ id: number; x: number; dx: number }>>([]);
  const [sunPulseKey, setSunPulseKey] = useState(0);
  const [sunMotes, setSunMotes] = useState<RoomParticle[]>([]);
  const [splashes, setSplashes] = useState<RoomParticle[]>([]);
  const [starSparkles, setStarSparkles] = useState<RoomParticle[]>([]);
  const [arrivalPuffs, setArrivalPuffs] = useState<RoomParticle[]>([]);
  const [revealingGiftId, setRevealingGiftId] = useState<string | null>(null);

  const lastHandledFeedKeyRef = useRef<number>(feedReactKey);
  const lastHandledReactKeyRef = useRef<number>(reactKey);
  const lastHandledConfettiKeyRef = useRef<number>(confettiKey);
  const [activeConfettiKey, setActiveConfettiKey] = useState(0);

  // Gesture refs for pet tap/rub/long-press & floor tap/long-press/swipe
  const tapCountRef = useRef<Map<string, number>>(new Map());
  const petPointerRef = useRef<{
    petId: string;
    id: number;
    x: number;
    y: number;
    lastX: number;
    lastDir: number;
    travel: number;
    reversals: number;
    triggeredRub: boolean;
    triggeredLong: boolean;
  } | null>(null);
  const petLongPressRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPetTapRef = useRef<{ petId: string; at: number }>({ petId: "", at: 0 });

  const floorDownRef = useRef<{
    wing: WingId;
    id: number;
    clientX: number;
    clientY: number;
    downAt: number;
    triggeredLongPress: boolean;
  } | null>(null);
  const floorLongPressRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const swipeStartRef = useRef<{ x: number; y: number; active: boolean } | null>(null);

  const bumpJiggle = useCallback((id: string) => {
    setJiggleKeys((prev) => ({ ...prev, [id]: (prev[id] ?? 0) + 1 }));
  }, []);

  const sayLocal = useCallback((text: string, cta?: SpeechCta) => {
    setLocalSpeech({ text, key: Date.now() + Math.random(), cta });
  }, []);

  const triggerPetHappy = useCallback((petId: string, ms: number) => {
    setPetHappy((prev) => ({ ...prev, [petId]: true }));
    setPetHopKeys((prev) => ({ ...prev, [petId]: (prev[petId] ?? 0) + 1 }));
    const prevTimer = petHappyTimersRef.current.get(petId);
    if (prevTimer) clearTimeout(prevTimer);
    petHappyTimersRef.current.set(
      petId,
      setTimeout(() => {
        setPetHappy((prev) => ({ ...prev, [petId]: false }));
      }, ms),
    );
  }, []);

  const spawnPetHearts = useCallback((petId: string, count: number) => {
    const pet = allPetsRef.current.find((p) => p.id === petId);
    const cur = motionsRef.current.get(petId);
    const head = pet ? petHeadCenterPct(pet.species, pet.stage, "happy") : { x: 50, y: 20 };
    const baseX = cur?.facing === "right" ? 100 - head.x : head.x;
    const baseY = Math.max(8, head.y - 6);
    const nowTs = Date.now();
    const added: Heart[] = Array.from({ length: count }, (_, i) => ({
      id: nowTs + i + Math.random(),
      drift: (Math.random() - 0.5) * 44,
      x: baseX + (Math.random() - 0.5) * 26,
      y: baseY + (Math.random() - 0.5) * 12,
    }));
    setPetHearts((prev) => ({ ...prev, [petId]: [...(prev[petId] ?? []).slice(-8), ...added] }));
    setTimeout(() => {
      const ids = new Set(added.map((a) => a.id));
      setPetHearts((prev) => ({ ...prev, [petId]: (prev[petId] ?? []).filter((h) => !ids.has(h.id)) }));
    }, 1150);
  }, []);

  const pushParticles = useCallback(
    (
      setter: React.Dispatch<React.SetStateAction<RoomParticle[]>>,
      added: RoomParticle[],
      cap: number,
      ttlMs: number,
    ) => {
      setter((prev) => [...prev.slice(-cap), ...added]);
      setTimeout(() => {
        const ids = new Set(added.map((a) => a.id));
        setter((prev) => prev.filter((item) => !ids.has(item.id)));
      }, ttlMs);
    },
    [],
  );

  const spawnRoomHearts = useCallback(
    (wing: WingId, x: number, y: number, count = 3) => {
      const t = Date.now();
      pushParticles(
        setRoomHearts,
        Array.from({ length: count }, (_, i) => ({
          id: t + i + Math.random(),
          wing,
          x: x + (Math.random() - 0.5) * 4.5,
          y: y + (Math.random() - 0.5) * 1.2,
          dx: (Math.random() - 0.5) * 28,
        })),
        10,
        1150,
      );
    },
    [pushParticles],
  );

  const spawnCrumbs = useCallback(
    (wing: WingId, origin?: Point) => {
      const colors = ["#F4C95D", "#D9B382", "#FFF9E6", "#E67E5A"];
      const ox = origin?.x ?? BOWL_ANCHOR.x;
      const oy = origin?.y ?? BOWL_ANCHOR.bottom - 1.5;
      const t = Date.now();
      pushParticles(
        setCrumbs,
        Array.from({ length: 6 }, (_, i) => ({
          id: t + i + Math.random(),
          wing,
          x: ox + (Math.random() - 0.5) * 4.5,
          y: oy,
          dx: (Math.random() - 0.5) * 28,
          color: colors[i % colors.length]!,
        })),
        16,
        700,
      );
    },
    [pushParticles],
  );

  const spawnSteam = useCallback(
    (wing: WingId, x: number, y: number) => {
      const t = Date.now();
      pushParticles(
        setSteams,
        [0, 1, 2].map((i) => ({
          id: t + i + Math.random(),
          wing,
          x: x + (i - 1) * 1.4,
          y: y - 2.0,
          dx: (i - 1) * 5,
          delay: i * 160,
        })),
        10,
        1300,
      );
    },
    [pushParticles],
  );

  const spawnLeavesAt = useCallback(
    (wing: WingId, originX: number, originY: number) => {
      const palette = ["#7FA37C", "#A8C3A4", "#5F855C"];
      const t = Date.now();
      pushParticles(
        setLeaves,
        Array.from({ length: 8 }, (_, i) => ({
          id: t + i + Math.random(),
          wing,
          x: originX + (Math.random() - 0.5) * 8,
          y: originY + (Math.random() - 0.5) * 3,
          dx: (Math.random() - 0.5) * 34,
          delay: i * 65,
          color: palette[i % palette.length]!,
        })),
        16,
        1550,
      );
    },
    [pushParticles],
  );

  const spawnSunMotes = useCallback(
    (wing: WingId, originX: number, originY: number) => {
      const t = Date.now();
      pushParticles(
        setSunMotes,
        Array.from({ length: 12 }, (_, i) => ({
          id: t + i + Math.random(),
          wing,
          x: originX - 8 + Math.random() * 16,
          y: originY - 4 + Math.random() * 8,
          dx: -12 - Math.random() * 20,
          dy: 14 + Math.random() * 22,
          delay: i * 80,
        })),
        18,
        2300,
      );
    },
    [pushParticles],
  );

  const spawnSplashes = useCallback(
    (wing: WingId = "cottage", x = POND_CENTER.x, y = POND_CENTER.y - 0.8) => {
      const t = Date.now();
      pushParticles(
        setSplashes,
        Array.from({ length: 7 }, (_, i) => ({
          id: t + i + Math.random(),
          wing,
          x: x + (Math.random() - 0.5) * 6,
          y: y + (Math.random() - 0.5) * 1.1,
          dx: (i - 3) * 8 + (Math.random() - 0.5) * 6,
        })),
        16,
        760,
      );
    },
    [pushParticles],
  );

  const spawnStarSparkles = useCallback(
    (wing: WingId, originX: number, originY: number) => {
      const t = Date.now();
      pushParticles(
        setStarSparkles,
        Array.from({ length: 9 }, (_, i) => ({
          id: t + i + Math.random(),
          wing,
          x: originX + (Math.random() - 0.5) * 12,
          y: originY + (Math.random() - 0.5) * 7,
          delay: i * 95,
        })),
        16,
        1500,
      );
    },
    [pushParticles],
  );

  const spawnArrivalPuff = useCallback(
    (wing: WingId, x: number, y: number) => {
      pushParticles(setArrivalPuffs, [{ id: Date.now() + Math.random(), wing, x, y }], 6, 750);
    },
    [pushParticles],
  );

  const spawnSnow = useCallback(() => {
    const id = Date.now() + Math.random();
    const flakes = Array.from({ length: 20 }, (_, i) => ({
      x: 16 + ((i * 19) % 54),
      dx: -10 + (i % 5) * 5,
      delay: (i % 8) * 85,
      size: i % 3 === 0 ? 5 : 4,
    }));
    setSnowBurst({ id, flakes });
    setTimeout(() => setSnowBurst((cur) => (cur?.id === id ? null : cur)), 2400);
  }, []);

  const spawnEmbers = useCallback(() => {
    const t = Date.now();
    const added = Array.from({ length: 5 }, (_, i) => ({
      id: t + i + Math.random(),
      x: 30 + Math.random() * 40,
      dx: (Math.random() - 0.5) * 26,
    }));
    setEmbers((prev) => [...prev.slice(-10), ...added]);
    setTimeout(() => {
      const ids = new Set(added.map((a) => a.id));
      setEmbers((prev) => prev.filter((item) => !ids.has(item.id)));
    }, 950);
  }, []);

  // Measure layout cache for a wing (ZERO getBoundingClientRect inside rAF ticks!)
  const measureWingLayout = useCallback((wing: WingId) => {
    const wrap = wingWrapRefs.current[wing];
    const plane = wingPlaneRefs.current[wing];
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

    const badges: Array<{ id: string; rect: BoxRect; el: HTMLElement }> = [];
    if (wing === "cottage") {
      const selectors = [
        { id: "leftClock", selector: '[data-window-clock="left"]' },
        { id: "rightClock", selector: '[data-window-clock="right"]' },
        { id: "calendar", selector: '[data-calendar-badge="true"]' },
        { id: "envelope", selector: '[data-prompt-envelope="true"]' },
      ];
      for (const { id, selector } of selectors) {
        const el = plane.querySelector<HTMLElement>(selector);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          const rel = toRel(r);
          badges.push({
            id,
            rect:
              id === "envelope"
                ? { left: rel.left - 4, top: rel.top - 4, right: rel.right + 4, bottom: rel.bottom + 4 }
                : rel,
            el,
          });
        }
      }
    }

    const pipsEl = wing === "cottage" ? bowlCarePipsRef.current : null;
    const pipsRect = pipsEl ? toRel(pipsEl.getBoundingClientRect()) : null;
    const bowlEl = wing === "cottage" ? bowlBtnRef.current : null;
    const bowlRect = bowlEl ? toRel(bowlEl.getBoundingClientRect()) : null;
    const rightFrontDecorEl =
      wing === "cottage"
        ? plane.querySelector<HTMLElement>('[data-decor-slot="living:floor_right_front"]')
        : null;
    const rightFrontDecorRect = rightFrontDecorEl
      ? toRel(rightFrontDecorEl.getBoundingClientRect())
      : null;
    const prev = layoutCachesRef.current[wing];
    const selWing = wingForRoom(petRoomsRef.current.get(selectedPetIdRef.current) ?? "living");
    const bEl = selWing === wing ? bubbleRef.current : null;
    const pEl = selWing === wing ? plateRef.current : null;

    layoutCachesRef.current[wing] = {
      wrapW: wRect.width,
      wrapH: wRect.height,
      planeLeft: pRect.left - wRect.left,
      planeTop: pRect.top - wRect.top,
      planeW: pRect.width,
      planeH: pRect.height,
      badges,
      bowlPipsRect: pipsRect && pipsRect.right > pipsRect.left ? pipsRect : null,
      bowlRect: bowlRect && bowlRect.right > bowlRect.left ? bowlRect : null,
      rightFrontDecorRect:
        rightFrontDecorRect && rightFrontDecorRect.right > rightFrontDecorRect.left
          ? rightFrontDecorRect
          : null,
      bubbleW: bEl && bEl.offsetWidth > 0 ? bEl.offsetWidth : prev.bubbleW,
      bubbleH: bEl && bEl.offsetHeight > 0 ? bEl.offsetHeight : prev.bubbleH,
      plateW: pEl && pEl.offsetWidth > 0 ? pEl.offsetWidth : prev.plateW,
      plateH: pEl && pEl.offsetHeight > 0 ? pEl.offsetHeight : prev.plateH,
    };
  }, []);

  // Direct DOM positioning of every pet + selected pet plate + clamped speech bubble (ZERO 60fps reflow or redundant writes!)
  const syncAllPetDom = useCallback(() => {
    domDirtyRef.current = false;
    const petsList = allPetsRef.current;
    const selId = selectedPetIdRef.current;
    let anyNearBowl = false;

    for (const pet of petsList) {
      const m = motionsRef.current.get(pet.id);
      const r = petRoomsRef.current.get(pet.id) ?? pet.room;
      const el = petDomRefs.current.get(pet.id);
      if (!m) continue;
      const petIsEgg = pet.isStarter && (pet.stage === "egg" || hatchingRef.current);
      const st = pet.isStarter && hatchingRef.current ? "egg" : pet.stage;
      const a = petAnchorAt(pet.species, st, m.pos.x, m.pos.y);
      const heightPct = a.size * COTTAGE_WH_RATIO;
      const napping = r === "living" && m.activity === "napping" && m.inBed;
      const swimming = r === "garden" && m.activity === "swimming" && m.inPond;
      const wing = wingForRoom(r);
      const tuckedInAlcove = isInStairAlcove(m.pos, m.isClimbing, wing);

      if (el) {
        const nextLeft = `${a.x - a.size / 2}%`;
        const nextTop = `${a.bottom - heightPct * (1 - a.padBottom)}%`;
        const nextWidth = `${a.size}%`;
        const nextOpacity = tuckedInAlcove ? "0.38" : "1";
        const nextZ = String(
          napping
            ? depthZ(77.6)
            : swimming
              ? depthZ(35.8)
              : tuckedInAlcove
                ? 50
                : depthZ(m.pos.y) + (pet.id === selId ? 1 : 0),
        );
        const prevStyle = petStyleCacheRef.current.get(pet.id);
        if (!prevStyle || prevStyle.left !== nextLeft) el.style.left = nextLeft;
        if (!prevStyle || prevStyle.top !== nextTop) el.style.top = nextTop;
        if (!prevStyle || prevStyle.width !== nextWidth) el.style.width = nextWidth;
        if (!prevStyle || prevStyle.opacity !== nextOpacity) el.style.opacity = nextOpacity;
        if (!prevStyle || prevStyle.zIndex !== nextZ) el.style.zIndex = nextZ;
        petStyleCacheRef.current.set(pet.id, {
          left: nextLeft,
          top: nextTop,
          width: nextWidth,
          opacity: nextOpacity,
          zIndex: nextZ,
        });
      }

      if (!petIsEgg && isDuckNearBowl(r, m.activity, m.pos)) {
        anyNearBowl = true;
      }

      // Position selected pet's floating plate & speech bubble in its owning wing
      if (pet.id === selId) {
        const cache = layoutCachesRef.current[wing];
        if (cache.wrapW <= 0 || cache.planeW <= 0) continue;
        const centerX = cache.planeLeft + (m.pos.x / 100) * cache.planeW;
        const boxTopY = cache.planeTop + ((a.bottom - heightPct * (1 - a.padBottom)) / 100) * cache.planeH;
        const boxH = (heightPct / 100) * cache.planeH;
        const boxBottomY = boxTopY + boxH;

        const showPlate =
          !petIsEgg &&
          !decorateModeRef.current &&
          !m.isClimbing &&
          !napping &&
          !swimming;
        const plateW = cache.plateW || 86;
        const plateH = cache.plateH || 24;
        let plateLeft = Math.max(6, Math.min(cache.wrapW - plateW - 6, centerX - plateW / 2));
        let plateTop = Math.max(8, Math.min(cache.wrapH - plateH - 4, boxBottomY + boxH * 0.01));
        if (r === "living" && cache.bowlRect) {
          const br = cache.bowlRect;
          if (plateTop < br.bottom + 2 && plateTop + plateH > br.top - 2 && plateLeft < br.right + 4 && plateLeft + plateW > br.left - 2) {
            plateLeft = Math.max(6, Math.min(cache.wrapW - plateW - 6, br.right + 4));
          }
        }
        if (r === "living" && cache.rightFrontDecorRect) {
          const dr = cache.rightFrontDecorRect;
          if (plateTop < dr.bottom + 2 && plateTop + plateH > dr.top - 2 && plateLeft < dr.right + 4 && plateLeft + plateW > dr.left - 2) {
            const nudgedLeft = dr.left - plateW - 4;
            if (nudgedLeft >= 6) {
              plateLeft = Math.min(cache.wrapW - plateW - 6, nudgedLeft);
            } else {
              plateTop = Math.max(8, Math.min(plateTop, dr.top - plateH - 4));
            }
          }
        }
        const plateEl = plateRef.current;
        const ov = overlayStyleCacheRef.current;
        if (plateEl && showPlate) {
          const nextPL = `${plateLeft}px`;
          const nextPT = `${plateTop}px`;
          if (ov.plateLeft !== nextPL || plateEl.style.left !== nextPL) {
            plateEl.style.left = nextPL;
            ov.plateLeft = nextPL;
          }
          if (ov.plateTop !== nextPT || plateEl.style.top !== nextPT) {
            plateEl.style.top = nextPT;
            ov.plateTop = nextPT;
          }
        }

        const bEl = bubbleRef.current;
        if (bEl && !decorateModeRef.current) {
          const bw = cache.bubbleW || Math.min(210, cache.wrapW * 0.56);
          const bh = cache.bubbleH || 26;
          const clearBottomY = showPlate ? plateTop + plateH : boxBottomY;
          const obstacles: SpeechBubbleObstacle[] = cache.badges.map((b) => ({
            id: b.id,
            rect: b.rect,
            isBadge: true,
          }));
          if (showPlate) {
            obstacles.push({
              id: "petPlate",
              rect: { left: plateLeft, top: plateTop, right: plateLeft + plateW, bottom: plateTop + plateH },
              isBadge: false,
            });
          }
          const bodyHalfW = (a.size / 100) * cache.planeW * 0.28;
          const headExtraPx = !petIsEgg && pet.equippedHeadKey ? 14 : 0;
          obstacles.push({
            id: "petBody",
            rect: { left: centerX - bodyHalfW, top: boxTopY + boxH * 0.14 - headExtraPx, right: centerX + bodyHalfW, bottom: boxBottomY },
            isBadge: false,
          });
          if (wing === "cottage" && !anyNearBowl && !bowlMenuOpenRef.current && cache.bowlPipsRect) {
            obstacles.push({ id: "bowlCarePips", rect: cache.bowlPipsRect, isBadge: false });
          }

          const placement = computeSpeechBubblePlacement({
            wrapW: cache.wrapW,
            wrapH: cache.wrapH,
            duckCenterX: centerX,
            duckTopY: boxTopY - headExtraPx,
            duckClearBottomY: clearBottomY,
            bubbleW: bw,
            bubbleH: bh,
            obstacles,
          });
          const nextBL = `${placement.left}px`;
          const nextBT = `${placement.top}px`;
          if (ov.bubbleLeft !== nextBL || bEl.style.left !== nextBL) {
            bEl.style.left = nextBL;
            ov.bubbleLeft = nextBL;
          }
          if (ov.bubbleTop !== nextBT || bEl.style.top !== nextBT) {
            bEl.style.top = nextBT;
            ov.bubbleTop = nextBT;
          }
          if (bEl.dataset.tailSide !== placement.tailSide) {
            bEl.dataset.tailSide = placement.tailSide;
          }

          const tailEl = bubbleTailRef.current;
          if (tailEl) {
            const nextTL = `${placement.tailLeft}px`;
            if (ov.tailLeft !== nextTL || tailEl.style.left !== nextTL) {
              tailEl.style.left = nextTL;
              ov.tailLeft = nextTL;
            }
            if (ov.tailSide !== placement.tailSide) {
              ov.tailSide = placement.tailSide;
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
          }

          const occludedSet = new Set(placement.occludedBadgeIds);
          const nextFaded = new Set<HTMLElement>();
          for (const badge of cache.badges) {
            if (occludedSet.has(badge.id)) {
              nextFaded.add(badge.el);
              if (badge.el.style.opacity !== "0.15") badge.el.style.opacity = "0.15";
            }
          }
          for (const prevEl of fadedBadgesRef.current) {
            if (!nextFaded.has(prevEl)) prevEl.style.opacity = "";
          }
          fadedBadgesRef.current = nextFaded;
        }
      }
    }

    const hidePips =
      isStarterEggRef.current ||
      hatchingRef.current ||
      decorateModeRef.current ||
      bowlMenuOpenRef.current ||
      anyNearBowl;
    const pipsEl = bowlCarePipsRef.current;
    if (pipsEl) {
      const nextOp = hidePips ? "0" : "";
      const nextPe = hidePips ? "none" : "";
      if (pipsEl.style.opacity !== nextOp) pipsEl.style.opacity = nextOp;
      if (pipsEl.style.pointerEvents !== nextPe) pipsEl.style.pointerEvents = nextPe;
    }
    if (bowlPipsHiddenRef.current !== anyNearBowl) {
      bowlPipsHiddenRef.current = anyNearBowl;
      setBowlPipsHiddenByPet(anyNearBowl);
    }
  }, []);

  const commitPetUi = useCallback(
    (petId: string, state: DuckMotionState, visualRoom: RoomId) => {
      const ui = toVisualUi(state, visualRoom);
      if (!sameVisualUi(petVisualUiRef.current[petId], ui)) {
        const next = { ...petVisualUiRef.current, [petId]: ui };
        petVisualUiRef.current = next;
        setPetVisualUi(next);
      }
      syncAllPetDom();
    },
    [syncAllPetDom],
  );

  // Periodic gentle splashes when any pet swims in 3F pond
  const anyoneSwimming = useMemo(
    () => Object.values(petVisualUi).some((u) => u.visualRoom === "garden" && u.activity === "swimming" && u.inPond),
    [petVisualUi],
  );
  useEffect(() => {
    if (!anyoneSwimming) {
      if (splashIntervalRef.current) clearInterval(splashIntervalRef.current);
      splashIntervalRef.current = null;
      return;
    }
    spawnSplashes("cottage", POND_CENTER.x, POND_CENTER.y - 0.8);
    splashIntervalRef.current = setInterval(() => {
      if (!reducedRef.current) spawnSplashes("cottage", POND_CENTER.x, POND_CENTER.y - 0.8);
    }, 2600);
    return () => {
      if (splashIntervalRef.current) clearInterval(splashIntervalRef.current);
      splashIntervalRef.current = null;
    };
  }, [anyoneSwimming, spawnSplashes]);

  const stopEating = useCallback((petId: string, keepTreat = false) => {
    const et = eatTimersRef.current.get(petId);
    if (et) clearTimeout(et);
    const mi = munchIntervalsRef.current.get(petId);
    if (mi) clearInterval(mi);
    eatTimersRef.current.delete(petId);
    munchIntervalsRef.current.delete(petId);
    treatEatTargetRef.current.delete(petId);
    if (!keepTreat) setTossedTreats((prev) => prev.filter((t) => t.petId !== petId));
  }, []);

  const schedulePetRoam = useCallback((petId: string, minMs = 4500, maxMs = 9000) => {
    nextRoamAtRef.current.set(petId, Date.now() + minMs + Math.random() * (maxMs - minMs));
  }, []);

  const startEatingChoreography = useCallback(
    (petId: string, wing: WingId, isTossedTreat = false) => {
      const et = eatTimersRef.current.get(petId);
      if (et) clearTimeout(et);
      const mi = munchIntervalsRef.current.get(petId);
      if (mi) clearInterval(mi);
      const info = treatEatTargetRef.current.get(petId);
      const origin = info?.pos;
      const pet = allPetsRef.current.find((p) => p.id === petId);
      if (isTossedTreat) setTossedTreats((prev) => prev.filter((t) => t.petId !== petId));
      playEat();
      spawnCrumbs(wing, origin);

      // If a real pantry treat was tossed, persist feeding via POST /api/pets/treat!
      if (info?.treatId) {
        const treatId = info.treatId;
        if (!feedingTreatIdsRef.current.has(treatId)) {
          feedingTreatIdsRef.current.add(treatId);
          apiRequest<MutationResponse>("/api/pets/treat", "POST", {
            action: "feed",
            petId,
            treatId,
          })
            .then((res) => {
              onMutation?.(res);
              onCancelArmedTreat?.();
              if (res.feedback.favoriteDiscovered) {
                playGiftChime();
                sayLocal(`★ Favorite treat discovered! ${pet ? petLabel(pet) : "Your pet"} loves it!`);
              }
            })
            .catch((e) => {
              if (!onAuthError?.(e)) onNotify(errorMessage(e));
            })
            .finally(() => {
              feedingTreatIdsRef.current.delete(treatId);
            });
        }
      }

      munchIntervalsRef.current.set(
        petId,
        setInterval(() => {
          spawnCrumbs(wing, origin);
          playEat();
        }, 520),
      );
      eatTimersRef.current.set(
        petId,
        setTimeout(() => {
          const iv = munchIntervalsRef.current.get(petId);
          if (iv) clearInterval(iv);
          munchIntervalsRef.current.delete(petId);
          treatEatTargetRef.current.delete(petId);
          const cur = motionsRef.current.get(petId);
          const curRoom = petRoomsRef.current.get(petId) ?? "living";
          if (cur && cur.activity === "eating") {
            const next: DuckMotionState = { ...cur, activity: "idle" };
            motionsRef.current.set(petId, next);
            commitPetUi(petId, next, curRoom);
            triggerPetHappy(petId, 1200);
            spawnPetHearts(petId, 3);
            if (pet) playPetVoice(pet.species);
            if (isTossedTreat && !info?.treatId) {
              sayLocal(`*nom nom!* Yummy treat for ${pet ? petLabel(pet) : "me"}! 💛`);
            }
          }
          schedulePetRoam(petId, 5000, 8500);
        }, isTossedTreat ? 1500 : 2100),
      );
    },
    [commitPetUi, onAuthError, onCancelArmedTreat, onMutation, onNotify, sayLocal, schedulePetRoam, spawnCrumbs, spawnPetHearts, triggerPetHappy],
  );

  // Compute diegetic 1F bowl menu anchor
  const computeBowlMenuAnchor = useCallback(() => {
    const wrapEl = wingWrapRefs.current.cottage;
    const bowlEl = bowlBtnRef.current;
    if (wrapEl && bowlEl) {
      const wRect = wrapEl.getBoundingClientRect();
      const bRect = bowlEl.getBoundingClientRect();
      if (wRect.width > 0 && wRect.height > 0) {
        const menuW = Math.min(208, wRect.width * 0.62);
        const bowlCenterX = bRect.left - wRect.left + bRect.width / 2;
        const bowlTopY = bRect.top - wRect.top;
        const rawLeft = bowlCenterX - menuW * 0.4;
        const clampedLeft = Math.max(8, Math.min(wRect.width - menuW - 8, rawLeft));
        const bottomPx = Math.max(12, wRect.height - bowlTopY + 14);
        const tailPx = Math.max(18, Math.min(menuW - 18, bowlCenterX - clampedLeft));
        setBowlMenuPos({ leftPx: clampedLeft, bottomPx, tailLeftPx: tailPx });
        return;
      }
    }
    setBowlMenuPos({ leftPx: 14, bottomPx: 120, tailLeftPx: 50 });
  }, []);

  // Walk any pet within its current room (or replan safely while climbing)
  const commandPetWalk = useCallback(
    (
      petId: string,
      target: Point,
      opts: Parameters<typeof planWalkTo>[2] & { treatPos?: Point; treatId?: string | null } = {},
      userCommanded = true,
    ) => {
      const pet = allPetsRef.current.find((p) => p.id === petId);
      if (!pet) return;
      if (pet.isStarter && (pet.stage === "egg" || hatchingRef.current)) return;

      stopEating(petId, Boolean(opts.treatPos));
      if (opts.treatPos) {
        treatEatTargetRef.current.set(petId, { pos: opts.treatPos, treatId: opts.treatId });
      }
      walkCommandedRef.current.set(petId, userCommanded);

      const cur = motionsRef.current.get(petId) ?? createInitialDuckState(roomHomePoint(pet.room));
      const curRoom = opts.room ?? petRoomsRef.current.get(petId) ?? pet.room;
      const profile = speciesProfile(pet.species, pet.temperament);
      const speed = opts.speed ?? profile.walkSpeed;

      if (reducedRef.current) {
        const obstacles = getActiveObstacles({
          room: curRoom,
          hasSuitcase: curRoom === "living" && showSuitcaseRef.current,
          hasAdoptionBasket: curRoom === "living" && showAdoptionBasketRef.current,
          hasFeastTray: curRoom === "courtyard" && showFeastTrayRef.current,
          includeBed: false,
          extraObstacles: obstaclesByRoomRef.current[curRoom],
        });
        const dest = opts.intoBed
          ? { ...POIS.bed }
          : opts.intoPond
            ? { ...POND_CENTER }
            : clampToRoomFloor(target, curRoom, obstacles);
        const next: DuckMotionState = {
          ...cur,
          pos: dest,
          queue: [],
          activity: opts.onArrive ?? "idle",
          facing: opts.arriveFacing ?? cur.facing,
          targetPoi: opts.targetPoi ?? null,
          isZooming: false,
          isClimbing: false,
          climbingToRoom: null,
          inBed: Boolean(opts.intoBed),
          inPond: Boolean(opts.intoPond),
        };
        transferPlansRef.current.delete(petId);
        motionsRef.current.set(petId, next);
        petRoomsRef.current.set(petId, curRoom);
        commitPetUi(petId, next, curRoom);
        if (opts.targetPoi) lastPoiRef.current.set(petId, opts.targetPoi);
        if (next.activity === "eating") {
          startEatingChoreography(petId, wingForRoom(curRoom), Boolean(opts.treatPos));
        } else if (next.activity === "napping") {
          if (next.inBed && petId === selectedPetIdRef.current) sayLocal(napSpeechLine(pet.species));
          schedulePetRoam(petId, NAP_MIN_MS, NAP_MAX_MS);
        } else if (next.activity === "swimming") {
          playSplash();
          spawnSplashes("cottage", POND_CENTER.x, POND_CENTER.y - 0.8);
          schedulePetRoam(petId, SWIM_MIN_MS, SWIM_MAX_MS);
        } else {
          schedulePetRoam(petId, 6500, 10500);
        }
        return;
      }

      transferPlansRef.current.delete(petId);
      const next = cur.isClimbing
        ? replanDuringClimb(cur, curRoom, target, {
            speed,
            onArrive: opts.onArrive,
            arriveFacing: opts.arriveFacing,
            targetPoi: opts.targetPoi,
            intoBed: opts.intoBed,
            intoPond: opts.intoPond,
            hasSuitcase: showSuitcaseRef.current,
            hasAdoptionBasket: showAdoptionBasketRef.current,
            hasFeastTray: showFeastTrayRef.current,
            extraObstaclesByRoom: obstaclesByRoomRef.current,
          })
        : planWalkTo(cur, target, {
            ...opts,
            room: curRoom,
            speed,
            hasSuitcase: curRoom === "living" && showSuitcaseRef.current,
            hasAdoptionBasket: curRoom === "living" && showAdoptionBasketRef.current,
            hasFeastTray: curRoom === "courtyard" && showFeastTrayRef.current,
            extraObstacles: obstaclesByRoomRef.current[curRoom],
          });
      motionsRef.current.set(petId, next);
      commitPetUi(petId, next, curRoom);
      if (opts.targetPoi) lastPoiRef.current.set(petId, opts.targetPoi);
      schedulePetRoam(petId, 6500, 10500);
    },
    [commitPetUi, schedulePetRoam, spawnSplashes, startEatingChoreography, stopEating],
  );

  // Move any pet across rooms/wings via stairs & horizontal doorway portals
  const requestMovePet = useCallback(
    (petId: string, targetRoom: RoomId, intent: PetMoveIntent = { kind: "home" }) => {
      const pet = allPetsRef.current.find((p) => p.id === petId);
      if (!pet) return;
      if (pet.isStarter && (pet.stage === "egg" || hatchingRef.current)) {
        playEggWiggle();
        sayLocal(EGG_STAY_TEXT);
        onNotify(EGG_STAY_TEXT);
        return;
      }
      const curRoom = petRoomsRef.current.get(petId) ?? pet.room;
      if (curRoom === targetRoom) return;
      pendingArrivalRef.current = { petId, room: targetRoom, intent };
      onMovePet(targetRoom, intent, petId);
    },
    [onMovePet, onNotify, sayLocal],
  );

  // Visually retargets an upstairs/mid-transfer starter duck straight to the 1F bowl
  // without sending a redundant POST /api/pet/move when the server already has it in "living".
  const redirectPetToLivingBowl = useCallback(
    (petId: string, opts: { munch: boolean; openMenu?: boolean }) => {
      const pet = allPetsRef.current.find((p) => p.id === petId);
      if (!pet) return;
      if (pet.isStarter && (isStarterEggRef.current || hatchingRef.current)) return;

      const curRoom = petRoomsRef.current.get(petId) ?? pet.room;
      const existingPlan = transferPlansRef.current.get(petId);
      const keepEating =
        opts.munch ||
        existingPlan?.legs[existingPlan.legs.length - 1]?.motion.onArrive === "eating";
      const arriveActivity: DuckActivity = keepEating ? "eating" : "idle";

      if (opts.openMenu) {
        pendingArrivalRef.current = {
          petId,
          room: "living",
          intent: { kind: "bowl", openMenu: true, munch: keepEating },
        };
      } else if (
        pendingArrivalRef.current?.petId === petId &&
        pendingArrivalRef.current?.room === "living"
      ) {
        pendingArrivalRef.current = null;
      }

      if (reducedRef.current) {
        const jumped: DuckMotionState = {
          ...createInitialDuckState(POIS.bowl),
          facing: "left",
          activity: arriveActivity,
          targetPoi: "bowl",
          inBed: false,
          inPond: false,
        };
        transferPlansRef.current.delete(petId);
        motionsRef.current.set(petId, jumped);
        petRoomsRef.current.set(petId, "living");
        commitPetUi(petId, jumped, "living");
        if (opts.openMenu) {
          pendingArrivalRef.current = null;
          if (!bowlMenuOpenRef.current) {
            setBowlMenuOpen(true);
            computeBowlMenuAnchor();
          }
        }
        if (keepEating) {
          startEatingChoreography(petId, "cottage", false);
        } else {
          schedulePetRoam(petId, 5000, 9000);
        }
        return;
      }

      stopEating(petId);
      const curMotion = motionsRef.current.get(petId) ?? createInitialDuckState(roomHomePoint(curRoom));
      const nextPlan = retargetRoomTransfer(
        existingPlan,
        curMotion,
        curRoom,
        "living",
        POIS.bowl,
        {
          speed: RUN_SPEED,
          onArrive: arriveActivity,
          arriveFacing: "left",
          targetPoi: "bowl",
          hasSuitcase: showSuitcaseRef.current,
          hasAdoptionBasket: showAdoptionBasketRef.current,
          hasFeastTray: showFeastTrayRef.current,
          extraObstaclesByRoom: obstaclesByRoomRef.current,
        },
      );
      const firstLeg = nextPlan.legs[0]!;
      transferPlansRef.current.set(petId, nextPlan);
      motionsRef.current.set(petId, firstLeg.motion);
      petRoomsRef.current.set(petId, firstLeg.room);
      walkCommandedRef.current.set(petId, true);
      commitPetUi(petId, firstLeg.motion, firstLeg.room);
      schedulePetRoam(petId, 6500, 10500);
    },
    [commitPetUi, computeBowlMenuAnchor, schedulePetRoam, startEatingChoreography, stopEating],
  );

  // React whenever any pet's persisted server room changes (local move or partner moved it!)
  useEffect(() => {
    for (const pet of allPets) {
      const targetRoom: RoomId = pet.isStarter && (pet.stage === "egg" || hatching) ? "living" : pet.room;
      const prevServer = serverPetRoomsRef.current.get(pet.id);
      if (prevServer === undefined) {
        serverPetRoomsRef.current.set(pet.id, targetRoom);
        continue;
      }
      if (prevServer === targetRoom) continue;
      serverPetRoomsRef.current.set(pet.id, targetRoom);

      const curRoom = petRoomsRef.current.get(pet.id) ?? prevServer;
      const pending =
        pendingArrivalRef.current?.petId === pet.id && pendingArrivalRef.current?.room === targetRoom
          ? pendingArrivalRef.current.intent
          : null;
      if (pending) pendingArrivalRef.current = null;

      stopEating(pet.id, Boolean(pending?.kind === "walk" && pending.treatPos));
      if (pet.id === selectedPetIdRef.current) setBowlMenuOpen(false);

      if (pet.isStarter && (pet.stage === "egg" || hatching)) {
        const home = roomHomePoint("living");
        const fresh = createInitialDuckState(home);
        motionsRef.current.set(pet.id, fresh);
        petRoomsRef.current.set(pet.id, "living");
        transferPlansRef.current.delete(pet.id);
        commitPetUi(pet.id, fresh, "living");
        continue;
      }

      const toObs = obstaclesByRoomRef.current[targetRoom];
      let finalTarget = clampToRoomFloor(roomHomePoint(targetRoom), targetRoom, toObs);
      let arriveActivity: DuckActivity = "idle";
      let arriveFacing: Facing | null = targetRoom === "garden" ? "right" : "left";
      let targetPoi: PoiId | null = targetRoom === "garden" ? "deck" : null;
      let intoBed = false;
      let intoPond = false;
      let treatPos: Point | undefined;
      let treatId: string | null | undefined;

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
              if (!bowlMenuOpenRef.current) {
                setBowlMenuOpen(true);
                computeBowlMenuAnchor();
              }
            });
          }
        } else if (pending.kind === "walk") {
          finalTarget = clampToRoomFloor(pending.point, targetRoom, toObs);
          arriveActivity = pending.arriveActivity ?? "idle";
          arriveFacing = pending.arriveFacing ?? null;
          targetPoi = pending.targetPoi ?? null;
          treatPos = pending.treatPos;
          treatId = pending.treatId;
        }
      }

      if (treatPos) {
        treatEatTargetRef.current.set(pet.id, { pos: treatPos, treatId: treatId ?? null });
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
        transferPlansRef.current.delete(pet.id);
        motionsRef.current.set(pet.id, jumped);
        petRoomsRef.current.set(pet.id, targetRoom);
        commitPetUi(pet.id, jumped, targetRoom);
        spawnArrivalPuff(wingForRoom(targetRoom), finalTarget.x, finalTarget.y - 2);
        if (intoPond) {
          playSplash();
          spawnSplashes("cottage", POND_CENTER.x, POND_CENTER.y - 0.8);
          schedulePetRoam(pet.id, SWIM_MIN_MS, SWIM_MAX_MS);
        } else if (arriveActivity === "eating") {
          startEatingChoreography(pet.id, wingForRoom(targetRoom), Boolean(treatPos));
        } else if (intoBed) {
          if (pet.id === selectedPetIdRef.current) sayLocal(napSpeechLine(pet.species));
          schedulePetRoam(pet.id, NAP_MIN_MS, NAP_MAX_MS);
        } else {
          schedulePetRoam(pet.id, 5000, 9000);
        }
        continue;
      }

      const curMotion = motionsRef.current.get(pet.id) ?? createInitialDuckState(roomHomePoint(curRoom));
      const curWing = wingForRoom(curRoom);
      const startFloor = curMotion.isClimbing ? floorForY(curMotion.pos.y, curWing) : curRoom;
      const plan = planRoomTransfer(curMotion, startFloor, targetRoom, finalTarget, {
        speed: pending?.kind === "bowl" && pending.munch ? RUN_SPEED : CLIMB_SPEED,
        onArrive: arriveActivity,
        arriveFacing,
        targetPoi,
        intoBed,
        intoPond,
        hasSuitcase: showSuitcaseRef.current,
        hasAdoptionBasket: showAdoptionBasketRef.current,
        hasFeastTray: showFeastTrayRef.current,
        extraObstaclesByRoom: obstaclesByRoomRef.current,
      });

      if (plan.crossesWing) playDoorStep();
      else playChirp();

      const firstLeg = plan.legs[0]!;
      transferPlansRef.current.set(pet.id, plan);
      motionsRef.current.set(pet.id, firstLeg.motion);
      petRoomsRef.current.set(pet.id, firstLeg.room);
      walkCommandedRef.current.set(pet.id, true);
      commitPetUi(pet.id, firstLeg.motion, firstLeg.room);
      schedulePetRoam(pet.id, 6500, 10500);
    }
  }, [
    allPets,
    commitPetUi,
    computeBowlMenuAnchor,
    hatching,
    sayLocal,
    schedulePetRoam,
    spawnArrivalPuff,
    spawnSplashes,
    startEatingChoreography,
    stopEating,
  ]);

  // Measure both wings on resize/font load/mode change
  useLayoutEffect(() => {
    measureWingLayout("cottage");
    measureWingLayout("annex");
    syncAllPetDom();
  }, [
    activeWing,
    sideBySide,
    decorateMode,
    bowlMenuOpen,
    selectedPetId,
    couple.currentStreak,
    couple.petLevel,
    couple.isRadiant,
    promptPending,
    furnitureByWing.cottage,
    questCounts.dailyDone,
    questCounts.dailyTotal,
    measureWingLayout,
    syncAllPetDom,
  ]);

  useEffect(() => {
    // Clear cached inline style signatures when layout switches between single & side-by-side (nodes remount).
    petStyleCacheRef.current.clear();
    overlayStyleCacheRef.current = {
      plateLeft: "",
      plateTop: "",
      bubbleLeft: "",
      bubbleTop: "",
      tailSide: "",
      tailLeft: "",
    };
    domDirtyRef.current = true;
    const refresh = () => {
      domDirtyRef.current = true;
      measureWingLayout("cottage");
      measureWingLayout("annex");
      syncAllPetDom();
    };
    refresh();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(refresh) : null;
    for (const w of ["cottage", "annex"] as const) {
      if (ro && wingWrapRefs.current[w]) ro.observe(wingWrapRefs.current[w]!);
      if (ro && wingPlaneRefs.current[w]) ro.observe(wingPlaneRefs.current[w]!);
    }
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
  }, [sideBySide, measureWingLayout, syncAllPetDom]);

  // Single rAF loop animating ALL 5 pets, pausing cleanly when tab is hidden and skipping idle DOM writes!
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let paused = typeof document !== "undefined" && document.visibilityState === "hidden";

    const tick = (nowMs: number) => {
      if (paused) {
        rafId = 0;
        return;
      }
      const dt = Math.min(0.08, (nowMs - lastTime) / 1000);
      lastTime = nowMs;
      const petsList = allPetsRef.current;
      const drag = dragTreatRef.current;
      const uiUpdates: Record<string, PetVisualUi> = {};
      let uiChanged = false;
      let anyMoved = false;

      for (const pet of petsList) {
        const isEgg = pet.isStarter && (isStarterEggRef.current || hatchingRef.current);
        if (isEgg) {
          const home = POIS.rug;
          const cur = motionsRef.current.get(pet.id);
          if (!cur || visualDistance(cur.pos, home) > 0.2) {
            const reset = createInitialDuckState(home);
            motionsRef.current.set(pet.id, reset);
            petRoomsRef.current.set(pet.id, "living");
            anyMoved = true;
          }
          continue;
        }

        let cur = motionsRef.current.get(pet.id);
        const curRoom = petRoomsRef.current.get(pet.id) ?? pet.room;
        if (!cur) continue;

        // Dragged treat attraction: pets on the dragged treat's floor eagerly turn & hop toward your finger!
        if (
          drag &&
          drag.room === curRoom &&
          !cur.isClimbing &&
          !cur.inBed &&
          !cur.inPond &&
          !decorateModeRef.current
        ) {
          const steered = steerTowardDraggedTreat(
            { pos: cur.pos, facing: cur.facing, species: pet.species, temperament: pet.temperament },
            drag.pos,
            curRoom,
            { dtSeconds: dt, maxRange: 48, stopDistance: 6.0, obstacles: obstaclesByRoomRef.current[curRoom] },
          );
          if (steered.interested) {
            cur = {
              ...cur,
              pos: steered.pos,
              facing: steered.facing,
              queue: [],
              activity: steered.reached ? "idle" : "walking",
              isZooming: false,
            };
            motionsRef.current.set(pet.id, cur);
            anyMoved = true;
            const ui = toVisualUi(cur, curRoom);
            if (!sameVisualUi(petVisualUiRef.current[pet.id], ui)) {
              uiUpdates[pet.id] = ui;
              uiChanged = true;
            }
            continue;
          }
        }

        const plan = transferPlansRef.current.get(pet.id);
        if (plan) {
          const res = advanceRoomTransfer(plan, dt);
          if (res.crossedPortal) {
            playDoorStep();
            spawnArrivalPuff(res.activeWing, res.motion.pos.x, res.motion.pos.y - 1.5);
          }
          motionsRef.current.set(pet.id, res.motion);
          petRoomsRef.current.set(pet.id, res.activeRoom);
          anyMoved = true;
          if (res.arrived) {
            transferPlansRef.current.delete(pet.id);
            walkCommandedRef.current.delete(pet.id);
            spawnArrivalPuff(res.activeWing, res.motion.pos.x, res.motion.pos.y - 1.5);
            const pendingArr =
              pendingArrivalRef.current?.petId === pet.id &&
              pendingArrivalRef.current?.room === res.activeRoom
                ? pendingArrivalRef.current.intent
                : null;
            if (pendingArr) pendingArrivalRef.current = null;
            if (
              pendingArr?.kind === "bowl" &&
              pendingArr.openMenu &&
              res.motion.targetPoi === "bowl" &&
              !bowlMenuOpenRef.current
            ) {
              setBowlMenuOpen(true);
              computeBowlMenuAnchor();
            }
            if (res.motion.activity === "eating") {
              startEatingChoreography(pet.id, res.activeWing, Boolean(treatEatTargetRef.current.get(pet.id)));
            } else if (res.motion.activity === "napping") {
              playNap();
              if (res.motion.inBed && pet.id === selectedPetIdRef.current) {
                sayLocal(napSpeechLine(pet.species));
              }
              schedulePetRoam(pet.id, NAP_MIN_MS, NAP_MAX_MS);
            } else if (res.motion.activity === "swimming") {
              playSplash();
              spawnSplashes("cottage", POND_CENTER.x, POND_CENTER.y - 0.8);
              schedulePetRoam(pet.id, SWIM_MIN_MS, SWIM_MAX_MS);
            } else {
              schedulePetRoam(pet.id, 4500, 8800);
            }
          } else {
            transferPlansRef.current.set(pet.id, res.plan);
          }
          const ui = toVisualUi(res.motion, res.activeRoom);
          if (!sameVisualUi(petVisualUiRef.current[pet.id], ui)) {
            uiUpdates[pet.id] = ui;
            uiChanged = true;
          }
          continue;
        }

        // Autonomous cozy roaming per pet
        const nextAt = nextRoamAtRef.current.get(pet.id) ?? 0;
        if (
          !reducedRef.current &&
          !decorateModeRef.current &&
          cur.queue.length === 0 &&
          canAutoRoamFrom(cur.activity) &&
          Date.now() >= nextAt
        ) {
          const choice = choosePetRoomBehavior(pet.species, pet.temperament, curRoom, {
            bowlState: roomRef.current.bowl.state,
            petMood: roomRef.current.petMood,
            lastPoi: lastPoiRef.current.get(pet.id) ?? null,
            hasSuitcase: curRoom === "living" && showSuitcaseRef.current,
            hasAdoptionBasket: curRoom === "living" && showAdoptionBasketRef.current,
            hasFeastTray: curRoom === "courtyard" && showFeastTrayRef.current,
            inBed: cur.inBed,
            inPond: cur.inPond,
            extraObstacles: obstaclesByRoomRef.current[curRoom],
          });
          const profile = speciesProfile(pet.species, pet.temperament);
          const planned = planWalkTo(cur, choice.target, {
            room: curRoom,
            speed: profile.walkSpeed,
            onArrive: choice.arriveActivity,
            arriveFacing: choice.arriveFacing,
            targetPoi: choice.poi,
            intoBed: choice.intoBed,
            intoPond: choice.intoPond,
            hasSuitcase: curRoom === "living" && showSuitcaseRef.current,
            hasAdoptionBasket: curRoom === "living" && showAdoptionBasketRef.current,
            hasFeastTray: curRoom === "courtyard" && showFeastTrayRef.current,
            extraObstacles: obstaclesByRoomRef.current[curRoom],
          });
          walkCommandedRef.current.set(pet.id, false);
          motionsRef.current.set(pet.id, planned);
          if (choice.poi) lastPoiRef.current.set(pet.id, choice.poi);
          schedulePetRoam(pet.id, 5200, 9500);
          anyMoved = true;
          const ui = toVisualUi(planned, curRoom);
          if (!sameVisualUi(petVisualUiRef.current[pet.id], ui)) {
            uiUpdates[pet.id] = ui;
            uiChanged = true;
          }
          continue;
        }

        // Step active walk / zoomies / climb
        if (cur.queue.length > 0) {
          const step = stepDuckMovement(cur, dt);
          motionsRef.current.set(pet.id, step.state);
          if (step.moved || step.arrived) anyMoved = true;
          const wing = wingForRoom(curRoom);

          if (step.moved && !reducedRef.current && !isInStairAlcove(step.state.pos, step.state.isClimbing, wing)) {
            if (cur.isZooming) {
              const acc = (sparkleAccumRef.current.get(pet.id) ?? 0) + step.distanceMoved;
              if (acc >= 2.6) {
                sparkleAccumRef.current.set(pet.id, 0);
                pushParticles(
                  setZoomSparkles,
                  [{ id: Date.now() + Math.random(), wing, x: step.state.pos.x, y: step.state.pos.y - 2.0 }],
                  12,
                  520,
                );
              } else {
                sparkleAccumRef.current.set(pet.id, acc);
              }
            } else {
              const acc = (dustAccumRef.current.get(pet.id) ?? 0) + step.distanceMoved;
              if (acc >= 3.6) {
                dustAccumRef.current.set(pet.id, 0);
                const behind = step.state.facing === "right" ? -1.8 : 1.8;
                pushParticles(
                  setDust,
                  [{ id: Date.now() + Math.random(), wing, x: step.state.pos.x + behind, y: step.state.pos.y - 0.25, dx: behind * 4 }],
                  8,
                  520,
                );
                if (walkCommandedRef.current.get(pet.id)) playFootstep();
              } else {
                dustAccumRef.current.set(pet.id, acc);
              }
            }
          }

          if (step.arrived) {
            walkCommandedRef.current.set(pet.id, false);
            if (step.state.activity === "eating") {
              startEatingChoreography(pet.id, wing, Boolean(treatEatTargetRef.current.get(pet.id)));
            } else if (step.state.activity === "napping") {
              playNap();
              if (step.state.inBed && pet.id === selectedPetIdRef.current) {
                sayLocal(napSpeechLine(pet.species));
              }
              schedulePetRoam(pet.id, NAP_MIN_MS, NAP_MAX_MS);
            } else if (step.state.activity === "swimming") {
              playSplash();
              spawnSplashes("cottage", POND_CENTER.x, POND_CENTER.y - 0.8);
              schedulePetRoam(pet.id, SWIM_MIN_MS, SWIM_MAX_MS);
            } else if (step.finishedZoomies) {
              triggerPetHappy(pet.id, 900);
            } else {
              schedulePetRoam(pet.id, 4500, 8800);
            }
          }

          const ui = toVisualUi(step.state, curRoom);
          if (!sameVisualUi(petVisualUiRef.current[pet.id], ui)) {
            uiUpdates[pet.id] = ui;
            uiChanged = true;
          }
        }
      }

      // Soft pet-to-pet separation when multiple pets share a floor (throttled ~12Hz for smooth glide)
      if (!drag && !decorateModeRef.current && nowMs - lastSepAtRef.current > 85) {
        lastSepAtRef.current = nowMs;
        for (const floorId of ROOM_IDS) {
          const floorPets = petsList.filter((p) => {
            const m = motionsRef.current.get(p.id);
            const r = petRoomsRef.current.get(p.id) ?? p.room;
            if (!m || r !== floorId) return false;
            if (p.isStarter && (isStarterEggRef.current || hatchingRef.current)) return false;
            if (
              m.isClimbing ||
              m.inBed ||
              m.inPond ||
              m.onArrive === "swimming" ||
              m.onArrive === "napping" ||
              m.activity === "eating" ||
              m.isZooming
            ) {
              return false;
            }
            return true;
          });
          if (floorPets.length < 2) continue;
          const sep = applyPetSeparation(
            floorPets.map((p) => ({
              id: p.id,
              pos: motionsRef.current.get(p.id)!.pos,
              species: p.species,
            })),
            floorId,
            {
              minDistance: 12.2,
              strength: 0.22,
              maxPush: 0.9,
              obstacles: getActiveObstacles({
                room: floorId,
                hasSuitcase: floorId === "living" && showSuitcaseRef.current,
                hasAdoptionBasket: floorId === "living" && showAdoptionBasketRef.current,
                hasFeastTray: floorId === "courtyard" && showFeastTrayRef.current,
                includeBed: false,
                extraObstacles: obstaclesByRoomRef.current[floorId],
              }),
            },
          );
          for (const adj of sep) {
            const m = motionsRef.current.get(adj.id);
            if (!m) continue;
            if (Math.abs(adj.pos.x - m.pos.x) > 0.04 || Math.abs(adj.pos.y - m.pos.y) > 0.04) {
              motionsRef.current.set(adj.id, { ...m, pos: adj.pos });
              anyMoved = true;
            }
          }
        }
      }

      // Periodic cozy pet-to-pet pair scene (~every 45-90s when >= 2 pets share a room!)
      if (!reducedRef.current && !decorateModeRef.current && Date.now() >= nextPairSceneAtRef.current) {
        nextPairSceneAtRef.current = Date.now() + nextPairSceneDelayMs();
        for (const floorId of ROOM_IDS) {
          const roommates = petsList.filter(
            (p) => (petRoomsRef.current.get(p.id) ?? p.room) === floorId && !(p.isStarter && p.stage === "egg"),
          );
          if (roommates.length < 2) continue;
          const scene = pickPairScene(
            roommates.map((p) => ({
              id: p.id,
              species: p.species,
              temperament: p.temperament,
              name: petLabel(p),
              pos: motionsRef.current.get(p.id)?.pos,
              activity: motionsRef.current.get(p.id)?.activity,
            })),
            Math.random,
            floorId,
          );
          if (!scene) continue;
          const actor = roommates.find((p) => p.id === scene.actorId);
          const target = roommates.find((p) => p.id === scene.targetId);
          const targetPos = target ? motionsRef.current.get(target.id)?.pos : null;
          if (actor && target && targetPos) {
            const meet = clampToRoomFloor({ x: targetPos.x + 8, y: targetPos.y }, floorId, obstaclesByRoomRef.current[floorId]);
            const curActor = motionsRef.current.get(actor.id);
            if (curActor && !curActor.isClimbing && !curActor.inBed && !curActor.inPond) {
              motionsRef.current.set(
                actor.id,
                planWalkTo(curActor, meet, {
                  room: floorId,
                  speed: speciesProfile(actor.species, actor.temperament).walkSpeed,
                  onArrive: scene.kind === "nap_beside" ? "napping" : "idle",
                  arriveFacing: meet.x >= targetPos.x ? "left" : "right",
                  hasSuitcase: floorId === "living" && showSuitcaseRef.current,
                  hasAdoptionBasket: floorId === "living" && showAdoptionBasketRef.current,
                  hasFeastTray: floorId === "courtyard" && showFeastTrayRef.current,
                  extraObstacles: obstaclesByRoomRef.current[floorId],
                }),
              );
              anyMoved = true;
              spawnPetHearts(actor.id, 2);
              spawnPetHearts(target.id, 2);
              if (scene.kind === "nose_boop" || scene.kind === "share_snack" || scene.kind === "corgi_greets_yard") {
                sayLocal(`${petLabel(actor)} ${scene.line}!`);
              }
            }
          }
          break;
        }
      }

      if (uiChanged) {
        const merged = { ...petVisualUiRef.current, ...uiUpdates };
        petVisualUiRef.current = merged;
        setPetVisualUi(merged);
      }

      if (anyMoved || uiChanged || domDirtyRef.current) {
        syncAllPetDom();
      }
      rafId = requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (paused || rafId) return;
      lastTime = performance.now();
      domDirtyRef.current = true;
      rafId = requestAnimationFrame(tick);
    };

    const onVisibility = () => {
      paused = document.visibilityState === "hidden";
      if (paused) {
        if (rafId) {
          cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else {
        startLoop();
      }
    };

    startLoop();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [
    computeBowlMenuAnchor,
    pushParticles,
    sayLocal,
    schedulePetRoam,
    spawnArrivalPuff,
    spawnPetHearts,
    spawnSplashes,
    startEatingChoreography,
    syncAllPetDom,
    triggerPetHappy,
  ]);

  // Live remote partner pet-pat reaction!
  const lastRemotePatKeyRef = useRef<number>(0);
  useEffect(() => {
    if (!remotePetPat || remotePetPat.key === lastRemotePatKeyRef.current) return;
    lastRemotePatKeyRef.current = remotePetPat.key;
    const target = allPetsRef.current.find((p) => p.id === remotePetPat.petId);
    if (!target) return;
    playPetVoice(target.species);
    spawnPetHearts(target.id, 4);
    triggerPetHappy(target.id, 1400);
  }, [remotePetPat, spawnPetHearts, triggerPetHappy]);

  // Parent reactions
  useEffect(() => {
    if (!shouldHandleKeyBump(reactKey, lastHandledReactKeyRef.current)) return;
    lastHandledReactKeyRef.current = reactKey;
    triggerPetHappy(selectedPetIdRef.current, 2200);
  }, [reactKey, triggerPetHappy]);

  useEffect(() => {
    if (!shouldHandleKeyBump(confettiKey, lastHandledConfettiKeyRef.current)) return;
    lastHandledConfettiKeyRef.current = confettiKey;
    setActiveConfettiKey(confettiKey);
  }, [confettiKey]);

  useEffect(() => {
    if (!shouldHandleKeyBump(feedReactKey, lastHandledFeedKeyRef.current)) return;
    lastHandledFeedKeyRef.current = feedReactKey;
    if (isStarterEggRef.current || hatchingRef.current) return;
    setBowlMenuOpen(false);
    const sid = starterPet.id;
    const curRoom = petRoomsRef.current.get(sid) ?? starterPet.room;
    if (curRoom !== "living") {
      if (
        serverPetRoomsRef.current.get(sid) === "living" ||
        transferPlansRef.current.get(sid)?.toRoom === "living"
      ) {
        redirectPetToLivingBowl(sid, { munch: true });
        return;
      }
      requestMovePet(sid, "living", { kind: "bowl", munch: true });
      return;
    }
    commandPetWalk(
      sid,
      POIS.bowl,
      { room: "living", speed: RUN_SPEED, onArrive: "eating", arriveFacing: "left", targetPoi: "bowl" },
      true,
    );
  }, [commandPetWalk, feedReactKey, redirectPetToLivingBowl, requestMovePet, starterPet.id, starterPet.room]);

  // Bowl menu outside-click, Escape, and scroll dismissal
  useEffect(() => {
    if (!bowlMenuOpen) return;
    bowlMenuDismissedRef.current = false;
    const clearDismissFlag = () => {
      bowlMenuDismissedRef.current = false;
      if (bowlDismissTimerRef.current) {
        clearTimeout(bowlDismissTimerRef.current);
        bowlDismissTimerRef.current = null;
      }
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
        Boolean(target.closest('button, a, input, [role="button"], [role="dialog"], [data-pet-hitbox], [data-portal]'));
      if (!hitInteractive) {
        bowlMenuDismissedRef.current = true;
        if (bowlDismissTimerRef.current) clearTimeout(bowlDismissTimerRef.current);
        bowlDismissTimerRef.current = setTimeout(clearDismissFlag, 600);
        window.addEventListener("pointerup", () => setTimeout(clearDismissFlag, 0), { once: true });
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

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      for (const t of eatTimersRef.current.values()) clearTimeout(t);
      for (const iv of munchIntervalsRef.current.values()) clearInterval(iv);
      for (const t of petHappyTimersRef.current.values()) clearTimeout(t);
      if (holdPourTimerRef.current) clearTimeout(holdPourTimerRef.current);
      if (holdPourRafRef.current) cancelAnimationFrame(holdPourRafRef.current);
      if (petLongPressRef.current) clearTimeout(petLongPressRef.current);
      if (floorLongPressRef.current) clearTimeout(floorLongPressRef.current);
      if (bowlDismissTimerRef.current) clearTimeout(bowlDismissTimerRef.current);
      if (plateResetTimerRef.current) clearTimeout(plateResetTimerRef.current);
      if (splashIntervalRef.current) clearInterval(splashIntervalRef.current);
      for (const el of fadedBadgesRef.current) el.style.opacity = "";
      fadedBadgesRef.current.clear();
    };
  }, []);

  // -------------------- Speech Bubble Selection --------------------

  const normalizedParentSpeech: StageSpeechInput | null = speech
    ? {
        text: speech.text,
        key: speech.key,
        cta:
          speech.cta === "shop"
            ? { kind: "shop", label: "Shop & Wardrobe 🛍️" }
            : speech.cta === "decorate"
              ? { kind: "decorate", label: "Decorate 🪄" }
              : speech.cta === "journey"
                ? { kind: "journey", label: "Journey 🗺️" }
                : undefined,
      }
    : null;

  const lastSeenSpeechKeyRef = useRef<number>(speech?.key ?? 0);
  const transient = [normalizedParentSpeech, localSpeech]
    .filter((s): s is StageSpeechInput => s !== null)
    .sort((a, b) => b.key - a.key)[0];
  const [transientVisible, setTransientVisible] = useState(false);
  useEffect(() => {
    if (!transient) return;
    if (transient.key <= lastSeenSpeechKeyRef.current) return;
    lastSeenSpeechKeyRef.current = transient.key;
    setTransientVisible(true);
    const t = setTimeout(() => setTransientVisible(false), transient.cta ? 6200 : 4200);
    return () => clearTimeout(t);
  }, [transient?.key]);

  const selUi = petVisualUi[selectedPet.id];
  const selVisualRoom: RoomId = selUi?.visualRoom ?? effectiveSelectedRoom;
  const selVisualWing: WingId = wingForRoom(selVisualRoom);

  const defaultLine = (() => {
    if (hatching) return "*crack... crack...* 🐣";
    if (isStarterEgg && selectedPet.isStarter) return `Warm me together! ${couple.eggWarmedBy.length}/2 🥚`;
    if (selUi?.isClimbing && selUi.climbingToRoom) {
      return `Heading to ${ROOMS[selUi.climbingToRoom].label}… 🐾`;
    }
    if (selUi?.activity === "napping" && selUi?.inBed) return napSpeechLine(selectedPet.species);
    if (selectedPet.species === "cat") return catFlashback ? "Tap me for a throwback! 📔" : "*soft purr loaf* 🐾";
    if (selectedPet.species === "bunny") {
      const pendingGift = hiddenGifts.find((g) => g.isForViewer && !g.foundAt);
      if (pendingGift) return `Psst! Surprise in ${ROOMS[pendingGift.room].label} 🎁`;
      return latestPartnerNote ? `${latestPartnerNote.partnerName}: “${latestPartnerNote.note}”` : "Ready to deliver mail! 💌";
    }
    if (selectedPet.species === "frog") {
      const pw = house?.weather?.partner;
      if (pw) return `${otherPartner.cityLabel}: ${pw.label}${pw.tempC !== null ? ` ${pw.tempC}°C` : ""} ${weatherEmoji(pw.kind, isDaylightTime(formatClock(now, otherPartner.timezone)))}`;
      return `${otherFirstName} is ${otherPartner.awakeStatus}! 🐸`;
    }
    if (selectedPet.species === "corgi") return "Woof! Feast tray is ready to fill! 🧺";
    if (selVisualRoom === "loft") return "Tap desk, trunk, or map! 📖";
    if (selVisualRoom === "garden") {
      return selUi?.activity === "swimming" ? "*splash splash!* Floating in the pond! 💧" : "Tap the pond for a swim! 🦆";
    }
    if (selVisualRoom === "courtyard") return "Sunny yard! Check mailbox or lawn 🌻";
    if (selVisualRoom === "kitchen") return `Pantry has ${pantryTreats.length} treat${pantryTreats.length === 1 ? "" : "s"}! 🧺`;
    if (selVisualRoom === "observatory") return "Tap the telescope to view chapters! 🔭";
    if (latestPartnerNote) return `${latestPartnerNote.partnerName}: “${latestPartnerNote.note}”`;
    if (petMood === "hibernating") return "Zzz... a check-in would wake me up.";
    if (petMood === "sleepy") return "*yawn* I missed you two...";
    if (petMood === "waiting") {
      if (!mineFed && otherFed) {
        return yesterdayBowlFilled
          ? `Yesterday's bowl filled! 🌟 ${otherFirstName} fed today — your turn 🥣`
          : `${otherFirstName} poured their half! Hold bowl to fill yours! 🥣`;
      }
      if (mineFed && !otherFed) {
        return yesterdayBowlFilled
          ? `Yesterday's bowl filled! 🌟 Waiting for ${otherFirstName}'s half today.`
          : `Half a bowl! Waiting for ${otherFirstName}'s half.`;
      }
      if (yesterdayBowlFilled) {
        return "Yesterday's bowl was filled! 🌟 Hold bowl to pour today's 🥣";
      }
      return "My bowl is empty! Hold bowl to pour, or tap! 🥣";
    }
    return countdown.dialogue;
  })();

  const bubbleText = transientVisible && transient ? transient.text : defaultLine;
  const bubbleCta = transientVisible && transient?.cta ? transient.cta : null;
  const bubbleKey = transientVisible && transient ? `t${transient.key}` : `d${selectedPet.id}:${defaultLine}`;

  useLayoutEffect(() => {
    measureWingLayout(selVisualWing);
    syncAllPetDom();
  }, [bubbleKey, selVisualWing, measureWingLayout, syncAllPetDom]);

  // -------------------- Species House Jobs & Pet Interactions --------------------

  const triggerPetZoomies = useCallback(
    (petId: string) => {
      const pet = allPetsRef.current.find((p) => p.id === petId);
      if (!pet || (pet.isStarter && (isStarterEggRef.current || hatchingRef.current))) return;
      const cur = motionsRef.current.get(petId);
      const curRoom = petRoomsRef.current.get(petId) ?? pet.room;
      if (!cur || cur.isClimbing) return;
      stopEating(petId);
      transferPlansRef.current.delete(petId);
      walkCommandedRef.current.set(petId, true);
      playZoomies();
      const next = planZoomies(cur, curRoom);
      motionsRef.current.set(petId, next);
      commitPetUi(petId, next, curRoom);
      triggerPetHappy(petId, 2400);
      spawnPetHearts(petId, 5);
      sayLocal(`ZOOMIES from ${petLabel(pet)}!! ✨`);
      schedulePetRoam(petId, 6500, 9500);
      if (pet.isStarter) onPet();
    },
    [commitPetUi, onPet, sayLocal, schedulePetRoam, spawnPetHearts, stopEating, triggerPetHappy],
  );

  const handleTreatDropOnFloor = useCallback(
    (wing: WingId, floorId: RoomId, raw: Point, treatId: string | null) => {
      const obstacles = getActiveObstacles({
        room: floorId,
        hasSuitcase: floorId === "living" && showSuitcaseRef.current,
        hasAdoptionBasket: floorId === "living" && showAdoptionBasketRef.current,
        hasFeastTray: floorId === "courtyard" && showFeastTrayRef.current,
        includeBed: false,
        extraObstacles: obstaclesByRoomRef.current[floorId],
      });
      const landing = clampToRoomFloor(raw, floorId, obstacles);

      // Choose nearest hatched pet on that floor (or selected pet if none on that floor)
      const candidates = allPetsRef.current.filter(
        (p) => (petRoomsRef.current.get(p.id) ?? p.room) === floorId && !(p.isStarter && isStarterEggRef.current),
      );
      let eater = candidates[0] ?? selectedPet;
      if (candidates.length > 1) {
        let bestDist = Infinity;
        for (const c of candidates) {
          const m = motionsRef.current.get(c.id);
          if (!m) continue;
          const d = visualDistance(m.pos, landing);
          if (d < bestDist) {
            bestDist = d;
            eater = c;
          }
        }
      }
      if (!eater || (eater.isStarter && isStarterEggRef.current)) return;

      // Clear any stale eat target referencing this exact treatId on another pet (prevents duplicate 404 feed).
      if (treatId) {
        for (const [otherPetId, targetInfo] of treatEatTargetRef.current.entries()) {
          if (otherPetId !== eater.id && targetInfo.treatId === treatId) {
            treatEatTargetRef.current.delete(otherPetId);
          }
        }
      }

      const treatObj = treatId ? pantryTreats.find((t) => t.id === treatId) : null;
      const tossedId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setTossedTreats((prev) => [
        ...prev.filter((t) => t.petId !== eater.id && (!treatId || t.treatId !== treatId)),
        {
          id: tossedId,
          petId: eater.id,
          wing,
          room: floorId,
          pos: landing,
          treatType: treatObj?.treatType ?? null,
          treatId,
        },
      ]);
      playChirp();

      sayLocal(
        treatObj
          ? `Tossed ${TREAT_META[treatObj.treatType].label} to ${petLabel(eater)}! 🧺`
          : `Ooh! A tossed treat for ${petLabel(eater)}! 🌾`,
      );
      if ((petRoomsRef.current.get(eater.id) ?? eater.room) !== floorId) {
        const intent = buildTreatMoveIntent(landing, treatId, 50);
        if (
          pendingArrivalRef.current?.petId === eater.id &&
          pendingArrivalRef.current?.room === floorId &&
          serverPetRoomsRef.current.get(eater.id) !== floorId
        ) {
          pendingArrivalRef.current = { petId: eater.id, room: floorId, intent };
          return;
        }
        if (serverPetRoomsRef.current.get(eater.id) === floorId) {
          stopEating(eater.id, true);
          treatEatTargetRef.current.set(eater.id, { pos: intent.treatPos!, treatId: intent.treatId ?? null });
          if (reducedRef.current) {
            const jumped: DuckMotionState = {
              ...createInitialDuckState(intent.point),
              facing: intent.arriveFacing ?? "left",
              activity: intent.arriveActivity ?? "eating",
              targetPoi: null,
              inBed: false,
              inPond: false,
            };
            transferPlansRef.current.delete(eater.id);
            motionsRef.current.set(eater.id, jumped);
            petRoomsRef.current.set(eater.id, floorId);
            commitPetUi(eater.id, jumped, floorId);
            startEatingChoreography(eater.id, wingForRoom(floorId), true);
            return;
          }
          const curRoom = petRoomsRef.current.get(eater.id) ?? eater.room;
          const curMotion = motionsRef.current.get(eater.id) ?? createInitialDuckState(roomHomePoint(curRoom));
          const nextPlan = retargetRoomTransfer(
            transferPlansRef.current.get(eater.id),
            curMotion,
            curRoom,
            floorId,
            intent.point,
            {
              speed: RUN_SPEED,
              onArrive: intent.arriveActivity ?? "eating",
              arriveFacing: intent.arriveFacing,
              targetPoi: null,
              hasSuitcase: showSuitcaseRef.current,
              hasAdoptionBasket: showAdoptionBasketRef.current,
              hasFeastTray: showFeastTrayRef.current,
              extraObstaclesByRoom: obstaclesByRoomRef.current,
            },
          );
          const firstLeg = nextPlan.legs[0]!;
          transferPlansRef.current.set(eater.id, nextPlan);
          motionsRef.current.set(eater.id, firstLeg.motion);
          petRoomsRef.current.set(eater.id, firstLeg.room);
          walkCommandedRef.current.set(eater.id, true);
          commitPetUi(eater.id, firstLeg.motion, firstLeg.room);
          schedulePetRoam(eater.id, 6500, 10500);
          return;
        }
        requestMovePet(eater.id, floorId, intent);
        return;
      }
      commandPetWalk(
        eater.id,
        landing,
        {
          room: floorId,
          speed: RUN_SPEED,
          onArrive: "eating",
          arriveFacing: landing.x >= (motionsRef.current.get(eater.id)?.pos.x ?? 50) ? "right" : "left",
          targetPoi: null,
          treatPos: { x: landing.x, y: landing.y - 0.8 },
          treatId,
        },
        true,
      );
    },
    [commandPetWalk, commitPetUi, pantryTreats, requestMovePet, sayLocal, schedulePetRoam, selectedPet, startEatingChoreography, stopEating],
  );

  const handlePetSimpleTap = useCallback(
    (pet: PetDTO, tapWingX?: number) => {
      const count = (tapCountRef.current.get(pet.id) ?? 0) + 1;
      tapCountRef.current.set(pet.id, count);
      setBowlMenuOpen(false);
      selectPet(pet.id);

      const petIsEgg = pet.isStarter && (isStarterEggRef.current || hatchingRef.current);
      if (petIsEgg) {
        playEggWiggle();
        spawnEmbers();
        setPetHopKeys((prev) => ({ ...prev, [pet.id]: (prev[pet.id] ?? 0) + 1 }));
        sayLocal(EGG_LINES[count % EGG_LINES.length] ?? "*wiggle*");
        return;
      }

      const cur = motionsRef.current.get(pet.id);
      const curRoom = petRoomsRef.current.get(pet.id) ?? pet.room;
      const activeTreatId = armedTreatIdRef.current;
      if (activeTreatId) {
        const curPos = motionsRef.current.get(pet.id)?.pos ?? roomHomePoint(curRoom);
        handleTreatDropOnFloor(wingForRoom(curRoom), curRoom, curPos, activeTreatId);
        return;
      }
      if (cur && !cur.isClimbing && !cur.inBed && !cur.inPond && tapWingX !== undefined) {
        const facing: Facing = tapWingX > cur.pos.x ? "right" : "left";
        motionsRef.current.set(pet.id, { ...cur, queue: [], activity: "idle", facing, isZooming: false });
        commitPetUi(pet.id, motionsRef.current.get(pet.id)!, curRoom);
      }

      playPetVoice(pet.species);
      spawnPetHearts(pet.id, 3);
      triggerPetHappy(pet.id, 1500);
      onLocalPetPat?.(pet.id, curRoom);

      // Species House Jobs!
      if (pet.species === "cat") {
        if (catFlashback) {
          sayLocal(
            `Remember this day? “${catFlashback.title}” 📔`,
            { kind: "memories", label: "Open Memories 📔" },
          );
        } else {
          sayLocal("Once you save photos or prompts, I'll bring back throwbacks! 📔", {
            kind: "memories",
            label: "Memories 📔",
          });
        }
        return;
      }

      if (pet.species === "bunny") {
        const unfoundGift = hiddenGifts.find((g) => g.isForViewer && !g.foundAt);
        if (unfoundGift) {
          sayLocal(
            `Psst! I sniffed a hidden gift in ${ROOMS[unfoundGift.room].label}… 🎁`,
            { kind: "gifts", label: "Hide a Gift 🎁" },
          );
        } else if (latestPartnerNote) {
          sayLocal(`${latestPartnerNote.partnerName}: “${latestPartnerNote.note}” 💌`, {
            kind: "memories",
            label: "All Mail 📔",
          });
        } else {
          sayLocal("No mail yet! Want to hide a secret note for later? 🐰", {
            kind: "gifts",
            label: "Hide a Gift 🎁",
          });
        }
        return;
      }

      if (pet.species === "frog") {
        const partnerWeather = house?.weather?.partner;
        const partnerTime = formatClock(now, otherPartner.timezone);
        const pDay = isDaylightTime(partnerTime);
        if (otherPartner.awakeStatus === "asleep") {
          sayLocal(`${otherFirstName} is asleep in ${otherPartner.cityLabel} 🌙 (${partnerTime})`);
        } else if (partnerWeather) {
          const temp = partnerWeather.tempC !== null ? ` (${partnerWeather.tempC}°C)` : "";
          sayLocal(
            `It's ${partnerWeather.label.toLowerCase()} in ${partnerWeather.cityLabel}${temp} ${weatherEmoji(partnerWeather.kind, pDay)}`,
          );
        } else {
          sayLocal(`${otherPartner.cityLabel} · ${partnerTime} — ${otherFirstName} is awake! 🐸`);
        }
        return;
      }

      if (pet.species === "corgi") {
        const didZoom = count % 3 === 0;
        if (didZoom) triggerPetZoomies(pet.id);
        sayLocal(
          house?.feastTray
            ? didZoom
              ? "ZOOMIES!! There's a feast tray waiting in the yard! 🧺"
              : "Woof! There's a feast tray waiting in the yard! 🧺"
            : didZoom
              ? "ZOOMIES!! Ready for a cozy Pantry Feast? 🧺"
              : "Woof! Want to start a cozy Pantry Feast together? 🧺",
          { kind: "pantry", label: "Pantry & Feast 🧺" },
        );
        return;
      }

      // Starter Duck
      if (cur?.inBed) {
        commandPetWalk(pet.id, POIS.rug, { room: "living", speed: WALK_SPEED, onArrive: "idle", targetPoi: "rug" }, true);
        sayLocal("*big wing stretch* I'm awake! ☀️");
        onPet();
        return;
      }
      if (cur?.inPond) {
        playSplash();
        spawnSplashes("cottage", POND_CENTER.x, POND_CENTER.y - 0.8);
        sayLocal(SWIM_LINES[count % SWIM_LINES.length]!);
        onPet();
        return;
      }
      const lines = PET_LINES_BY_SPECIES.duck!;
      sayLocal(lines[count % lines.length] ?? "Quack! 💛");
      onPet();
    },
    [
      armedTreatId,
      catFlashback,
      commandPetWalk,
      commitPetUi,
      handleTreatDropOnFloor,
      hiddenGifts,
      house?.feastTray,
      house?.weather?.partner,
      latestPartnerNote,
      now,
      onLocalPetPat,
      onPet,
      otherFirstName,
      otherPartner.awakeStatus,
      otherPartner.cityLabel,
      otherPartner.timezone,
      sayLocal,
      selectPet,
      spawnEmbers,
      spawnPetHearts,
      spawnSplashes,
      triggerPetHappy,
      triggerPetZoomies,
    ],
  );

  const onPetPointerDown = (pet: PetDTO) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (decorateModeRef.current) return;
    e.stopPropagation();
    if (e.button !== 0 && e.pointerType === "mouse") return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without pointer capture.
    }
    petPointerRef.current = {
      petId: pet.id,
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      lastX: e.clientX,
      lastDir: 0,
      travel: 0,
      reversals: 0,
      triggeredRub: false,
      triggeredLong: false,
    };
    if (petLongPressRef.current) clearTimeout(petLongPressRef.current);
    if (!(pet.isStarter && (isStarterEggRef.current || hatchingRef.current))) {
      petLongPressRef.current = setTimeout(() => {
        const p = petPointerRef.current;
        if (!p || p.petId !== pet.id || p.triggeredRub) return;
        p.triggeredLong = true;
        triggerPetZoomies(pet.id);
      }, 450);
    }
  };

  const onPetPointerMove = (pet: PetDTO) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    const p = petPointerRef.current;
    if (!p || p.petId !== pet.id || p.id !== e.pointerId) return;
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 12 && petLongPressRef.current) {
      clearTimeout(petLongPressRef.current);
      petLongPressRef.current = null;
    }
    const dx = e.clientX - p.lastX;
    if (Math.abs(dx) < 2) return;
    const dir = dx > 0 ? 1 : -1;
    p.travel += Math.abs(dx);
    if (p.lastDir !== 0 && dir !== p.lastDir) p.reversals += 1;
    p.lastDir = dir;
    p.lastX = e.clientX;
    if (!p.triggeredRub && p.travel >= 42 && (p.reversals >= 1 || p.travel >= 70)) {
      p.triggeredRub = true;
      selectPet(pet.id);
      if (pet.isStarter && isStarterEggRef.current) {
        playEggWiggle();
        spawnEmbers();
        setPetHopKeys((prev) => ({ ...prev, [pet.id]: (prev[pet.id] ?? 0) + 1 }));
        sayLocal("So toasty warm!! Keep rubbing 🥚🔥");
        return;
      }
      playChirp();
      spawnPetHearts(pet.id, 6);
      triggerPetHappy(pet.id, 2200);
      onLocalPetPat?.(pet.id, petRoomsRef.current.get(pet.id) ?? pet.room);
      sayLocal(`Mmm, ${petLabel(pet)} loves ear rubs! 💛`);
      if (pet.isStarter) onPet();
    }
  };

  const onPetPointerUp = (pet: PetDTO) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (decorateModeRef.current) return;
    e.stopPropagation();
    if (petLongPressRef.current) {
      clearTimeout(petLongPressRef.current);
      petLongPressRef.current = null;
    }
    const p = petPointerRef.current;
    petPointerRef.current = null;
    if (!p || p.petId !== pet.id || p.id !== e.pointerId) return;
    if (p.triggeredRub || p.triggeredLong) return;
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 12 || p.travel > 12) return;

    const wing = wingForRoom(petRoomsRef.current.get(pet.id) ?? pet.room);
    const plane = wingPlaneRefs.current[wing];
    const tapWingX = plane ? pointerToWingPct(e, plane).x : undefined;
    const nowTs = Date.now();
    if (
      !(pet.isStarter && (isStarterEggRef.current || hatchingRef.current)) &&
      lastPetTapRef.current.petId === pet.id &&
      nowTs - lastPetTapRef.current.at < 320
    ) {
      lastPetTapRef.current = { petId: "", at: 0 };
      triggerPetZoomies(pet.id);
      return;
    }
    lastPetTapRef.current = { petId: pet.id, at: nowTs };
    lastPetPointerUpAtRef.current = nowTs;
    handlePetSimpleTap(pet, tapWingX);
  };

  const onPetPointerCancel = () => {
    if (petLongPressRef.current) {
      clearTimeout(petLongPressRef.current);
      petLongPressRef.current = null;
    }
    petPointerRef.current = null;
  };

  // -------------------- Floor Tap / Long-Press to Decorate / Cross-Wing Swipe --------------------

  const clearFloorLongPress = useCallback(() => {
    if (floorLongPressRef.current) {
      clearTimeout(floorLongPressRef.current);
      floorLongPressRef.current = null;
    }
  }, []);

  const onWingPointerDown = (wing: WingId) => (e: ReactPointerEvent<HTMLDivElement>) => {
    if (decorateModeRef.current) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (bowlMenuDismissedRef.current) {
      bowlMenuDismissedRef.current = false;
      clearFloorLongPress();
      return;
    }

    const activeTreatId = armedTreatIdRef.current;
    // Track horizontal wing swipe in single-wing mode
    if (!sideBySideRef.current && !dragTreatRef.current && !activeTreatId) {
      swipeStartRef.current = { x: e.clientX, y: e.clientY, active: true };
    }

    if (e.target !== e.currentTarget && (e.target as HTMLElement).dataset.floorLayer !== "true") {
      return;
    }

    // If a pantry treat is armed for tossing, drag preview immediately (even over hotspots)!
    if (activeTreatId) {
      const plane = wingPlaneRefs.current[wing];
      if (plane) {
        const pt = pointerToWingPct(e, plane);
        const floorId = hitTestWingFloor(pt, wing) ?? nearestWingFloorForY(pt.y, wing);
        const nextDrag = { wing, room: floorId, pos: pt, treatId: activeTreatId };
        dragTreatRef.current = nextDrag;
        setDragTreat(nextDrag);
      }
      return;
    }

    clearFloorLongPress();
    floorDownRef.current = {
      wing,
      id: e.pointerId,
      clientX: e.clientX,
      clientY: e.clientY,
      downAt: Date.now(),
      triggeredLongPress: false,
    };

    const plane = wingPlaneRefs.current[wing];
    if (plane && hitTestWingFloor(pointerToWingPct(e, plane), wing)) {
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

  const onWingPointerMove = (wing: WingId) => (e: ReactPointerEvent<HTMLDivElement>) => {
    const activeTreatId = armedTreatIdRef.current;
    if (activeTreatId && dragTreatRef.current?.treatId === activeTreatId) {
      const plane = wingPlaneRefs.current[wing];
      if (plane) {
        const pt = pointerToWingPct(e, plane);
        const floorId = hitTestWingFloor(pt, wing) ?? nearestWingFloorForY(pt.y, wing);
        const nextDrag = { wing, room: floorId, pos: pt, treatId: activeTreatId };
        dragTreatRef.current = nextDrag;
        setDragTreat(nextDrag);
      }
      return;
    }
    const start = floorDownRef.current;
    if (!start || start.id !== e.pointerId) return;
    if (Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) > 8) {
      clearFloorLongPress();
    }
  };

  const onWingPointerUp = (wing: WingId) => (e: ReactPointerEvent<HTMLDivElement>) => {
    clearFloorLongPress();

    const activeTreatId = armedTreatIdRef.current;
    // Armed pantry treat drop anywhere across 6 rooms!
    if (activeTreatId && dragTreatRef.current?.treatId === activeTreatId) {
      const curDrag = dragTreatRef.current;
      dragTreatRef.current = null;
      setDragTreat(null);
      handleTreatDropOnFloor(curDrag.wing, curDrag.room, curDrag.pos, activeTreatId);
      return;
    }

    // Check horizontal swipe between West Wing and East Wing (single-wing mobile mode)
    const sw = swipeStartRef.current;
    swipeStartRef.current = null;
    if (sw && sw.active && !sideBySideRef.current && !dragTreatRef.current) {
      const dx = e.clientX - sw.x;
      const dy = e.clientY - sw.y;
      if (Math.abs(dx) >= SWIPE_MIN_X && Math.abs(dx) > Math.abs(dy) * 1.4) {
        if (dx < 0 && activeWingRef.current === "cottage") {
          playDoorStep();
          changeWing("annex");
          floorDownRef.current = null;
          return;
        }
        if (dx > 0 && activeWingRef.current === "annex") {
          playDoorStep();
          changeWing("cottage");
          floorDownRef.current = null;
          return;
        }
      }
    }

    if (bowlMenuDismissedRef.current) {
      bowlMenuDismissedRef.current = false;
      floorDownRef.current = null;
      return;
    }
    const start = floorDownRef.current;
    floorDownRef.current = null;
    if (!start || start.wing !== wing || start.id !== e.pointerId || decorateModeRef.current || start.triggeredLongPress) {
      return;
    }
    const elapsed = Date.now() - start.downAt;
    const moved = Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY);
    if (elapsed >= 350 || moved >= 10) return;

    setBowlMenuOpen(false);
    const plane = wingPlaneRefs.current[wing];
    if (!plane) return;
    const raw = pointerToWingPct(e, plane);
    const floorId = hitTestWingFloor(raw, wing);
    if (!floorId) return;

    if (activeTreatId) {
      handleTreatDropOnFloor(wing, floorId, raw, activeTreatId);
      return;
    }

    if (selectedPet.isStarter && (isStarterEggRef.current || hatchingRef.current)) {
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
      hasAdoptionBasket: floorId === "living" && showAdoptionBasketRef.current,
      hasFeastTray: floorId === "courtyard" && showFeastTrayRef.current,
      includeBed: false,
      extraObstacles: obstaclesByRoomRef.current[floorId],
    });
    const clamped = clampToRoomFloor(raw, floorId, obstacles);
    pushParticles(setRipples, [{ id: Date.now() + Math.random(), wing, x: clamped.x, y: clamped.y }], 4, 750);

    const curPetRoom = petRoomsRef.current.get(selectedPet.id) ?? selectedPet.room;
    if (pendingArrivalRef.current?.petId === selectedPet.id) {
      pendingArrivalRef.current = null;
    }
    if (floorId !== curPetRoom) {
      if (serverPetRoomsRef.current.get(selectedPet.id) === floorId) {
        stopEating(selectedPet.id);
        playFootstep();
        if (reducedRef.current) {
          const jumped: DuckMotionState = {
            ...createInitialDuckState(clamped),
            facing: "left",
            activity: "idle",
            targetPoi: null,
            inBed: false,
            inPond: false,
          };
          transferPlansRef.current.delete(selectedPet.id);
          motionsRef.current.set(selectedPet.id, jumped);
          petRoomsRef.current.set(selectedPet.id, floorId);
          commitPetUi(selectedPet.id, jumped, floorId);
          schedulePetRoam(selectedPet.id, 6500, 10500);
          return;
        }
        const curMotion = motionsRef.current.get(selectedPet.id) ?? createInitialDuckState(roomHomePoint(curPetRoom));
        const nextPlan = retargetRoomTransfer(
          transferPlansRef.current.get(selectedPet.id),
          curMotion,
          curPetRoom,
          floorId,
          clamped,
          {
            speed: speciesProfile(selectedPet.species, selectedPet.temperament).walkSpeed + 4,
            onArrive: "idle",
            targetPoi: null,
            hasSuitcase: showSuitcaseRef.current,
            hasAdoptionBasket: showAdoptionBasketRef.current,
            hasFeastTray: showFeastTrayRef.current,
            extraObstaclesByRoom: obstaclesByRoomRef.current,
          },
        );
        const firstLeg = nextPlan.legs[0]!;
        transferPlansRef.current.set(selectedPet.id, nextPlan);
        motionsRef.current.set(selectedPet.id, firstLeg.motion);
        petRoomsRef.current.set(selectedPet.id, firstLeg.room);
        walkCommandedRef.current.set(selectedPet.id, true);
        commitPetUi(selectedPet.id, firstLeg.motion, firstLeg.room);
        schedulePetRoam(selectedPet.id, 6500, 10500);
        return;
      }
      requestMovePet(selectedPet.id, floorId, { kind: "walk", point: clamped, arriveActivity: "idle", targetPoi: null });
      return;
    }
    playFootstep();
    commandPetWalk(
      selectedPet.id,
      clamped,
      { room: floorId, speed: speciesProfile(selectedPet.species, selectedPet.temperament).walkSpeed + 4, onArrive: "idle", targetPoi: null },
      true,
    );
  };

  const onWingPointerCancel = () => {
    clearFloorLongPress();
    floorDownRef.current = null;
    swipeStartRef.current = null;
    setDragTreat(null);
  };

  // -------------------- 1F Bowl: Hold-to-Pour (~550ms), Quick Tap Menu, Drag-to-Toss --------------------

  const cancelHoldPour = useCallback(() => {
    if (holdPourTimerRef.current) clearTimeout(holdPourTimerRef.current);
    if (holdPourRafRef.current) cancelAnimationFrame(holdPourRafRef.current);
    holdPourTimerRef.current = null;
    holdPourRafRef.current = null;
    holdPourStartRef.current = null;
    setHoldPourPct(0);
  }, []);

  const handleBowlShortTap = () => {
    markDiscovered("bowl");
    bumpJiggle("bowl");
    playTap();
    if (isStarterEgg || hatching) {
      sayLocal("The bowl is waiting for when the egg hatches! 🥚");
      return;
    }
    const curRoom = petRoomsRef.current.get(starterPet.id) ?? starterPet.room;
    if (curRoom !== "living") {
      selectPet(starterPet.id);
      if (
        serverPetRoomsRef.current.get(starterPet.id) === "living" ||
        transferPlansRef.current.get(starterPet.id)?.toRoom === "living"
      ) {
        redirectPetToLivingBowl(starterPet.id, { munch: false, openMenu: true });
        return;
      }
      requestMovePet(starterPet.id, "living", { kind: "bowl", openMenu: true });
      return;
    }
    commandPetWalk(
      starterPet.id,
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
    holdPourFiredRef.current = false;

    if (!isStarterEgg && !hatching && !mineFed && !quickPourPendingRef.current) {
      const started = performance.now();
      holdPourStartRef.current = started;
      const tickRing = () => {
        if (!holdPourStartRef.current) return;
        const pct = Math.min(100, ((performance.now() - started) / HOLD_POUR_MS) * 100);
        setHoldPourPct(pct);
        if (pct < 100) holdPourRafRef.current = requestAnimationFrame(tickRing);
      };
      holdPourRafRef.current = requestAnimationFrame(tickRing);
      holdPourTimerRef.current = setTimeout(() => {
        cancelHoldPour();
        holdPourFiredRef.current = true;
        setBowlMenuOpen(false);
        if (onQuickPour) {
          if (quickPourPendingRef.current) return;
          quickPourPendingRef.current = true;
          let firedFx = false;
          const playFxOnce = () => {
            if (firedFx) return;
            firedFx = true;
            bumpJiggle("bowl");
            playPourKibble();
            spawnCrumbs("cottage");
          };
          Promise.resolve(onQuickPour())
            .then((result) => {
              if (result !== false) playFxOnce();
            })
            .catch(() => {
              // Errors are surfaced by parent toast; skip pour FX on failure.
            })
            .finally(() => {
              quickPourPendingRef.current = false;
            });
        } else {
          bumpJiggle("bowl");
          playPourKibble();
          spawnCrumbs("cottage");
          onAction("checkin");
        }
      }, HOLD_POUR_MS);
    }
  };

  const onBowlPointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = bowlDragRef.current;
    if (!d || d.id !== e.pointerId || isStarterEgg || hatching) return;
    const dist = Math.hypot(e.clientX - d.startX, e.clientY - d.startY);
    if (dist > 14) cancelHoldPour();
    if (roomRef.current.bowl.state === "empty") return;
    if (!d.dragging && dist > 16) {
      d.dragging = true;
      setBowlMenuOpen(false);
    }
    const plane = wingPlaneRefs.current.cottage;
    if (d.dragging && plane) {
      const pt = pointerToWingPct(e, plane);
      const floorId = hitTestWingFloor(pt, "cottage") ?? "living";
      setDragTreat({ wing: "cottage", room: floorId, pos: pt, treatId: null });
    }
  };

  const onBowlPointerUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    cancelHoldPour();
    const d = bowlDragRef.current;
    bowlDragRef.current = null;
    if (holdPourFiredRef.current) {
      holdPourFiredRef.current = false;
      return;
    }
    if (!d || d.id !== e.pointerId) return;
    if (!d.dragging) {
      handleBowlShortTap();
      return;
    }
    const curDrag = dragTreatRef.current;
    setDragTreat(null);
    if (!curDrag || isStarterEgg || hatching) return;
    const dropFloor = hitTestWingFloor(curDrag.pos, "cottage");
    if (!dropFloor) return;
    markDiscovered("bowl");
    handleTreatDropOnFloor("cottage", dropFloor, curDrag.pos, null);
  };

  const onBowlPointerCancel = () => {
    cancelHoldPour();
    bowlDragRef.current = null;
    setDragTreat(null);
  };

  const onBowlClick = (e: ReactMouseEvent<HTMLButtonElement>) => {
    if (decorateModeRef.current || e.detail !== 0) return;
    handleBowlShortTap();
  };

  // -------------------- Wing Doorway Portal Handler --------------------

  const onWingPortalTap = (fromRoom: RoomId, targetRoom: RoomId) => {
    if (decorateModeRef.current) return;
    setBowlMenuOpen(false);
    playDoorStep();
    const targetWing = wingForRoom(targetRoom);
    if (sideBySide) {
      // In wide side-by-side mode, walk the selected pet straight through the doorway!
      if (selectedPet.isStarter && (isStarterEgg || hatching)) {
        sayLocal(EGG_STAY_TEXT);
        return;
      }
      requestMovePet(selectedPet.id, targetRoom, { kind: "home" });
      return;
    }
    changeWing(targetWing);
    const destBand = FLOOR_BANDS[targetRoom];
    const scroller = scrollContainerRef.current;
    if (scroller) {
      const targetEl = scroller.querySelector<HTMLElement>(`[data-wing-panel="${targetWing}"] [data-floor-id="${targetRoom}"]`);
      if (targetEl && destBand) {
        requestAnimationFrame(() => {
          const sRect = scroller.getBoundingClientRect();
          const eRect = targetEl.getBoundingClientRect();
          const top = scroller.scrollTop + (eRect.top - sRect.top) - (scroller.clientHeight - eRect.height) / 2;
          scroller.scrollTo({ top: Math.max(0, top), behavior: reducedMotion ? "instant" : "smooth" });
        });
      }
    }
  };

  // -------------------- Hidden Gift Reveal & Basket --------------------

  const onHiddenGiftTap = async (gift: HiddenGiftSummaryDTO) => {
    if (decorateModeRef.current || revealingGiftId === gift.id) return;
    setRevealingGiftId(gift.id);
    try {
      const res = await apiRequest<{ gift: HiddenGiftSummaryDTO; feedback: ActionFeedback; state: RoomStateResponse }>(
        "/api/gifts",
        "PATCH",
        { giftId: gift.id },
      );
      playGiftChime();
      onStateUpdate?.(res.state);
      onRevealGift?.(res.gift);
      sayLocal(res.feedback.message || "You found a hidden gift! 🎁");
    } catch (e) {
      if (!onAuthError?.(e)) onNotify(errorMessage(e));
    } finally {
      setRevealingGiftId(null);
    }
  };

  const onAdoptionBasketTap = () => {
    if (decorateModeRef.current) return;
    setBowlMenuOpen(false);
    playBasketRustle();
    bumpJiggle("basket");
    onOpenSheet("adoption");
  };

  // -------------------- West Wing Hotspots --------------------

  const onBedTap = () => {
    if (decorateModeRef.current) return;
    setBowlMenuOpen(false);
    markDiscovered("bed");
    bumpJiggle("bed");
    if (selectedIsEgg) {
      playTap();
      sayLocal("A cozy straw bed is waiting once I hatch! 🪺");
      return;
    }
    const curRoom = petRoomsRef.current.get(selectedPet.id) ?? selectedPet.room;
    if (curRoom !== "living") {
      requestMovePet(selectedPet.id, "living", { kind: "bed" });
      return;
    }
    const m = motionsRef.current.get(selectedPet.id);
    if (m?.inBed) {
      playChirp();
      commandPetWalk(selectedPet.id, POIS.rug, { room: "living", speed: WALK_SPEED, onArrive: "idle", targetPoi: "rug" }, true);
      triggerPetHappy(selectedPet.id, 1100);
      sayLocal("*hop!* All rested and ready! 💛");
    } else {
      playTap();
      sayLocal(`${selectedName} is heading to the straw bed for a nap…`);
      commandPetWalk(selectedPet.id, POIS.bed, { room: "living", speed: WALK_SPEED, onArrive: "napping", arriveFacing: "left", targetPoi: "bed", intoBed: true }, true);
    }
  };

  const onLeftWindowTap = () => {
    if (decorateModeRef.current) return;
    setBowlMenuOpen(false);
    markDiscovered("leftWindow");
    const w = house?.weather?.you;
    const p = partners.you;
    const t = formatClock(new Date(), p.timezone);
    const day = isDaylightTime(t);
    if (w?.kind === "rain" || w?.kind === "storm") {
      playSplash();
      spawnSplashes("cottage", 32, 74);
    } else if (w?.kind === "clear" && day) {
      playSunbeam();
      spawnSunMotes("cottage", 34, 75);
    } else {
      playSnowChime();
      spawnSnow();
    }
    const wText = w ? ` · ${w.label}${w.tempC !== null ? ` ${w.tempC}°C` : ""}` : "";
    sayLocal(`${weatherEmoji(w?.kind, day)} ${p.cityLabel} · ${t}${wText} — ${p.name} is ${p.awakeStatus}`);
    if (selectedIsEgg) return;
    const curRoom = petRoomsRef.current.get(selectedPet.id) ?? selectedPet.room;
    if (curRoom !== "living") {
      requestMovePet(selectedPet.id, "living", { kind: "walk", point: POIS.montrealWindow, arriveActivity: "gazing", arriveFacing: "left", targetPoi: "montrealWindow" });
    } else {
      commandPetWalk(selectedPet.id, POIS.montrealWindow, { room: "living", speed: WALK_SPEED + 2, onArrive: "gazing", arriveFacing: "left", targetPoi: "montrealWindow" }, true);
    }
  };

  const onRightWindowTap = () => {
    if (decorateModeRef.current) return;
    setBowlMenuOpen(false);
    markDiscovered("rightWindow");
    playSunbeam();
    setSunPulseKey((k) => k + 1);
    spawnSunMotes("cottage", 62, 76);
    const p = partners.partner;
    const w = house?.weather?.partner;
    const t = formatClock(new Date(), p.timezone);
    const day = isDaylightTime(t);
    const wText = w ? ` · ${w.label}${w.tempC !== null ? ` ${w.tempC}°C` : ""}` : "";
    sayLocal(`${weatherEmoji(w?.kind, day)} ${p.cityLabel} · ${t}${wText} — ${p.name} is ${p.awakeStatus}`);
    if (selectedIsEgg) return;
    const curRoom = petRoomsRef.current.get(selectedPet.id) ?? selectedPet.room;
    if (curRoom !== "living") {
      requestMovePet(selectedPet.id, "living", { kind: "walk", point: POIS.homeWindow, arriveActivity: "basking", arriveFacing: "right", targetPoi: "homeWindow" });
    } else {
      commandPetWalk(selectedPet.id, POIS.homeWindow, { room: "living", speed: WALK_SPEED + 2, onArrive: "basking", arriveFacing: "right", targetPoi: "homeWindow" }, true);
    }
  };

  const onPondTap = () => {
    if (decorateModeRef.current) return;
    markDiscovered("pond");
    if (selectedIsEgg) {
      playSplash();
      spawnSplashes("cottage", POND_CENTER.x, POND_CENTER.y - 0.8);
      sayLocal(EGG_STAY_TEXT);
      onNotify(EGG_STAY_TEXT);
      return;
    }
    const curRoom = petRoomsRef.current.get(selectedPet.id) ?? selectedPet.room;
    if (curRoom !== "garden") {
      requestMovePet(selectedPet.id, "garden", { kind: "pond" });
      return;
    }
    if (motionsRef.current.get(selectedPet.id)?.inPond) {
      playSplash();
      spawnSplashes("cottage", POND_CENTER.x, POND_CENTER.y - 0.8);
      triggerPetHappy(selectedPet.id, 1000);
      sayLocal(SWIM_LINES[Math.floor(Math.random() * SWIM_LINES.length)]!);
      return;
    }
    playTap();
    sayLocal("Cannonball into the pond! 💧");
    commandPetWalk(selectedPet.id, POND_CENTER, { room: "garden", speed: RUN_SPEED - 2, onArrive: "swimming", arriveFacing: "left", targetPoi: "pond", intoPond: true }, true);
  };

  // -------------------- Placed Decor Tap Reactions (All 22 Items!) --------------------

  const onDecorTap = useCallback(
    (item: RoomItemDTO, roomId: RoomId, _slotId: string, anchorX: number, anchorY: number) => {
      bumpJiggle(`decor-${item.id}`);
      const key = item.itemKey;
      const wing = wingForRoom(roomId);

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
      if (key === "decor_moon_lantern") {
        playClick();
        setDecorToggles((prev) => {
          const next = !(prev.moonLanternOn ?? true);
          sayLocal(next ? "Moon lantern glowing softly! 🌙✨" : "Moon lantern dimmed.");
          return { ...prev, moonLanternOn: next };
        });
        return;
      }
      if (key === "decor_paper_lanterns") {
        playClick();
        setDecorToggles((prev) => {
          const next = !(prev.paperLanternsOn ?? true);
          sayLocal(next ? "Paper lanterns glowing warm! 🏮✨" : "Paper lanterns dimmed.");
          return { ...prev, paperLanternsOn: next };
        });
        return;
      }
      if (key === "decor_record_player") {
        playClick();
        const vinyl: VinylSongRecord | null = house?.vinylSong ?? null;
        const songUrl = safeHttpsUrl(vinyl?.url);
        setDecorToggles((prev) => {
          const next = !prev.recordPlaying;
          if (next) {
            startRecordPlayerMusic();
            if (vinyl && songUrl) {
              sayLocal(
                `Now spinning: ${vinyl.title}${vinyl.artist ? ` by ${vinyl.artist}` : ""} ♪`,
                { kind: "url", label: "Listen ♫", href: songUrl },
              );
            } else {
              sayLocal("♪ Playing cozy lo-fi tunes… ♫");
            }
          } else {
            stopRecordPlayerMusic();
            sayLocal("Vinyl paused. Quiet room time. 🎵");
          }
          return { ...prev, recordPlaying: next };
        });
        return;
      }
      if (key === "decor_tea_set" || key === "decor_tea_kettle") {
        playChirp();
        spawnSteam(wing, anchorX, anchorY);
        sayLocal(key === "decor_tea_kettle" ? "Copper kettle whistling softly! 🫖" : "Warm chamomile tea for two! 🍵");
        return;
      }
      if (key === "decor_birdbath") {
        playSplash();
        spawnSplashes(wing, anchorX, anchorY - 1.5);
        sayLocal("Gentle ripples in the stone birdbath! 💧");
        return;
      }
      if (key === "decor_telescope") {
        playChime();
        spawnStarSparkles(wing, anchorX, anchorY - 2.0);
        sayLocal("Spotted twinkling stars tonight! ✨", { kind: "journey", label: "Chapters 🔭" });
        return;
      }
      if (key === "decor_herb_box") {
        playRustle();
        spawnLeavesAt(wing, anchorX, anchorY);
        sayLocal("Fresh rosemary & mint leaves! 🌿");
        return;
      }
      if (key === "decor_corgi_cushion") {
        playSqueak();
        spawnRoomHearts(wing, anchorX, anchorY - 1.5, 3);
        sayLocal("So plush and bouncy! Perfect nap spot 🐶");
        return;
      }
      if (key === "decor_picnic_basket") {
        playBasketRustle();
        sayLocal("Ready for a picnic spread! 🧺", { kind: "pantry", label: "Pantry & Feast" });
        return;
      }
      if (key === "decor_plushie") {
        playSqueak();
        spawnRoomHearts(wing, anchorX, anchorY - 2.0, 2);
        sayLocal("*squeak squeak!* My mini twin! 🐥");
        return;
      }
      if (key === "decor_wall_vine") {
        playRustle();
        spawnLeavesAt(wing, anchorX, anchorY + 1.0);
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
      if (key === "decor_windchime") {
        playWindChime();
        sayLocal("*ting-a-ling!* Soft glass wind chime 🎐");
        return;
      }
      if (key === "decor_floatie") {
        playSplash();
        spawnSplashes("cottage", POND_CENTER.x, POND_CENTER.y - 0.8);
        if (roomId === "garden" && !selectedIsEgg) {
          commandPetWalk(selectedPet.id, POND_CENTER, { room: "garden", speed: RUN_SPEED - 2, onArrive: "swimming", arriveFacing: "left", targetPoi: "pond", intoPond: true }, true);
        } else {
          sayLocal("Bouncy ducky floatie! 🛟");
        }
        return;
      }
      playTap();
      sayLocal(`${item.name}! So cozy 💛`);
    },
    [
      bumpJiggle,
      commandPetWalk,
      house?.vinylSong,
      sayLocal,
      selectedIsEgg,
      selectedPet.id,
      spawnLeavesAt,
      spawnRoomHearts,
      spawnSplashes,
      spawnStarSparkles,
      spawnSteam,
    ],
  );

  // -------------------- Clocks, Weather & Badge Helpers --------------------

  const leftTime = formatClock(now, partners.you.timezone);
  const leftAwake = partners.you.awakeStatus === "awake";
  const leftDaylight = isDaylightTime(leftTime);
  const leftIsYou = partners.you.id === currentPartner.id;
  const leftWeather = house?.weather?.you ?? null;

  const rightTime = formatClock(now, partners.partner.timezone);
  const rightAwake = partners.partner.awakeStatus === "awake";
  const rightDaylight = isDaylightTime(rightTime);
  const rightIsYou = partners.partner.id === currentPartner.id;
  const rightWeather = house?.weather?.partner ?? null;

  const calHeader = safeCalendarHeader(countdown.phase, countdown.daysLeft, countdown.tripDay);
  const pendingAdoptionCanReveal = Boolean(house?.pendingAdoption?.canReveal);

  // Selected pet plate metrics (starter shows EXP bar; companions show bowls to grown!)
  const plateProgress = selectedPet.isStarter
    ? {
        pct:
          selectedPet.expForNextLevel > 0
            ? Math.min(100, (selectedPet.exp / selectedPet.expForNextLevel) * 100)
            : 0,
        label: `${selectedPet.isRadiant ? "👑" : ""}Lv.${selectedPet.level}`,
        ariaLabel: "EXP",
        max: selectedPet.expForNextLevel,
        val: selectedPet.exp,
      }
    : {
        pct: Math.min(100, (selectedPet.fullBowlsWithPet / COMPANION_GROWN_FULL_BOWLS) * 100),
        label: `${companionStageForBowls(selectedPet.fullBowlsWithPet) === "grown" ? "★ " : ""}${selectedName.slice(0, 8)}`,
        ariaLabel: "Growth bowls",
        max: COMPANION_GROWN_FULL_BOWLS,
        val: Math.min(COMPANION_GROWN_FULL_BOWLS, selectedPet.fullBowlsWithPet),
      };

  const showPlate =
    !selectedIsEgg &&
    !hatching &&
    !decorateMode &&
    !selUi?.isClimbing &&
    !(selVisualRoom === "living" && selUi?.activity === "napping" && selUi?.inBed) &&
    !(selVisualRoom === "garden" && selUi?.activity === "swimming" && selUi?.inPond);

  const hideBowlCarePipsNow = isStarterEgg || hatching || decorateMode || bowlMenuOpen || bowlPipsHiddenByPet;

  // Precompute stable wearable arrays per pet so memoized PetActorView skips idle re-renders
  const wearablesByPetId = useMemo(() => {
    const out = new Map<string, readonly PetWearableInput[]>();
    for (const pet of allPets) {
      const list: PetWearableInput[] = [];
      for (const key of [pet.equippedNeckKey, pet.equippedHeadKey]) {
        if (!key) continue;
        const item = roomItemsByKey.get(key);
        if (item && item.unlocked) list.push({ id: item.id, assetPath: item.assetPath });
      }
      out.set(pet.id, list);
    }
    return out;
  }, [allPets, roomItemsByKey]);

  // Render pets belonging to one wing
  const renderWingPets = (wing: WingId) =>
    allPets
      .filter((pet) => {
        const vr = petVisualUi[pet.id]?.visualRoom ?? (pet.isStarter && pet.stage === "egg" ? "living" : pet.room);
        return wingForRoom(vr) === wing;
      })
      .map((pet) => {
        const ui = petVisualUi[pet.id];
        const m = motionsRef.current.get(pet.id) ?? createInitialDuckState(roomHomePoint(pet.room));
        const vr = ui?.visualRoom ?? pet.room;
        const isEgg = pet.isStarter && (isStarterEgg || hatching);
        const isNapping = ui?.activity === "napping";
        const isInBed = vr === "living" && isNapping && Boolean(ui?.inBed);
        const isSwimming = vr === "garden" && ui?.activity === "swimming" && Boolean(ui?.inPond);
        const isWalking = ui?.activity === "walking";
        const isEating = ui?.activity === "eating";
        const isZooming = Boolean(ui?.isZooming);
        const isClimbing = Boolean(ui?.isClimbing);
        const happy = Boolean(petHappy[pet.id]);
        const sleepy =
          !isEgg &&
          !happy &&
          !isSwimming &&
          !isClimbing &&
          (isNapping || (pet.isStarter && (petMood === "sleepy" || petMood === "hibernating")));
        const pose: PetSpritePose =
          isEgg ? "idle" : happy || isZooming || isSwimming ? "happy" : sleepy && pet.species !== "duck" ? "sleep" : isWalking || isClimbing ? (pet.species === "duck" ? "idle" : "move") : "idle";
        const effectiveStage = pet.isStarter && hatching ? "egg" : pet.stage;
        const hopKey = petHopKeys[pet.id] ?? 0;

        const motionClass =
          pet.isStarter && hatching
            ? "animate-[mw-wobble_.6s_ease-in-out_infinite]"
            : isEgg && hopKey > 0
              ? "animate-[mw-wobble_.7s_ease-in-out_1]"
              : isSwimming
                ? "animate-[mw-swim-bob_2.4s_ease-in-out_infinite]"
                : isInBed
                  ? "animate-[mw-nap-breathe_3.4s_ease-in-out_infinite]"
                  : isNapping
                    ? "animate-[mw-floor-nap_3.6s_ease-in-out_infinite]"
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

        const anchor = petAnchorAt(pet.species, effectiveStage, m.pos.x, m.pos.y);

        return (
          <PetActorView
            key={pet.id}
            outerRef={getPetRefObj(pet.id)}
            species={pet.species}
            coat={pet.coat}
            stage={effectiveStage}
            pose={pose}
            facing={ui?.facing ?? m.facing}
            x={anchor.x}
            bottom={anchor.bottom}
            zIndex={isInBed ? depthZ(77.6) : isSwimming ? depthZ(35.8) : depthZ(m.pos.y)}
            name={petLabel(pet)}
            hatching={pet.isStarter && hatching}
            sleepy={sleepy}
            hibernating={pet.isStarter && petMood === "hibernating"}
            radiant={pet.isRadiant}
            reducedMotion={reducedMotion}
            isWalking={isWalking}
            isZooming={isZooming}
            isClimbing={isClimbing}
            isNapping={isNapping}
            isInBed={isInBed}
            isSwimming={isSwimming}
            hopKey={hopKey}
            motionClassName={motionClass}
            decorateMode={decorateMode}
            equippedHats={wearablesByPetId.get(pet.id) ?? EMPTY_WEARABLES}
            hearts={petHearts[pet.id] ?? EMPTY_HEARTS}
            showZzz={sleepy}
            testIdPrefix={pet.id}
            ariaLabel={isEgg ? "Tap or rub the egg" : `Interact with ${petLabel(pet)} (${SPECIES_CATALOG[pet.species].label})`}
            onPointerDown={onPetPointerDown(pet)}
            onPointerMove={onPetPointerMove(pet)}
            onPointerUp={onPetPointerUp(pet)}
            onPointerCancel={onPetPointerCancel}
            onClick={() => {
              if (decorateModeRef.current) return;
              if (Date.now() - lastPetPointerUpAtRef.current < 150) return;
              handlePetSimpleTap(pet);
            }}
          >
            {pet.id === selectedPet.id && pops.length > 0
              ? pops.map((p, i) => (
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
                ))
              : null}
          </PetActorView>
        );
      });

  const blockHotspots = decorateMode || Boolean(armedTreatId);
  const hotspotBlockClass = blockHotspots ? "pointer-events-none" : "";

  // Render hidden gift sparkle badges for unfound gifts meant for the viewer on this wing
  const renderHiddenGifts = (wing: WingId) =>
    hiddenGifts
      .filter((g) => g.isForViewer && !g.foundAt && wingForRoom(g.room) === wing)
      .map((gift) => {
        const pt = resolveGiftCoords(gift.room, gift.hotspotKey);
        return (
          <button
            key={gift.id}
            type="button"
            data-hidden-gift={gift.id}
            disabled={revealingGiftId === gift.id}
            onClick={(e) => {
              e.stopPropagation();
              void onHiddenGiftTap(gift);
            }}
            aria-label={`Discover hidden gift in ${ROOMS[gift.room].label}`}
            title="Psst! Tap to open a hidden gift!"
            className={`absolute grid h-[30px] w-[30px] -translate-x-1/2 -translate-y-1/2 cursor-pointer place-items-center rounded-full border-[1.5px] border-ink bg-[#FFF9E6]/95 text-[14px] shadow-[0_2px_0_var(--color-ink)] animate-[mw-gift-wiggle_1.8s_ease-in-out_infinite] outline-none focus-visible:ring-2 focus-visible:ring-yolk ${
              decorateMode ? "pointer-events-none opacity-40" : hotspotBlockClass
            }`}
            style={{ left: `${pt.x}%`, top: `${pt.y}%`, zIndex: 990 }}
          >
            <span aria-hidden="true">🎁</span>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -top-1.5 -right-1 text-[9px] text-yolk animate-[mw-sparkle_1.4s_ease-in-out_infinite]"
            >
              ✦
            </span>
          </button>
        );
      });

  // Render Decorate Mode slot badges for one wing
  const renderDecorateBadges = (wing: WingId) => {
    if (!decorateMode) return null;
    const wingRooms = ALL_WING_ROOMS[wing];
    return (
      <>
        {wingRooms.flatMap((floorId) =>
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
                  style={{ left: `${pt.x}%`, top: `${pt.y}%`, transform: "translate(-50%, -50%)", zIndex: 1100 }}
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
        {wing === "cottage" ? (
          <div
            data-shelf-badge-strip="true"
            className="absolute flex items-center gap-[6px] rounded-[12px] border-[1.5px] border-ink/80 bg-[#FFFDF5]/92 px-1.5 py-1 shadow-[0_2px_0_rgba(74,63,53,0.22)]"
            style={{ left: "44.2%", top: "69.5%", transform: "translate(-50%, -50%)", zIndex: 1110 }}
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
                    className={`relative grid h-[32px] w-[32px] min-h-[32px] min-w-[32px] cursor-pointer place-items-center rounded-[8px] border-2 border-dashed transition-transform active:scale-95 ${
                      occupied ? "border-terracotta bg-butter/85 text-ink" : "border-ink bg-cream text-ink hover:bg-[#FFF5D6]"
                    }`}
                  >
                    <span className="font-pixel text-[11px] leading-none font-black">{occupied ? "✎" : "+"}</span>
                    <span aria-hidden="true" className="pointer-events-none absolute right-[2px] bottom-[1px] font-pixel text-[9px] leading-none text-ink/55">
                      {shelfIdx + 1}
                    </span>
                  </button>
                );
              })}
          </div>
        ) : null}
      </>
    );
  };

  // Render transient room particles filtered to one wing
  const renderWingParticles = (wing: WingId) => (
    <>
      {ripples
        .filter((r) => r.wing === wing)
        .map((r) => (
          <span
            key={r.id}
            aria-hidden="true"
            className="pointer-events-none absolute h-[2.4%] w-[8.5%] rounded-[50%] border-2 border-yolk bg-butter/30 animate-[mw-ripple_.7s_ease-out_forwards]"
            style={{ left: `${r.x}%`, top: `${r.y}%`, zIndex: Math.max(200, depthZ(r.y) - 5) }}
          />
        ))}
      {arrivalPuffs
        .filter((p) => p.wing === wing)
        .map((p) => (
          <span
            key={p.id}
            aria-hidden="true"
            className="pointer-events-none absolute flex aspect-square w-[10%] items-center justify-center rounded-full border-2 border-yolk bg-[#FFF9E6]/65 text-[15px] text-yolk animate-[mw-arrival-puff_.65s_ease-out_forwards] [text-shadow:0_0_4px_#fff]"
            style={{ left: `${p.x}%`, top: `${p.y}%`, zIndex: 980 }}
          >
            ✦
          </span>
        ))}
      {roomHearts
        .filter((h) => h.wing === wing)
        .map((h) => (
          <span
            key={h.id}
            aria-hidden="true"
            className="pointer-events-none absolute animate-[mw-heart_1.1s_ease-out_forwards] text-[clamp(12px,3.4vw,15px)] text-terracotta"
            style={{ left: `${h.x}%`, top: `${h.y}%`, zIndex: 965, ["--drift" as string]: `${h.dx ?? 0}px` }}
          >
            <PixelHeart />
          </span>
        ))}
      {leaves
        .filter((l) => l.wing === wing)
        .map((l) => (
          <span
            key={l.id}
            aria-hidden="true"
            className="pointer-events-none absolute h-[1.1%] w-[2.4%] rounded-[2px] border border-ink/40 animate-[mw-leaf_1.35s_ease-in-out_forwards]"
            style={{
              left: `${l.x}%`,
              top: `${l.y}%`,
              backgroundColor: l.color,
              animationDelay: `${l.delay ?? 0}ms`,
              zIndex: 955,
              ["--dx" as string]: `${l.dx ?? 0}px`,
            }}
          />
        ))}
      {steams
        .filter((s) => s.wing === wing)
        .map((s) => (
          <span
            key={s.id}
            aria-hidden="true"
            className="pointer-events-none absolute h-[0.95%] w-[1.2%] rounded-full bg-cream/90 animate-[mw-steam_1.05s_ease-out_forwards]"
            style={{
              left: `${s.x}%`,
              top: `${s.y}%`,
              animationDelay: `${s.delay ?? 0}ms`,
              zIndex: 958,
              ["--dx" as string]: `${s.dx ?? 0}px`,
            }}
          />
        ))}
      {sunMotes
        .filter((m) => m.wing === wing)
        .map((m) => (
          <span
            key={m.id}
            aria-hidden="true"
            className="pointer-events-none absolute aspect-square w-[1.0%] rounded-[1px] bg-[#FFF5B2] animate-[mw-mote_2s_ease-out_forwards] shadow-[0_0_4px_#FFE878]"
            style={{
              left: `${m.x}%`,
              top: `${m.y}%`,
              animationDelay: `${m.delay ?? 0}ms`,
              zIndex: 950,
              ["--dx" as string]: `${m.dx ?? 0}px`,
              ["--dy" as string]: `${m.dy ?? 0}px`,
            }}
          />
        ))}
      {dust
        .filter((d) => d.wing === wing)
        .map((d) => (
          <span
            key={d.id}
            aria-hidden="true"
            className="pointer-events-none absolute h-[0.8%] w-[1.8%] rounded-[2px] bg-[#E8D5B5] animate-[mw-dust_.5s_ease-out_forwards]"
            style={{
              left: `${d.x}%`,
              top: `${d.y}%`,
              zIndex: Math.max(10, depthZ(d.y) - 2),
              ["--dx" as string]: `${d.dx ?? 0}px`,
            }}
          />
        ))}
      {zoomSparkles
        .filter((s) => s.wing === wing)
        .map((s) => (
          <span
            key={s.id}
            aria-hidden="true"
            className="pointer-events-none absolute text-[11px] text-yolk animate-[mw-zoom-sparkle_.5s_ease-out_forwards] [text-shadow:0_0_2px_#fff]"
            style={{ left: `${s.x}%`, top: `${s.y}%`, zIndex: Math.max(10, depthZ(s.y) - 2) }}
          >
            ✦
          </span>
        ))}
      {crumbs
        .filter((c) => c.wing === wing)
        .map((c) => (
          <span
            key={c.id}
            aria-hidden="true"
            className="pointer-events-none absolute aspect-square w-[0.95%] rounded-[1px] border border-ink/35 animate-[mw-crumb_.62s_ease-out_forwards]"
            style={{
              left: `${c.x}%`,
              top: `${c.y}%`,
              backgroundColor: c.color,
              zIndex: 960,
              ["--dx" as string]: `${c.dx ?? 0}px`,
            }}
          />
        ))}
      {splashes
        .filter((sp) => sp.wing === wing)
        .map((sp) => (
          <span
            key={sp.id}
            aria-hidden="true"
            className="pointer-events-none absolute aspect-square w-[1.25%] rounded-[2px] border border-white/70 bg-[#9AE5F3] animate-[mw-splash-drop_.7s_ease-out_forwards]"
            style={{ left: `${sp.x}%`, top: `${sp.y}%`, zIndex: 960, ["--dx" as string]: `${sp.dx ?? 0}px` }}
          />
        ))}
      {starSparkles
        .filter((st) => st.wing === wing)
        .map((st) => (
          <span
            key={st.id}
            aria-hidden="true"
            className="pointer-events-none absolute text-[13px] text-[#FFF7BA] animate-[mw-star-twinkle_1.35s_ease-out_forwards] [text-shadow:0_0_5px_#FFD54F]"
            style={{ left: `${st.x}%`, top: `${st.y}%`, animationDelay: `${st.delay ?? 0}ms`, zIndex: 960 }}
          >
            ✦
          </span>
        ))}
      {dragTreat && dragTreat.wing === wing ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute aspect-square w-[2.6%] -translate-x-1/2 -translate-y-1/2 rounded-[3px] border-[1.5px] border-ink bg-yolk shadow-[0_2px_0_rgba(74,63,53,.4)]"
          style={{ left: `${dragTreat.pos.x}%`, top: `${dragTreat.pos.y}%`, zIndex: 995 }}
        />
      ) : null}
      {tossedTreats
        .filter((t) => t.wing === wing)
        .map((t) => (
          <span
            key={t.id}
            aria-hidden="true"
            data-tossed-treat={t.petId}
            className="pointer-events-none absolute aspect-square w-[2.2%] rounded-[3px] border-[1.5px] border-ink bg-yolk shadow-[0_1px_0_rgba(74,63,53,.35)] animate-[mw-treat-bounce_.4s_ease-out_forwards]"
            style={{ left: `${t.pos.x}%`, top: `${t.pos.y}%`, zIndex: Math.max(10, depthZ(t.pos.y) - 2) }}
          />
        ))}
    </>
  );

  // Selected pet floating plate + speech bubble (rendered inside the owning wing wrapper)
  const renderSelectedOverlay = (wing: WingId) => {
    if (selVisualWing !== wing) return null;
    return (
      <>
        {showPlate ? (
          <button
            ref={plateRef}
            type="button"
            data-duck-exp-plate="true"
            onPointerDown={(e) => {
              e.stopPropagation();
              if (plateResetTimerRef.current) clearTimeout(plateResetTimerRef.current);
              platePointerDownRef.current = true;
            }}
            onPointerCancel={() => {
              if (plateResetTimerRef.current) clearTimeout(plateResetTimerRef.current);
              platePointerDownRef.current = false;
            }}
            onPointerUp={() => {
              if (plateResetTimerRef.current) clearTimeout(plateResetTimerRef.current);
              plateResetTimerRef.current = setTimeout(() => {
                platePointerDownRef.current = false;
                plateResetTimerRef.current = null;
              }, 500);
            }}
            onClick={(e) => {
              e.stopPropagation();
              if (plateResetTimerRef.current) clearTimeout(plateResetTimerRef.current);
              const hadDown = platePointerDownRef.current;
              platePointerDownRef.current = false;
              const pointerType = "pointerType" in e.nativeEvent ? (e.nativeEvent as PointerEvent).pointerType : "";
              if ((e.detail > 0 || Boolean(pointerType)) && !hadDown) return;
              setBowlMenuOpen(false);
              playTap();
              onOpenSheet("pet");
            }}
            aria-label={`${selectedName}, ${plateProgress.label}. Open pet status.`}
            className={`absolute flex min-h-[24px] cursor-pointer items-start justify-center pt-[2px] outline-none select-none focus-visible:rounded-[8px] focus-visible:ring-2 focus-visible:ring-yolk ${
              blockHotspots ? "pointer-events-none" : "pointer-events-auto"
            }`}
            style={{ left: "10px", top: "10px", zIndex: 1035 }}
          >
            <span
              key={`exp-${expPulseKey}`}
              className={`inline-flex items-center gap-[4px] rounded-[7px] border-[1.5px] border-ink bg-[#FFFDF5]/95 px-[5px] py-[2px] shadow-[0_1.5px_0_var(--color-ink)] ${
                expPulseKey > 0 ? "animate-[mw-exp-shimmer_.9s_ease-out] motion-reduce:animate-none" : ""
              }`}
            >
              <span className="max-w-[60px] truncate text-[9px] leading-none font-black whitespace-nowrap text-ink tabular-nums">
                {plateProgress.label}
              </span>
              <span
                role="progressbar"
                aria-label={plateProgress.ariaLabel}
                aria-valuemin={0}
                aria-valuemax={plateProgress.max}
                aria-valuenow={plateProgress.val}
                className="relative h-[6px] w-[38px] overflow-hidden rounded-[3px] border border-ink bg-[#E8EEDB]"
              >
                <span
                  className="block h-full bg-[linear-gradient(90deg,#8BB985,#F4C95D)] transition-[width] duration-500 ease-[cubic-bezier(.22,1,.36,1)] motion-reduce:transition-none"
                  style={{ width: `${plateProgress.pct}%` }}
                />
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 bg-[repeating-linear-gradient(90deg,transparent_0_6px,rgba(74,63,53,.14)_6px_7px)]"
                />
              </span>
            </span>
          </button>
        ) : null}

        {!decorateMode ? (
          <div
            ref={bubbleRef}
            key={bubbleKey}
            aria-live="polite"
            data-duck-bubble="true"
            className={`absolute z-[1040] max-w-[min(216px,58%)] animate-[mw-fade-in_.2s_ease-out] ${
              bubbleCta && !blockHotspots ? "pointer-events-auto" : "pointer-events-none"
            }`}
            style={{ left: "10px", top: "10px" }}
          >
            <div className="relative flex flex-col items-center gap-1 rounded-[9px] border-[1.5px] border-ink bg-[#FFFDF5]/95 px-2 py-[3px] text-center text-[9.5px] leading-tight font-bold text-ink shadow-[0_2px_0_rgba(74,63,53,0.2)]">
              <span className="line-clamp-2 break-words">{bubbleText}</span>
              {bubbleCta ? (
                bubbleCta.kind === "url" ? (
                  <a
                    href={bubbleCta.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="rounded-full border-[1.5px] border-ink bg-butter px-2.5 py-0.5 text-[10px] font-extrabold text-ink shadow-[0_1px_0_var(--color-ink)]"
                  >
                    {bubbleCta.label}
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setTransientVisible(false);
                      playTap();
                      if (bubbleCta.kind === "decorate") {
                        onToggleDecorate(true);
                      } else if (bubbleCta.kind === "gifts") {
                        if (bubbleCta.room && bubbleCta.hotspotKey) {
                          onHideGiftAt?.(bubbleCta.room, bubbleCta.hotspotKey);
                        }
                        onOpenSheet("gifts");
                      } else {
                        onOpenSheet(bubbleCta.kind);
                      }
                    }}
                    className="rounded-full border-[1.5px] border-ink bg-butter px-2.5 py-0.5 text-[10px] font-extrabold text-ink shadow-[0_1px_0_var(--color-ink)] active:translate-y-[1px]"
                  >
                    {bubbleCta.label}
                  </button>
                )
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
              top: `${wingYToWrapperPct(FLOOR_BANDS[selVisualRoom].yMin)}%`,
              height: `${wingYToWrapperPct(FLOOR_BANDS[selVisualRoom].yMax) - wingYToWrapperPct(FLOOR_BANDS[selVisualRoom].yMin)}%`,
            }}
          >
            <ConfettiBurst key={activeConfettiKey} originY="45%" />
          </div>
        ) : null}
      </>
    );
  };

  // Wing doorway edge portal pills (hidden when both wings sit side-by-side on desktop)
  const renderEdgePortals = (wing: WingId) =>
    blockHotspots || sideBySide
      ? null
      : ALL_WING_ROOMS[wing].map((r) => {
          const p = PORTAL_EDGE_LABELS[r];
          const sideClass = p.side === "right" ? "right-1" : "left-1";
          return (
            <button
              key={`edge-portal-${r}`}
              type="button"
              data-portal={`edge-${r}`}
              onClick={(e) => {
                e.stopPropagation();
                onWingPortalTap(r, p.targetRoom);
              }}
              aria-label={`Go to ${ROOMS[p.targetRoom].label}`}
              className={`absolute ${sideClass} z-[1025] -translate-y-1/2 cursor-pointer rounded-full border-[1.5px] border-ink bg-[#FFF9E6]/92 px-2 py-0.5 text-[9px] font-black whitespace-nowrap text-ink shadow-[0_1.5px_0_var(--color-ink)] backdrop-blur-[1px] transition hover:bg-butter active:scale-95`}
              style={{ top: `${wingYToWrapperPct(p.yPct)}%` }}
            >
              {p.label}
            </button>
          );
        });

  const renderFloorMarkers = (wing: WingId) => {
    const list = wing === "cottage" ? STACKED_FLOOR_ORDER : ANNEX_FLOOR_ORDER;
    return list.map((fm) => {
      const hasPetHere = allPets.some(
        (pet) => (petVisualUi[pet.id]?.visualRoom ?? pet.room) === fm.id,
      );
      const isSelectedHere = selVisualRoom === fm.id;
      const partnerHere = Boolean(partnerPresence?.online && partnerPresence.room === fm.id);
      return (
        <div
          key={`marker-${fm.id}`}
          data-floor-marker={fm.id}
          aria-hidden={!partnerHere}
          className={`pointer-events-none absolute left-1.5 z-[1020] inline-flex -translate-y-1/2 items-center gap-1 rounded-[6px] border px-1 py-0.5 font-pixel text-[9px] leading-none tracking-tight ${
            isSelectedHere
              ? "border-ink/55 bg-[#FFF9E6]/92 text-ink shadow-[0_1px_0_rgba(74,63,53,0.12)]"
              : "border-ink/15 bg-[#EEF6EB]/80 text-ink/50"
          }`}
          style={{ top: `${wingYToWrapperPct(FLOOR_BANDS[fm.id].centerY)}%` }}
        >
          <span>{fm.floor}</span>
          {hasPetHere ? <span className={`inline-block h-1.5 w-1.5 rounded-full ${isSelectedHere ? "bg-terracotta" : "bg-sage-deep"}`} /> : null}
          {partnerHere && partnerPresence ? (
            <span
              data-partner-room-presence={fm.id}
              title={`${partnerPresence.name} is viewing ${ROOMS[fm.id].label}`}
              className="inline-flex items-center gap-0.5 rounded-full border border-emerald-700 bg-[#E6F8EB] pr-1 pl-0.5 py-[1px] font-sans text-[8.5px] font-extrabold text-emerald-900 shadow-[0_1px_0_rgba(22,101,52,0.25)]"
            >
              <PixelImg
                src={AVATAR_ASSET_PATH[partnerPresence.avatarKey] ?? AVATAR_ASSET_PATH.lily}
                alt=""
                className="pixelated h-3.5 w-3.5 rounded-full"
              />
              <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
            </span>
          ) : null}
        </div>
      );
    });
  };

  const renderLiveEmoteBurst = (wing: WingId) => {
    if (!liveEmoteBurst || liveEmoteBurst.wing !== wing) return null;
    const emoji = EMOTE_EMOJI[liveEmoteBurst.emote] ?? "💛";
    const band = FLOOR_BANDS[liveEmoteBurst.room] ?? FLOOR_BANDS.living;
    const topPct = wingYToWrapperPct(band.centerY);
    const first = liveEmoteBurst.actorName.split(/\s+/)[0] || liveEmoteBurst.actorName;
    return (
      <div
        key={`live-emote-${liveEmoteBurst.id}`}
        data-live-emote-burst="true"
        aria-live="polite"
        className="pointer-events-none absolute inset-x-0 z-[1090] flex flex-col items-center"
        style={{ top: `${topPct}%`, transform: "translateY(-50%)" }}
      >
        <div className="relative h-10 w-36">
          {[0, 1, 2, 3, 4].map((i) => (
            <span
              key={i}
              aria-hidden="true"
              className="absolute bottom-0 text-[20px] animate-[mw-heart_1.5s_ease-out_forwards]"
              style={{
                left: `${22 + i * 14}%`,
                animationDelay: `${i * 90}ms`,
                ["--drift" as string]: `${(i - 2) * 18}px`,
              }}
            >
              {emoji}
            </span>
          ))}
        </div>
        <span className="mt-1 inline-flex animate-[mw-pop-in_.22s_ease-out] items-center gap-1.5 rounded-full border-2 border-ink bg-[#FFF9E6]/96 px-2.5 py-1 text-[11px] font-extrabold text-ink shadow-[0_2px_0_var(--color-ink)]">
          <PixelImg
            src={AVATAR_ASSET_PATH[liveEmoteBurst.actorAvatarKey] ?? AVATAR_ASSET_PATH.lily}
            alt=""
            className="pixelated h-4 w-4 rounded-full"
          />
          <span>
            {first} sent {emoji}
          </span>
        </span>
      </div>
    );
  };

  // -------------------- West Wing Panel (`cottage`) --------------------
  const cottagePanel = (
    <div
      ref={(el) => {
        wingWrapRefs.current.cottage = el;
      }}
      data-wing-panel="cottage"
      data-cottage-stage="true"
      aria-hidden={!sideBySide && activeWing !== "cottage"}
      onContextMenu={(e) => e.preventDefault()}
      className="mw-no-callout relative isolate z-0 w-full shrink-0 overflow-clip select-none"
      style={{
        aspectRatio: `100 / ${COTTAGE_ZOOM.containerAspectPct}`,
        background: ROOM_BACKDROP,
        WebkitTouchCallout: "none",
      }}
    >
      {renderFloorMarkers("cottage")}
      {renderEdgePortals("cottage")}

      <div
        ref={(el) => {
          wingPlaneRefs.current.cottage = el;
        }}
        onPointerDown={onWingPointerDown("cottage")}
        onPointerMove={onWingPointerMove("cottage")}
        onPointerUp={onWingPointerUp("cottage")}
        onPointerCancel={onWingPointerCancel}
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
        <PixelImg
          src={COTTAGE_IMAGE}
          alt="West Wing: Conservatory, Attic Loft, and Living Room"
          fetchPriority="high"
          decoding="sync"
          draggable={false}
          onContextMenu={(e) => e.preventDefault()}
          data-floor-layer="true"
          className="mw-no-callout pixelated pointer-events-auto absolute inset-0 h-full w-full select-none"
          style={{ WebkitTouchCallout: "none" }}
        />

        {STACKED_FLOOR_ORDER.map((fm) => (
          <div
            key={`band-${fm.id}`}
            data-floor-id={fm.id}
            aria-label={ROOMS[fm.id].label}
            className="pointer-events-none absolute inset-x-0"
            style={{ top: `${FLOOR_BANDS[fm.id].yMin}%`, height: `${FLOOR_BANDS[fm.id].yMax - FLOOR_BANDS[fm.id].yMin}%` }}
          />
        ))}

        {/* 1F Sunbeam */}
        <div
          key={`sun-${sunPulseKey}`}
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 ${
            sunPulseKey > 0 ? "animate-[mw-sunbeam_2.2s_ease-out_forwards]" : rightDaylight ? "opacity-[0.18]" : "opacity-[0.04]"
          }`}
          style={{
            zIndex: 660,
            background: rightDaylight
              ? "linear-gradient(218deg, rgba(255,232,128,0.88) 8%, rgba(255,238,162,0.5) 42%, rgba(255,243,184,0.06) 76%)"
              : "linear-gradient(218deg, rgba(164,186,232,0.65) 8%, rgba(120,145,204,0.28) 42%, rgba(90,115,175,0.04) 76%)",
            clipPath: "polygon(64.3% 67.4%, 72.2% 77.2%, 57.5% 86.5%, 43.0% 82.0%)",
          }}
        />

        {/* Calendar Wall Layer */}
        <div
          key={`cal-layer-${jiggleKeys.calendar ?? 0}`}
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 ${jiggleKeys.calendar ? "animate-[mw-cal-bounce_.48s_ease-out]" : ""}`}
          style={{ zIndex: 690, transformOrigin: "56.28% 67.6%" }}
        >
          <PixelImg src={HOUSE_LAYER_CALENDAR} alt="" draggable={false} className="mw-no-callout pixelated h-full w-full select-none" />
        </div>

        {/* Bed front rim over napping duck */}
        <PixelImg
          src={HOUSE_LAYER_BED_RIM}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="mw-no-callout pixelated pointer-events-none absolute inset-0 h-full w-full select-none"
          style={{ zIndex: 782 }}
        />

        {/* Potted Plant Layer */}
        <div
          key={`plant-layer-${jiggleKeys.plant ?? 0}`}
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 ${jiggleKeys.plant ? "animate-[mw-plant-rustle_.55s_ease-out]" : ""}`}
          style={{ zIndex: depthZ(84.67), transformOrigin: "71.96% 84.67%" }}
        >
          <PixelImg src={HOUSE_LAYER_PLANT} alt="" draggable={false} className="mw-no-callout pixelated h-full w-full select-none" />
        </div>

        {/* Left Timezone Window + Live Weather Overlay */}
        <button
          type="button"
          onClick={onLeftWindowTap}
          aria-label={`Check ${partners.you.cityLabel} window (${partners.you.name}, ${leftTime})`}
          className={`absolute cursor-pointer outline-none ${hotspotBlockClass}`}
          style={{
            left: `${ROOM_HOTSPOTS.leftWindow.left}%`,
            top: `${ROOM_HOTSPOTS.leftWindow.top}%`,
            width: `${ROOM_HOTSPOTS.leftWindow.width}%`,
            height: `${ROOM_HOTSPOTS.leftWindow.height}%`,
            zIndex: 668,
          }}
        >
          <WindowWeatherOverlay weather={leftWeather} daylight={leftDaylight} clipPath={LEFT_WINDOW_GLASS_CLIP} side="left" reducedMotion={reducedMotion} />
          {!decorateMode ? (
            <span
              data-window-clock="left"
              className="absolute bottom-[calc(100%+4px)] left-[48%] inline-flex w-max max-w-[186px] -translate-x-1/2 items-center gap-[3px] rounded-[6px] border-[1.5px] border-ink bg-[#FFFDF5]/95 px-[4.5px] py-[2.5px] text-[9px] leading-none font-extrabold whitespace-nowrap text-ink shadow-[0_1.5px_0_var(--color-ink)] transition-opacity duration-150 select-none"
            >
              <span aria-hidden="true" className={`inline-block h-[5px] w-[5px] shrink-0 rounded-full border border-ink ${leftAwake ? "bg-sage-deep" : "bg-[#7D8FB8]"}`} />
              <span className="max-w-[68px] truncate uppercase">{partners.you.cityLabel}</span>
              <span className="tabular-nums">{leftTime}</span>
              <span aria-hidden="true" className="text-[9px]">
                {weatherEmoji(leftWeather?.kind, leftDaylight)}
                {leftWeather?.tempC !== null && leftWeather?.tempC !== undefined ? ` ${leftWeather.tempC}°` : ""}
              </span>
              {leftIsYou ? <span className="rounded-[3px] bg-ink px-[2.5px] py-[1px] text-[9px] font-black leading-none text-cream">YOU</span> : null}
            </span>
          ) : null}
          {snowBurst ? (
            <span key={snowBurst.id} aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden" style={{ clipPath: LEFT_WINDOW_GLASS_CLIP }}>
              {snowBurst.flakes.map((f, i) => (
                <span
                  key={i}
                  className="absolute -top-1 rounded-[1px] bg-white animate-[mw-snow_2.1s_linear_forwards] shadow-[0_0_2px_rgba(255,255,255,.9)]"
                  style={{ left: `${f.x}%`, width: `${f.size}px`, height: `${f.size}px`, animationDelay: `${f.delay}ms`, ["--dx" as string]: `${f.dx}px` }}
                />
              ))}
            </span>
          ) : null}
          {!discovered.leftWindow && !decorateMode ? <AmbientGlint x={46} y={42} delayMs={600} /> : null}
        </button>

        <PixelImg
          src={HOUSE_LAYER_LEFT_WINDOW_FRAME}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="mw-no-callout pixelated pointer-events-none absolute inset-0 h-full w-full select-none"
          style={{ zIndex: 685 }}
        />

        {/* Right Timezone Window + Live Weather Overlay */}
        <button
          type="button"
          onClick={onRightWindowTap}
          aria-label={`Check ${partners.partner.cityLabel} window (${partners.partner.name}, ${rightTime})`}
          className={`absolute cursor-pointer outline-none ${hotspotBlockClass}`}
          style={{
            left: `${ROOM_HOTSPOTS.rightWindow.left}%`,
            top: `${ROOM_HOTSPOTS.rightWindow.top}%`,
            width: `${ROOM_HOTSPOTS.rightWindow.width}%`,
            height: `${ROOM_HOTSPOTS.rightWindow.height}%`,
            zIndex: 668,
          }}
        >
          <WindowWeatherOverlay weather={rightWeather} daylight={rightDaylight} clipPath={RIGHT_WINDOW_GLASS_CLIP} side="right" reducedMotion={reducedMotion} />
          {!decorateMode ? (
            <span
              data-window-clock="right"
              className="absolute bottom-[calc(100%+4px)] left-[52%] inline-flex w-max max-w-[186px] -translate-x-1/2 items-center gap-[3px] rounded-[6px] border-[1.5px] border-ink bg-[#FFFDF5]/95 px-[4.5px] py-[2.5px] text-[9px] leading-none font-extrabold whitespace-nowrap text-ink shadow-[0_1.5px_0_var(--color-ink)] transition-opacity duration-150 select-none"
            >
              <span aria-hidden="true" className={`inline-block h-[5px] w-[5px] shrink-0 rounded-full border border-ink ${rightAwake ? "bg-sage-deep" : "bg-[#7D8FB8]"}`} />
              <span className="max-w-[68px] truncate uppercase">{partners.partner.cityLabel}</span>
              <span className="tabular-nums">{rightTime}</span>
              <span aria-hidden="true" className="text-[9px]">
                {weatherEmoji(rightWeather?.kind, rightDaylight)}
                {rightWeather?.tempC !== null && rightWeather?.tempC !== undefined ? ` ${rightWeather.tempC}°` : ""}
              </span>
              {rightIsYou ? <span className="rounded-[3px] bg-ink px-[2.5px] py-[1px] text-[9px] font-black leading-none text-cream">YOU</span> : null}
            </span>
          ) : null}
          {sunPulseKey > 0 ? (
            <span aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden" style={{ clipPath: RIGHT_WINDOW_GLASS_CLIP }}>
              <span
                key={`glow-${sunPulseKey}`}
                className={`absolute inset-0 block h-full w-full animate-[mw-sunbeam_1.8s_ease-out_forwards] ${rightDaylight ? "bg-[#FFF2A8]" : "bg-[#B8CCF5]/65"}`}
              />
            </span>
          ) : null}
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
            className={`absolute cursor-pointer touch-manipulation outline-none transition-[transform,opacity] duration-150 hover:scale-110 active:scale-95 ${hotspotBlockClass}`}
            style={{ left: `${PROMPT_ENVELOPE_ANCHOR.x}%`, top: `${PROMPT_ENVELOPE_ANCHOR.y}%`, transform: "translate(-50%, -50%)", zIndex: 765 }}
          >
            <span className="relative grid h-[28px] w-[28px] place-items-center rounded-[6px] border-[1.5px] border-ink bg-[#FFFDF5] shadow-[0_2px_0_var(--color-ink)] animate-[mw-envelope-bob_2.1s_ease-in-out_infinite]">
              <PixelEnvelope />
              <span aria-hidden="true" className="absolute -top-1 -right-1 h-2 w-2 rounded-full border border-ink bg-terracotta" />
            </span>
          </button>
        ) : null}

        {/* Wall Calendar Badge */}
        <button
          type="button"
          onClick={() => {
            if (decorateModeRef.current) return;
            setBowlMenuOpen(false);
            markDiscovered("calendar");
            bumpJiggle("calendar");
            playTap();
            onOpenSheet("quests");
          }}
          aria-label={`Open Calendar and Daily Quests (${calHeader}, ${couple.currentStreak} day streak)`}
          className={`absolute cursor-pointer outline-none ${hotspotBlockClass}`}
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
              className="absolute top-1/2 left-1/2 flex w-[50px] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[5px] border-[1.5px] border-ink bg-[#FFFDF5] shadow-[0_1.5px_0_var(--color-ink)] transition-opacity duration-150 select-none"
            >
              <span className="flex items-center justify-center border-b border-ink bg-terracotta px-[2px] py-[2px] text-[9px] leading-none font-black whitespace-nowrap text-cream tabular-nums">
                {calHeader}
              </span>
              <span
                className={`flex flex-col items-center justify-center gap-[1px] px-[2px] py-[2px] text-[9px] leading-none font-extrabold whitespace-nowrap tabular-nums ${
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
        </button>

        {/* Wooden Wall Shelf + Souvenirs */}
        <button
          type="button"
          onClick={() => {
            if (decorateModeRef.current) return;
            markDiscovered("shelf");
            playTap();
            if (livingSouvenirs.length === 0) {
              sayLocal("Shelf looks bare! Decorate it or visit Shop?", { kind: "decorate", label: "Decorate 🪄" });
            } else {
              sayLocal(`${livingSouvenirs.length} keepsake${livingSouvenirs.length === 1 ? "" : "s"} on display! 💛`, { kind: "shop", label: "Shop & Wardrobe 🛍️" });
            }
          }}
          aria-label="Check souvenir shelf"
          className={`absolute cursor-pointer outline-none ${hotspotBlockClass}`}
          style={{
            left: `${ROOM_HOTSPOTS.shelf.left}%`,
            top: `${ROOM_HOTSPOTS.shelf.top}%`,
            width: `${ROOM_HOTSPOTS.shelf.width}%`,
            height: `${ROOM_HOTSPOTS.shelf.height}%`,
            zIndex: 695,
          }}
        />
        {livingSouvenirs.map(({ item, slotId }, i) => {
          const anchor = shelfAnchorFor(slotId, i);
          const jKey = jiggleKeys[`souvenir-${item.id}`] ?? 0;
          return (
            <div key={item.id} className={`absolute aspect-square animate-[mw-pop-in_.4s_ease-out] ${hotspotBlockClass}`} style={{ ...anchorStyle(anchor), zIndex: 715 }}>
              <button
                key={`s-${jKey}`}
                type="button"
                tabIndex={blockHotspots ? -1 : 0}
                onClick={() => {
                  bumpJiggle(`souvenir-${item.id}`);
                  const rx = SOUVENIR_REACTIONS[item.itemKey] ?? { line: `${item.name}! So cozy 💛`, effect: "maple" as const };
                  if (rx.effect === "snow") {
                    playSnowChime();
                    spawnSnow();
                  } else if (rx.effect === "steam") {
                    playTap();
                    spawnSteam("cottage", anchor.x, anchor.bottom);
                  } else {
                    playRustle();
                    spawnLeavesAt("cottage", anchor.x, anchor.bottom - 1.2);
                  }
                  sayLocal(rx.line);
                }}
                aria-label={`Inspect ${item.name}`}
                className={`h-full w-full cursor-pointer outline-none ${jKey > 0 ? "animate-[mw-jiggle_.5s_ease-out]" : ""}`}
              >
                <PixelImg src={item.assetPath} alt={item.name} draggable={false} className="mw-no-callout pixelated h-full w-full select-none" />
              </button>
            </div>
          );
        })}

        {/* Straw Bed Hotspot */}
        <button
          type="button"
          onClick={onBedTap}
          aria-label="Tuck pet into straw bed"
          className={`absolute cursor-pointer outline-none ${hotspotBlockClass}`}
          style={{
            left: `${ROOM_HOTSPOTS.bed.left}%`,
            top: `${ROOM_HOTSPOTS.bed.top}%`,
            width: `${ROOM_HOTSPOTS.bed.width}%`,
            height: `${ROOM_HOTSPOTS.bed.height}%`,
            zIndex: 750,
          }}
        />

        {/* Potted Plant Hotspot */}
        <button
          type="button"
          onClick={() => {
            if (decorateModeRef.current) return;
            markDiscovered("plant");
            bumpJiggle("plant");
            playRustle();
            spawnLeavesAt("cottage", 71.96, 80.5);
            sayLocal("*rustle rustle* Fresh indoor leaves! 🌿");
          }}
          aria-label="Rustle the potted plant"
          className={`absolute cursor-pointer outline-none ${hotspotBlockClass}`}
          style={{
            left: `${ROOM_HOTSPOTS.plant.left}%`,
            top: `${ROOM_HOTSPOTS.plant.top}%`,
            width: `${ROOM_HOTSPOTS.plant.width}%`,
            height: `${ROOM_HOTSPOTS.plant.height}%`,
            zIndex: depthZ(84.67) + 1,
          }}
        />

        {/* 1F Split Food Bowl + Hold-to-Pour Ring */}
        <div className="pointer-events-none absolute aspect-square" style={{ ...anchorStyle(BOWL_ANCHOR), zIndex: depthZ(BOWL_ANCHOR.bottom) }}>
          <span key={`bowl-${jiggleKeys.bowl ?? 0}`} className={`pointer-events-none block h-full w-full ${jiggleKeys.bowl ? "animate-[mw-jiggle_.4s_ease-out]" : ""}`}>
            <PixelImg src={bowlAssetPath(mineFed, otherFed)} alt="" draggable={false} className="mw-no-callout pixelated h-full w-full select-none" />
          </span>
          {holdPourPct > 0 ? (
            <svg viewBox="0 0 44 44" className="pointer-events-none absolute -inset-[18%] z-[999] h-[136%] w-[136%] -rotate-90" aria-hidden="true">
              <circle cx="22" cy="22" r="18" fill="none" stroke="rgba(255,253,245,0.85)" strokeWidth="4" />
              <circle
                cx="22"
                cy="22"
                r="18"
                fill="none"
                stroke="#F4C95D"
                strokeWidth="4"
                strokeLinecap="round"
                strokeDasharray={`${Math.PI * 36}`}
                strokeDashoffset={`${Math.PI * 36 * (1 - holdPourPct / 100)}`}
              />
            </svg>
          ) : null}
          <button
            ref={bowlBtnRef}
            type="button"
            data-bowl-hitbox="true"
            tabIndex={blockHotspots ? -1 : 0}
            onPointerDown={onBowlPointerDown}
            onPointerMove={onBowlPointerMove}
            onPointerUp={onBowlPointerUp}
            onPointerCancel={onBowlPointerCancel}
            onClick={onBowlClick}
            aria-label={isStarterEgg ? "Food bowl waiting for hatching" : `Food bowl (${bowl.state}). Hold to pour fast check-in, tap for menu, or drag a treat.`}
            aria-expanded={!isStarterEgg && bowlMenuOpen}
            className={`absolute cursor-pointer touch-none outline-none focus-visible:rounded-full focus-visible:ring-2 focus-visible:ring-yolk ${
              blockHotspots ? "pointer-events-none" : "pointer-events-auto"
            }`}
            style={{
              left: `${BOWL_HITBOX_PCT.left}%`,
              top: `${BOWL_HITBOX_PCT.top}%`,
              width: `${BOWL_HITBOX_PCT.width}%`,
              height: `${BOWL_HITBOX_PCT.height}%`,
            }}
          />
          {!mineFed && !isStarterEgg && !decorateMode ? (
            <span aria-hidden="true" className="pointer-events-none absolute -top-[16%] left-1/2 -translate-x-1/2 animate-[mw-sparkle_1.8s_ease-in-out_infinite] text-[13px] text-yolk [text-shadow:0_0_2px_#fff,0_1px_0_#4a3f35]">
              ✦
            </span>
          ) : null}
          {!isStarterEgg && !hatching && !decorateMode ? (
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
              aria-label={`Feeding status: You ${mineFed ? "fed" : "hungry"}, ${otherFirstName} ${otherFed ? "fed" : "waiting"}.`}
              className={`absolute top-[99%] left-1/2 flex min-h-[24px] min-w-[36px] -translate-x-1/2 cursor-pointer items-start justify-center pt-[2px] outline-none transition-opacity duration-150 select-none ${
                hideBowlCarePipsNow || blockHotspots ? "pointer-events-none" : "pointer-events-auto"
              } ${hideBowlCarePipsNow ? "opacity-0" : "opacity-100"}`}
            >
              <span className="inline-flex items-center gap-[4px] rounded-full border-[1.5px] border-ink bg-[#FFFDF5]/95 px-[5px] py-[2.5px] shadow-[0_1.5px_0_var(--color-ink)]">
                <span aria-hidden="true" className={`inline-block h-[7px] w-[7px] rounded-full border border-ink ${mineFed ? "bg-yolk" : "bg-[#EAE3D2]"}`} />
                <span aria-hidden="true" className={`inline-block h-[7px] w-[7px] rounded-full border border-ink ${otherFed ? "bg-yolk" : "bg-[#EAE3D2]"}`} />
              </span>
            </button>
          ) : null}
        </div>

        {/* Tiny Suitcase (<= 14d left) */}
        {showSuitcase ? (
          <div className={`absolute aspect-square animate-[mw-pop-in_.5s_ease-out] ${hotspotBlockClass}`} style={{ ...anchorStyle(SUITCASE_ANCHOR), zIndex: depthZ(SUITCASE_ANCHOR.bottom) }}>
            <button
              type="button"
              onClick={() => {
                bumpJiggle("suitcase");
                playChirp();
                spawnRoomHearts("cottage", SUITCASE_ANCHOR.x, SUITCASE_ANCHOR.bottom - 3.8, 3);
                sayLocal("Packed my tiny scarf! Almost home 🧳");
              }}
              aria-label="Inspect packed suitcase"
              className="h-full w-full cursor-pointer outline-none"
            >
              <PixelImg src="/assets/props/suitcase.png" alt="Packed suitcase" draggable={false} className="mw-no-callout pixelated h-full w-full select-none" />
            </button>
          </div>
        ) : null}

        {/* Covered Adoption Basket (when adoption slot open or pending basket waiting!) */}
        {showAdoptionBasket ? (
          <div
            data-adoption-basket="true"
            className={`absolute aspect-square ${decorateMode ? "pointer-events-none opacity-45" : hotspotBlockClass}`}
            style={{ ...anchorStyle(ADOPTION_BASKET_ANCHOR), zIndex: depthZ(ADOPTION_BASKET_ANCHOR.bottom) }}
          >
            <button
              type="button"
              onClick={onAdoptionBasketTap}
              aria-label={pendingAdoptionCanReveal ? "Lift blanket on adoption basket" : "Open adoption basket"}
              className="group relative h-full w-full cursor-pointer outline-none focus-visible:rounded-xl focus-visible:ring-2 focus-visible:ring-yolk"
            >
              <PixelImg
                src="/assets/props/adoption-basket.png"
                alt="Adoption basket"
                draggable={false}
                className="mw-no-callout pixelated h-full w-full animate-[mw-basket-rustle_2.8s_ease-in-out_infinite] select-none"
              />
              <span className="pointer-events-none absolute -top-[22%] left-1/2 -translate-x-1/2 rounded-full border-[1.5px] border-ink bg-butter px-1.5 py-0.5 text-[9px] leading-none font-black whitespace-nowrap text-ink shadow-[0_1px_0_var(--color-ink)] animate-[mw-hint-pulse_2.2s_ease-in-out_infinite]">
                {pendingAdoptionCanReveal ? "🎁 Lift blanket!" : house?.pendingAdoption ? "🎁 Waiting…" : "🎁 New friend!"}
              </span>
            </button>
          </div>
        ) : null}

        {/* 2F Attic Loft Hotspots */}
        <button
          type="button"
          data-portal="memories"
          onClick={() => {
            markDiscovered("loftDesk");
            playTap();
            onOpenSheet("memories");
          }}
          aria-label="Open Memories scrapbook"
          className={`group absolute cursor-pointer outline-none ${hotspotBlockClass}`}
          style={{ left: `${LOFT_HOTSPOTS.desk.left}%`, top: `${LOFT_HOTSPOTS.desk.top}%`, width: `${LOFT_HOTSPOTS.desk.width}%`, height: `${LOFT_HOTSPOTS.desk.height}%`, zIndex: 535 }}
        >
          {!decorateMode ? (
            <span data-portal-pill="memories" className="select-none absolute -top-[24%] left-[35%] -translate-x-1/2 rounded-full border border-ink bg-cream/95 px-1.5 py-0.5 text-[9px] font-black whitespace-nowrap text-ink shadow-[0_1px_0_var(--color-ink)]">
              📔 Memories
            </span>
          ) : null}
        </button>
        <button
          type="button"
          data-portal="memories-corkboard"
          onClick={() => {
            playTap();
            onOpenSheet("memories");
          }}
          aria-label="Open Polaroid memories"
          className={`absolute cursor-pointer outline-none ${hotspotBlockClass}`}
          style={{ left: `${LOFT_HOTSPOTS.corkboard.left}%`, top: `${LOFT_HOTSPOTS.corkboard.top}%`, width: `${LOFT_HOTSPOTS.corkboard.width}%`, height: `${LOFT_HOTSPOTS.corkboard.height}%`, zIndex: 535 }}
        />
        <button
          type="button"
          data-portal="shop"
          onClick={() => {
            playTap();
            onOpenSheet("shop");
          }}
          aria-label={`Open Shop and Wardrobe (${couple.starsBalance} shared stars)`}
          className={`group absolute cursor-pointer outline-none ${hotspotBlockClass}`}
          style={{ left: `${LOFT_HOTSPOTS.trunk.left}%`, top: `${LOFT_HOTSPOTS.trunk.top}%`, width: `${LOFT_HOTSPOTS.trunk.width}%`, height: `${LOFT_HOTSPOTS.trunk.height}%`, zIndex: 535 }}
        >
          {!decorateMode ? (
            <span data-portal-pill="shop" className="select-none absolute top-[43.7%] left-[4.8%] -translate-x-1/2 -translate-y-1/2 rounded-full border border-ink bg-butter/95 px-1.5 py-0.5 text-[9px] font-black whitespace-nowrap text-ink tabular-nums shadow-[0_1px_0_var(--color-ink)]">
              🛍️ ★ {couple.starsBalance}
            </span>
          ) : null}
        </button>
        <button
          type="button"
          data-portal="journey"
          onClick={() => {
            playTap();
            onOpenSheet("journey");
          }}
          aria-label="Open Journey, Milestones and Settings"
          className={`group absolute cursor-pointer outline-none ${hotspotBlockClass}`}
          style={{ left: `${LOFT_HOTSPOTS.map.left}%`, top: `${LOFT_HOTSPOTS.map.top}%`, width: `${LOFT_HOTSPOTS.map.width}%`, height: `${LOFT_HOTSPOTS.map.height}%`, zIndex: 535 }}
        >
          {!decorateMode ? (
            <span data-portal-pill="journey" className="select-none absolute top-[6.1%] left-[58.2%] -translate-x-1/2 -translate-y-1/2 rounded-full border border-ink bg-sage/95 px-1.5 py-0.5 text-[9px] font-black whitespace-nowrap text-ink shadow-[0_1px_0_var(--color-ink)]">
              🗺️ Journey
            </span>
          ) : null}
        </button>
        <button
          type="button"
          onClick={() => {
            playChime();
            spawnStarSparkles("cottage", 31.5, 46.0);
            sayLocal(`Same stars over ${partners.you.cityLabel} & ${partners.partner.cityLabel} tonight ✨`);
          }}
          aria-label="Look through starry skylight"
          className={`absolute cursor-pointer outline-none ${hotspotBlockClass}`}
          style={{ left: `${LOFT_HOTSPOTS.skylight.left}%`, top: `${LOFT_HOTSPOTS.skylight.top}%`, width: `${LOFT_HOTSPOTS.skylight.width}%`, height: `${LOFT_HOTSPOTS.skylight.height}%`, zIndex: 455 }}
        />

        {/* 3F Conservatory Pond Hotspot */}
        <button
          type="button"
          data-garden-pond="true"
          onClick={onPondTap}
          aria-label="Send selected pet swimming in the pond"
          className={`absolute cursor-pointer rounded-[50%] outline-none ${hotspotBlockClass}`}
          style={{ left: `${GARDEN_HOTSPOTS.pond.left}%`, top: `${GARDEN_HOTSPOTS.pond.top}%`, width: `${GARDEN_HOTSPOTS.pond.width}%`, height: `${GARDEN_HOTSPOTS.pond.height}%`, zIndex: 335 }}
        />
        {anyoneSwimming ? (
          <>
            <span aria-hidden="true" className="pointer-events-none absolute h-[3.8%] w-[14.5%] rounded-[50%] border-2 border-white/85 animate-[mw-water-ripple_1.9s_ease-out_infinite]" style={{ left: `${POND_CENTER.x}%`, top: `${POND_CENTER.y + 0.15}%`, transform: "translate(-50%, -50%)", zIndex: 350 }} />
            <span aria-hidden="true" className="pointer-events-none absolute h-[3.8%] w-[14.5%] rounded-[50%] border-2 border-[#C8F3F8]/85 animate-[mw-water-ripple_1.9s_ease-out_infinite]" style={{ left: `${POND_CENTER.x}%`, top: `${POND_CENTER.y + 0.15}%`, transform: "translate(-50%, -50%)", animationDelay: "950ms", zIndex: 350 }} />
          </>
        ) : null}

        {/* West Wing Placed Decor */}
        {furnitureByWing.cottage.map(({ item, room: fRoom, slotId, kind }) => {
          const anchor = decorItemAnchor(fRoom, slotId, item.itemKey);
          const zIndex = kind === "rug" ? (fRoom === "observatory" || fRoom === "garden" ? 260 : 420) : kind === "wall" ? depthZ(anchor.bottom) - 20 : kind === "pond" ? 354 : depthZ(anchor.bottom);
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
              decorateMode={blockHotspots}
              onTap={onDecorTap}
            />
          );
        })}

        {renderHiddenGifts("cottage")}
        {renderDecorateBadges("cottage")}
        {renderWingParticles("cottage")}
        {embers.map((em) => (
          <span
            key={em.id}
            aria-hidden="true"
            className="pointer-events-none absolute top-[82%] h-[10px] w-[10px] rounded-[2px] bg-[#FF9E5A] animate-[mw-ember_.85s_ease-out_forwards] shadow-[0_0_4px_#FFD27A]"
            style={{ left: `${44 + (em.x - 50) * 0.2}%`, zIndex: 960, ["--dx" as string]: `${em.dx}px` }}
          />
        ))}
        {renderWingPets("cottage")}
      </div>

      {/* Diegetic 5-button 1F Bowl Feed Menu */}
      {bowlMenuOpen && !isStarterEgg && !decorateMode ? (
        <div
          ref={bowlMenuRef}
          role="group"
          aria-label="Feed your companions"
          data-bowl-menu="true"
          className="absolute w-[min(208px,62%)] animate-[mw-pop-in_.18s_ease-out]"
          style={{ left: `${bowlMenuPos.leftPx}px`, bottom: `${bowlMenuPos.bottomPx}px`, zIndex: 1080 }}
        >
          <div className="relative flex flex-col gap-1.5 rounded-[12px] border-2 border-ink bg-[#FFFDF5] p-2 shadow-[0_3px_0_var(--color-ink)]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-pixel text-[9px] text-ink/65 uppercase">Feed &amp; Care</span>
              <button
                type="button"
                aria-label="Close feed menu"
                onClick={() => setBowlMenuOpen(false)}
                className="grid h-7 w-7 place-items-center rounded-[7px] border-[1.5px] border-ink bg-sage-mist text-[11px] font-black text-ink"
              >
                ✕
              </button>
            </div>
            {yesterdayBowlFilled ? (
              <p
                data-yesterday-filled-pill="true"
                className="rounded-full border border-ink/40 bg-butter/80 px-2 py-0.5 text-center text-[9.5px] font-extrabold leading-snug text-ink"
              >
                {!mineFed && !otherFed
                  ? "Yesterday's bowl was filled! 🌟 Fresh bowl today"
                  : "Yesterday's bowl was filled! 🌟"}
              </p>
            ) : null}
            <p className="rounded-[7px] border border-ink/25 bg-[#F4F7EF] px-2 py-1 text-[9.5px] font-bold leading-snug text-[#6B5D4F]">
              {(() => {
                const resetIn = formatTimeUntilCycleReset(now, currentPartner.timezone);
                if (!mineFed && !otherFed) return `Both sides empty · resets 4 AM (${resetIn})`;
                if (!mineFed && otherFed) return `Your side is empty · ${otherFirstName} fed 🌾`;
                if (mineFed && !otherFed) return `Your side filled 🌾 · waiting for ${otherFirstName}`;
                return `Full for today! 🌟 · empties 4 AM (${resetIn})`;
              })()}
            </p>
            <button type="button" onClick={() => { setBowlMenuOpen(false); playTap(); onAction("checkin"); }} className="flex min-h-[30px] items-center gap-1.5 rounded-[8px] border-[1.5px] border-ink bg-butter px-2.5 py-1 text-[11px] font-extrabold text-ink">
              <span aria-hidden="true">☀️</span> Check-in
            </button>
            <button type="button" onClick={() => { setBowlMenuOpen(false); playTap(); onAction("photo"); }} className="flex min-h-[30px] items-center gap-1.5 rounded-[8px] border-[1.5px] border-ink bg-cream px-2.5 py-1 text-[11px] font-extrabold text-ink hover:bg-[#FFF5D6]">
              <span aria-hidden="true">📸</span> Photo
            </button>
            <button type="button" onClick={() => { setBowlMenuOpen(false); playTap(); onAction("moment"); }} className="flex min-h-[30px] items-center gap-1.5 rounded-[8px] border-[1.5px] border-ink bg-cream px-2.5 py-1 text-[11px] font-extrabold text-ink hover:bg-[#FFF5D6]">
              <span aria-hidden="true">🎬</span> Moment
            </button>
            <button type="button" onClick={() => { setBowlMenuOpen(false); playTap(); onOpenSheet("pantry"); }} className="flex min-h-[30px] items-center justify-between gap-1.5 rounded-[8px] border-[1.5px] border-ink bg-sage/55 px-2.5 py-1 text-[11px] font-extrabold text-ink">
              <span className="flex items-center gap-1.5"><span aria-hidden="true">🧺</span> Pantry &amp; Feast</span>
              {pantryTreats.length > 0 ? <span className="rounded-full border border-ink bg-butter px-1.5 text-[9px] tabular-nums">{pantryTreats.length}</span> : null}
            </button>
            <button type="button" onClick={() => { setBowlMenuOpen(false); playTap(); onHideGiftAt?.("living", "shelf"); onOpenSheet("gifts"); }} className="flex min-h-[30px] items-center gap-1.5 rounded-[8px] border-[1.5px] border-ink bg-[#FFF5D6] px-2.5 py-1 text-[11px] font-extrabold text-ink">
              <span aria-hidden="true">🎁</span> Hide a Gift
            </button>
            <span aria-hidden="true" className="absolute -bottom-[6px] h-2.5 w-2.5 -translate-x-1/2 rotate-45 border-r-2 border-b-2 border-ink bg-[#FFFDF5]" style={{ left: `${bowlMenuPos.tailLeftPx}px` }} />
          </div>
        </div>
      ) : null}

      {renderSelectedOverlay("cottage")}
      {renderLiveEmoteBurst("cottage")}
    </div>
  );

  // -------------------- East Wing Panel (`annex`) --------------------
  const feastTray = house?.feastTray ?? null;
  const annexPanel = (
    <div
      ref={(el) => {
        wingWrapRefs.current.annex = el;
      }}
      data-wing-panel="annex"
      aria-hidden={!sideBySide && activeWing !== "annex"}
      onContextMenu={(e) => e.preventDefault()}
      className="mw-no-callout relative isolate z-0 w-full shrink-0 overflow-clip select-none"
      style={{
        aspectRatio: `100 / ${COTTAGE_ZOOM.containerAspectPct}`,
        background: ROOM_BACKDROP,
        WebkitTouchCallout: "none",
      }}
    >
      {renderFloorMarkers("annex")}
      {renderEdgePortals("annex")}

      <div
        ref={(el) => {
          wingPlaneRefs.current.annex = el;
        }}
        onPointerDown={onWingPointerDown("annex")}
        onPointerMove={onWingPointerMove("annex")}
        onPointerUp={onWingPointerUp("annex")}
        onPointerCancel={onWingPointerCancel}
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
        <PixelImg
          src={ANNEX_IMAGE}
          alt="East Wing: Stargazing Roof Deck, Pantry Kitchen, and Sunny Courtyard"
          fetchPriority={sideBySide ? "high" : "low"}
          draggable={false}
          onContextMenu={(e) => e.preventDefault()}
          data-floor-layer="true"
          className="mw-no-callout pixelated pointer-events-auto absolute inset-0 h-full w-full select-none"
          style={{ WebkitTouchCallout: "none" }}
        />

        {ANNEX_FLOOR_ORDER.map((fm) => (
          <div
            key={`band-${fm.id}`}
            data-floor-id={fm.id}
            aria-label={ROOMS[fm.id].label}
            className="pointer-events-none absolute inset-x-0"
            style={{ top: `${FLOOR_BANDS[fm.id].yMin}%`, height: `${FLOOR_BANDS[fm.id].yMax - FLOOR_BANDS[fm.id].yMin}%` }}
          />
        ))}

        {/* 3F Observatory: Brass Telescope -> Chapters / Journey */}
        <button
          type="button"
          data-annex-hotspot="telescope"
          onClick={() => {
            playChime();
            spawnStarSparkles("annex", 48, 26.5);
            onOpenSheet("journey");
          }}
          aria-label="Look through brass telescope to open Chapters and Journey"
          className={`group absolute cursor-pointer outline-none ${hotspotBlockClass}`}
          style={{
            left: `${ANNEX_HOTSPOTS.telescope.left}%`,
            top: `${ANNEX_HOTSPOTS.telescope.top}%`,
            width: `${ANNEX_HOTSPOTS.telescope.width}%`,
            height: `${ANNEX_HOTSPOTS.telescope.height}%`,
            zIndex: 310,
          }}
        >
          {!decorateMode ? (
            <>
              <span aria-hidden="true" className="pointer-events-none absolute top-[18%] left-[32%] text-[12px] text-[#FFF7C2] animate-[mw-ambient-glint_3.2s_ease-in-out_infinite] [text-shadow:0_0_5px_#FFE082]">
                ✦
              </span>
              <span className="select-none absolute -top-[18%] left-1/2 -translate-x-1/2 rounded-full border border-ink bg-cream/95 px-1.5 py-0.5 text-[9px] font-black whitespace-nowrap text-ink shadow-[0_1px_0_var(--color-ink)]">
                🔭 Chapters
              </span>
            </>
          ) : null}
        </button>

        {/* 3F Skybridge Opening -> 3F Conservatory */}
        <button
          type="button"
          data-portal="skybridge"
          onClick={() => onWingPortalTap("observatory", "garden")}
          aria-label="Cross skybridge back to 3F Conservatory"
          className={`absolute cursor-pointer outline-none ${hotspotBlockClass}`}
          style={{
            left: `${ANNEX_HOTSPOTS.skybridge.left}%`,
            top: `${ANNEX_HOTSPOTS.skybridge.top}%`,
            width: `${ANNEX_HOTSPOTS.skybridge.width}%`,
            height: `${ANNEX_HOTSPOTS.skybridge.height}%`,
            zIndex: 310,
          }}
        />

        {/* 2F Pantry Kitchen: Counter & Teapot -> Pantry & Feast Sheet */}
        <button
          type="button"
          data-annex-hotspot="pantry"
          onClick={() => {
            playBasketRustle();
            spawnSteam("annex", 43.5, 49.5);
            onOpenSheet("pantry");
          }}
          aria-label={`Open Pantry and Feast (${pantryTreats.length} treats)`}
          className={`group absolute cursor-pointer outline-none ${hotspotBlockClass}`}
          style={{
            left: `${ANNEX_HOTSPOTS.kitchenCounter.left}%`,
            top: `${ANNEX_HOTSPOTS.kitchenCounter.top}%`,
            width: `${ANNEX_HOTSPOTS.kitchenCounter.width}%`,
            height: `${ANNEX_HOTSPOTS.kitchenCounter.height}%`,
            zIndex: 530,
          }}
        >
          {!decorateMode ? (
            <span className="select-none absolute -top-[3%] left-[45.7%] -translate-x-1/2 -translate-y-1/2 rounded-full border border-ink bg-butter/95 px-1.5 py-0.5 text-[9px] font-black whitespace-nowrap text-ink tabular-nums shadow-[0_1px_0_var(--color-ink)]">
              🧺 Pantry{pantryTreats.length > 0 ? ` (${pantryTreats.length})` : ""}
            </span>
          ) : null}
        </button>

        {/* 2F Arched Doorway -> 2F Loft */}
        <button
          type="button"
          data-portal="kitchen-door"
          onClick={() => onWingPortalTap("kitchen", "loft")}
          aria-label="Walk back to 2F Loft"
          className={`absolute cursor-pointer outline-none ${hotspotBlockClass}`}
          style={{
            left: `${ANNEX_HOTSPOTS.kitchenDoor.left}%`,
            top: `${ANNEX_HOTSPOTS.kitchenDoor.top}%`,
            width: `${ANNEX_HOTSPOTS.kitchenDoor.width}%`,
            height: `${ANNEX_HOTSPOTS.kitchenDoor.height}%`,
            zIndex: 530,
          }}
        />

        {/* 2F Sunlit Herb Window */}
        <button
          type="button"
          onClick={() => {
            playSunbeam();
            spawnSunMotes("annex", 66, 49);
            sayLocal("Warm kitchen breeze & herbs on the sill! 🌿");
          }}
          aria-label="Check sunlit kitchen window"
          className={`absolute cursor-pointer outline-none ${hotspotBlockClass}`}
          style={{
            left: `${ANNEX_HOTSPOTS.kitchenWindow.left}%`,
            top: `${ANNEX_HOTSPOTS.kitchenWindow.top}%`,
            width: `${ANNEX_HOTSPOTS.kitchenWindow.width}%`,
            height: `${ANNEX_HOTSPOTS.kitchenWindow.height}%`,
            zIndex: 470,
          }}
        />

        {/* 1F Courtyard: Pixel Mailbox -> Memories / Mail */}
        <button
          type="button"
          data-annex-hotspot="mailbox"
          onClick={() => {
            playTap();
            onOpenSheet("memories");
          }}
          aria-label="Open mailbox and memories"
          className={`absolute cursor-pointer outline-none ${hotspotBlockClass}`}
          style={{
            left: `${ANNEX_HOTSPOTS.mailbox.left}%`,
            top: `${ANNEX_HOTSPOTS.mailbox.top}%`,
            width: `${ANNEX_HOTSPOTS.mailbox.width}%`,
            height: `${ANNEX_HOTSPOTS.mailbox.height}%`,
            zIndex: 820,
          }}
        >
          {!decorateMode && latestPartnerNote ? (
            <span className="absolute -top-[16%] left-1/2 -translate-x-1/2 rounded-full border border-ink bg-terracotta px-1 py-0.5 text-[9px] leading-none font-black whitespace-nowrap text-cream shadow-[0_1px_0_var(--color-ink)]">
              💌 Mail
            </span>
          ) : null}
        </button>

        {/* 1F Courtyard: Arched Wooden Gate -> 1F Living */}
        <button
          type="button"
          data-portal="courtyard-gate"
          onClick={() => onWingPortalTap("courtyard", "living")}
          aria-label="Open wooden gate back to 1F Living"
          className={`absolute cursor-pointer outline-none ${hotspotBlockClass}`}
          style={{
            left: `${ANNEX_HOTSPOTS.gate.left}%`,
            top: `${ANNEX_HOTSPOTS.gate.top}%`,
            width: `${ANNEX_HOTSPOTS.gate.width}%`,
            height: `${ANNEX_HOTSPOTS.gate.height}%`,
            zIndex: 760,
          }}
        />

        {/* 1F Courtyard: Cozy Doghouse */}
        <button
          type="button"
          data-annex-hotspot="doghouse"
          onClick={() => {
            const corgi = allPets.find((p) => p.species === "corgi");
            if (corgi) {
              playPetVoice("corgi");
              selectPet(corgi.id);
              spawnPetHearts(corgi.id, 3);
              triggerPetHappy(corgi.id, 1300);
            } else {
              playTap();
            }
            spawnRoomHearts("annex", 50, 76, 2);
            sayLocal("Cozy doghouse! Want to tuck a secret gift inside? 🎁", {
              kind: "gifts",
              label: "Hide a Gift 🎁",
              room: "courtyard",
              hotspotKey: "doghouse",
            });
          }}
          aria-label="Inspect cozy doghouse"
          className={`absolute cursor-pointer outline-none ${hotspotBlockClass}`}
          style={{
            left: `${ANNEX_HOTSPOTS.doghouse.left}%`,
            top: `${ANNEX_HOTSPOTS.doghouse.top}%`,
            width: `${ANNEX_HOTSPOTS.doghouse.width}%`,
            height: `${ANNEX_HOTSPOTS.doghouse.height}%`,
            zIndex: 760,
          }}
        />

        {/* 1F Courtyard: Picnic Lawn / Feast Tray */}
        {feastTray ? (
          <div
            data-feast-tray="true"
            className={`absolute aspect-square ${decorateMode ? "pointer-events-none opacity-45" : hotspotBlockClass}`}
            style={{ ...anchorStyle(FEAST_TRAY_ANCHOR), zIndex: depthZ(FEAST_TRAY_ANCHOR.bottom) - 1 }}
          >
            <button
              type="button"
              onClick={() => {
                playBasketRustle();
                onOpenSheet("pantry");
              }}
              aria-label={feastTray.completedAt ? "Replay completed feast" : "Join waiting pantry feast"}
              className="relative h-full w-full cursor-pointer outline-none focus-visible:rounded-xl focus-visible:ring-2 focus-visible:ring-yolk"
            >
              <PixelImg
                src="/assets/props/feast-tray.png"
                alt="Feast tray"
                draggable={false}
                className="mw-no-callout pixelated h-full w-full animate-[mw-bob_2.8s_ease-in-out_infinite] select-none"
              />
              <span className="pointer-events-none absolute -top-[20%] left-1/2 -translate-x-1/2 rounded-full border-[1.5px] border-ink bg-butter px-1.5 py-0.5 text-[9px] leading-none font-black whitespace-nowrap text-ink shadow-[0_1px_0_var(--color-ink)]">
                {feastTray.completedAt ? "🎉 Feast!" : feastTray.placedBySlug === currentPartner.slug ? "🧺 Waiting…" : "🧺 Join feast!"}
              </span>
            </button>
          </div>
        ) : (
          <button
            type="button"
            data-annex-hotspot="picnic-lawn"
            onClick={() => {
              playTap();
              onOpenSheet("pantry");
            }}
            aria-label="Open Pantry Feast on the picnic lawn"
            className={`absolute cursor-pointer outline-none ${hotspotBlockClass}`}
            style={{
              left: `${ANNEX_HOTSPOTS.picnicLawn.left}%`,
              top: `${ANNEX_HOTSPOTS.picnicLawn.top}%`,
              width: `${ANNEX_HOTSPOTS.picnicLawn.width}%`,
              height: `${ANNEX_HOTSPOTS.picnicLawn.height}%`,
              zIndex: 430,
            }}
          />
        )}

        {/* East Wing Placed Decor */}
        {furnitureByWing.annex.map(({ item, room: fRoom, slotId, kind }) => {
          const anchor = decorItemAnchor(fRoom, slotId, item.itemKey);
          const zIndex = kind === "rug" ? (fRoom === "observatory" || fRoom === "garden" ? 260 : 420) : kind === "wall" ? depthZ(anchor.bottom) - 20 : depthZ(anchor.bottom);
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
              decorateMode={blockHotspots}
              onTap={onDecorTap}
            />
          );
        })}

        {renderHiddenGifts("annex")}
        {renderDecorateBadges("annex")}
        {renderWingParticles("annex")}
        {renderWingPets("annex")}
      </div>

      {renderSelectedOverlay("annex")}
      {renderLiveEmoteBurst("annex")}
    </div>
  );

  return (
    <div className="relative w-full overflow-x-clip">
      {/* Local scoped keyframes for live weather, gifts, basket rustle */}
      <style>{`
@keyframes mw-rain-drop { 0% { opacity: 0; transform: translate(0, -10px) } 20% { opacity: .85 } 100% { opacity: 0; transform: translate(-8px, 110px) } }
@keyframes mw-mist-drift { 0%,100% { transform: translateX(-6%); opacity: .35 } 50% { transform: translateX(6%); opacity: .55 } }
@keyframes mw-gift-wiggle { 0%,72%,100% { transform: translate(-50%, -50%) rotate(0deg) scale(1) } 78% { transform: translate(-50%, -50%) rotate(-10deg) scale(1.08) } 84% { transform: translate(-50%, -50%) rotate(10deg) scale(1.08) } 90% { transform: translate(-50%, -50%) rotate(-6deg) scale(1.04) } }
@keyframes mw-basket-rustle { 0%,78%,100% { transform: rotate(0deg) } 82% { transform: rotate(-4deg) translateY(-1px) } 88% { transform: rotate(4deg) } 94% { transform: rotate(-2deg) } }
@keyframes mw-storm-flash { 0%,92%,100% { opacity: 0 } 94% { opacity: .55 } 96% { opacity: .1 } 98% { opacity: .4 } }
`}</style>

      {sideBySide ? (
        <div className="grid w-full grid-cols-2 items-stretch gap-0 divide-x divide-ink/15" data-wing-layout="side-by-side">
          {cottagePanel}
          {annexPanel}
        </div>
      ) : (
        <div
          className="flex w-[200%] transition-transform duration-300 ease-[cubic-bezier(.22,1,.36,1)] motion-reduce:transition-none"
          style={{ transform: activeWing === "cottage" ? "translateX(0%)" : "translateX(-50%)" }}
          data-wing-layout="single"
        >
          <div className={`w-1/2 shrink-0 ${activeWing !== "cottage" ? "pointer-events-none" : ""}`}>{cottagePanel}</div>
          <div className={`w-1/2 shrink-0 ${activeWing !== "annex" ? "pointer-events-none" : ""}`}>{annexPanel}</div>
        </div>
      )}

      {couple.unseenEvolution && stage !== "egg" && !hatching ? (
        <EvolutionOverlay room={room} onSeen={onEvolutionSeen} />
      ) : null}
    </div>
  );
}

/* ---------------------------------- Helpers ---------------------------------- */

function WindowWeatherOverlay({
  weather,
  daylight,
  clipPath,
  side,
  reducedMotion,
}: {
  weather: CityWeather | null;
  daylight: boolean;
  clipPath: string;
  side: "left" | "right";
  reducedMotion: boolean;
}) {
  const kind = weather?.kind;
  const isRain = kind === "rain" || kind === "storm";
  const isSnow = kind === "snow";
  const isFogOrCloud = kind === "fog" || kind === "cloudy" || kind === "partly_cloudy";
  const isClearSun = kind === "clear" && daylight;

  return (
    <span aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden" style={{ clipPath }}>
      {/* Base sky tint */}
      {!daylight ? (
        <span
          data-window-tint={`${side}-night`}
          className="relative block h-full w-full bg-[#2C3A66]/55"
        >
          {[
            { x: 30, y: 28, s: 2.5, d: 0 },
            { x: 56, y: 36, s: 2, d: 550 },
            { x: 70, y: 48, s: 2.5, d: 1100 },
            { x: 40, y: 54, s: 2, d: 1650 },
          ].map((st, idx) => (
            <span
              key={idx}
              className="absolute rounded-[1px] bg-[#FFF7CC] animate-[mw-twinkle_2.8s_ease-in-out_infinite]"
              style={{ left: `${st.x}%`, top: `${st.y}%`, width: `${st.s}px`, height: `${st.s}px`, animationDelay: `${st.d}ms` }}
            />
          ))}
        </span>
      ) : side === "left" ? (
        <span
          data-window-tint="left-day"
          className="absolute inset-0 bg-[#DCEEFF]/40"
          style={{ backgroundImage: "linear-gradient(155deg, rgba(255,253,240,0.45) 0%, rgba(220,238,255,0.38) 55%, rgba(190,224,255,0.25) 100%)" }}
        />
      ) : null}

      {/* Clear sunny warmth */}
      {isClearSun ? (
        <span
          data-window-weather={`${side}-clear`}
          className="absolute inset-0 bg-[radial-gradient(circle_at_30%_25%,rgba(255,244,168,0.52),transparent_68%)]"
        />
      ) : null}

      {/* Live rain or storm streaks */}
      {isRain ? (
        <span data-window-weather={`${side}-${kind}`} className="absolute inset-0 bg-[#5C7299]/22">
          {!reducedMotion
            ? Array.from({ length: kind === "storm" ? 10 : 7 }, (_, i) => (
                <span
                  key={i}
                  className="absolute -top-2 h-[10px] w-[1.5px] rounded-full bg-[#DCEEFF]/85 animate-[mw-rain-drop_0.95s_linear_infinite]"
                  style={{ left: `${14 + i * (kind === "storm" ? 8 : 11)}%`, animationDelay: `${i * 120}ms` }}
                />
              ))
            : null}
          {kind === "storm" && !reducedMotion ? (
            <span className="absolute inset-0 bg-[#FFFBE0] animate-[mw-storm-flash_4.8s_linear_infinite]" />
          ) : null}
        </span>
      ) : null}

      {/* Live gentle snow crystals */}
      {isSnow && !reducedMotion ? (
        <span data-window-weather={`${side}-snow`} className="absolute inset-0 bg-[#DCEEFF]/18">
          {Array.from({ length: 8 }, (_, i) => (
            <span
              key={i}
              className="absolute -top-1 h-[3px] w-[3px] rounded-[1px] bg-white shadow-[0_0_2px_rgba(255,255,255,.9)] animate-[mw-snow_2.6s_linear_infinite]"
              style={{ left: `${16 + i * 9}%`, animationDelay: `${i * 310}ms`, ["--dx" as string]: `${(i % 2 === 0 ? -1 : 1) * 6}px` }}
            />
          ))}
        </span>
      ) : null}

      {/* Subtle fog / cloudy drift */}
      {isFogOrCloud ? (
        <span
          data-window-weather={`${side}-${kind}`}
          className="absolute inset-x-[-10%] top-[28%] h-[34%] rounded-full bg-white/35 blur-[2px] animate-[mw-mist-drift_5.5s_ease-in-out_infinite]"
        />
      ) : null}
    </span>
  );
}

function AmbientGlint({ x, y, delayMs }: { x: number; y: number; delayMs: number }) {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute animate-[mw-ambient-glint_4.4s_ease-in-out_infinite] text-[12px] text-yolk [text-shadow:0_0_2px_#fff,0_1px_0_#4a3f35]"
      style={{ left: `${x}%`, top: `${y}%`, transform: "translate(-50%, -50%)", animationDelay: `${delayMs}ms`, zIndex: 26 }}
    >
      ✦
    </span>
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

export function WarmEggCard({
  room,
  onWarmEgg,
}: {
  room: RoomStateResponse;
  onWarmEgg: (petName: string, soloHatch?: boolean) => Promise<void>;
}) {
  const { couple, currentPartner, partners } = room;
  const warmed = couple.eggWarmedBy.length;
  const other = currentPartner.slug === "you" ? partners.partner : partners.you;
  const youWarmed = couple.eggWarmedBy.includes(currentPartner.slug);
  const partnerWarmed = couple.eggWarmedBy.includes(other.slug);
  const [name, setName] = useState(couple.petName ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (soloHatch = false) => {
    setBusy(true);
    setError(null);
    try {
      await onWarmEgg(name.trim(), soloHatch);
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
          disabled={busy || (youWarmed && other.joined)}
        />
        <PixelButton tone="butter" className="shrink-0 px-2.5 py-1.5 text-[11px]" onClick={() => void submit(false)} disabled={busy || youWarmed}>
          {busy ? "…" : youWarmed ? "Warmed ✓" : "🔥 Warm"}
        </PixelButton>
      </div>
      {!other.joined ? (
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <p className="text-[10px] font-bold text-ink/65">
            Share invite link or hatch early:
          </p>
          <button
            type="button"
            data-solo-hatch="true"
            disabled={busy}
            onClick={() => void submit(true)}
            className="shrink-0 cursor-pointer rounded-full border-[1.5px] border-ink bg-sage px-2.5 py-1 text-[10px] font-extrabold whitespace-nowrap text-ink shadow-[0_1px_0_var(--color-ink)] transition active:translate-y-[1px] disabled:opacity-55"
          >
            Hatch solo now &amp; invite later
          </button>
        </div>
      ) : youWarmed && !partnerWarmed ? (
        <p className="mt-1 text-[10px] font-bold text-sage-deep">Waiting for {other.name} to warm it too…</p>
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
          Lv. {couple.petLevel} · Raised together 💛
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
