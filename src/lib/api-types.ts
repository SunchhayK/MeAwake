import type { AvatarKey } from "@/db/catalog";
import type { PartnerSlug } from "@/db/schema";
import type { CountdownState } from "@/lib/game/countdown";
import type { ActivityType, PetStage } from "@/lib/game/progression";
import type { PetMood } from "@/lib/game/streak";
import type { RoomId } from "@/lib/room-slots";

export type { AvatarKey, RoomId };

export interface PartnerSummary {
  /** Partner uuid, or "pending" for the placeholder shown before Partner 2 joins. */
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
  type: ActivityType;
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
  /** Room and slot (ROOM_SLOTS id) the item is placed in, or null when not placed. */
  placedRoom: RoomId | null;
  placedSlot: string | null;
}

/** POST /api/shop body. Placement is required for "place" and optional for "buy". */
export type ShopRequest =
  | { itemKey: string; action: "buy"; placedRoom?: RoomId; placedSlot?: string }
  | { itemKey: string; action: "place"; placedRoom: RoomId; placedSlot: string }
  | { itemKey: string; action: "equip" | "unequip" };

/** POST /api/pet/move body. */
export interface MovePetRequest {
  room: RoomId;
}

export interface MovePetResponse {
  state: RoomStateResponse;
  /** False when the duck was already in that room (nothing was written). */
  moved: boolean;
}

export interface MilestoneDTO {
  id: string;
  milestoneKey: string;
  title: string;
  description: string;
  unlockedAt: string | null;
}

export interface RoomStateResponse {
  currentPartner: PartnerSummary;
  partners: {
    you: PartnerSummary;
    partner: PartnerSummary;
  };
  couple: {
    tripStartDate: string;
    returnDate: string;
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
    /** Floor the duck is on; both partners see the same one. */
    petRoom: RoomId;
    petRoomMovedBy: PartnerSlug | null;
    petRoomMovedAt: string | null;
  };
  bowl: {
    youFed: boolean;
    partnerFed: boolean;
    state: "empty" | "half" | "full";
  };
  petMood: PetMood;
  countdown: CountdownState;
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

export interface ActionFeedback {
  expEarned: number;
  starsEarned: number;
  leveledUp: boolean;
  newLevel: number;
  evolvedTo: PetStage | null;
  completedQuests: string[];
  hatched?: boolean;
  message: string;
}

export interface MutationResponse {
  feedback: ActionFeedback;
  state: RoomStateResponse;
}

// ---------------------------------------------------------------------------
// Onboarding and invites

export interface OnboardingStatusDTO {
  /** True once Partner 1 has been created. */
  initialized: boolean;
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
  /** `YYYY-MM-DD` (midnight in Montreal) or a full ISO timestamp. */
  tripStartDate: string;
  returnDate: string;
}

export interface CreateOnboardingResponse {
  inviteToken: string;
  joinPath: string;
  state: RoomStateResponse;
}

/** Public, non-sensitive preview shown on /join/<token>. */
export interface InvitePreviewDTO {
  inviterName: string;
  inviterCity: string;
  inviterAvatarKey: AvatarKey;
  suggestedName: string;
  suggestedCity: string;
  suggestedAvatarKey: AvatarKey;
  petName: string | null;
  tripStartDate: string;
  returnDate: string;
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
