"use client";

import type { RoomStateResponse } from "@/lib/api-types";
import type { ActionKind } from "./ActionModals";
import { computeQuestCounts, nextEvolutionTarget } from "./diegetic-helpers";
import { PixelButton, PixelSpeaker } from "./pixel-ui";
import { STAGE_FULL_NAME, duckSprite, hatKindFromAsset, hatStyle } from "./sprite-layout";

interface Props {
  room: RoomStateResponse;
  muted: boolean;
  onToggleMuted: () => void;
  onOpenDecorate: () => void;
  onOpenShop: () => void;
  onOpenQuests: () => void;
  onOpenJourney: () => void;
  onOpenAction: (kind: ActionKind) => void;
}

export function PetStatusSheet({
  room,
  muted,
  onToggleMuted,
  onOpenDecorate,
  onOpenShop,
  onOpenQuests,
  onOpenJourney,
  onOpenAction,
}: Props) {
  const { couple, bowl, partners, currentPartner, quests } = room;
  const stage = couple.petStage;
  const isEgg = stage === "egg";
  const petName = couple.petName?.trim() || (isEgg ? "Mystery Egg" : "Duckling");
  const viewerIsYou = currentPartner.slug === "you";
  const other = viewerIsYou ? partners.partner : partners.you;
  const otherFirst = other.name.split(/\s+/)[0] || other.name;
  const mineFed = viewerIsYou ? bowl.youFed : bowl.partnerFed;
  const otherFed = viewerIsYou ? bowl.partnerFed : bowl.youFed;
  const expPct =
    !isEgg && couple.expForNextLevel > 0
      ? Math.min(100, (couple.petExp / couple.expForNextLevel) * 100)
      : 0;
  const counts = computeQuestCounts(quests);

  const hats = room.roomItems
    .filter((i) => i.category === "hat" && i.isEquipped && i.unlocked)
    .map((i) => ({ item: i, kind: hatKindFromAsset(i.assetPath) }))
    .filter((h) => h.kind !== null)
    .sort((a, b) => (a.kind === "scarf" ? -1 : 0) - (b.kind === "scarf" ? -1 : 0));

  return (
    <div className="flex flex-col gap-3.5 px-3 pt-3 pb-6">
      {/* Hero Duck Preview */}
      <section className="flex flex-col items-center rounded-[16px] border-2 border-ink bg-cream px-4 pt-3 pb-3.5 text-center shadow-[0_3px_0_var(--color-ink)]">
        <div
          className={`relative aspect-square w-28 rounded-full ${
            couple.isRadiant && !isEgg
              ? "bg-[radial-gradient(circle,#FFF3B8_0%,#F7E396_48%,transparent_72%)]"
              : "bg-[radial-gradient(circle,#EDF5E8_0%,#DCE8D8_58%,transparent_74%)]"
          }`}
        >
          <img
            src={duckSprite(stage, isEgg ? "idle" : "happy")}
            alt={STAGE_FULL_NAME[stage]}
            draggable={false}
            className={`pixelated absolute inset-0 h-full w-full ${
              couple.isRadiant && !isEgg ? "animate-[mw-glow_2.4s_ease-in-out_infinite]" : ""
            }`}
          />
          {!isEgg
            ? hats.map(({ item, kind }) => {
                const style = kind ? hatStyle(stage, "happy", kind) : null;
                if (!style) return null;
                return (
                  <img
                    key={item.id}
                    src={item.assetPath}
                    alt=""
                    draggable={false}
                    className="pixelated absolute aspect-square"
                    style={style}
                  />
                );
              })
            : null}
        </div>

        <h3 className="mt-1.5 flex items-center gap-1.5 font-pixel text-[16px] text-ink">
          <span>{isEgg ? "🥚" : couple.isRadiant ? "👑" : "🐥"}</span>
          <span>{petName}</span>
        </h3>
        <div className="mt-1 flex flex-wrap items-center justify-center gap-1.5">
          <span className="rounded-md border-[1.5px] border-ink bg-sage px-2 py-0.5 text-[10.5px] font-black text-ink">
            Lv. {couple.petLevel} · {STAGE_FULL_NAME[stage]}
          </span>
          {couple.isRadiant && !isEgg ? (
            <span className="rounded-md border-[1.5px] border-ink bg-butter px-2 py-0.5 text-[10.5px] font-black text-ink">
              ✦ Radiant
            </span>
          ) : null}
        </div>
      </section>

      {/* EXP & Evolution Progress */}
      <section className="rounded-[14px] border-2 border-ink bg-[#FFFDF5] p-3 shadow-[0_2px_0_var(--color-ink)]">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[12px] font-extrabold text-ink">Experience</span>
          <span className="font-pixel text-[11px] tabular-nums text-ink" data-pet-sheet-exp="true">
            {isEgg ? "Warm to hatch" : `${couple.petExp} / ${couple.expForNextLevel} EXP`}
          </span>
        </div>
        <div
          className="relative mt-2 h-[14px] overflow-hidden rounded-[7px] border-[1.5px] border-ink bg-[#E8EEDB]"
          role="progressbar"
          aria-label="Pet EXP"
          aria-valuemin={0}
          aria-valuemax={couple.expForNextLevel}
          aria-valuenow={isEgg ? 0 : couple.petExp}
        >
          <div
            className="h-full bg-[linear-gradient(90deg,#8BB985,#F4C95D)] transition-[width] duration-500 ease-[cubic-bezier(.22,1,.36,1)]"
            style={{ width: `${expPct}%` }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[repeating-linear-gradient(90deg,transparent_0_11px,rgba(74,63,53,.14)_11px_12px)]"
          />
        </div>
        <p className="mt-1.5 text-[11px] font-bold text-ink/65">
          {nextEvolutionTarget(stage, couple.petLevel, couple.isRadiant)}
        </p>
      </section>

      {/* Today's Care & Feeding Status */}
      <section className="rounded-[14px] border-2 border-ink bg-[#FFFDF5] p-3 shadow-[0_2px_0_var(--color-ink)]">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[12px] font-extrabold text-ink">Today&apos;s Care</p>
            <p className="mt-0.5 text-[11.5px] font-bold text-[#6B5D4F]" data-pet-sheet-care="true">
              You: {mineFed ? "Fed 🌾" : "Hungry ○"}
              <span className="mx-1.5 text-ink/30" aria-hidden="true">|</span>
              {otherFirst}: {otherFed ? "Fed 🌾" : "Waiting ○"}
            </p>
          </div>
          {!mineFed && !isEgg ? (
            <PixelButton
              tone="butter"
              className="shrink-0 px-3 py-1.5 text-[11px]"
              onClick={() => onOpenAction("checkin")}
            >
              Feed Bowl 🌾
            </PixelButton>
          ) : null}
        </div>
      </section>

      {/* Stats Strip */}
      <section className="grid grid-cols-3 gap-2">
        <div className="flex flex-col items-center justify-center rounded-[12px] border-2 border-ink bg-butter px-2 py-2 text-center shadow-[0_2px_0_var(--color-ink)]">
          <span className="font-pixel text-[13px] leading-tight text-ink">🔥 {couple.currentStreak}d</span>
          <span className="mt-0.5 text-[9.5px] font-extrabold text-ink/65">
            Streak{couple.freezeTokens > 0 ? ` · 🧣${couple.freezeTokens}` : ""}
          </span>
        </div>
        <button
          type="button"
          onClick={onOpenShop}
          className="flex flex-col items-center justify-center rounded-[12px] border-2 border-ink bg-[#FFFDF5] px-2 py-2 text-center shadow-[0_2px_0_var(--color-ink)] transition active:translate-y-[2px] active:shadow-none hover:bg-[#FFF5D6]"
        >
          <span className="font-pixel text-[13px] leading-tight text-ink">
            <span className="text-[#C99A1E]">★</span> {couple.starsBalance}
          </span>
          <span className="mt-0.5 text-[9.5px] font-extrabold text-ink/65">Open Shop</span>
        </button>
        <button
          type="button"
          onClick={onOpenQuests}
          className="flex flex-col items-center justify-center rounded-[12px] border-2 border-ink bg-sage-mist px-2 py-2 text-center shadow-[0_2px_0_var(--color-ink)] transition active:translate-y-[2px] active:shadow-none hover:bg-sage"
        >
          <span className="font-pixel text-[13px] leading-tight text-ink">
            📋 {counts.dailyDone}/{counts.dailyTotal}
          </span>
          <span className="mt-0.5 text-[9.5px] font-extrabold text-ink/65">Quests</span>
        </button>
      </section>

      {/* Quick House Controls */}
      <section className="flex flex-col gap-2">
        <PixelButton
          tone="butter"
          className="flex w-full items-center justify-center gap-2 py-2.5 text-[12.5px]"
          onClick={onOpenDecorate}
        >
          <span aria-hidden="true">🪄</span>
          <span>Decorate Home</span>
        </PixelButton>

        <div className="grid grid-cols-2 gap-2">
          <PixelButton
            role="switch"
            aria-checked={!muted}
            aria-label="Sound effects"
            tone={muted ? "cream" : "sage"}
            className="flex items-center justify-center gap-1.5 py-2 text-[12px]"
            onClick={onToggleMuted}
            data-pet-sheet-sound="true"
          >
            <PixelSpeaker muted={muted} />
            <span>{muted ? "Sound: Off" : "Sound: On"}</span>
          </PixelButton>
          <PixelButton
            tone="cream"
            className="flex items-center justify-center gap-1.5 py-2 text-[12px]"
            onClick={onOpenJourney}
          >
            <span aria-hidden="true">🗺️</span>
            <span>Journey &amp; Settings</span>
          </PixelButton>
        </div>
      </section>
    </div>
  );
}
