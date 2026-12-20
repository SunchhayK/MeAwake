/** Pure request-body parsers. Each throws an ApiError(400) with a friendly message. */

import { isAvatarKey, type AvatarKey } from "@/db/catalog";
import type { PartnerSlug } from "@/db/schema";
import { isValidTimeZone, parseCycleDate, zonedTimeToUtc, type CycleDate } from "@/lib/game/time";
import { ROOMS, findRoomSlot, isRoomId, type RoomId } from "@/lib/room-slots";
import { badRequest } from "./errors";

export const ROOM_TIMEZONE = "America/Toronto";

export const MAX_PHOTO_BYTES = 800 * 1024;
export const MAX_NOTE_LENGTH = 500;
export const MAX_MOOD_LENGTH = 32;
export const MAX_PROMPT_ANSWER_LENGTH = 1000;
export const MAX_PET_NAME_LENGTH = 24;
export const MAX_PARTNER_NAME_LENGTH = 40;
export const MAX_PASSCODE_LENGTH = 128;
export const MAX_CITY_LABEL_LENGTH = 40;
export const MIN_NEW_PASSCODE_LENGTH = 4;
export const MAX_NEW_PASSCODE_LENGTH = 64;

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

// ---------------------------------------------------------------------------
// Auth

export interface LoginInput {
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
  return { slug, passcode };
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

export function parseEggWarmBody(raw: unknown): { petName: string | null } {
  const body = raw === undefined || raw === null ? {} : asBody(raw);
  return { petName: parsePetName(body.petName) };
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
  const input: ShopInput = { itemKey, action: action as ShopAction };
  if (action !== "buy" && action !== "place") return input;

  const placedRoom = body.placedRoom ?? null;
  const placedSlot = body.placedSlot ?? null;
  if (placedRoom === null && placedSlot === null) {
    if (action === "place") throw badRequest("placedRoom and placedSlot are required to place an item.");
    return input;
  }
  if (!isRoomId(placedRoom)) throw badRequest('placedRoom must be "living", "loft", or "garden".');
  if (typeof placedSlot !== "string" || !findRoomSlot(placedRoom, placedSlot)) {
    throw badRequest(`placedSlot isn't a spot in the ${ROOMS[placedRoom].label}.`);
  }
  return { ...input, placedRoom, placedSlot };
}

// ---------------------------------------------------------------------------
// Pet room

export interface MovePetInput {
  room: RoomId;
}

export function parseMovePetInput(raw: unknown): MovePetInput {
  const body = asBody(raw);
  if (!isRoomId(body.room)) throw badRequest('room must be "living", "loft", or "garden".');
  return { room: body.room };
}

// ---------------------------------------------------------------------------
// Settings

export interface SettingsInput {
  /** undefined = unchanged, null = clear. */
  petName?: string | null;
  /** Display name of the signed-in partner. */
  partnerName?: string;
  /** IANA timezone of the signed-in partner. */
  timezone?: string;
  tripStartDate?: Date;
  returnDate?: Date;
}

/** Accepts `YYYY-MM-DD` (midnight in Montreal) or a full ISO timestamp. */
export function parseTripDate(value: unknown, key: string): Date {
  if (typeof value !== "string" || value.length > 40) throw badRequest(`${key} must be a date.`);
  if (isCycleDate(value)) return zonedTimeToUtc(value, ROOM_TIMEZONE);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(value)) throw badRequest(`${key} must be a YYYY-MM-DD date.`);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw badRequest(`${key} must be a valid date.`);
  return date;
}

export function parseSettingsBody(raw: unknown): SettingsInput {
  const body = asBody(raw);
  const input: SettingsInput = {};

  if ("petName" in body) input.petName = parsePetName(body.petName);
  if (body.partnerName !== undefined) {
    input.partnerName = requiredText(body, "partnerName", MAX_PARTNER_NAME_LENGTH);
  }
  if (body.timezone !== undefined) input.timezone = parseTimezone(body.timezone);
  if (body.tripStartDate !== undefined) input.tripStartDate = parseTripDate(body.tripStartDate, "tripStartDate");
  if (body.returnDate !== undefined) input.returnDate = parseTripDate(body.returnDate, "returnDate");

  if (Object.keys(input).length === 0) throw badRequest("Nothing to update.");
  return input;
}

function parseTimezone(tz: unknown): string {
  if (typeof tz !== "string" || tz.length > 64 || !isValidTimeZone(tz)) {
    throw badRequest("timezone must be an IANA timezone like America/Toronto.");
  }
  return tz;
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
  tripStartDate: Date;
  returnDate: Date;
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

function parseAvatarKey(value: unknown): AvatarKey {
  if (!isAvatarKey(value)) throw badRequest('avatarKey must be "beanie" or "lily".');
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
  const tripStartDate = parseTripDate(body.tripStartDate, "tripStartDate");
  const returnDate = parseTripDate(body.returnDate, "returnDate");
  if (returnDate.getTime() <= tripStartDate.getTime()) {
    throw badRequest("Return date must be after the trip start date.");
  }
  return { ...profile, partnerName, partnerCityLabel, tripStartDate, returnDate };
}

export const parseJoinInviteBody = parsePartnerProfile;

/** Invite tokens are 24-char base64url strings; this only rejects obviously bad input. */
export function isInviteTokenShape(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(value);
}
