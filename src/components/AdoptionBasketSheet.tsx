"use client";

import { useState } from "react";
import type { MutationResponse, PetDTO, RoomStateResponse } from "@/lib/api-types";
import {
  ADOPTION_THRESHOLDS,
  PET_SPECIES,
  PET_TEMPERAMENTS,
  SPECIES_CATALOG,
  type PetSpecies,
  type PetTemperament,
} from "@/lib/pets";
import { ROOMS } from "@/lib/room-slots";
import { apiRequest, errorMessage } from "./api-client";
import { ConfettiBurst, ErrorNote, FieldLabel, PixelButton, inputClass } from "./pixel-ui";
import { playBasketRustle, playLevelUp, playTap } from "./sound-fx";
import { petSpritePath } from "./sprite-layout";

const COMPANION_SPECIES = PET_SPECIES.filter((s): s is Exclude<PetSpecies, "duck"> => s !== "duck");

const TEMPERAMENT_META: Readonly<Record<PetTemperament, { icon: string; label: string; blurb: string }>> = {
  bold: {
    icon: "✨",
    label: "Bold",
    blurb: "Curious and bouncy. First to greet guests and explore every room.",
  },
  shy: {
    icon: "🌷",
    label: "Shy",
    blurb: "Gentle and sweet. Peeks around corners and adores quiet nooks.",
  },
  sleepy: {
    icon: "💤",
    label: "Sleepy",
    blurb: "Cozy and soft. Always scouting the sunniest spot for a long nap.",
  },
};

const COZY_NAME_SUGGESTIONS: readonly string[] = [
  "Mochi",
  "Biscuit",
  "Clover",
  "Pebble",
  "Waffles",
  "Taro",
  "Pip",
  "Noodle",
  "Maple",
  "Sprout",
  "Dumpling",
  "Honey",
];

function formatLabel(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, " ");
}

function otherPartnerName(room: RoomStateResponse): string {
  return room.currentPartner.slug === "you" ? room.partners.partner.name : room.partners.you.name;
}

export function AdoptionBasketSheet({
  room,
  onMutation,
  onAuthError,
  onClose,
}: {
  room: RoomStateResponse;
  onMutation: (res: MutationResponse) => void;
  onAuthError: (e: unknown) => boolean;
  onClose: () => void;
}) {
  const pending = room.house.pendingAdoption;
  const unadopted = COMPANION_SPECIES.filter((sp) => !room.pets.some((p) => p.species === sp));
  const otherName = otherPartnerName(room);
  const otherFirst = otherName.split(/\s+/)[0] || otherName;

  // Secret-pick state
  const [selectedSpecies, setSelectedSpecies] = useState<Exclude<PetSpecies, "duck">>(
    () => unadopted[0] ?? "cat",
  );
  const safeSpecies = unadopted.includes(selectedSpecies) ? selectedSpecies : (unadopted[0] ?? "cat");
  const speciesDef = SPECIES_CATALOG[safeSpecies];
  const [selectedCoat, setSelectedCoat] = useState<string>(() => speciesDef.coats[0] ?? "");
  const safeCoat = speciesDef.coats.includes(selectedCoat) ? selectedCoat : (speciesDef.coats[0] ?? "");
  const [selectedTemperament, setSelectedTemperament] = useState<PetTemperament>("bold");
  const [previewHappy, setPreviewHappy] = useState(false);

  // Reveal state
  const [blanketLifted, setBlanketLifted] = useState(false);
  const [petName, setPetName] = useState("");
  const [revealedPet, setRevealedPet] = useState<PetDTO | null>(null);
  const [celebrateKey, setCelebrateKey] = useState(0);

  // Request state
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const flashHappy = () => {
    setPreviewHappy(true);
    window.setTimeout(() => setPreviewHappy(false), 650);
  };

  const handlePickSubmit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest<MutationResponse>("/api/pets/adopt", "POST", {
        action: "pick",
        species: safeSpecies,
        coat: safeCoat,
        temperament: selectedTemperament,
      });
      playBasketRustle();
      onMutation(res);
    } catch (e) {
      if (!onAuthError(e)) setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const handleLiftBlanket = () => {
    playBasketRustle();
    setBlanketLifted(true);
    setError(null);
  };

  const handleRevealSubmit = async () => {
    const clean = petName.trim();
    if (!clean) {
      setError("Pick a cozy name to welcome your new friend!");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await apiRequest<MutationResponse>("/api/pets/adopt", "POST", {
        action: "reveal",
        petName: clean,
      });
      playLevelUp();
      setCelebrateKey((k) => k + 1);
      const adopted = res.feedback.adoptedPetId
        ? res.state.pets.find((p) => p.id === res.feedback.adoptedPetId) ?? null
        : null;
      setRevealedPet(adopted);
      onMutation(res);
    } catch (e) {
      if (!onAuthError(e)) setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  // Post-reveal welcome celebration (persists until user closes sheet)
  if (revealedPet) {
    const def = SPECIES_CATALOG[revealedPet.species];
    const tempMeta = TEMPERAMENT_META[revealedPet.temperament];
    return (
      <div className="relative flex flex-col gap-3 px-3 pt-3 pb-6">
        <ConfettiBurst key={celebrateKey} count={28} originY="30%" />
        <section className="relative flex flex-col items-center rounded-[16px] border-2 border-ink bg-butter px-4 pt-5 pb-4 text-center shadow-[0_3px_0_var(--color-ink)]">
          <div className="relative aspect-square w-28 animate-[mw-hop_.9s_ease-out] overflow-visible">
            <img
              src={petSpritePath(revealedPet.species, revealedPet.coat, "baby", "happy")}
              alt={revealedPet.name ?? def.label}
              draggable={false}
              className="pixelated h-full w-full"
            />
          </div>
          <p className="mt-1 font-pixel text-[11px] tracking-wide text-ink/70 uppercase">
            Welcome Home!
          </p>
          <h3 className="mt-0.5 font-pixel text-[18px] text-ink">
            {revealedPet.name ?? def.label}
          </h3>
          <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
            <span className="rounded-md border-[1.5px] border-ink bg-cream px-2 py-0.5 text-[10.5px] font-black">
              {formatLabel(revealedPet.coat)} {def.label}
            </span>
            <span className="rounded-md border-[1.5px] border-ink bg-sage px-2 py-0.5 text-[10.5px] font-black">
              {tempMeta.icon} {tempMeta.label}
            </span>
            <span className="rounded-md border-[1.5px] border-ink bg-cream px-2 py-0.5 text-[10.5px] font-black">
              {ROOMS[def.homeRoom].label}
            </span>
          </div>
          <p className="mt-2 text-[11.5px] font-bold text-ink/80">{def.jobLabel}</p>
        </section>
        <PixelButton tone="sage" className="w-full py-2.5 text-[13px]" onClick={onClose}>
          Say Hello! 💛
        </PixelButton>
      </div>
    );
  }

  // State 1: Pending basket that the current viewer can lift & name
  if (pending && pending.canReveal) {
    const pickerDef = pending.species ? SPECIES_CATALOG[pending.species] : null;
    const pickerTemp = pending.temperament ? TEMPERAMENT_META[pending.temperament] : null;
    return (
      <div className="flex flex-col gap-3.5 px-3 pt-3 pb-6">
        <section className="flex flex-col items-center rounded-[16px] border-2 border-ink bg-cream px-4 pt-4 pb-4 text-center shadow-[0_3px_0_var(--color-ink)]">
          {!blanketLifted ? (
            <>
              <div className="relative grid aspect-square w-32 place-items-center overflow-visible">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-2 rounded-full bg-[radial-gradient(circle,#FFF3B8_0%,#DCE8D8_62%,transparent_76%)]"
                />
                <img
                  src="/assets/props/adoption-basket.png"
                  alt="Covered adoption basket"
                  draggable={false}
                  className="pixelated relative h-28 w-28 animate-[mw-jiggle_1.8s_ease-in-out_infinite] mw-reduce-static"
                />
              </div>
              <h3 className="mt-1 font-pixel text-[14px] text-ink">
                {pending.pickedByName} tucked a surprise friend inside!
              </h3>
              <p className="mt-1 text-[12px] font-semibold text-ink/70">
                The woven blanket is rustling gently. Ready to peek inside and pick their name?
              </p>
              <PixelButton
                tone="butter"
                className="mt-3.5 w-full py-2.5 text-[13px]"
                onClick={handleLiftBlanket}
                data-adoption-lift-btn="true"
              >
                Lift the Blanket! 🧺
              </PixelButton>
            </>
          ) : pending.species && pending.coat && pickerDef ? (
            <>
              <div className="relative grid aspect-square w-28 place-items-center overflow-visible">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 rounded-full bg-[radial-gradient(circle,#FFF3B8_0%,#F7E396_52%,transparent_74%)]"
                />
                <img
                  src={petSpritePath(pending.species, pending.coat, "baby", "idle")}
                  alt={`${formatLabel(pending.coat)} ${pickerDef.label}`}
                  draggable={false}
                  className="pixelated relative h-full w-full animate-[mw-pop-in_.35s_ease-out]"
                />
              </div>
              <h3 className="mt-1 font-pixel text-[15px] text-ink">
                Meet your new {pickerDef.label}!
              </h3>
              <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
                <span className="rounded-md border-[1.5px] border-ink bg-butter px-2 py-0.5 text-[10.5px] font-black text-ink">
                  {formatLabel(pending.coat)}
                </span>
                {pickerTemp ? (
                  <span className="rounded-md border-[1.5px] border-ink bg-sage px-2 py-0.5 text-[10.5px] font-black text-ink">
                    {pickerTemp.icon} {pickerTemp.label}
                  </span>
                ) : null}
                <span className="rounded-md border-[1.5px] border-ink bg-[#FFFDF5] px-2 py-0.5 text-[10.5px] font-black text-ink">
                  {ROOMS[pickerDef.homeRoom].label}
                </span>
              </div>
              <p className="mt-2 text-[11.5px] font-bold text-ink/80">
                {pickerDef.jobLabel}
              </p>
            </>
          ) : (
            <>
              <div className="relative grid aspect-square w-28 place-items-center overflow-visible">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 rounded-full bg-[radial-gradient(circle,#FFF3B8_0%,#F7E396_52%,transparent_74%)]"
                />
                <img
                  src="/assets/props/adoption-basket.png"
                  alt="Rustling basket"
                  draggable={false}
                  className="pixelated relative h-24 w-24 animate-[mw-hop_.7s_ease-out]"
                />
              </div>
              <p className="mt-1 font-pixel text-[12px] text-ink">
                Tiny paws peek out from the blanket!
              </p>
              <p className="mt-0.5 text-[11.5px] font-semibold text-ink/65">
                Give them a name to lift the lid and meet them!
              </p>
            </>
          )}
        </section>

        {blanketLifted ? (
          <section className="rounded-[14px] border-2 border-ink bg-[#FFFDF5] p-3 shadow-[0_2px_0_var(--color-ink)]">
            <FieldLabel htmlFor="adopt-pet-name">Name your new companion</FieldLabel>
            <input
              id="adopt-pet-name"
              className={inputClass}
              value={petName}
              maxLength={24}
              placeholder="e.g. Mochi, Biscuit, Clover…"
              autoFocus
              onChange={(e) => setPetName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !busy) void handleRevealSubmit();
              }}
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {COZY_NAME_SUGGESTIONS.slice(0, 8).map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => {
                    playTap();
                    setPetName(suggestion);
                  }}
                  className={`rounded-full border-[1.5px] border-ink px-2.5 py-0.5 text-[11px] font-bold transition ${
                    petName === suggestion
                      ? "bg-butter shadow-[0_1.5px_0_var(--color-ink)]"
                      : "bg-cream text-ink/75 hover:bg-[#FFF5D6]"
                  }`}
                >
                  {suggestion}
                </button>
              ))}
            </div>
            <PixelButton
              tone="sage"
              className="mt-3 w-full py-2.5 text-[13px]"
              disabled={busy || !petName.trim()}
              onClick={() => void handleRevealSubmit()}
              data-adoption-welcome-btn="true"
            >
              {busy ? "Welcoming…" : "Welcome Home! ✨"}
            </PixelButton>
          </section>
        ) : null}

        <ErrorNote message={error} />
      </div>
    );
  }

  // State 2: Pending basket waiting for the other housemate to lift & name
  if (pending && !pending.canReveal) {
    const pickerDef = pending.species ? SPECIES_CATALOG[pending.species] : null;
    const pickerTemp = pending.temperament ? TEMPERAMENT_META[pending.temperament] : null;
    return (
      <div className="flex flex-col gap-3.5 px-3 pt-3 pb-6">
        <section className="flex flex-col items-center rounded-[16px] border-2 border-ink bg-cream px-4 pt-4 pb-4 text-center shadow-[0_3px_0_var(--color-ink)]">
          <img
            src="/assets/props/adoption-basket.png"
            alt="Sealed adoption basket"
            draggable={false}
            className="pixelated h-24 w-24 animate-[mw-bob_2.8s_ease-in-out_infinite] mw-reduce-static"
          />
          <h3 className="mt-1 font-pixel text-[14px] text-ink">Basket Sealed!</h3>
          <p className="mt-1 text-[12px] font-semibold text-ink/70">
            Waiting for <span className="font-extrabold text-ink">{otherFirst}</span> to lift the
            blanket and name your new friend.
          </p>
        </section>

        {pending.species && pending.coat && pickerDef && pickerTemp ? (
          <section className="rounded-[14px] border-2 border-ink bg-sage-mist p-3 shadow-[0_2px_0_var(--color-ink)]">
            <p className="mb-2 text-[10.5px] font-extrabold tracking-wide text-ink/65 uppercase">
              Your secret pick · hidden from {otherFirst}
            </p>
            <div className="flex items-center gap-3 rounded-[12px] border-[1.5px] border-ink bg-[#FFFDF5] p-2.5">
              <img
                src={petSpritePath(pending.species, pending.coat, "baby", "idle")}
                alt={pickerDef.label}
                draggable={false}
                className="pixelated h-16 w-16 shrink-0 rounded-[10px] border border-ink/30 bg-cream"
              />
              <div className="min-w-0 flex-1">
                <p className="font-pixel text-[13px] text-ink">
                  {formatLabel(pending.coat)} {pickerDef.label}
                </p>
                <p className="mt-0.5 text-[11px] font-bold text-ink/70">
                  {pickerTemp.icon} {pickerTemp.label} · {ROOMS[pickerDef.homeRoom].label}
                </p>
                <p className="mt-0.5 text-[10.5px] font-semibold text-ink/60">
                  {pickerDef.jobLabel}
                </p>
              </div>
            </div>
          </section>
        ) : null}

        <PixelButton tone="cream" className="w-full py-2 text-[12.5px]" onClick={onClose}>
          Close
        </PixelButton>
      </div>
    );
  }

  // State 3: Secret-pick flow (an adoption slot is open!)
  if (room.availableAdoptionCount > 0 && unadopted.length > 0) {
    return (
      <div className="flex flex-col gap-3.5 px-3 pt-3 pb-6">
        <section className="rounded-[16px] border-2 border-ink bg-butter px-4 py-3 text-center shadow-[0_3px_0_var(--color-ink)]">
          <p className="font-pixel text-[11px] text-ink/70 uppercase">
            {room.availableAdoptionCount} Basket{room.availableAdoptionCount > 1 ? "s" : ""} Ready
          </p>
          <p className="mt-0.5 text-[12px] font-bold text-ink">
            Secretly pick a companion.{" "}
            {room.partners.partner.joined
              ? `${otherFirst} gets to lift the blanket and name them!`
              : "Then lift the blanket and give them a cozy name!"}
          </p>
        </section>

        {/* Live sprite preview */}
        <section className="flex flex-col items-center rounded-[16px] border-2 border-ink bg-cream px-4 pt-3 pb-3.5 text-center shadow-[0_2px_0_var(--color-ink)]">
          <div className="relative grid aspect-square w-28 place-items-center overflow-visible">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 rounded-full bg-[radial-gradient(circle,#EDF5E8_0%,#DCE8D8_58%,transparent_74%)]"
            />
            <img
              key={`${safeSpecies}-${safeCoat}`}
              src={petSpritePath(safeSpecies, safeCoat, "baby", previewHappy ? "happy" : "idle")}
              alt={`${formatLabel(safeCoat)} ${speciesDef.label}`}
              draggable={false}
              className="pixelated relative h-full w-full animate-[mw-pop-in_.25s_ease-out]"
            />
          </div>
          <p className="mt-1 font-pixel text-[13px] text-ink">
            {formatLabel(safeCoat)} {speciesDef.label}
          </p>
          <p className="mt-0.5 text-[11px] font-bold text-ink/70">
            Home: {ROOMS[speciesDef.homeRoom].label}
          </p>
          <p className="mt-0.5 text-[11px] font-semibold text-ink/65">{speciesDef.jobLabel}</p>
        </section>

        {/* Species picker */}
        <section>
          <FieldLabel>1. Choose a Friend</FieldLabel>
          <div className="grid grid-cols-2 gap-2">
            {unadopted.map((sp) => {
              const def = SPECIES_CATALOG[sp];
              const active = sp === safeSpecies;
              const thumbCoat = active ? safeCoat : (def.coats[0] ?? "");
              return (
                <button
                  key={sp}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    playTap();
                    setSelectedSpecies(sp);
                    setSelectedCoat(def.coats[0] ?? "");
                    flashHappy();
                  }}
                  className={`flex items-center gap-2 rounded-[12px] border-2 border-ink p-2 text-left transition active:translate-y-[2px] active:shadow-none ${
                    active
                      ? "bg-butter shadow-[0_2px_0_var(--color-ink)]"
                      : "bg-[#FFFDF5] shadow-[0_2px_0_var(--color-ink)] hover:bg-[#FFF5D6]"
                  }`}
                >
                  <img
                    src={petSpritePath(sp, thumbCoat, "baby", "idle")}
                    alt={def.label}
                    draggable={false}
                    className="pixelated h-11 w-11 shrink-0 rounded-[8px] border border-ink/25 bg-sage-mist"
                  />
                  <div className="min-w-0">
                    <p className="truncate font-pixel text-[11.5px] text-ink">{def.label}</p>
                    <p className="truncate text-[10px] font-bold text-ink/65">
                      {ROOMS[def.homeRoom].label}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Coat picker */}
        <section>
          <FieldLabel>2. Pick Coat Color</FieldLabel>
          <div className="grid grid-cols-3 gap-2">
            {speciesDef.coats.map((coat) => {
              const active = coat === safeCoat;
              return (
                <button
                  key={coat}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    playTap();
                    setSelectedCoat(coat);
                    flashHappy();
                  }}
                  className={`flex flex-col items-center gap-1 rounded-[12px] border-[1.5px] border-ink px-2 py-2 transition active:translate-y-[2px] active:shadow-none ${
                    active
                      ? "bg-sage shadow-[0_2px_0_var(--color-ink)]"
                      : "bg-[#FFFDF5] shadow-[0_2px_0_var(--color-ink)] hover:bg-sage-mist"
                  }`}
                >
                  <img
                    src={petSpritePath(safeSpecies, coat, "baby", "idle")}
                    alt={formatLabel(coat)}
                    draggable={false}
                    className="pixelated h-10 w-10"
                  />
                  <span className="text-[10.5px] font-extrabold text-ink">{formatLabel(coat)}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Temperament picker */}
        <section>
          <FieldLabel>3. Pick Temperament</FieldLabel>
          <div className="flex flex-col gap-1.5">
            {PET_TEMPERAMENTS.map((temp) => {
              const meta = TEMPERAMENT_META[temp];
              const active = temp === selectedTemperament;
              return (
                <button
                  key={temp}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    playTap();
                    setSelectedTemperament(temp);
                  }}
                  className={`flex items-start gap-2.5 rounded-[12px] border-[1.5px] border-ink px-3 py-2 text-left transition active:translate-y-[2px] active:shadow-none ${
                    active
                      ? "bg-butter shadow-[0_2px_0_var(--color-ink)]"
                      : "bg-[#FFFDF5] shadow-[0_2px_0_var(--color-ink)] hover:bg-[#FFF5D6]"
                  }`}
                >
                  <span className="text-base leading-none" aria-hidden="true">
                    {meta.icon}
                  </span>
                  <div className="min-w-0">
                    <p className="text-[12px] font-extrabold text-ink">{meta.label}</p>
                    <p className="text-[10.5px] font-semibold text-ink/65">{meta.blurb}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        <ErrorNote message={error} />
        <PixelButton
          tone="butter"
          className="w-full py-2.5 text-[13px]"
          disabled={busy}
          onClick={() => void handlePickSubmit()}
          data-adoption-seal-btn="true"
        >
          {busy ? "Sealing…" : "Seal the Basket 🧺"}
        </PixelButton>
      </div>
    );
  }

  // State 4: No adoption slot yet (or all 5 companions already adopted)
  const fullHomestead = room.pets.length >= PET_SPECIES.length || room.nextAdoptionAt === null;
  const lifetime = room.house.lifetimeFullBowls;
  const target = room.nextAdoptionAt ?? ADOPTION_THRESHOLDS[ADOPTION_THRESHOLDS.length - 1] ?? 95;
  const progressPct = fullHomestead ? 100 : Math.min(100, (lifetime / Math.max(1, target)) * 100);
  const remaining = Math.max(0, target - lifetime);

  return (
    <div className="flex flex-col gap-3.5 px-3 pt-3 pb-6">
      <section className="flex flex-col items-center rounded-[16px] border-2 border-ink bg-cream px-4 py-4 text-center shadow-[0_3px_0_var(--color-ink)]">
        <img
          src="/assets/props/adoption-basket.png"
          alt="Adoption basket"
          draggable={false}
          className="pixelated h-20 w-20 opacity-90"
        />
        {fullHomestead ? (
          <>
            <h3 className="mt-1 font-pixel text-[15px] text-ink">Full Homestead!</h3>
            <p className="mt-1 text-[12px] font-bold text-ink/75">
              All 5 companions live here together.
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              {room.pets.map((pet) => (
                <div
                  key={pet.id}
                  className="flex flex-col items-center rounded-[10px] border-[1.5px] border-ink bg-[#FFFDF5] px-2 py-1.5"
                >
                  <img
                    src={petSpritePath(pet.species, pet.coat, pet.stage, "happy")}
                    alt={pet.name ?? SPECIES_CATALOG[pet.species].label}
                    draggable={false}
                    className="pixelated h-10 w-10"
                  />
                  <span className="max-w-[56px] truncate text-[9.5px] font-extrabold text-ink">
                    {pet.name ?? SPECIES_CATALOG[pet.species].label}
                  </span>
                </div>
              ))}
            </div>
          </>
        ) : (
          <>
            <h3 className="mt-1 font-pixel text-[14px] text-ink">Next Basket Unlocks Soon</h3>
            <p className="mt-1 text-[12px] font-semibold text-ink/70">
              Share full bowls together to invite companion #{room.pets.length + 1} to the homestead.
            </p>
            <div className="mt-3 w-full">
              <div className="flex items-baseline justify-between gap-2 text-[11px] font-extrabold text-ink">
                <span>Lifetime Full Bowls</span>
                <span className="font-pixel tabular-nums">
                  {lifetime} / {target}
                </span>
              </div>
              <div
                className="relative mt-1.5 h-[14px] overflow-hidden rounded-[7px] border-[1.5px] border-ink bg-[#E8EEDB]"
                role="progressbar"
                aria-label="Progress to next adoption basket"
                aria-valuemin={0}
                aria-valuemax={target}
                aria-valuenow={Math.min(lifetime, target)}
              >
                <div
                  className="h-full bg-[linear-gradient(90deg,#8BB985,#F4C95D)] transition-[width] duration-500"
                  style={{ width: `${progressPct}%` }}
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 bg-[repeating-linear-gradient(90deg,transparent_0_11px,rgba(74,63,53,.14)_11px_12px)]"
                />
              </div>
              <p className="mt-1.5 text-[11px] font-bold text-ink/65">
                {remaining === 0
                  ? "Ready to open!"
                  : `${remaining} more full bowl${remaining === 1 ? "" : "s"} to unlock!`}
              </p>
            </div>
          </>
        )}
      </section>

      {!fullHomestead ? (
        <section className="rounded-[14px] border-2 border-ink bg-[#FFFDF5] p-3 shadow-[0_2px_0_var(--color-ink)]">
          <p className="mb-2 text-[11px] font-extrabold tracking-wide text-ink/65 uppercase">
            Adoption Milestones
          </p>
          <div className="grid grid-cols-4 gap-1.5">
            {ADOPTION_THRESHOLDS.map((th, idx) => {
              const reached = lifetime >= th || room.pets.length > idx + 1;
              return (
                <div
                  key={th}
                  className={`flex flex-col items-center rounded-[10px] border-[1.5px] border-ink px-1 py-1.5 text-center ${
                    reached ? "bg-sage" : "bg-cream text-ink/60"
                  }`}
                >
                  <span className="font-pixel text-[11px]">{reached ? "✓" : th}</span>
                  <span className="text-[9px] font-extrabold">Pet #{idx + 2}</span>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      <PixelButton tone="cream" className="w-full py-2 text-[12.5px]" onClick={onClose}>
        Close
      </PixelButton>
    </div>
  );
}
