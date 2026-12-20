"use client";

import { useEffect, useId, type ReactNode } from "react";

interface Props {
  open: boolean;
  title: string;
  icon: string;
  onClose: () => void;
  children: ReactNode;
}

/** Cozy full-height slide-up sheet rendered directly over the living dollhouse (zero sprite bleed-through). */
export function HouseSheet({ open, title, icon, onClose, children }: Props) {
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
        aria-label="Close sheet"
        onClick={onClose}
        className="absolute inset-0 animate-[mw-fade-in_.18s_ease-out] bg-ink/45"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative flex h-[92dvh] w-full max-w-[430px] animate-[mw-sheet-up_.26s_cubic-bezier(.22,1,.36,1)] flex-col overflow-hidden rounded-t-[22px] border-2 border-b-0 border-ink bg-[#F4F7EF] shadow-[0_-4px_20px_rgba(74,63,53,0.18)]"
      >
        <div className="shrink-0 border-b-2 border-ink bg-sage-mist px-4 pt-2.5 pb-2.5">
          <div className="mx-auto mb-2 h-1.5 w-10 rounded-full bg-ink/25" aria-hidden="true" />
          <div className="flex items-center justify-between gap-2">
            <h2 id={titleId} className="flex items-center gap-2 font-pixel text-[15px] text-ink">
              <span aria-hidden="true">{icon}</span>
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Back to house"
              className="grid h-8 w-8 place-items-center rounded-[9px] border-[1.5px] border-ink bg-[#FFFDF5] text-sm font-black text-ink shadow-[0_2px_0_var(--color-ink)] active:translate-y-[2px] active:shadow-none"
            >
              ✕
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-y-auto pb-[calc(16px+var(--safe-bottom))]">{children}</div>
      </div>
    </div>
  );
}
