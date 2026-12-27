"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ActivityDTO,
  CatFlashbackDTO,
  MemoriesResponse,
  MilestoneDTO,
  PromptDTO,
  RoomStateResponse,
} from "@/lib/api-types";
import { MOODS, moodEmoji } from "./ActionModals";
import { apiRequest, errorMessage, photoSrc } from "./api-client";
import { formatCalendarDay } from "./invite-ui";
import { ErrorNote, PixelButton } from "./pixel-ui";

type Filter = "all" | "photos" | "prompts" | "moments";

type Entry =
  | { kind: "activity"; at: string; activity: ActivityDTO }
  | { kind: "milestone"; at: string; milestone: MilestoneDTO }
  | { kind: "prompt"; at: string; prompt: PromptDTO };

const PAGE_SIZE = 30;

const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "photos", label: "📸 Photos" },
  { key: "prompts", label: "💌 Prompts" },
  { key: "moments", label: "🎬 Moments" },
];

export function MemoriesTab({
  room,
  onAuthError,
}: {
  room: RoomStateResponse;
  onAuthError?: (e: unknown) => boolean;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [activities, setActivities] = useState<ActivityDTO[]>([]);
  const [milestones, setMilestones] = useState<MilestoneDTO[]>([]);
  const [prompts, setPrompts] = useState<PromptDTO[]>([]);
  const [catFlashback, setCatFlashback] = useState<CatFlashbackDTO | null>(room.catFlashback);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasLoaded, setHasLoaded] = useState(false);

  const reqSeqRef = useRef(0);
  const paginatedRef = useRef(false);
  const tz = room.currentPartner.timezone;
  const otherPartner =
    room.currentPartner.slug === "you" ? room.partners.partner : room.partners.you;

  const fetchFirstPage = useCallback(
    async (targetFilter: Filter, options?: { silent?: boolean }) => {
      const seq = ++reqSeqRef.current;
      if (!options?.silent) {
        setLoading(true);
        setNextCursor(null);
        paginatedRef.current = false;
      }
      setError(null);
      try {
        const res = await apiRequest<MemoriesResponse>(
          `/api/memories?filter=${targetFilter}&limit=${PAGE_SIZE}`,
          "GET",
        );
        if (seq !== reqSeqRef.current) return;
        paginatedRef.current = false;
        setActivities(res.activities.filter((a) => a.type !== "pet"));
        setMilestones(res.milestones);
        setPrompts(res.prompts);
        setCatFlashback(res.catFlashback);
        setNextCursor(res.nextCursor);
        setHasLoaded(true);
      } catch (e) {
        if (seq !== reqSeqRef.current) return;
        if (!onAuthError?.(e)) setError(errorMessage(e));
      } finally {
        if (seq === reqSeqRef.current) setLoading(false);
      }
    },
    [onAuthError],
  );

  // Initial load and filter switches.
  useEffect(() => {
    void fetchFirstPage(filter);
  }, [filter, fetchFirstPage]);

  // Refresh page 1 when the house revision changes, as long as the user hasn't paginated deeper.
  useEffect(() => {
    if (!hasLoaded || paginatedRef.current) return;
    void fetchFirstPage(filter, { silent: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room.house.revision]);

  const loadOlder = async () => {
    if (!nextCursor || loadingMore) return;
    const seq = ++reqSeqRef.current;
    setLoadingMore(true);
    setError(null);
    try {
      const res = await apiRequest<MemoriesResponse>(
        `/api/memories?filter=${filter}&limit=${PAGE_SIZE}&cursor=${encodeURIComponent(nextCursor)}`,
        "GET",
      );
      if (seq !== reqSeqRef.current) return;
      paginatedRef.current = true;
      setActivities((prev) => {
        const seen = new Set(prev.map((a) => a.id));
        const fresh = res.activities.filter((a) => a.type !== "pet" && !seen.has(a.id));
        return [...prev, ...fresh];
      });
      setNextCursor(res.nextCursor);
    } catch (e) {
      if (seq !== reqSeqRef.current) return;
      if (!onAuthError?.(e)) setError(errorMessage(e));
    } finally {
      if (seq === reqSeqRef.current) setLoadingMore(false);
    }
  };

  const todayCycleDate = room.todayPrompt?.cycleDate ?? null;
  const activeFlashback = catFlashback ?? room.catFlashback;
  const showFlashback =
    Boolean(activeFlashback) &&
    (filter === "all" ||
      (filter === "photos" && activeFlashback?.kind === "photo") ||
      (filter === "prompts" && activeFlashback?.kind === "prompt"));

  const promptSource =
    filter === "all" || filter === "prompts"
      ? hasLoaded
        ? prompts
        : room.todayPrompt
          ? [room.todayPrompt]
          : []
      : [];

  const sortedPrompts = [...promptSource].sort((a, b) => b.cycleDate.localeCompare(a.cycleDate));
  const todayPromptCard =
    sortedPrompts.find((p) => todayCycleDate && p.cycleDate === todayCycleDate) ?? null;
  const pastPromptCards = sortedPrompts.filter(
    (p) => !(todayCycleDate && p.cycleDate === todayCycleDate),
  );
  const promptDates = new Set(sortedPrompts.map((p) => p.cycleDate));

  const entries: Entry[] = [
    ...activities
      .filter((a) => a.type !== "pet")
      .filter((a) => {
        if (filter === "photos") return a.type === "photo";
        if (filter === "moments") return a.type === "moment";
        if (filter === "prompts") {
          return a.type === "prompt" && !promptDates.has(a.localCycleDate);
        }
        // In "all", avoid duplicating prompt activities that already render as side-by-side PromptPairCards.
        if (a.type === "prompt" && promptDates.has(a.localCycleDate)) return false;
        return true;
      })
      .map((a): Entry => ({ kind: "activity", at: a.createdAt, activity: a })),
    ...(filter === "all" || filter === "prompts"
      ? pastPromptCards.map(
          (p): Entry => ({
            kind: "prompt",
            at: `${p.cycleDate}T23:59:59.999Z`,
            prompt: p,
          }),
        )
      : []),
    ...(filter === "all"
      ? milestones
          .filter((m): m is MilestoneDTO & { unlockedAt: string } => Boolean(m.unlockedAt))
          .map((m): Entry => ({ kind: "milestone", at: m.unlockedAt, milestone: m }))
      : []),
  ].sort((a, b) => b.at.localeCompare(a.at));

  const chapterSubtitle =
    room.countdown.totalDays !== null
      ? `Day ${room.countdown.tripDay} of ${room.countdown.totalDays}`
      : `Day ${room.countdown.tripDay} · ${room.countdown.title}`;

  const emptyMessage =
    filter === "photos"
      ? "No photo drops yet. Share a snapshot of your day!"
      : filter === "prompts"
        ? "No prompt answers yet. Start with today's mutual question!"
        : filter === "moments"
          ? "No shared moments yet. Log a call, movie night, or hangout!"
          : "Nothing here yet. Feed the duck to start your scrapbook.";

  return (
    <div className="flex flex-col gap-3 px-3 pt-3 pb-6">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-[11.5px] font-extrabold text-ink/70">
          {room.house.houseName}
        </span>
        <span className="shrink-0 text-[11px] font-bold text-ink/60">{chapterSubtitle}</span>
      </div>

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

      {showFlashback && activeFlashback ? (
        <CatFlashbackCard flashback={activeFlashback} otherPartnerName={otherPartner.name} />
      ) : null}

      {todayPromptCard ? (
        <PromptPairCard prompt={todayPromptCard} otherPartnerName={otherPartner.name} isToday />
      ) : null}

      {error ? (
        <div className="flex flex-col gap-2">
          <ErrorNote message={error} />
          <PixelButton
            tone="cream"
            className="self-start px-3 py-1.5 text-[11.5px]"
            onClick={() => void fetchFirstPage(filter)}
          >
            Retry
          </PixelButton>
        </div>
      ) : null}

      {loading && !hasLoaded ? (
        <div className="flex flex-col gap-2.5 py-2" aria-live="polite" aria-busy="true">
          <div className="h-20 animate-pulse rounded-[14px] border-[1.5px] border-ink/20 bg-[#EDF3E9]" />
          <div className="h-20 animate-pulse rounded-[14px] border-[1.5px] border-ink/20 bg-[#EDF3E9]" />
        </div>
      ) : null}

      {!loading && entries.length === 0 && !todayPromptCard && !error ? (
        <div className="mt-6 flex flex-col items-center gap-2 text-center">
          <img src="/assets/props/snow-globe.png" alt="" className="pixelated h-20 w-20 opacity-80" />
          <p className="text-[13px] font-bold text-ink/60">{emptyMessage}</p>
        </div>
      ) : null}

      <ol className="flex flex-col gap-3">
        {entries.map((e) =>
          e.kind === "milestone" ? (
            <li key={`m-${e.milestone.id}`}>
              <MilestoneCard milestone={e.milestone} tz={tz} />
            </li>
          ) : e.kind === "prompt" ? (
            <li key={`p-${e.prompt.id}`}>
              <PromptPairCard
                prompt={e.prompt}
                otherPartnerName={otherPartner.name}
                isToday={false}
              />
            </li>
          ) : (
            <li key={`a-${e.activity.id}`}>
              <ActivityCard activity={e.activity} tz={tz} youSlug={room.currentPartner.slug} />
            </li>
          ),
        )}
      </ol>

      {nextCursor ? (
        <PixelButton
          tone="cream"
          className="mt-1 w-full py-2.5 text-[12.5px]"
          onClick={() => void loadOlder()}
          disabled={loadingMore}
        >
          {loadingMore ? "Loading older memories…" : "Load older memories"}
        </PixelButton>
      ) : null}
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

function CatFlashbackCard({
  flashback,
  otherPartnerName,
}: {
  flashback: CatFlashbackDTO;
  otherPartnerName: string;
}) {
  const dateLabel = formatCalendarDay(flashback.cycleDate) || flashback.cycleDate;
  return (
    <article className="rounded-[14px] border-2 border-ink bg-[#F5ECFA] p-3 shadow-[0_3px_0_var(--color-ink)]">
      <div className="flex items-center justify-between gap-2">
        <p className="font-pixel text-[10px] tracking-wide text-ink/75 uppercase">
          🐱 Cat&apos;s Memory Flashback
        </p>
        <span className="rounded-full border border-ink/40 bg-[#FFFDF5] px-2 py-0.5 text-[10px] font-extrabold text-ink/70">
          {dateLabel}
        </span>
      </div>
      <p className="mt-1 text-[12px] font-extrabold text-ink/80">{flashback.title}</p>

      {flashback.kind === "photo" && flashback.photoKey ? (
        <figure className="mt-2 rounded-[6px] border-[1.5px] border-ink bg-white p-2 shadow-[0_2px_0_var(--color-ink)]">
          <img
            src={photoSrc(flashback.photoKey)}
            alt={flashback.note ?? flashback.title}
            loading="lazy"
            className="aspect-[4/3] w-full rounded-[3px] bg-sage-mist object-cover"
          />
          {flashback.note || flashback.partnerName ? (
            <figcaption className="mt-1.5 px-0.5">
              {flashback.note ? <p className="text-[12px] font-bold leading-snug">{flashback.note}</p> : null}
              {flashback.partnerName ? (
                <p className="text-[10px] font-bold text-ink/55">📸 {flashback.partnerName}</p>
              ) : null}
            </figcaption>
          ) : null}
        </figure>
      ) : null}

      {flashback.kind === "prompt" && flashback.promptText ? (
        <div className="mt-2 rounded-[10px] border-[1.5px] border-ink bg-[#FFFDF5] p-2.5">
          <p className="text-[12.5px] font-extrabold leading-snug text-ink">{flashback.promptText}</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <div className="rounded-[8px] border border-ink/40 bg-cream p-2">
              <p className="text-[10px] font-extrabold text-ink/60">You</p>
              <p className="mt-0.5 text-[11.5px] font-semibold leading-snug">
                {flashback.yourAnswer ?? <span className="italic text-ink/45">Skipped</span>}
              </p>
            </div>
            <div className="rounded-[8px] border border-ink/40 bg-sage-mist p-2">
              <p className="text-[10px] font-extrabold text-ink/60">
                {flashback.partnerName ?? otherPartnerName}
              </p>
              <p className="mt-0.5 text-[11.5px] font-semibold leading-snug">
                {flashback.partnerAnswer ?? <span className="italic text-ink/45">Skipped</span>}
              </p>
            </div>
          </div>
        </div>
      ) : null}
    </article>
  );
}

function PromptPairCard({
  prompt,
  otherPartnerName,
  isToday,
}: {
  prompt: PromptDTO;
  otherPartnerName: string;
  isToday: boolean;
}) {
  const dateLabel = formatCalendarDay(prompt.cycleDate) || prompt.cycleDate;
  const bothLocked = prompt.partnerAnswered && !prompt.partnerAnswer;

  return (
    <article
      className={`rounded-[14px] border-2 border-ink p-3 shadow-[0_3px_0_var(--color-ink)] ${
        isToday ? "bg-butter" : "bg-[#FDF6E7]"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="font-pixel text-[10px] tracking-widest text-ink/60 uppercase">
          {isToday ? "Today's mutual prompt" : `💌 Prompt · ${dateLabel}`}
        </p>
        {isToday ? (
          <span className="text-[10px] font-extrabold text-ink/60">{dateLabel}</span>
        ) : null}
      </div>
      <p className="mt-1 text-[14px] leading-snug font-extrabold">{prompt.promptText}</p>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <div className="rounded-[10px] border-[1.5px] border-ink bg-[#FFFDF5] p-2">
          <p className="text-[10px] font-extrabold text-ink/60">You</p>
          <p className="mt-0.5 text-[12px] leading-snug font-semibold">
            {prompt.yourAnswer?.text ?? (
              <span className="text-ink/45 italic">
                {isToday ? "Not answered yet" : "No answer logged"}
              </span>
            )}
          </p>
        </div>
        <div className="relative overflow-hidden rounded-[10px] border-[1.5px] border-ink bg-sage-mist p-2">
          <p className="text-[10px] font-extrabold text-ink/60">{otherPartnerName}</p>
          {prompt.partnerAnswer ? (
            <p className="mt-0.5 animate-[mw-unblur_.6s_ease-out] text-[12px] leading-snug font-semibold">
              {prompt.partnerAnswer.text}
            </p>
          ) : bothLocked ? (
            <>
              <p className="mt-0.5 text-[12px] font-semibold blur-[4px] select-none" aria-hidden="true">
                hidden little answer here
              </p>
              <span className="absolute inset-x-1 bottom-1.5 text-center text-[10px] font-extrabold">
                🔒 Answer to unlock
              </span>
            </>
          ) : (
            <p className="mt-0.5 text-[12px] leading-snug font-semibold text-ink/50 italic">
              {isToday ? "⏳ Waiting" : "No answer logged"}
            </p>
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
      <figure
        className={`mx-auto w-[86%] ${tilt} rounded-[4px] border-[1.5px] border-ink bg-white p-2.5 pb-3 shadow-[0_3px_0_var(--color-ink)]`}
      >
        <img
          src={photoSrc(a.photoKey)}
          alt={a.note ?? `Photo from ${who}`}
          loading="lazy"
          className="aspect-[4/3] w-full rounded-[2px] bg-sage-mist object-cover"
        />
        <figcaption className="mt-2 px-1">
          {a.note ? <p className="text-[13px] leading-snug font-bold">{a.note}</p> : null}
          <p className="mt-0.5 flex justify-between text-[10px] font-bold text-ink/55">
            <span>
              📸 {who} · {stamp}
            </span>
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
    treat: { icon: "🍪", label: "Pantry treat", tone: "bg-[#FFF5E4]" },
    feast: { icon: "🧺", label: "Co-op feast", tone: "bg-[#FBEAD2]" },
    gift: { icon: "🎁", label: "Hidden gift", tone: "bg-[#F5ECFA]" },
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
      <span
        className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border-[1.5px] border-ink bg-cream text-lg"
        aria-hidden="true"
      >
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
