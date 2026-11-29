import { NextResponse } from "next/server";
import { publicCache } from "@/lib/http/public-cache";

export const revalidate = 86400;

export async function GET() {
  try {
    const response = await fetch("https://api.fxtwitter.com/EmpressTrash", {
      next: { revalidate: 86400 },
      headers: { Accept: "application/json", "User-Agent": "empresstrash.com" },
    });
    if (!response.ok) return NextResponse.json({ name: "", bio: "", avatar: "" }, { status: 502 });
    const data = (await response.json()) as {
      user?: { name?: string; description?: string; avatar_url?: string };
    };
    const user = data.user ?? {};
    const avatar = (user.avatar_url ?? "").replace("_normal.", "_400x400.");
    return NextResponse.json(
      {
        name: user.name || "Empress Trash",
        bio: user.description || "",
        avatar: avatar.startsWith("https://") ? avatar : "",
      },
      { headers: publicCache(86400) },
    );
  } catch {
    return NextResponse.json({ name: "", bio: "", avatar: "" }, { status: 502 });
  }
}
