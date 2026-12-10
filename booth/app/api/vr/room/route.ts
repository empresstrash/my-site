import { cookies } from "next/headers";
import { cookieIsValid, VR_COOKIE } from "@/lib/vr/gate";
import { roomSnapshot } from "@/lib/vr/room-feed";
import { feedLimited } from "@/lib/vr/throttle";

export const dynamic = "force-dynamic";
export const maxDuration = 15;

export async function GET(request: Request) {
  const jar = await cookies();
  if (!cookieIsValid(jar.get(VR_COOKIE)?.value)) {
    return Response.json({ error: "locked" }, { status: 401, headers: { "cache-control": "private, no-store" } });
  }
  if (feedLimited(request, "room")) {
    return Response.json({ error: "slow" }, { status: 429, headers: { "cache-control": "private, no-store" } });
  }
  const room = await roomSnapshot();
  return Response.json(
    { phase: room.phase, detail: room.detail, peers: room.peers, lines: room.lines },
    { headers: { "cache-control": "private, no-store" } },
  );
}
