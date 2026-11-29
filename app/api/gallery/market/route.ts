import { loadGalleryMarket, type MarketItem } from "@/lib/gallery/load";

export const revalidate = 600;

/** Collector names and buy prices. Cached so a page view does not rerun the lookup. */

const marketCache = new Map<string, { at: number; items: MarketItem[] }>();

export async function GET(request: Request) {
  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  const tokenIds = (url.searchParams.get("tokens") ?? "")
    .split(",")
    .map((tokenId) => tokenId.trim())
    .filter(Boolean);
  if (!id) return Response.json({ error: "Missing gallery." }, { status: 400 });
  const cacheKey = `${id}:${[...tokenIds].sort().join(",")}`;

  const now = Date.now();
  const hit = marketCache.get(cacheKey);
  const headers = {
    "Cache-Control": "public, max-age=120, s-maxage=600, stale-while-revalidate=3600",
    "Vercel-CDN-Cache-Control": "public, s-maxage=600, stale-while-revalidate=3600",
  };
  if (hit && now - hit.at < 10 * 60 * 1000) {
    return Response.json({ id, items: hit.items }, { headers });
  }

  const items = await loadGalleryMarket(id, tokenIds);
  marketCache.set(cacheKey, { at: now, items });
  return Response.json({ id, items }, { headers });
}
