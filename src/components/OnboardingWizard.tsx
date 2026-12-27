"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type {
  AvatarKey,
  CreateOnboardingRequest,
  CreateOnboardingResponse,
  HouseChapterType,
  HouseRelationshipType,
} from "@/lib/api-types";
import { addDays, daysBetween } from "@/lib/game/time";
import { apiRequest, errorMessage } from "./api-client";
import {
  AvatarPicker,
  CHAPTER_TYPE_OPTIONS,
  CopyInviteButton,
  InviteUrlField,
  MIN_PASSCODE_LENGTH,
  PasscodeField,
  RELATIONSHIP_OPTIONS,
  StepDots,
  TIMEZONE_CHIPS,
  TimezonePicker,
  chapterTypeOption,
  detectTimeZone,
  isEvergreenChapter,
  relationshipLabel,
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
  2: "Your Housemate & Home",
  3: "Your First Chapter",
  4: "Your homestead is ready!",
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

export function OnboardingWizard({
  hasExistingHouses = false,
  isSignedIn = false,
}: {
  hasExistingHouses?: boolean;
  isSignedIn?: boolean;
}) {
  const router = useRouter();
  const [step, setStep] = useState<Step>(1);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Step 1: Meet You
  const [name, setName] = useState("");
  const [cityLabel, setCityLabel] = useState("");
  const [timezone, setTimezone] = useState(DEFAULT_TIMEZONE);
  const [avatarKey, setAvatarKey] = useState<AvatarKey>("beanie");
  const [passcode, setPasscode] = useState("");
  const [relationshipType, setRelationshipType] = useState<HouseRelationshipType>("couple");

  // Step 2: Housemate & Home
  const [houseName, setHouseName] = useState("");
  const [partnerName, setPartnerName] = useState("");
  const [partnerCityLabel, setPartnerCityLabel] = useState("");
  const [soloStart, setSoloStart] = useState(false);
  const [petName, setPetName] = useState("");

  // Step 3: First Chapter
  const [chapterType, setChapterType] = useState<HouseChapterType>("countdown");
  const [chapterTitle, setChapterTitle] = useState("");
  const [tripStartDate, setTripStartDate] = useState(() => localToday());
  const [returnDate, setReturnDate] = useState(() => addDays(localToday(), DEFAULT_TRIP_DAYS));

  // Step 4: Ready
  const [joinPath, setJoinPath] = useState<string | null>(null);
  const [createdHouseName, setCreatedHouseName] = useState<string>("");
  const [createdChapterTitle, setCreatedChapterTitle] = useState<string>("");
  const inviteUrl = useInviteUrl(joinPath);

  // Detected after mount so the server render and hydration agree.
  useEffect(() => {
    const detected = detectTimeZone();
    if (detected) setTimezone(detected);
  }, []);

  // Clear stale error hints when fields change.
  useEffect(() => {
    setError(null);
  }, [
    name,
    cityLabel,
    timezone,
    avatarKey,
    passcode,
    relationshipType,
    houseName,
    partnerName,
    partnerCityLabel,
    soloStart,
    petName,
    chapterType,
    chapterTitle,
    tripStartDate,
    returnDate,
  ]);

  const evergreen = isEvergreenChapter(chapterType);
  const selectedChapterOpt = chapterTypeOption(chapterType);
  const datesValid = evergreen
    ? isDateInput(tripStartDate)
    : isDateInput(tripStartDate) && isDateInput(returnDate);
  const totalDays =
    !evergreen && isDateInput(tripStartDate) && isDateInput(returnDate)
      ? daysBetween(tripStartDate, returnDate)
      : 0;

  const go = (next: Step) => {
    setError(null);
    setStep(next);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const selectChapterType = (nextType: HouseChapterType) => {
    setChapterType(nextType);
    if (!isEvergreenChapter(nextType) && isDateInput(tripStartDate)) {
      if (!isDateInput(returnDate) || daysBetween(tripStartDate, returnDate) <= 0) {
        setReturnDate(addDays(tripStartDate, DEFAULT_TRIP_DAYS));
      }
    }
  };

  const checkStep1 = (): string | null => {
    if (!name.trim()) return "Tell your duck what to call you first.";
    if (!cityLabel.trim()) return "Where are you waking up? A city name is perfect.";
    if (!timezone) return "Pick your timezone so the clocks line up.";
    if (passcode.length < MIN_PASSCODE_LENGTH) {
      return `Your secret duck word needs at least ${MIN_PASSCODE_LENGTH} characters.`;
    }
    return null;
  };

  const checkStep3 = (): string | null => {
    if (!isDateInput(tripStartDate)) return "Pick a start date for this chapter.";
    if (!evergreen) {
      if (!datesValid) return "Pick a target date for the countdown.";
      if (totalDays <= 0) return "The target date needs to come after the start date.";
    }
    return null;
  };

  const create = async () => {
    const problem =
      checkStep1() ??
      (partnerName.trim() ? null : "Who are you sharing this homestead with?") ??
      checkStep3();
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);

    const resolvedHouseName = houseName.trim() || `${name.trim()}'s Homestead`;
    const resolvedChapterTitle = chapterTitle.trim() || selectedChapterOpt.defaultTitle;

    const body: CreateOnboardingRequest = {
      name: name.trim(),
      cityLabel: cityLabel.trim(),
      timezone,
      avatarKey,
      passcode,
      relationshipType,
      houseName: houseName.trim() || undefined,
      partnerName: partnerName.trim(),
      partnerCityLabel: partnerCityLabel.trim() || undefined,
      chapterType,
      chapterTitle: chapterTitle.trim() || undefined,
      tripStartDate,
      returnDate: evergreen ? null : returnDate,
      soloStart,
      petName: soloStart && petName.trim() ? petName.trim() : undefined,
    };
    try {
      const res = await apiRequest<CreateOnboardingResponse>("/api/onboarding/create", "POST", body);
      setJoinPath(res.joinPath);
      setCreatedHouseName(res.state.house.houseName || resolvedHouseName);
      setCreatedChapterTitle(res.state.house.chapter.title || resolvedChapterTitle);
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
      if (!partnerName.trim()) setError("Who are you sharing this homestead with?");
      else go(3);
    } else if (step === 3) {
      void create();
    }
  };

  const enterRoom = () => {
    router.replace("/");
    router.refresh();
  };

  const heroSprite =
    soloStart && (step === 2 || step === 3 || step === 4)
      ? "/assets/duck/duckling-idle.png"
      : "/assets/duck/egg-idle.png";

  return (
    <main className="flex min-h-[calc(100dvh-var(--safe-top)-var(--safe-bottom))] items-start justify-center px-4 py-6 sm:items-center">
      <PixelStyles />
      <div className="w-full max-w-[410px] animate-[mw-pop-in_.4s_ease-out] rounded-[22px] border-2 border-ink bg-[#F4F7EF] shadow-[0_5px_0_var(--color-ink)]">
        <div className="relative flex flex-col items-center overflow-hidden rounded-t-[20px] border-b-2 border-ink bg-sage-mist px-5 pt-4 pb-3.5">
          {step === 4 ? <ConfettiBurst originY="30%" /> : null}
          <StepDots step={step} total={TOTAL_STEPS} />
          <div className="relative mt-1">
            <img
              src={heroSprite}
              alt={soloStart ? "A hatched pixel duckling" : "A speckled pixel egg"}
              className={`pixelated relative z-10 h-24 w-24 ${
                step === 4
                  ? "animate-[mw-hop_.9s_ease-out_infinite]"
                  : "animate-[mw-wobble_3.2s_ease-in-out_infinite]"
              }`}
            />
            <span
              aria-hidden="true"
              className="absolute bottom-1 left-1/2 h-2.5 w-14 -translate-x-1/2 rounded-[50%] bg-sage-deep/30"
            />
          </div>
          <h1 className="mt-1 text-center font-pixel text-[15px] leading-snug">{STEP_TITLE[step]}</h1>
          <p className="mt-0.5 text-center text-[11px] font-bold text-ink/60">
            MeAwake · one cozy homestead, shared your way
          </p>
        </div>

        {step === 4 ? (
          <ReadyStep
            houseName={createdHouseName}
            chapterTitle={createdChapterTitle}
            relationshipType={relationshipType}
            inviteUrl={inviteUrl}
            partnerName={partnerName.trim()}
            soloStart={soloStart}
            petName={petName.trim()}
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
                      placeholder="Your name"
                    />
                  </Question>

                  <Question htmlFor="ob-city" text="Where are you waking up?">
                    <input
                      id="ob-city"
                      className={inputClass}
                      value={cityLabel}
                      maxLength={40}
                      onChange={(e) => setCityLabel(e.target.value)}
                      placeholder="Your city"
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

                  <AvatarPicker
                    value={avatarKey}
                    onChange={setAvatarKey}
                    legend="Pick your cozy avatar"
                    hint="All 8 looks are open. Duplicates with your housemate are welcome too."
                  />

                  <fieldset>
                    <legend className="mb-1.5 text-[13px] font-extrabold text-ink">
                      Who is this house for?
                    </legend>
                    <div className="grid grid-cols-2 gap-2">
                      {RELATIONSHIP_OPTIONS.map((opt) => {
                        const active = relationshipType === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setRelationshipType(opt.value)}
                            className={`flex items-center gap-2 rounded-[12px] border-2 px-2.5 py-2 text-left text-[12px] font-extrabold transition-[transform,background-color] duration-75 active:translate-y-[1px] ${
                              active
                                ? "border-ink bg-butter shadow-[0_2px_0_var(--color-ink)]"
                                : "border-ink/35 bg-[#FFFDF5] text-ink/75 hover:border-ink/60"
                            }`}
                          >
                            <span aria-hidden="true" className="text-[15px]">
                              {opt.icon}
                            </span>
                            <span className="leading-tight">{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>

                  <PasscodeField
                    id="ob-passcode"
                    value={passcode}
                    onChange={setPasscode}
                    label="Choose your secret duck word"
                    hint="Only you know this. Your housemate will pick their own."
                  />
                </>
              ) : null}

              {step === 2 ? (
                <>
                  <Question htmlFor="ob-house" text="Name your homestead (optional)">
                    <input
                      id="ob-house"
                      className={inputClass}
                      value={houseName}
                      maxLength={48}
                      onChange={(e) => setHouseName(e.target.value)}
                      placeholder={name.trim() ? `${name.trim()}'s Homestead` : "Maple Porch"}
                    />
                  </Question>

                  <Question htmlFor="ob-partner" text="Who are you sharing this home with?">
                    <input
                      id="ob-partner"
                      className={inputClass}
                      value={partnerName}
                      maxLength={40}
                      onChange={(e) => setPartnerName(e.target.value)}
                      placeholder="Their name"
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

                  <fieldset>
                    <legend className="mb-1.5 text-[13px] font-extrabold text-ink">
                      How do you want to start today?
                    </legend>
                    <div className="flex flex-col gap-2">
                      <button
                        type="button"
                        aria-pressed={!soloStart}
                        onClick={() => setSoloStart(false)}
                        className={`flex flex-col gap-0.5 rounded-[14px] border-2 px-3 py-2.5 text-left transition-[transform,background-color] duration-75 active:translate-y-[1px] ${
                          !soloStart
                            ? "border-ink bg-butter shadow-[0_3px_0_var(--color-ink)]"
                            : "border-ink/35 bg-[#FFFDF5] text-ink/75 hover:border-ink/60"
                        }`}
                      >
                        <span className="flex items-center justify-between gap-2 text-[13px] font-black text-ink">
                          <span>🥚 Wait to hatch together</span>
                          <span className="rounded-full border border-ink bg-sage px-2 py-0.5 text-[9.5px] font-black uppercase">
                            Recommended
                          </span>
                        </span>
                        <span className="text-[11px] font-bold leading-snug text-ink/70">
                          Leave a warm welcome note while they join so you can hatch your starter duck side by side.
                        </span>
                      </button>

                      <button
                        type="button"
                        aria-pressed={soloStart}
                        onClick={() => setSoloStart(true)}
                        className={`flex flex-col gap-0.5 rounded-[14px] border-2 px-3 py-2.5 text-left transition-[transform,background-color] duration-75 active:translate-y-[1px] ${
                          soloStart
                            ? "border-ink bg-butter shadow-[0_3px_0_var(--color-ink)]"
                            : "border-ink/35 bg-[#FFFDF5] text-ink/75 hover:border-ink/60"
                        }`}
                      >
                        <span className="text-[13px] font-black text-ink">
                          🐥 Start raising solo now, invite anytime
                        </span>
                        <span className="text-[11px] font-bold leading-snug text-ink/70">
                          Hatch and name your starter Duck on Day 0 right away. A housewarming basket waits when they move in!
                        </span>
                      </button>
                    </div>
                  </fieldset>

                  {soloStart ? (
                    <Question htmlFor="ob-pet-name" text="Name your starter duck (optional)">
                      <input
                        id="ob-pet-name"
                        className={inputClass}
                        value={petName}
                        maxLength={24}
                        onChange={(e) => setPetName(e.target.value)}
                        placeholder="Mochi"
                      />
                    </Question>
                  ) : null}

                  <p className="rounded-[14px] border-2 border-dashed border-ink/50 bg-cream px-3.5 py-2.5 text-[11.5px] font-bold leading-snug text-ink/80">
                    <span aria-hidden="true">💌 </span>
                    You&apos;ll get a private single-use invite link at the end so they can confirm their name, timezone, avatar, and pick their own secret word.
                  </p>
                </>
              ) : null}

              {step === 3 ? (
                <>
                  <fieldset>
                    <legend className="mb-1.5 text-[13px] font-extrabold text-ink">
                      What kind of chapter is this?
                    </legend>
                    <div className="flex flex-col gap-2">
                      {CHAPTER_TYPE_OPTIONS.map((opt) => {
                        const active = chapterType === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            aria-pressed={active}
                            onClick={() => selectChapterType(opt.value)}
                            className={`flex items-start gap-2.5 rounded-[13px] border-2 px-3 py-2 text-left transition-[transform,background-color] duration-75 active:translate-y-[1px] ${
                              active
                                ? "border-ink bg-butter shadow-[0_2px_0_var(--color-ink)]"
                                : "border-ink/35 bg-[#FFFDF5] text-ink/75 hover:border-ink/60"
                            }`}
                          >
                            <span aria-hidden="true" className="mt-0.5 text-[16px]">
                              {opt.icon}
                            </span>
                            <span className="min-w-0">
                              <span className="block text-[12.5px] font-black leading-tight text-ink">
                                {opt.label}
                              </span>
                              <span className="block text-[11px] font-semibold leading-snug text-ink/65">
                                {opt.description}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>

                  <Question htmlFor="ob-chapter-title" text="Chapter title (optional)">
                    <input
                      id="ob-chapter-title"
                      className={inputClass}
                      value={chapterTitle}
                      maxLength={60}
                      onChange={(e) => setChapterTitle(e.target.value)}
                      placeholder={selectedChapterOpt.placeholderTitle}
                    />
                  </Question>

                  <div className={evergreen ? "grid grid-cols-1 gap-2.5" : "grid grid-cols-2 gap-2.5"}>
                    <div>
                      <label
                        htmlFor="ob-start"
                        className="mb-1 block text-[11px] font-extrabold tracking-wide text-ink/70 uppercase"
                      >
                        Start date
                      </label>
                      <input
                        id="ob-start"
                        type="date"
                        className={inputClass}
                        value={tripStartDate}
                        onChange={(e) => setTripStartDate(e.target.value)}
                      />
                    </div>
                    {!evergreen ? (
                      <div>
                        <label
                          htmlFor="ob-return"
                          className="mb-1 block text-[11px] font-extrabold tracking-wide text-ink/70 uppercase"
                        >
                          Target date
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
                    ) : null}
                  </div>

                  {evergreen ? (
                    <p
                      aria-live="polite"
                      className="self-center rounded-full border-[1.5px] border-ink bg-cream px-3 py-1 text-center text-[12px] font-extrabold shadow-[0_2px_0_var(--color-ink)]"
                    >
                      {chapterType === "living_together"
                        ? "🏡 Everyday chapter · no end date needed"
                        : "🌙 Open-ended chapter · keepsakes at day 30, 60, 90+"}
                    </p>
                  ) : (
                    <>
                      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick chapter lengths">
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
                                active
                                  ? "border-ink bg-butter shadow-[0_2px_0_var(--color-ink)]"
                                  : "border-ink/40 bg-[#FFFDF5] text-ink/75 hover:border-ink"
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
                          ? `✈️ ${totalDays} ${totalDays === 1 ? "day" : "days"} in this chapter`
                          : "Pick a target date after the start"}
                      </p>
                    </>
                  )}
                </>
              ) : null}
            </div>

            <ErrorNote message={error} />

            <div className="flex gap-2">
              {step > 1 ? (
                <PixelButton
                  tone="cream"
                  className="px-3.5 py-2.5 text-[13px]"
                  onClick={() => go((step - 1) as Step)}
                  disabled={busy}
                >
                  Back
                </PixelButton>
              ) : null}
              <PixelButton
                type="submit"
                tone="butter"
                className="flex-1 px-3 py-2.5 font-pixel text-[13px]"
                disabled={busy}
              >
                {step === 3
                  ? busy
                    ? "Building your home…"
                    : "Build our homestead 🏡"
                  : "Next"}
              </PixelButton>
            </div>

            {step === 1 && hasExistingHouses ? (
              <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-t border-dashed border-ink/25 pt-3 text-[11.5px] font-extrabold text-ink/65">
                <Link href="/login" className="underline decoration-ink/40 underline-offset-2 hover:text-ink">
                  Sign in to an existing house
                </Link>
                {isSignedIn ? (
                  <Link href="/" className="underline decoration-ink/40 underline-offset-2 hover:text-ink">
                    Back to current room
                  </Link>
                ) : null}
              </div>
            ) : null}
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

function ReadyStep({
  houseName,
  chapterTitle,
  relationshipType,
  inviteUrl,
  partnerName,
  soloStart,
  petName,
  onEnter,
}: {
  houseName: string;
  chapterTitle: string;
  relationshipType: HouseRelationshipType;
  inviteUrl: string;
  partnerName: string;
  soloStart: boolean;
  petName: string;
  onEnter: () => void;
}) {
  return (
    <div className="flex animate-[mw-fade-in_.3s_ease-out] flex-col gap-3 px-5 pt-4 pb-5">
      <div className="rounded-[12px] border-[1.5px] border-ink bg-[#FFFDF5] px-3 py-2 text-center">
        <p className="text-[13px] font-black text-ink">{houseName}</p>
        <p className="text-[11px] font-bold text-ink/65">
          {relationshipLabel(relationshipType)} · {chapterTitle}
        </p>
      </div>

      {soloStart ? (
        <p className="rounded-[12px] border-[1.5px] border-ink bg-[#FFF5D6] px-3 py-2 text-center text-[11.5px] font-bold leading-snug text-ink/85">
          <span aria-hidden="true">🎁 </span>
          {petName ? `${petName} is hatched and ready!` : "Your starter duck is hatched and ready!"} When{" "}
          {partnerName || "your housemate"} joins, a housewarming basket opens for both of you.
        </p>
      ) : null}

      <p className="text-center text-[12px] font-bold leading-snug text-ink/70">
        Send this private link to {partnerName || "your housemate"}. It works once, just for them.
      </p>
      <div className="rounded-[14px] border-2 border-ink bg-cream p-3 shadow-[0_3px_0_var(--color-ink)]">
        <label htmlFor="ob-invite" className="mb-1 block text-[11px] font-extrabold tracking-wide text-ink/70 uppercase">
          Invite link
        </label>
        <InviteUrlField id="ob-invite" url={inviteUrl} />
        <CopyInviteButton url={inviteUrl} tone="sage" className="mt-2.5 w-full py-2.5 text-[13px]" />
      </div>
      <PixelButton tone="butter" className="w-full py-3 font-pixel text-[14px]" onClick={onEnter}>
        Enter Your Homestead {soloStart ? "🐥" : "🥚"}
      </PixelButton>
      <p className="text-center text-[11px] font-bold text-ink/55">
        You can copy or regenerate this link from Settings anytime.
      </p>
    </div>
  );
}
