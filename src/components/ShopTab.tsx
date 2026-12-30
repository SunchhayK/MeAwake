"use client";

import { useState } from "react";
import type {
  MutationResponse,
  PetDTO,
  RoomItemDTO,
  RoomStateResponse,
  ShopRequest,
} from "@/lib/api-types";
import { SPECIES_CATALOG } from "@/lib/pets";
import { ROOMS, WINGS, effectivePlacement } from "@/lib/room-slots";
import { apiRequest, errorMessage } from "./api-client";
import { duckCoatFilter } from "./PetActorView";
import { PetPortrait } from "./PetPortrait";
import { ErrorNote, PixelButton } from "./pixel-ui";
import { playTap } from "./sound-fx";
import { HAT_FIT, hatKindFromAsset, petSpritePath } from "./sprite-layout";

type ShopAction = "buy" | "equip" | "unequip";

const SECTIONS: { category: RoomItemDTO["category"]; title: string; blurb: string }[] = [
  {
    category: "hat",
    title: "Hats & Accessories",
    blurb: "Pick which companion tries things on! Neckwear stacks with hats.",
  },
  {
    category: "souvenir",
    title: "Keepsake Souvenirs",
    blurb: "Shelf treasures for any cozy home. Some unlock free as milestones roll in.",
  },
  {
    category: "furniture",
    title: "Room Decorations",
    blurb: "Place items across both wings & all 6 rooms in Decorate Mode.",
  },
];

function petShortName(pet: PetDTO): string {
  const trimmed = pet.name?.trim();
  if (trimmed) return trimmed.split(/\s+/)[0] || trimmed;
  if (pet.species === "duck" && pet.stage === "egg") return "Egg";
  return SPECIES_CATALOG[pet.species].label;
}

export function ShopTab({
  room,
  selectedPetId,
  onSelectPet,
  onMutation,
  onAuthError,
  onStartDecorateForItem,
  onOpenDecorate,
}: {
  room: RoomStateResponse;
  selectedPetId?: string | null;
  onSelectPet?: (petId: string) => void;
  onMutation: (res: MutationResponse) => void;
  onAuthError: (e: unknown) => boolean;
  onStartDecorateForItem?: (item: RoomItemDTO) => void;
  onOpenDecorate?: () => void;
}) {
  const [localPetId, setLocalPetId] = useState<string | null>(selectedPetId ?? null);
  const effectiveSelectedId = onSelectPet ? (selectedPetId ?? localPetId) : (localPetId ?? selectedPetId);
  const targetPet =
    room.pets.find((p) => p.id === effectiveSelectedId) ??
    room.pets.find((p) => p.stage !== "egg") ??
    room.pets[0] ??
    null;

  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ petId: string; itemKey: string } | null>(null);
  const stars = room.couple.starsBalance;

  const previewItemKey =
    preview && targetPet && preview.petId === targetPet.id ? preview.itemKey : null;
  const previewItem = previewItemKey
    ? (room.roomItems.find((i) => i.itemKey === previewItemKey && i.category === "hat") ?? null)
    : null;

  const pickTargetPet = (petId: string) => {
    playTap();
    setLocalPetId(petId);
    setPreview(null);
    onSelectPet?.(petId);
  };

  const togglePreview = (item: RoomItemDTO) => {
    if (!targetPet || (targetPet.species === "duck" && targetPet.stage === "egg")) return;
    playTap();
    setPreview((prev) =>
      prev && prev.petId === targetPet.id && prev.itemKey === item.itemKey
        ? null
        : { petId: targetPet.id, itemKey: item.itemKey },
    );
  };

  const act = async (item: RoomItemDTO, action: ShopAction) => {
    setPending(`${item.itemKey}:${action}`);
    setError(null);
    try {
      const body: ShopRequest =
        item.category === "hat" && targetPet
          ? { itemKey: item.itemKey, action, petId: targetPet.id }
          : { itemKey: item.itemKey, action };
      const res = await apiRequest<MutationResponse>("/api/shop", "POST", body);
      if (item.category === "hat") setPreview(null);
      onMutation(res);
    } catch (e) {
      if (!onAuthError(e)) setError(errorMessage(e));
    } finally {
      setPending(null);
    }
  };

  return (
    <div className="flex flex-col gap-4 px-3 pt-3 pb-6">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-[10px] border-2 border-ink bg-butter px-3 py-1 font-pixel text-[13px] shadow-[0_2px_0_var(--color-ink)]">
          <span className="text-[#C99A1E]">★</span> {stars}
          <span className="font-sans text-[10px] font-extrabold text-ink/60">shared</span>
        </span>
        {onOpenDecorate ? (
          <PixelButton
            tone="sage"
            className="shrink-0 px-3 py-1.5 text-[11.5px]"
            onClick={onOpenDecorate}
            data-shop-decorate-btn="true"
          >
            🪄 Decorate Home
          </PixelButton>
        ) : (
          <p className="text-[12px] font-bold text-ink/65">Pick hats, keepsakes &amp; cozy decor</p>
        )}
      </header>
      <ErrorNote message={error} />

      {SECTIONS.map((section) => {
        const items = room.roomItems.filter((i) => i.category === section.category);
        if (items.length === 0) return null;
        return (
          <section key={section.category} aria-labelledby={`shop-${section.category}`}>
            <h2 id={`shop-${section.category}`} className="text-[13px] font-extrabold">
              {section.title}
            </h2>
            <p className="mb-2 text-[11px] font-semibold text-ink/60">{section.blurb}</p>

            {/* Target Pet Selector Strip inside Hats & Accessories */}
            {section.category === "hat" && room.pets.length > 0 ? (
              <>
                <div
                  className="mb-2.5 flex items-center gap-1.5 overflow-x-auto pb-1 mw-scroll-none"
                  role="group"
                  aria-label="Choose pet to dress up"
                >
                  {room.pets.map((pet) => {
                    const active = targetPet?.id === pet.id;
                    const short = petShortName(pet);
                    return (
                      <button
                        key={pet.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => pickTargetPet(pet.id)}
                        className={`flex shrink-0 items-center gap-1.5 rounded-[11px] border-[1.5px] border-ink px-2 py-1 text-left transition active:translate-y-[2px] active:shadow-none ${
                          active
                            ? "bg-butter shadow-[0_2px_0_var(--color-ink)]"
                            : "bg-[#FFFDF5] shadow-[0_2px_0_var(--color-ink)] hover:bg-[#FFF5D6]"
                        }`}
                      >
                        <img
                          src={petSpritePath(pet.species, pet.coat, pet.stage, "idle")}
                          alt={short}
                          draggable={false}
                          className="pixelated h-7 w-7 shrink-0 rounded-[6px] bg-sage-mist"
                          style={{ filter: duckCoatFilter(pet.species, pet.coat) }}
                        />
                        <span className="max-w-[66px] truncate text-[11px] font-extrabold text-ink">
                          {short}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {targetPet ? (
                  <TryOnPreviewCard
                    pet={targetPet}
                    items={room.roomItems}
                    previewItem={previewItem}
                    onClearPreview={() => {
                      playTap();
                      setPreview(null);
                    }}
                  />
                ) : null}
              </>
            ) : null}

            <ul className="grid grid-cols-2 gap-2.5">
              {items.map((item) => (
                <li key={item.id}>
                  <ShopCard
                    item={item}
                    pets={room.pets}
                    targetPet={targetPet}
                    stars={stars}
                    pending={pending}
                    isPreviewing={previewItemKey === item.itemKey}
                    onTry={() => togglePreview(item)}
                    onAct={(a) => void act(item, a)}
                    onPlaceInRoom={
                      onStartDecorateForItem ? () => onStartDecorateForItem(item) : undefined
                    }
                  />
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function slotForWearableItem(item: RoomItemDTO): "head" | "neck" {
  if (item.slot === "neck") return "neck";
  const kind = hatKindFromAsset(item.assetPath);
  if (kind && HAT_FIT[kind].slot === "neck") return "neck";
  return "head";
}

function TryOnPreviewCard({
  pet,
  items,
  previewItem,
  onClearPreview,
}: {
  pet: PetDTO;
  items: RoomItemDTO[];
  previewItem: RoomItemDTO | null;
  onClearPreview: () => void;
}) {
  const isEgg = pet.species === "duck" && pet.stage === "egg";
  const petName = petShortName(pet);

  let neckKey = pet.equippedNeckKey;
  let headKey = pet.equippedHeadKey;
  if (previewItem && !isEgg) {
    if (slotForWearableItem(previewItem) === "neck") {
      neckKey = previewItem.itemKey;
    } else {
      headKey = previewItem.itemKey;
    }
  }

  const resolvedItems = [neckKey, headKey]
    .filter((k): k is string => Boolean(k))
    .map((itemKey) =>
      items.find(
        (i) =>
          i.itemKey === itemKey &&
          i.category === "hat" &&
          (i.unlocked || previewItem?.itemKey === itemKey),
      ),
    )
    .filter((i): i is RoomItemDTO => Boolean(i));

  const wearables = resolvedItems.map((item) => ({ id: item.id, assetPath: item.assetPath }));
  const wearingNames = resolvedItems.map((item) => item.name);

  return (
    <div
      data-shop-tryon="true"
      className="mb-3 flex items-center gap-3 overflow-visible rounded-[14px] border-2 border-ink bg-cream px-3 pt-4 pb-3 shadow-[0_2px_0_var(--color-ink)]"
    >
      <PetPortrait
        pet={pet}
        pose="idle"
        wearables={wearables}
        alt={petName}
        aura="soft"
        className="mt-2 w-20 shrink-0"
      />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <p className="font-pixel text-[9.5px] tracking-wide text-ink/55 uppercase">
            {previewItem ? "Trying On" : "Try-On Preview"}
          </p>
          {previewItem ? (
            <button
              type="button"
              onClick={onClearPreview}
              data-shop-clear-preview="true"
              className="rounded-full border-[1.5px] border-ink bg-[#FFFDF5] px-2 py-0.5 text-[10px] font-extrabold text-ink shadow-[0_1px_0_var(--color-ink)] active:translate-y-[1px] active:shadow-none hover:bg-butter"
            >
              Clear preview
            </button>
          ) : null}
        </div>
        <p className="mt-0.5 truncate text-[13.5px] font-black text-ink">{petName}</p>
        <p className="mt-0.5 text-[11px] font-bold leading-snug text-ink/65">
          {isEgg
            ? "Hatch the egg first to try on hats and neckwear!"
            : previewItem
              ? `Previewing: ${wearingNames.join(" + ")}`
              : wearingNames.length > 0
                ? `Wearing: ${wearingNames.join(" + ")}`
                : "No hat or neckwear on right now."}
        </p>
      </div>
    </div>
  );
}

function ShopCard({
  item,
  pets,
  targetPet,
  stars,
  pending,
  isPreviewing,
  onTry,
  onAct,
  onPlaceInRoom,
}: {
  item: RoomItemDTO;
  pets: PetDTO[];
  targetPet: PetDTO | null;
  stars: number;
  pending: string | null;
  isPreviewing?: boolean;
  onTry?: () => void;
  onAct: (action: ShopAction) => void;
  onPlaceInRoom?: () => void;
}) {
  const busy = pending?.startsWith(`${item.itemKey}:`) ?? false;
  const anyBusy = pending !== null;
  const affordable = stars >= item.price;
  const isHat = item.category === "hat";
  const isFurniture = item.category === "furniture";
  const targetIsEgg = Boolean(targetPet && targetPet.species === "duck" && targetPet.stage === "egg");
  const targetLabel = targetPet ? petShortName(targetPet) : "pet";

  // Resolve exact pets wearing this hat/accessory
  const wearerIds = new Set<string>(item.equippedPetIds ?? []);
  const wearers = isHat
    ? pets.filter(
        (p) =>
          p.equippedHeadKey === item.itemKey ||
          p.equippedNeckKey === item.itemKey ||
          wearerIds.has(p.id),
      )
    : [];
  const wornByTarget = Boolean(
    isHat && targetPet && wearers.some((p) => p.id === targetPet.id),
  );
  const wearerSummary =
    wearers.length > 0 ? wearers.map((p) => petShortName(p)).join(", ") : null;

  // Resolve placement across BOTH wings
  const placement = effectivePlacement(item);
  const placedRoomMeta = placement ? ROOMS[placement.room] : null;
  const placedWingShort = placedRoomMeta ? WINGS[placedRoomMeta.wing].shortLabel : null;
  const placedLabel = placedRoomMeta
    ? `${placedWingShort} · ${placedRoomMeta.label}`
    : null;

  let button: {
    label: string;
    tone: "butter" | "sage" | "cream";
    disabled: boolean;
    onClick: () => void;
  };

  if (!item.unlocked) {
    button = {
      label: affordable ? `Buy ★${item.price}` : `Need ★${item.price}`,
      tone: "butter",
      disabled: !affordable,
      onClick: () => onAct("buy"),
    };
  } else if (isHat) {
    if (wornByTarget) {
      button = {
        label: `Remove (${targetLabel})`,
        tone: "cream",
        disabled: false,
        onClick: () => onAct("unequip"),
      };
    } else {
      button = {
        label: `Wear on ${targetLabel}`,
        tone: "sage",
        disabled: targetIsEgg,
        onClick: () => onAct("equip"),
      };
    }
  } else if (item.isEquipped && (!isFurniture || placement)) {
    button = {
      label: "Put away",
      tone: "cream",
      disabled: false,
      onClick: () => onAct("unequip"),
    };
  } else if (isFurniture) {
    button = {
      label: "Place in room 🪄",
      tone: "sage",
      disabled: !onPlaceInRoom,
      onClick: () => onPlaceInRoom?.(),
    };
  } else {
    button = {
      label: "Place",
      tone: "sage",
      disabled: false,
      onClick: () => onAct("equip"),
    };
  }

  const cardHighlighted = isHat ? wornByTarget : item.isEquipped;

  return (
    <div
      className={`flex h-full flex-col items-center rounded-[14px] border-2 border-ink px-2 pt-2 pb-2.5 shadow-[0_2px_0_var(--color-ink)] ${
        cardHighlighted ? "bg-butter" : "bg-[#FFFDF5]"
      }`}
    >
      <div className="relative grid aspect-square w-[72%] place-items-center rounded-[12px] bg-sage-mist">
        <img
          src={item.assetPath}
          alt=""
          draggable={false}
          className={`pixelated h-full w-full ${item.unlocked ? "" : "opacity-75 grayscale-[.35]"}`}
        />
        {isHat && wearers.length > 0 ? (
          <span className="absolute -top-1.5 -right-1.5 rounded-md border-[1.5px] border-ink bg-sage px-1 text-[9px] font-black">
            {wornByTarget ? "WORN" : `ON ${wearers.length}`}
          </span>
        ) : !isHat && item.isEquipped ? (
          <span className="absolute -top-1.5 -right-1.5 rounded-md border-[1.5px] border-ink bg-sage px-1 text-[9px] font-black">
            PLACED
          </span>
        ) : item.unlocked ? (
          <span className="absolute -top-1.5 -right-1.5 rounded-md border-[1.5px] border-ink bg-cream px-1 text-[9px] font-black">
            OWNED
          </span>
        ) : null}
      </div>
      <p className="mt-1.5 text-center text-[12px] leading-tight font-extrabold">{item.name}</p>
      <p className="mb-2 text-center text-[10px] font-bold text-ink/55">
        {isHat && wearerSummary
          ? `Worn by ${wearerSummary}`
          : placedLabel
            ? placedLabel
            : item.unlocked
              ? isHat && item.slot === "neck"
                ? "Neckwear · Unlocked"
                : "Unlocked"
              : `★ ${item.price}`}
      </p>
      <div className="mt-auto flex w-full flex-col gap-1.5">
        {isHat && onTry ? (
          <button
            type="button"
            aria-pressed={Boolean(isPreviewing)}
            disabled={targetIsEgg}
            onClick={onTry}
            data-shop-try-btn={item.itemKey}
            className={`w-full rounded-[9px] border-[1.5px] border-ink py-1 text-[10.5px] font-extrabold transition active:translate-y-[1px] disabled:cursor-not-allowed disabled:opacity-50 ${
              isPreviewing
                ? "bg-sage text-ink shadow-none"
                : "bg-cream text-ink shadow-[0_1.5px_0_var(--color-ink)] hover:bg-[#FFF5D6]"
            }`}
          >
            {isPreviewing ? "Trying" : "Try"}
          </button>
        ) : null}
        <PixelButton
          tone={button.tone}
          className="w-full py-1.5 text-[11px]"
          onClick={button.onClick}
          disabled={button.disabled || anyBusy}
          title={button.disabled && isHat && targetIsEgg ? "Hatch the egg first!" : undefined}
        >
          {busy ? "…" : button.label}
        </PixelButton>
      </div>
    </div>
  );
}
