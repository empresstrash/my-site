import { cookies } from "next/headers";
import { cookieIsValid, gateToken, newSeat, passwordMatches, sealSeat, SEAT_COOKIE, VR_COOKIE } from "@/lib/vr/gate";
import { callerKey, rateLimit } from "@/lib/vr/throttle";

export async function GET() {
  const jar = await cookies();
  return Response.json({ ok: cookieIsValid(jar.get(VR_COOKIE)?.value) });
}

export async function POST(request: Request) {
  const key = callerKey(request);
  if (rateLimit(`unlock:${key}`, 8, 15 * 60 * 1000) || rateLimit("unlock:all", 40, 15 * 60 * 1000)) {
    return Response.json({ ok: false }, { status: 429 });
  }
  const body = (await request.json().catch(() => null)) as { password?: string } | null;
  const password = typeof body?.password === "string" ? body.password.slice(0, 200) : "";
  if (!password || !passwordMatches(password)) {
    return Response.json({ ok: false }, { status: 401 });
  }
  const jar = await cookies();
  const cookie = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  };
  jar.set(VR_COOKIE, gateToken(), cookie);
  jar.set(SEAT_COOKIE, sealSeat(newSeat()), cookie);
  return Response.json({ ok: true });
}
