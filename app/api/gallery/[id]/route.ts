import { loadGallery } from "@/lib/gallery/load";

export const dynamic = "force-static";
export const revalidate = 1800;

const HEADERS = {
  "Cache-Control": "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400",
  "Vercel-CDN-Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
};

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const gallery = await loadGallery(id);
  if (!gallery) return Response.json({ error: "Unknown gallery." }, { status: 404 });
  return Response.json({ gallery }, { headers: HEADERS });
}
