import type { AvatarKey } from "@/db/catalog";
import type {
  ChapterSummaryRecord,
  FeastTrayRecord,
  GiftKind,
  HouseChapterType,
  HouseRelationshipType,
  PartnerSlug,
  StoredActivityType,
  StoredPetStage,
  VinylSongRecord,
} from "@/db/schema";
import type { ChapterState, ChapterType } from "@/lib/game/countdown";
import type { PetStage } from "@/lib/game/progression";
import type { PetMood } from "@/lib/game/streak";
import type { PetSpecies, PetTemperament, TreatType } from "@/lib/pets";
import type { RoomId, WingId } from "@/lib/room-slots";
import type { CityWeather } from "@/lib/server/weather";

export type {
  AvatarKey,
  ChapterSummaryRecord,
  ChapterType,
  FeastTrayRecord,
  GiftKind,
  HouseChapterType,
  HouseRelationshipType,
  PartnerSlug,
  PetSpecies,
  PetTemperament,
  RoomId,
  WingId,
  StoredActivityType,
  StoredPetStage,
  TreatType,
  VinylSongRecord,
  CityWeather,
};

export interface PartnerSummary {
  /** Member uuid, or "pending" for the placeholder shown before Partner 2 joins. */
  id: string;
  slug: PartnerSlug;
  name: string;
  cityLabel: string;
  timezone: string;
  avatarKey: AvatarKey;
  awakeStatus: "awake" | "asleep";
  lastSeenAt: string | null;
  fedToday: boolean;
  /** False for the placeholder partner while the invite is still open. */
  joined: boolean;
}

export interface PendingInviteDTO {
  token: string;
  /** Relative path, e.g. `/join/<token>`. */
  joinPath: string;
  invitedName: string;
}

export interface PetDTO {
  id: string;
  species: PetSpecies;
  coat: string;
  temperament: PetTemperament;
  name: string | null;
  stage: StoredPetStage;
  level: number;
  exp: number;
  expForNextLevel: number;
  isRadiant: boolean;
  room: RoomId;
  movedBy: PartnerSlug | null;
  movedAt: string | null;
  equippedHeadKey: string | null;
  equippedNeckKey: string | null;
  fullBowlsWithPet: number;
  pickedBySlug: PartnerSlug | null;
  namedBySlug: PartnerSlug | null;
  favoriteTreatDiscovered: boolean;
  favoriteTreatDiscoveredBy: string | null;
  isStarter: boolean;
  eggWarmedBy: string[];
  unseenEvolution: boolean;
  adoptedAt: string;
}

export interface PendingAdoptionDTO {
  thresholdIndex: number;
  pickedByMemberId: string;
  pickedBySlug: PartnerSlug;
  pickedByName: string;
  pickedAt: string;
  /** True when the current viewer is allowed to lift the blanket and name the pet. */
  canReveal: boolean;
  /** Only revealed to the picker before the blanket is lifted. */
  species?: PetSpecies;
  coat?: string;
  temperament?: PetTemperament;
}

export interface PantryTreatDTO {
  id: string;
  treatType: TreatType;
  earnedBySlug: PartnerSlug | null;
  savedForSlug: PartnerSlug | null;
  note: string | null;
  createdAt: string;
}

export interface HiddenGiftSummaryDTO {
  id: string;
  room: RoomId;
  hotspotKey: string;
  fromSlug: PartnerSlug;
  kind: GiftKind;
  isForViewer: boolean;
  foundAt: string | null;
  foundBySlug: PartnerSlug | null;
  createdAt: string;
  /** Hidden for unfound gifts meant for the viewer until they discover them. */
  note?: string | null;
  photoKey?: string | null;
  treatType?: TreatType | null;
}

export interface ChapterArchiveDTO {
  id: string;
  chapterType: HouseChapterType;
  title: string;
  startDate: string;
  endDate: string | null;
  completedAt: string;
  summary: ChapterSummaryRecord;
}

export interface CatFlashbackDTO {
  kind: "photo" | "prompt";
  id: string;
  cycleDate: string;
  createdAt: string;
  title: string;
  note?: string | null;
  photoKey?: string | null;
  partnerName?: string;
  promptText?: string;
  yourAnswer?: string | null;
  partnerAnswer?: string | null;
}

export interface HouseWeatherDTO {
  you: CityWeather | null;
  partner: CityWeather | null;
}

export interface QuestDTO {
  id: string;
  cycleDate: string;
  scope: "daily" | "weekly";
  questKey: string;
  title: string;
  target: number;
  progress: number;
  expReward: number;
  starsReward: number;
  completedAt: string | null;
}

export interface PromptDTO {
  id: string;
  cycleDate: string;
  promptText: string;
  yourAnswer: { text: string; answeredAt: string } | null;
  partnerAnswered: boolean;
  /** Only populated once the viewer has answered (or the cycle has passed). */
  partnerAnswer: { text: string; answeredAt: string } | null;
}

export interface ActivityDTO {
  id: string;
  partnerSlug: PartnerSlug;
  partnerName: string;
  localCycleDate: string;
  type: StoredActivityType;
  mood: string | null;
  note: string | null;
  photoKey: string | null;
  expEarned: number;
  starsEarned: number;
  createdAt: string;
}

export interface RoomItemDTO {
  id: string;
  itemKey: string;
  name: string;
  category: "hat" | "souvenir" | "furniture" | "prop";
  slot: string | null;
  price: number;
  assetPath: string;
  unlocked: boolean;
  isEquipped: boolean;
  /** Pet ids currently wearing this hat/neckwear item. */
  equippedPetIds?: string[];
  /** Room and slot (ROOM_SLOTS id) the item is placed in, or null when not placed. */
  placedRoom: RoomId | null;
  placedSlot: string | null;
}

/** POST /api/shop body. Placement is required for "place" and optional for "buy". */
export type ShopRequest =
  | { itemKey: string; action: "buy"; placedRoom?: RoomId; placedSlot?: string; petId?: string }
  | { itemKey: string; action: "place"; placedRoom: RoomId; placedSlot: string; petId?: string }
  | { itemKey: string; action: "equip" | "unequip"; petId?: string };

/** POST /api/pet/move body. */
export interface MovePetRequest {
  petId?: string;
  room: RoomId;
}

export interface MovePetResponse {
  state: RoomStateResponse;
  /** False when the pet was already in that room (nothing was written). */
  moved: boolean;
}

export interface MilestoneDTO {
  id: string;
  milestoneKey: string;
  title: string;
  description: string;
  unlockedAt: string | null;
}

export interface HouseDTO {
  id: string;
  houseName: string;
  relationshipType: HouseRelationshipType;
  revision: number;
  /** Composite poll token including revision, member local cycle dates, and 15-min bucket. */
  syncToken?: string;
  /** Plain YYYY-MM-DD chapter dates in the house creator's timezone. */
  chapterStartDay?: string;
  chapterEndDay?: string | null;
  houseTimezone?: string;
  starsBalance: number;
  currentStreak: number;
  longestStreak: number;
  lifetimeFullBowls: number;
  freezeTokens: number;
  soloStarted: boolean;
  housewarmingUnlocked: boolean;
  vinylSong: VinylSongRecord | null;
  pendingAdoption: PendingAdoptionDTO | null;
  feastTray: FeastTrayRecord | null;
  chapter: ChapterState;
  pastChapters: ChapterArchiveDTO[];
  weather: HouseWeatherDTO;
}

export interface RoomStateResponse {
  currentPartner: PartnerSummary;
  partners: {
    you: PartnerSummary;
    partner: PartnerSummary;
  };
  house: HouseDTO;
  /** Backwards-compatible summary of the starter duck and house progress. */
  couple: {
    tripStartDate: string;
    returnDate: string | null;
    petName: string | null;
    petLevel: number;
    petExp: number;
    expForNextLevel: number;
    petStage: PetStage;
    isRadiant: boolean;
    eggWarmedBy: string[];
    unseenEvolution: boolean;
    currentStreak: number;
    longestStreak: number;
    freezeTokens: number;
    starsBalance: number;
    petRoom: RoomId;
    petRoomMovedBy: PartnerSlug | null;
    petRoomMovedAt: string | null;
  };
  pets: PetDTO[];
  availableAdoptionCount: number;
  nextAdoptionAt: number | null;
  pantryTreats: PantryTreatDTO[];
  hiddenGifts: HiddenGiftSummaryDTO[];
  catFlashback: CatFlashbackDTO | null;
  bowl: {
    youFed: boolean;
    partnerFed: boolean;
    state: "empty" | "half" | "full";
    /** Viewer's current 4:00 AM local cycle date (YYYY-MM-DD). */
    activeCycle?: string;
    /** Most recent cycle date (YYYY-MM-DD) where both partners completed the bowl, or null. */
    lastCompletedCycle?: string | null;
  };
  petMood: PetMood;
  countdown: ChapterState;
  latestPartnerNote: {
    partnerName: string;
    partnerSlug: PartnerSlug;
    note: string;
    mood: string | null;
    createdAt: string;
  } | null;
  quests: QuestDTO[];
  todayPrompt: PromptDTO | null;
  roomItems: RoomItemDTO[];
  milestones: MilestoneDTO[];
  recentActivities: ActivityDTO[];
  /** Open invite for Partner 2, or null once they joined. */
  pendingInvite: PendingInviteDTO | null;
}

export interface RoomUnchangedResponse {
  unchanged: true;
  revision: number;
  syncToken?: string;
}

export interface MemoriesResponse {
  filter: "all" | "photos" | "prompts" | "moments";
  activities: ActivityDTO[];
  nextCursor: string | null;
  milestones: MilestoneDTO[];
  prompts: PromptDTO[];
  catFlashback: CatFlashbackDTO | null;
}

export interface ActionFeedback {
  expEarned: number;
  starsEarned: number;
  leveledUp: boolean;
  newLevel: number;
  evolvedTo: PetStage | null;
  completedQuests: string[];
  hatched?: boolean;
  treatAwarded?: TreatType | null;
  favoriteDiscovered?: boolean;
  adoptedPetId?: string;
  message: string;
}

export interface MutationResponse {
  feedback: ActionFeedback;
  state: RoomStateResponse;
}

// ---------------------------------------------------------------------------
// Onboarding and invites

export interface OnboardingStatusDTO {
  /** True once at least one house has been created. */
  initialized: boolean;
  houseCount?: number;
  partnerCount: number;
  hasPartner2: boolean;
}

export interface CreateOnboardingRequest {
  name: string;
  cityLabel: string;
  timezone: string;
  avatarKey: AvatarKey;
  passcode: string;
  partnerName: string;
  partnerCityLabel?: string;
  houseName?: string;
  relationshipType?: HouseRelationshipType;
  chapterType?: HouseChapterType;
  chapterTitle?: string;
  /** `YYYY-MM-DD` (in the creator's timezone) or a full ISO timestamp. */
  tripStartDate: string;
  /** Optional/null for open_ended or living_together chapters. */
  returnDate?: string | null;
  soloStart?: boolean;
  petName?: string | null;
  petCoat?: string;
  petTemperament?: PetTemperament;
}

export interface CreateOnboardingResponse {
  inviteToken: string;
  joinPath: string;
  state: RoomStateResponse;
}

/** Public, non-sensitive preview shown on /join/<token>. */
export interface InvitePreviewDTO {
  houseName: string;
  relationshipType: HouseRelationshipType;
  chapterType: HouseChapterType;
  chapterTitle: string;
  inviterName: string;
  inviterCity: string;
  inviterAvatarKey: AvatarKey;
  suggestedName: string;
  suggestedCity: string;
  suggestedAvatarKey: AvatarKey;
  petName: string | null;
  tripStartDate: string;
  returnDate: string | null;
  soloStarted: boolean;
}

export interface JoinInviteRequest {
  name: string;
  cityLabel: string;
  timezone: string;
  avatarKey: AvatarKey;
  passcode: string;
}

export interface JoinInviteResponse {
  ok: true;
  state: RoomStateResponse;
}

export interface RegenerateInviteResponse {
  inviteToken: string;
  joinPath: string;
}

// ---------------------------------------------------------------------------
// Real-time multiplayer & live presence

export type PresenceActivity =
  | "viewing"
  | "decorating"
  | "prompt"
  | "pantry"
  | "gifts"
  | "shop"
  | "adoption"
  | "memories"
  | "journey"
  | "quests"
  | "pet";

export type LiveEmoteKind = "wave" | "heart" | "hug" | "sparkle" | "music";

export interface LiveMemberPresence {
  memberId: string;
  slug: PartnerSlug;
  name: string;
  avatarKey: AvatarKey;
  online: boolean;
  room: RoomId;
  wing: WingId;
  activity: PresenceActivity;
  updatedAt: string;
}

export type HouseUpdateKind =
  | "checkin"
  | "photo"
  | "prompt"
  | "moment"
  | "pet"
  | "pet_move"
  | "treat"
  | "feast"
  | "gift_hide"
  | "gift_find"
  | "shop"
  | "adoption_pick"
  | "adoption_reveal"
  | "egg_warm"
  | "egg_hatch"
  | "chapter"
  | "settings"
  | "partner_joined"
  | "partner_left"
  | "evolution"
  | "weather";

export type HouseRealtimeEvent =
  | {
      type: "snapshot";
      members: LiveMemberPresence[];
      serverTime: string;
    }
  | {
      type: "presence";
      houseId: string;
      member: LiveMemberPresence;
      serverTime: string;
    }
  | {
      type: "house_update";
      houseId: string;
      revision: number;
      actorSlug: PartnerSlug;
      actorName: string;
      kind: HouseUpdateKind;
      summary?: string;
      room?: RoomId;
      petId?: string;
      celebrate?: boolean;
      serverTime: string;
    }
  | {
      type: "emote";
      houseId: string;
      actorSlug: PartnerSlug;
      actorName: string;
      actorAvatarKey: AvatarKey;
      emote: LiveEmoteKind;
      room: RoomId;
      wing: WingId;
      serverTime: string;
    }
  | {
      type: "pet_pat";
      houseId: string;
      actorSlug: PartnerSlug;
      actorName: string;
      petId: string;
      room: RoomId;
      serverTime: string;
    };
