"use client";

import { useEffect, useRef, useState } from "react";
import type { MutationResponse, RoomStateResponse } from "@/lib/api-types";
import { apiRequest, errorMessage } from "./api-client";
import { BottomSheet, ErrorNote, FieldLabel, PixelButton, inputClass } from "./pixel-ui";

export type ActionKind = "checkin" | "photo" | "prompt" | "moment";

interface Props {
  open: ActionKind | null;
  room: RoomStateResponse;
  onClose: () => void;
  onMutation: (res: MutationResponse) => void;
}

export const MOODS = [
  { key: "happy", emoji: "😊", label: "Happy" },
  { key: "cozy", emoji: "🥰", label: "Cozy" },
  { key: "tired", emoji: "😴", label: "Tired" },
  { key: "missing", emoji: "🥺", label: "Miss you" },
  { key: "busy", emoji: "😤", label: "Busy" },
] as const;

export function moodEmoji(mood: string | null): string | null {
  if (!mood) return null;
  return MOODS.find((m) => m.key === mood)?.emoji ?? null;
}

function otherPartner(room: RoomStateResponse) {
  return room.currentPartner.slug === "you" ? room.partners.partner : room.partners.you;
}

export function ActionModals({ open, room, onClose, onMutation }: Props) {
  return (
    <>
      <BottomSheet open={open === "checkin"} title="Quick Check-in" icon="☀️" onClose={onClose}>
        <CheckinForm room={room} onDone={onMutation} onClose={onClose} />
      </BottomSheet>
      <BottomSheet open={open === "photo"} title="Photo Drop" icon="📸" onClose={onClose}>
        <PhotoForm onDone={onMutation} onClose={onClose} />
      </BottomSheet>
      <BottomSheet open={open === "prompt"} title="Daily Prompt" icon="💌" onClose={onClose}>
        <PromptForm room={room} onDone={onMutation} />
      </BottomSheet>
      <BottomSheet open={open === "moment"} title="Shared Moment" icon="🎬" onClose={onClose}>
        <MomentForm onDone={onMutation} onClose={onClose} />
      </BottomSheet>
    </>
  );
}

function useSubmit(onDone: (res: MutationResponse) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (path: string, body: unknown, after?: () => void) => {
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest<MutationResponse>(path, "POST", body);
      onDone(res);
      after?.();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

function RewardHint({ text }: { text: string }) {
  return <span className="font-pixel text-[9.5px] leading-tight text-sage-deep">{text}</span>;
}

/* ---------------------------------- Check-in ---------------------------------- */

function CheckinForm({
  room,
  onDone,
  onClose,
}: {
  room: RoomStateResponse;
  onDone: (res: MutationResponse) => void;
  onClose: () => void;
}) {
  const [status, setStatus] = useState<"awake" | "asleep">(() => {
    const hour = Number(
      new Intl.DateTimeFormat("en-US", {
        hour: "numeric",
        hourCycle: "h23",
        timeZone: room.currentPartner.timezone,
      }).format(new Date()),
    );
    return hour >= 4 && hour < 17 ? "awake" : "asleep";
  });
  const [mood, setMood] = useState<string>("happy");
  const [note, setNote] = useState("");
  const { busy, error, run } = useSubmit(onDone);

  const submit = () =>
    run(
      "/api/activities",
      { type: "checkin", awakeStatus: status, mood, note: note.trim() || undefined },
      onClose,
    );

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2">
        {(
          [
            ["awake", "☀️", "I'm awake"],
            ["asleep", "🌙", "Goodnight"],
          ] as const
        ).map(([key, icon, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setStatus(key)}
            aria-pressed={status === key}
            className={`flex items-center justify-center gap-2 rounded-[12px] border-[1.5px] border-ink py-2.5 text-[13px] font-extrabold shadow-[0_2px_0_var(--color-ink)] transition active:translate-y-[2px] active:shadow-none ${
              status === key ? (key === "awake" ? "bg-butter" : "bg-[#C9D3EC]") : "bg-[#FFFDF5] text-ink/70"
            }`}
          >
            <span aria-hidden="true">{icon}</span>
            {label}
          </button>
        ))}
      </div>

      <div>
        <FieldLabel>Mood</FieldLabel>
        <div className="flex flex-wrap gap-1.5">
          {MOODS.map((m) => (
            <button
              key={m.key}
              type="button"
              aria-pressed={mood === m.key}
              onClick={() => setMood(m.key)}
              className={`flex items-center gap-1 rounded-full border-[1.5px] border-ink px-2.5 py-1 text-[12px] font-bold transition ${
                mood === m.key ? "bg-sage shadow-[0_2px_0_var(--color-ink)]" : "bg-[#FFFDF5] text-ink/75"
              }`}
            >
              <span aria-hidden="true">{m.emoji}</span>
              {m.label}
            </button>
          ))}
        </div>
      </div>

      <div>
        <FieldLabel htmlFor="checkin-note">One-line note (optional)</FieldLabel>
        <input
          id="checkin-note"
          className={inputClass}
          value={note}
          maxLength={140}
          placeholder={status === "awake" ? "Good morning! Made toast 🍞" : "Sleep well, talk tomorrow 💤"}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !busy) submit();
          }}
        />
      </div>

      <div className="flex items-center justify-between gap-2">
        <RewardHint text="+20 EXP · half bowl · full = treat" />
        <PixelButton tone="butter" className="shrink-0 px-5 py-2 text-[13px]" onClick={submit} disabled={busy}>
          {busy ? "Feeding…" : "Feed the bowl"}
        </PixelButton>
      </div>
      <ErrorNote message={error} />
    </div>
  );
}

/* ---------------------------------- Photo ---------------------------------- */

const MAX_PHOTO_EDGE = 900;
/** The server rejects photos over 800 KB decoded; stay safely under it. */
const MAX_PHOTO_UPLOAD_BYTES = 760 * 1024;

export function dataUrlBytes(dataUrl: string): number {
  const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  return Math.floor((base64.length * 3) / 4);
}

export async function compressImage(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("That file doesn't look like an image."));
      el.src = url;
    });
    const scale = Math.min(1, MAX_PHOTO_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Your browser can't resize photos.");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, w, h);
    // Older Safari silently falls back to PNG for WebP, so check the result and use JPEG instead.
    const supportsWebp = canvas.toDataURL("image/webp", 0.8).startsWith("data:image/webp");
    const type = supportsWebp ? "image/webp" : "image/jpeg";
    let out = "";
    for (const quality of [0.8, 0.65, 0.5, 0.38]) {
      out = canvas.toDataURL(type, quality);
      if (dataUrlBytes(out) <= MAX_PHOTO_UPLOAD_BYTES) return out;
    }
    throw new Error("That photo is too detailed to shrink enough. Try another one?");
  } finally {
    URL.revokeObjectURL(url);
  }
}

function PhotoForm({ onDone, onClose }: { onDone: (res: MutationResponse) => void; onClose: () => void }) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [caption, setCaption] = useState("");
  const [processing, setProcessing] = useState(false);
  const { busy, error, setError, run } = useSubmit(onDone);
  const fileRef = useRef<HTMLInputElement>(null);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setProcessing(true);
    setError(null);
    try {
      setDataUrl(await compressImage(file));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setProcessing(false);
    }
  };

  const sizeKb = dataUrl ? Math.round(dataUrlBytes(dataUrl) / 1024) : 0;

  const submit = () => {
    if (!dataUrl) return;
    run("/api/activities", { type: "photo", photoDataUrl: dataUrl, note: caption.trim() || undefined }, onClose);
  };

  return (
    <div className="flex flex-col gap-3">
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        className="sr-only"
        onChange={(e) => void onFile(e.target.files?.[0])}
        aria-label="Choose a photo"
      />
      <button
        type="button"
        onClick={() => fileRef.current?.click()}
        className="relative mx-auto w-[78%] rotate-[-1.5deg] rounded-[4px] border-[1.5px] border-ink bg-white p-2.5 pb-9 shadow-[0_3px_0_var(--color-ink)] transition active:translate-y-[2px] active:shadow-none"
      >
        <div className="grid aspect-[4/3] w-full place-items-center overflow-hidden rounded-[2px] bg-sage-mist">
          {dataUrl ? (
            <img src={dataUrl} alt="Your photo preview" className="h-full w-full object-cover" />
          ) : (
            <span className="text-center text-[12px] font-bold text-ink/60">
              {processing ? "Shrinking photo…" : (
                <>
                  <span className="block text-2xl" aria-hidden="true">📷</span>
                  Tap to pick a snapshot
                </>
              )}
            </span>
          )}
        </div>
        <span className="absolute right-0 bottom-2 left-0 truncate px-3 text-center text-[12px] font-bold text-ink/80">
          {caption || (dataUrl ? "Add a caption below" : " ")}
        </span>
      </button>
      {dataUrl ? (
        <p className="text-center text-[10px] font-bold text-ink/50">
          Compressed to ~{sizeKb} KB ·{" "}
          <button type="button" className="underline" onClick={() => fileRef.current?.click()}>
            choose another
          </button>
        </p>
      ) : null}

      <div>
        <FieldLabel htmlFor="photo-caption">Caption</FieldLabel>
        <input
          id="photo-caption"
          className={inputClass}
          value={caption}
          maxLength={120}
          placeholder="Morning light by the window ☕"
          onChange={(e) => setCaption(e.target.value)}
        />
      </div>

      <div className="flex items-center justify-between gap-2">
        <RewardHint text="+30 EXP · +Warm Cookie · Memories" />
        <PixelButton
          tone="butter"
          className="shrink-0 px-5 py-2 text-[13px]"
          onClick={submit}
          disabled={!dataUrl || busy || processing}
        >
          {busy ? "Dropping…" : "Drop photo"}
        </PixelButton>
      </div>
      <ErrorNote message={error} />
    </div>
  );
}

/* ---------------------------------- Prompt ---------------------------------- */

function PromptForm({ room, onDone }: { room: RoomStateResponse; onDone: (res: MutationResponse) => void }) {
  const prompt = room.todayPrompt;
  const housemate = otherPartner(room);
  const partnerName = housemate.name;
  const [text, setText] = useState("");
  const [justRevealed, setJustRevealed] = useState(false);
  const { busy, error, run } = useSubmit((res) => {
    setJustRevealed(true);
    onDone(res);
  });

  useEffect(() => {
    if (!justRevealed) return;
    const t = setTimeout(() => setJustRevealed(false), 900);
    return () => clearTimeout(t);
  }, [justRevealed]);

  if (!prompt) {
    return (
      <p className="py-6 text-center text-sm font-bold text-ink/60">
        No prompt today. Check back after the 4 AM reset!
      </p>
    );
  }

  const submit = () => {
    if (!text.trim()) return;
    run("/api/prompts/answer", { cycleDate: prompt.cycleDate, text: text.trim() });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-[14px] border-[1.5px] border-ink bg-butter px-3 py-3 shadow-[0_2px_0_var(--color-ink)]">
        <p className="font-pixel text-[10px] tracking-widest text-ink/60 uppercase">Today&apos;s prompt</p>
        <p className="mt-1 text-[15px] leading-snug font-extrabold">{prompt.promptText}</p>
      </div>

      {prompt.yourAnswer ? (
        <AnswerCard label="You" text={prompt.yourAnswer.text} tone="bg-[#FFFDF5]" />
      ) : (
        <div>
          <FieldLabel htmlFor="prompt-answer">Your answer</FieldLabel>
          <textarea
            id="prompt-answer"
            className={`${inputClass} min-h-[84px] resize-none`}
            value={text}
            maxLength={400}
            placeholder="Share a quick thought for your housemate…"
            onChange={(e) => setText(e.target.value)}
          />
        </div>
      )}

      {prompt.partnerAnswer ? (
        <div className={justRevealed ? "animate-[mw-unblur_.8s_ease-out]" : ""}>
          <AnswerCard label={partnerName} text={prompt.partnerAnswer.text} tone="bg-sage-mist" />
        </div>
      ) : (
        <div className="relative overflow-hidden rounded-[12px] border-[1.5px] border-dashed border-ink/60 bg-sage-mist px-3 py-3">
          <p className="text-[11px] font-extrabold text-ink/70">{partnerName}</p>
          <p className="mt-1 text-[13px] font-semibold blur-[5px] select-none" aria-hidden="true">
            {prompt.partnerAnswered
              ? "A sweet little answer is hiding right here, waiting for you"
              : "Nothing here yet, still thinking about it"}
          </p>
          <div className="absolute inset-0 grid place-items-center">
            <span className="rounded-full border-[1.5px] border-ink bg-cream px-3 py-1 text-[11px] font-extrabold shadow-[0_2px_0_var(--color-ink)]">
              {prompt.partnerAnswered
                ? prompt.yourAnswer
                  ? "🔓 Unlocking…"
                  : `🔒 ${partnerName} answered! Reply to unlock`
                : `⏳ Waiting for ${partnerName}`}
            </span>
          </div>
        </div>
      )}

      {!prompt.yourAnswer ? (
        <div className="flex items-center justify-between gap-2">
          <RewardHint text="+25 EXP · +Sweet Berry" />
          <PixelButton
            tone="butter"
            className="shrink-0 px-5 py-2 text-[13px]"
            onClick={submit}
            disabled={busy || !text.trim()}
          >
            {busy ? "Sending…" : "Answer & unlock"}
          </PixelButton>
        </div>
      ) : null}
      <ErrorNote message={error} />
    </div>
  );
}

function AnswerCard({ label, text, tone }: { label: string; text: string; tone: string }) {
  return (
    <div className={`rounded-[12px] border-[1.5px] border-ink px-3 py-2.5 ${tone}`}>
      <p className="text-[11px] font-extrabold text-ink/70">{label}</p>
      <p className="mt-0.5 text-[13px] leading-snug font-semibold whitespace-pre-wrap">{text}</p>
    </div>
  );
}

/* ---------------------------------- Moment ---------------------------------- */

export const MOMENT_PRESETS = [
  { key: "call", emoji: "📞", label: "Phone Call" },
  { key: "movie", emoji: "🎬", label: "Movie Night" },
  { key: "gaming", emoji: "🎮", label: "Gaming" },
  { key: "video", emoji: "💻", label: "Video Call" },
] as const;

function MomentForm({ onDone, onClose }: { onDone: (res: MutationResponse) => void; onClose: () => void }) {
  const [preset, setPreset] = useState<(typeof MOMENT_PRESETS)[number]["key"]>("call");
  const [note, setNote] = useState("");
  const { busy, error, run } = useSubmit(onDone);

  const submit = () => {
    const chosen = MOMENT_PRESETS.find((p) => p.key === preset) ?? MOMENT_PRESETS[0];
    const extra = note.trim();
    run(
      "/api/activities",
      { type: "moment", note: `${chosen.emoji} ${chosen.label}${extra ? ` · ${extra}` : ""}` },
      onClose,
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2">
        {MOMENT_PRESETS.map((p) => (
          <button
            key={p.key}
            type="button"
            aria-pressed={preset === p.key}
            onClick={() => setPreset(p.key)}
            className={`flex flex-col items-center gap-0.5 rounded-[12px] border-[1.5px] border-ink py-2.5 text-[12px] font-extrabold shadow-[0_2px_0_var(--color-ink)] transition active:translate-y-[2px] active:shadow-none ${
              preset === p.key ? "bg-butter" : "bg-[#FFFDF5] text-ink/75"
            }`}
          >
            <span className="text-xl" aria-hidden="true">{p.emoji}</span>
            {p.label}
          </button>
        ))}
      </div>
      <div>
        <FieldLabel htmlFor="moment-note">Short note (optional)</FieldLabel>
        <input
          id="moment-note"
          className={inputClass}
          value={note}
          maxLength={120}
          placeholder="Watched Ponyo, cried twice"
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <div className="flex items-center justify-between gap-2">
        <RewardHint text="+50 EXP · +Cake Slice · bonus ★" />
        <PixelButton tone="butter" className="shrink-0 px-5 py-2 text-[13px]" onClick={submit} disabled={busy}>
          {busy ? "Logging…" : "Log moment"}
        </PixelButton>
      </div>
      <ErrorNote message={error} />
    </div>
  );
}
