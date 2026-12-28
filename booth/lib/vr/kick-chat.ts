import { createPresence, holdWhilePolled, sleep } from "@/lib/vr/presence";

const SLUG = "empresstrash";

export type KickChatLine = { id: string; name: string; text: string; at: number };

type KickMessage = {
  id?: string;
  content?: string;
  created_at?: string;
  sender?: { username?: string };
};

type Feed = { status: "live" | "connecting" | "waiting"; lines: KickChatLine[] };

let feed: Feed = { status: "connecting", lines: [] };
let room: { channelId: number; chatroomId: number } | null = null;
const arrived = new Map<string, number>();
let primed = false;

function headers(): Record<string, string> {
  return {
    accept: "application/json",
    "content-type": "application/json",
    origin: "https://kick.com",
    referer: `https://kick.com/${SLUG}`,
    "user-agent": "Mozilla/5.0",
  };
}

function remember(row: KickMessage, live: boolean) {
  const text = row.content?.trim().slice(0, 500) || "";
  if (!row.id || !text) return;
  const id = `kick-${row.id}`;
  const at = Date.parse(row.created_at || "");
  const recent = !Number.isFinite(at) || at > Date.now() - 20_000;
  if (live && recent && !arrived.has(id)) arrived.set(id, Date.now());
  if (feed.lines.some((line) => line.id === id)) return;
  const lines = [...feed.lines, { id, name: (row.sender?.username || "Kick").slice(0, 80), text, at: Number.isFinite(at) ? at : Date.now() }]
    .sort((a, b) => a.at - b.at)
    .slice(-200);
  for (const key of arrived.keys()) {
    if (!lines.some((line) => line.id === key)) arrived.delete(key);
  }
  feed = { ...feed, lines };
}

async function lookupRoom(): Promise<{ channelId: number; chatroomId: number } | null> {
  if (room) return room;
  const response = await fetch(`https://kick.com/api/v2/channels/${SLUG}`, {
    headers: headers(),
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return null;
  const body = (await response.json()) as { id?: number; chatroom?: { id?: number } };
  if (!body.id || !body.chatroom?.id) return null;
  room = { channelId: body.id, chatroomId: body.chatroom.id };
  return room;
}

async function pullHistory(channelId: number) {
  const response = await fetch(`https://kick.com/api/v2/channels/${channelId}/messages`, {
    headers: headers(),
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) return;
  const body = (await response.json()) as { data?: { messages?: KickMessage[] } };
  const messages = body.data?.messages ?? [];
  const live = primed;
  for (const message of [...messages].reverse()) remember(message, live);
  primed = true;
}

function takeFrame(raw: string) {
  let frame: { connect?: unknown; push?: { pub?: { data?: { event?: string; data?: unknown } } } };
  try {
    frame = JSON.parse(raw) as typeof frame;
  } catch {
    return;
  }
  const event = frame.push?.pub?.data;
  if (!event || event.event !== "App\\Events\\ChatMessageEvent") return;
  let payload = event.data;
  if (typeof payload === "string") {
    try {
      payload = JSON.parse(payload) as KickMessage;
    } catch {
      return;
    }
  }
  if (!payload || typeof payload !== "object") return;
  remember(payload as KickMessage, true);
}

async function listen(found: { channelId: number; chatroomId: number }, signal: AbortSignal): Promise<void> {
  const clientId = crypto.randomUUID();
  const connection = (await (
    await fetch("https://web.kick.com/api/v1/realtime/connection", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({
        client: { id: clientId, type: "web" },
        capabilities: { accepted_providers: [{ provider: "centrifugo" }] },
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    })
  ).json()) as { data?: { connections?: { credentials?: { url?: string } }[] } };
  const url = connection.data?.connections?.[0]?.credentials?.url;
  const auth = (await (
    await fetch("https://web.kick.com/api/v1/realtime/auth/connection", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ client_id: clientId }),
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    })
  ).json()) as { data?: { token?: string } };
  if (!url || !auth.data?.token || signal.aborted) throw new Error("kick");
  const Socket = WebSocket as unknown as new (address: string, options?: { headers?: Record<string, string> }) => WebSocket;
  await new Promise<void>((resolve) => {
    const ws = new Socket(url, { headers: { Origin: "https://kick.com" } });
    let subscribed = false;
    const history = setInterval(() => {
      void pullHistory(found.channelId).catch(() => undefined);
    }, 8000);
    const finish = () => {
      clearInterval(history);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    signal.addEventListener("abort", () => ws.close(), { once: true });
    signal.addEventListener("abort", finish, { once: true });
    ws.addEventListener("open", () => {
      ws.send(JSON.stringify({ id: 1, connect: { token: auth.data?.token, name: "js" } }));
    });
    ws.addEventListener("message", (event) => {
      const chunk = String(event.data);
      if (chunk === "{}") {
        if (subscribed) ws.send("{}");
        return;
      }
      for (const part of chunk.split("\n")) {
        if (!part) continue;
        if (!subscribed && part.includes('"connect"')) {
          subscribed = true;
          feed = { ...feed, status: "live" };
          ws.send(JSON.stringify({ id: 2, subscribe: { channel: `chatrooms.${found.chatroomId}.v2` } }));
        }
        takeFrame(part);
      }
    });
    ws.addEventListener("close", finish);
    ws.addEventListener("error", () => ws.close());
    void pullHistory(found.channelId).catch(() => undefined);
  });
}

async function watchLoop(signal: AbortSignal) {
  try {
    while (!signal.aborted) {
      try {
        const found = await lookupRoom();
        if (signal.aborted) return;
        if (!found) {
          feed = { ...feed, status: "waiting" };
          await sleep(4000, signal);
          continue;
        }
        feed = { ...feed, status: feed.status === "live" ? "live" : "connecting" };
        await listen(found, signal);
        if (signal.aborted) return;
        feed = { ...feed, status: "connecting" };
        await sleep(2000, signal);
      } catch {
        if (signal.aborted) return;
        feed = { ...feed, status: "connecting" };
        await sleep(3000, signal);
      }
    }
  } finally {
    primed = false;
    feed = { ...feed, status: "waiting" };
  }
}

const presence = createPresence(watchLoop);
const touchKick = holdWhilePolled((signal) => presence.retain(signal));

export function retainKick(signal: AbortSignal): void {
  presence.retain(signal);
}

export function kickLinesSince(since: number): KickChatLine[] {
  return feed.lines.filter((line) => (arrived.get(line.id) ?? 0) > since);
}

export async function readKickChat(): Promise<{ status: Feed["status"]; lines: KickChatLine[] }> {
  touchKick();
  return { status: feed.status, lines: feed.lines.slice(-80) };
}
