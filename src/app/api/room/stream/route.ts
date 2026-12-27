import { requirePartner } from "@/lib/server/http";
import { ApiError } from "@/lib/server/errors";
import { subscribeHouseStream } from "@/lib/server/realtime";
import { isRoomId, type RoomId } from "@/lib/room-slots";
import type { HouseRealtimeEvent } from "@/lib/api-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HEARTBEAT_MS = 25_000;

function formatSseFrame(event: HouseRealtimeEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

export async function GET(request: Request) {
  let member;
  try {
    member = await requirePartner();
  } catch (error) {
    if (error instanceof ApiError) {
      return new Response(JSON.stringify({ error: error.message }), {
        status: error.status,
        headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      });
    }
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  }

  const { searchParams } = new URL(request.url);
  const roomParam = searchParams.get("room");
  const initialRoom: RoomId = roomParam && isRoomId(roomParam) ? roomParam : "living";

  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const cleanup = () => {
        if (closed) return;
        closed = true;
        if (heartbeat) {
          clearInterval(heartbeat);
          heartbeat = null;
        }
        if (unsubscribe) {
          const fn = unsubscribe;
          unsubscribe = null;
          fn();
        }
        try {
          controller.close();
        } catch {
          // Stream already closed.
        }
      };

      const send = (event: HouseRealtimeEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(formatSseFrame(event)));
        } catch {
          cleanup();
        }
      };

      // Advise browser EventSource to reconnect quickly after transient drops.
      try {
        controller.enqueue(encoder.encode("retry: 2000\n\n"));
      } catch {
        cleanup();
        return;
      }

      unsubscribe = subscribeHouseStream(
        {
          memberId: member.id,
          houseId: member.houseId,
          slug: member.slug,
          name: member.name,
          avatarKey: member.avatarKey,
          room: initialRoom,
        },
        { send, close: cleanup },
      );

      heartbeat = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          cleanup();
        }
      }, HEARTBEAT_MS);

      request.signal.addEventListener("abort", cleanup, { once: true });
    },
    cancel() {
      if (heartbeat) {
        clearInterval(heartbeat);
        heartbeat = null;
      }
      if (unsubscribe) {
        const fn = unsubscribe;
        unsubscribe = null;
        fn();
      }
      closed = true;
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
