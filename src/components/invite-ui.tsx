"use client";

import { useEffect, useRef, useState } from "react";
import type { AvatarKey } from "@/lib/api-types";
import { CLIENT_AVATAR_KEYS as AVATAR_KEYS, avatarSrc } from "./avatar-paths";
import { PixelButton, inputClass } from "./pixel-ui";

/** Shared pieces of the onboarding wizard, the join form, and the invite cards. */

export { avatarSrc };

export const MIN_PASSCODE_LENGTH = 4;

export const AVATAR_LABEL: Record<AvatarKey, string> = {
  beanie: "Beanie & Scarf",
  lily: "Blooming Lily",
};

export const TIMEZONE_CHIPS: { city: string; timezone: string }[] = [
  { city: "Montreal", timezone: "America/Toronto" },
  { city: "Ho Chi Minh", timezone: "Asia/Ho_Chi_Minh" },
  { city: "New York", timezone: "America/New_York" },
  { city: "London", timezone: "Europe/London" },
  { city: "Tokyo", timezone: "Asia/Tokyo" },
];

const FALLBACK_TIMEZONES = [
  "America/Toronto",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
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

/** Browser timezone, or null when the runtime can't tell. */
export function detectTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

function allTimeZones(): string[] {
  try {
    const intl = Intl as typeof Intl & { supportedValuesOf?: (key: "timeZone") => string[] };
    const zones = intl.supportedValuesOf?.("timeZone");
    if (zones && zones.length > 0) return zones;
  } catch {
    // Older browsers: fall through to the short list.
  }
  return FALLBACK_TIMEZONES;
}

/** Copies text, falling back to a hidden textarea where the Clipboard API is blocked. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back below.
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

/** Absolute invite URL for a relative join path. Empty during server render. */
export function useInviteUrl(joinPath: string | null | undefined): string {
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  if (!joinPath) return "";
  return origin ? `${origin}${joinPath}` : joinPath;
}

/** Tactile copy button with a short "Copied! ✓" confirmation. */
export function CopyInviteButton({
  url,
  label = "Copy Invite Link",
  tone = "butter",
  className = "",
}: {
  url: string;
  label?: string;
  tone?: "butter" | "sage" | "cream";
  className?: string;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<number | null>(null);
  useEffect(() => () => {
    if (timer.current) window.clearTimeout(timer.current);
  }, []);

  const copy = async () => {
    const ok = await copyText(url);
    setState(ok ? "copied" : "failed");
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState("idle"), 2000);
  };

  return (
    <PixelButton tone={state === "copied" ? "sage" : tone} className={className} onClick={() => void copy()} disabled={!url}>
      <span aria-live="polite">{state === "copied" ? "Copied! ✓" : state === "failed" ? "Press and hold the link to copy" : label}</span>
    </PixelButton>
  );
}

/** Read-only invite URL that selects itself on tap for manual copying. */
export function InviteUrlField({ url, id }: { url: string; id?: string }) {
  return (
    <input
      id={id}
      readOnly
      value={url}
      aria-label="Invite link"
      onFocus={(e) => e.currentTarget.select()}
      className={`${inputClass} truncate font-mono text-[12px]`}
    />
  );
}

/** Two big tactile avatar cards. */
export function AvatarPicker({
  value,
  onChange,
  legend,
}: {
  value: AvatarKey;
  onChange: (key: AvatarKey) => void;
  legend: string;
}) {
  return (
    <fieldset>
      <legend className="mb-2 text-[13px] font-extrabold text-ink">{legend}</legend>
      <div className="grid grid-cols-2 gap-2.5">
        {AVATAR_KEYS.map((key) => {
          const active = value === key;
          return (
            <button
              key={key}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(key)}
              className={`relative flex flex-col items-center gap-1.5 rounded-[16px] border-2 px-2 pt-3 pb-2.5 transition-[transform,box-shadow,background-color] duration-75 active:translate-y-[2px] active:shadow-none ${
                active
                  ? "border-ink bg-butter shadow-[0_3px_0_var(--color-ink)]"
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
                className={`grid h-[72px] w-[72px] place-items-center overflow-hidden rounded-full border-2 ${
                  active ? "animate-[mw-hop_.55s_ease-out] border-ink bg-sage-mist" : "border-ink/30 bg-[#F4F1E6] opacity-80"
                }`}
              >
                <img src={avatarSrc(key)} alt="" className="pixelated h-full w-full object-cover" />
              </span>
              <span className="text-center text-[13px] font-black leading-tight text-ink">{AVATAR_LABEL[key]}</span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Quick-pick city chips plus a full IANA timezone select. */
export function TimezonePicker({
  id,
  value,
  onChange,
  onPickCity,
}: {
  id: string;
  value: string;
  onChange: (timezone: string) => void;
  /** Called with the chip's city label when a quick-pick chip is tapped. */
  onPickCity?: (city: string) => void;
}) {
  // Computed after mount: server and browser ICU lists can differ.
  const [zones, setZones] = useState<string[]>(FALLBACK_TIMEZONES);
  useEffect(() => setZones(allTimeZones()), []);
  const options = value && !zones.includes(value) ? [value, ...zones] : zones;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick timezone picks">
        {TIMEZONE_CHIPS.map((chip) => {
          const active = chip.timezone === value;
          return (
            <button
              key={chip.city}
              type="button"
              aria-pressed={active}
              onClick={() => {
                onChange(chip.timezone);
                onPickCity?.(chip.city);
              }}
              className={`rounded-full border-[1.5px] px-2.5 py-1 text-[11px] font-extrabold transition-[transform,background-color] duration-75 active:translate-y-[1px] ${
                active ? "border-ink bg-butter shadow-[0_2px_0_var(--color-ink)]" : "border-ink/40 bg-[#FFFDF5] text-ink/75 hover:border-ink"
              }`}
            >
              {chip.city}
            </button>
          );
        })}
      </div>
      <select id={id} className={inputClass} value={value} onChange={(e) => onChange(e.target.value)}>
        {value ? null : <option value="">Choose a timezone</option>}
        {options.map((tz) => (
          <option key={tz} value={tz}>
            {tz.replace(/_/g, " ")}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Secret word input with a show/hide toggle. */
export function PasscodeField({
  id,
  value,
  onChange,
  label,
  hint,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  label: string;
  hint: string;
}) {
  const [visible, setVisible] = useState(false);
  const short = value.length > 0 && value.length < MIN_PASSCODE_LENGTH;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-extrabold text-ink">
        {label}
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          type={visible ? "text" : "password"}
          autoComplete="new-password"
          className={`${inputClass} flex-1`}
          value={value}
          minLength={MIN_PASSCODE_LENGTH}
          maxLength={64}
          onChange={(e) => onChange(e.target.value)}
          placeholder="At least 4 characters"
          aria-describedby={`${id}-hint`}
        />
        <PixelButton
          tone="cream"
          className="shrink-0 px-2.5 text-[11px]"
          onClick={() => setVisible((v) => !v)}
          aria-pressed={visible}
          aria-controls={id}
        >
          {visible ? "Hide" : "Show"}
        </PixelButton>
      </div>
      <p id={`${id}-hint`} className={`mt-1 text-[11px] font-bold ${short ? "text-terracotta" : "text-ink/55"}`}>
        {short ? `${MIN_PASSCODE_LENGTH - value.length} more to go. ` : ""}
        {hint}
      </p>
    </div>
  );
}

/** Small pixel dots for "Step n of total". */
export function StepDots({ step, total }: { step: number; total: number }) {
  return (
    <div className="flex items-center gap-2">
      <span className="font-pixel text-[10px] tracking-wide text-ink/70 uppercase">
        Step {step} of {total}
      </span>
      <span className="flex items-center gap-1" aria-hidden="true">
        {Array.from({ length: total }, (_, i) => (
          <span
            key={i}
            className={`h-2.5 w-2.5 border-[1.5px] border-ink transition-colors duration-200 ${
              i + 1 < step ? "bg-sage-deep" : i + 1 === step ? "bg-yolk" : "bg-[#FFFDF5]"
            }`}
          />
        ))}
      </span>
    </div>
  );
}
