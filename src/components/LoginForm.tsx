"use client";

import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { CoupleState, Partner } from "@/db/schema";
import { apiRequest, errorMessage } from "./api-client";
import { ErrorNote, PixelButton, PixelStyles, inputClass } from "./pixel-ui";

type Slug = Partner["slug"];

/** Display-only partner fields; the login page never sends hashes or push data. */
export type LoginPartner = Pick<Partner, "slug" | "name" | "cityLabel" | "timezone" | "awakeStatus"> & {
  /** Resolved on the server from the partner's `avatarKey`. */
  avatarSrc: string;
};
export type LoginPet = Pick<CoupleState, "petName" | "petStage" | "petLevel" | "currentStreak">;

const PARTNER_LOOK: Record<Slug, { selected: string; badge: string }> = {
  you: { selected: "bg-[#E3EFE0]", badge: "bg-sage-mist" },
  partner: { selected: "bg-butter", badge: "bg-[#FCEFC2]" },
};

const SPARKLES: { left: string; top: string; size: string; delay: string; color: string }[] = [
  { left: "14%", top: "18%", size: "text-[12px]", delay: "0s", color: "text-yolk" },
  { left: "80%", top: "14%", size: "text-[10px]", delay: ".7s", color: "text-yolk" },
  { left: "24%", top: "52%", size: "text-[8px]", delay: "1.3s", color: "text-tangerine" },
  { left: "74%", top: "46%", size: "text-[11px]", delay: ".35s", color: "text-yolk" },
  { left: "88%", top: "62%", size: "text-[7px]", delay: "1.8s", color: "text-sage-deep" },
  { left: "8%", top: "70%", size: "text-[9px]", delay: "1s", color: "text-sage-deep" },
];

function petGreeting(pet: LoginPet): string {
  if (pet.petStage === "egg") return "Your little egg is keeping warm";
  if (pet.petName) return `${pet.petName} is waiting in the room!`;
  return "Your little duck is waiting in the room!";
}

function localTime(now: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now);
  } catch {
    return "--:--";
  }
}

/** Ticks on the client only, so server and client HTML always match. */
function useNow(intervalMs = 15_000): Date | null {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

/** Pixel portrait with an initial as fallback while the art is missing. */
function PartnerAvatar({ src, name }: { src: string; name: string }) {
  const ref = useRef<HTMLImageElement>(null);
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    // The image may fail before hydration attaches onError, so check once mounted too.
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
  return <img ref={ref} src={src} alt="" className="pixelated h-full w-full object-cover" onError={() => setBroken(true)} />;
}

export function LoginForm({
  initialSlug,
  partners,
  invitedPartner,
  pet,
}: {
  initialSlug: Slug;
  /** `partner` is null until Partner 2 redeems their invite link. */
  partners: { you: LoginPartner; partner: LoginPartner | null };
  /** Shown as a waiting card while Partner 2 hasn't joined yet. */
  invitedPartner: { name: string; avatarSrc: string } | null;
  pet: LoginPet;
}) {
  const router = useRouter();
  const now = useNow();
  const [slug, setSlug] = useState<Slug>(initialSlug === "partner" && partners.partner ? "partner" : "you");
  const [passcode, setPasscode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selected = (slug === "partner" ? partners.partner : null) ?? partners.you;
  const ordered = partners.partner ? [partners.you, partners.partner] : [partners.you];
  const hatched = pet.petStage !== "egg";

  const choose = (next: Slug) => {
    setSlug(next);
    setError(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!passcode) {
      setError(`Type your secret word first, ${selected.name}.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await apiRequest("/api/auth/login", "POST", { slug: selected.slug, passcode });
      router.replace("/");
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-[calc(100dvh-var(--safe-top)-var(--safe-bottom))] items-center justify-center px-4 py-8">
      <PixelStyles />
      <div className="w-full max-w-[380px] animate-[mw-pop-in_.4s_ease-out] rounded-[22px] border-2 border-ink bg-[#F4F7EF] shadow-[0_5px_0_var(--color-ink)]">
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
              src={`/assets/duck/${pet.petStage}-idle.png`}
              alt={hatched ? `${pet.petName ?? "Your duck"}, a pixel ${pet.petStage} duck` : "A warm pixel egg"}
              className={`pixelated relative z-10 h-28 w-28 ${
                hatched ? "animate-[mw-bob_2.4s_ease-in-out_infinite]" : "animate-[mw-wobble_3.2s_ease-in-out_infinite]"
              }`}
            />
            <span
              aria-hidden="true"
              className="absolute bottom-1 left-1/2 h-2.5 w-16 -translate-x-1/2 rounded-[50%] bg-sage-deep/30"
            />
          </div>
          <h1 className="mt-1 text-balance text-center font-pixel text-[15px] leading-snug">{petGreeting(pet)}</h1>
          {hatched && pet.currentStreak > 0 ? (
            <p className="mt-1.5 inline-flex items-center gap-1 rounded-full border-[1.5px] border-ink bg-[#FFFDF5] px-2 py-0.5 text-[11px] font-extrabold leading-tight shadow-[0_1.5px_0_var(--color-ink)]">
              Lv. {pet.petLevel} · <span aria-hidden="true">🔥</span>
              <span className="sr-only">streak of</span> {pet.currentStreak}d streak
            </p>
          ) : null}
          <p className="mt-1.5 text-center text-[11px] font-bold text-ink/60">MeAwake · one cozy duck, two timezones</p>
        </div>

        <form onSubmit={submit} className="flex flex-col gap-3 px-5 pt-4 pb-5">
          <fieldset>
            <legend className="mb-2 text-[12px] font-extrabold text-ink/75">Who&apos;s visiting?</legend>
            <div className="grid grid-cols-2 gap-2.5">
              {ordered.map((partner) => {
                const active = selected.slug === partner.slug;
                const look = PARTNER_LOOK[partner.slug];
                const awake = partner.awakeStatus === "awake";
                return (
                  <button
                    key={partner.slug}
                    type="button"
                    aria-pressed={active}
                    onClick={() => choose(partner.slug)}
                    className={`relative flex min-w-0 flex-col items-center gap-1 rounded-[16px] border-2 px-2 pt-3 pb-2.5 transition-[transform,box-shadow,background-color] duration-75 active:translate-y-[2px] active:shadow-none ${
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
                        active ? `border-ink ${look.badge} animate-[mw-hop_.55s_ease-out]` : "border-ink/30 bg-[#F4F1E6] opacity-80"
                      }`}
                    >
                      <PartnerAvatar src={partner.avatarSrc} name={partner.name} />
                    </span>
                    <span className="w-full truncate text-center text-[16px] font-black leading-tight text-ink">
                      {partner.name}
                    </span>
                    <span className="text-[11px] font-bold tabular-nums opacity-80">
                      {partner.cityLabel} · {now ? localTime(now, partner.timezone) : "--:--"}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[10px] font-extrabold opacity-75">
                      <span
                        aria-hidden="true"
                        className={`h-[7px] w-[7px] rounded-full border border-ink/50 ${awake ? "bg-sage-deep" : "bg-honey/60"}`}
                      />
                      {awake ? "Awake" : "Resting"}
                    </span>
                  </button>
                );
              })}
              {invitedPartner ? (
                <div
                  role="note"
                  className="flex min-w-0 flex-col items-center gap-1 rounded-[16px] border-2 border-dashed border-ink/40 bg-[#FFFDF5]/70 px-2 pt-3 pb-2.5 text-center text-ink/60"
                >
                  <span className="grid h-16 w-16 place-items-center overflow-hidden rounded-full border-2 border-dashed border-ink/35 bg-[#F4F1E6]">
                    <img src={invitedPartner.avatarSrc} alt="" className="pixelated h-full w-full object-cover opacity-45 grayscale" />
                  </span>
                  <span className="w-full truncate text-[14px] font-black leading-tight text-ink/70">{invitedPartner.name}</span>
                  <span className="text-[10px] font-bold leading-snug">
                    Waiting for {invitedPartner.name} to open their invite link...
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

          <PixelButton type="submit" tone="butter" className="truncate px-3 py-2.5 font-pixel text-[14px]" disabled={busy}>
            {busy ? "Opening the door…" : `Come on in, ${selected.name}`}
          </PixelButton>
          <ErrorNote message={error} />

        </form>
      </div>
    </main>
  );
}
