"use client";

import { useState } from "react";
import type { MutationResponse, RoomItemDTO, RoomStateResponse, ShopRequest } from "@/lib/api-types";
import { ROOMS, effectivePlacement } from "@/lib/room-slots";
import { apiRequest, errorMessage } from "./api-client";
import { ErrorNote, PixelButton } from "./pixel-ui";

type ShopAction = "buy" | "equip" | "unequip";

const SECTIONS: { category: RoomItemDTO["category"]; title: string; blurb: string }[] = [
  { category: "hat", title: "Hats & Accessories", blurb: "Dress up your duck. Scarves stack with hats!" },
  { category: "souvenir", title: "Montreal Souvenirs", blurb: "Shelf treasures. Some unlock free every 30 days." },
  { category: "furniture", title: "Room Decorations", blurb: "Place items on any floor in Decorate Mode." },
];

export function ShopTab({
  room,
  onMutation,
  onAuthError,
  onStartDecorateForItem,
  onOpenDecorate,
}: {
  room: RoomStateResponse;
  onMutation: (res: MutationResponse) => void;
  onAuthError: (e: unknown) => boolean;
  onStartDecorateForItem?: (item: RoomItemDTO) => void;
  onOpenDecorate?: () => void;
}) {
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stars = room.couple.starsBalance;

  const act = async (item: RoomItemDTO, action: ShopAction) => {
    setPending(`${item.itemKey}:${action}`);
    setError(null);
    try {
      const body: ShopRequest = { itemKey: item.itemKey, action };
      const res = await apiRequest<MutationResponse>("/api/shop", "POST", body);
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
            <ul className="grid grid-cols-2 gap-2.5">
              {items.map((item) => (
                <li key={item.id}>
                  <ShopCard
                    item={item}
                    stars={stars}
                    pending={pending}
                    stageIsEgg={room.couple.petStage === "egg"}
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

function ShopCard({
  item,
  stars,
  pending,
  stageIsEgg,
  onAct,
  onPlaceInRoom,
}: {
  item: RoomItemDTO;
  stars: number;
  pending: string | null;
  stageIsEgg: boolean;
  onAct: (action: ShopAction) => void;
  onPlaceInRoom?: () => void;
}) {
  const busy = pending?.startsWith(`${item.itemKey}:`) ?? false;
  const anyBusy = pending !== null;
  const affordable = stars >= item.price;
  const isHat = item.category === "hat";
  const isFurniture = item.category === "furniture";
  const placement = effectivePlacement(item);
  const placedRoomLabel = placement ? ROOMS[placement.room].label : null;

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
  } else if (item.isEquipped && (!isFurniture || placement)) {
    button = {
      label: isHat ? "Remove" : "Put away",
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
      label: isHat ? "Wear" : "Place",
      tone: "sage",
      disabled: isHat && stageIsEgg,
      onClick: () => onAct("equip"),
    };
  }

  return (
    <div
      className={`flex h-full flex-col items-center rounded-[14px] border-2 border-ink px-2 pt-2 pb-2.5 shadow-[0_2px_0_var(--color-ink)] ${
        item.isEquipped ? "bg-butter" : "bg-[#FFFDF5]"
      }`}
    >
      <div className="relative grid aspect-square w-[72%] place-items-center rounded-[12px] bg-sage-mist">
        <img
          src={item.assetPath}
          alt=""
          draggable={false}
          className={`pixelated h-full w-full ${item.unlocked ? "" : "opacity-75 grayscale-[.35]"}`}
        />
        {item.isEquipped ? (
          <span className="absolute -top-1.5 -right-1.5 rounded-md border-[1.5px] border-ink bg-sage px-1 text-[9px] font-black">
            {isHat ? "WORN" : "PLACED"}
          </span>
        ) : item.unlocked ? (
          <span className="absolute -top-1.5 -right-1.5 rounded-md border-[1.5px] border-ink bg-cream px-1 text-[9px] font-black">
            OWNED
          </span>
        ) : null}
      </div>
      <p className="mt-1.5 text-center text-[12px] leading-tight font-extrabold">{item.name}</p>
      <p className="mb-2 text-center text-[10px] font-bold text-ink/55">
        {placedRoomLabel ? `Placed in ${placedRoomLabel}` : item.unlocked ? "Unlocked" : `★ ${item.price}`}
      </p>
      <PixelButton
        tone={button.tone}
        className="mt-auto w-full py-1.5 text-[11px]"
        onClick={button.onClick}
        disabled={button.disabled || anyBusy}
        title={button.disabled && isHat && stageIsEgg ? "Hatch the egg first!" : undefined}
      >
        {busy ? "…" : button.label}
      </PixelButton>
    </div>
  );
}
