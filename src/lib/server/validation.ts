/** Pure request-body parsers. Each throws an ApiError(400) with a friendly message. */

import { AVATAR_KEYS, isAvatarKey, type AvatarKey } from "@/db/catalog";
import type {
  GiftKind,
  HouseChapterType,
  HouseRelationshipType,
  PartnerSlug,
  VinylSongRecord,
} from "@/db/schema";
import { CHAPTER_TYPES, type ChapterType } from "@/lib/game/countdown";
import { isValidTimeZone, parseCycleDate, zonedTimeToUtc, type CycleDate } from "@/lib/game/time";
import {
  PET_TEMPERAMENTS,
  SPECIES_CATALOG,
  isPetSpecies,
  isPetTemperament,
  type PetSpecies,
  type PetTemperament,
} from "@/lib/pets";
import { ROOMS, ROOM_IDS, findRoomSlot, isRoomId, type RoomId } from "@/lib/room-slots";
import { badRequest } from "./errors";

export const DEFAULT_DATE_TIMEZONE = "UTC";

export const HOUSE_RELATIONSHIP_TYPES = [
  "couple",
  "friends",
  "family",
  "roommates",
] as const satisfies readonly HouseRelationshipType[];

export const GIFT_KINDS = ["note", "photo", "treat"] as const satisfies readonly GiftKind[];

export const MAX_PHOTO_BYTES = 800 * 1024;
export const MAX_NOTE_LENGTH = 500;
export const MAX_MOOD_LENGTH = 32;
export const MAX_PROMPT_ANSWER_LENGTH = 1000;
export const MAX_PET_NAME_LENGTH = 24;
export const MAX_PARTNER_NAME_LENGTH = 40;
export const MAX_HOUSE_NAME_LENGTH = 48;
export const MAX_CHAPTER_TITLE_LENGTH = 60;
export const MAX_PASSCODE_LENGTH = 128;
export const MAX_CITY_LABEL_LENGTH = 40;
export const MIN_NEW_PASSCODE_LENGTH = 4;
export const MAX_NEW_PASSCODE_LENGTH = 64;
export const MAX_SONG_TITLE_LENGTH = 80;
export const MAX_SONG_ARTIST_LENGTH = 80;
export const MAX_SONG_URL_LENGTH = 512;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HOTSPOT_KEY_RE = /^[a-z0-9_-]{1,48}$/;

export type Body = Record<string, unknown>;

export function asBody(value: unknown): Body {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw badRequest("Request body must be a JSON object.");
  }
  return value as Body;
}

/** Trimmed string, or null when missing/blank. Rejects non-strings and long values. */
function optionalText(body: Body, key: string, maxLength: number): string | null {
  const value = body[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw badRequest(`${key} must be a string.`);
  const trimmed = value.trim();
  if (trimmed.length > maxLength) throw badRequest(`${key} must be at most ${maxLength} characters.`);
  return trimmed.length > 0 ? trimmed : null;
}

function requiredText(body: Body, key: string, maxLength: number): string {
  const value = optionalText(body, key, maxLength);
  if (value === null) throw badRequest(`${key} is required.`);
  return value;
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

function parseOptionalUuid(value: unknown, key: string): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (!isUuid(value)) throw badRequest(`${key} must be a valid id.`);
  return value;
}

function parseRequiredUuid(value: unknown, key: string): string {
  if (!isUuid(value)) throw badRequest(`${key} must be a valid id.`);
  return value;
}

function parseRelationshipType(value: unknown): HouseRelationshipType {
  if (typeof value !== "string" || !(HOUSE_RELATIONSHIP_TYPES as readonly string[]).includes(value)) {
    throw badRequest(`relationshipType must be one of: ${HOUSE_RELATIONSHIP_TYPES.join(", ")}.`);
  }
  return value as HouseRelationshipType;
}

function parseChapterType(value: unknown): HouseChapterType {
  if (typeof value !== "string" || !(CHAPTER_TYPES as readonly string[]).includes(value)) {
    throw badRequest(`chapterType must be one of: ${CHAPTER_TYPES.join(", ")}.`);
  }
  return value as ChapterType;
}

function isEvergreenChapterType(chapterType: HouseChapterType): boolean {
  return chapterType === "open_ended" || chapterType === "living_together";
}

function defaultChapterTitle(chapterType: HouseChapterType): string {
  switch (chapterType) {
    case "countdown":
      return "Countdown Together";
    case "next_trip":
      return "Next Trip";
    case "living_together":
      return "Living Together";
    case "open_ended":
      return "Our Cozy Chapter";
  }
}

// ---------------------------------------------------------------------------
// Auth

export interface LoginInput {
  houseId?: string;
  slug: PartnerSlug;
  passcode: string;
}

export function parseLoginBody(raw: unknown): LoginInput {
  const body = asBody(raw);
  const { slug, passcode } = body;
  if (slug !== "you" && slug !== "partner") throw badRequest('slug must be "you" or "partner".');
  if (typeof passcode !== "string" || passcode.length === 0 || passcode.length > MAX_PASSCODE_LENGTH) {
    throw badRequest("Passcode is required.");
  }
  const houseId = parseOptionalUuid(body.houseId, "houseId");
  return houseId ? { houseId, slug, passcode } : { slug, passcode };
}

// ---------------------------------------------------------------------------
// Egg

export function parsePetName(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw badRequest("petName must be a string.");
  const name = value.trim().replace(/\s+/g, " ");
  if (name.length === 0) return null;
  if (name.length > MAX_PET_NAME_LENGTH) {
    throw badRequest(`Pet name must be at most ${MAX_PET_NAME_LENGTH} characters.`);
  }
  return name;
}

export function parseEggWarmBody(raw: unknown): { petName: string | null; soloHatch: boolean } {
  const body = raw === undefined || raw === null ? {} : asBody(raw);
  if (body.soloHatch !== undefined && typeof body.soloHatch !== "boolean") {
    throw badRequest("soloHatch must be a boolean.");
  }
  return {
    petName: parsePetName(body.petName),
    soloHatch: body.soloHatch === true,
  };
}

// ---------------------------------------------------------------------------
// Activities

export const LOGGABLE_ACTIVITY_TYPES = ["checkin", "photo", "moment", "pet"] as const;
export type LoggableActivityType = (typeof LOGGABLE_ACTIVITY_TYPES)[number];

export interface ActivityInput {
  type: LoggableActivityType;
  awakeStatus: "awake" | "asleep" | null;
  mood: string | null;
  note: string | null;
  photoDataUrl: string | null;
}

export function parseActivityBody(raw: unknown): ActivityInput {
  const body = asBody(raw);
  const type = body.type;
  if (typeof type !== "string" || !(LOGGABLE_ACTIVITY_TYPES as readonly string[]).includes(type)) {
    throw badRequest(`type must be one of: ${LOGGABLE_ACTIVITY_TYPES.join(", ")}.`);
  }

  const awake = body.awakeStatus;
  if (awake !== undefined && awake !== null && awake !== "awake" && awake !== "asleep") {
    throw badRequest('awakeStatus must be "awake" or "asleep".');
  }

  const photo = body.photoDataUrl;
  if (photo !== undefined && photo !== null && typeof photo !== "string") {
    throw badRequest("photoDataUrl must be a string.");
  }
  const photoDataUrl = typeof photo === "string" && photo.length > 0 ? photo : null;
  if (type === "photo" && !photoDataUrl) throw badRequest("A photo is required for a photo drop.");
  if (type !== "photo" && photoDataUrl) throw badRequest("Only photo drops can include a photo.");

  return {
    type: type as LoggableActivityType,
    awakeStatus: awake === "awake" || awake === "asleep" ? awake : null,
    mood: optionalText(body, "mood", MAX_MOOD_LENGTH),
    note: optionalText(body, "note", MAX_NOTE_LENGTH),
    photoDataUrl,
  };
}

export interface ParsedPhoto {
  mime: "image/webp" | "image/jpeg" | "image/png";
  ext: "webp" | "jpg" | "png";
  bytes: Buffer;
}

const PHOTO_DATA_URL_RE = /^data:image\/(webp|jpeg|png);base64,([A-Za-z0-9+/]+={0,2})$/;
/** Base64 length bound checked before decoding so huge payloads are rejected cheaply. */
const MAX_PHOTO_BASE64_LENGTH = Math.ceil(MAX_PHOTO_BYTES / 3) * 4;

function matchesMagicBytes(kind: string, bytes: Buffer): boolean {
  if (kind === "png") {
    return bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  if (kind === "jpeg") {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  // webp: "RIFF" <size> "WEBP"
  return (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  );
}

/**
 * Validates a `data:image/(webp|jpeg|png);base64,...` URL: strict base64,
 * at most MAX_PHOTO_BYTES decoded, and file signature matching the declared type.
 */
export function parsePhotoDataUrl(dataUrl: string): ParsedPhoto {
  const header = dataUrl.slice(0, 40);
  const prefixMatch = /^data:image\/(webp|jpeg|png);base64,/.exec(header);
  if (!prefixMatch) throw badRequest("Photo must be a WebP, JPEG, or PNG image.");
  const payloadLength = dataUrl.length - prefixMatch[0].length;
  if (payloadLength > MAX_PHOTO_BASE64_LENGTH) {
    throw badRequest(`Photo is too large. Keep it under ${Math.round(MAX_PHOTO_BYTES / 1024)} KB.`);
  }

  const match = PHOTO_DATA_URL_RE.exec(dataUrl);
  if (!match || !match[1] || !match[2] || match[2].length % 4 !== 0) {
    throw badRequest("Photo data is not valid base64.");
  }
  const kind = match[1];
  const bytes = Buffer.from(match[2], "base64");
  if (bytes.length === 0) throw badRequest("Photo is empty.");
  if (bytes.length > MAX_PHOTO_BYTES) {
    throw badRequest(`Photo is too large. Keep it under ${Math.round(MAX_PHOTO_BYTES / 1024)} KB.`);
  }
  if (!matchesMagicBytes(kind, bytes)) throw badRequest("Photo contents do not match its image type.");

  if (kind === "png") return { mime: "image/png", ext: "png", bytes };
  if (kind === "jpeg") return { mime: "image/jpeg", ext: "jpg", bytes };
  return { mime: "image/webp", ext: "webp", bytes };
}

// ---------------------------------------------------------------------------
// Prompts

export function isCycleDate(value: unknown): value is CycleDate {
  if (typeof value !== "string") return false;
  try {
    const { year, month, day } = parseCycleDate(value);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  } catch {
    return false;
  }
}

export function parsePromptAnswerBody(raw: unknown): { cycleDate: CycleDate | null; text: string } {
  const body = asBody(raw);
  const cycleDate = body.cycleDate;
  if (cycleDate !== undefined && cycleDate !== null && !isCycleDate(cycleDate)) {
    throw badRequest("cycleDate must be a YYYY-MM-DD date.");
  }
  return {
    cycleDate: typeof cycleDate === "string" ? cycleDate : null,
    text: requiredText(body, "text", MAX_PROMPT_ANSWER_LENGTH),
  };
}

// ---------------------------------------------------------------------------
// Shop

export const SHOP_ACTIONS = ["buy", "place", "equip", "unequip"] as const;
export type ShopAction = (typeof SHOP_ACTIONS)[number];

export interface ShopInput {
  itemKey: string;
  action: ShopAction;
  /** Set together, only for "buy" and "place"; always a known ROOM_SLOTS entry. */
  placedRoom?: RoomId;
  placedSlot?: string;
  /** Optional target pet for hats/neckwear. Defaults to the starter duck. */
  petId?: string;
}

export function parseShopBody(raw: unknown): ShopInput {
  const body = asBody(raw);
  const { itemKey, action } = body;
  if (typeof itemKey !== "string" || !/^[a-z0-9_]{1,64}$/.test(itemKey)) {
    throw badRequest("itemKey is required.");
  }
  if (typeof action !== "string" || !(SHOP_ACTIONS as readonly string[]).includes(action)) {
    throw badRequest('action must be "buy", "place", "equip", or "unequip".');
  }
  const petId = parseOptionalUuid(body.petId, "petId");
  const input: ShopInput = {
    itemKey,
    action: action as ShopAction,
    ...(petId ? { petId } : {}),
  };
  if (action !== "buy" && action !== "place") return input;

  const placedRoom = body.placedRoom ?? null;
  const placedSlot = body.placedSlot ?? null;
  if (placedRoom === null && placedSlot === null) {
    if (action === "place") throw badRequest("placedRoom and placedSlot are required to place an item.");
    return input;
  }
  if (!isRoomId(placedRoom)) {
    throw badRequest(`placedRoom must be one of: ${ROOM_IDS.join(", ")}.`);
  }
  if (typeof placedSlot !== "string" || !findRoomSlot(placedRoom, placedSlot)) {
    throw badRequest(`placedSlot isn't a spot in the ${ROOMS[placedRoom].label}.`);
  }
  return { ...input, placedRoom, placedSlot };
}

// ---------------------------------------------------------------------------
// Pet room

export interface MovePetInput {
  petId?: string;
  room: RoomId;
}

export function parseMovePetInput(raw: unknown): MovePetInput {
  const body = asBody(raw);
  if (!isRoomId(body.room)) {
    throw badRequest(`room must be one of: ${ROOM_IDS.join(", ")}.`);
  }
  const petId = parseOptionalUuid(body.petId, "petId");
  return petId ? { petId, room: body.room } : { room: body.room };
}

// ---------------------------------------------------------------------------
// Pet adoption

export type AdoptPetInput =
  | {
      action: "pick";
      species: PetSpecies;
      coat: string;
      temperament: PetTemperament;
    }
  | {
      action: "reveal";
      petName: string;
    };

export function parseAdoptPetBody(raw: unknown): AdoptPetInput {
  const body = asBody(raw);
  const action = body.action;
  if (action === "pick") {
    if (!isPetSpecies(body.species) || body.species === "duck") {
      throw badRequest("species must be one of: cat, bunny, frog, corgi.");
    }
    const def = SPECIES_CATALOG[body.species];
    if (typeof body.coat !== "string" || !def.coats.includes(body.coat)) {
      throw badRequest(`coat for ${body.species} must be one of: ${def.coats.join(", ")}.`);
    }
    if (!isPetTemperament(body.temperament)) {
      throw badRequest(`temperament must be one of: ${PET_TEMPERAMENTS.join(", ")}.`);
    }
    return {
      action: "pick",
      species: body.species,
      coat: body.coat,
      temperament: body.temperament,
    };
  }
  if (action === "reveal") {
    const petName = parsePetName(body.petName);
    if (!petName) throw badRequest("A name is required when lifting the blanket.");
    return { action: "reveal", petName };
  }
  throw badRequest('action must be "pick" or "reveal".');
}

// ---------------------------------------------------------------------------
// Pantry treats & Co-op Feast

export type TreatActionInput =
  | { action: "feed"; petId: string; treatId: string | null }
  | { action: "save"; treatId: string; note: string | null }
  | { action: "feast"; treatId: string; dismiss?: false }
  | { action: "feast"; dismiss: true }
  | { action: "feast_seen" }
  | { action: "feast_dismiss" };

export function parseTreatBody(raw: unknown): TreatActionInput {
  const body = asBody(raw);
  const action = body.action;
  if (action === "feed") {
    const petId = parseRequiredUuid(body.petId, "petId");
    const treatId = parseOptionalUuid(body.treatId, "treatId") ?? null;
    return { action: "feed", petId, treatId };
  }
  if (action === "save") {
    const treatId = parseRequiredUuid(body.treatId, "treatId");
    return { action: "save", treatId, note: optionalText(body, "note", 140) };
  }
  if (action === "feast") {
    if (body.dismiss === true) {
      return { action: "feast", dismiss: true };
    }
    const treatId = parseRequiredUuid(body.treatId, "treatId");
    return { action: "feast", treatId };
  }
  if (action === "feast_seen") {
    return { action: "feast_seen" };
  }
  if (action === "feast_dismiss") {
    return { action: "feast_dismiss" };
  }
  throw badRequest('action must be "feed", "save", "feast", "feast_seen", or "feast_dismiss".');
}

// ---------------------------------------------------------------------------
// Hidden gifts

export interface CreateGiftInput {
  room: RoomId;
  hotspotKey: string;
  kind: GiftKind;
  note: string | null;
  photoDataUrl: string | null;
  treatId: string | null;
}

export function parseCreateGiftBody(raw: unknown): CreateGiftInput {
  const body = asBody(raw);
  if (!isRoomId(body.room)) {
    throw badRequest(`room must be one of: ${ROOM_IDS.join(", ")}.`);
  }
  if (typeof body.hotspotKey !== "string" || !HOTSPOT_KEY_RE.test(body.hotspotKey)) {
    throw badRequest("hotspotKey is invalid.");
  }
  const kind = body.kind;
  if (typeof kind !== "string" || !(GIFT_KINDS as readonly string[]).includes(kind)) {
    throw badRequest('kind must be "note", "photo", or "treat".');
  }
  const note = optionalText(body, "note", MAX_NOTE_LENGTH);
  const rawPhoto = body.photoDataUrl;
  if (rawPhoto !== undefined && rawPhoto !== null && typeof rawPhoto !== "string") {
    throw badRequest("photoDataUrl must be a string.");
  }
  const photoDataUrl = typeof rawPhoto === "string" && rawPhoto.length > 0 ? rawPhoto : null;
  const treatId = parseOptionalUuid(body.treatId, "treatId") ?? null;

  if (kind === "note" && !note) throw badRequest("A note is required for a note gift.");
  if (kind === "photo" && !photoDataUrl) throw badRequest("A photo is required for a photo gift.");
  if (kind === "treat" && !treatId) throw badRequest("treatId is required for a treat gift.");
  if (kind !== "photo" && photoDataUrl) throw badRequest("Only photo gifts can include a photo.");

  return {
    room: body.room,
    hotspotKey: body.hotspotKey,
    kind: kind as GiftKind,
    note,
    photoDataUrl,
    treatId,
  };
}

export function parseFindGiftBody(raw: unknown): { giftId: string } {
  const body = asBody(raw);
  return { giftId: parseRequiredUuid(body.giftId, "giftId") };
}

// ---------------------------------------------------------------------------
// Chapters

export interface CreateChapterInput {
  chapterType: HouseChapterType;
  title: string;
  startDate: Date;
  endDate: Date | null;
}

export function parseCreateChapterBody(raw: unknown, timeZone = DEFAULT_DATE_TIMEZONE): CreateChapterInput {
  const body = asBody(raw);
  const chapterType = parseChapterType(body.chapterType);
  const title = optionalText(body, "title", MAX_CHAPTER_TITLE_LENGTH) ?? defaultChapterTitle(chapterType);
  const startDate =
    body.startDate !== undefined && body.startDate !== null
      ? parseTripDate(body.startDate, "startDate", timeZone)
      : new Date();
  const hasEnd = body.endDate !== undefined && body.endDate !== null && body.endDate !== "";
  const endDate = hasEnd ? parseTripDate(body.endDate, "endDate", timeZone) : null;

  if (!isEvergreenChapterType(chapterType) && !endDate) {
    throw badRequest("endDate is required for countdown and next_trip chapters.");
  }
  if (endDate && endDate.getTime() <= startDate.getTime()) {
    throw badRequest("End date must be after the start date.");
  }
  return { chapterType, title, startDate, endDate };
}

// ---------------------------------------------------------------------------
// Vinyl song

export type VinylSongInput = Pick<VinylSongRecord, "title" | "artist" | "url">;

export function parseVinylSong(value: unknown): VinylSongInput | null {
  if (value === null) return null;
  const body = asBody(value);
  const title = requiredText(body, "title", MAX_SONG_TITLE_LENGTH);
  const artist = optionalText(body, "artist", MAX_SONG_ARTIST_LENGTH) ?? "";
  const url = requiredText(body, "url", MAX_SONG_URL_LENGTH);
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw badRequest("vinylSong.url must be a valid https URL.");
  }
  if (parsed.protocol !== "https:") {
    throw badRequest("vinylSong.url must use https.");
  }
  return { title, artist, url: parsed.toString() };
}

// ---------------------------------------------------------------------------
// Settings

export interface SettingsInput {
  /** Optional pet id when renaming a specific companion; defaults to starter duck. */
  petId?: string;
  /** undefined = unchanged, null = clear. */
  petName?: string | null;
  /** Display name of the signed-in member. */
  partnerName?: string;
  /** City label of the signed-in member. */
  cityLabel?: string;
  /** IANA timezone of the signed-in member. */
  timezone?: string;
  /** Avatar key of the signed-in member. */
  avatarKey?: AvatarKey;
  houseName?: string;
  relationshipType?: HouseRelationshipType;
  chapterType?: HouseChapterType;
  chapterTitle?: string;
  tripStartDate?: Date;
  /** undefined = unchanged, null = clear (valid for evergreen chapters). */
  returnDate?: Date | null;
  /** undefined = unchanged, null = clear. */
  vinylSong?: VinylSongInput | null;
}

/** Accepts `YYYY-MM-DD` (midnight in `timeZone`) or a full ISO timestamp. */
export function parseTripDate(value: unknown, key: string, timeZone = DEFAULT_DATE_TIMEZONE): Date {
  if (typeof value !== "string" || value.length > 40) throw badRequest(`${key} must be a date.`);
  if (isCycleDate(value)) {
    const safeTz = isValidTimeZone(timeZone) ? timeZone : DEFAULT_DATE_TIMEZONE;
    return zonedTimeToUtc(value, safeTz);
  }
  if (!/^\d{4}-\d{2}-\d{2}T/.test(value)) throw badRequest(`${key} must be a YYYY-MM-DD date.`);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw badRequest(`${key} must be a valid date.`);
  return date;
}

function parseTimezone(tz: unknown): string {
  if (typeof tz !== "string" || tz.length > 64 || !isValidTimeZone(tz)) {
    throw badRequest("timezone must be an IANA timezone like America/Toronto.");
  }
  return tz;
}

function parseAvatarKey(value: unknown): AvatarKey {
  if (!isAvatarKey(value)) {
    throw badRequest(`avatarKey must be one of: ${AVATAR_KEYS.join(", ")}.`);
  }
  return value;
}

export function parseSettingsBody(
  raw: unknown,
  houseTimeZone = DEFAULT_DATE_TIMEZONE,
  options?: { isHouseCreator?: boolean },
): SettingsInput {
  const body = asBody(raw);
  const parsedTimezone = body.timezone !== undefined ? parseTimezone(body.timezone) : undefined;
  const isHouseCreator = options?.isHouseCreator ?? true;
  const effectiveDateTz =
    isHouseCreator && parsedTimezone !== undefined ? parsedTimezone : houseTimeZone;
  const input: SettingsInput = {};

  const petId = parseOptionalUuid(body.petId, "petId");
  if (petId) input.petId = petId;
  if ("petName" in body) input.petName = parsePetName(body.petName);
  if (body.partnerName !== undefined) {
    input.partnerName = requiredText(body, "partnerName", MAX_PARTNER_NAME_LENGTH);
  }
  if (body.cityLabel !== undefined) {
    input.cityLabel = requiredText(body, "cityLabel", MAX_CITY_LABEL_LENGTH);
  }
  if (parsedTimezone !== undefined) input.timezone = parsedTimezone;
  if (body.avatarKey !== undefined) input.avatarKey = parseAvatarKey(body.avatarKey);
  if (body.houseName !== undefined) {
    input.houseName = requiredText(body, "houseName", MAX_HOUSE_NAME_LENGTH);
  }
  if (body.relationshipType !== undefined) {
    input.relationshipType = parseRelationshipType(body.relationshipType);
  }
  if (body.chapterType !== undefined) {
    input.chapterType = parseChapterType(body.chapterType);
  }
  if (body.chapterTitle !== undefined) {
    input.chapterTitle = requiredText(body, "chapterTitle", MAX_CHAPTER_TITLE_LENGTH);
  }
  if (body.tripStartDate !== undefined) {
    input.tripStartDate = parseTripDate(body.tripStartDate, "tripStartDate", effectiveDateTz);
  }
  if ("returnDate" in body) {
    input.returnDate =
      body.returnDate === null || body.returnDate === ""
        ? null
        : parseTripDate(body.returnDate, "returnDate", effectiveDateTz);
  }
  if ("vinylSong" in body) {
    input.vinylSong = parseVinylSong(body.vinylSong);
  }

  if (Object.keys(input).length === 0) throw badRequest("Nothing to update.");
  return input;
}

// ---------------------------------------------------------------------------
// Onboarding and invites

export interface PartnerProfileInput {
  name: string;
  cityLabel: string;
  timezone: string;
  avatarKey: AvatarKey;
  passcode: string;
}

export interface OnboardingInput extends PartnerProfileInput {
  partnerName: string;
  partnerCityLabel: string;
  houseName: string;
  relationshipType: HouseRelationshipType;
  chapterType: HouseChapterType;
  chapterTitle: string;
  tripStartDate: Date;
  returnDate: Date | null;
  soloStart: boolean;
  petName: string | null;
  petCoat: string;
  petTemperament: PetTemperament;
}

/** Collapses inner whitespace so names render cleanly in the room. */
function cleanName(body: Body, key: string, label: string, maxLength: number): string {
  const value = body[key];
  if (value !== undefined && value !== null && typeof value !== "string") {
    throw badRequest(`${label} must be text.`);
  }
  const cleaned = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (cleaned.length === 0) throw badRequest(`${label} is required.`);
  if (cleaned.length > maxLength) throw badRequest(`${label} must be at most ${maxLength} characters.`);
  return cleaned;
}

function parseNewPasscode(value: unknown): string {
  if (typeof value !== "string") throw badRequest("Passcode is required.");
  if (value.length < MIN_NEW_PASSCODE_LENGTH) {
    throw badRequest(`Passcode must be at least ${MIN_NEW_PASSCODE_LENGTH} characters.`);
  }
  if (value.length > MAX_NEW_PASSCODE_LENGTH) {
    throw badRequest(`Passcode must be at most ${MAX_NEW_PASSCODE_LENGTH} characters.`);
  }
  return value;
}

/** Profile fields shared by Partner 1 onboarding and Partner 2 joining. */
export function parsePartnerProfile(raw: unknown): PartnerProfileInput {
  const body = asBody(raw);
  return {
    name: cleanName(body, "name", "Name", MAX_PARTNER_NAME_LENGTH),
    cityLabel: cleanName(body, "cityLabel", "City", MAX_CITY_LABEL_LENGTH),
    timezone: parseTimezone(body.timezone),
    avatarKey: parseAvatarKey(body.avatarKey),
    passcode: parseNewPasscode(body.passcode),
  };
}

export function parseOnboardingBody(raw: unknown): OnboardingInput {
  const body = asBody(raw);
  const profile = parsePartnerProfile(body);
  const partnerName = cleanName(body, "partnerName", "Partner name", MAX_PARTNER_NAME_LENGTH);
  const rawPartnerCity = body.partnerCityLabel;
  const partnerCityBlank =
    rawPartnerCity === undefined ||
    rawPartnerCity === null ||
    (typeof rawPartnerCity === "string" && rawPartnerCity.trim().length === 0);
  const partnerCityLabel = partnerCityBlank
    ? "Home"
    : cleanName(body, "partnerCityLabel", "Partner city", MAX_CITY_LABEL_LENGTH);

  const relationshipType =
    body.relationshipType !== undefined ? parseRelationshipType(body.relationshipType) : "couple";
  const chapterType =
    body.chapterType !== undefined ? parseChapterType(body.chapterType) : "countdown";
  const chapterTitle =
    optionalText(body, "chapterTitle", MAX_CHAPTER_TITLE_LENGTH) ?? defaultChapterTitle(chapterType);
  const houseName =
    optionalText(body, "houseName", MAX_HOUSE_NAME_LENGTH) ?? `${profile.name}'s Homestead`;

  const rawStart = body.tripStartDate ?? body.chapterStartDate;
  const rawEnd = body.returnDate ?? body.chapterEndDate;
  const tripStartDate =
    rawStart !== undefined && rawStart !== null && rawStart !== ""
      ? parseTripDate(rawStart, "tripStartDate", profile.timezone)
      : new Date();
  const hasEnd = rawEnd !== undefined && rawEnd !== null && rawEnd !== "";
  const returnDate = hasEnd ? parseTripDate(rawEnd, "returnDate", profile.timezone) : null;

  if (!isEvergreenChapterType(chapterType) && !returnDate) {
    throw badRequest("Return date is required for countdown and next_trip chapters.");
  }
  if (returnDate && returnDate.getTime() <= tripStartDate.getTime()) {
    throw badRequest("Return date must be after the trip start date.");
  }

  if (body.soloStart !== undefined && typeof body.soloStart !== "boolean") {
    throw badRequest("soloStart must be a boolean.");
  }
  const soloStart = body.soloStart === true;
  const petName = parsePetName(body.petName);
  const duckCoats = SPECIES_CATALOG.duck.coats;
  const petCoat =
    body.petCoat === undefined || body.petCoat === null
      ? duckCoats[0]!
      : typeof body.petCoat === "string" && duckCoats.includes(body.petCoat)
        ? body.petCoat
        : (() => {
            throw badRequest(`petCoat must be one of: ${duckCoats.join(", ")}.`);
          })();
  const petTemperament =
    body.petTemperament === undefined || body.petTemperament === null
      ? "bold"
      : isPetTemperament(body.petTemperament)
        ? body.petTemperament
        : (() => {
            throw badRequest(`petTemperament must be one of: ${PET_TEMPERAMENTS.join(", ")}.`);
          })();

  return {
    ...profile,
    partnerName,
    partnerCityLabel,
    houseName,
    relationshipType,
    chapterType,
    chapterTitle,
    tripStartDate,
    returnDate,
    soloStart,
    petName,
    petCoat,
    petTemperament,
  };
}

export const parseJoinInviteBody = parsePartnerProfile;

/** Invite tokens are 24-char base64url strings; this only rejects obviously bad input. */
export function isInviteTokenShape(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(value);
}

// ---------------------------------------------------------------------------
// Memories query

export type MemoriesFilter = "all" | "photos" | "prompts" | "moments";
const MEMORIES_FILTERS: readonly MemoriesFilter[] = ["all", "photos", "prompts", "moments"];

export interface MemoriesQuery {
  filter: MemoriesFilter;
  cursor: { createdAt: Date; id: string | null } | null;
  limit: number;
}

export function parseMemoriesQuery(searchParams: URLSearchParams): MemoriesQuery {
  const rawFilter = searchParams.get("filter") ?? "all";
  if (!(MEMORIES_FILTERS as readonly string[]).includes(rawFilter)) {
    throw badRequest(`filter must be one of: ${MEMORIES_FILTERS.join(", ")}.`);
  }

  const rawLimit = searchParams.get("limit");
  let limit = 30;
  if (rawLimit !== null && rawLimit !== "") {
    const parsed = Number(rawLimit);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
      throw badRequest("limit must be an integer between 1 and 100.");
    }
    limit = parsed;
  }

  const rawCursor = searchParams.get("cursor");
  let cursor: MemoriesQuery["cursor"] = null;
  if (rawCursor) {
    const [isoPart, idPart] = rawCursor.split("|");
    const createdAt = isoPart ? new Date(isoPart) : new Date(Number.NaN);
    if (Number.isNaN(createdAt.getTime())) throw badRequest("cursor is invalid.");
    if (idPart !== undefined && idPart.length > 0 && !isUuid(idPart)) {
      throw badRequest("cursor is invalid.");
    }
    cursor = { createdAt, id: idPart && idPart.length > 0 ? idPart : null };
  }

  return { filter: rawFilter as MemoriesFilter, cursor, limit };
}

export type DeleteAccountAction = "leave" | "delete";

export interface DeleteAccountInput {
  passcode: string;
  action?: DeleteAccountAction;
}

export function parseDeleteAccountBody(raw: unknown): DeleteAccountInput {
  const body = asBody(raw);
  const action = body.action;
  if (action !== undefined && action !== null && action !== "leave" && action !== "delete") {
    throw badRequest('action must be "leave" or "delete".');
  }
  const passcode =
    typeof body.passcode === "string" && body.passcode.length <= MAX_PASSCODE_LENGTH
      ? body.passcode
      : "";
  return {
    passcode,
    ...(action === "leave" || action === "delete" ? { action } : {}),
  };
}

export function parseSinceRev(searchParams: URLSearchParams): number | null {
  const raw = searchParams.get("sinceRev");
  if (raw === null || raw === "") return null;
  if (!/^\d+$/.test(raw)) return null;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}
