"use client";

import { useRef, useState } from "react";
import type {
  GiftKind,
  HiddenGiftSummaryDTO,
  MutationResponse,
  RoomId,
  RoomStateResponse,
} from "@/lib/api-types";
import { TREAT_META } from "@/lib/pets";
import { ROOMS, WINGS } from "@/lib/room-slots";
import { compressImage, dataUrlBytes } from "./ActionModals";
import { apiRequest, errorMessage, photoSrc } from "./api-client";
import { treatSpritePath } from "./PantryFeastSheet";
import { ConfettiBurst, ErrorNote, FieldLabel, PixelButton, inputClass } from "./pixel-ui";
import { playGiftChime, playTap } from "./sound-fx";

export interface GiftHotspotOption {
  room: RoomId;
  hotspotKey: string;
  label: string;
  icon: string;
}

export const GIFT_HOTSPOTS: readonly GiftHotspotOption[] = [
  { room: "living", hotspotKey: "plant", label: "1F Living Plant", icon: "🪴" },
  { room: "living", hotspotKey: "shelf", label: "1F Living Shelf", icon: "📚" },
  { room: "loft", hotspotKey: "desk", label: "2F Loft Desk", icon: "🪑" },
  { room: "loft", hotspotKey: "trunk", label: "2F Loft Trunk", icon: "🧳" },
  { room: "garden", hotspotKey: "pond_edge", label: "3F Pond Edge", icon: "🪷" },
  { room: "courtyard", hotspotKey: "mailbox", label: "1F Courtyard Mailbox", icon: "📬" },
  { room: "courtyard", hotspotKey: "doghouse", label: "1F Doghouse", icon: "🏡" },
  { room: "kitchen", hotspotKey: "counter", label: "2F Kitchen Counter", icon: "🍵" },
  { room: "observatory", hotspotKey: "telescope", label: "3F Telescope", icon: "🔭" },
];

function spotLabelFor(room: RoomId, hotspotKey: string): string {
  const match = GIFT_HOTSPOTS.find((s) => s.room === room && s.hotspotKey === hotspotKey);
  if (match) return `${match.icon} ${match.label}`;
  return `${ROOMS[room].label} · ${hotspotKey.replace(/_/g, " ")}`;
}

function partnerNameFor(room: RoomStateResponse, slug: "you" | "partner"): string {
  return slug === "you" ? room.partners.you.name : room.partners.partner.name;
}

function otherPartnerFirst(room: RoomStateResponse): string {
  const name = room.currentPartner.slug === "you" ? room.partners.partner.name : room.partners.you.name;
  return name.split(/\s+/)[0] || name;
}

export function HideGiftSheet({
  room,
  initialRoom,
  initialHotspot,
  revealedGift,
  onMutation,
  onAuthError,
  onClose,
}: {
  room: RoomStateResponse;
  initialRoom?: RoomId;
  initialHotspot?: string;
  revealedGift?: HiddenGiftSummaryDTO | null;
  onMutation: (res: MutationResponse) => void;
  onAuthError: (e: unknown) => boolean;
  onClose: () => void;
}) {
  // Revealed gift mode
  if (revealedGift) {
    const senderName = partnerNameFor(room, revealedGift.fromSlug);
    const spotLabel = spotLabelFor(revealedGift.room, revealedGift.hotspotKey);
    return (
      <div className="relative flex flex-col gap-3.5 px-3 pt-3 pb-6">
        <ConfettiBurst count={24} originY="28%" />
        <section className="relative flex flex-col items-center rounded-[16px] border-2 border-ink bg-butter px-4 pt-4 pb-4 text-center shadow-[0_3px_0_var(--color-ink)]">
          <span className="text-[28px]" aria-hidden="true">
            🎁
          </span>
          <p className="mt-1 font-pixel text-[11px] text-ink/70 uppercase">Surprise Found!</p>
          <h3 className="mt-0.5 font-pixel text-[15px] text-ink">
            From {senderName}
          </h3>
          <p className="mt-1 rounded-full border-[1.5px] border-ink bg-cream px-2.5 py-0.5 text-[10.5px] font-extrabold text-ink">
            Tucked in {spotLabel}
          </p>

          {revealedGift.kind === "photo" && revealedGift.photoKey ? (
            <div className="mt-3 w-[84%] rotate-[-1deg] rounded-[4px] border-[1.5px] border-ink bg-white p-2 pb-6 shadow-[0_3px_0_var(--color-ink)]">
              <div className="aspect-[4/3] overflow-hidden rounded-[2px] bg-sage-mist">
                <img
                  src={photoSrc(revealedGift.photoKey)}
                  alt="Hidden gift snapshot"
                  className="h-full w-full object-cover"
                />
              </div>
              {revealedGift.note ? (
                <p className="mt-2 text-[12px] font-bold text-ink/85">{revealedGift.note}</p>
              ) : null}
            </div>
          ) : null}

          {revealedGift.kind === "treat" && revealedGift.treatType ? (
            <div className="mt-3 flex flex-col items-center rounded-[12px] border-[1.5px] border-ink bg-[#FFFDF5] px-5 py-3">
              <img
                src={treatSpritePath(revealedGift.treatType)}
                alt={TREAT_META[revealedGift.treatType].label}
                draggable={false}
                className="pixelated h-16 w-16"
              />
              <p className="mt-1 font-pixel text-[12px] text-ink">
                {TREAT_META[revealedGift.treatType].label}
              </p>
              {revealedGift.note ? (
                <p className="mt-1.5 text-[12px] font-semibold text-ink/80 whitespace-pre-wrap">
                  &ldquo;{revealedGift.note}&rdquo;
                </p>
              ) : null}
            </div>
          ) : null}

          {revealedGift.kind === "note" && revealedGift.note ? (
            <div className="mt-3 w-full rounded-[12px] border-[1.5px] border-ink bg-[#FFFDF5] px-3.5 py-3 text-left">
              <p className="text-[13px] leading-snug font-semibold text-ink whitespace-pre-wrap">
                {revealedGift.note}
              </p>
            </div>
          ) : null}
        </section>

        <PixelButton tone="sage" className="w-full py-2.5 text-[13px]" onClick={onClose}>
          Keep in Memories 💛
        </PixelButton>
      </div>
    );
  }

  return (
    <HideGiftForm
      room={room}
      initialRoom={initialRoom}
      initialHotspot={initialHotspot}
      onMutation={onMutation}
      onAuthError={onAuthError}
      onClose={onClose}
    />
  );
}

function resolveInitialSpot(
  initialRoom?: RoomId,
  initialHotspot?: string,
): { room: RoomId; hotspotKey: string } {
  if (initialRoom && initialHotspot) {
    const exact = GIFT_HOTSPOTS.find(
      (s) => s.room === initialRoom && s.hotspotKey === initialHotspot,
    );
    if (exact) return { room: exact.room, hotspotKey: exact.hotspotKey };
    return { room: initialRoom, hotspotKey: initialHotspot };
  }
  if (initialHotspot) {
    const byKey = GIFT_HOTSPOTS.find((s) => s.hotspotKey === initialHotspot);
    if (byKey) return { room: byKey.room, hotspotKey: byKey.hotspotKey };
  }
  if (initialRoom) {
    const byRoom = GIFT_HOTSPOTS.find((s) => s.room === initialRoom);
    if (byRoom) return { room: byRoom.room, hotspotKey: byRoom.hotspotKey };
  }
  return { room: GIFT_HOTSPOTS[0]!.room, hotspotKey: GIFT_HOTSPOTS[0]!.hotspotKey };
}

function HideGiftForm({
  room,
  initialRoom,
  initialHotspot,
  onMutation,
  onAuthError,
  onClose,
}: {
  room: RoomStateResponse;
  initialRoom?: RoomId;
  initialHotspot?: string;
  onMutation: (res: MutationResponse) => void;
  onAuthError: (e: unknown) => boolean;
  onClose: () => void;
}) {
  const initialSpot = resolveInitialSpot(initialRoom, initialHotspot);
  const [spotRoom, setSpotRoom] = useState<RoomId>(initialSpot.room);
  const [hotspotKey, setHotspotKey] = useState<string>(initialSpot.hotspotKey);
  const [kind, setKind] = useState<GiftKind>("note");
  const [note, setNote] = useState("");
  const [treatId, setTreatId] = useState<string>(() => room.pantryTreats[0]?.id ?? "");
  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const otherFirst = otherPartnerFirst(room);
  const activeTreatId = room.pantryTreats.some((t) => t.id === treatId)
    ? treatId
    : (room.pantryTreats[0]?.id ?? "");

  const myHiddenGifts = room.hiddenGifts.filter((g) => !g.isForViewer && !g.foundAt);
  const waitingForMeCount = room.hiddenGifts.filter((g) => g.isForViewer && !g.foundAt).length;

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setProcessing(true);
    setError(null);
    try {
      setPhotoDataUrl(await compressImage(file));
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setProcessing(false);
    }
  };

  const canSubmit =
    !busy &&
    !processing &&
    (kind === "note"
      ? note.trim().length > 0
      : kind === "treat"
        ? Boolean(activeTreatId)
        : Boolean(photoDataUrl));

  const submit = async () => {
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const body = {
        room: spotRoom,
        hotspotKey,
        kind,
        note: note.trim() || null,
        photoDataUrl: kind === "photo" ? photoDataUrl : null,
        treatId: kind === "treat" ? activeTreatId : null,
      };
      const res = await apiRequest<{
        gift: HiddenGiftSummaryDTO;
        feedback: MutationResponse["feedback"];
        state: RoomStateResponse;
      }>("/api/gifts", "POST", body);
      playGiftChime();
      setNote("");
      setPhotoDataUrl(null);
      setSuccessMsg(res.feedback.message);
      onMutation({ feedback: res.feedback, state: res.state });
    } catch (e) {
      if (!onAuthError(e)) setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const sizeKb = photoDataUrl ? Math.round(dataUrlBytes(photoDataUrl) / 1024) : 0;

  return (
    <div className="flex flex-col gap-3.5 px-3 pt-3 pb-6">
      {waitingForMeCount > 0 ? (
        <p className="rounded-[12px] border-[1.5px] border-ink bg-butter px-3 py-2 text-[11.5px] font-extrabold text-ink">
          ✨ Psst! {waitingForMeCount} surprise{waitingForMeCount === 1 ? " is" : "s are"} wiggling
          somewhere in the house for you!
        </p>
      ) : null}

      {successMsg ? (
        <p
          role="status"
          className="rounded-[12px] border-[1.5px] border-ink bg-sage px-3 py-2 text-[11.5px] font-extrabold text-ink shadow-[0_2px_0_var(--color-ink)]"
        >
          🎁 {successMsg}
        </p>
      ) : null}

      {/* Hiding spot picker across BOTH wings */}
      <section>
        <FieldLabel>1. Pick a Hiding Spot</FieldLabel>
        <div className="grid grid-cols-2 gap-1.5">
          {GIFT_HOTSPOTS.map((spot) => {
            const active = spotRoom === spot.room && hotspotKey === spot.hotspotKey;
            const wingShort = WINGS[ROOMS[spot.room].wing].shortLabel;
            return (
              <button
                key={`${spot.room}:${spot.hotspotKey}`}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  playTap();
                  setSpotRoom(spot.room);
                  setHotspotKey(spot.hotspotKey);
                }}
                className={`flex items-center gap-1.5 rounded-[11px] border-[1.5px] border-ink px-2 py-2 text-left transition active:translate-y-[2px] active:shadow-none ${
                  active
                    ? "bg-butter shadow-[0_2px_0_var(--color-ink)]"
                    : "bg-[#FFFDF5] shadow-[0_2px_0_var(--color-ink)] hover:bg-[#FFF5D6]"
                }`}
              >
                <span className="text-sm leading-none" aria-hidden="true">
                  {spot.icon}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-[10.5px] leading-tight font-extrabold text-ink">
                    {spot.label}
                  </p>
                  <p className="text-[9px] font-bold text-ink/55">{wingShort}</p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Kind tabs */}
      <section>
        <FieldLabel>2. What are you hiding?</FieldLabel>
        <div className="grid grid-cols-3 gap-1.5">
          {(
            [
              ["note", "💌", "Note"],
              ["treat", "🍪", "Treat"],
              ["photo", "📸", "Photo"],
            ] as const
          ).map(([k, icon, label]) => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              onClick={() => {
                playTap();
                setKind(k);
                setError(null);
              }}
              className={`flex items-center justify-center gap-1.5 rounded-[11px] border-[1.5px] border-ink py-2 text-[12px] font-extrabold transition ${
                kind === k
                  ? "bg-sage shadow-[0_2px_0_var(--color-ink)]"
                  : "bg-[#FFFDF5] text-ink/75"
              }`}
            >
              <span aria-hidden="true">{icon}</span>
              {label}
            </button>
          ))}
        </div>
      </section>

      {/* Kind payload form */}
      <section className="rounded-[14px] border-2 border-ink bg-[#FFFDF5] p-3 shadow-[0_2px_0_var(--color-ink)]">
        {kind === "note" ? (
          <div>
            <FieldLabel htmlFor="gift-note">1-line note or mini letter</FieldLabel>
            <textarea
              id="gift-note"
              className={`${inputClass} min-h-[82px] resize-none`}
              value={note}
              maxLength={500}
              placeholder={`Leave a tiny surprise note for ${otherFirst}…`}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
        ) : null}

        {kind === "treat" ? (
          <div className="flex flex-col gap-2.5">
            {room.pantryTreats.length === 0 ? (
              <p className="py-3 text-center text-[11.5px] font-bold text-ink/60">
                Your pantry is empty! Drop a photo, prompt, or full bowl to earn a treat first.
              </p>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-1.5">
                  {room.pantryTreats.map((treat) => {
                    const active = activeTreatId === treat.id;
                    return (
                      <button
                        key={treat.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          playTap();
                          setTreatId(treat.id);
                        }}
                        className={`flex flex-col items-center gap-0.5 rounded-[10px] border-[1.5px] border-ink p-1.5 transition ${
                          active
                            ? "bg-butter shadow-[0_2px_0_var(--color-ink)]"
                            : "bg-cream hover:bg-[#FFF5D6]"
                        }`}
                      >
                        <img
                          src={treatSpritePath(treat.treatType)}
                          alt={TREAT_META[treat.treatType].label}
                          draggable={false}
                          className="pixelated h-9 w-9"
                        />
                        <span className="max-w-full truncate text-[9.5px] font-extrabold text-ink">
                          {TREAT_META[treat.treatType].label}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div>
                  <FieldLabel htmlFor="gift-treat-note">Short note (optional)</FieldLabel>
                  <input
                    id="gift-treat-note"
                    className={inputClass}
                    value={note}
                    maxLength={500}
                    placeholder="Saved this bite just for you!"
                    onChange={(e) => setNote(e.target.value)}
                  />
                </div>
              </>
            )}
          </div>
        ) : null}

        {kind === "photo" ? (
          <div className="flex flex-col gap-2.5">
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={(e) => void onFile(e.target.files?.[0])}
              aria-label="Choose a surprise photo"
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="mx-auto w-[78%] rotate-[-1deg] rounded-[4px] border-[1.5px] border-ink bg-white p-2 pb-6 shadow-[0_3px_0_var(--color-ink)] transition active:translate-y-[2px] active:shadow-none"
            >
              <div className="grid aspect-[4/3] w-full place-items-center overflow-hidden rounded-[2px] bg-sage-mist">
                {photoDataUrl ? (
                  <img
                    src={photoDataUrl}
                    alt="Surprise photo preview"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="text-center text-[11.5px] font-bold text-ink/60">
                    {processing ? "Shrinking photo…" : "📷 Tap to pick a snapshot"}
                  </span>
                )}
              </div>
              {photoDataUrl ? (
                <p className="mt-1.5 text-center text-[10px] font-bold text-ink/55">
                  Compressed to ~{sizeKb} KB · tap to swap
                </p>
              ) : null}
            </button>
            <div>
              <FieldLabel htmlFor="gift-photo-note">Caption (optional)</FieldLabel>
              <input
                id="gift-photo-note"
                className={inputClass}
                value={note}
                maxLength={500}
                placeholder="Found this and thought of you!"
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
          </div>
        ) : null}
      </section>

      <ErrorNote message={error} />
      <PixelButton
        tone="butter"
        className="w-full py-2.5 text-[13px]"
        disabled={!canSubmit}
        onClick={() => void submit()}
        data-hide-gift-submit="true"
      >
        {busy ? "Hiding…" : `Hide Surprise for ${otherFirst} 🎁`}
      </PixelButton>

      {/* Currently hidden gifts waiting to be found */}
      <section className="rounded-[14px] border-[1.5px] border-ink bg-cream p-3">
        <h3 className="mb-1.5 text-[11px] font-extrabold tracking-wide text-ink/65 uppercase">
          Waiting for {otherFirst} to find ({myHiddenGifts.length})
        </h3>
        {myHiddenGifts.length === 0 ? (
          <p className="text-[11px] font-semibold text-ink/55">
            No hidden gifts waiting right now.
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {myHiddenGifts.map((gift) => (
              <li
                key={gift.id}
                className="flex items-center gap-2 rounded-[10px] border border-ink/35 bg-[#FFFDF5] px-2.5 py-1.5"
              >
                {gift.kind === "treat" && gift.treatType ? (
                  <img
                    src={treatSpritePath(gift.treatType)}
                    alt=""
                    draggable={false}
                    className="pixelated h-7 w-7 shrink-0"
                  />
                ) : (
                  <span className="text-base" aria-hidden="true">
                    {gift.kind === "photo" ? "📸" : "💌"}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11px] font-extrabold text-ink">
                    {spotLabelFor(gift.room, gift.hotspotKey)}
                  </p>
                  <p className="truncate text-[10px] font-semibold text-ink/60">
                    {gift.kind === "treat" && gift.treatType
                      ? TREAT_META[gift.treatType].label
                      : gift.note
                        ? gift.note
                        : gift.kind === "photo"
                          ? "Hidden snapshot"
                          : "Hidden note"}
                  </p>
                </div>
                <span className="rounded bg-butter px-1.5 py-0.5 text-[9.5px] font-black text-ink">
                  Hidden
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <PixelButton tone="cream" className="w-full py-2 text-[12px]" onClick={onClose}>
        Close
      </PixelButton>
    </div>
  );
}
