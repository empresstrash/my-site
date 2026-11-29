export function publicCache(seconds: number): Record<string, string> {
  const stale = Math.max(seconds * 6, 3600);
  return {
    "Cache-Control": `public, max-age=300, s-maxage=${seconds}, stale-while-revalidate=${stale}`,
    "Vercel-CDN-Cache-Control": `public, s-maxage=${seconds}, stale-while-revalidate=${stale}`,
  };
}
