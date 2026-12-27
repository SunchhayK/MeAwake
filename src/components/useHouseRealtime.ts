"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AvatarKey,
  HouseRealtimeEvent,
  HouseUpdateKind,
  LiveEmoteKind,
  LiveMemberPresence,
  PartnerSlug,
  PresenceActivity,
  RoomId,
  WingId,
} from "@/lib/api-types";
import { wingForRoom } from "@/lib/room-slots";

export type RealtimeConnectionState = "connecting" | "live" | "reconnecting" | "offline";

export interface IncomingHouseUpdate {
  revision: number;
  actorSlug: PartnerSlug;
  actorName: string;
  kind: HouseUpdateKind;
  summary?: string;
  room?: RoomId;
  petId?: string;
  celebrate?: boolean;
}

export interface IncomingEmote {
  id: number;
  actorSlug: PartnerSlug;
  actorName: string;
  actorAvatarKey: AvatarKey;
  emote: LiveEmoteKind;
  room: RoomId;
  wing: WingId;
}

export interface IncomingPetPat {
  key: number;
  actorSlug: PartnerSlug;
  actorName: string;
  petId: string;
  room: RoomId;
}

interface UseHouseRealtimeOptions {
  enabled: boolean;
  currentMemberId: string | null;
  currentSlug: PartnerSlug | null;
  initialRoom: RoomId;
  onHouseUpdate: (event: IncomingHouseUpdate) => void;
  onEmote: (emote: IncomingEmote) => void;
  onPetPat: (pat: IncomingPetPat) => void;
  onAuthLost: () => void;
}

const MAX_BACKOFF_MS = 15_000;
const FOCUS_DEBOUNCE_MS = 220;
const PET_PAT_THROTTLE_MS = 850;
const EMOTE_THROTTLE_MS = 500;

export function useHouseRealtime({
  enabled,
  currentMemberId,
  currentSlug,
  initialRoom,
  onHouseUpdate,
  onEmote,
  onPetPat,
  onAuthLost,
}: UseHouseRealtimeOptions) {
  const [connectionState, setConnectionState] = useState<RealtimeConnectionState>("connecting");
  const [partnerPresence, setPartnerPresence] = useState<LiveMemberPresence | null>(null);

  const onHouseUpdateRef = useRef(onHouseUpdate);
  onHouseUpdateRef.current = onHouseUpdate;
  const onEmoteRef = useRef(onEmote);
  onEmoteRef.current = onEmote;
  const onPetPatRef = useRef(onPetPat);
  onPetPatRef.current = onPetPat;
  const onAuthLostRef = useRef(onAuthLost);
  onAuthLostRef.current = onAuthLost;
  const currentMemberIdRef = useRef(currentMemberId);
  currentMemberIdRef.current = currentMemberId;
  const currentSlugRef = useRef(currentSlug);
  currentSlugRef.current = currentSlug;
  const initialRoomRef = useRef(initialRoom);
  initialRoomRef.current = initialRoom;

  const lastFocusSentRef = useRef<string>("");
  const focusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPatSentRef = useRef<number>(0);
  const lastEmoteSentRef = useRef<number>(0);

  useEffect(() => {
    if (!enabled || !currentMemberId || typeof window === "undefined" || typeof EventSource === "undefined") {
      setConnectionState("offline");
      return;
    }

    let es: EventSource | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    let disposed = false;

    const closeStream = () => {
      if (es) {
        es.close();
        es = null;
      }
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const connect = () => {
      if (disposed) return;
      if (document.visibilityState === "hidden") {
        setConnectionState("offline");
        return;
      }
      closeStream();
      setConnectionState(attempt === 0 ? "connecting" : "reconnecting");

      const url = `/api/room/stream?room=${encodeURIComponent(initialRoomRef.current)}`;
      const source = new EventSource(url, { withCredentials: true });
      es = source;

      source.onopen = () => {
        if (disposed) return;
        attempt = 0;
        setConnectionState("live");
      };

      const handleParsed = (raw: string) => {
        let ev: HouseRealtimeEvent;
        try {
          ev = JSON.parse(raw) as HouseRealtimeEvent;
        } catch {
          return;
        }
        const myId = currentMemberIdRef.current;
        const mySlug = currentSlugRef.current;
        if (ev.type === "snapshot") {
          const other = ev.members.find((m) => m.memberId !== myId && m.slug !== mySlug && m.online) ?? null;
          setPartnerPresence(other);
          return;
        }
        if (ev.type === "presence") {
          if (ev.member.memberId === myId || ev.member.slug === mySlug) return;
          setPartnerPresence(ev.member.online ? ev.member : null);
          return;
        }
        if (ev.type === "house_update") {
          onHouseUpdateRef.current({
            revision: ev.revision,
            actorSlug: ev.actorSlug,
            actorName: ev.actorName,
            kind: ev.kind,
            summary: ev.summary,
            room: ev.room,
            petId: ev.petId,
            celebrate: ev.celebrate,
          });
          return;
        }
        if (ev.type === "emote") {
          if (ev.actorSlug === mySlug) return;
          onEmoteRef.current({
            id: Date.now() + Math.random(),
            actorSlug: ev.actorSlug,
            actorName: ev.actorName,
            actorAvatarKey: ev.actorAvatarKey,
            emote: ev.emote,
            room: ev.room,
            wing: ev.wing,
          });
          return;
        }
        if (ev.type === "pet_pat") {
          if (ev.actorSlug === mySlug) return;
          onPetPatRef.current({
            key: Date.now() + Math.random(),
            actorSlug: ev.actorSlug,
            actorName: ev.actorName,
            petId: ev.petId,
            room: ev.room,
          });
        }
      };

      for (const eventName of ["snapshot", "presence", "house_update", "emote", "pet_pat"] as const) {
        source.addEventListener(eventName, (e) => {
          handleParsed((e as MessageEvent<string>).data);
        });
      }

      source.onerror = () => {
        if (disposed) return;
        source.close();
        if (es === source) es = null;
        if (document.visibilityState === "hidden") {
          setConnectionState("offline");
          return;
        }
        setConnectionState("reconnecting");
        const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(attempt, 4));
        attempt += 1;
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          connect();
        }, delay);
      };
    };

    connect();

    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        closeStream();
        setConnectionState("offline");
      } else {
        attempt = 0;
        lastFocusSentRef.current = "";
        connect();
      }
    };

    const onOnline = () => {
      if (document.visibilityState === "visible" && !es) {
        attempt = 0;
        connect();
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);

    return () => {
      disposed = true;
      closeStream();
      if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
    };
  }, [enabled, currentMemberId]);

  const postPresence = useCallback((payload: Record<string, unknown>) => {
    fetch("/api/room/presence", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: true,
    })
      .then((res) => {
        if (res.status === 401) onAuthLostRef.current();
      })
      .catch(() => {
        // Ephemeral presence updates fail silently on offline glitches.
      });
  }, []);

  const reportFocus = useCallback(
    (room: RoomId, wing: WingId, activity: PresenceActivity) => {
      if (!enabled || !currentMemberId) return;
      const sig = `${room}:${wing}:${activity}`;
      if (sig === lastFocusSentRef.current) return;
      if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
      focusTimerRef.current = setTimeout(() => {
        focusTimerRef.current = null;
        if (document.visibilityState === "hidden") return;
        lastFocusSentRef.current = sig;
        postPresence({ action: "focus", room, wing, activity });
      }, FOCUS_DEBOUNCE_MS);
    },
    [enabled, currentMemberId, postPresence],
  );

  const sendEmote = useCallback(
    (emote: LiveEmoteKind, room: RoomId, wing?: WingId): boolean => {
      if (!enabled || !currentMemberId) return false;
      const now = Date.now();
      if (now - lastEmoteSentRef.current < EMOTE_THROTTLE_MS) return false;
      lastEmoteSentRef.current = now;
      postPresence({ action: "emote", emote, room, wing: wing ?? wingForRoom(room) });
      return true;
    },
    [enabled, currentMemberId, postPresence],
  );

  const sendPetPat = useCallback(
    (petId: string, room: RoomId) => {
      if (!enabled || !currentMemberId) return;
      const now = Date.now();
      if (now - lastPatSentRef.current < PET_PAT_THROTTLE_MS) return;
      lastPatSentRef.current = now;
      postPresence({ action: "pet_pat", petId, room });
    },
    [enabled, currentMemberId, postPresence],
  );

  return {
    connectionState,
    isLive: connectionState === "live",
    partnerPresence,
    reportFocus,
    sendEmote,
    sendPetPat,
  };
}
