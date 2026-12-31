"use client";

import { memo, useEffect, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import type { PetSpecies } from "@/lib/pets";
import type { PetStage } from "@/lib/game/progression";
import type { Facing } from "./duck-ai";
import { PixelImg } from "./pixel-ui";
import {
  FITTED_WEARABLE_STYLE,
  HAT_FIT,
  anchorStyle,
  companionBabySleepEyelids,
  duckSleepEyelids,
  fittedWearablePath,
  hatKindFromAsset,
  petAnchorAt,
  petHatStyle,
  petHeadCenterPct,
  petHitboxPct,
  petSpritePath,
  sortWearablesForRender,
  type HatKind,
  type PetSpritePose,
  type SleepEyelidSpec,
} from "./sprite-layout";

export interface PetWearableInput {
  id: string;
  assetPath: string;
  kind?: HatKind | null;
}

export interface PetActorHeart {
  id: number;
  x: number;
  y: number;
  drift: number;
}

export interface PetActorViewProps {
  species: PetSpecies;
  coat?: string | null;
  stage: string;
  pose: PetSpritePose;
  facing: Facing;
  x: number;
  bottom: number;
  zIndex?: number;
  name?: string;
  hatching?: boolean;
  sleepy?: boolean;
  hibernating?: boolean;
  radiant?: boolean;
  reducedMotion?: boolean;
  isWalking?: boolean;
  isZooming?: boolean;
  isClimbing?: boolean;
  isNapping?: boolean;
  /** True only when physically tucked inside the 1F straw bed basket (applies bed immersion clip). */
  isInBed?: boolean;
  isSwimming?: boolean;
  hopKey?: number;
  motionClassName?: string;
  decorateMode?: boolean;
  equippedHats?: readonly PetWearableInput[];
  hearts?: readonly PetActorHeart[];
  showShadow?: boolean;
  showZzz?: boolean;
  testIdPrefix?: string;
  outerRef?: RefObject<HTMLDivElement | null>;
  ariaLabel?: string;
  onPointerDown?: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerMove?: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerUp?: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerCancel?: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  onClick?: () => void;
  children?: ReactNode;
}

export interface ResolveWearablesOptions {
  isNapping?: boolean;
  isSwimming?: boolean;
}

export interface RenderableWearable {
  id: string;
  assetPath: string;
  renderSrc: string;
  fitted: boolean;
  kind: HatKind;
  style: CSSProperties;
}

/**
 * Resolves and orders equipped wearables for any pet actor:
 * neckwear (`scarf`, `bow`) always renders UNDER headwear, uses per-species/pose
 * 256x304 pre-fitted overlays when available, and hides neckwear cleanly while
 * sleeping, napping, or swimming so curled/immersed sprites never clip.
 */
export function resolveRenderableWearables(
  species: PetSpecies,
  stage: string,
  pose: PetSpritePose,
  equippedHats: readonly PetWearableInput[] = [],
  hatching = false,
  options: ResolveWearablesOptions = {},
): RenderableWearable[] {
  if (hatching || (species === "duck" && stage === "egg")) return [];
  const hideNeckwear = pose === "sleep" || Boolean(options.isNapping) || Boolean(options.isSwimming);
  const parsed = equippedHats
    .map((item) => ({
      id: item.id,
      assetPath: item.assetPath,
      kind: item.kind ?? hatKindFromAsset(item.assetPath),
    }))
    .filter((entry): entry is { id: string; assetPath: string; kind: HatKind } => entry.kind !== null)
    .filter((entry) => !(hideNeckwear && HAT_FIT[entry.kind].slot === "neck"));

  return sortWearablesForRender(parsed)
    .map((entry) => {
      const fittedSrc = fittedWearablePath(species, stage, pose, entry.kind);
      if (fittedSrc) {
        return {
          ...entry,
          renderSrc: fittedSrc,
          fitted: true,
          style: FITTED_WEARABLE_STYLE,
        };
      }
      const style = petHatStyle(species, stage, pose, entry.kind);
      if (!style) return null;
      return { ...entry, renderSrc: entry.assetPath, fitted: false, style };
    })
    .filter((entry): entry is RenderableWearable => entry !== null);
}

function SleepEyelids({ spec }: { spec: SleepEyelidSpec }) {
  const pct = (v: number) => `${(v / 256) * 100}%`;
  const eyeStyle = (e: { cx: number; cy: number; rx: number; ry: number }, bg: string) => ({
    left: pct(e.cx - e.rx),
    top: pct(e.cy - e.ry),
    width: pct(e.rx * 2),
    height: pct(e.ry * 2),
    backgroundColor: bg,
    borderBottomColor: spec.lidColor,
  });
  return (
    <span aria-hidden="true" className="pointer-events-none absolute inset-0 block">
      <span
        className="absolute rounded-[50%] border-b-[2px] border-ink"
        style={eyeStyle(spec.leftEye, spec.leftFeatherColor ?? spec.featherColor)}
      />
      <span
        className="absolute rounded-[50%] border-b-[2px] border-ink"
        style={eyeStyle(spec.rightEye, spec.featherColor)}
      />
    </span>
  );
}

/**
 * Clip path for duck immersion in the 3F pond or 1F straw bed.
 * Negative top/side insets clip only the submerged bottom pixels while keeping
 * tall headwear (chef hat, crown, beanie, sprout, flower crown, beret) intact.
 */
export function petImmersionClipPath(inPond: boolean, inBed: boolean): string | undefined {
  if (inBed) return "inset(-75% -40% 28% -40%)";
  if (inPond) return "inset(-75% -40% 22% -40%)";
  return undefined;
}

/**
 * Subtle CSS filter applied only to the duck base sprite (never wearables) so
 * cream and mallard coats read distinctly from the default butter coat.
 */
export function duckCoatFilter(species: PetSpecies, coat?: string | null): string | undefined {
  if (species !== "duck") return undefined;
  if (coat === "cream") return "brightness(1.06) saturate(0.68)";
  if (coat === "mallard") return "hue-rotate(16deg) saturate(1.12) contrast(1.03)";
  return undefined;
}

const preloadedOverlayUrls = new Set<string>();

function preloadFittedOverlays(
  species: PetSpecies,
  stage: string,
  equippedHats: readonly PetWearableInput[],
  hatching: boolean,
): void {
  if (typeof window === "undefined" || typeof window.Image === "undefined") return;
  if (hatching || (species === "duck" && stage === "egg") || equippedHats.length === 0) return;
  const poses: readonly PetSpritePose[] =
    species === "duck" ? ["idle", "happy"] : ["idle", "happy", "move", "sleep"];
  for (const item of equippedHats) {
    const kind = item.kind ?? hatKindFromAsset(item.assetPath);
    if (!kind) continue;
    for (const poseOpt of poses) {
      const pngPath = fittedWearablePath(species, stage, poseOpt, kind);
      if (!pngPath) continue;
      const webpPath = `${pngPath.slice(0, -4)}.webp`;
      if (preloadedOverlayUrls.has(webpPath)) continue;
      preloadedOverlayUrls.add(webpPath);
      const img = new window.Image();
      img.decoding = "async";
      img.src = webpPath;
    }
  }
}

/**
 * Reusable pixel-art actor for any MeAwake pet (Duck, Cat, Bunny, Frog, Corgi).
 * Uses `overflow-visible` so tall hats sit cleanly above the 256x256 frame.
 */
export const PetActorView = memo(function PetActorView({
  species,
  coat,
  stage,
  pose,
  facing,
  x,
  bottom,
  zIndex,
  name,
  hatching = false,
  sleepy = false,
  hibernating = false,
  radiant = false,
  reducedMotion = false,
  isWalking = false,
  isZooming = false,
  isClimbing = false,
  isNapping = false,
  isInBed,
  isSwimming = false,
  hopKey = 0,
  motionClassName = "",
  decorateMode = false,
  equippedHats = [],
  hearts = [],
  showShadow = true,
  showZzz = sleepy,
  testIdPrefix,
  outerRef,
  ariaLabel,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onClick,
  children,
}: PetActorViewProps) {
  const effectiveStage = hatching ? "egg" : stage;
  const isEgg = species === "duck" && effectiveStage === "egg";
  const inBed = isInBed ?? isNapping;

  useEffect(() => {
    preloadFittedOverlays(species, effectiveStage, equippedHats, hatching);
  }, [species, effectiveStage, equippedHats, hatching]);

  const anchor = petAnchorAt(species, effectiveStage, x, bottom);
  const hitbox = petHitboxPct(species, effectiveStage, pose);
  const hitboxLeftPct =
    !isEgg && !hatching && facing === "right" ? 100 - hitbox.left - hitbox.width : hitbox.left;
  const flipStyle = !isEgg && !hatching && facing === "right" ? "scaleX(-1)" : undefined;
  const head = petHeadCenterPct(species, effectiveStage, pose);
  const spriteSrc = petSpritePath(species, coat, effectiveStage, pose, hatching);

  // Duck and baby companions use eyelid overlays on idle sprites; grown companions have native sleep sprites.
  const sleepEyelids =
    !isEgg && !hatching && (sleepy || pose === "sleep") && pose !== "happy"
      ? species === "duck"
        ? duckSleepEyelids(effectiveStage as PetStage)
        : effectiveStage === "baby"
          ? companionBabySleepEyelids(species, coat)
          : null
      : null;

  const wearables = resolveRenderableWearables(
    species,
    effectiveStage,
    pose,
    equippedHats,
    hatching,
    { isNapping: isNapping || inBed, isSwimming },
  );
  const label = ariaLabel ?? (isEgg ? "Tap or rub the egg" : `Pet ${name ?? species}`);
  const immersionClip = petImmersionClipPath(isSwimming, inBed);
  const baseCoatFilter = duckCoatFilter(species, coat);

  return (
    <div
      ref={outerRef}
      data-pet-root={testIdPrefix ?? species}
      data-pet-species={species}
      data-pet-pose={pose}
      data-pet-climbing={isClimbing ? "true" : "false"}
      className="pointer-events-none absolute aspect-square overflow-visible transition-opacity duration-200"
      style={{ ...anchorStyle(anchor), zIndex }}
    >
      {showShadow && !inBed && !isSwimming ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-[1%] left-1/2 h-[9%] w-[52%] rounded-[50%] bg-ink/15 transition-transform duration-150"
          style={{
            transform: `translateX(-50%) scale(${isWalking || isZooming || isClimbing ? 0.9 : 1})`,
          }}
        />
      ) : null}

      <span
        key={`hop-${hopKey}-${hatching ? "h" : "n"}`}
        className={`pointer-events-none absolute inset-0 block origin-bottom overflow-visible ${motionClassName}`}
        style={
          species === "duck" && inBed
            ? reducedMotion
              ? { transform: "translateY(15%) scale(0.92, 0.80)", clipPath: immersionClip }
              : { clipPath: immersionClip }
            : immersionClip
              ? { clipPath: immersionClip }
              : undefined
        }
      >
        <span
          className={`absolute inset-0 block overflow-visible ${
            radiant && !isEgg ? "animate-[mw-glow_2.4s_ease-in-out_infinite]" : ""
          }`}
          style={{ transform: flipStyle }}
        >
          <PixelImg
            src={spriteSrc}
            alt=""
            draggable={false}
            onContextMenu={(e) => e.preventDefault()}
            className={`mw-no-callout pixelated absolute inset-0 h-full w-full select-none ${
              hibernating && sleepy ? "saturate-[.75]" : ""
            }`}
            style={{ WebkitTouchCallout: "none", filter: baseCoatFilter }}
          />
          {sleepEyelids ? <SleepEyelids spec={sleepEyelids} /> : null}
          {wearables.map((w) => (
            <PixelImg
              key={w.id}
              data-pet-wearable={w.kind}
              src={w.renderSrc}
              alt=""
              draggable={false}
              onContextMenu={(e) => e.preventDefault()}
              className={`mw-no-callout pixelated absolute select-none ${w.fitted ? "" : "aspect-square"}`}
              style={{ ...w.style, WebkitTouchCallout: "none" }}
            />
          ))}
        </span>
      </span>

      <button
        type="button"
        data-pet-hitbox={testIdPrefix ?? species}
        tabIndex={decorateMode ? -1 : 0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onClick={onClick}
        aria-label={label}
        className={`absolute cursor-pointer touch-none outline-none focus-visible:rounded-full focus-visible:ring-2 focus-visible:ring-yolk ${
          decorateMode ? "pointer-events-none" : "pointer-events-auto"
        }`}
        style={{
          left: `${hitboxLeftPct}%`,
          top: `${hitbox.top}%`,
          width: `${hitbox.width}%`,
          height: `${hitbox.height}%`,
        }}
      />

      {radiant && !isEgg ? (
        <span aria-hidden="true" className="pointer-events-none absolute inset-0">
          {[
            { left: "12%", top: "14%", delay: "0s" },
            { left: "82%", top: "20%", delay: ".4s" },
            { left: "22%", top: "6%", delay: ".8s" },
          ].map((s, i) => (
            <span
              key={i}
              className="absolute text-[10px] text-yolk animate-[mw-sparkle_2s_ease-in-out_infinite] [text-shadow:0_0_2px_#fff]"
              style={{ left: s.left, top: s.top, animationDelay: s.delay }}
            >
              ✦
            </span>
          ))}
        </span>
      ) : null}

      {showZzz ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute animate-[mw-zzz_2.4s_ease-out_infinite] font-pixel text-[10px] text-ink/70"
          style={{
            left: `${facing === "right" ? 100 - head.x : head.x}%`,
            top: `${Math.max(0, head.y - (isNapping || pose === "sleep" ? 10 : 18))}%`,
          }}
        >
          zZ
        </span>
      ) : null}

      {hearts.map((h) => (
        <span
          key={h.id}
          aria-hidden="true"
          className="pointer-events-none absolute animate-[mw-heart_1.1s_ease-out_forwards] text-[clamp(12px,3.6vw,16px)] text-terracotta"
          style={{ left: `${h.x}%`, top: `${h.y}%`, ["--drift" as string]: `${h.drift}px` }}
        >
          ♥
        </span>
      ))}

      {children}
    </div>
  );
});
