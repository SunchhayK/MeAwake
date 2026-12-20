"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { AvatarKey, CreateOnboardingRequest, CreateOnboardingResponse } from "@/lib/api-types";
import { addDays, daysBetween } from "@/lib/game/time";
import { apiRequest, errorMessage } from "./api-client";
import {
  AvatarPicker,
  CopyInviteButton,
  InviteUrlField,
  MIN_PASSCODE_LENGTH,
  PasscodeField,
  StepDots,
  TIMEZONE_CHIPS,
  TimezonePicker,
  detectTimeZone,
  useInviteUrl,
} from "./invite-ui";
import { ConfettiBurst, ErrorNote, PixelButton, PixelStyles, inputClass } from "./pixel-ui";

type Step = 1 | 2 | 3 | 4;

const TOTAL_STEPS = 4;
const DEFAULT_TRIP_DAYS = 180;
const DEFAULT_TIMEZONE = "America/Toronto";

const DURATIONS: { label: string; days: number }[] = [
  { label: "3 months", days: 90 },
  { label: "6 months", days: 180 },
  { label: "1 year", days: 365 },
];

const STEP_TITLE: Record<Step, string> = {
  1: "Meet You",
  2: "Your Partner",
  3: "Your Countdown",
  4: "Your cozy home is ready!",
};

/** Today in the browser's local calendar, `YYYY-MM-DD`. */
function localToday(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function isDateInput(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function OnboardingWizard() {
  const router = useRouter();
  const [step, setStep] = useState<Step>(1);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Step 1
  const [name, setName] = useState("");
  const [cityLabel, setCityLabel] = useState("");
  const [timezone, setTimezone] = useState(DEFAULT_TIMEZONE);
  const [avatarKey, setAvatarKey] = useState<AvatarKey>("beanie");
  const [passcode, setPasscode] = useState("");
  // Step 2
  const [partnerName, setPartnerName] = useState("");
  const [partnerCityLabel, setPartnerCityLabel] = useState("");
  // Step 3
  const [tripStartDate, setTripStartDate] = useState(() => localToday());
  const [returnDate, setReturnDate] = useState(() => addDays(localToday(), DEFAULT_TRIP_DAYS));
  // Step 4
  const [joinPath, setJoinPath] = useState<string | null>(null);
  const inviteUrl = useInviteUrl(joinPath);

  // Detected after mount so the server render and hydration agree.
  useEffect(() => {
    const detected = detectTimeZone();
    if (detected) setTimezone(detected);
  }, []);

  // A stale hint disappears as soon as the user edits anything.
  useEffect(() => {
    setError(null);
  }, [name, cityLabel, timezone, avatarKey, passcode, partnerName, partnerCityLabel, tripStartDate, returnDate]);

  const datesValid = isDateInput(tripStartDate) && isDateInput(returnDate);
  const totalDays = datesValid ? daysBetween(tripStartDate, returnDate) : 0;

  const go = (next: Step) => {
    setError(null);
    setStep(next);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const checkStep1 = (): string | null => {
    if (!name.trim()) return "Tell your duck what to call you first.";
    if (!cityLabel.trim()) return "Where are you waking up? A city name is perfect.";
    if (!timezone) return "Pick your timezone so the clocks line up.";
    if (passcode.length < MIN_PASSCODE_LENGTH) return `Your secret duck word needs at least ${MIN_PASSCODE_LENGTH} characters.`;
    return null;
  };

  const checkStep3 = (): string | null => {
    if (!datesValid) return "Pick both dates for the countdown.";
    if (totalDays <= 0) return "The reunion date needs to come after the start date.";
    return null;
  };

  const create = async () => {
    const problem = checkStep1() ?? (partnerName.trim() ? null : "Who are you sharing this home with?") ?? checkStep3();
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    const body: CreateOnboardingRequest = {
      name: name.trim(),
      cityLabel: cityLabel.trim(),
      timezone,
      avatarKey,
      passcode,
      partnerName: partnerName.trim(),
      partnerCityLabel: partnerCityLabel.trim() || undefined,
      tripStartDate,
      returnDate,
    };
    try {
      const res = await apiRequest<CreateOnboardingResponse>("/api/onboarding/create", "POST", body);
      setJoinPath(res.joinPath);
      setPasscode("");
      go(4);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (step === 1) {
      const problem = checkStep1();
      if (problem) setError(problem);
      else go(2);
    } else if (step === 2) {
      if (!partnerName.trim()) setError("Who are you sharing this home with?");
      else go(3);
    } else if (step === 3) {
      void create();
    }
  };

  const enterRoom = () => {
    router.replace("/");
    router.refresh();
  };

  return (
    <main className="flex min-h-[calc(100dvh-var(--safe-top)-var(--safe-bottom))] items-start justify-center px-4 py-6 sm:items-center">
      <PixelStyles />
      <div className="w-full max-w-[400px] animate-[mw-pop-in_.4s_ease-out] rounded-[22px] border-2 border-ink bg-[#F4F7EF] shadow-[0_5px_0_var(--color-ink)]">
        <div className="relative flex flex-col items-center overflow-hidden rounded-t-[20px] border-b-2 border-ink bg-sage-mist px-5 pt-4 pb-3.5">
          {step === 4 ? <ConfettiBurst originY="30%" /> : null}
          <StepDots step={step} total={TOTAL_STEPS} />
          <div className="relative mt-1">
            <img
              src="/assets/duck/egg-idle.png"
              alt="A speckled pixel egg"
              className={`pixelated relative z-10 h-24 w-24 ${
                step === 4 ? "animate-[mw-hop_.9s_ease-out_infinite]" : "animate-[mw-wobble_3.2s_ease-in-out_infinite]"
              }`}
            />
            <span aria-hidden="true" className="absolute bottom-1 left-1/2 h-2.5 w-14 -translate-x-1/2 rounded-[50%] bg-sage-deep/30" />
          </div>
          <h1 className="mt-1 text-center font-pixel text-[15px] leading-snug">{STEP_TITLE[step]}</h1>
          <p className="mt-0.5 text-center text-[11px] font-bold text-ink/60">MeAwake · one cozy duck, two timezones</p>
        </div>

        {step === 4 ? (
          <ReadyStep
            inviteUrl={inviteUrl}
            partnerName={partnerName.trim()}
            onEnter={enterRoom}
          />
        ) : (
          <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4 px-5 pt-4 pb-5">
            <div key={step} className="flex animate-[mw-fade-in_.25s_ease-out] flex-col gap-4">
              {step === 1 ? (
                <>
                  <Question htmlFor="ob-name" text="First, what should your duck call you?">
                    <input
                      id="ob-name"
                      className={inputClass}
                      value={name}
                      maxLength={40}
                      autoComplete="nickname"
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Ruined"
                    />
                  </Question>

                  <Question htmlFor="ob-city" text="Where are you waking up?">
                    <input
                      id="ob-city"
                      className={inputClass}
                      value={cityLabel}
                      maxLength={40}
                      onChange={(e) => setCityLabel(e.target.value)}
                      placeholder="Montreal"
                    />
                    <div className="mt-2">
                      <TimezonePicker
                        id="ob-tz"
                        value={timezone}
                        onChange={setTimezone}
                        onPickCity={(city) => {
                          const prev = cityLabel.trim();
                          if (!prev || TIMEZONE_CHIPS.some((c) => c.city === prev)) setCityLabel(city);
                        }}
                      />
                    </div>
                  </Question>

                  <AvatarPicker value={avatarKey} onChange={setAvatarKey} legend="Pick your cozy duck avatar" />

                  <PasscodeField
                    id="ob-passcode"
                    value={passcode}
                    onChange={setPasscode}
                    label="Choose your secret duck word"
                    hint="No static env password needed. Only you know this."
                  />
                </>
              ) : null}

              {step === 2 ? (
                <>
                  <Question htmlFor="ob-partner" text="Who are you sharing this cozy home with?">
                    <input
                      id="ob-partner"
                      className={inputClass}
                      value={partnerName}
                      maxLength={40}
                      onChange={(e) => setPartnerName(e.target.value)}
                      placeholder="Lily Blooming"
                    />
                  </Question>
                  <Question htmlFor="ob-partner-city" text="Where are they waking up? (optional)">
                    <input
                      id="ob-partner-city"
                      className={inputClass}
                      value={partnerCityLabel}
                      maxLength={40}
                      onChange={(e) => setPartnerCityLabel(e.target.value)}
                      placeholder="Home"
                    />
                  </Question>
                  <p className="rounded-[14px] border-2 border-dashed border-ink/50 bg-cream px-3.5 py-3 text-[12px] font-bold leading-snug text-ink/80">
                    <span aria-hidden="true">💌 </span>
                    You&apos;ll get a private single-use invite link next so they can confirm their name, timezone, avatar,
                    and choose their own secret word.
                  </p>
                </>
              ) : null}

              {step === 3 ? (
                <>
                  <p className="text-[13px] font-extrabold text-ink">When does the countdown to reunion begin?</p>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label htmlFor="ob-start" className="mb-1 block text-[11px] font-extrabold tracking-wide text-ink/70 uppercase">
                        Trip start
                      </label>
                      <input
                        id="ob-start"
                        type="date"
                        className={inputClass}
                        value={tripStartDate}
                        onChange={(e) => setTripStartDate(e.target.value)}
                      />
                    </div>
                    <div>
                      <label htmlFor="ob-return" className="mb-1 block text-[11px] font-extrabold tracking-wide text-ink/70 uppercase">
                        Reunion day
                      </label>
                      <input
                        id="ob-return"
                        type="date"
                        className={inputClass}
                        value={returnDate}
                        min={isDateInput(tripStartDate) ? addDays(tripStartDate, 1) : undefined}
                        onChange={(e) => setReturnDate(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick trip lengths">
                    {DURATIONS.map((d) => {
                      const active = totalDays === d.days;
                      return (
                        <button
                          key={d.label}
                          type="button"
                          aria-pressed={active}
                          disabled={!isDateInput(tripStartDate)}
                          onClick={() => setReturnDate(addDays(tripStartDate, d.days))}
                          className={`rounded-full border-[1.5px] px-3 py-1 text-[11px] font-extrabold transition-[transform,background-color] duration-75 active:translate-y-[1px] disabled:opacity-50 ${
                            active ? "border-ink bg-butter shadow-[0_2px_0_var(--color-ink)]" : "border-ink/40 bg-[#FFFDF5] text-ink/75 hover:border-ink"
                          }`}
                        >
                          {d.label}
                        </button>
                      );
                    })}
                  </div>
                  <p
                    aria-live="polite"
                    className={`self-center rounded-full border-[1.5px] border-ink px-3 py-1 text-center text-[12px] font-extrabold shadow-[0_2px_0_var(--color-ink)] ${
                      totalDays > 0 ? "bg-cream" : "bg-[#FBE3D9] text-[#9A4A2E]"
                    }`}
                  >
                    {totalDays > 0
                      ? `✈️ ${totalDays} ${totalDays === 1 ? "day" : "days"} together across two windows`
                      : "Pick a reunion day after the start"}
                  </p>
                </>
              ) : null}
            </div>

            <ErrorNote message={error} />

            <div className="flex gap-2">
              {step > 1 ? (
                <PixelButton tone="cream" className="px-3.5 py-2.5 text-[13px]" onClick={() => go((step - 1) as Step)} disabled={busy}>
                  Back
                </PixelButton>
              ) : null}
              <PixelButton type="submit" tone="butter" className="flex-1 px-3 py-2.5 font-pixel text-[13px]" disabled={busy}>
                {step === 3 ? (busy ? "Building your home…" : "Build our cozy home 🏡") : "Next"}
              </PixelButton>
            </div>
          </form>
        )}
      </div>
    </main>
  );
}

function Question({ htmlFor, text, children }: { htmlFor: string; text: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1.5 block text-[13px] font-extrabold text-ink">
        {text}
      </label>
      {children}
    </div>
  );
}

function ReadyStep({ inviteUrl, partnerName, onEnter }: { inviteUrl: string; partnerName: string; onEnter: () => void }) {
  return (
    <div className="flex animate-[mw-fade-in_.3s_ease-out] flex-col gap-3 px-5 pt-4 pb-5">
      <p className="text-center text-[12px] font-bold leading-snug text-ink/70">
        Send this private link to {partnerName || "your partner"}. It works once, just for them.
      </p>
      <div className="rounded-[14px] border-2 border-ink bg-cream p-3 shadow-[0_3px_0_var(--color-ink)]">
        <label htmlFor="ob-invite" className="mb-1 block text-[11px] font-extrabold tracking-wide text-ink/70 uppercase">
          Invite link
        </label>
        <InviteUrlField id="ob-invite" url={inviteUrl} />
        <CopyInviteButton url={inviteUrl} tone="sage" className="mt-2.5 w-full py-2.5 text-[13px]" />
      </div>
      <PixelButton tone="butter" className="w-full py-3 font-pixel text-[14px]" onClick={onEnter}>
        Enter the Room 🥚
      </PixelButton>
      <p className="text-center text-[11px] font-bold text-ink/55">You can copy the link again from the room anytime.</p>
    </div>
  );
}
