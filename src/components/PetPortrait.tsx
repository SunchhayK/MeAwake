"use client";

import type { PetSpecies } from "@/lib/pets";
import { duckCoatFilter, resolveRenderableWearables, type PetWearableInput } from "./PetActorView";
import { PixelImg } from "./pixel-ui";
import { petSpritePath, type PetSpritePose } from "./sprite-layout";

export interface PetPortraitProps {
  pet: {
    species: PetSpecies;
    coat?: string | null;
    stage: string;
    isRadiant?: boolean;
    name?: string | null;
  };
  pose?: PetSpritePose;
  wearables?: readonly PetWearableInput[];
  hatching?: boolean;
  alt?: string;
  aura?: "none" | "soft" | "radiant";
  className?: string;
}

/**
 * Shared portrait renderer for Shop try-on preview and Pet Status hero card.
 * Keeps pose, duck coat tinting, wearable layering, and unclipped tall hats consistent.
 */
export function PetPortrait({
  pet,
  pose = "idle",
  wearables = [],
  hatching = false,
  alt = "",
  aura = "soft",
  className = "w-24",
}: PetPortraitProps) {
  const effectiveStage = hatching ? "egg" : pet.stage;
  const isEgg = pet.species === "duck" && effectiveStage === "egg";
  const resolvedWearables = resolveRenderableWearables(
    pet.species,
    effectiveStage,
    pose,
    wearables,
    hatching,
  );
  const coatFilter = duckCoatFilter(pet.species, pet.coat);
  const showRadiant = aura === "radiant" && Boolean(pet.isRadiant) && !isEgg;

  return (
    <div
      data-pet-portrait={pet.species}
      className={`relative aspect-square overflow-visible ${className}`}
    >
      {aura !== "none" ? (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 rounded-full ${
            showRadiant
              ? "bg-[radial-gradient(circle,#FFF3B8_0%,#F7E396_48%,transparent_72%)]"
              : "bg-[radial-gradient(circle,#EDF5E8_0%,#DCE8D8_58%,transparent_74%)]"
          }`}
        />
      ) : null}
      <PixelImg
        src={petSpritePath(pet.species, pet.coat, effectiveStage, pose, hatching)}
        alt={alt}
        draggable={false}
        className={`pixelated relative h-full w-full select-none ${
          showRadiant ? "animate-[mw-glow_2.4s_ease-in-out_infinite]" : ""
        }`}
        style={{ filter: coatFilter }}
      />
      {!isEgg
        ? resolvedWearables.map((w) => (
            <PixelImg
              key={w.id}
              data-pet-portrait-wearable={w.kind}
              src={w.renderSrc}
              alt=""
              draggable={false}
              className={`pixelated pointer-events-none absolute select-none ${w.fitted ? "" : "aspect-square"}`}
              style={w.style}
            />
          ))
        : null}
    </div>
  );
}
