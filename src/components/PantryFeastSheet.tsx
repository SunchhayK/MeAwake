"use client";

import { useState } from "react";
import type { MutationResponse, PantryTreatDTO, RoomStateResponse } from "@/lib/api-types";
import {
  SPECIES_CATALOG,
  TREAT_META,
  feastRecipeForPair,
  type TreatType,
} from "@/lib/pets";
import { apiRequest, errorMessage } from "./api-client";
import { ConfettiBurst, ErrorNote, FieldLabel, PixelButton, inputClass } from "./pixel-ui";
import { playEat, playFeastFanfare, playLevelUp, playTap } from "./sound-fx";
import { petSpritePath } from "./sprite-layout";

const FEAST_BASE_EXP = 35;
const FEAST_BASE_STARS = 15;

export function treatSpritePath(treatType: TreatType): string {
  switch (treatType) {
    case "warm_treat":
      return "/assets/props/treat-cookie.png";
    case "sweet_berry":
      return "/assets/props/treat-berry.png";
    case "cake_slice":
      return "/assets/props/treat-cake.png";
    case "warm_milk":
      return "/assets/props/treat-milk.png";
    case "dumpling":
      return "/assets/props/treat-dumpling.png";
    case "biscuit":
      return "/assets/props/treat-biscuit.png";
    case "kibble":
    default:
      return "/assets/props/bowl-full.png";
  }
}

function otherPartnerName(room: RoomStateResponse): string {
  return room.currentPartner.slug === "you" ? room.partners.partner.name : room.partners.you.name;
}

interface TreatGroup {
  treatType: TreatType;
  items: PantryTreatDTO[];
  savedForOtherCount: number;
  /** Prefer an unsaved treat when consuming from the group. */
  preferred: PantryTreatDTO;
}

export function PantryFeastSheet({
  room,
  selectedPetId,
  onMutation,
  onAuthError,
  onClose,
  onArmTreat,
}: {
  room: RoomStateResponse;
  selectedPetId?: string | null;
  onMutation: (res: MutationResponse) => void;
  onAuthError: (e: unknown) => boolean;
  onClose: () => void;
  onArmTreat?: (treatId: string) => void;
}) {
  const viewerSlug = room.currentPartner.slug;
  const otherSlug = viewerSlug === "you" ? "partner" : "you";
  const otherFirst = otherPartnerName(room).split(/\s+/)[0] || "Housemate";

  const hatchedPets = room.pets.filter((p) => p.stage !== "egg");
  const [targetPetId, setTargetPetId] = useState<string>(
    () => selectedPetId ?? hatchedPets[0]?.id ?? "",
  );
  const activePet =
    hatchedPets.find((p) => p.id === targetPetId) ??
    hatchedPets[0] ??
    null;

  const [savingTreatId, setSavingTreatId] = useState<string | null>(null);
  const [saveNote, setSaveNote] = useState("");
  const [feastPickId, setFeastPickId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [feastBurstKey, setFeastBurstKey] = useState(0);

  const tray = room.house.feastTray;
  const trayCompleted = Boolean(tray?.completedAt);
  const trayOpen = Boolean(tray && !tray.completedAt);
  const trayWaitingForOther = Boolean(
    trayOpen &&
      tray &&
      tray.placedBySlug === viewerSlug &&
      room.partners.partner.joined,
  );
  const trayWaitingForYou = Boolean(trayOpen && !trayWaitingForOther);

  const isSavedForOther = (treat: PantryTreatDTO) =>
    Boolean(treat.savedForSlug && treat.savedForSlug !== viewerSlug);

  const savedForYou = room.pantryTreats.filter((t) => t.savedForSlug === viewerSlug);
  const allTreats = room.pantryTreats;

  // Group pantry treats by type while keeping unsaved ones at hand first
  const groupedMap = new Map<TreatType, PantryTreatDTO[]>();
  for (const treat of allTreats) {
    const list = groupedMap.get(treat.treatType) ?? [];
    list.push(treat);
    groupedMap.set(treat.treatType, list);
  }
  const groups: TreatGroup[] = Array.from(groupedMap.entries()).map(([treatType, items]) => {
    const preferred =
      items.find((i) => i.savedForSlug !== otherSlug) ??
      items[0]!;
    return {
      treatType,
      items,
      savedForOtherCount: items.filter((i) => i.savedForSlug === otherSlug).length,
      preferred,
    };
  });

  const usableGroups = groups.filter((g) => !isSavedForOther(g.preferred));
  const selectedFeastTreat =
    allTreats.find((t) => t.id === feastPickId && !isSavedForOther(t)) ??
    usableGroups[0]?.preferred ??
    null;

  const previewRecipe =
    trayWaitingForYou && tray && selectedFeastTreat
      ? feastRecipeForPair(tray.treatA, selectedFeastTreat.treatType)
      : null;

  const completedRecipe =
    trayCompleted && tray && tray.treatB
      ? feastRecipeForPair(tray.treatA, tray.treatB)
      : null;

  const runAction = async (
    key: string,
    body: Record<string, unknown>,
    onSuccess?: (res: MutationResponse) => void,
  ) => {
    setBusy(key);
    setError(null);
    setBanner(null);
    try {
      const res = await apiRequest<MutationResponse>("/api/pets/treat", "POST", body);
      onSuccess?.(res);
      if (res.feedback.message) setBanner(res.feedback.message);
      onMutation(res);
    } catch (e) {
      if (!onAuthError(e)) setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const handleFeed = (treat: PantryTreatDTO) => {
    if (!activePet) return;
    void runAction(
      `feed:${treat.id}`,
      { action: "feed", petId: activePet.id, treatId: treat.id },
      (res) => {
        if (res.feedback.favoriteDiscovered) {
          playLevelUp();
        } else {
          playEat();
        }
      },
    );
  };

  const handleSave = (treatId: string) => {
    void runAction(
      `save:${treatId}`,
      { action: "save", treatId, note: saveNote.trim() || null },
      () => {
        playTap();
        setSavingTreatId(null);
        setSaveNote("");
      },
    );
  };

  const handleFeast = (treatId: string) => {
    void runAction(
      `feast:${treatId}`,
      { action: "feast", treatId },
      () => {
        if (trayWaitingForYou) {
          playFeastFanfare();
          setFeastBurstKey((k) => k + 1);
        } else {
          playTap();
        }
        setFeastPickId(null);
      },
    );
  };

  const activePetName = activePet
    ? activePet.name?.trim() || SPECIES_CATALOG[activePet.species].label
    : "Pet";

  return (
    <div className="relative flex flex-col gap-3.5 px-3 pt-3 pb-6">
      {feastBurstKey > 0 ? <ConfettiBurst key={feastBurstKey} count={24} originY="22%" /> : null}

      {banner ? (
        <p
          role="status"
          className="rounded-[12px] border-[1.5px] border-ink bg-butter px-3 py-2 text-[11.5px] font-extrabold text-ink shadow-[0_2px_0_var(--color-ink)]"
        >
          {banner}
        </p>
      ) : null}
      <ErrorNote message={error} />

      {/* Section 1: Co-op Feast Tray */}
      <section className="rounded-[16px] border-2 border-ink bg-cream p-3 shadow-[0_3px_0_var(--color-ink)]">
        <div className="flex items-center gap-3">
          <img
            src="/assets/props/feast-tray.png"
            alt="Co-op Feast Tray"
            draggable={false}
            className="pixelated h-14 w-14 shrink-0"
          />
          <div className="min-w-0 flex-1">
            <h3 className="font-pixel text-[13px] text-ink">Co-op Feast Tray</h3>
            <p className="mt-0.5 text-[11px] font-semibold text-ink/70">
              {trayCompleted && tray
                ? `Today's feast: ${tray.completedRecipeName ?? completedRecipe?.name ?? "Picnic Feast"}!`
                : trayWaitingForOther && tray
                  ? `Waiting for ${otherFirst} to pair a treat with your ${TREAT_META[tray.treatA].label}.`
                  : trayWaitingForYou && tray
                    ? `${otherFirst} set ${TREAT_META[tray.treatA].label}! Add Treat #2 to trigger a bonus feast.`
                    : "Pair two pantry treats together for a named picnic recipe & bonus Stars."}
            </p>
          </div>
        </div>

        {/* Completed feast state */}
        {trayCompleted && tray ? (
          <div className="mt-2.5 flex flex-col gap-2 rounded-[12px] border-[1.5px] border-ink bg-butter p-2.5">
            <div className="flex items-center justify-center gap-2">
              <img
                src={treatSpritePath(tray.treatA)}
                alt={TREAT_META[tray.treatA].label}
                draggable={false}
                className="pixelated h-9 w-9"
              />
              <span className="font-pixel text-[13px] text-ink">+</span>
              {tray.treatB ? (
                <img
                  src={treatSpritePath(tray.treatB)}
                  alt={TREAT_META[tray.treatB].label}
                  draggable={false}
                  className="pixelated h-9 w-9"
                />
              ) : null}
              <span className="font-pixel text-[13px] text-ink">=</span>
              <span className="text-[18px]" aria-hidden="true">🎉</span>
            </div>
            <p className="text-center font-pixel text-[12.5px] text-ink">
              {tray.completedRecipeName ?? completedRecipe?.name}
            </p>
            {completedRecipe ? (
              <p className="text-center text-[11px] font-semibold text-ink/75">
                {completedRecipe.description}
              </p>
            ) : null}
            <PixelButton
              tone="sage"
              className="mx-auto px-4 py-1 text-[11px]"
              disabled={busy !== null}
              onClick={() =>
                void runAction("feast_dismiss", { action: "feast", dismiss: true }, () => playTap())
              }
            >
              {busy === "feast_dismiss" ? "…" : "Clear Banner"}
            </PixelButton>
          </div>
        ) : null}

        {/* Waiting for partner state */}
        {trayWaitingForOther && tray ? (
          <div className="mt-2.5 flex items-center gap-2.5 rounded-[12px] border-[1.5px] border-dashed border-ink/60 bg-sage-mist p-2.5">
            <img
              src={treatSpritePath(tray.treatA)}
              alt={TREAT_META[tray.treatA].label}
              draggable={false}
              className="pixelated h-10 w-10 shrink-0"
            />
            <div className="min-w-0 flex-1">
              <p className="text-[11.5px] font-extrabold text-ink">
                Treat #1: {TREAT_META[tray.treatA].label}
              </p>
              <p className="text-[10.5px] font-semibold text-ink/65">
                Waiting for {otherFirst} to drop Treat #2!
              </p>
            </div>
            <span className="rounded-md border-[1.5px] border-ink bg-cream px-2 py-0.5 text-[10px] font-black">
              ⏳ Pending
            </span>
          </div>
        ) : null}

        {/* Empty, completed, OR waiting for you: choose a treat to place */}
        {(!tray || trayCompleted || trayWaitingForYou) && allTreats.length > 0 ? (
          <div className="mt-2.5 flex flex-col gap-2">
            {trayCompleted ? (
              <p className="font-pixel text-[11px] tracking-wide text-ink/75 uppercase">
                Host Another Feast
              </p>
            ) : null}
            {trayWaitingForYou && tray ? (
              <div className="flex items-center gap-2 rounded-[10px] border-[1.5px] border-ink bg-sage-mist px-2.5 py-1.5">
                <img
                  src={treatSpritePath(tray.treatA)}
                  alt={TREAT_META[tray.treatA].label}
                  draggable={false}
                  className="pixelated h-8 w-8 shrink-0"
                />
                <p className="text-[11px] font-extrabold text-ink">
                  Paired with {otherFirst}&apos;s {TREAT_META[tray.treatA].label}
                </p>
              </div>
            ) : null}
            {usableGroups.length === 0 ? (
              <p className="rounded-[10px] border border-dashed border-ink/40 bg-sage-mist/60 px-3 py-2 text-center text-[11px] font-bold text-ink/65">
                Every treat on the shelf right now is saved for {otherFirst}.
              </p>
            ) : (
              <>
                <div className="flex gap-1.5 overflow-x-auto pb-1 mw-scroll-none">
                  {groups.map((group) => {
                    const savedForHousemate = isSavedForOther(group.preferred);
                    const active = !savedForHousemate && selectedFeastTreat?.treatType === group.treatType;
                    return (
                      <button
                        key={group.treatType}
                        type="button"
                        aria-pressed={active}
                        disabled={savedForHousemate}
                        title={savedForHousemate ? `Saved for ${otherFirst}` : undefined}
                        onClick={() => {
                          if (savedForHousemate) return;
                          playTap();
                          setFeastPickId(group.preferred.id);
                        }}
                        className={`flex shrink-0 items-center gap-1.5 rounded-[10px] border-[1.5px] border-ink px-2 py-1.5 text-left transition ${
                          savedForHousemate
                            ? "cursor-not-allowed bg-cream/60 opacity-55"
                            : active
                              ? "bg-butter shadow-[0_2px_0_var(--color-ink)]"
                              : "bg-[#FFFDF5] hover:bg-[#FFF5D6]"
                        }`}
                      >
                        <img
                          src={treatSpritePath(group.treatType)}
                          alt=""
                          draggable={false}
                          className="pixelated h-7 w-7"
                        />
                        <div>
                          <p className="text-[10.5px] leading-tight font-extrabold text-ink">
                            {TREAT_META[group.treatType].label}
                          </p>
                          <p className="text-[9.5px] font-bold text-ink/55">
                            {savedForHousemate ? `For ${otherFirst}` : `×${group.items.length}`}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
                {previewRecipe ? (
                  <p className="rounded-[8px] border border-ink/30 bg-butter/60 px-2.5 py-1 text-[10.5px] font-bold text-ink">
                    Recipe preview: <span className="font-extrabold">{previewRecipe.name}</span> (+{FEAST_BASE_EXP + previewRecipe.expBonus} EXP, +{FEAST_BASE_STARS + previewRecipe.starsBonus}★)
                  </p>
                ) : null}
                {selectedFeastTreat ? (
                  <PixelButton
                    tone={trayWaitingForYou ? "sage" : "butter"}
                    className="w-full py-2 text-[12px]"
                    disabled={busy !== null}
                    onClick={() => void handleFeast(selectedFeastTreat.id)}
                  >
                    {busy === `feast:${selectedFeastTreat.id}`
                      ? "Setting tray…"
                      : trayWaitingForYou
                        ? `Pair ${TREAT_META[selectedFeastTreat.treatType].label} & Feast! 🎉`
                        : trayCompleted
                          ? `Host Feast with ${TREAT_META[selectedFeastTreat.treatType].label}`
                          : `Set ${TREAT_META[selectedFeastTreat.treatType].label} on Tray`}
                  </PixelButton>
                ) : null}
              </>
            )}
          </div>
        ) : !tray || trayCompleted || trayWaitingForYou ? (
          <p className="mt-2 rounded-[10px] border border-dashed border-ink/40 bg-sage-mist/60 px-3 py-2 text-center text-[11px] font-bold text-ink/65">
            Drop a photo, answer a prompt, or fill a bowl to stock your pantry!
          </p>
        ) : null}
      </section>

      {/* Section 2: Saved For You */}
      {savedForYou.length > 0 ? (
        <section className="rounded-[16px] border-2 border-ink bg-butter p-3 shadow-[0_3px_0_var(--color-ink)]">
          <h3 className="mb-2 flex items-center gap-1.5 font-pixel text-[12.5px] text-ink">
            <span aria-hidden="true">💝</span> Saved For You
          </h3>
          <ul className="flex flex-col gap-2">
            {savedForYou.map((treat) => (
              <li
                key={treat.id}
                className="flex items-center gap-2.5 rounded-[12px] border-[1.5px] border-ink bg-[#FFFDF5] p-2"
              >
                <img
                  src={treatSpritePath(treat.treatType)}
                  alt={TREAT_META[treat.treatType].label}
                  draggable={false}
                  className="pixelated h-10 w-10 shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[12px] font-extrabold text-ink">
                    {TREAT_META[treat.treatType].label}
                  </p>
                  {treat.note ? (
                    <p className="text-[11px] font-semibold text-ink/75">
                      &ldquo;{treat.note}&rdquo; — {otherFirst}
                    </p>
                  ) : (
                    <p className="text-[10.5px] font-bold text-ink/60">
                      Set aside by {otherFirst}
                    </p>
                  )}
                </div>
                {activePet ? (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <PixelButton
                      tone="sage"
                      className="px-2.5 py-1.5 text-[10.5px]"
                      disabled={busy !== null}
                      onClick={() => void handleFeed(treat)}
                    >
                      {busy === `feed:${treat.id}` ? "…" : `Feed to ${activePetName}`}
                    </PixelButton>
                    {onArmTreat ? (
                      <PixelButton
                        tone="butter"
                        className="px-2 py-1.5 text-[10.5px]"
                        disabled={busy !== null}
                        onClick={() => {
                          playTap();
                          onArmTreat(treat.id);
                        }}
                      >
                        Toss 🎯
                      </PixelButton>
                    ) : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* Section 3: Pantry Shelf & Hand-Feed */}
      <section className="rounded-[16px] border-2 border-ink bg-[#FFFDF5] p-3 shadow-[0_3px_0_var(--color-ink)]">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="font-pixel text-[12.5px] text-ink">Pantry Shelf</h3>
          <span className="rounded-md border-[1.5px] border-ink bg-sage-mist px-2 py-0.5 text-[10px] font-black">
            {allTreats.length} treat{allTreats.length === 1 ? "" : "s"}
          </span>
        </div>

        {/* Pet picker row */}
        {hatchedPets.length > 0 ? (
          <div className="mb-3">
            <p className="mb-1.5 text-[10.5px] font-extrabold tracking-wide text-ink/60 uppercase">
              Who gets a bite?
            </p>
            <div className="flex gap-1.5 overflow-x-auto pb-1 mw-scroll-none">
              {hatchedPets.map((pet) => {
                const def = SPECIES_CATALOG[pet.species];
                const label = pet.name?.trim() || def.label;
                const active = activePet?.id === pet.id;
                const favLabel = pet.favoriteTreatDiscovered
                  ? `★ ${TREAT_META[def.favoriteTreat].label}`
                  : "??? Favorite";
                return (
                  <button
                    key={pet.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      playTap();
                      setTargetPetId(pet.id);
                    }}
                    className={`flex shrink-0 items-center gap-1.5 rounded-[11px] border-[1.5px] border-ink px-2 py-1.5 text-left transition ${
                      active
                        ? "bg-butter shadow-[0_2px_0_var(--color-ink)]"
                        : "bg-cream hover:bg-[#FFF5D6]"
                    }`}
                  >
                    <img
                      src={petSpritePath(pet.species, pet.coat, pet.stage, "idle")}
                      alt={label}
                      draggable={false}
                      className="pixelated h-9 w-9 shrink-0 rounded-[7px] bg-sage-mist"
                    />
                    <div className="min-w-0">
                      <p className="max-w-[78px] truncate text-[11px] font-extrabold text-ink">
                        {label}
                      </p>
                      <p
                        className={`text-[9.5px] font-bold ${
                          pet.favoriteTreatDiscovered ? "text-sage-deep" : "text-ink/55"
                        }`}
                      >
                        {favLabel}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <p className="mb-3 rounded-[10px] border border-dashed border-ink/40 bg-sage-mist/60 px-3 py-2 text-center text-[11px] font-bold text-ink/70">
            Warm and hatch your egg before hand-feeding treats!
          </p>
        )}

        {/* Pantry items */}
        {groups.length === 0 ? (
          <p className="py-4 text-center text-[12px] font-bold text-ink/60">
            Your pantry shelf is empty right now.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {groups.map((group) => {
              const meta = TREAT_META[group.treatType];
              const savedForHousemate = isSavedForOther(group.preferred);
              const isSaving = !savedForHousemate && savingTreatId === group.preferred.id;
              return (
                <li
                  key={group.treatType}
                  className="rounded-[12px] border-[1.5px] border-ink bg-cream p-2.5 shadow-[0_2px_0_var(--color-ink)]"
                >
                  <div className="flex items-center gap-2.5">
                    <div className="relative grid h-12 w-12 shrink-0 place-items-center rounded-[9px] border border-ink/30 bg-sage-mist">
                      <img
                        src={treatSpritePath(group.treatType)}
                        alt={meta.label}
                        draggable={false}
                        className="pixelated h-10 w-10"
                      />
                      <span className="absolute -right-1.5 -bottom-1.5 rounded-md border-[1.5px] border-ink bg-butter px-1 font-pixel text-[9px] leading-tight">
                        ×{group.items.length}
                      </span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1">
                        <p className="text-[12.5px] font-extrabold text-ink">{meta.label}</p>
                        {meta.specialty ? (
                          <span className="rounded bg-butter px-1 py-0.5 text-[9px] font-black text-ink">
                            Specialty
                          </span>
                        ) : null}
                      </div>
                      {group.savedForOtherCount > 0 ? (
                        <p className="text-[10px] font-bold text-ink/60">
                          {group.savedForOtherCount} saved for {otherFirst}
                        </p>
                      ) : (
                        <p className="text-[10px] font-semibold text-ink/55">
                          Hand-feed or tuck aside for {otherFirst}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {savedForHousemate ? (
                      <PixelButton
                        tone="cream"
                        className="w-full py-1.5 text-[11px]"
                        disabled
                      >
                        Saved for {otherFirst}
                      </PixelButton>
                    ) : (
                      <>
                        <PixelButton
                          tone="sage"
                          className="flex-1 py-1.5 text-[11px]"
                          disabled={!activePet || busy !== null}
                          onClick={() => void handleFeed(group.preferred)}
                        >
                          {busy === `feed:${group.preferred.id}`
                            ? "…"
                            : `Feed to ${activePetName}`}
                        </PixelButton>
                        {onArmTreat ? (
                          <PixelButton
                            tone="butter"
                            className="px-2.5 py-1.5 text-[11px]"
                            disabled={busy !== null}
                            onClick={() => {
                              playTap();
                              onArmTreat(group.preferred.id);
                            }}
                          >
                            Toss 🎯
                          </PixelButton>
                        ) : null}
                        <PixelButton
                          tone="cream"
                          className="px-3 py-1.5 text-[11px]"
                          disabled={busy !== null}
                          onClick={() => {
                            playTap();
                            setSavingTreatId(isSaving ? null : group.preferred.id);
                            setSaveNote("");
                          }}
                        >
                          Save for {otherFirst}
                        </PixelButton>
                      </>
                    )}
                  </div>

                  {isSaving ? (
                    <div className="mt-2 rounded-[10px] border border-ink/30 bg-[#FFFDF5] p-2">
                      <FieldLabel htmlFor={`save-note-${group.treatType}`}>
                        1-line note (optional)
                      </FieldLabel>
                      <div className="flex gap-1.5">
                        <input
                          id={`save-note-${group.treatType}`}
                          className={`${inputClass} py-1.5 text-[12px]`}
                          value={saveNote}
                          maxLength={140}
                          placeholder={`For your morning coffee, ${otherFirst}!`}
                          onChange={(e) => setSaveNote(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && busy === null) {
                              void handleSave(group.preferred.id);
                            }
                          }}
                        />
                        <PixelButton
                          tone="butter"
                          className="shrink-0 px-3 py-1.5 text-[11px]"
                          disabled={busy !== null}
                          onClick={() => void handleSave(group.preferred.id)}
                        >
                          {busy === `save:${group.preferred.id}` ? "…" : "Save"}
                        </PixelButton>
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* How treats are earned */}
      <section className="rounded-[14px] border-[1.5px] border-dashed border-ink/50 bg-sage-mist/70 p-3">
        <p className="mb-1.5 text-[11px] font-extrabold text-ink">
          How treats are earned (never sold!)
        </p>
        <div className="grid grid-cols-2 gap-1.5 text-[10.5px] font-bold text-ink/75">
          <div className="flex items-center gap-1.5">
            <img src="/assets/props/treat-cookie.png" alt="" className="pixelated h-5 w-5" />
            <span>Photo → Warm Cookie</span>
          </div>
          <div className="flex items-center gap-1.5">
            <img src="/assets/props/treat-berry.png" alt="" className="pixelated h-5 w-5" />
            <span>Prompt → Sweet Berry</span>
          </div>
          <div className="flex items-center gap-1.5">
            <img src="/assets/props/treat-cake.png" alt="" className="pixelated h-5 w-5" />
            <span>Moment → Cake Slice</span>
          </div>
          <div className="flex items-center gap-1.5">
            <img src="/assets/props/treat-dumpling.png" alt="" className="pixelated h-5 w-5" />
            <span>Full Bowl → Specialty</span>
          </div>
        </div>
      </section>

      <PixelButton tone="cream" className="w-full py-2 text-[12.5px]" onClick={onClose}>
        Close
      </PixelButton>
    </div>
  );
}
