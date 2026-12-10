const SLUG = "empresstrash";
const IDLE_MS = 90_000;

export type KickChatLine = { id: string; name: string; text: string; at: number };

type KickMessage = {
  id?: string;
  content?: string;
  created_at?: string;
  sender?: { username?: string };
};

type Feed = { status: "live" | "connecting" | "waiting"; lines: KickChatLine[] };

let feed: Feed = { status: "connecting", lines: [] };
let lastRead = 0;
let watch: Promise<void> | null = null;
let room: { channelId: number; chatroomId: number } | null = null;

function headers(): Record<string, string> {
  return {
    accept: "application/json",
    "content-type": "application/json",
    origin: "https://kick.com",
    referer: `https://kick.com/${SLUG}`,
    "user-agent": "Mozilla/5.0",
  };
}

function remember(row: KickMessage) {
  const text = row.content?.trim().slice(0, 500) || "";
  if (!row.id || !text) return;
  const id = `kick-${row.id}`;
  if (feed.lines.some((line) => line.id === id)) return;
  const at = Date.parse(row.created_at || "");
  feed = {
    ...feed,
    lines: [...feed.lines, { id, name: (row.sender?.username || "Kick").slice(0, 80), text, at: Number.isFinite(at) ? at : Date.now() }]
      .sort((a, b) => a.at - b.at)
      .slice(-200),
  };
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
  for (const message of [...messages].reverse()) remember(message);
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
  remember(payload as KickMessage);
}

async function listen(found: { channelId: number; chatroomId: number }): Promise<void> {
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
  if (!url || !auth.data?.token) throw new Error("kick");
  const Socket = WebSocket as unknown as new (address: string, options?: { headers?: Record<string, string> }) => WebSocket;
  await new Promise<void>((resolve) => {
    const ws = new Socket(url, { headers: { Origin: "https://kick.com" } });
    let subscribed = false;
    const history = setInterval(() => {
      void pullHistory(found.channelId).catch(() => undefined);
    }, 8000);
    const idle = setInterval(() => {
      if (Date.now() - lastRead > IDLE_MS) ws.close();
    }, 5000);
    const finish = () => {
      clearInterval(history);
      clearInterval(idle);
      resolve();
    };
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

async function watchLoop() {
  while (Date.now() - lastRead < IDLE_MS) {
    try {
      const found = await lookupRoom();
      if (!found) {
        feed = { ...feed, status: "waiting" };
        await new Promise((resolve) => setTimeout(resolve, 4000));
        continue;
      }
      feed = { ...feed, status: feed.status === "live" ? "live" : "connecting" };
      await listen(found);
      if (Date.now() - lastRead > IDLE_MS) break;
      feed = { ...feed, status: "connecting" };
      await new Promise((resolve) => setTimeout(resolve, 2000));
    } catch {
      feed = { ...feed, status: "connecting" };
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
  }
  feed = { ...feed, status: "waiting" };
}

export async function readKickChat(): Promise<{ status: Feed["status"]; lines: KickChatLine[] }> {
  lastRead = Date.now();
  if (!watch) {
    watch = watchLoop().finally(() => {
      watch = null;
    });
  }
  return { status: feed.status, lines: feed.lines.slice(-80) };
}
