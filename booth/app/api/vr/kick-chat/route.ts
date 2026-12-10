import { cookies } from "next/headers";
import { cookieIsValid, VR_COOKIE } from "@/lib/vr/gate";
import { readKickChat } from "@/lib/vr/kick-chat";

export const dynamic = "force-dynamic";
export const maxDuration = 10;

export async function GET() {
  const jar = await cookies();
  if (!cookieIsValid(jar.get(VR_COOKIE)?.value)) {
    return Response.json({ error: "locked" }, { status: 401 });
  }
  const body = await readKickChat();
  return Response.json(body, { headers: { "cache-control": "no-store" } });
}
