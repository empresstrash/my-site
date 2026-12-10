import { cookies } from "next/headers";
import { cookieIsValid, VR_COOKIE } from "@/lib/vr/gate";
import { readKickChat } from "@/lib/vr/kick-chat";
import { feedLimited } from "@/lib/vr/throttle";

export const dynamic = "force-dynamic";
export const maxDuration = 10;

export async function GET(request: Request) {
  const jar = await cookies();
  if (!cookieIsValid(jar.get(VR_COOKIE)?.value)) {
    return Response.json({ error: "locked" }, { status: 401 });
  }
  if (feedLimited(request, "kick-chat")) {
    return Response.json({ error: "slow" }, { status: 429, headers: { "cache-control": "no-store" } });
  }
  const body = await readKickChat();
  return Response.json(body, { headers: { "cache-control": "no-store" } });
}
