import { cookies } from "next/headers";
import { cookieIsValid, VR_COOKIE } from "@/lib/vr/gate";
import { kickLinesSince, readKickChat, retainKick } from "@/lib/vr/kick-chat";
import { sleep } from "@/lib/vr/presence";
import { retainRoom, roomLinesSince, roomSnapshot } from "@/lib/vr/room-feed";
import { callerKey, rateLimit } from "@/lib/vr/throttle";
import { readXChat, retainX, xLinesSince } from "@/lib/vr/x-broadcast";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

const OPEN_STREAMS = 6;
let openStreams = 0;

export async function GET(request: Request) {
  const jar = await cookies();
  if (!cookieIsValid(jar.get(VR_COOKIE)?.value)) {
    return Response.json({ error: "locked" }, { status: 401, headers: { "cache-control": "no-store" } });
  }
  if (rateLimit(`live:${callerKey(request)}`, 60, 60_000) || openStreams >= OPEN_STREAMS) {
    return Response.json({ error: "slow" }, { status: 429, headers: { "cache-control": "no-store" } });
  }

  const session = new AbortController();
  const stop = () => session.abort();
  request.signal.addEventListener("abort", stop, { once: true });
  openStreams += 1;
  session.signal.addEventListener(
    "abort",
    () => {
      openStreams = Math.max(0, openStreams - 1);
    },
    { once: true },
  );

  retainX(session.signal);
  retainKick(session.signal);
  retainRoom(session.signal);

  const requested = Number(new URL(request.url).searchParams.get("since"));
  const since = Number.isFinite(requested) && requested > 0 ? requested : Date.now();
  const encoder = new TextEncoder();
  let closed = false;

  const stream = new ReadableStream<Uint8Array>(
    {
    async start(controller) {
      let stalled = 0;
      const send = (event: string, data: unknown) => {
        if (closed || session.signal.aborted) return;
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };
      try {
        send("hello", { since });
        const seen = new Set<string>();
        let lastStatus = "";
        let ticks = 0;
        while (!session.signal.aborted) {
          for (const line of [
            ...xLinesSince(since).map((item) => ({
              id: item.id,
              source: "x" as const,
              name: item.name,
              text: item.text,
              at: item.at,
            })),
            ...kickLinesSince(since).map((item) => ({
              id: item.id,
              source: "kick" as const,
              name: item.name,
              text: item.text,
              at: item.at,
            })),
            ...roomLinesSince(since).map((item) => ({
              id: `dcl-${item.at}-${item.address}-${item.text}`,
              source: "dcl" as const,
              name: item.address.startsWith("0x") ? `${item.address.slice(0, 6)}…${item.address.slice(-4)}` : item.address,
              address: item.address,
              text: item.text,
              at: item.at,
            })),
          ]) {
            if (seen.has(line.id)) continue;
            seen.add(line.id);
            send("line", line);
          }
          if (seen.size > 500) {
            const drop = seen.size - 400;
            const keys = seen.values();
            for (let index = 0; index < drop; index += 1) {
              const next = keys.next().value;
              if (next) seen.delete(next);
            }
          }
          const [xFeed, kickFeed, roomFeed] = await Promise.all([readXChat(), readKickChat(), roomSnapshot()]);
          const status = {
            x: xFeed.status,
            kick: kickFeed.status,
            dcl: { phase: roomFeed.phase, detail: roomFeed.detail, peers: roomFeed.peers },
          };
          const key = JSON.stringify(status);
          if (key !== lastStatus) {
            lastStatus = key;
            send("status", status);
          }
          ticks += 1;
          if (ticks % 15 === 0) send("ping", {});
          if (controller.desiredSize == null || controller.desiredSize < 0) stalled += 1;
          else stalled = 0;
          if (stalled >= 2) break;
          await sleep(1000, session.signal);
        }
      } catch {
        /* the window closed or the stream was replaced */
      } finally {
        closed = true;
        session.abort();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
    cancel() {
      closed = true;
      session.abort();
    },
  },
    new CountQueuingStrategy({ highWaterMark: 8 }),
  );

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    },
  });
}
