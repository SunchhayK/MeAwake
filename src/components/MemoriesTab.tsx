"use client";

import { useState } from "react";
import type { ActivityDTO, MilestoneDTO, PromptDTO, RoomStateResponse } from "@/lib/api-types";
import { MOODS, moodEmoji } from "./ActionModals";
import { photoSrc } from "./api-client";

type Filter = "all" | "photos" | "prompts";

type Entry =
  | { kind: "activity"; at: string; activity: ActivityDTO }
  | { kind: "milestone"; at: string; milestone: MilestoneDTO };

const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "photos", label: "📸 Photos" },
  { key: "prompts", label: "💌 Prompts" },
];

export function MemoriesTab({ room }: { room: RoomStateResponse }) {
  const [filter, setFilter] = useState<Filter>("all");
  const tz = room.currentPartner.timezone;

  const entries: Entry[] = [
    ...room.recentActivities
      .filter((a) => a.type !== "pet")
      .filter((a) => (filter === "photos" ? a.type === "photo" : filter === "prompts" ? a.type === "prompt" : true))
      .map((a): Entry => ({ kind: "activity", at: a.createdAt, activity: a })),
    ...(filter === "all"
      ? room.milestones
          .filter((m): m is MilestoneDTO & { unlockedAt: string } => Boolean(m.unlockedAt))
          .map((m): Entry => ({ kind: "milestone", at: m.unlockedAt, milestone: m }))
      : []),
  ].sort((a, b) => b.at.localeCompare(a.at));

  const showPrompt = filter !== "photos" && room.todayPrompt;

  return (
    <div className="flex flex-col gap-3 px-3 pt-3 pb-6">
      <header className="flex items-center justify-between">
        <h1 className="font-pixel text-[16px]">Memories</h1>
        <span className="text-[11px] font-bold text-ink/60">Day {room.countdown.tripDay} of {room.countdown.totalDays}</span>
      </header>

      <div className="mw-scroll-none flex gap-1.5 overflow-x-auto" role="tablist" aria-label="Filter memories">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            role="tab"
            aria-selected={filter === f.key}
            onClick={() => setFilter(f.key)}
            className={`shrink-0 rounded-full border-[1.5px] border-ink px-3 py-1 text-[12px] font-extrabold transition active:translate-y-[2px] active:shadow-none ${
              filter === f.key ? "bg-butter shadow-[0_2px_0_var(--color-ink)]" : "bg-[#FFFDF5] text-ink/70"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {showPrompt && room.todayPrompt ? <PromptPairCard prompt={room.todayPrompt} partnerName={room.partners.partner.name} /> : null}

      {entries.length === 0 && !showPrompt ? (
        <div className="mt-6 flex flex-col items-center gap-2 text-center">
          <img src="/assets/props/snow-globe.png" alt="" className="pixelated h-20 w-20 opacity-80" />
          <p className="text-[13px] font-bold text-ink/60">
            {filter === "photos" ? "No photo drops yet. Share a snapshot of your day!" : "Nothing here yet. Feed the duck to start your scrapbook."}
          </p>
        </div>
      ) : null}

      <ol className="flex flex-col gap-3">
        {entries.map((e) =>
          e.kind === "milestone" ? (
            <li key={`m-${e.milestone.id}`}>
              <MilestoneCard milestone={e.milestone} tz={tz} />
            </li>
          ) : (
            <li key={`a-${e.activity.id}`}>
              <ActivityCard activity={e.activity} tz={tz} youSlug={room.currentPartner.slug} />
            </li>
          ),
        )}
      </ol>
    </div>
  );
}

export function formatStamp(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone,
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

function PromptPairCard({ prompt, partnerName }: { prompt: PromptDTO; partnerName: string }) {
  return (
    <article className="rounded-[14px] border-2 border-ink bg-butter p-3 shadow-[0_3px_0_var(--color-ink)]">
      <p className="font-pixel text-[10px] tracking-widest text-ink/60 uppercase">Today&apos;s mutual prompt</p>
      <p className="mt-1 text-[14px] leading-snug font-extrabold">{prompt.promptText}</p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <div className="rounded-[10px] border-[1.5px] border-ink bg-[#FFFDF5] p-2">
          <p className="text-[10px] font-extrabold text-ink/60">You</p>
          <p className="mt-0.5 text-[12px] leading-snug font-semibold">
            {prompt.yourAnswer?.text ?? <span className="text-ink/45 italic">Not answered yet</span>}
          </p>
        </div>
        <div className="relative overflow-hidden rounded-[10px] border-[1.5px] border-ink bg-sage-mist p-2">
          <p className="text-[10px] font-extrabold text-ink/60">{partnerName}</p>
          {prompt.partnerAnswer ? (
            <p className="mt-0.5 animate-[mw-unblur_.6s_ease-out] text-[12px] leading-snug font-semibold">{prompt.partnerAnswer.text}</p>
          ) : (
            <>
              <p className="mt-0.5 text-[12px] font-semibold blur-[4px] select-none" aria-hidden="true">
                hidden little answer here
              </p>
              <span className="absolute inset-x-1 bottom-1.5 text-center text-[10px] font-extrabold">
                {prompt.partnerAnswered ? "🔒 Answer to unlock" : "⏳ Waiting"}
              </span>
            </>
          )}
        </div>
      </div>
    </article>
  );
}

function ActivityCard({ activity: a, tz, youSlug }: { activity: ActivityDTO; tz: string; youSlug: string }) {
  const who = a.partnerSlug === youSlug ? "You" : a.partnerName;
  const stamp = formatStamp(a.createdAt, tz);
  const reward = a.expEarned > 0 ? `+${a.expEarned} EXP` : null;

  if (a.type === "photo" && a.photoKey) {
    const tilt = a.id.charCodeAt(0) % 2 === 0 ? "-rotate-[1.5deg]" : "rotate-[1.5deg]";
    return (
      <figure className={`mx-auto w-[86%] ${tilt} rounded-[4px] border-[1.5px] border-ink bg-white p-2.5 pb-3 shadow-[0_3px_0_var(--color-ink)]`}>
        <img
          src={photoSrc(a.photoKey)}
          alt={a.note ?? `Photo from ${who}`}
          loading="lazy"
          className="aspect-[4/3] w-full rounded-[2px] bg-sage-mist object-cover"
        />
        <figcaption className="mt-2 px-1">
          {a.note ? <p className="text-[13px] leading-snug font-bold">{a.note}</p> : null}
          <p className="mt-0.5 flex justify-between text-[10px] font-bold text-ink/55">
            <span>📸 {who} · {stamp}</span>
            {reward ? <span className="text-sage-deep">{reward}</span> : null}
          </p>
        </figcaption>
      </figure>
    );
  }

  const meta: Record<string, { icon: string; label: string; tone: string }> = {
    checkin: { icon: "☀️", label: "Check-in", tone: "bg-[#FFFDF5]" },
    prompt: { icon: "💌", label: "Prompt answer", tone: "bg-[#FDF1E4]" },
    moment: { icon: "🎬", label: "Shared moment", tone: "bg-butter" },
    photo: { icon: "📸", label: "Photo", tone: "bg-[#FFFDF5]" },
  };
  const m = meta[a.type] ?? { icon: "✨", label: a.type, tone: "bg-[#FFFDF5]" };
  const mood = moodEmoji(a.mood);
  const moodLabel = MOODS.find((x) => x.key === a.mood)?.label;

  return (
    <article className={`rounded-[12px] border-[1.5px] border-ink px-3 py-2.5 shadow-[0_2px_0_var(--color-ink)] ${m.tone}`}>
      <div className="flex items-center justify-between gap-2 text-[10px] font-extrabold text-ink/60">
        <span>
          {m.icon} {who} · {m.label}
          {mood ? ` · ${mood} ${moodLabel ?? ""}` : ""}
        </span>
        <span className="shrink-0">{stamp}</span>
      </div>
      {a.note ? (
        <p className="mt-1 text-[13px] leading-snug font-semibold whitespace-pre-wrap">{a.note}</p>
      ) : (
        <p className="mt-1 text-[12px] text-ink/50 italic">Fed the duck 🌾</p>
      )}
      {reward ? <p className="mt-0.5 text-right font-pixel text-[9px] text-sage-deep">{reward}</p> : null}
    </article>
  );
}

function MilestoneCard({ milestone, tz }: { milestone: MilestoneDTO; tz: string }) {
  return (
    <article className="flex items-center gap-3 rounded-[12px] border-2 border-ink bg-sage px-3 py-2.5 shadow-[0_2px_0_var(--color-ink)]">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border-[1.5px] border-ink bg-cream text-lg" aria-hidden="true">
        🏅
      </span>
      <div className="min-w-0">
        <p className="font-pixel text-[12px] leading-tight">{milestone.title}</p>
        <p className="text-[12px] leading-snug font-semibold text-ink/75">{milestone.description}</p>
        {milestone.unlockedAt ? (
          <p className="text-[10px] font-bold text-ink/55">{formatStamp(milestone.unlockedAt, tz)}</p>
        ) : null}
      </div>
    </article>
  );
}
