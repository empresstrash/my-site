import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { cookies } from "next/headers";

export const VR_COOKIE = "vr_booth";
export const SEAT_COOKIE = "vr_seat";

function boothPassword(): string | null {
  const value = process.env.VR_BOOTH_PASSWORD?.trim();
  return value || null;
}

function localBooth(): boolean {
  return process.env.VR_BOOTH_DEV === "1" && process.env.NODE_ENV !== "production";
}

export function passwordMatches(input: string): boolean {
  if (localBooth()) return input.trim().length > 0;
  const expected = boothPassword();
  if (!expected) return false;
  const given = input.trim();
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function gateToken(): string {
  const password = boothPassword();
  if (!password) return "";
  return createHmac("sha256", password).update("vr-booth").digest("hex");
}

export function cookieIsValid(value: string | undefined): boolean {
  if (localBooth()) return true;
  if (!value || !boothPassword()) return false;
  const expected = gateToken();
  const a = Buffer.from(value);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function seatKey(): string | null {
  const password = boothPassword();
  if (password) return password;
  if (localBooth()) return "local-booth";
  return null;
}

export function sealSeat(seat: string): string {
  const key = seatKey();
  if (!key || !/^[a-f0-9]{32}$/.test(seat)) return "";
  const sig = createHmac("sha256", key).update(`seat:${seat}`).digest("hex");
  return `${seat}.${sig}`;
}

export function openSeat(value: string | undefined): string | null {
  if (!value) return null;
  const dot = value.indexOf(".");
  if (dot !== 32) return null;
  const sealed = sealSeat(value.slice(0, dot));
  if (!sealed || sealed.length !== value.length) return null;
  const a = Buffer.from(value);
  const b = Buffer.from(sealed);
  if (a.length !== b.length) return null;
  return timingSafeEqual(a, b) ? value.slice(0, dot) : null;
}

function seatCookie() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  };
}

export function newSeat(): string {
  return randomBytes(16).toString("hex");
}

export async function currentSeat(): Promise<string | null> {
  const jar = await cookies();
  if (!cookieIsValid(jar.get(VR_COOKIE)?.value)) return null;
  const existing = openSeat(jar.get(SEAT_COOKIE)?.value);
  if (existing) return existing;
  const seat = newSeat();
  const sealed = sealSeat(seat);
  if (!sealed) return null;
  jar.set(SEAT_COOKIE, sealed, seatCookie());
  return seat;
}
