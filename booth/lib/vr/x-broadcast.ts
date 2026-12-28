import type { XChatLine } from "@/lib/vr/x-chat-message";
import { createPresence, holdWhilePolled, sleep } from "@/lib/vr/presence";

const PROFILE = "https://x.com/EmpressTrash";
const USER_ID = "1254946754107109377";
const API = "https://api.x.com/1.1";
const LIVE_CHAT = "https://x.com/i/api/live-chat";
// Public web client token from x.com. An account bearer in X_BEARER replaces it.
const PUBLIC_WEB_BEARER =
  "AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs=1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA";

function bearer(): string {
  const value = process.env.X_BEARER?.trim();
  return value || PUBLIC_WEB_BEARER;
}
const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36";

export type { XChatLine };

type Live = { id: string; mediaKey: string };

let guest: { token: string; until: number } | null = null;

export function xChatConfigured(): boolean {
  return true;
}

export function liveBroadcastFromProfile(html: string): Live | null {
  const plain = html.replace(/\\"/g, '"');
  const pattern =
    /"broadcast_id":"([A-Za-z0-9]{8,})"[\s\S]{0,12000}?"media_key":"(\d+_\d+)"[\s\S]{0,800}?"state":"([A-Za-z]+)"/g;
  let best: (Live & { start: number }) | null = null;
  for (const match of plain.matchAll(pattern)) {
    if (match[3].toLowerCase() !== "running") continue;
    const start = Number(/"start_time":(\d+)/.exec(match[0])?.[1] ?? 0);
    if (!best || start >= best.start) best = { id: match[1], mediaKey: match[2], start };
  }
  if (best) return { id: best.id, mediaKey: best.mediaKey };
  const card =
    /"string_value":"https:\/\/x\.com\/i\/broadcasts\/([A-Za-z0-9]{8,})"[\s\S]{0,500}?"broadcast_state"[\s\S]{0,200}?"string_value":"RUNNING"/;
  const hit = card.exec(plain);
  return hit ? { id: hit[1], mediaKey: "" } : null;
}

async function guestToken(): Promise<string | null> {
  const token = bearer();
  if (!token) return null;
  if (guest && guest.until > Date.now()) return guest.token;
  const response = await fetch(`${API}/guest/activate.json`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "user-agent": UA },
  });
  if (!response.ok) return null;
  const json = (await response.json()) as { guest_token?: string };
  if (!json.guest_token) return null;
  guest = { token: json.guest_token, until: Date.now() + 30 * 60 * 1000 };
  return guest.token;
}

async function xJson<T>(url: string): Promise<T | null> {
  const token = await guestToken();
  if (!token) return null;
  const response = await fetch(url, {
    headers: {
      authorization: `Bearer ${bearer() ?? ""}`,
      "x-guest-token": token,
      "x-twitter-active-user": "yes",
      "user-agent": UA,
      accept: "application/json",
    },
  });
  if (response.status === 401 || response.status === 403) guest = null;
  if (!response.ok) return null;
  return (await response.json()) as T;
}

export function broadcastIds(html: string): string[] {
  const plain = html.replace(/\\"/g, '"');
  const ids = [...plain.matchAll(/\/i\/broadcasts\/([A-Za-z0-9]{8,})/g)].map((match) => match[1]);
  return [...new Set(ids)].slice(0, 8);
}

let rememberedBroadcast: string | null = null;

async function findLive(): Promise<Live | null> {
  const page = await fetch(`${PROFILE}?_=${Date.now()}`, {
    headers: { "user-agent": UA, accept: "text/html", "cache-control": "no-cache", pragma: "no-cache" },
    cache: "no-store",
  });
  if (!page.ok) throw new Error("profile");
  const ids = broadcastIds(await page.text());
  if (rememberedBroadcast && !ids.includes(rememberedBroadcast)) ids.unshift(rememberedBroadcast);
  const rows = await Promise.all(
    ids.map(async (id) => {
      const shown = await xJson<{ broadcasts?: Record<string, { state?: string; twitter_user_id?: string | number; media_key?: string; start_ms?: string; created_at_ms?: string }> }>(
        `${API}/broadcasts/show.json?ids=${encodeURIComponent(id)}`,
      );
      return { id, row: shown?.broadcasts?.[id] };
    }),
  );
  const running = rows.filter(
    (item) => item.row && String(item.row.state).toUpperCase() === "RUNNING" && String(item.row.twitter_user_id) === USER_ID && item.row.media_key,
  );
  running.sort((a, b) => Number(b.row?.start_ms || b.row?.created_at_ms || 0) - Number(a.row?.start_ms || a.row?.created_at_ms || 0));
  const live = running[0];
  if (!live?.row?.media_key) return null;
  rememberedBroadcast = live.id;
  return { id: live.id, mediaKey: live.row.media_key };
}

async function broadcastStillRunning(id: string): Promise<boolean | null> {
  const shown = await xJson<{ broadcasts?: Record<string, { state?: string }> }>(
    `${API}/broadcasts/show.json?ids=${encodeURIComponent(id)}`,
  );
  const state = shown?.broadcasts?.[id]?.state;
  if (!state) return null;
  return String(state).toUpperCase() === "RUNNING";
}

async function sessionId(live: Live): Promise<string | null> {
  const status = await xJson<{ sessionId?: string }>(
    `${API}/live_video_stream/status/${encodeURIComponent(live.mediaKey)}?client=web&use_syndication_guest_id=false&cookie_set_host=x.com`,
  );
  return status?.sessionId || null;
}

function lineFromLive(raw: string): XChatLine | null {
  let row: { ts?: string; chatType?: number; message?: string; userInfo?: { displayName?: string; username?: string } };
  try {
    row = JSON.parse(raw) as typeof row;
  } catch {
    return null;
  }
  const text = row.message?.trim().slice(0, 500) || "";
  if (row.chatType !== 1 || !text || !row.ts) return null;
  const at = Number(row.ts) / 1e6;
  return {
    id: `x-${row.ts}`,
    name: (row.userInfo?.displayName || row.userInfo?.username || "X").slice(0, 80),
    text,
    at: Number.isFinite(at) ? at : Date.now(),
  };
}

async function readLiveChat(broadcastId: string, session: string, signal: AbortSignal): Promise<void> {
  const token = await guestToken();
  if (!token || signal.aborted) throw new Error("guest");
  const controller = new AbortController();
  activeRead = controller;
  const stop = () => controller.abort();
  signal.addEventListener("abort", stop, { once: true });
  const watch = setInterval(() => {
    if (signal.aborted) controller.abort();
    void broadcastStillRunning(broadcastId)
      .then((running) => {
        if (running === false) controller.abort();
      })
      .catch(() => undefined);
  }, 3000);
  try {
    const response = await fetch(
      `${LIVE_CHAT}?broadcastId=${encodeURIComponent(broadcastId)}&sessionId=${encodeURIComponent(session)}`,
      {
        headers: {
          authorization: `Bearer ${bearer()}`,
          "x-guest-token": token,
          "x-twitter-active-user": "yes",
          "user-agent": UA,
          accept: "application/x-ndjson",
          referer: `https://x.com/i/broadcasts/${broadcastId}`,
        },
        cache: "no-store",
        signal: controller.signal,
      },
    );
    if (!response.ok || !response.body) throw new Error("chat");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const parts = buffer.split("\n");
      buffer = parts.pop() ?? "";
      for (const part of parts) {
        const line = lineFromLive(part);
        if (line && feed.broadcast === broadcastId) rememberLine(line);
      }
      if (done) break;
    }
  } catch {
    /* the broadcast ended or the stream went quiet; look again */
  } finally {
    clearInterval(watch);
    signal.removeEventListener("abort", stop);
    if (activeRead === controller) activeRead = null;
  }
}

type XFeed = { status: "live" | "waiting"; broadcast: string; lines: XChatLine[] };

let feed: XFeed = { status: "waiting", broadcast: "", lines: [] };
let activeRead: AbortController | null = null;
const arrived = new Map<string, number>();

function rememberLine(line: XChatLine) {
  if (feed.lines.some((item) => item.id === line.id)) return;
  if (line.at > Date.now() - 20_000) arrived.set(line.id, Date.now());
  const lines = [...feed.lines, line].slice(-200);
  for (const id of arrived.keys()) {
    if (!lines.some((item) => item.id === id)) arrived.delete(id);
  }
  feed = { ...feed, lines };
}

async function watchLoop(signal: AbortSignal) {
  let misses = 0;
  while (!signal.aborted) {
    try {
      const live = await findLive();
      if (signal.aborted) return;
      if (!live) {
        misses += 1;
        if (misses >= 3 && feed.broadcast) {
          const running = await broadcastStillRunning(feed.broadcast);
          if (running === false) {
            activeRead?.abort();
            rememberedBroadcast = null;
            feed = { status: "waiting", broadcast: "", lines: feed.lines };
          }
        }
        await sleep(2000, signal);
        continue;
      }
      misses = 0;
      if (feed.broadcast !== live.id) activeRead?.abort();
      feed = { status: "live", broadcast: live.id, lines: feed.lines };
      const session = await sessionId(live);
      if (signal.aborted) return;
      if (!session) {
        await sleep(2000, signal);
        continue;
      }
      await readLiveChat(live.id, session, signal);
      await sleep(1000, signal);
    } catch {
      if (signal.aborted) return;
      await sleep(2000, signal);
    }
  }
}

const presence = createPresence(watchLoop);
const touchX = holdWhilePolled((signal) => presence.retain(signal));

export function retainX(signal: AbortSignal): void {
  presence.retain(signal);
}

export function xLinesSince(since: number): XChatLine[] {
  return feed.lines.filter((line) => (arrived.get(line.id) ?? 0) > since);
}

export async function readXChat(): Promise<{ status: "live" | "waiting"; broadcast?: string; lines: XChatLine[] }> {
  touchX();
  return {
    status: feed.status,
    broadcast: feed.broadcast || undefined,
    lines: feed.lines.slice(-40),
  };
}
