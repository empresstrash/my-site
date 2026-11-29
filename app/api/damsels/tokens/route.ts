import { fetchDamselsCollection } from "@/lib/damsels/tokens";

export const revalidate = 1800;

export async function GET() {
  const data = await fetchDamselsCollection();
  return Response.json(data, {
    headers: {
      "Cache-Control": "public, max-age=300, s-maxage=1800, stale-while-revalidate=86400",
      "Vercel-CDN-Cache-Control": "public, s-maxage=1800, stale-while-revalidate=86400",
    },
  });
}
