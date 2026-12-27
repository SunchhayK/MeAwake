import { describe, expect, it } from "vitest";
import { ApiError } from "../errors";
import {
  activityMessage,
  countdownMilestoneKeys,
  isFeedingActivity,
  isUnseenEvolution,
  pickLatestPartnerNote,
  planEquipChanges,
  progressMilestoneKeys,
  toPromptDTO,
} from "../room-logic";
import {
  MAX_PHOTO_BYTES,
  parseActivityBody,
  parseEggWarmBody,
  parseLoginBody,
  parsePhotoDataUrl,
  parsePromptAnswerBody,
  parseSettingsBody,
  parseShopBody,
} from "../validation";

const PNG_HEADER = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_HEADER = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const WEBP_HEADER = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0, 0, 0, 0]), Buffer.from("WEBP")]);

function dataUrl(mime: string, bytes: Buffer): string {
  return `data:${mime};base64,${bytes.toString("base64")}`;
}

function expect400(fn: () => unknown, message?: RegExp) {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(400);
    if (message) expect((error as ApiError).message).toMatch(message);
    return;
  }
  throw new Error("expected a 400 ApiError");
}

describe("parsePhotoDataUrl", () => {
  it("accepts png, jpeg, and webp with matching signatures", () => {
    const png = parsePhotoDataUrl(dataUrl("image/png", Buffer.concat([PNG_HEADER, Buffer.alloc(32)])));
    expect(png).toMatchObject({ ext: "png", mime: "image/png" });
    expect(png.bytes.length).toBe(40);
    expect(parsePhotoDataUrl(dataUrl("image/jpeg", Buffer.concat([JPEG_HEADER, Buffer.alloc(8)]))).ext).toBe("jpg");
    expect(parsePhotoDataUrl(dataUrl("image/webp", Buffer.concat([WEBP_HEADER, Buffer.alloc(8)]))).ext).toBe("webp");
  });

  it("rejects other types, bad base64, and mismatched contents", () => {
    expect400(() => parsePhotoDataUrl(dataUrl("image/gif", Buffer.from("GIF89a"))), /WebP, JPEG, or PNG/);
    expect400(() => parsePhotoDataUrl("data:image/png;base64,@@@notbase64"), /base64/);
    expect400(() => parsePhotoDataUrl("data:image/png;base64,abc"), /base64/);
    expect400(() => parsePhotoDataUrl(dataUrl("image/png", Buffer.concat([JPEG_HEADER, Buffer.alloc(8)]))), /match/);
    expect400(() => parsePhotoDataUrl("data:image/svg+xml;base64,PHN2Zz4="));
  });

  it("enforces the decoded size limit", () => {
    const atLimit = Buffer.concat([PNG_HEADER, Buffer.alloc(MAX_PHOTO_BYTES - PNG_HEADER.length)]);
    expect(parsePhotoDataUrl(dataUrl("image/png", atLimit)).bytes.length).toBe(MAX_PHOTO_BYTES);
    const tooBig = Buffer.concat([PNG_HEADER, Buffer.alloc(MAX_PHOTO_BYTES)]);
    expect400(() => parsePhotoDataUrl(dataUrl("image/png", tooBig)), /too large/);
  });
});

describe("request body parsers", () => {
  it("parses login bodies with optional houseId", () => {
    const houseId = "9a4d2f00-2222-4b4b-8d8d-000000000099";
    expect(parseLoginBody({ slug: "you", passcode: "1234" })).toEqual({ slug: "you", passcode: "1234" });
    expect(parseLoginBody({ houseId, slug: "partner", passcode: "1234" })).toEqual({
      houseId,
      slug: "partner",
      passcode: "1234",
    });
    expect400(() => parseLoginBody({ houseId: "bad", slug: "you", passcode: "1234" }));
    expect400(() => parseLoginBody({ slug: "admin", passcode: "1234" }));
    expect400(() => parseLoginBody({ slug: "partner" }));
    expect400(() => parseLoginBody(null));
  });

  it("parses activities, trimming text and requiring photos only for photo drops", () => {
    expect(parseActivityBody({ type: "checkin", awakeStatus: "awake", mood: " happy ", note: "  " })).toEqual({
      type: "checkin",
      awakeStatus: "awake",
      mood: "happy",
      note: null,
      photoDataUrl: null,
    });
    expect400(() => parseActivityBody({ type: "prompt" }), /type must be/);
    expect400(() => parseActivityBody({ type: "photo" }), /photo is required/);
    expect400(() => parseActivityBody({ type: "checkin", photoDataUrl: "data:image/png;base64,AAAA" }));
    expect400(() => parseActivityBody({ type: "checkin", awakeStatus: "sleepy" }));
    expect400(() => parseActivityBody({ type: "moment", note: "x".repeat(501) }), /at most 500/);
  });

  it("parses egg, prompt, and shop bodies", () => {
    expect(parseEggWarmBody(undefined)).toEqual({ petName: null, soloHatch: false });
    expect(parseEggWarmBody({ petName: "  Sir   Quacks ", soloHatch: true })).toEqual({
      petName: "Sir Quacks",
      soloHatch: true,
    });
    expect400(() => parseEggWarmBody({ petName: "x".repeat(25) }));
    expect400(() => parseEggWarmBody({ soloHatch: "yes" }));

    expect(parsePromptAnswerBody({ text: " hi " })).toEqual({ cycleDate: null, text: "hi" });
    expect(parsePromptAnswerBody({ cycleDate: "2026-12-18", text: "hi" }).cycleDate).toBe("2026-12-18");
    expect400(() => parsePromptAnswerBody({ text: "   " }), /required/);
    expect400(() => parsePromptAnswerBody({ cycleDate: "2026-02-30", text: "hi" }));

    expect(parseShopBody({ itemKey: "hat_beanie", action: "buy" })).toEqual({ itemKey: "hat_beanie", action: "buy" });
    expect400(() => parseShopBody({ itemKey: "hat_beanie", action: "sell" }));
    expect400(() => parseShopBody({ itemKey: "../x", action: "buy" }));
  });

  it("parses settings in the member timezone, supporting vinylSong, avatarKey, petId, and nullable returnDate", () => {
    const petId = "7f2b1c8e-1111-4a4a-9c9c-000000000001";
    const parsed = parseSettingsBody({
      petId,
      petName: "",
      partnerName: " Sam ",
      cityLabel: "Phnom Penh",
      timezone: "Asia/Ho_Chi_Minh",
      avatarKey: "nightcap",
      houseName: "Sunbeam House",
      relationshipType: "friends",
      chapterType: "open_ended",
      chapterTitle: "No Rush",
      tripStartDate: "2026-12-18",
      returnDate: null,
      vinylSong: {
        title: "Afternoon Rain",
        artist: "Cozy Trio",
        url: "https://open.spotify.com/track/abc",
      },
    });
    expect(parsed.petId).toBe(petId);
    expect(parsed.petName).toBeNull();
    expect(parsed.partnerName).toBe("Sam");
    expect(parsed.cityLabel).toBe("Phnom Penh");
    expect(parsed.timezone).toBe("Asia/Ho_Chi_Minh");
    expect(parsed.avatarKey).toBe("nightcap");
    expect(parsed.relationshipType).toBe("friends");
    expect(parsed.chapterType).toBe("open_ended");
    expect(parsed.returnDate).toBeNull();
    // Midnight in Asia/Ho_Chi_Minh (UTC+7), no longer hardcoded to Montreal!
    expect(parsed.tripStartDate?.toISOString()).toBe("2026-12-17T17:00:00.000Z");
    expect(parsed.vinylSong?.title).toBe("Afternoon Rain");

    expect(parseSettingsBody({ vinylSong: null }).vinylSong).toBeNull();
    expect400(() => parseSettingsBody({ vinylSong: { title: "Bad", url: "http://insecure.example/a" } }), /https/);
    expect400(() => parseSettingsBody({}), /Nothing/);
    expect400(() => parseSettingsBody({ timezone: "Mars/Olympus" }), /timezone/);
    expect400(() => parseSettingsBody({ returnDate: "next week" }));
    expect400(() => parseSettingsBody({ partnerName: "   " }));
  });
});

describe("room rules", () => {
  it("counts every core activity except tap-to-pet and bonus types as feeding", () => {
    expect((["checkin", "photo", "prompt", "moment"] as const).every((t) => isFeedingActivity(t))).toBe(true);
    expect(isFeedingActivity("pet")).toBe(false);
    expect(isFeedingActivity("treat")).toBe(false);
    expect(isFeedingActivity("feast")).toBe(false);
    expect(isFeedingActivity("gift")).toBe(false);
  });

  it("keeps one item per head/neck slot but lets shelf souvenirs stack", () => {
    const items = [
      { itemKey: "hat_sprout", slot: "head", unlocked: true, isEquipped: true },
      { itemKey: "hat_beanie", slot: "head", unlocked: true, isEquipped: false },
      { itemKey: "hat_scarf", slot: "neck", unlocked: true, isEquipped: true },
      { itemKey: "souvenir_bagel", slot: "shelf_3", unlocked: true, isEquipped: true },
      { itemKey: "souvenir_maple_leaf", slot: "shelf_2", unlocked: true, isEquipped: false },
    ];
    expect(planEquipChanges(items, "hat_beanie", true)).toEqual([
      { itemKey: "hat_beanie", isEquipped: true },
      { itemKey: "hat_sprout", isEquipped: false },
    ]);
    expect(planEquipChanges(items, "souvenir_maple_leaf", true)).toEqual([
      { itemKey: "souvenir_maple_leaf", isEquipped: true },
    ]);
    expect(planEquipChanges(items, "hat_scarf", false)).toEqual([{ itemKey: "hat_scarf", isEquipped: false }]);
    expect(planEquipChanges(items, "hat_scarf", true)).toEqual([]);
    expect(planEquipChanges(items, "missing", true)).toEqual([]);
  });

  it("derives stage, radiant, and streak milestones", () => {
    expect(progressMilestoneKeys({ stage: "egg", level: 0, longestStreak: 0 })).toEqual([]);
    expect(progressMilestoneKeys({ stage: "teen", level: 16, longestStreak: 8 })).toEqual([
      "egg_hatch",
      "stage_young",
      "stage_teen",
      "streak_7",
    ]);
    expect(progressMilestoneKeys({ stage: "adult", level: 45, longestStreak: 30 })).toContain("radiant_flair");
    expect(progressMilestoneKeys({ stage: "adult", level: 45, longestStreak: 30 })).toContain("streak_30");
  });

  it("derives chapter milestones including golden duck and metro ticket", () => {
    expect(
      countdownMilestoneKeys({
        souvenirsUnlocked: [
          "souvenir_bagel",
          "souvenir_maple_leaf",
          "souvenir_golden_duck",
          "souvenir_metro_ticket",
          "souvenir_snow_globe",
        ],
        halfwayReached: true,
        phase: "mid_trip",
      }),
    ).toEqual(["day_30_souvenir", "day_60_souvenir", "halfway", "day_120_souvenir"]);
    expect(countdownMilestoneKeys({ souvenirsUnlocked: [], halfwayReached: true, phase: "reunion" })).toEqual([
      "halfway",
      "reunion",
    ]);
  });

  it("flags an unseen evolution per partner, never for egg or newly adopted baby", () => {
    expect(isUnseenEvolution("egg", [], "you")).toBe(false);
    expect(isUnseenEvolution("baby", [], "you")).toBe(false);
    expect(isUnseenEvolution("grown", [], "you")).toBe(true);
    expect(isUnseenEvolution("duckling", [], "you")).toBe(true);
    expect(isUnseenEvolution("duckling", ["you"], "you")).toBe(false);
    expect(isUnseenEvolution("duckling", ["you"], "partner")).toBe(true);
  });

  it("prefers the other partner's note from the last 24h", () => {
    const now = new Date("2026-12-18T12:00:00Z");
    const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);
    const notes = [
      { partnerSlug: "you" as const, partnerName: "A", note: "mine, newest", mood: null, createdAt: hoursAgo(1) },
      { partnerSlug: "partner" as const, partnerName: "B", note: "theirs", mood: "happy", createdAt: hoursAgo(5) },
      { partnerSlug: "partner" as const, partnerName: "B", note: "  ", mood: null, createdAt: hoursAgo(0.5) },
    ];
    expect(pickLatestPartnerNote(notes, "you", now)?.note).toBe("theirs");
    expect(pickLatestPartnerNote(notes, "partner", now)?.note).toBe("mine, newest");

    const stale = [
      { partnerSlug: "you" as const, partnerName: "A", note: "mine", mood: null, createdAt: hoursAgo(2) },
      { partnerSlug: "partner" as const, partnerName: "B", note: "old", mood: null, createdAt: hoursAgo(30) },
    ];
    expect(pickLatestPartnerNote(stale, "you", now)?.note).toBe("mine");
    expect(pickLatestPartnerNote([], "you", now)).toBeNull();
  });

  it("hides the partner's prompt answer until the viewer answers or the cycle ends", () => {
    const answer = { text: "pho", answeredAt: "2026-12-18T10:00:00.000Z" };
    const entry = { id: "p1", cycleDate: "2026-12-18", promptText: "Food?", answers: { partner: answer } };
    expect(toPromptDTO(entry, "you")).toEqual({
      id: "p1",
      cycleDate: "2026-12-18",
      promptText: "Food?",
      yourAnswer: null,
      partnerAnswered: true,
      partnerAnswer: null,
    });
    expect(toPromptDTO(entry, "you", true).partnerAnswer?.text).toBe("pho");
    const both = { ...entry, answers: { partner: answer, you: { ...answer, text: "bagels" } } };
    expect(toPromptDTO(both, "you").partnerAnswer?.text).toBe("pho");
    expect(toPromptDTO(both, "partner").partnerAnswer?.text).toBe("bagels");
  });

  it("writes friendly capped and pre-hatch messages", () => {
    const base = {
      type: "checkin" as const,
      capped: true,
      hatched: true,
      expEarned: 0,
      starsEarned: 0,
      evolvedTo: null,
      leveledUp: false,
      newLevel: 3,
      completedQuests: [],
    };
    expect(activityMessage(base)).toMatch(/EXP cap for check-ins/);
    expect(activityMessage({ ...base, hatched: false, capped: false })).toMatch(/Warm the egg/);
    expect(activityMessage({ ...base, capped: false, evolvedTo: "young", leveledUp: true })).toMatch(
      /evolved into a Young Duckling/,
    );
  });
});
