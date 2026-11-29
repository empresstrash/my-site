import { cookies } from "next/headers";
import { cookieIsValid, VR_COOKIE } from "@/lib/vr/gate";

export async function POST(request: Request) {
  const jar = await cookies();
  if (!cookieIsValid(jar.get(VR_COOKIE)?.value)) {
    return Response.json({ error: "locked" }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as {
    text?: string;
    lines?: { id?: string; text?: string }[];
  } | null;
  const incoming = (Array.isArray(body?.lines) ? body.lines : [{ id: "one", text: body?.text }])
    .map((item) => ({ id: String(item?.id || "").slice(0, 80), text: String(item?.text || "").trim().slice(0, 500) }))
    .filter((item) => item.id && item.text)
    .slice(0, 40);
  return Response.json(
    { text: incoming[0]?.text || "", lines: incoming },
    { headers: { "cache-control": "private, no-store" } },
  );
}
