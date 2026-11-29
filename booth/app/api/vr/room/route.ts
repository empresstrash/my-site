import { cookies } from "next/headers";
import { cookieIsValid, VR_COOKIE } from "@/lib/vr/gate";
import { roomSnapshot } from "@/lib/vr/room-feed";

export const dynamic = "force-dynamic";

export async function GET() {
  const jar = await cookies();
  if (!cookieIsValid(jar.get(VR_COOKIE)?.value)) {
    return Response.json({ error: "locked" }, { status: 401, headers: { "cache-control": "private, no-store" } });
  }
  const room = roomSnapshot();
  return Response.json(
    { phase: room.phase, detail: room.detail, peers: room.peers, lines: room.lines },
    { headers: { "cache-control": "private, no-store" } },
  );
}
