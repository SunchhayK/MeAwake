"use client";

import { useEffect, useId, type ButtonHTMLAttributes, type CSSProperties, type ImgHTMLAttributes, type ReactNode } from "react";

/**
 * Renders a crisp pixel sprite using its bit-exact lossless WebP sibling when
 * available under `/assets/*.png`, keeping the `<img src>` attribute intact for
 * fallback and selector compatibility.
 */
export function PixelImg({
  src,
  alt = "",
  decoding = "async",
  ...rest
}: Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & { src: string }) {
  const hasWebp = src.startsWith("/assets/") && src.endsWith(".png") && !src.includes("/raw/");
  if (!hasWebp) {
    return <img src={src} alt={alt} decoding={decoding} {...rest} />;
  }
  const webpSrc = `${src.slice(0, -4)}.webp`;
  return (
    <picture className="contents">
      <source srcSet={webpSrc} type="image/webp" />
      <img src={src} alt={alt} decoding={decoding} {...rest} />
    </picture>
  );
}

/** Keyframes shared by every screen. Kept here so globals.css stays untouched. */
export function PixelStyles() {
  return (
    <style>{`
@keyframes mw-bob { 0%,100% { transform: translateY(0) } 50% { transform: translateY(-2.5%) } }
@keyframes mw-hop { 0%,100% { transform: translateY(0) } 30% { transform: translateY(-9%) } 55% { transform: translateY(0) } 75% { transform: translateY(-4%) } }
@keyframes mw-wobble { 0%,100% { transform: rotate(0) } 20% { transform: rotate(-7deg) } 40% { transform: rotate(6deg) } 60% { transform: rotate(-4deg) } 80% { transform: rotate(3deg) } }
@keyframes mw-float-up { 0% { opacity: 0; transform: translate(-50%, 0) scale(.85) } 15% { opacity: 1 } 100% { opacity: 0; transform: translate(-50%, -260%) scale(1.1) } }
@keyframes mw-heart { 0% { opacity: 0; transform: translate(-50%, 0) scale(.6) } 20% { opacity: 1; transform: translate(-50%, -40%) scale(1) } 100% { opacity: 0; transform: translate(calc(-50% + var(--drift, 0px)), -420%) scale(1.05) } }
@keyframes mw-sparkle { 0%,100% { opacity: 0; transform: scale(.4) rotate(0) } 50% { opacity: 1; transform: scale(1) rotate(45deg) } }
@keyframes mw-confetti { 0% { opacity: 1; transform: translate(0, 0) rotate(0) } 100% { opacity: 0; transform: translate(var(--dx, 0px), var(--dy, 160px)) rotate(var(--rot, 360deg)) } }
@keyframes mw-sheet-up { from { transform: translateY(100%) } to { transform: translateY(0) } }
@keyframes mw-fade-in { from { opacity: 0 } to { opacity: 1 } }
@keyframes mw-pop-in { 0% { opacity: 0; transform: scale(.85) } 70% { opacity: 1; transform: scale(1.04) } 100% { transform: scale(1) } }
@keyframes mw-bubble-in { 0% { opacity: 0; transform: translate(-50%, 6px) } 100% { opacity: 1; transform: translate(-50%, 0) } }
@keyframes mw-toast { 0% { opacity: 0; transform: translateY(10px) } 12%,85% { opacity: 1; transform: translateY(0) } 100% { opacity: 0; transform: translateY(-6px) } }
@keyframes mw-glow { 0%,100% { filter: drop-shadow(0 0 0 rgba(244,201,93,0)) } 50% { filter: drop-shadow(0 0 6px rgba(244,201,93,.9)) } }
@keyframes mw-zzz { 0% { opacity: 0; transform: translate(0,0) } 30% { opacity: 1 } 100% { opacity: 0; transform: translate(10px,-22px) } }
@keyframes mw-unblur { from { filter: blur(6px); opacity: .5 } to { filter: blur(0); opacity: 1 } }
@keyframes mw-waddle { 0%,100% { transform: translateY(0) rotate(0deg) } 25% { transform: translateY(-6%) rotate(-5deg) } 50% { transform: translateY(0) rotate(0deg) } 75% { transform: translateY(-6%) rotate(5deg) } }
@keyframes mw-munch { 0%,100% { transform: translateY(0) rotate(0deg) } 35% { transform: translateY(3%) rotate(-9deg) scaleY(.94) } 65% { transform: translateY(-2%) rotate(2deg) scaleY(1.03) } }
@keyframes mw-nap-breathe { 0%,100% { transform: translateY(15%) scale(0.92, 0.80) } 50% { transform: translateY(13%) scale(0.95, 0.84) } }
@keyframes mw-floor-nap { 0%,100% { transform: scale(1, 0.98) } 50% { transform: scale(1.03, 1.01) } }
@keyframes mw-dust { 0% { opacity: .85; transform: translate(-50%, -50%) scale(.7) } 100% { opacity: 0; transform: translate(calc(-50% + var(--dx, 0px)), calc(-50% - 10px)) scale(1.6) } }
@keyframes mw-ripple { 0% { opacity: .9; transform: translate(-50%, -50%) scale(.35) } 100% { opacity: 0; transform: translate(-50%, -50%) scale(1.9) } }
@keyframes mw-snow { 0% { opacity: 0; transform: translate(0, 0) } 15% { opacity: .95 } 85% { opacity: .9 } 100% { opacity: 0; transform: translate(var(--dx, -12px), 110px) } }
@keyframes mw-leaf { 0% { opacity: 0; transform: translate(0, 0) rotate(0deg) } 12% { opacity: 1 } 50% { transform: translate(var(--dx, 14px), 26px) rotate(110deg) } 100% { opacity: 0; transform: translate(calc(var(--dx, 14px) * -0.5), 54px) rotate(240deg) } }
@keyframes mw-crumb { 0% { opacity: 1; transform: translate(0, 0) scale(1) } 40% { opacity: 1; transform: translate(var(--dx, -10px), -14px) scale(1.1) } 100% { opacity: 0; transform: translate(calc(var(--dx, -10px) * 1.4), 6px) scale(.6) } }
@keyframes mw-steam { 0% { opacity: 0; transform: translate(-50%, 0) scale(.7) } 30% { opacity: .8 } 100% { opacity: 0; transform: translate(calc(-50% + var(--dx, 4px)), -20px) scale(1.3) } }
@keyframes mw-sunbeam { 0% { opacity: 0 } 22% { opacity: .95 } 55% { opacity: .72 } 100% { opacity: 0 } }
@keyframes mw-mote { 0% { opacity: 0; transform: translate(0, 0) } 25% { opacity: .95 } 100% { opacity: 0; transform: translate(var(--dx, -10px), var(--dy, 24px)) } }
@keyframes mw-jiggle { 0%,100% { transform: rotate(0deg) scale(1) } 20% { transform: rotate(-5deg) scale(1.04) } 45% { transform: rotate(5deg) scale(1.04) } 70% { transform: rotate(-2.5deg) scale(1.02) } }
@keyframes mw-plant-rustle { 0%,100% { transform: rotate(0deg) translateX(0) } 18% { transform: rotate(-3.5deg) translateX(-1px) } 40% { transform: rotate(3.2deg) translateX(1px) } 64% { transform: rotate(-2deg) translateX(-0.5px) } 84% { transform: rotate(1.2deg) translateX(0.5px) } }
@keyframes mw-cal-bounce { 0%,100% { transform: translateY(0) rotate(0deg) } 25% { transform: translateY(-2.5px) rotate(-3deg) } 55% { transform: translateY(0.5px) rotate(2.5deg) } 80% { transform: translateY(-1px) rotate(-1deg) } }
@keyframes mw-envelope-bob { 0%,100% { transform: translateY(0) rotate(-3deg) } 50% { transform: translateY(-4px) rotate(3deg) } }
@keyframes mw-ambient-glint { 0%,72%,100% { opacity: 0; transform: translate(-50%, -50%) scale(.35) rotate(0deg) } 84% { opacity: .95; transform: translate(-50%, -50%) scale(1.05) rotate(45deg) } 94% { opacity: 0; transform: translate(-50%, -50%) scale(.4) rotate(90deg) } }
@keyframes mw-hint-pulse { 0%,100% { opacity: .55; transform: scale(1) } 50% { opacity: 1; transform: scale(1.03) } }
@keyframes mw-ember { 0% { opacity: 0; transform: translate(-50%, 0) scale(.6) } 25% { opacity: 1 } 100% { opacity: 0; transform: translate(calc(-50% + var(--dx, 0px)), -28px) scale(1.1) } }
@keyframes mw-zoom-sparkle { 0% { opacity: 1; transform: translate(-50%, -50%) scale(1.1) } 100% { opacity: 0; transform: translate(-50%, -50%) scale(.2) } }
@keyframes mw-treat-bounce { 0% { transform: translate(-50%, -50%) scale(1.25) translateY(-10px) } 55% { transform: translate(-50%, -50%) scale(1) translateY(0) } 78% { transform: translate(-50%, -50%) translateY(-4px) } 100% { transform: translate(-50%, -50%) translateY(0) } }
@keyframes mw-swim-bob { 0%,100% { transform: translateY(10%) rotate(-3deg) } 50% { transform: translateY(14%) rotate(3deg) } }
@keyframes mw-water-ripple { 0% { opacity: .9; transform: translate(-50%, -50%) scale(.45) } 100% { opacity: 0; transform: translate(-50%, -50%) scale(1.9) } }
@keyframes mw-splash-drop { 0% { opacity: 1; transform: translate(-50%, 0) scale(1) } 45% { opacity: 1; transform: translate(calc(-50% + var(--dx, 0px)), -16px) scale(1.1) } 100% { opacity: 0; transform: translate(calc(-50% + var(--dx, 0px) * 1.45), 6px) scale(.5) } }
@keyframes mw-note-float { 0% { opacity: 0; transform: translate(-50%, 0) rotate(-10deg) scale(.7) } 20% { opacity: 1 } 60% { transform: translate(calc(-50% + var(--dx, 10px)), -24px) rotate(12deg) scale(1.05) } 100% { opacity: 0; transform: translate(calc(-50% + var(--dx, 10px) * -0.4), -46px) rotate(-8deg) scale(.9) } }
@keyframes mw-sway-gentle { 0%,100% { transform: rotate(-2deg) } 50% { transform: rotate(2deg) } }
@keyframes mw-chime-swing { 0%,100% { transform: rotate(0deg) } 18% { transform: rotate(-14deg) } 40% { transform: rotate(12deg) } 62% { transform: rotate(-8deg) } 82% { transform: rotate(4deg) } }
@keyframes mw-twinkle { 0%,100% { opacity: .45; filter: brightness(1) } 50% { opacity: 1; filter: brightness(1.35) drop-shadow(0 0 6px #FFE58A) } }
@keyframes mw-firefly { 0% { opacity: 0; transform: translate(0, 0) scale(.6) } 25% { opacity: 1 } 65% { opacity: .85; transform: translate(var(--dx, 12px), -18px) scale(1.1) } 100% { opacity: 0; transform: translate(calc(var(--dx, 12px) * -0.5), -34px) scale(.4) } }
@keyframes mw-floatie-bob { 0%,100% { transform: translateY(0) rotate(-2deg) } 50% { transform: translateY(-2.5px) rotate(2deg) } }
@keyframes mw-squish { 0%,100% { transform: scale(1, 1) } 25% { transform: scale(1.22, 0.78) } 55% { transform: scale(0.92, 1.12) } 80% { transform: scale(1.05, 0.96) } }
@keyframes mw-slot-pulse { 0%,100% { transform: translate(-50%, -50%) scale(1); box-shadow: 0 0 0 0 rgba(244,201,93,0.65) } 50% { transform: translate(-50%, -50%) scale(1.07); box-shadow: 0 0 0 5px rgba(244,201,93,0.2) } }
@keyframes mw-star-twinkle { 0% { opacity: 0; transform: scale(.3) rotate(0deg) } 40% { opacity: 1; transform: scale(1.15) rotate(45deg) } 100% { opacity: 0; transform: scale(.3) rotate(90deg) } }
@keyframes mw-arrival-puff { 0% { opacity: .95; transform: translate(-50%, -50%) scale(.4) } 55% { opacity: .8; transform: translate(-50%, -50%) scale(1.25) } 100% { opacity: 0; transform: translate(-50%, -50%) scale(1.7) } }
@keyframes mw-exp-shimmer { 0% { box-shadow: 0 0 0 0 rgba(244,201,93,0.9), 0 1.5px 0 var(--color-ink); filter: brightness(1) } 40% { box-shadow: 0 0 10px 3px rgba(244,201,93,0.75), 0 1.5px 0 var(--color-ink); filter: brightness(1.12) } 100% { box-shadow: 0 0 0 0 rgba(244,201,93,0), 0 1.5px 0 var(--color-ink); filter: brightness(1) } }
@media (prefers-reduced-motion: reduce) {
  .mw-reduce-static { animation: none !important; }
}
.mw-scroll-none { scrollbar-width: none } .mw-scroll-none::-webkit-scrollbar { display: none }
.mw-no-callout { -webkit-touch-callout: none; -webkit-user-select: none; user-select: none; }
`}</style>
  );
}

type Tone = "cream" | "butter" | "sage" | "terracotta" | "ink";

const TONES: Record<Tone, string> = {
  cream: "bg-[#FFFDF5] hover:bg-[#FFF5D6] text-ink",
  butter: "bg-butter hover:bg-[#F9EAAE] text-ink",
  sage: "bg-sage hover:bg-[#B7CFB3] text-ink",
  terracotta: "bg-terracotta hover:bg-[#EC8E6C] text-cream",
  ink: "bg-ink hover:bg-[#5A4D41] text-cream",
};

/** Tactile handheld button: espresso outline with a 2px bottom shadow that presses in. */
export function PixelButton({
  tone = "cream",
  className = "",
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone }) {
  return (
    <button
      type="button"
      {...props}
      className={`rounded-[11px] border-[1.5px] border-ink font-extrabold shadow-[0_2px_0_var(--color-ink)] transition-[transform,box-shadow,background-color] duration-75 active:translate-y-[2px] active:shadow-none disabled:cursor-not-allowed disabled:opacity-55 disabled:active:translate-y-0 disabled:active:shadow-[0_2px_0_var(--color-ink)] ${TONES[tone]} ${className}`}
    >
      {children}
    </button>
  );
}

export function Pill({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border-[1.5px] border-ink px-2 py-0.5 text-[11px] font-bold leading-tight ${className}`}
    >
      {children}
    </span>
  );
}

/** Cozy bottom sheet; closes on backdrop tap or Escape. */
export function BottomSheet({
  open,
  title,
  icon,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  icon?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="absolute inset-0 animate-[mw-fade-in_.18s_ease-out] bg-ink/45"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative max-h-[88dvh] w-full max-w-[430px] animate-[mw-sheet-up_.24s_cubic-bezier(.22,1,.36,1)] overflow-y-auto rounded-t-[22px] border-2 border-b-0 border-ink bg-cream px-4 pt-3 pb-[calc(16px+var(--safe-bottom))]"
      >
        <div className="mx-auto mb-2 h-1.5 w-10 rounded-full bg-ink/25" aria-hidden="true" />
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 id={titleId} className="flex items-center gap-2 font-pixel text-[15px] text-ink">
            {icon ? <span aria-hidden="true">{icon}</span> : null}
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="grid h-7 w-7 place-items-center rounded-lg border-[1.5px] border-ink bg-[#FFFDF5] text-sm font-black shadow-[0_2px_0_var(--color-ink)] active:translate-y-[2px] active:shadow-none"
            aria-label="Close"
          >
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function FieldLabel({ children, htmlFor }: { children: ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-1 block text-[11px] font-extrabold tracking-wide text-ink/70 uppercase">
      {children}
    </label>
  );
}

export const inputClass =
  "w-full rounded-[10px] border-[1.5px] border-ink bg-[#FFFDF5] px-3 py-2 text-sm font-semibold text-ink placeholder:text-ink/40 outline-none focus:bg-white focus:ring-2 focus:ring-yolk";

export function ErrorNote({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="mt-2 rounded-lg border-[1.5px] border-terracotta bg-[#FBE3D9] px-3 py-1.5 text-xs font-bold text-[#9A4A2E]">
      {message}
    </p>
  );
}

/** Pixel confetti burst; remount with a new `key` to replay. */
export function ConfettiBurst({ count = 24, originY = "40%" }: { count?: number; originY?: string }) {
  const colors = ["#F4C95D", "#A8C3A4", "#F2994A", "#E67E5A", "#FFF9E6", "#7FA37C"];
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => {
        const angle = (i / count) * Math.PI * 2;
        const dist = 60 + ((i * 37) % 70);
        const style = {
          left: `${50 + ((i * 13) % 9) - 4}%`,
          top: originY,
          background: colors[i % colors.length],
          "--dx": `${Math.cos(angle) * dist}px`,
          "--dy": `${Math.sin(angle) * dist * 0.6 + 120}px`,
          "--rot": `${(i % 2 ? 1 : -1) * (180 + i * 20)}deg`,
          animationDelay: `${(i % 6) * 25}ms`,
        } as CSSProperties;
        return (
          <span
            key={i}
            className="absolute h-[5px] w-[5px] animate-[mw-confetti_1.3s_ease-out_forwards] border border-ink/30"
            style={style}
          />
        );
      })}
    </div>
  );
}

/** Crisp pixel speaker icon shared by Pet Status and Settings sound toggles. */
export function PixelSpeaker({ muted }: { muted: boolean }) {
  return (
    <svg viewBox="0 0 11 9" width="13" height="11" shapeRendering="crispEdges" aria-hidden="true">
      <path d="M1 3h2l2-2h1v7H5L3 6H1V3z" fill="currentColor" />
      {muted ? (
        <>
          <rect x="7" y="3" width="1" height="1" fill="#E67E5A" />
          <rect x="8" y="4" width="1" height="1" fill="#E67E5A" />
          <rect x="9" y="3" width="1" height="1" fill="#E67E5A" />
          <rect x="7" y="5" width="1" height="1" fill="#E67E5A" />
          <rect x="9" y="5" width="1" height="1" fill="#E67E5A" />
        </>
      ) : (
        <>
          <rect x="7" y="3" width="1" height="3" fill="#7FA37C" />
          <rect x="9" y="2" width="1" height="5" fill="#7FA37C" />
        </>
      )}
    </svg>
  );
}
