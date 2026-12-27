"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { AvatarKey, InvitePreviewDTO, JoinInviteRequest, JoinInviteResponse } from "@/lib/api-types";
import { apiRequest, errorMessage } from "./api-client";
import {
  AvatarPicker,
  MIN_PASSCODE_LENGTH,
  PasscodeField,
  TIMEZONE_CHIPS,
  TimezonePicker,
  avatarSrc,
  detectTimeZone,
  relationshipLabel,
} from "./invite-ui";
import { ConfettiBurst, ErrorNote, PixelButton, PixelStyles, inputClass } from "./pixel-ui";

const FALLBACK_TIMEZONE = "America/Toronto";
const ENTER_DELAY_MS = 1400;

export function JoinInviteForm({
  token,
  preview,
  daysLeft,
  chapterDay,
}: {
  token: string;
  preview: InvitePreviewDTO;
  /** Whole days until the target date, or null for evergreen chapters. */
  daysLeft: number | null;
  /** 1-based chapter day, computed on the server. */
  chapterDay: number;
}) {
  const router = useRouter();
  const [name, setName] = useState(preview.suggestedName);
  const [cityLabel, setCityLabel] = useState(preview.suggestedCity);
  const [timezone, setTimezone] = useState(FALLBACK_TIMEZONE);
  const [avatarKey, setAvatarKey] = useState<AvatarKey>(preview.suggestedAvatarKey);
  const [passcode, setPasscode] = useState("");
  const [busy, setBusy] = useState(false);
  const [joined, setJoined] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Detected after mount so the server render and hydration agree.
  useEffect(() => {
    const detected = detectTimeZone();
    if (detected) setTimezone(detected);
  }, []);

  useEffect(() => {
    if (!joined) return;
    const t = window.setTimeout(() => {
      router.replace("/");
      router.refresh();
    }, ENTER_DELAY_MS);
    return () => window.clearTimeout(t);
  }, [joined, router]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || joined) return;
    if (!name.trim()) return setError("What should your duck call you?");
    if (!cityLabel.trim()) return setError("Where are you waking up? A city name is perfect.");
    if (!timezone) return setError("Pick your timezone so the clocks line up.");
    if (passcode.length < MIN_PASSCODE_LENGTH) {
      return setError(`Your secret duck word needs at least ${MIN_PASSCODE_LENGTH} characters.`);
    }
    setBusy(true);
    setError(null);
    const body: JoinInviteRequest = {
      name: name.trim(),
      cityLabel: cityLabel.trim(),
      timezone,
      avatarKey,
      passcode,
    };
    try {
      await apiRequest<JoinInviteResponse>(`/api/invite/${encodeURIComponent(token)}/join`, "POST", body);
      setPasscode("");
      setJoined(true);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  const chapterBadge =
    daysLeft !== null
      ? daysLeft === 0
        ? `🎉 ${preview.chapterTitle} is here!`
        : `${preview.chapterType === "next_trip" ? "✈️" : "⏳"} ${daysLeft} ${daysLeft === 1 ? "day" : "days"} left · ${preview.chapterTitle}`
      : `${preview.chapterType === "living_together" ? "🏡" : "🌿"} Day ${chapterDay} · ${preview.chapterTitle}`;

  const petSprite = preview.soloStarted ? "/assets/duck/duckling-idle.png" : "/assets/duck/egg-idle.png";

  return (
    <main className="flex min-h-[calc(100dvh-var(--safe-top)-var(--safe-bottom))] items-start justify-center px-4 py-6 sm:items-center">
      <PixelStyles />
      <div className="w-full max-w-[410px] animate-[mw-pop-in_.4s_ease-out] rounded-[22px] border-2 border-ink bg-[#F4F7EF] shadow-[0_5px_0_var(--color-ink)]">
        <div className="relative flex flex-col items-center overflow-hidden rounded-t-[20px] border-b-2 border-ink bg-sage-mist px-5 pt-5 pb-4">
          {joined ? <ConfettiBurst originY="35%" /> : null}
          <div className="flex items-end gap-1">
            <span className="grid h-16 w-16 place-items-center overflow-hidden rounded-full border-2 border-ink bg-[#E3EFE0] shadow-[0_2px_0_var(--color-ink)]">
              <img src={avatarSrc(preview.inviterAvatarKey)} alt="" className="pixelated h-full w-full object-cover" />
            </span>
            <img
              src={petSprite}
              alt=""
              className={`pixelated h-16 w-16 ${
                joined ? "animate-[mw-hop_.9s_ease-out_infinite]" : "animate-[mw-wobble_3.2s_ease-in-out_infinite]"
              }`}
            />
          </div>
          <p className="mt-2 text-[10.5px] font-black tracking-wide text-ink/65 uppercase">
            {preview.houseName} · {relationshipLabel(preview.relationshipType)}
          </p>
          <h1 className="mt-1 text-balance text-center font-pixel text-[14px] leading-snug">
            {joined
              ? `Welcome home, ${name.trim()}!`
              : `${preview.inviterName} invited you to ${preview.houseName}!`}
          </h1>
          <p className="mt-2 inline-flex max-w-full items-center gap-1 rounded-full border-[1.5px] border-ink bg-cream px-2.5 py-0.5 text-center text-[11px] font-extrabold shadow-[0_1.5px_0_var(--color-ink)]">
            {chapterBadge}
          </p>
          <p className="mt-1.5 text-center text-[11px] font-bold text-ink/60">
            {preview.inviterName} is waking up in {preview.inviterCity}
          </p>
        </div>

        {joined ? (
          <div role="status" className="flex animate-[mw-fade-in_.3s_ease-out] flex-col items-center gap-2 px-5 pt-5 pb-6 text-center">
            <p className="font-pixel text-[13px]">You moved in! 🏡</p>
            <p className="text-[12px] font-bold text-ink/65">
              {preview.soloStarted
                ? "Opening the homestead so you can unwrap your housewarming basket together…"
                : "Opening the homestead so you can warm the egg together…"}
            </p>
          </div>
        ) : (
          <form onSubmit={submit} noValidate className="flex flex-col gap-4 px-5 pt-4 pb-5">
            {preview.soloStarted ? (
              <div
                role="note"
                className="rounded-[14px] border-2 border-ink bg-[#FFF5D6] px-3.5 py-2.5 text-[12px] font-bold leading-snug text-ink shadow-[0_2px_0_var(--color-ink)]"
              >
                <span aria-hidden="true">🎁 </span>
                <strong>Housewarming basket waiting!</strong> {preview.inviterName} started raising{" "}
                {preview.petName ? preview.petName : "your starter duck"} early. Moving in unlocks a surprise welcome basket for both of you!
              </div>
            ) : null}

            <div>
              <label htmlFor="join-name" className="mb-1.5 block text-[13px] font-extrabold text-ink">
                What should your duck call you?
              </label>
              <input
                id="join-name"
                className={inputClass}
                value={name}
                maxLength={40}
                autoComplete="nickname"
                onChange={(e) => setName(e.target.value)}
                placeholder="Your name"
              />
            </div>

            <div>
              <label htmlFor="join-city" className="mb-1.5 block text-[13px] font-extrabold text-ink">
                Where are you waking up?
              </label>
              <input
                id="join-city"
                className={inputClass}
                value={cityLabel}
                maxLength={40}
                onChange={(e) => setCityLabel(e.target.value)}
                placeholder="Home"
              />
              <div className="mt-2">
                <TimezonePicker
                  id="join-tz"
                  value={timezone}
                  onChange={setTimezone}
                  onPickCity={(city) => {
                    const prev = cityLabel.trim();
                    if (!prev || prev === preview.suggestedCity || TIMEZONE_CHIPS.some((c) => c.city === prev)) {
                      setCityLabel(city);
                    }
                  }}
                />
              </div>
            </div>

            <AvatarPicker
              value={avatarKey}
              onChange={setAvatarKey}
              legend="Pick your cozy avatar"
              hint="All 8 looks are open, even if you pick the same one."
            />

            <PasscodeField
              id="join-passcode"
              value={passcode}
              onChange={setPasscode}
              label="Choose your secret duck word"
              hint={`Only you know this. ${preview.inviterName} has their own.`}
            />

            <div>
              <PixelButton type="submit" tone="butter" className="w-full px-3 py-2.5 font-pixel text-[13px]" disabled={busy}>
                {busy
                  ? "Moving in…"
                  : preview.soloStarted
                    ? "Move in & unlock basket 🎁"
                    : "Move in 🥚"}
              </PixelButton>
              <ErrorNote message={error} />
            </div>
          </form>
        )}
      </div>
    </main>
  );
}
