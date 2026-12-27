import type { Metadata } from "next";
import Link from "next/link";
import { JoinInviteForm } from "@/components/JoinInviteForm";
import type { InvitePreviewDTO } from "@/lib/api-types";
import { MS_PER_DAY } from "@/lib/game/time";
import { ApiError } from "@/lib/server/errors";
import { INVITE_INACTIVE_MESSAGE, getInvitePreview } from "@/lib/server/onboarding";

// Invites are single-use, so always read the live state.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "You're invited · MeAwake",
  robots: { index: false, follow: false },
};

export default async function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  let preview: InvitePreviewDTO | null = null;
  try {
    preview = await getInvitePreview(token);
  } catch (e) {
    // Unknown, used, or malformed tokens all read as an inactive invite.
    if (!(e instanceof ApiError && (e.status === 404 || e.status === 409))) throw e;
  }

  if (!preview) return <InactiveInvite />;

  const nowMs = Date.now();
  const daysLeft = preview.returnDate
    ? Math.max(0, Math.ceil((new Date(preview.returnDate).getTime() - nowMs) / MS_PER_DAY))
    : null;
  const chapterDay = Math.max(
    1,
    Math.floor(Math.max(0, nowMs - new Date(preview.tripStartDate).getTime()) / MS_PER_DAY) + 1,
  );

  return <JoinInviteForm token={token} preview={preview} daysLeft={daysLeft} chapterDay={chapterDay} />;
}

function InactiveInvite() {
  return (
    <main className="flex min-h-[calc(100dvh-var(--safe-top)-var(--safe-bottom))] items-center justify-center px-4 py-8">
      <div className="flex w-full max-w-[380px] flex-col items-center gap-3 rounded-[22px] border-2 border-ink bg-[#F4F7EF] px-5 pt-6 pb-5 text-center shadow-[0_5px_0_var(--color-ink)]">
        <img src="/assets/duck/egg-idle.png" alt="" className="pixelated h-24 w-24 opacity-80" />
        <h1 className="font-pixel text-[15px] leading-snug">{INVITE_INACTIVE_MESSAGE}</h1>
        <p className="text-[12px] font-bold leading-snug text-ink/65">
          It may have been used already, or a fresh link was made. Ask your housemate to copy the newest invite from the room.
        </p>
        <div className="mt-1 grid w-full grid-cols-2 gap-2">
          <Link
            href="/login"
            className="rounded-[11px] border-[1.5px] border-ink bg-butter py-2.5 text-[13px] font-extrabold shadow-[0_2px_0_var(--color-ink)] transition-transform duration-75 active:translate-y-[2px] active:shadow-none"
          >
            Sign in
          </Link>
          <Link
            href="/"
            className="rounded-[11px] border-[1.5px] border-ink bg-[#FFFDF5] py-2.5 text-[13px] font-extrabold shadow-[0_2px_0_var(--color-ink)] transition-transform duration-75 active:translate-y-[2px] active:shadow-none"
          >
            Go home
          </Link>
        </div>
      </div>
    </main>
  );
}
