import { fetchDamselsCollection } from "@/lib/damsels/tokens";

export const revalidate = 86400;

export async function GET() {
  const data = await fetchDamselsCollection();
  return Response.json(data, {
    headers: {
      "Cache-Control": "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800",
      "Vercel-CDN-Cache-Control": "public, s-maxage=86400, stale-while-revalidate=604800",
    },
  });
}
