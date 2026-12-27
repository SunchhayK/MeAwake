import { NextResponse } from "next/server";
import { notFound } from "@/lib/server/errors";
import { handle, requirePartner } from "@/lib/server/http";
import { photoBelongsToMemberHouse } from "@/lib/server/room-state";
import { readUploadedPhoto } from "@/lib/server/uploads";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, ctx: { params: Promise<{ filename: string }> }) {
  return handle(async () => {
    const member = await requirePartner();
    const { filename } = await ctx.params;
    const ownsPhoto = await photoBelongsToMemberHouse(member, filename);
    if (!ownsPhoto) throw notFound("Photo not found.");

    const photo = await readUploadedPhoto(filename);
    if (!photo) throw notFound("Photo not found.");

    return new NextResponse(Buffer.from(photo.bytes), {
      status: 200,
      headers: {
        "Content-Type": photo.contentType,
        "Cache-Control": "private, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
}
