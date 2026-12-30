"use client";

import { useState } from "react";
import type { PetDTO, RoomStateResponse } from "@/lib/api-types";
import type { PetStage } from "@/lib/game/progression";
import { CYCLE_RESET_HOUR } from "@/lib/game/streak";
import {
  COMPANION_GROWN_FULL_BOWLS,
  SPECIES_CATALOG,
  TREAT_META,
  type PetTemperament,
} from "@/lib/pets";
import { ROOMS, WINGS } from "@/lib/room-slots";
import type { ActionKind } from "./ActionModals";
import { apiRequest, errorMessage } from "./api-client";
import { computeQuestCounts, nextEvolutionTarget } from "./diegetic-helpers";
import { treatSpritePath } from "./PantryFeastSheet";
import { duckCoatFilter } from "./PetActorView";
import { PetPortrait } from "./PetPortrait";
import { ErrorNote, PixelButton, PixelSpeaker, inputClass } from "./pixel-ui";
import { playTap } from "./sound-fx";
import { STAGE_FULL_NAME, petSpritePath } from "./sprite-layout";

interface Props {
  room: RoomStateResponse;
  selectedPetId?: string | null;
  onSelectPet?: (petId: string) => void;
  muted: boolean;
  onToggleMuted: () => void;
  onOpenDecorate: () => void;
  onOpenShop: () => void;
  onOpenQuests: () => void;
  onOpenJourney: () => void;
  onOpenPantry?: () => void;
  onOpenAdoption?: () => void;
  onOpenGifts?: () => void;
  onOpenAction: (kind: ActionKind) => void;
  onStateUpdate?: (state: RoomStateResponse) => void;
  onAuthError?: (e: unknown) => boolean;
}

const TEMPERAMENT_BADGE: Readonly<Record<PetTemperament, { icon: string; label: string }>> = {
  bold: { icon: "✨", label: "Bold" },
  shy: { icon: "🌷", label: "Shy" },
  sleepy: { icon: "💤", label: "Sleepy" },
};

function formatLabel(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, " ");
}

function petDisplayName(pet: PetDTO): string {
  const trimmed = pet.name?.trim();
  if (trimmed) return trimmed;
  if (pet.species === "duck" && pet.stage === "egg") return "Mystery Egg";
  return SPECIES_CATALOG[pet.species].label;
}

function stageBadgeText(pet: PetDTO): string {
  if (pet.species === "duck") {
    const duckStage = (pet.stage === "baby" || pet.stage === "grown" ? "duckling" : pet.stage) as PetStage;
    return `Lv. ${pet.level} · ${STAGE_FULL_NAME[duckStage]}`;
  }
  return `${pet.stage === "grown" ? "Grown" : "Baby"} ${SPECIES_CATALOG[pet.species].label}`;
}

function partnerNameBySlug(room: RoomStateResponse, slug: "you" | "partner"): string {
  return slug === "you" ? room.partners.you.name : room.partners.partner.name;
}

function formatNextResetLabel(timezone: string): string {
  const hour12 = CYCLE_RESET_HOUR % 12 || 12;
  const period = CYCLE_RESET_HOUR < 12 ? "AM" : "PM";
  try {
    // Validate timezone string cleanly before displaying.
    Intl.DateTimeFormat("en-US", { timeZone: timezone }).format(new Date(0));
    return `Resets daily at ${hour12}:00 ${period}`;
  } catch {
    return `Resets daily at ${hour12}:00 ${period}`;
  }
}

export function PetStatusSheet({
  room,
  selectedPetId,
  onSelectPet,
  muted,
  onToggleMuted,
  onOpenDecorate,
  onOpenShop,
  onOpenQuests,
  onOpenJourney,
  onOpenPantry,
  onOpenAdoption,
  onOpenGifts,
  onOpenAction,
  onStateUpdate,
  onAuthError,
}: Props) {
  const { house, couple, bowl, partners, currentPartner, quests } = room;
  const [localPetId, setLocalPetId] = useState<string | null>(selectedPetId ?? null);
  const effectiveSelectedId = onSelectPet ? (selectedPetId ?? localPetId) : (localPetId ?? selectedPetId);
  const selectedPet =
    room.pets.find((p) => p.id === effectiveSelectedId) ??
    room.pets.find((p) => p.isStarter) ??
    room.pets[0]!;

  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [savingName, setSavingName] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);

  const selectPet = (petId: string) => {
    playTap();
    setLocalPetId(petId);
    setEditingName(false);
    setRenameError(null);
    onSelectPet?.(petId);
  };

  const startRename = () => {
    playTap();
    setNameDraft(selectedPet.name ?? "");
    setRenameError(null);
    setEditingName(true);
  };

  const saveRename = async () => {
    const trimmed = nameDraft.trim();
    setSavingName(true);
    setRenameError(null);
    try {
      const res = await apiRequest<{ state: RoomStateResponse }>("/api/settings", "PATCH", {
        petId: selectedPet.id,
        petName: trimmed || null,
      });
      onStateUpdate?.(res.state);
      setEditingName(false);
    } catch (e) {
      if (!onAuthError?.(e)) setRenameError(errorMessage(e));
    } finally {
      setSavingName(false);
    }
  };

  const isStarter = selectedPet.isStarter || selectedPet.species === "duck";
  const isEgg = selectedPet.species === "duck" && selectedPet.stage === "egg";
  const displayName = petDisplayName(selectedPet);
  const speciesDef = SPECIES_CATALOG[selectedPet.species];
  const tempBadge = TEMPERAMENT_BADGE[selectedPet.temperament];
  const roomMeta = ROOMS[selectedPet.room];
  const wingMeta = WINGS[roomMeta.wing];

  const viewerIsYou = currentPartner.slug === "you";
  const other = viewerIsYou ? partners.partner : partners.you;
  const otherFirst = other.name.split(/\s+/)[0] || other.name;
  const bowlMeta = bowl as typeof bowl & {
    activeCycle?: string;
    lastCompletedCycle?: string | null;
  };
  const mineFed = viewerIsYou ? bowl.youFed : bowl.partnerFed;
  const otherFed = viewerIsYou ? bowl.partnerFed : bowl.youFed;
  const partnerWaitingOnYou = !mineFed && otherFed;
  const cycleCompleted =
    Boolean(bowlMeta.activeCycle) && bowlMeta.lastCompletedCycle === bowlMeta.activeCycle;
  const resetHint = formatNextResetLabel(currentPartner.timezone);
  const counts = computeQuestCounts(quests);

  // Duck EXP vs companion full-bowl growth
  const duckStage = (
    selectedPet.stage === "baby" || selectedPet.stage === "grown" ? "duckling" : selectedPet.stage
  ) as PetStage;
  const duckExpPct =
    !isEgg && selectedPet.expForNextLevel > 0
      ? Math.min(100, (selectedPet.exp / selectedPet.expForNextLevel) * 100)
      : 0;
  const companionBowls = selectedPet.fullBowlsWithPet;
  const companionPct = Math.min(100, (companionBowls / COMPANION_GROWN_FULL_BOWLS) * 100);

  // Resolve equipped wearables specifically for this pet
  const wearKeys = [selectedPet.equippedNeckKey, selectedPet.equippedHeadKey].filter(
    (k): k is string => Boolean(k),
  );
  const wearables = wearKeys
    .map((itemKey) => room.roomItems.find((i) => i.itemKey === itemKey && i.unlocked && i.category === "hat"))
    .filter((i): i is NonNullable<typeof i> => Boolean(i))
    .map((item) => ({ id: item.id, assetPath: item.assetPath }));

  // Adoption certificate line
  const pickedByName = selectedPet.pickedBySlug ? partnerNameBySlug(room, selectedPet.pickedBySlug) : null;
  const namedByName = selectedPet.namedBySlug ? partnerNameBySlug(room, selectedPet.namedBySlug) : null;
  const certificateLine = pickedByName && namedByName
    ? `Picked by ${pickedByName} · Named by ${namedByName}`
    : pickedByName
      ? `Picked by ${pickedByName}`
      : namedByName
        ? `${isStarter ? "Starter companion · " : ""}Named by ${namedByName}`
        : isStarter
          ? "Original homestead starter companion"
          : null;

  // Badges for quick house actions
  const hasBasketReady = Boolean(house.pendingAdoption || room.availableAdoptionCount > 0);
  const basketNeedsReveal = Boolean(house.pendingAdoption?.canReveal);
  const savedTreatsForMe = room.pantryTreats.filter((t) => t.savedForSlug === currentPartner.slug).length;
  const feastWaitingForMe = Boolean(
    house.feastTray && !house.feastTray.completedAt && house.feastTray.placedBySlug !== currentPartner.slug,
  );
  const unfoundGiftsForMe = room.hiddenGifts.filter((g) => g.isForViewer && !g.foundAt).length;

  return (
    <div className="flex flex-col gap-3 px-3 pt-3 pb-6">
      {/* Top horizontal Pet Roster Strip */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 mw-scroll-none">
        {room.pets.map((pet) => {
          const active = pet.id === selectedPet.id;
          const label = petDisplayName(pet);
          return (
            <button
              key={pet.id}
              type="button"
              aria-pressed={active}
              onClick={() => selectPet(pet.id)}
              className={`flex shrink-0 items-center gap-1.5 rounded-[12px] border-2 border-ink px-2 py-1.5 text-left transition active:translate-y-[2px] active:shadow-none ${
                active
                  ? "bg-butter shadow-[0_2px_0_var(--color-ink)]"
                  : "bg-[#FFFDF5] shadow-[0_2px_0_var(--color-ink)] hover:bg-[#FFF5D6]"
              }`}
            >
              <img
                src={petSpritePath(pet.species, pet.coat, pet.stage, "idle")}
                alt={label}
                draggable={false}
                className="pixelated h-8 w-8 shrink-0 rounded-[7px] bg-sage-mist"
                style={{ filter: duckCoatFilter(pet.species, pet.coat) }}
              />
              <div className="min-w-0">
                <p className="max-w-[70px] truncate text-[10.5px] leading-tight font-extrabold text-ink">
                  {label}
                </p>
                <p className="text-[9px] font-bold text-ink/55">{ROOMS[pet.room].shortLabel}</p>
              </div>
            </button>
          );
        })}

        {hasBasketReady && onOpenAdoption ? (
          <button
            type="button"
            onClick={() => {
              playTap();
              onOpenAdoption();
            }}
            className="flex shrink-0 items-center gap-1.5 rounded-[12px] border-2 border-dashed border-ink bg-sage-mist px-2.5 py-2 text-[11px] font-extrabold text-ink shadow-[0_2px_0_var(--color-ink)] transition active:translate-y-[2px] active:shadow-none hover:bg-sage"
            data-pet-roster-adopt="true"
          >
            <span aria-hidden="true">{basketNeedsReveal ? "🧺" : "＋"}</span>
            <span>{basketNeedsReveal ? "Open Basket" : "Adopt"}</span>
          </button>
        ) : null}
      </div>

      {/* Hero Pet Preview with generous top padding & ZERO hat clipping */}
      <section className="flex flex-col items-center overflow-visible rounded-[16px] border-2 border-ink bg-cream px-4 pt-8 pb-3.5 text-center shadow-[0_3px_0_var(--color-ink)]">
        <PetPortrait
          pet={selectedPet}
          pose="idle"
          wearables={wearables}
          alt={displayName}
          aura={selectedPet.isRadiant ? "radiant" : "soft"}
          className="mt-4 mb-1 w-28"
        />

        {/* Name + inline rename */}
        {editingName ? (
          <div className="mt-2 w-full max-w-[260px]">
            <div className="flex items-center gap-1.5">
              <input
                className={`${inputClass} py-1.5 text-center text-[13px]`}
                value={nameDraft}
                maxLength={24}
                placeholder={speciesDef.label}
                autoFocus
                aria-label="Pet name"
                onChange={(e) => setNameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !savingName) void saveRename();
                  if (e.key === "Escape") setEditingName(false);
                }}
              />
              <PixelButton
                tone="sage"
                className="shrink-0 px-2.5 py-1.5 text-[11px]"
                disabled={savingName}
                onClick={() => void saveRename()}
              >
                {savingName ? "…" : "Save"}
              </PixelButton>
              <button
                type="button"
                aria-label="Cancel rename"
                onClick={() => setEditingName(false)}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border-[1.5px] border-ink bg-[#FFFDF5] text-xs font-black"
              >
                ✕
              </button>
            </div>
            <ErrorNote message={renameError} />
          </div>
        ) : (
          <h3 className="mt-1.5 flex items-center justify-center gap-1.5 font-pixel text-[16px] text-ink">
            <span>{isEgg ? "🥚" : selectedPet.isRadiant ? "👑" : "💛"}</span>
            <span>{displayName}</span>
            {onStateUpdate ? (
              <button
                type="button"
                onClick={startRename}
                aria-label={`Rename ${displayName}`}
                className="ml-0.5 grid h-6 w-6 place-items-center rounded-md border border-ink/40 bg-[#FFFDF5] text-[11px] hover:bg-butter"
              >
                ✎
              </button>
            ) : null}
          </h3>
        )}

        {/* Badges: stage, radiant, coat, temperament, room */}
        <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1.5">
          <span className="rounded-md border-[1.5px] border-ink bg-sage px-2 py-0.5 text-[10px] font-black text-ink">
            {stageBadgeText(selectedPet)}
          </span>
          {selectedPet.isRadiant && !isEgg ? (
            <span className="rounded-md border-[1.5px] border-ink bg-butter px-2 py-0.5 text-[10px] font-black text-ink">
              ✦ Radiant
            </span>
          ) : null}
          <span className="rounded-md border-[1.5px] border-ink bg-[#FFFDF5] px-2 py-0.5 text-[10px] font-bold text-ink">
            {formatLabel(selectedPet.coat)}
          </span>
          <span className="rounded-md border-[1.5px] border-ink bg-[#FFFDF5] px-2 py-0.5 text-[10px] font-bold text-ink">
            {tempBadge.icon} {tempBadge.label}
          </span>
        </div>

        {/* Job & location */}
        <p className="mt-2 text-[11px] font-bold text-ink/80">
          {speciesDef.jobLabel.replace(/your partner's/i, "your housemate's")}
        </p>
        <p className="mt-0.5 text-[10.5px] font-semibold text-ink/60">
          {wingMeta.shortLabel} · {roomMeta.label}
        </p>

        {/* Favorite treat status */}
        <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-ink/50 bg-[#FFFDF5] px-2.5 py-0.5 text-[10.5px] font-bold text-ink">
          {selectedPet.favoriteTreatDiscovered ? (
            <>
              <img
                src={treatSpritePath(speciesDef.favoriteTreat)}
                alt=""
                draggable={false}
                className="pixelated h-4 w-4"
              />
              <span>Favorite: {TREAT_META[speciesDef.favoriteTreat].label}</span>
            </>
          ) : (
            <span>🍪 Favorite treat: ??? (try the Pantry!)</span>
          )}
        </div>

        {/* Adoption certificate line */}
        {certificateLine ? (
          <p className="mt-1.5 text-[10px] font-bold text-ink/55">{certificateLine}</p>
        ) : null}
      </section>

      {/* EXP (Starter Duck) OR Growth Bowls (Companion) */}
      <section className="rounded-[14px] border-2 border-ink bg-[#FFFDF5] p-3 shadow-[0_2px_0_var(--color-ink)]">
        {isStarter ? (
          <>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[12px] font-extrabold text-ink">Experience</span>
              <span className="font-pixel text-[11px] tabular-nums text-ink" data-pet-sheet-exp="true">
                {isEgg ? "Warm to hatch" : `${selectedPet.exp} / ${selectedPet.expForNextLevel} EXP`}
              </span>
            </div>
            <div
              className="relative mt-2 h-[14px] overflow-hidden rounded-[7px] border-[1.5px] border-ink bg-[#E8EEDB]"
              role="progressbar"
              aria-label="Pet EXP"
              aria-valuemin={0}
              aria-valuemax={selectedPet.expForNextLevel}
              aria-valuenow={isEgg ? 0 : selectedPet.exp}
            >
              <div
                className="h-full bg-[linear-gradient(90deg,#8BB985,#F4C95D)] transition-[width] duration-500 ease-[cubic-bezier(.22,1,.36,1)]"
                style={{ width: `${duckExpPct}%` }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-[repeating-linear-gradient(90deg,transparent_0_11px,rgba(74,63,53,.14)_11px_12px)]"
              />
            </div>
            <p className="mt-1.5 text-[11px] font-bold text-ink/65">
              {nextEvolutionTarget(duckStage, selectedPet.level, selectedPet.isRadiant)}
            </p>
          </>
        ) : (
          <>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[12px] font-extrabold text-ink">Growth Progress</span>
              <span className="font-pixel text-[11px] tabular-nums text-ink" data-pet-sheet-exp="true">
                {Math.min(companionBowls, COMPANION_GROWN_FULL_BOWLS)} / {COMPANION_GROWN_FULL_BOWLS} full bowls
              </span>
            </div>
            <div
              className="relative mt-2 h-[14px] overflow-hidden rounded-[7px] border-[1.5px] border-ink bg-[#E8EEDB]"
              role="progressbar"
              aria-label="Companion growth progress"
              aria-valuemin={0}
              aria-valuemax={COMPANION_GROWN_FULL_BOWLS}
              aria-valuenow={Math.min(companionBowls, COMPANION_GROWN_FULL_BOWLS)}
            >
              <div
                className="h-full bg-[linear-gradient(90deg,#8BB985,#F4C95D)] transition-[width] duration-500 ease-[cubic-bezier(.22,1,.36,1)]"
                style={{ width: `${companionPct}%` }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-[repeating-linear-gradient(90deg,transparent_0_11px,rgba(74,63,53,.14)_11px_12px)]"
              />
            </div>
            <p className="mt-1.5 text-[11px] font-bold text-ink/65">
              {selectedPet.stage === "grown"
                ? "All grown up! Cozy and living their best life."
                : `${Math.max(0, COMPANION_GROWN_FULL_BOWLS - companionBowls)} more full bowl${
                    COMPANION_GROWN_FULL_BOWLS - companionBowls === 1 ? "" : "s"
                  } together to grow up!`}
            </p>
          </>
        )}
      </section>

      {/* Today's Care & Feeding Status */}
      <section className="rounded-[14px] border-2 border-ink bg-[#FFFDF5] p-3 shadow-[0_2px_0_var(--color-ink)]">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <p className="text-[12px] font-extrabold text-ink">Today&apos;s Care</p>
              <p className="text-[10px] font-bold text-ink/50" data-pet-sheet-reset="true">
                {resetHint}
              </p>
            </div>
            <p className="mt-0.5 text-[11.5px] font-bold text-[#6B5D4F]" data-pet-sheet-care="true">
              You: {mineFed ? "Fed 🌾" : "Hungry ○"}
              <span className="mx-1.5 text-ink/30" aria-hidden="true">|</span>
              {otherFirst}: {otherFed ? "Fed 🌾" : "Waiting ○"}
            </p>
            {partnerWaitingOnYou ? (
              <p
                data-pet-sheet-your-turn="true"
                className="mt-1.5 inline-flex items-center rounded-lg border-[1.5px] border-ink bg-butter px-2 py-0.5 text-[10.5px] font-extrabold text-ink"
              >
                {otherFirst} filled their side! Your turn 🥣
              </p>
            ) : cycleCompleted ? (
              <p className="mt-1 text-[10.5px] font-bold text-sage-deep">
                Bowl filled together today!
              </p>
            ) : null}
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

      {/* Stats Strip (prominent Lifetime Full Bowls + Streak + Stars + Quests) */}
      <section className="grid grid-cols-2 gap-2">
        <div className="flex flex-col items-center justify-center rounded-[12px] border-2 border-ink bg-cream px-2 py-2 text-center shadow-[0_2px_0_var(--color-ink)]">
          <span className="font-pixel text-[13px] leading-tight text-ink">
            🥣 {house.lifetimeFullBowls}
          </span>
          <span className="mt-0.5 text-[9.5px] font-extrabold text-ink/65">
            Lifetime Full Bowls
          </span>
        </div>
        <div className="flex flex-col items-center justify-center rounded-[12px] border-2 border-ink bg-butter px-2 py-2 text-center shadow-[0_2px_0_var(--color-ink)]">
          <span className="font-pixel text-[13px] leading-tight text-ink">
            🔥 {couple.currentStreak}d
          </span>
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
          <span className="mt-0.5 text-[9.5px] font-extrabold text-ink/65">Wardrobe &amp; Shop</span>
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
        <div className="grid grid-cols-2 gap-2">
          {onOpenPantry ? (
            <PixelButton
              tone={savedTreatsForMe > 0 || feastWaitingForMe ? "butter" : "sage"}
              className="flex items-center justify-center gap-1.5 py-2 text-[11.5px]"
              onClick={onOpenPantry}
              data-pet-sheet-pantry="true"
            >
              <span aria-hidden="true">🍪</span>
              <span>
                Pantry &amp; Feast
                {room.pantryTreats.length > 0 ? ` (${room.pantryTreats.length})` : ""}
              </span>
            </PixelButton>
          ) : null}
          {onOpenGifts ? (
            <PixelButton
              tone={unfoundGiftsForMe > 0 ? "butter" : "cream"}
              className="flex items-center justify-center gap-1.5 py-2 text-[11.5px]"
              onClick={onOpenGifts}
              data-pet-sheet-gifts="true"
            >
              <span aria-hidden="true">🎁</span>
              <span>
                Hide a Gift{unfoundGiftsForMe > 0 ? ` (${unfoundGiftsForMe}!)` : ""}
              </span>
            </PixelButton>
          ) : null}
        </div>

        {onOpenAdoption ? (
          <PixelButton
            tone={hasBasketReady ? "butter" : "cream"}
            className="flex w-full items-center justify-center gap-2 py-2 text-[12px]"
            onClick={onOpenAdoption}
            data-pet-sheet-adoption="true"
          >
            <span aria-hidden="true">🧺</span>
            <span>
              {basketNeedsReveal
                ? "Lift the Blanket on Your Surprise!"
                : room.availableAdoptionCount > 0
                  ? `Adoption Basket Ready (${room.availableAdoptionCount})`
                  : house.pendingAdoption
                    ? "Adoption Basket Sealed"
                    : "Adoption Basket"}
            </span>
          </PixelButton>
        ) : null}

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
