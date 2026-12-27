"use client";

import { useState } from "react";
import type { MutationResponse, RoomStateResponse, ShopRequest } from "@/lib/api-types";
import { ROOMS, WINGS, canPlaceInSlot, effectivePlacement, type RoomSlot } from "@/lib/room-slots";
import { apiRequest, errorMessage } from "./api-client";
import { BottomSheet, ErrorNote, PixelButton } from "./pixel-ui";

interface Props {
  slot: RoomSlot | null;
  room: RoomStateResponse;
  onClose: () => void;
  onMutation: (res: MutationResponse) => void;
  onAuthError: (e: unknown) => boolean;
}

function fullRoomLabel(roomId: RoomSlot["room"]): string {
  const roomMeta = ROOMS[roomId];
  const wingMeta = WINGS[roomMeta.wing];
  return `${wingMeta.shortLabel} · ${roomMeta.label}`;
}

export function SlotPickerSheet({ slot, room, onClose, onMutation, onAuthError }: Props) {
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!slot) return null;

  const stars = room.couple.starsBalance;
  const roomMeta = ROOMS[slot.room];
  const wingMeta = WINGS[roomMeta.wing];

  const compatible = room.roomItems.filter((item) => canPlaceInSlot(item, slot.room, slot.id));
  const currentItem =
    room.roomItems.find((item) => {
      const p = effectivePlacement(item);
      return p !== null && p.room === slot.room && p.slot === slot.id;
    }) ?? null;

  const unlockedOthers = compatible.filter((i) => i.unlocked && i.id !== currentItem?.id);
  const lockedItems = compatible.filter((i) => !i.unlocked);

  const send = async (body: ShopRequest, key: string) => {
    setPending(key);
    setError(null);
    try {
      const res = await apiRequest<MutationResponse>("/api/shop", "POST", body);
      onMutation(res);
      onClose();
    } catch (e) {
      if (!onAuthError(e)) setError(errorMessage(e));
    } finally {
      setPending(null);
    }
  };

  return (
    <BottomSheet
      open={Boolean(slot)}
      title={`${fullRoomLabel(slot.room)} — ${slot.label}`}
      icon="🪄"
      onClose={onClose}
    >
      <div className="mb-3 flex items-center justify-between gap-2 text-[11px] font-bold text-ink/70">
        <span>
          {wingMeta.label} · {slot.kind} spot
        </span>
        <span className="inline-flex items-center gap-1 rounded-[8px] border-[1.5px] border-ink bg-butter px-2 py-0.5 font-pixel text-[11px] text-ink">
          ★ {stars}
        </span>
      </div>
      <ErrorNote message={error} />

      {currentItem ? (
        <section className="mb-4">
          <h3 className="mb-1.5 text-[11px] font-extrabold tracking-wide text-ink/65 uppercase">
            Currently here
          </h3>
          <div className="flex items-center gap-2.5 rounded-[12px] border-2 border-ink bg-butter p-2 shadow-[0_2px_0_var(--color-ink)]">
            <img
              src={currentItem.assetPath}
              alt=""
              className="pixelated h-12 w-12 shrink-0 rounded-[8px] border-[1.5px] border-ink bg-sage-mist"
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-extrabold">{currentItem.name}</p>
              <p className="text-[10px] font-bold text-ink/65">Placed in this spot</p>
            </div>
            <PixelButton
              tone="cream"
              className="shrink-0 px-2.5 py-1.5 text-[11px]"
              disabled={pending !== null}
              onClick={() =>
                void send(
                  { itemKey: currentItem.itemKey, action: "unequip" },
                  `unequip:${currentItem.itemKey}`,
                )
              }
            >
              {pending === `unequip:${currentItem.itemKey}` ? "…" : "Put away"}
            </PixelButton>
          </div>
        </section>
      ) : null}

      {unlockedOthers.length > 0 ? (
        <section className="mb-4">
          <h3 className="mb-1.5 text-[11px] font-extrabold tracking-wide text-ink/65 uppercase">
            Owned · ready to place
          </h3>
          <ul className="flex flex-col gap-2">
            {unlockedOthers.map((item) => {
              const placed = effectivePlacement(item);
              const movedFrom = placed ? fullRoomLabel(placed.room) : null;
              return (
                <li
                  key={item.id}
                  className="flex items-center gap-2.5 rounded-[12px] border-[1.5px] border-ink bg-[#FFFDF5] p-2 shadow-[0_2px_0_var(--color-ink)]"
                >
                  <img
                    src={item.assetPath}
                    alt=""
                    className="pixelated h-11 w-11 shrink-0 rounded-[8px] border border-ink/40 bg-sage-mist"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12px] font-extrabold">{item.name}</p>
                    <p className="text-[10px] font-bold text-ink/55">
                      {movedFrom ? `Currently in ${movedFrom}` : "In your trunk"}
                    </p>
                  </div>
                  <PixelButton
                    tone="sage"
                    className="shrink-0 px-2.5 py-1.5 text-[11px]"
                    disabled={pending !== null}
                    onClick={() =>
                      void send(
                        {
                          itemKey: item.itemKey,
                          action: "place",
                          placedRoom: slot.room,
                          placedSlot: slot.id,
                        },
                        `place:${item.itemKey}`,
                      )
                    }
                  >
                    {pending === `place:${item.itemKey}`
                      ? "…"
                      : movedFrom
                        ? "Move here"
                        : "Place here"}
                  </PixelButton>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {lockedItems.length > 0 ? (
        <section>
          <h3 className="mb-1.5 text-[11px] font-extrabold tracking-wide text-ink/65 uppercase">
            Shop · buy &amp; place
          </h3>
          <ul className="flex flex-col gap-2">
            {lockedItems.map((item) => {
              const affordable = stars >= item.price;
              return (
                <li
                  key={item.id}
                  className="flex items-center gap-2.5 rounded-[12px] border-[1.5px] border-ink bg-[#FFFDF5] p-2"
                >
                  <img
                    src={item.assetPath}
                    alt=""
                    className="pixelated h-11 w-11 shrink-0 rounded-[8px] border border-ink/30 bg-sage-mist opacity-80"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12px] font-extrabold">{item.name}</p>
                    <p className="text-[10px] font-bold text-ink/55">★ {item.price}</p>
                  </div>
                  <PixelButton
                    tone="butter"
                    className="shrink-0 px-2.5 py-1.5 text-[11px]"
                    disabled={!affordable || pending !== null}
                    onClick={() =>
                      void send(
                        {
                          itemKey: item.itemKey,
                          action: "buy",
                          placedRoom: slot.room,
                          placedSlot: slot.id,
                        },
                        `buy:${item.itemKey}`,
                      )
                    }
                  >
                    {pending === `buy:${item.itemKey}`
                      ? "…"
                      : affordable
                        ? `Buy & Place ★${item.price}`
                        : `Need ★${item.price}`}
                  </PixelButton>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {!currentItem && unlockedOthers.length === 0 && lockedItems.length === 0 ? (
        <p className="py-4 text-center text-[12px] font-bold text-ink/60">
          No items fit this spot yet.
        </p>
      ) : null}
    </BottomSheet>
  );
}
