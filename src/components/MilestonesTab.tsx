"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { PendingInviteDTO, RegenerateInviteResponse, RoomStateResponse } from "@/lib/api-types";
import { HALFWAY_DAY, SOUVENIR_SCHEDULE } from "@/lib/game/countdown";
import { PET_STAGES, STAGE_UNLOCK_LEVELS } from "@/lib/game/progression";
import { apiRequest, errorMessage } from "./api-client";
import { CopyInviteButton, InviteUrlField, avatarSrc, useInviteUrl } from "./invite-ui";
import { ErrorNote, FieldLabel, PixelButton, PixelSpeaker, inputClass } from "./pixel-ui";
import { STAGE_FULL_NAME } from "./sprite-layout";

const COMMON_TIMEZONES = [
  "America/Montreal",
  "America/Toronto",
  "America/New_York",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Paris",
  "Asia/Phnom_Penh",
  "Asia/Bangkok",
  "Asia/Ho_Chi_Minh",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
];

function toDateInput(value: string): string {
  const m = value.match(/^(\d{4}-\d{2}-\d{2})/);
  return m?.[1] ?? "";
}

function formatDay(value: string): string {
  const d = toDateInput(value);
  if (!d) return value;
  const [y, mo, da] = d.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(y ?? 1970, (mo ?? 1) - 1, da ?? 1)),
  );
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
  const { countdown, couple, milestones } = room;
  const stageIndex = PET_STAGES.indexOf(couple.petStage);
  const unlockedCount = milestones.filter((m) => m.unlockedAt).length;

  const markers = [
    ...SOUVENIR_SCHEDULE.map((s) => ({ day: s.day, icon: s.day === HALFWAY_DAY ? "⭐" : "🎁" })),
  ].filter((m) => m.day < countdown.totalDays);

  return (
    <div className="flex flex-col gap-4 px-3 pt-3 pb-8">
      <header className="flex items-center justify-between">
        <h1 className="font-pixel text-[16px]">Journey</h1>
        <span className="text-[11px] font-bold text-ink/60">
          {countdown.phase === "reunion" ? "Reunited! 🎉" : `${countdown.daysLeft} days to go`}
        </span>
      </header>

      {/* 6-month path */}
      <section className="rounded-[14px] border-2 border-ink bg-cream p-3 shadow-[0_3px_0_var(--color-ink)]" aria-labelledby="trip-title">
        <div className="flex items-baseline justify-between">
          <h2 id="trip-title" className="text-[13px] font-extrabold">
            Day {countdown.tripDay} of {countdown.totalDays}
          </h2>
          <span className="font-pixel text-[12px]">{countdown.progressPct}%</span>
        </div>
        <div className="relative mt-5 mb-1">
          <div className="h-3.5 overflow-hidden rounded-[7px] border-[1.5px] border-ink bg-sage-mist">
            <div
              className="h-full bg-[linear-gradient(90deg,#A8C3A4,#F4C95D,#E67E5A)] transition-[width] duration-700"
              style={{ width: `${Math.min(100, countdown.progressPct)}%` }}
            />
          </div>
          {markers.map((m) => (
            <span
              key={m.day}
              className={`absolute -top-[18px] -translate-x-1/2 text-[12px] ${countdown.daysElapsed >= m.day ? "" : "opacity-40 grayscale"}`}
              style={{ left: `${(m.day / countdown.totalDays) * 100}%` }}
              title={`Day ${m.day}`}
            >
              {m.icon}
            </span>
          ))}
          <span
            className="absolute -top-[22px] -translate-x-1/2 text-[15px]"
            style={{ left: `${Math.min(100, countdown.progressPct)}%` }}
            aria-hidden="true"
          >
            ✈️
          </span>
        </div>
        <div className="flex justify-between text-[10px] font-bold text-ink/60">
          <span>🛫 {formatDay(couple.tripStartDate)}</span>
          <span>🏡 {formatDay(couple.returnDate)}</span>
        </div>
      </section>

      {/* Egg-to-Reunion keepsake strip */}
      <section aria-labelledby="strip-title">
        <h2 id="strip-title" className="mb-1.5 text-[13px] font-extrabold">
          From Egg to Reunion
        </h2>
        <ol className="grid grid-cols-5 gap-1 rounded-[14px] border-2 border-ink bg-[#EDF3E9] p-1.5">
          {PET_STAGES.map((stage, i) => {
            const reached = i <= stageIndex;
            const current = i === stageIndex;
            return (
              <li
                key={stage}
                className={`flex flex-col items-center rounded-[10px] px-0.5 pt-1 pb-1.5 ${current ? "border-[1.5px] border-ink bg-butter" : ""}`}
              >
                <img
                  src={`/assets/duck/${stage}-idle.png`}
                  alt={STAGE_FULL_NAME[stage]}
                  className={`pixelated aspect-square w-full ${reached ? "" : "opacity-35 brightness-75 grayscale"}`}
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
          <p className="mt-1 text-center text-[11px] font-extrabold text-[#C99A1E]">✦ Radiant Flair unlocked ✦</p>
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
                  className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-[5px] border-[1.5px] border-ink text-[11px] font-black ${done ? "bg-sage" : "bg-cream"}`}
                  aria-label={done ? "Unlocked" : "Locked"}
                >
                  {done ? "✓" : ""}
                </span>
                <div className="min-w-0">
                  <p className={`text-[12px] leading-tight font-extrabold ${done ? "" : "text-ink/65"}`}>{m.title}</p>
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
      <AccountActions room={room} />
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
  const { couple, currentPartner } = room;
  const [petName, setPetName] = useState(couple.petName ?? "");
  const [yourName, setYourName] = useState(currentPartner.name);
  const [timezone, setTimezone] = useState(currentPartner.timezone);
  const [tripStartDate, setTripStartDate] = useState(toDateInput(couple.tripStartDate));
  const [returnDate, setReturnDate] = useState(toDateInput(couple.returnDate));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (tripStartDate && returnDate && returnDate <= tripStartDate) {
      setError("The return date needs to come after the trip start.");
      return;
    }
    const body: Record<string, string> = {};
    if (petName.trim() !== (couple.petName ?? "")) body.petName = petName.trim();
    // `partnerName` renames the signed-in partner.
    if (yourName.trim() && yourName.trim() !== currentPartner.name) body.partnerName = yourName.trim();
    if (timezone.trim() && timezone.trim() !== currentPartner.timezone) body.timezone = timezone.trim();
    if (tripStartDate && tripStartDate !== toDateInput(couple.tripStartDate)) body.tripStartDate = tripStartDate;
    if (returnDate && returnDate !== toDateInput(couple.returnDate)) body.returnDate = returnDate;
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
    <section aria-labelledby="settings-title" className="rounded-[14px] border-2 border-ink bg-cream p-3 shadow-[0_3px_0_var(--color-ink)]">
      <h2 id="settings-title" className="mb-2 font-pixel text-[13px]">
        Settings
      </h2>
      <div className="mb-3 flex items-center justify-between gap-2 rounded-[11px] border-[1.5px] border-ink bg-[#F4F7EF] px-2.5 py-2">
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
      {room.pendingInvite ? (
        <InviteCard
          invite={room.pendingInvite}
          invitedAvatarSrc={avatarSrc(room.partners.partner.avatarKey)}
          onInviteChange={onInviteChange}
          onAuthError={onAuthError}
        />
      ) : null}
      <div className="grid grid-cols-2 gap-2.5">
        <div>
          <FieldLabel htmlFor="set-pet">Duck name</FieldLabel>
          <input id="set-pet" className={inputClass} value={petName} maxLength={24} onChange={(e) => setPetName(e.target.value)} placeholder="Mochi" />
        </div>
        <div>
          <FieldLabel htmlFor="set-name">Your name</FieldLabel>
          <input id="set-name" className={inputClass} value={yourName} maxLength={40} onChange={(e) => setYourName(e.target.value)} />
        </div>
        <div>
          <FieldLabel htmlFor="set-start">Trip start</FieldLabel>
          <input id="set-start" type="date" className={inputClass} value={tripStartDate} onChange={(e) => setTripStartDate(e.target.value)} />
        </div>
        <div>
          <FieldLabel htmlFor="set-return">Return date</FieldLabel>
          <input id="set-return" type="date" className={inputClass} value={returnDate} onChange={(e) => setReturnDate(e.target.value)} />
        </div>
        <div className="col-span-2">
          <FieldLabel htmlFor="set-tz">Your timezone ({currentPartner.cityLabel})</FieldLabel>
          <input
            id="set-tz"
            className={inputClass}
            value={timezone}
            list="tz-options"
            onChange={(e) => setTimezone(e.target.value)}
            spellCheck={false}
            autoCapitalize="off"
          />
          <datalist id="tz-options">
            {COMMON_TIMEZONES.map((tz) => (
              <option key={tz} value={tz} />
            ))}
          </datalist>
        </div>
      </div>
      <PixelButton tone="butter" className="mt-3 w-full py-2 text-[13px]" onClick={save} disabled={busy}>
        {busy ? "Saving…" : "Save settings"}
      </PixelButton>
      <ErrorNote message={error} />
    </section>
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

function AccountActions({ room }: { room: RoomStateResponse }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const otherSlug = room.currentPartner.slug === "you" ? "partner" : "you";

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

  return (
    <section className="flex flex-col gap-2">
      <p className="flex items-center justify-center gap-1.5 text-center text-[11px] font-bold text-ink/55">
        <img
          src={avatarSrc(room.currentPartner.avatarKey)}
          alt=""
          className="pixelated h-6 w-6 rounded-full border-[1.5px] border-ink/40 bg-sage-mist object-cover"
        />
        Signed in as {room.currentPartner.name} · {room.currentPartner.cityLabel}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <PixelButton tone="cream" className="py-2 text-[12px]" onClick={() => void signOut("/login")} disabled={busy}>
          🚪 Sign out
        </PixelButton>
        <PixelButton tone="sage" className="py-2 text-[12px]" onClick={() => void signOut(`/login?as=${otherSlug}`)} disabled={busy}>
          🔁 Switch partner
        </PixelButton>
      </div>
      <ErrorNote message={error} />
    </section>
  );
}
