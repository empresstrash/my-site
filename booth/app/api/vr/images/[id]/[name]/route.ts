import { currentSeat } from "@/lib/vr/gate";
import { imageJson, lockedResponse, openImage } from "@/lib/vr/image-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; name: string }> };

// The filename is part of the address so the headset sees a normal .png, .jpg, or .gif.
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
