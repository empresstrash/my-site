import { currentSeat } from "@/lib/vr/gate";
import { deleteBlobImage, deleteLocalImage, imageJson, imageStorageMode, lockedResponse, openImage } from "@/lib/vr/image-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
  const denied = await lockedResponse();
  if (denied) return denied;
  const seat = await currentSeat();
  if (!seat) return imageJson({ error: "The booth is locked." }, 401);
  const { id } = await context.params;
  try {
    return await openImage(id, seat);
  } catch {
    return imageJson({ error: "That image did not open." }, 502);
  }
}

export async function DELETE(_request: Request, context: Context) {
  const denied = await lockedResponse();
  if (denied) return denied;
  const seat = await currentSeat();
  if (!seat) return imageJson({ error: "The booth is locked." }, 401);
  const { id } = await context.params;
  const mode = imageStorageMode();
  try {
    const removed = mode === "blob" ? await deleteBlobImage(id, seat) : mode === "file" ? await deleteLocalImage(id, seat) : "missing";
    if (removed === "forbidden") return imageJson({ error: "You can only remove an image you added." }, 403);
    if (removed !== "ok") return imageJson({ error: "That image is gone." }, 404);
    return imageJson({ ok: true });
  } catch {
    return imageJson({ error: "That image did not get removed." }, 502);
  }
}
