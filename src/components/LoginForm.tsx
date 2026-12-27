"use client";

import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { HouseRelationshipType, PartnerSlug, StoredPetStage } from "@/lib/api-types";
import { ApiRequestError, apiRequest, errorMessage } from "./api-client";
import { relationshipLabel } from "./invite-ui";
import { ErrorNote, PixelButton, PixelStyles, inputClass } from "./pixel-ui";

/** Display-only member fields; the login page never sends hashes, cities, awake status, or push data. */
export interface LoginPartner {
  slug: PartnerSlug;
  name: string;
  avatarSrc: string;
}

export interface LoginPet {
  petName: string | null;
  petStage: StoredPetStage;
  petLevel: number;
  currentStreak: number;
}

export interface LoginHouse {
  id: string;
  houseName: string;
  relationshipType: HouseRelationshipType;
  members: { you: LoginPartner; partner: LoginPartner | null };
  invitedPartner: { name: string; avatarSrc: string } | null;
  pet: LoginPet;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function extractHouseId(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (UUID_RE.test(trimmed)) return trimmed.toLowerCase();
  try {
    const parsed = new URL(trimmed, "https://meawake.local");
    const param = parsed.searchParams.get("house")?.trim();
    if (param && UUID_RE.test(param)) return param.toLowerCase();
  } catch {
    // Fall back to regex check below.
  }
  const match = trimmed.match(/[?&]house=([0-9a-f-]{36})/i);
  if (match?.[1] && UUID_RE.test(match[1])) return match[1].toLowerCase();
  return null;
}

function extractSlugFromLink(raw: string): PartnerSlug | null {
  const trimmed = raw.trim();
  if (!trimmed || UUID_RE.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed, "https://meawake.local");
    const as = parsed.searchParams.get("as");
    if (as === "partner" || as === "you") return as;
  } catch {
    return null;
  }
  return null;
}

const PARTNER_LOOK: Record<PartnerSlug, { selected: string; badge: string }> = {
  you: { selected: "bg-[#E3EFE0]", badge: "bg-sage-mist" },
  partner: { selected: "bg-butter", badge: "bg-[#FCEFC2]" },
};

const DUCK_STAGES = new Set(["egg", "duckling", "young", "teen", "adult"]);

const SPARKLES: { left: string; top: string; size: string; delay: string; color: string }[] = [
  { left: "14%", top: "18%", size: "text-[12px]", delay: "0s", color: "text-yolk" },
  { left: "80%", top: "14%", size: "text-[10px]", delay: ".7s", color: "text-yolk" },
  { left: "24%", top: "52%", size: "text-[8px]", delay: "1.3s", color: "text-tangerine" },
  { left: "74%", top: "46%", size: "text-[11px]", delay: ".35s", color: "text-yolk" },
  { left: "88%", top: "62%", size: "text-[7px]", delay: "1.8s", color: "text-sage-deep" },
  { left: "8%", top: "70%", size: "text-[9px]", delay: "1s", color: "text-sage-deep" },
];

function petHeroSrc(stage: StoredPetStage): string {
  const safe = DUCK_STAGES.has(stage) ? stage : "duckling";
  return `/assets/duck/${safe}-idle.png`;
}

function petGreeting(pet: LoginPet): string {
  if (pet.petStage === "egg") return "Your little egg is keeping warm";
  if (pet.petName) return `${pet.petName} is waiting in the room!`;
  return "Your little duck is waiting in the room!";
}

/** Pixel portrait with an initial as fallback while the art is missing. */
function PartnerAvatar({ src, name }: { src: string; name: string }) {
  const ref = useRef<HTMLImageElement>(null);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    setBroken(false);
  }, [src]);
  useEffect(() => {
    const img = ref.current;
    if (img?.complete && img.naturalWidth === 0) setBroken(true);
  }, [src]);
  if (broken) {
    return (
      <span aria-hidden="true" className="font-pixel text-[22px]">
        {name.trim().charAt(0).toUpperCase() || "?"}
      </span>
    );
  }
  return (
    <img
      ref={ref}
      src={src}
      alt=""
      className="pixelated h-full w-full object-cover"
      onError={() => setBroken(true)}
    />
  );
}

export function LoginForm({
  houses,
  initialHouseId = null,
  initialSlug,
  restricted = false,
  missingHouseId = null,
}: {
  houses: LoginHouse[];
  initialHouseId?: string | null;
  initialSlug: PartnerSlug;
  restricted?: boolean;
  missingHouseId?: string | null;
}) {
  const router = useRouter();

  const initialHouse =
    (initialHouseId ? houses.find((h) => h.id === initialHouseId) : undefined) ?? houses[0] ?? null;

  const [houseId, setHouseId] = useState<string>(initialHouse?.id ?? "");
  const [directHouseInput, setDirectHouseInput] = useState<string>(missingHouseId ?? initialHouseId ?? "");
  const [slug, setSlug] = useState<PartnerSlug>(
    initialHouse
      ? initialSlug === "partner" && initialHouse.members.partner
        ? "partner"
        : "you"
      : initialSlug,
  );
  const [passcode, setPasscode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rateLimited, setRateLimited] = useState(false);

  const selectedHouse = houses.find((h) => h.id === houseId) ?? houses[0] ?? null;

  const submitDirect = async (e: FormEvent) => {
    e.preventDefault();
    const resolvedId = extractHouseId(directHouseInput);
    if (!resolvedId) {
      setRateLimited(false);
      setError("Enter a valid Homestead ID or paste your /login?house=... link.");
      return;
    }
    if (!passcode) {
      setRateLimited(false);
      setError("Type your secret word first.");
      return;
    }
    setBusy(true);
    setError(null);
    setRateLimited(false);
    try {
      await apiRequest("/api/auth/login", "POST", {
        houseId: resolvedId,
        slug,
        passcode,
      });
      router.replace("/");
      router.refresh();
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 429) {
        setRateLimited(true);
        setError(err.message || "Too many tries right now. Take a short breather and try again.");
      } else {
        setRateLimited(false);
        setError(errorMessage(err));
      }
      setBusy(false);
    }
  };

  if (!selectedHouse) {
    if (!restricted) {
      return (
        <main className="flex min-h-[calc(100dvh-var(--safe-top)-var(--safe-bottom))] items-center justify-center px-4 py-8">
          <PixelStyles />
          <div className="flex w-full max-w-[390px] flex-col items-center gap-3 rounded-[22px] border-2 border-ink bg-[#F4F7EF] px-5 pt-6 pb-5 text-center shadow-[0_5px_0_var(--color-ink)]">
            <img src="/assets/duck/egg-idle.png" alt="" className="pixelated h-24 w-24" />
            <h1 className="font-pixel text-[15px] leading-snug">No homesteads yet</h1>
            <p className="text-[12px] font-bold leading-snug text-ink/65">
              No homesteads are ready yet. Start your first one!
            </p>
            <Link
              href="/onboarding"
              className="mt-1 w-full rounded-[11px] border-[1.5px] border-ink bg-butter py-2.5 text-center font-pixel text-[13px] shadow-[0_2px_0_var(--color-ink)] active:translate-y-[2px] active:shadow-none"
            >
              Start a new homestead
            </Link>
          </div>
        </main>
      );
    }

    return (
      <main className="flex min-h-[calc(100dvh-var(--safe-top)-var(--safe-bottom))] items-center justify-center px-4 py-8">
        <PixelStyles />
        <div className="w-full max-w-[395px] animate-[mw-pop-in_.4s_ease-out] rounded-[22px] border-2 border-ink bg-[#F4F7EF] shadow-[0_5px_0_var(--color-ink)]">
          <div className="relative flex flex-col items-center overflow-hidden rounded-t-[20px] border-b-2 border-ink bg-sage-mist px-5 pt-5 pb-4 text-center">
            {SPARKLES.map((s, i) => (
              <span
                key={i}
                aria-hidden="true"
                className={`absolute animate-[mw-sparkle_2.6s_ease-in-out_infinite] ${s.size} ${s.color}`}
                style={{ left: s.left, top: s.top, animationDelay: s.delay } as CSSProperties}
              >
                ✦
              </span>
            ))}
            <img
              src="/assets/duck/egg-idle.png"
              alt="A warm pixel egg"
              className="pixelated relative z-10 h-24 w-24 animate-[mw-wobble_3.2s_ease-in-out_infinite]"
            />
            <h1 className="mt-1 font-pixel text-[15px] leading-snug">Direct Homestead Sign-In</h1>
            <p className="mt-1 text-[11.5px] font-bold leading-snug text-ink/65">
              {missingHouseId
                ? "We couldn't find that homestead link. Double-check the ID or link below."
                : "Enter your Homestead ID or paste your /login?house=... link to open your door."}
            </p>
          </div>

          <form onSubmit={submitDirect} className="flex flex-col gap-3 px-5 pt-4 pb-5">
            <div>
              <label htmlFor="direct-house-id" className="mb-1 block text-[12px] font-extrabold text-ink/75">
                Homestead ID or sign-in link
              </label>
              <input
                id="direct-house-id"
                type="text"
                autoComplete="off"
                className={inputClass}
                value={directHouseInput}
                onChange={(e) => {
                  const val = e.target.value;
                  setDirectHouseInput(val);
                  const linkSlug = extractSlugFromLink(val);
                  if (linkSlug) setSlug(linkSlug);
                  setError(null);
                  setRateLimited(false);
                }}
                placeholder="Paste /login?house=... or Homestead ID"
              />
            </div>

            <fieldset>
              <legend className="mb-1.5 text-[12px] font-extrabold text-ink/75">Who&apos;s visiting?</legend>
              <div className="grid grid-cols-2 gap-2">
                {(["you", "partner"] as const).map((choice) => {
                  const active = slug === choice;
                  const look = PARTNER_LOOK[choice];
                  return (
                    <button
                      key={choice}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setSlug(choice);
                        setError(null);
                        setRateLimited(false);
                      }}
                      className={`rounded-[12px] border-2 px-2.5 py-2 text-center transition-[transform,box-shadow,background-color] duration-75 active:translate-y-[2px] active:shadow-none ${
                        active
                          ? `border-ink ${look.selected} shadow-[0_2px_0_var(--color-ink)]`
                          : "border-ink/30 bg-[#FFFDF5] text-ink/70 hover:border-ink/55"
                      }`}
                    >
                      <span className="block text-[13px] font-black text-ink">
                        {choice === "you" ? "you" : "partner"}
                      </span>
                      <span className="block text-[10px] font-bold text-ink/60">
                        {choice === "you" ? "Homestead creator" : "Invited housemate"}
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <div>
              <label htmlFor="direct-passcode" className="mb-1 block text-[12px] font-extrabold text-ink/75">
                Secret word
              </label>
              <input
                id="direct-passcode"
                type="password"
                autoComplete="current-password"
                className={inputClass}
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Your secret word"
              />
            </div>

            <PixelButton
              type="submit"
              tone="butter"
              className="px-3 py-2.5 font-pixel text-[14px]"
              disabled={busy}
            >
              {busy ? "Opening the door…" : "Come on in"}
            </PixelButton>

            {rateLimited && error ? (
              <p
                role="alert"
                className="rounded-xl border-2 border-ink bg-[#FFF1C2] px-3 py-2 text-xs font-extrabold leading-snug text-ink shadow-[0_2px_0_var(--color-ink)]"
              >
                <span aria-hidden="true">⏳ </span>
                The door needs a short breather! {error}
              </p>
            ) : (
              <ErrorNote message={error} />
            )}

            <div className="mt-1 border-t border-dashed border-ink/25 pt-3 text-center">
              <Link
                href="/onboarding"
                className="text-[11.5px] font-extrabold text-ink/70 underline decoration-ink/40 underline-offset-2 hover:text-ink"
              >
                Start a new homestead
              </Link>
            </div>
          </form>
        </div>
      </main>
    );
  }

  const selected =
    (slug === "partner" ? selectedHouse.members.partner : null) ?? selectedHouse.members.you;
  const ordered = selectedHouse.members.partner
    ? [selectedHouse.members.you, selectedHouse.members.partner]
    : [selectedHouse.members.you];
  const pet = selectedHouse.pet;
  const hatched = pet.petStage !== "egg";

  const chooseHouse = (nextHouse: LoginHouse) => {
    setHouseId(nextHouse.id);
    setSlug((prev) => (prev === "partner" && nextHouse.members.partner ? "partner" : "you"));
    setPasscode("");
    setError(null);
    setRateLimited(false);
  };

  const chooseMember = (next: PartnerSlug) => {
    setSlug(next);
    setError(null);
    setRateLimited(false);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!passcode) {
      setRateLimited(false);
      setError(`Type your secret word first, ${selected.name}.`);
      return;
    }
    setBusy(true);
    setError(null);
    setRateLimited(false);
    try {
      await apiRequest("/api/auth/login", "POST", {
        houseId: selectedHouse.id,
        slug: selected.slug,
        passcode,
      });
      router.replace("/");
      router.refresh();
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 429) {
        setRateLimited(true);
        setError(err.message || "Too many tries right now. Take a short breather and try again.");
      } else {
        setRateLimited(false);
        setError(errorMessage(err));
      }
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-[calc(100dvh-var(--safe-top)-var(--safe-bottom))] items-center justify-center px-4 py-8">
      <PixelStyles />
      <div className="w-full max-w-[395px] animate-[mw-pop-in_.4s_ease-out] rounded-[22px] border-2 border-ink bg-[#F4F7EF] shadow-[0_5px_0_var(--color-ink)]">
        <div className="relative flex flex-col items-center overflow-hidden rounded-t-[20px] border-b-2 border-ink bg-sage-mist px-5 pt-5 pb-4">
          {SPARKLES.map((s, i) => (
            <span
              key={i}
              aria-hidden="true"
              className={`absolute animate-[mw-sparkle_2.6s_ease-in-out_infinite] ${s.size} ${s.color}`}
              style={{ left: s.left, top: s.top, animationDelay: s.delay } as CSSProperties}
            >
              ✦
            </span>
          ))}
          <div className="relative">
            <img
              src={petHeroSrc(pet.petStage)}
              alt={hatched ? `${pet.petName ?? "Your duck"}, a pixel ${pet.petStage} duck` : "A warm pixel egg"}
              className={`pixelated relative z-10 h-28 w-28 ${
                hatched
                  ? "animate-[mw-bob_2.4s_ease-in-out_infinite]"
                  : "animate-[mw-wobble_3.2s_ease-in-out_infinite]"
              }`}
            />
            <span
              aria-hidden="true"
              className="absolute bottom-1 left-1/2 h-2.5 w-16 -translate-x-1/2 rounded-[50%] bg-sage-deep/30"
            />
          </div>
          <h1 className="mt-1 text-balance text-center font-pixel text-[15px] leading-snug">
            {petGreeting(pet)}
          </h1>
          {hatched && pet.currentStreak > 0 ? (
            <p className="mt-1.5 inline-flex items-center gap-1 rounded-full border-[1.5px] border-ink bg-[#FFFDF5] px-2 py-0.5 text-[11px] font-extrabold leading-tight shadow-[0_1.5px_0_var(--color-ink)]">
              Lv. {pet.petLevel} · <span aria-hidden="true">🔥</span>
              <span className="sr-only">streak of</span> {pet.currentStreak}d streak
            </p>
          ) : null}
          <p className="mt-1.5 text-center text-[11px] font-bold text-ink/60">
            {selectedHouse.houseName} · {relationshipLabel(selectedHouse.relationshipType)}
          </p>
        </div>

        <form onSubmit={submit} className="flex flex-col gap-3 px-5 pt-4 pb-5">
          {missingHouseId ? (
            <p
              role="status"
              className="rounded-xl border-[1.5px] border-ink/40 bg-[#FFF1C2] px-3 py-2 text-[11px] font-bold leading-snug text-ink"
            >
              We couldn&apos;t find that homestead link. Pick your homestead below instead.
            </p>
          ) : null}

          {houses.length > 1 ? (
            <fieldset>
              <legend className="mb-1.5 text-[12px] font-extrabold text-ink/75">Choose your homestead</legend>
              <div className="flex flex-col gap-1.5">
                {houses.map((house) => {
                  const active = house.id === selectedHouse.id;
                  return (
                    <button
                      key={house.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => chooseHouse(house)}
                      className={`flex items-center justify-between gap-2 rounded-[12px] border-2 px-3 py-2 text-left transition-[transform,background-color] duration-75 active:translate-y-[1px] ${
                        active
                          ? "border-ink bg-butter shadow-[0_2px_0_var(--color-ink)]"
                          : "border-ink/30 bg-[#FFFDF5] text-ink/70 hover:border-ink/55"
                      }`}
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-[13px] font-black text-ink">
                          {house.houseName}
                        </span>
                        <span className="block text-[10.5px] font-bold text-ink/60">
                          {relationshipLabel(house.relationshipType)} · {house.members.partner ? "2 members" : "1 member + invite"}
                        </span>
                      </span>
                      <span className="shrink-0 rounded-full border border-ink/40 bg-[#FFFDF5] px-2 py-0.5 text-[10px] font-extrabold tabular-nums">
                        {house.pet.petStage === "egg" ? "🥚 Egg" : `Lv. ${house.pet.petLevel}`}
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ) : null}

          <fieldset>
            <legend className="mb-2 text-[12px] font-extrabold text-ink/75">Who&apos;s visiting?</legend>
            <div className="grid grid-cols-2 gap-2.5">
              {ordered.map((member) => {
                const active = selected.slug === member.slug;
                const look = PARTNER_LOOK[member.slug];
                return (
                  <button
                    key={member.slug}
                    type="button"
                    aria-pressed={active}
                    onClick={() => chooseMember(member.slug)}
                    className={`relative flex min-w-0 flex-col items-center gap-1.5 rounded-[16px] border-2 px-2 pt-3 pb-2.5 transition-[transform,box-shadow,background-color] duration-75 active:translate-y-[2px] active:shadow-none ${
                      active
                        ? `border-ink ${look.selected} shadow-[0_3px_0_var(--color-ink)]`
                        : "border-ink/30 bg-[#FFFDF5] text-ink/65 shadow-[0_2px_0_rgba(74,63,53,.25)] hover:border-ink/50"
                    }`}
                  >
                    {active ? (
                      <span
                        aria-hidden="true"
                        className="absolute -top-2 -right-2 grid h-6 w-6 animate-[mw-pop-in_.25s_ease-out] place-items-center rounded-full border-[1.5px] border-ink bg-[#FFFDF5] text-[12px] leading-none text-terracotta shadow-[0_1.5px_0_var(--color-ink)]"
                      >
                        ♥
                      </span>
                    ) : null}
                    <span
                      className={`grid h-16 w-16 place-items-center overflow-hidden rounded-full border-2 ${
                        active
                          ? `border-ink ${look.badge} animate-[mw-hop_.55s_ease-out]`
                          : "border-ink/30 bg-[#F4F1E6] opacity-80"
                      }`}
                    >
                      <PartnerAvatar src={member.avatarSrc} name={member.name} />
                    </span>
                    <span className="w-full truncate text-center text-[16px] font-black leading-tight text-ink">
                      {member.name}
                    </span>
                  </button>
                );
              })}
              {selectedHouse.invitedPartner ? (
                <div
                  role="note"
                  className="flex min-w-0 flex-col items-center gap-1 rounded-[16px] border-2 border-dashed border-ink/40 bg-[#FFFDF5]/70 px-2 pt-3 pb-2.5 text-center text-ink/60"
                >
                  <span className="grid h-16 w-16 place-items-center overflow-hidden rounded-full border-2 border-dashed border-ink/35 bg-[#F4F1E6]">
                    <img
                      src={selectedHouse.invitedPartner.avatarSrc}
                      alt=""
                      className="pixelated h-full w-full object-cover opacity-45 grayscale"
                    />
                  </span>
                  <span className="w-full truncate text-[14px] font-black leading-tight text-ink/70">
                    {selectedHouse.invitedPartner.name}
                  </span>
                  <span className="text-[10px] font-bold leading-snug">
                    Waiting for {selectedHouse.invitedPartner.name} to open their invite link...
                  </span>
                </div>
              ) : null}
            </div>
          </fieldset>

          <div>
            <label htmlFor="passcode" className="mb-1 block text-[12px] font-extrabold text-ink/75">
              Secret word for {selected.name}
            </label>
            <input
              id="passcode"
              type="password"
              autoComplete="current-password"
              className={inputClass}
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder={`${selected.name}'s secret duck word`}
            />
          </div>

          <PixelButton
            type="submit"
            tone="butter"
            className="truncate px-3 py-2.5 font-pixel text-[14px]"
            disabled={busy}
          >
            {busy ? "Opening the door…" : `Come on in, ${selected.name}`}
          </PixelButton>

          {rateLimited && error ? (
            <p
              role="alert"
              className="rounded-xl border-2 border-ink bg-[#FFF1C2] px-3 py-2 text-xs font-extrabold leading-snug text-ink shadow-[0_2px_0_var(--color-ink)]"
            >
              <span aria-hidden="true">⏳ </span>
              The door needs a short breather! {error}
            </p>
          ) : (
            <ErrorNote message={error} />
          )}

          <div className="mt-1 border-t border-dashed border-ink/25 pt-3 text-center">
            <Link
              href="/onboarding"
              className="text-[11.5px] font-extrabold text-ink/70 underline decoration-ink/40 underline-offset-2 hover:text-ink"
            >
              Start a new homestead
            </Link>
          </div>
        </form>
      </div>
    </main>
  );
}
