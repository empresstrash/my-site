import { loadGallery, loadGalleries } from "@/lib/gallery/load";
import type { GalleryPayload } from "@/lib/gallery/types";

export const revalidate = 3600;

/** The list is cached at the edge for an hour. The pictures themselves are not stored here. */

const ART_TTL = 60 * 60 * 1000;
const artCache = new Map<string, { at: number; gallery: GalleryPayload }>();
const ART_CACHE = {
  "Cache-Control": "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400",
  "Vercel-CDN-Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
};

export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("id");
  const now = Date.now();

  if (id) {
    const hit = artCache.get(id);
    const gallery = hit && now - hit.at < ART_TTL ? hit.gallery : await loadGallery(id);
    if (!gallery) return Response.json({ error: "Unknown gallery." }, { status: 404 });
    if (!hit || now - hit.at >= ART_TTL) artCache.set(id, { at: now, gallery });
    return Response.json({ gallery }, { headers: ART_CACHE });
  }

  const galleries = await loadGalleries();
  return Response.json({ galleries }, { headers: ART_CACHE });
}
