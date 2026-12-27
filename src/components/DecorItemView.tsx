"use client";

import { memo } from "react";
import type { RoomItemDTO } from "@/lib/api-types";
import type { RoomId } from "@/lib/room-slots";
import { PixelImg } from "./pixel-ui";
import { COTTAGE_WH_RATIO, anchorStyle, decorHitboxPct, decorItemAnchor } from "./sprite-layout";

export interface DecorToggleState {
  lampOn: boolean;
  lanternOn: boolean;
  recordPlaying: boolean;
  fairyTwinkle: boolean;
  moonLanternOn?: boolean;
  paperLanternsOn?: boolean;
}

interface Props {
  item: RoomItemDTO;
  room: RoomId;
  slotId: string;
  slotKind: "floor" | "wall" | "rug" | "pond" | "shelf";
  zIndex: number;
  jiggleKey: number;
  toggles: DecorToggleState;
  decorateMode: boolean;
  onTap: (item: RoomItemDTO, room: RoomId, slotId: string, anchorX: number, anchorY: number) => void;
}

const RUG_KEYS = new Set(["decor_flower_rug", "decor_picnic_blanket", "decor_star_rug"]);

export const DecorItemView = memo(function DecorItemView({
  item,
  room,
  slotId,
  slotKind,
  zIndex,
  jiggleKey,
  toggles,
  decorateMode,
  onTap,
}: Props) {
  const anchor = decorItemAnchor(room, slotId, item.itemKey);
  const key = item.itemKey;

  const lampLit = key === "decor_lamp" && toggles.lampOn;
  const lanternLit = key === "decor_lantern" && toggles.lanternOn;
  const moonLit = key === "decor_moon_lantern" && (toggles.moonLanternOn ?? true);
  const paperLit = key === "decor_paper_lanterns" && (toggles.paperLanternsOn ?? true);
  const recordSpinning = key === "decor_record_player" && toggles.recordPlaying;
  const fairyLit = key === "decor_fairy_lights" && toggles.fairyTwinkle;
  const isFloatie = key === "decor_floatie";
  const isVine = key === "decor_wall_vine";
  const isChime = key === "decor_windchime";
  const isMoonLantern = key === "decor_moon_lantern";
  const isPaperLanterns = key === "decor_paper_lanterns";
  const isTeaKettle = key === "decor_tea_kettle";
  const isBirdbath = key === "decor_birdbath";
  const isTelescope = key === "decor_telescope";
  const isHerbBox = key === "decor_herb_box";
  const isSquishy = key === "decor_plushie" || key === "decor_corgi_cushion";
  const isRug = RUG_KEYS.has(key) || slotKind === "rug";
  const hitbox = decorHitboxPct(key);
  const interactive = !decorateMode && !isRug;

  // Continuous ambient animation classes
  const ambientClass = isFloatie
    ? "animate-[mw-floatie-bob_2.8s_ease-in-out_infinite]"
    : isVine || isMoonLantern || isPaperLanterns
      ? "animate-[mw-sway-gentle_4.2s_ease-in-out_infinite] origin-top"
      : isChime
        ? "animate-[mw-sway-gentle_3.6s_ease-in-out_infinite] origin-top"
        : isHerbBox
          ? "animate-[mw-sway-gentle_5.0s_ease-in-out_infinite] origin-bottom"
          : fairyLit
            ? "animate-[mw-twinkle_2.1s_ease-in-out_infinite]"
            : "";

  // Tap reaction animation classes (nested wrapper keeps transforms independent)
  const tapClass =
    jiggleKey > 0
      ? isSquishy
        ? "animate-[mw-squish_.48s_ease-out]"
        : isChime || isMoonLantern
          ? "animate-[mw-chime-swing_1.1s_ease-out] origin-top"
          : "animate-[mw-jiggle_.48s_ease-out]"
      : "";

  const glowFilter = lampLit
    ? "drop-shadow(0 0 10px rgba(255,214,102,0.92)) brightness(1.08)"
    : lanternLit
      ? "drop-shadow(0 0 10px rgba(255,196,86,0.9)) brightness(1.06)"
      : moonLit
        ? "drop-shadow(0 0 12px rgba(255,226,138,0.92)) brightness(1.08)"
        : paperLit
          ? "drop-shadow(0 0 9px rgba(255,198,112,0.88)) brightness(1.06)"
          : recordSpinning
            ? "drop-shadow(0 0 6px rgba(244,201,93,0.45))"
            : undefined;

  const ariaLabel =
    key === "decor_lamp"
      ? `${item.name} (${lampLit ? "on" : "off"}). Tap to toggle.`
      : key === "decor_lantern"
        ? `${item.name} (${lanternLit ? "lit" : "off"}). Tap to toggle.`
        : key === "decor_moon_lantern"
          ? `${item.name} (${moonLit ? "glowing" : "off"}). Tap to toggle.`
          : key === "decor_paper_lanterns"
            ? `${item.name} (${paperLit ? "lit" : "off"}). Tap to toggle.`
            : key === "decor_record_player"
              ? `${item.name} (${recordSpinning ? "playing" : "paused"}). Tap to toggle music.`
              : key === "decor_fairy_lights"
                ? `${item.name} (${fairyLit ? "twinkling" : "dim"}). Tap to toggle.`
                : `Interact with ${item.name}`;

  return (
    <div
      className="pointer-events-none absolute aspect-square"
      style={{
        ...anchorStyle(anchor),
        zIndex,
      }}
      data-decor-item={item.itemKey}
      data-decor-slot={`${room}:${slotId}`}
    >
      {/* Warm radial amber halo for lit Mushroom Lamp */}
      {lampLit ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -inset-[55%] rounded-full"
          style={{
            background:
              "radial-gradient(circle, rgba(255,224,125,0.52) 0%, rgba(255,214,102,0.22) 42%, rgba(255,214,102,0) 72%)",
          }}
        />
      ) : null}

      {/* Warm golden halo + rising firefly sparks for lit Stone Garden Lantern */}
      {lanternLit ? (
        <>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -inset-[50%] rounded-full"
            style={{
              background:
                "radial-gradient(circle, rgba(255,214,102,0.5) 0%, rgba(244,185,66,0.2) 44%, rgba(244,185,66,0) 74%)",
            }}
          />
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              aria-hidden="true"
              className="pointer-events-none absolute h-[5px] w-[5px] rounded-full bg-[#FFF2A6] shadow-[0_0_5px_#FFD54F] animate-[mw-firefly_2.4s_ease-in-out_infinite]"
              style={{
                left: `${28 + i * 22}%`,
                top: `${26 + (i % 2) * 14}%`,
                animationDelay: `${i * 750}ms`,
                ["--dx" as string]: `${(i - 1) * 12}px`,
              }}
            />
          ))}
        </>
      ) : null}

      {/* Crescent amber halo for lit Moon Lantern */}
      {moonLit ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -inset-[52%] rounded-full animate-[mw-twinkle_3.6s_ease-in-out_infinite]"
          style={{
            background:
              "radial-gradient(circle, rgba(255,232,148,0.56) 0%, rgba(255,210,115,0.2) 45%, rgba(255,210,115,0) 74%)",
          }}
        />
      ) : null}

      {/* Soft string of amber halos for lit Paper Lanterns */}
      {paperLit ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-[-20%] top-[18%] h-[62%] rounded-full animate-[mw-twinkle_2.9s_ease-in-out_infinite]"
          style={{
            background:
              "radial-gradient(ellipse, rgba(255,216,132,0.52) 0%, rgba(255,188,108,0.18) 52%, rgba(255,188,108,0) 76%)",
          }}
        />
      ) : null}

      {/* Gentle rising steam puffs for the Copper Tea Kettle */}
      {isTeaKettle ? (
        <>
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              aria-hidden="true"
              className="pointer-events-none absolute h-[14%] w-[14%] rounded-full bg-cream/85 animate-[mw-steam_2.1s_ease-out_infinite]"
              style={{
                left: `${22 + i * 7}%`,
                top: `${16 - (i % 2) * 4}%`,
                animationDelay: `${i * 700}ms`,
                ["--dx" as string]: `${(i - 1) * 5}px`,
              }}
            />
          ))}
        </>
      ) : null}

      {/* Gentle turquoise water ripples on the Stone Birdbath */}
      {isBirdbath ? (
        <>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-[28%] left-1/2 h-[18%] w-[52%] rounded-[50%] border border-[#B8EEF6]/85 animate-[mw-water-ripple_2.8s_ease-out_infinite]"
            style={{ transform: "translate(-50%, -50%)", animationFillMode: "both", opacity: 0 }}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-[28%] left-1/2 h-[18%] w-[52%] rounded-[50%] border border-white/75 animate-[mw-water-ripple_2.8s_ease-out_infinite]"
            style={{ transform: "translate(-50%, -50%)", animationDelay: "1.4s", animationFillMode: "both", opacity: 0 }}
          />
        </>
      ) : null}

      {/* Subtle starlight glint on the Brass Telescope lens */}
      {isTelescope ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-[12%] left-[24%] text-[10px] text-[#FFF7C2] [text-shadow:0_0_5px_#FFE082] animate-[mw-ambient-glint_3.8s_ease-in-out_infinite]"
        >
          ✦
        </span>
      ) : null}

      {/* Gentle expanding ripples around the bobbing Duck Pond Floatie */}
      {isFloatie && slotKind === "pond" ? (
        <>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-[62%] left-1/2 h-[42%] w-[96%] rounded-[50%] border-[1.5px] border-white/75 animate-[mw-water-ripple_2.8s_ease-out_infinite]"
            style={{ transform: "translate(-50%, -50%)", animationFillMode: "both", opacity: 0 }}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-[62%] left-1/2 h-[42%] w-[96%] rounded-[50%] border-[1.5px] border-[#C9F4FA]/75 animate-[mw-water-ripple_2.8s_ease-out_infinite]"
            style={{ transform: "translate(-50%, -50%)", animationDelay: "1.4s", animationFillMode: "both", opacity: 0 }}
          />
        </>
      ) : null}

      {/* Floating pixel music notes when the Vinyl Record Player is spinning */}
      {recordSpinning ? (
        <>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -top-[8%] left-[38%] font-pixel text-[12px] text-terracotta [text-shadow:1px_1px_0_#FFF9E6] animate-[mw-note-float_2.1s_ease-out_infinite]"
            style={{ ["--dx" as string]: "10px" }}
          >
            ♪
          </span>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -top-[4%] left-[62%] font-pixel text-[11px] text-[#C99A1E] [text-shadow:1px_1px_0_#FFF9E6] animate-[mw-note-float_2.4s_ease-out_infinite]"
            style={{ animationDelay: "700ms", ["--dx" as string]: "-12px" }}
          >
            ♫
          </span>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -top-[10%] left-[52%] font-pixel text-[10px] text-sage-deep [text-shadow:1px_1px_0_#FFF9E6] animate-[mw-note-float_2.3s_ease-out_infinite]"
            style={{ animationDelay: "1350ms", ["--dx" as string]: "8px" }}
          >
            ♪
          </span>
        </>
      ) : null}

      {/* Visual sprite fills full square box; never intercepts pointer events directly */}
      <span className={`pointer-events-none block h-full w-full ${ambientClass}`}>
        <span
          key={`d-${jiggleKey}`}
          className={`block h-full w-full ${tapClass}`}
          style={{ filter: glowFilter }}
        >
          <PixelImg
            src={item.assetPath}
            alt={item.name}
            draggable={false}
            className="pixelated h-full w-full"
          />
        </span>
      </span>

      {/* Tight content-only hit button (rugs pass taps cleanly through to walkable floor & portals) */}
      {interactive ? (
        <button
          type="button"
          data-decor-hitbox={item.itemKey}
          onClick={(e) => {
            e.stopPropagation();
            onTap(item, room, slotId, anchor.x, anchor.bottom - anchor.size * COTTAGE_WH_RATIO * 0.4);
          }}
          aria-label={ariaLabel}
          title={item.name}
          className="pointer-events-auto absolute cursor-pointer outline-none focus-visible:rounded-lg focus-visible:ring-2 focus-visible:ring-yolk"
          style={{
            left: `${hitbox.left}%`,
            top: `${hitbox.top}%`,
            width: `${hitbox.width}%`,
            height: `${hitbox.height}%`,
          }}
        />
      ) : null}
    </div>
  );
});
