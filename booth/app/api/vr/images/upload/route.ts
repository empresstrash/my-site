import { presignUrl } from "@vercel/blob";
import { currentSeat } from "@/lib/vr/gate";
import { imageJson, imageStorageMode, lockedResponse, prepareBlobUpload } from "@/lib/vr/image-store";
import { rateLimit } from "@/lib/vr/throttle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The booth lists files by prefix, so it does not use the Blob upload webhook.
// A signed PUT URL is enough, and it works with the store's read-write token.
export async function POST(request: Request) {
  const denied = await lockedResponse();
  if (denied) return denied;
  if (imageStorageMode() !== "blob") return imageJson({ error: "Use the image uploader." }, 409);
  const seat = await currentSeat();
  if (!seat) return imageJson({ error: "The booth is locked." }, 401);
  if (rateLimit(`upload:${seat}`, 12, 10 * 60 * 1000)) return imageJson({ error: "Wait a moment before adding more." }, 429);
  const body = (await request.json().catch(() => null)) as { name?: string } | null;
  const name = body?.name;
  if (!name) return imageJson({ error: "Upload did not start." }, 400);

  try {
    const { pathname, token, urlOptions } = await prepareBlobUpload(seat, name);
    const { presignedUrl } = await presignUrl(token, {
      access: "private",
      operation: "put",
      pathname,
      ...urlOptions,
    });
    return imageJson({ url: presignedUrl });
  } catch (error) {
    const message = error instanceof Error && error.message ? error.message : "Upload did not start.";
    const status = message === "The booth is locked." ? 401 : 400;
    return imageJson({ error: message }, status);
  }
}
