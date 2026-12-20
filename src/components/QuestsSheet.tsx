"use client";

import { useState } from "react";
import type { QuestDTO, RoomStateResponse } from "@/lib/api-types";
import type { ActionKind } from "./ActionModals";
import { computeQuestCounts, questActionMeta } from "./diegetic-helpers";
import { PixelButton } from "./pixel-ui";

interface Props {
  room: RoomStateResponse;
  onOpenAction: (kind: ActionKind) => void;
  onFocusDuck: () => void;
  onFocusEgg: () => void;
  onOpenJourney: () => void;
  onCountdownTap?: () => string;
}

export function QuestsSheet({
  room,
  onOpenAction,
  onFocusDuck,
  onFocusEgg,
  onOpenJourney,
  onCountdownTap,
}: Props) {
  const { couple, countdown, bowl, currentPartner, quests, todayPrompt } = room;
  const [reactionLine, setReactionLine] = useState<string | null>(null);
  const viewerIsYou = currentPartner.slug === "you";
  const mineFed = viewerIsYou ? bowl.youFed : bowl.partnerFed;
  const isEgg = couple.petStage === "egg";
  const petName = couple.petName?.trim() || (isEgg ? "Egg" : "Duck");
  const counts = computeQuestCounts(quests);

  const dailyQuests = quests.filter((q) => q.scope === "daily");
  const weeklyQuests = quests.filter((q) => q.scope === "weekly");
  const promptPending = Boolean(todayPrompt && !todayPrompt.yourAnswer);

  const reunited = countdown.phase === "reunion";
  const countdownTitle = reunited
    ? "🎉 Reunited!"
    : countdown.phase === "final_24h"
      ? "🎫 Less than 24h left!"
      : `✈️ ${countdown.daysLeft} ${countdown.daysLeft === 1 ? "day" : "days"} left`;

  const triggerQuest = (quest: QuestDTO) => {
    const meta = questActionMeta(quest, { isEgg, mineFed, petName });
    if (!meta) return;
    if (meta.target === "focusDuck") {
      onFocusDuck();
      return;
    }
    if (meta.target === "focusEgg") {
      onFocusEgg();
      return;
    }
    onOpenAction(meta.target);
  };

  return (
    <div className="flex flex-col gap-4 px-3 pt-3 pb-6">
      {/* Countdown & Streak Banner */}
      <section
        className="rounded-[14px] border-2 border-ink bg-cream p-3 shadow-[0_3px_0_var(--color-ink)]"
        aria-labelledby="quests-countdown-title"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 id="quests-countdown-title" className="font-pixel text-[14px] leading-snug text-ink">
              {countdownTitle}
            </h3>
            <p className="mt-0.5 text-[11px] font-bold text-ink/60">
              Day {countdown.tripDay} of {countdown.totalDays} · {countdown.progressPct}% complete
            </p>
          </div>
          <PixelButton
            tone="sage"
            className="shrink-0 px-2.5 py-1.5 text-[10.5px]"
            onClick={onOpenJourney}
          >
            🗺️ Full Journey
          </PixelButton>
        </div>

        <div className="mt-2.5 h-2.5 overflow-hidden rounded-[6px] border-[1.5px] border-ink bg-sage-mist">
          <div
            className="h-full bg-[linear-gradient(90deg,#A8C3A4,#F4C95D,#E67E5A)] transition-[width] duration-500"
            style={{ width: `${Math.min(100, Math.max(0, countdown.progressPct))}%` }}
          />
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] font-extrabold">
          <span className="inline-flex items-center gap-1 rounded-[8px] border-[1.5px] border-ink bg-butter px-2 py-0.5">
            🔥 {couple.currentStreak}d streak
          </span>
          {couple.freezeTokens > 0 ? (
            <span
              className="inline-flex items-center gap-1 rounded-[8px] border-[1.5px] border-ink bg-[#FFFDF5] px-2 py-0.5"
              title={`${couple.freezeTokens} cozy blanket streak freeze`}
            >
              🧣 {couple.freezeTokens} {couple.freezeTokens === 1 ? "freeze" : "freezes"}
            </span>
          ) : null}
          <span className="inline-flex items-center gap-1 rounded-[8px] border-[1.5px] border-ink bg-[#FFFDF5] px-2 py-0.5">
            <span className="text-[#C99A1E]">★</span> {couple.starsBalance} shared
          </span>
        </div>

        {onCountdownTap ? (
          <div className="mt-2.5 flex flex-col gap-1.5 border-t border-dashed border-[#C7D4BF] pt-2">
            <PixelButton
              tone="cream"
              data-countdown-react-btn="true"
              className="self-start px-2.5 py-1 text-[10.5px]"
              onClick={() => setReactionLine(onCountdownTap())}
            >
              🐥 Hear {petName} react
            </PixelButton>
            {reactionLine ? (
              <p
                role="status"
                data-countdown-react-line="true"
                className="rounded-[8px] border border-ink/25 bg-[#FFFDF5] px-2.5 py-1.5 text-[11px] font-bold leading-snug text-ink"
              >
                {reactionLine}
              </p>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* Daily Prompt Shortcut when waiting */}
      {promptPending && todayPrompt ? (
        <section className="flex items-center justify-between gap-2 rounded-[14px] border-2 border-ink bg-[#FFF9E6] px-3 py-2.5 shadow-[0_2px_0_var(--color-ink)]">
          <div className="min-w-0">
            <p className="text-[11px] font-black text-terracotta uppercase">💌 Daily Prompt Waiting</p>
            <p className="truncate text-[12px] font-bold text-ink">{todayPrompt.promptText}</p>
          </div>
          <PixelButton
            tone="butter"
            className="shrink-0 px-2.5 py-1.5 text-[11px]"
            onClick={() => onOpenAction("prompt")}
          >
            Answer
          </PixelButton>
        </section>
      ) : null}

      {/* Daily Quests */}
      <section aria-labelledby="daily-quests-heading">
        <div className="mb-2 flex items-baseline justify-between">
          <h3 id="daily-quests-heading" className="text-[13px] font-extrabold text-ink">
            Daily Quests
          </h3>
          <span
            className={`rounded-full border-[1.5px] border-ink px-2 py-0.5 text-[10px] font-black ${
              counts.allDailyDone ? "bg-sage text-ink" : "bg-butter text-ink"
            }`}
          >
            {counts.allDailyDone ? `All done ✓ (${counts.dailyDone}/${counts.dailyTotal})` : `${counts.dailyDone}/${counts.dailyTotal}`}
          </span>
        </div>
        {dailyQuests.length === 0 ? (
          <p className="rounded-[12px] border-[1.5px] border-dashed border-[#C7D4BF] bg-[#F9FBF4] px-3 py-3 text-[12px] font-semibold text-ink/60">
            No daily quests yet today.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {dailyQuests.map((q) => (
              <QuestRow
                key={q.id}
                quest={q}
                isEgg={isEgg}
                mineFed={mineFed}
                petName={petName}
                onAction={() => triggerQuest(q)}
              />
            ))}
          </ul>
        )}
      </section>

      {/* Weekly Quests */}
      {weeklyQuests.length > 0 ? (
        <section aria-labelledby="weekly-quests-heading">
          <h3 id="weekly-quests-heading" className="mb-2 text-[13px] font-extrabold text-ink">
            Weekly Quest
          </h3>
          <ul className="flex flex-col gap-2">
            {weeklyQuests.map((q) => (
              <QuestRow
                key={q.id}
                quest={q}
                isEgg={isEgg}
                mineFed={mineFed}
                petName={petName}
                onAction={() => triggerQuest(q)}
              />
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function QuestRow({
  quest,
  isEgg,
  mineFed,
  petName,
  onAction,
}: {
  quest: QuestDTO;
  isEgg: boolean;
  mineFed: boolean;
  petName: string;
  onAction: () => void;
}) {
  const done = Boolean(quest.completedAt);
  const progress = Math.min(quest.progress, quest.target);
  const pct = quest.target > 0 ? Math.min(100, (progress / quest.target) * 100) : 0;
  const action = questActionMeta(quest, { isEgg, mineFed, petName });
  const waitingPartner = !done && quest.questKey === "full_bowl" && mineFed && !isEgg;

  return (
    <li
      data-quest-row={quest.questKey}
      className={`rounded-[13px] border-2 border-ink p-2.5 shadow-[0_2px_0_var(--color-ink)] ${
        done ? "bg-[#EDF3E9]" : "bg-[#FFFDF5]"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className={`text-[12.5px] leading-snug font-extrabold ${done ? "text-ink/60 line-through" : "text-ink"}`}>
            {quest.scope === "weekly" ? "🗓️ " : ""}
            {quest.title}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px] font-extrabold">
            <span className="rounded-[5px] border border-ink/60 bg-sage-mist px-1.5 py-[1px] tabular-nums">
              {progress}/{quest.target}
            </span>
            <span className="rounded-[5px] border border-ink/60 bg-cream px-1.5 py-[1px]">
              +{quest.expReward} EXP
            </span>
            {quest.starsReward > 0 ? (
              <span className="rounded-[5px] border border-ink/60 bg-butter px-1.5 py-[1px]">
                +{quest.starsReward}★
              </span>
            ) : null}
          </div>
        </div>

        {done ? (
          <span className="shrink-0 rounded-[7px] border-[1.5px] border-ink bg-butter px-2 py-1 text-[10px] font-black text-ink">
            Done ✓
          </span>
        ) : action ? (
          <PixelButton
            tone={action.tone}
            className="shrink-0 px-2.5 py-1.5 text-[10.5px]"
            onClick={onAction}
          >
            {action.label}
          </PixelButton>
        ) : waitingPartner ? (
          <span className="shrink-0 rounded-[7px] border border-dashed border-ink/50 bg-cream px-2 py-1 text-[10px] font-bold text-ink/65">
            Waiting ○
          </span>
        ) : null}
      </div>

      <div
        className="mt-2 h-[7px] overflow-hidden rounded-[4px] border border-ink bg-[#E8EEDB]"
        aria-hidden="true"
      >
        <div
          className={`h-full transition-[width] duration-300 ${
            done ? "bg-sage-deep" : "bg-[linear-gradient(90deg,#8BB985,#F4C95D)]"
          }`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </li>
  );
}
