"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type {
  AvatarKey,
  ChapterArchiveDTO,
  HouseChapterType,
  HouseRelationshipType,
  PendingInviteDTO,
  RegenerateInviteResponse,
  RoomStateResponse,
} from "@/lib/api-types";
import { HALFWAY_DAY, SOUVENIR_SCHEDULE } from "@/lib/game/countdown";
import { PET_STAGES, STAGE_UNLOCK_LEVELS } from "@/lib/game/progression";
import { addDays } from "@/lib/game/time";
import { ApiRequestError, apiRequest, errorMessage } from "./api-client";
import {
  AvatarPicker,
  CHAPTER_TYPE_OPTIONS,
  CopyInviteButton,
  InviteUrlField,
  RELATIONSHIP_OPTIONS,
  TimezonePicker,
  avatarSrc,
  chapterTypeOption,
  formatCalendarDay,
  isEvergreenChapter,
  relationshipLabel,
  toDateInput,
  useInviteUrl,
} from "./invite-ui";
import { ErrorNote, FieldLabel, PixelButton, PixelSpeaker, inputClass } from "./pixel-ui";
import { STAGE_FULL_NAME } from "./sprite-layout";

function localToday(timeZone?: string): string {
  const now = new Date();
  if (timeZone) {
    const formatted = toDateInput(now.toISOString(), timeZone);
    if (formatted) return formatted;
  }
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function resolveChapterDays(room: RoomStateResponse): {
  houseTz: string;
  startDay: string;
  endDay: string | null;
} {
  const houseTz = room.house.houseTimezone ?? room.currentPartner.timezone;
  const startDay = room.house.chapterStartDay ?? toDateInput(room.couple.tripStartDate, houseTz);
  const endDay =
    room.house.chapterEndDay !== undefined
      ? room.house.chapterEndDay
      : room.couple.returnDate
        ? toDateInput(room.couple.returnDate, houseTz)
        : null;
  return { houseTz, startDay, endDay };
}

async function deleteJson<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: "DELETE",
      cache: "no-store",
      credentials: "same-origin",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiRequestError(0, "Can't reach the room right now. Check your connection.");
  }
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const record = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
    const message =
      (typeof record.error === "string" && record.error) ||
      (typeof record.message === "string" && record.message) ||
      `Request failed (${res.status}).`;
    throw new ApiRequestError(res.status, message);
  }
  return data as T;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

function isSafeHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export function MilestonesTab({
  room,
  muted,
  onToggleMuted,
  onStateUpdate,
  onAuthError,
  onInviteChange,
}: {
  room: RoomStateResponse;
  muted: boolean;
  onToggleMuted: () => void;
  onStateUpdate: (state: RoomStateResponse) => void;
  onAuthError: (e: unknown) => boolean;
  /** Called after the invite link is regenerated so the banner shows the new link. */
  onInviteChange: (invite: PendingInviteDTO) => void;
}) {
  const { countdown, couple, house, milestones } = room;
  const { houseTz } = resolveChapterDays(room);
  const stageIndex = PET_STAGES.indexOf(couple.petStage);
  const unlockedCount = milestones.filter((m) => m.unlockedAt).length;
  const hasTimedEnd = countdown.totalDays !== null && couple.returnDate !== null;
  const totalDays = countdown.totalDays ?? 0;

  const markers = hasTimedEnd
    ? SOUVENIR_SCHEDULE.map((s) => ({ day: s.day, icon: s.day === HALFWAY_DAY ? "⭐" : "🎁" })).filter(
        (m) => m.day < totalDays,
      )
    : [];

  const headerStatus = hasTimedEnd
    ? countdown.phase === "reunion"
      ? "Completed! 🎉"
      : `${countdown.daysLeft} ${countdown.daysLeft === 1 ? "day" : "days"} to go`
    : `Day ${countdown.tripDay}`;

  return (
    <div className="flex flex-col gap-4 px-3 pt-3 pb-8">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-[11.5px] font-extrabold text-ink/70">
          {house.houseName} · {relationshipLabel(house.relationshipType)}
        </p>
        <span className="shrink-0 text-[11px] font-bold text-ink/60">{headerStatus}</span>
      </div>

      {/* Lifetime Full Bowls banner */}
      <section
        className="flex items-center justify-between gap-3 rounded-[14px] border-2 border-ink bg-butter px-3.5 py-2.5 shadow-[0_3px_0_var(--color-ink)]"
        aria-label="Lifetime full bowls"
      >
        <div className="min-w-0">
          <p className="text-[10.5px] font-black tracking-wide text-ink/65 uppercase">
            Lifetime Full Bowls
          </p>
          <p className="font-pixel text-[20px] leading-tight text-ink tabular-nums">
            {house.lifetimeFullBowls}{" "}
            <span className="font-sans text-[12px] font-extrabold text-ink/75">
              {house.lifetimeFullBowls === 1 ? "bowl shared" : "bowls shared"}
            </span>
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1 text-[10.5px] font-extrabold">
          <span className="rounded-full border border-ink/60 bg-[#FFFDF5] px-2 py-0.5 tabular-nums">
            🔥 {house.currentStreak}d streak
          </span>
          <span className="text-ink/65 tabular-nums">Best: {house.longestStreak}d</span>
        </div>
      </section>

      {/* Flexible Chapter Progress + Finish Chapter Drawer */}
      <ChapterCard
        room={room}
        markers={markers}
        onStateUpdate={onStateUpdate}
        onAuthError={onAuthError}
      />

      {/* Past Chapters Trophy Shelf */}
      {house.pastChapters.length > 0 ? <PastChaptersShelf chapters={house.pastChapters} timeZone={houseTz} /> : null}

      {/* Egg-to-Reunion keepsake strip */}
      <section aria-labelledby="strip-title">
        <h2 id="strip-title" className="mb-1.5 text-[13px] font-extrabold">
          From Egg to Adult
        </h2>
        <ol className="grid grid-cols-5 gap-1 rounded-[14px] border-2 border-ink bg-[#EDF3E9] p-1.5">
          {PET_STAGES.map((stage, i) => {
            const reached = i <= stageIndex;
            const current = i === stageIndex;
            return (
              <li
                key={stage}
                className={`flex flex-col items-center rounded-[10px] px-0.5 pt-1 pb-1.5 ${
                  current ? "border-[1.5px] border-ink bg-butter" : ""
                }`}
              >
                <img
                  src={`/assets/duck/${stage}-idle.png`}
                  alt={STAGE_FULL_NAME[stage]}
                  className={`pixelated aspect-square w-full ${
                    reached ? "" : "opacity-35 brightness-75 grayscale"
                  }`}
                />
                <span className="text-center text-[9px] leading-tight font-extrabold">
                  {reached ? STAGE_FULL_NAME[stage] : "???"}
                </span>
                <span className="text-[8px] font-bold text-ink/55">Lv. {STAGE_UNLOCK_LEVELS[stage]}</span>
              </li>
            );
          })}
        </ol>
        {couple.isRadiant ? (
          <p className="mt-1 text-center text-[11px] font-extrabold text-[#C99A1E]">
            ✦ Radiant Flair unlocked ✦
          </p>
        ) : null}
      </section>

      {/* Milestone checklist */}
      <section aria-labelledby="ms-title">
        <div className="mb-1.5 flex items-baseline justify-between">
          <h2 id="ms-title" className="text-[13px] font-extrabold">
            Milestones
          </h2>
          <span className="text-[11px] font-bold text-ink/60">
            {unlockedCount}/{milestones.length}
          </span>
        </div>
        <ul className="divide-y divide-dashed divide-[#C7D4BF] rounded-[14px] border-2 border-ink bg-[#F9FBF4] px-3">
          {milestones.map((m) => {
            const done = Boolean(m.unlockedAt);
            return (
              <li key={m.id} className="flex items-start gap-2.5 py-2">
                <span
                  className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-[5px] border-[1.5px] border-ink text-[11px] font-black ${
                    done ? "bg-sage" : "bg-cream"
                  }`}
                  aria-label={done ? "Unlocked" : "Locked"}
                >
                  {done ? "✓" : ""}
                </span>
                <div className="min-w-0">
                  <p className={`text-[12px] leading-tight font-extrabold ${done ? "" : "text-ink/65"}`}>
                    {m.title}
                  </p>
                  <p className="text-[11px] leading-snug text-ink/60">{m.description}</p>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <SettingsForm
        room={room}
        muted={muted}
        onToggleMuted={onToggleMuted}
        onStateUpdate={onStateUpdate}
        onAuthError={onAuthError}
        onInviteChange={onInviteChange}
      />
      <AccountActions room={room} onAuthError={onAuthError} />
    </div>
  );
}

function ChapterCard({
  room,
  markers,
  onStateUpdate,
  onAuthError,
}: {
  room: RoomStateResponse;
  markers: { day: number; icon: string }[];
  onStateUpdate: (state: RoomStateResponse) => void;
  onAuthError: (e: unknown) => boolean;
}) {
  const { countdown, couple } = room;
  const { houseTz, startDay, endDay } = resolveChapterDays(room);
  const hasTimedEnd = countdown.totalDays !== null && couple.returnDate !== null;
  const totalDays = countdown.totalDays ?? 0;
  const opt = chapterTypeOption(countdown.chapterType);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [nextType, setNextType] = useState<HouseChapterType>("next_trip");
  const [nextTitle, setNextTitle] = useState("");
  const [nextStart, setNextStart] = useState(() => localToday(houseTz));
  const [nextEnd, setNextEnd] = useState(() => addDays(localToday(houseTz), 90));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);

  const nextEvergreen = isEvergreenChapter(nextType);
  const nextOpt = chapterTypeOption(nextType);

  const startChapter = async () => {
    if (!nextStart) {
      setError("Pick a start date for the next chapter.");
      return;
    }
    if (!nextEvergreen) {
      if (!nextEnd) {
        setError("Pick a target date for a timed chapter.");
        return;
      }
      if (nextEnd <= nextStart) {
        setError("The target date needs to come after the start date.");
        return;
      }
    }
    setBusy(true);
    setError(null);
    setSavedNote(null);
    try {
      const previousTitle = countdown.title;
      const res = await apiRequest<{ chapter: ChapterArchiveDTO; state: RoomStateResponse }>(
        "/api/chapters",
        "POST",
        {
          chapterType: nextType,
          title: nextTitle.trim() || undefined,
          startDate: nextStart,
          endDate: nextEvergreen ? null : nextEnd,
        },
      );
      onStateUpdate(res.state);
      setDrawerOpen(false);
      setNextTitle("");
      setSavedNote(`Archived "${previousTitle}" to your trophy shelf and started "${res.state.countdown.title}".`);
    } catch (e) {
      if (!onAuthError(e)) setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className="rounded-[14px] border-2 border-ink bg-cream p-3 shadow-[0_3px_0_var(--color-ink)]"
      aria-labelledby="chapter-title"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[10px] font-black tracking-wide text-ink/55 uppercase">
            {opt.icon} Current chapter
          </p>
          <h2 id="chapter-title" className="text-[13.5px] font-extrabold leading-tight">
            {hasTimedEnd
              ? `Day ${countdown.tripDay} of ${countdown.totalDays} · ${countdown.title}`
              : `Day ${countdown.tripDay} of ${countdown.title}`}
          </h2>
        </div>
        <span className="shrink-0 font-pixel text-[11px]">{Math.min(100, countdown.progressPct)}%</span>
      </div>

      {hasTimedEnd && totalDays > 0 ? (
        <>
          <div className="relative mt-8 mb-1.5">
            <div className="h-3.5 overflow-hidden rounded-[7px] border-[1.5px] border-ink bg-sage-mist">
              <div
                className="h-full bg-[linear-gradient(90deg,#A8C3A4,#F4C95D,#E67E5A)] transition-[width] duration-700"
                style={{ width: `${Math.min(100, countdown.progressPct)}%` }}
              />
            </div>
            {markers.map((m) => (
              <span
                key={m.day}
                className={`absolute -top-[16px] -translate-x-1/2 text-[12px] leading-none ${
                  countdown.daysElapsed >= m.day ? "" : "opacity-40 grayscale"
                }`}
                style={{ left: `${(m.day / totalDays) * 100}%` }}
                title={`Day ${m.day}`}
              >
                {m.icon}
              </span>
            ))}
            <span
              className="absolute -top-[28px] z-10 -translate-x-1/2 text-[15px] leading-none"
              style={{ left: `${Math.min(100, countdown.progressPct)}%` }}
              aria-hidden="true"
            >
              ✈️
            </span>
          </div>
          <div className="flex justify-between text-[10px] font-bold text-ink/60">
            <span>🛫 {formatCalendarDay(startDay)}</span>
            <span>🏡 {formatCalendarDay(endDay)}</span>
          </div>
        </>
      ) : (
        <>
          <div className="mt-2.5 h-3.5 overflow-hidden rounded-[7px] border-[1.5px] border-ink bg-sage-mist">
            <div
              className="h-full bg-[linear-gradient(90deg,#A8C3A4,#F4C95D)] transition-[width] duration-700"
              style={{ width: `${Math.min(100, countdown.progressPct)}%` }}
            />
          </div>
          <div className="mt-1 flex items-center justify-between gap-2 text-[10px] font-bold text-ink/60">
            <span>Started {formatCalendarDay(startDay)}</span>
            <span>
              {countdown.nextMilestoneDay !== null
                ? `Next keepsake: Day ${countdown.nextMilestoneDay}`
                : "All chapter keepsakes reached ✨"}
            </span>
          </div>
        </>
      )}

      {savedNote ? (
        <p role="status" className="mt-2 rounded-[9px] border border-sage-deep bg-[#EDF3E9] px-2.5 py-1.5 text-[11px] font-bold text-ink">
          {savedNote}
        </p>
      ) : null}

      <div className="mt-3 border-t border-dashed border-[#C7D4BF] pt-2.5">
        <PixelButton
          tone={drawerOpen ? "cream" : "sage"}
          className="w-full py-2 text-[12px]"
          aria-expanded={drawerOpen}
          onClick={() => {
            setDrawerOpen((open) => !open);
            setError(null);
          }}
        >
          {drawerOpen ? "Close chapter drawer" : "Finish Chapter & Start Next"}
        </PixelButton>

        {drawerOpen ? (
          <div className="mt-2.5 flex flex-col gap-2.5 rounded-[12px] border-[1.5px] border-ink bg-[#F4F7EF] p-2.5">
            <p className="text-[11px] font-bold leading-snug text-ink/70">
              Saves &ldquo;{countdown.title}&rdquo; with your keepsake summary and trophy on the shelf below, then starts your next chapter.
            </p>
            <div>
              <FieldLabel htmlFor="next-ch-type">Next chapter type</FieldLabel>
              <select
                id="next-ch-type"
                className={inputClass}
                value={nextType}
                onChange={(e) => setNextType(e.target.value as HouseChapterType)}
              >
                {CHAPTER_TYPE_OPTIONS.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.icon} {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <FieldLabel htmlFor="next-ch-title">Next chapter title</FieldLabel>
              <input
                id="next-ch-title"
                className={inputClass}
                maxLength={60}
                value={nextTitle}
                onChange={(e) => setNextTitle(e.target.value)}
                placeholder={nextOpt.placeholderTitle}
              />
            </div>
            <div className={nextEvergreen ? "grid grid-cols-1 gap-2" : "grid grid-cols-2 gap-2"}>
              <div>
                <FieldLabel htmlFor="next-ch-start">Start date</FieldLabel>
                <input
                  id="next-ch-start"
                  type="date"
                  className={inputClass}
                  value={nextStart}
                  onChange={(e) => setNextStart(e.target.value)}
                />
              </div>
              {!nextEvergreen ? (
                <div>
                  <FieldLabel htmlFor="next-ch-end">Target date</FieldLabel>
                  <input
                    id="next-ch-end"
                    type="date"
                    className={inputClass}
                    value={nextEnd}
                    min={nextStart ? addDays(nextStart, 1) : undefined}
                    onChange={(e) => setNextEnd(e.target.value)}
                  />
                </div>
              ) : null}
            </div>
            <PixelButton
              tone="butter"
              className="w-full py-2 text-[12px]"
              onClick={() => void startChapter()}
              disabled={busy}
            >
              {busy ? "Archiving & starting…" : "Archive & Start Next Chapter 🏆"}
            </PixelButton>
            <ErrorNote message={error} />
          </div>
        ) : null}
      </div>
    </section>
  );
}

function PastChaptersShelf({
  chapters,
  timeZone,
}: {
  chapters: ChapterArchiveDTO[];
  timeZone: string;
}) {
  return (
    <section aria-labelledby="past-chapters-title">
      <div className="mb-1.5 flex items-baseline justify-between">
        <h2 id="past-chapters-title" className="text-[13px] font-extrabold">
          Past Chapters
        </h2>
        <span className="text-[11px] font-bold text-ink/60">{chapters.length} saved</span>
      </div>
      <ol className="flex flex-col gap-2">
        {chapters.map((ch) => {
          const opt = chapterTypeOption(ch.chapterType);
          const trophyIcon =
            ch.summary.trophyKey === "souvenir_snow_globe" ? "🔮" : "🏆";
          return (
            <li
              key={ch.id}
              className="flex items-start gap-2.5 rounded-[13px] border-2 border-ink bg-[#FFFDF5] p-2.5 shadow-[0_2px_0_var(--color-ink)]"
            >
              <span
                className="grid h-10 w-10 shrink-0 place-items-center rounded-[10px] border-[1.5px] border-ink bg-butter text-[18px]"
                aria-hidden="true"
              >
                {trophyIcon}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[12.5px] font-black leading-tight text-ink">{ch.title}</p>
                <p className="text-[10.5px] font-bold text-ink/60">
                  {opt.icon} {formatCalendarDay(ch.startDate, timeZone)} →{" "}
                  {formatCalendarDay(ch.endDate ?? ch.completedAt, timeZone)}
                </p>
                <div className="mt-1 flex flex-wrap gap-1 text-[10px] font-extrabold">
                  <span className="rounded-[5px] border border-ink/40 bg-sage-mist px-1.5 py-[1px] tabular-nums">
                    🥣 {ch.summary.fullBowls} bowls
                  </span>
                  <span className="rounded-[5px] border border-ink/40 bg-cream px-1.5 py-[1px] tabular-nums">
                    🔥 {ch.summary.longestStreak}d best
                  </span>
                  <span className="rounded-[5px] border border-ink/40 bg-cream px-1.5 py-[1px] tabular-nums">
                    📸 {ch.summary.photoCount} photos
                  </span>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function VinylSongCard({
  room,
  onStateUpdate,
  onAuthError,
}: {
  room: RoomStateResponse;
  onStateUpdate: (state: RoomStateResponse) => void;
  onAuthError: (e: unknown) => boolean;
}) {
  const current = room.house.vinylSong;
  const [title, setTitle] = useState(current?.title ?? "");
  const [artist, setArtist] = useState(current?.artist ?? "");
  const [url, setUrl] = useState(current?.url ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    setTitle(current?.title ?? "");
    setArtist(current?.artist ?? "");
    setUrl(current?.url ?? "");
  }, [current?.setAt, current?.title, current?.artist, current?.url]);

  const saveSong = async () => {
    const cleanTitle = title.trim();
    const cleanUrl = url.trim();
    if (!cleanTitle) {
      setError("Add a song title for the vinyl sleeve.");
      return;
    }
    if (!cleanUrl || !isSafeHttpsUrl(cleanUrl)) {
      setError("Enter a valid https:// link (Spotify, YouTube, Apple Music, etc.).");
      return;
    }
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const res = await apiRequest<{ state: RoomStateResponse }>("/api/settings", "PATCH", {
        vinylSong: { title: cleanTitle, artist: artist.trim(), url: cleanUrl },
      });
      onStateUpdate(res.state);
      setStatus("Saved to the vinyl record player!");
    } catch (e) {
      if (!onAuthError(e)) setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const clearSong = async () => {
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const res = await apiRequest<{ state: RoomStateResponse }>("/api/settings", "PATCH", {
        vinylSong: null,
      });
      onStateUpdate(res.state);
      setTitle("");
      setArtist("");
      setUrl("");
      setStatus("Cleared the vinyl sleeve.");
    } catch (e) {
      if (!onAuthError(e)) setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const setByName =
    current?.setBySlug === "you"
      ? room.partners.you.name
      : current?.setBySlug === "partner"
        ? room.partners.partner.name
        : null;

  return (
    <div className="mb-3 rounded-[12px] border-[1.5px] border-ink bg-[#F4F7EF] p-2.5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-[12px] font-extrabold text-ink">🎵 Vinyl Record Song Sleeve</p>
        {current ? (
          <span className="rounded-full border border-ink/40 bg-butter px-2 py-0.5 text-[9.5px] font-black">
            Spinning
          </span>
        ) : null}
      </div>

      {current ? (
        <div className="mb-2.5 rounded-[10px] border border-ink/50 bg-[#FFFDF5] px-2.5 py-2 text-[11.5px]">
          <p className="font-black text-ink">
            {current.title}
            {current.artist ? <span className="font-bold text-ink/65"> · {current.artist}</span> : null}
          </p>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] font-bold text-ink/60">
            {isSafeHttpsUrl(current.url) ? (
              <a
                href={current.url}
                target="_blank"
                rel="noopener noreferrer"
                className="underline decoration-ink/40 underline-offset-2 hover:text-ink"
              >
                Open track ↗
              </a>
            ) : null}
            {setByName ? <span>Picked by {setByName}</span> : null}
          </div>
        </div>
      ) : (
        <p className="mb-2 text-[11px] font-semibold text-ink/60">
          Pin a shared song to the house vinyl record player.
        </p>
      )}

      <div className="grid grid-cols-2 gap-2">
        <div>
          <FieldLabel htmlFor="vinyl-title">Song title</FieldLabel>
          <input
            id="vinyl-title"
            className={inputClass}
            maxLength={80}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="La Vie En Rose"
          />
        </div>
        <div>
          <FieldLabel htmlFor="vinyl-artist">Artist</FieldLabel>
          <input
            id="vinyl-artist"
            className={inputClass}
            maxLength={80}
            value={artist}
            onChange={(e) => setArtist(e.target.value)}
            placeholder="Optional"
          />
        </div>
        <div className="col-span-2">
          <FieldLabel htmlFor="vinyl-url">HTTPS track link</FieldLabel>
          <input
            id="vinyl-url"
            type="url"
            className={inputClass}
            maxLength={512}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://open.spotify.com/track/..."
          />
        </div>
      </div>

      <div className="mt-2 flex gap-2">
        <PixelButton tone="butter" className="flex-1 py-1.5 text-[12px]" onClick={() => void saveSong()} disabled={busy}>
          {busy ? "Saving…" : "Save song"}
        </PixelButton>
        {current ? (
          <PixelButton tone="cream" className="px-3 py-1.5 text-[12px]" onClick={() => void clearSong()} disabled={busy}>
            Clear
          </PixelButton>
        ) : null}
      </div>
      {status ? (
        <p role="status" className="mt-1.5 text-[11px] font-bold text-sage-deep">
          {status}
        </p>
      ) : null}
      <ErrorNote message={error} />
    </div>
  );
}

function PushToggleCard({ onAuthError }: { onAuthError: (e: unknown) => boolean }) {
  const [supported, setSupported] = useState<boolean | null>(null);
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() ?? "";

  useEffect(() => {
    let active = true;
    const ok =
      typeof window !== "undefined" &&
      "Notification" in window &&
      "serviceWorker" in navigator &&
      "PushManager" in window;
    setSupported(ok);
    if (!ok) return;

    void (async () => {
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        const existing = await reg?.pushManager.getSubscription();
        if (active) setSubscribed(Boolean(existing));
      } catch {
        // Ignore read failures on restricted browser contexts.
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  const toggle = async () => {
    if (!supported || busy) return;
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      if (subscribed) {
        const reg = await navigator.serviceWorker.getRegistration();
        const existing = await reg?.pushManager.getSubscription();
        if (existing) await existing.unsubscribe();
        await deleteJson<{ ok: true }>("/api/push/subscribe");
        setSubscribed(false);
        setNote("Push alerts turned off for this browser.");
        return;
      }

      if (Notification.permission === "denied") {
        setNote("Notifications are blocked in your browser settings. Enable them there to subscribe.");
        return;
      }

      if (!vapidPublicKey) {
        setNote("Push keys not configured on this server yet. In-app updates still work.");
        return;
      }

      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setNote("Notification permission was not granted.");
        return;
      }

      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
      });
      const res = await apiRequest<{ ok: true; configured: boolean }>(
        "/api/push/subscribe",
        "POST",
        sub.toJSON(),
      );
      setSubscribed(true);
      setNote(
        res.configured
          ? "Subscription saved (server push delivery transport is not active yet)."
          : "Subscription saved (server push ready when VAPID keys are set).",
      );
    } catch (e) {
      if (!onAuthError(e)) setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-3 rounded-[11px] border-[1.5px] border-ink bg-[#F4F7EF] px-2.5 py-2">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[12px] font-extrabold leading-tight text-ink">Push notifications</p>
          <p className="text-[10.5px] font-semibold text-ink/60">
            {supported === false
              ? "Not supported in this browser"
              : !vapidPublicKey && !subscribed
                ? "Push keys not configured on this server yet"
                : subscribed
                  ? "Subscription saved (server push pending transport)"
                  : "Save a browser subscription for future alerts"}
          </p>
        </div>
        <PixelButton
          role="switch"
          aria-checked={subscribed}
          aria-label="Push notifications"
          tone={subscribed ? "sage" : "cream"}
          className="shrink-0 px-2.5 py-1.5 text-[11.5px]"
          disabled={supported === false || supported === null || busy}
          onClick={() => void toggle()}
        >
          {busy ? "…" : subscribed ? "On" : "Off"}
        </PixelButton>
      </div>
      {note ? (
        <p role="status" className="mt-1.5 text-[10.5px] font-bold leading-snug text-ink/70">
          {note}
        </p>
      ) : null}
      <ErrorNote message={error} />
    </div>
  );
}

function SettingsForm({
  room,
  muted,
  onToggleMuted,
  onStateUpdate,
  onAuthError,
  onInviteChange,
}: {
  room: RoomStateResponse;
  muted: boolean;
  onToggleMuted: () => void;
  onStateUpdate: (state: RoomStateResponse) => void;
  onAuthError: (e: unknown) => boolean;
  onInviteChange: (invite: PendingInviteDTO) => void;
}) {
  const { couple, currentPartner, house, countdown } = room;
  const { houseTz, startDay, endDay } = resolveChapterDays(room);
  const starterPet = room.pets.find((p) => p.isStarter) ?? room.pets[0];

  const [petName, setPetName] = useState(couple.petName ?? "");
  const [yourName, setYourName] = useState(currentPartner.name);
  const [cityLabel, setCityLabel] = useState(currentPartner.cityLabel);
  const [timezone, setTimezone] = useState(currentPartner.timezone);
  const [avatarKey, setAvatarKey] = useState<AvatarKey>(currentPartner.avatarKey);
  const [houseName, setHouseName] = useState(house.houseName);
  const [relationshipType, setRelationshipType] = useState<HouseRelationshipType>(house.relationshipType);
  const [chapterType, setChapterType] = useState<HouseChapterType>(countdown.chapterType);
  const [chapterTitle, setChapterTitle] = useState(countdown.title);
  const [tripStartDate, setTripStartDate] = useState(startDay);
  const [returnDate, setReturnDate] = useState(endDay ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Keep chapter fields synced when "Finish Chapter & Start Next" updates the server state.
  useEffect(() => {
    setChapterType(countdown.chapterType);
    setChapterTitle(countdown.title);
    setTripStartDate(startDay);
    setReturnDate(endDay ?? "");
  }, [countdown.chapterType, countdown.title, startDay, endDay]);

  const evergreen = isEvergreenChapter(chapterType);

  const save = async () => {
    if (!evergreen) {
      if (!returnDate) {
        setError("Pick a target return date for timed chapters.");
        return;
      }
      if (tripStartDate && returnDate <= tripStartDate) {
        setError("The return date needs to come after the start date.");
        return;
      }
    }

    const body: Record<string, unknown> = {};
    if (petName.trim() !== (couple.petName ?? "")) {
      body.petName = petName.trim() || null;
      if (starterPet) body.petId = starterPet.id;
    }
    if (yourName.trim() && yourName.trim() !== currentPartner.name) body.partnerName = yourName.trim();
    if (cityLabel.trim() && cityLabel.trim() !== currentPartner.cityLabel) body.cityLabel = cityLabel.trim();
    if (timezone.trim() && timezone.trim() !== currentPartner.timezone) body.timezone = timezone.trim();
    if (avatarKey !== currentPartner.avatarKey) body.avatarKey = avatarKey;
    if (houseName.trim() && houseName.trim() !== house.houseName) body.houseName = houseName.trim();
    if (relationshipType !== house.relationshipType) body.relationshipType = relationshipType;
    if (chapterType !== countdown.chapterType) body.chapterType = chapterType;
    if (chapterTitle.trim() && chapterTitle.trim() !== countdown.title) body.chapterTitle = chapterTitle.trim();
    if (tripStartDate && tripStartDate !== startDay) {
      body.tripStartDate = tripStartDate;
    }

    const currentEnd = endDay ?? "";
    if (evergreen) {
      if (currentEnd) body.returnDate = null;
    } else if (returnDate && returnDate !== currentEnd) {
      body.returnDate = returnDate;
    }

    if (Object.keys(body).length === 0) {
      setError("Nothing changed yet.");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest<{ state: RoomStateResponse }>("/api/settings", "PATCH", body);
      onStateUpdate(res.state);
    } catch (e) {
      if (!onAuthError(e)) setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-labelledby="settings-title"
      className="rounded-[14px] border-2 border-ink bg-cream p-3 shadow-[0_3px_0_var(--color-ink)]"
    >
      <h2 id="settings-title" className="mb-2 font-pixel text-[13px]">
        Settings
      </h2>

      {/* Sound toggle */}
      <div className="mb-2.5 flex items-center justify-between gap-2 rounded-[11px] border-[1.5px] border-ink bg-[#F4F7EF] px-2.5 py-2">
        <div className="min-w-0">
          <p className="text-[12px] font-extrabold leading-tight text-ink">Sound effects</p>
          <p className="text-[10.5px] font-semibold text-ink/60">Quacks, chimes &amp; vinyl tunes</p>
        </div>
        <PixelButton
          role="switch"
          aria-checked={!muted}
          aria-label="Sound effects"
          tone={muted ? "cream" : "sage"}
          className="inline-flex shrink-0 items-center gap-1.5 px-2.5 py-1.5 text-[11.5px]"
          onClick={onToggleMuted}
          data-settings-sound-toggle="true"
        >
          <PixelSpeaker muted={muted} />
          <span>{muted ? "Off" : "On"}</span>
        </PixelButton>
      </div>

      {/* Push notifications toggle */}
      <PushToggleCard onAuthError={onAuthError} />

      {/* Vinyl Record Song Sleeve */}
      <VinylSongCard room={room} onStateUpdate={onStateUpdate} onAuthError={onAuthError} />

      {/* Direct Sign-In Link */}
      <DirectSignInLinkCard houseId={house.id} />

      {/* Open invite card */}
      {room.pendingInvite ? (
        <InviteCard
          invite={room.pendingInvite}
          invitedAvatarSrc={avatarSrc(room.partners.partner.avatarKey)}
          onInviteChange={onInviteChange}
          onAuthError={onAuthError}
        />
      ) : null}

      {/* Profile, home & chapter form */}
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-2 gap-2.5">
          <div className="col-span-2">
            <FieldLabel htmlFor="set-house">Homestead name</FieldLabel>
            <input
              id="set-house"
              className={inputClass}
              value={houseName}
              maxLength={48}
              onChange={(e) => setHouseName(e.target.value)}
            />
          </div>
          <div>
            <FieldLabel htmlFor="set-pet">Starter duck name</FieldLabel>
            <input
              id="set-pet"
              className={inputClass}
              value={petName}
              maxLength={24}
              onChange={(e) => setPetName(e.target.value)}
              placeholder="Mochi"
            />
          </div>
          <div>
            <FieldLabel htmlFor="set-name">Your name</FieldLabel>
            <input
              id="set-name"
              className={inputClass}
              value={yourName}
              maxLength={40}
              onChange={(e) => setYourName(e.target.value)}
            />
          </div>
          <div className="col-span-2">
            <FieldLabel htmlFor="set-city">Your city</FieldLabel>
            <input
              id="set-city"
              className={inputClass}
              value={cityLabel}
              maxLength={40}
              onChange={(e) => setCityLabel(e.target.value)}
            />
          </div>
          <div className="col-span-2">
            <FieldLabel htmlFor="set-tz">Your timezone</FieldLabel>
            <TimezonePicker id="set-tz" value={timezone} onChange={setTimezone} />
          </div>
        </div>

        <AvatarPicker
          value={avatarKey}
          onChange={setAvatarKey}
          legend="Your avatar"
        />

        <fieldset>
          <legend className="mb-1 block text-[11px] font-extrabold tracking-wide text-ink/70 uppercase">
            Who is this house for?
          </legend>
          <div className="grid grid-cols-2 gap-1.5">
            {RELATIONSHIP_OPTIONS.map((opt) => {
              const active = relationshipType === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setRelationshipType(opt.value)}
                  className={`flex items-center gap-1.5 rounded-[10px] border-[1.5px] px-2 py-1.5 text-left text-[11.5px] font-extrabold ${
                    active ? "border-ink bg-butter shadow-[0_1.5px_0_var(--color-ink)]" : "border-ink/35 bg-[#FFFDF5] text-ink/70"
                  }`}
                >
                  <span aria-hidden="true">{opt.icon}</span>
                  <span className="truncate">{opt.label}</span>
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className="grid grid-cols-2 gap-2.5">
          <div className="col-span-2">
            <FieldLabel htmlFor="set-ch-type">Chapter type</FieldLabel>
            <select
              id="set-ch-type"
              className={inputClass}
              value={chapterType}
              onChange={(e) => {
                const next = e.target.value as HouseChapterType;
                setChapterType(next);
                if (!isEvergreenChapter(next) && (!returnDate || (tripStartDate && returnDate <= tripStartDate))) {
                  setReturnDate(addDays(tripStartDate || localToday(houseTz), 90));
                }
              }}
            >
              {CHAPTER_TYPE_OPTIONS.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.icon} {c.label}
                </option>
              ))}
            </select>
          </div>
          <div className="col-span-2">
            <FieldLabel htmlFor="set-ch-title">Chapter title</FieldLabel>
            <input
              id="set-ch-title"
              className={inputClass}
              value={chapterTitle}
              maxLength={60}
              onChange={(e) => setChapterTitle(e.target.value)}
            />
          </div>
          <div className={evergreen ? "col-span-2" : ""}>
            <FieldLabel htmlFor="set-start">Start date</FieldLabel>
            <input
              id="set-start"
              type="date"
              className={inputClass}
              value={tripStartDate}
              onChange={(e) => setTripStartDate(e.target.value)}
            />
          </div>
          {!evergreen ? (
            <div>
              <FieldLabel htmlFor="set-return">Target date</FieldLabel>
              <input
                id="set-return"
                type="date"
                className={inputClass}
                value={returnDate}
                min={tripStartDate ? addDays(tripStartDate, 1) : undefined}
                onChange={(e) => setReturnDate(e.target.value)}
              />
            </div>
          ) : null}
        </div>
      </div>

      <PixelButton tone="butter" className="mt-3 w-full py-2 text-[13px]" onClick={() => void save()} disabled={busy}>
        {busy ? "Saving…" : "Save settings"}
      </PixelButton>
      <ErrorNote message={error} />
    </section>
  );
}

function DirectSignInLinkCard({ houseId }: { houseId: string }) {
  const path = `/login?house=${encodeURIComponent(houseId)}`;
  const url = useInviteUrl(path);
  return (
    <div className="mb-3 rounded-[12px] border-[1.5px] border-ink bg-[#F4F7EF] p-2.5">
      <p className="text-[12px] font-extrabold leading-tight text-ink">Direct Sign-In Link</p>
      <p className="mt-0.5 mb-2 text-[10.5px] font-semibold leading-snug text-ink/60">
        Bookmark this link to sign straight into this homestead anytime, even if the public list is hidden.
      </p>
      <InviteUrlField id="direct-signin-url" url={url} ariaLabel="Direct sign-in link" />
      <CopyInviteButton
        url={url}
        label="Copy Sign-In Link"
        tone="sage"
        className="mt-2 w-full py-2 text-[12px]"
      />
    </div>
  );
}

function InviteCard({
  invite,
  invitedAvatarSrc,
  onInviteChange,
  onAuthError,
}: {
  invite: PendingInviteDTO;
  invitedAvatarSrc: string;
  onInviteChange: (invite: PendingInviteDTO) => void;
  onAuthError: (e: unknown) => boolean;
}) {
  const url = useInviteUrl(invite.joinPath);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState(false);

  const regenerate = async () => {
    setBusy(true);
    setError(null);
    setFresh(false);
    try {
      const res = await apiRequest<RegenerateInviteResponse>("/api/invite/regenerate", "POST");
      onInviteChange({ ...invite, token: res.inviteToken, joinPath: res.joinPath });
      setFresh(true);
    } catch (e) {
      if (!onAuthError(e)) setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-3 rounded-[12px] border-[1.5px] border-dashed border-ink/50 bg-[#F4F7EF] p-2.5">
      <div className="mb-2 flex items-center gap-2">
        <span className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-full border-[1.5px] border-dashed border-ink/50 bg-[#F4F1E6]">
          <img src={invitedAvatarSrc} alt="" className="pixelated h-full w-full object-cover opacity-60 grayscale" />
        </span>
        <div className="min-w-0">
          <p className="text-[12px] font-extrabold leading-tight">Invite Link</p>
          <p className="text-[11px] leading-snug text-ink/60">
            Waiting for {invite.invitedName} to move in. The link works once.
          </p>
        </div>
      </div>
      <InviteUrlField url={url} />
      <div className="mt-2 grid grid-cols-2 gap-2">
        <CopyInviteButton url={url} label="Copy Link" className="py-2 text-[12px]" />
        <PixelButton tone="cream" className="py-2 text-[12px]" onClick={() => void regenerate()} disabled={busy}>
          {busy ? "Making a new one…" : "Regenerate Link"}
        </PixelButton>
      </div>
      {fresh ? (
        <p role="status" className="mt-1.5 text-[11px] font-bold text-sage-deep">
          Fresh link ready! The old one no longer works.
        </p>
      ) : null}
      <ErrorNote message={error} />
    </div>
  );
}

function AccountActions({
  room,
  onAuthError,
}: {
  room: RoomStateResponse;
  onAuthError: (e: unknown) => boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showDanger, setShowDanger] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [passcode, setPasscode] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const otherSlug = room.currentPartner.slug === "you" ? "partner" : "you";
  const isLeaveMode = room.currentPartner.slug === "partner" && room.partners.you.joined;
  const actionKind: "leave" | "delete" = isLeaveMode ? "leave" : "delete";
  const requiredWord = isLeaveMode ? "LEAVE" : "DELETE";
  const canSubmit = confirmText.trim() === requiredWord && passcode.length > 0;

  const signOut = async (next: string) => {
    setBusy(true);
    setError(null);
    try {
      await apiRequest("/api/auth/logout", "POST");
      router.replace(next);
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  const submitDangerAction = async () => {
    if (!canSubmit || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await deleteJson<{ ok: true }>("/api/account", { passcode, action: actionKind });
      router.replace(isLeaveMode ? "/login" : "/onboarding");
      router.refresh();
    } catch (e) {
      if (!onAuthError(e)) setError(errorMessage(e));
      setSubmitting(false);
    }
  };

  return (
    <section className="flex flex-col gap-2.5">
      <p className="flex items-center justify-center gap-1.5 text-center text-[11px] font-bold text-ink/55">
        <img
          src={avatarSrc(room.currentPartner.avatarKey)}
          alt=""
          className="pixelated h-6 w-6 rounded-full border-[1.5px] border-ink/40 bg-sage-mist object-cover"
        />
        Signed in as {room.currentPartner.name} · {room.currentPartner.cityLabel}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <PixelButton tone="cream" className="py-2 text-[12px]" onClick={() => void signOut("/login")} disabled={busy || submitting}>
          🚪 Sign out
        </PixelButton>
        <PixelButton
          tone="sage"
          className="py-2 text-[12px]"
          onClick={() => void signOut(`/login?house=${encodeURIComponent(room.house.id)}&as=${otherSlug}`)}
          disabled={busy || submitting}
        >
          🔁 Switch member
        </PixelButton>
      </div>

      <div className="text-center">
        <Link
          href="/onboarding"
          className="text-[11px] font-extrabold text-ink/60 underline decoration-ink/35 underline-offset-2 hover:text-ink"
        >
          Start another homestead
        </Link>
      </div>

      {/* Leave or Delete Homestead Danger Zone */}
      <div className="mt-1 rounded-[14px] border-2 border-dashed border-terracotta/70 bg-[#FBE3D9]/55 p-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-[12px] font-extrabold text-[#9A4A2E]">
              {isLeaveMode ? "Leave Homestead" : "Delete Homestead"}
            </p>
            <p className="text-[10.5px] font-semibold text-[#9A4A2E]/80">
              {isLeaveMode
                ? `${room.partners.you.name} keeps the homestead, pets, and photos.`
                : "Permanently remove this house and all memories."}
            </p>
          </div>
          <PixelButton
            tone="cream"
            className="shrink-0 border-terracotta px-2.5 py-1 text-[11px] text-[#9A4A2E]"
            onClick={() => {
              setShowDanger((v) => !v);
              setConfirmText("");
              setPasscode("");
              setError(null);
            }}
          >
            {showDanger ? "Cancel" : isLeaveMode ? "Leave…" : "Delete…"}
          </PixelButton>
        </div>

        {showDanger ? (
          <div className="mt-2.5 flex flex-col gap-2">
            <p className="text-[11px] font-bold leading-snug text-[#9A4A2E]">
              {isLeaveMode
                ? `Leaving "${room.house.houseName}" removes your profile from this house. ${room.partners.you.name} keeps the homestead, companions, photos, prompts, and past chapters.`
                : `This deletes "${room.house.houseName}", both member profiles, all companions, photos, prompts, and past chapters. This cannot be undone.`}
            </p>
            <div>
              <FieldLabel htmlFor="danger-passcode">Your secret word</FieldLabel>
              <input
                id="danger-passcode"
                type="password"
                className={inputClass}
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Enter your secret word"
                autoComplete="current-password"
              />
            </div>
            <div>
              <FieldLabel htmlFor="danger-confirm">Type {requiredWord} to confirm</FieldLabel>
              <input
                id="danger-confirm"
                className={inputClass}
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder={requiredWord}
                autoComplete="off"
              />
            </div>
            <PixelButton
              tone="terracotta"
              className="w-full py-2 text-[12px]"
              disabled={!canSubmit || submitting}
              onClick={() => void submitDangerAction()}
            >
              {submitting
                ? isLeaveMode
                  ? "Leaving homestead…"
                  : "Deleting homestead…"
                : isLeaveMode
                  ? "Leave Homestead"
                  : "Permanently delete homestead"}
            </PixelButton>
          </div>
        ) : null}
      </div>

      <ErrorNote message={error} />
    </section>
  );
}
