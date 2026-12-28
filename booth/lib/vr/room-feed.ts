import { isSpokenDclChat } from "@/lib/vr/chat-text";
import { createPresence, holdWhilePolled, sleep } from "@/lib/vr/presence";
import { decodeChat } from "@/lib/vr/proto";

const SCENE_POINTER = "126,104";
const REALM = "main";

type SignedFetch = (
  url: string,
  init: {
    method: string;
    identity: unknown;
    metadata: Record<string, string>;
    headers: Record<string, string>;
    body: string;
  },
) => Promise<Response>;

export type RoomLine = { id: string; address: string; text: string; at: number };

export type RoomSnapshot = {
  phase: "connecting" | "live" | "error";
  detail: string;
  peers: number;
  lines: RoomLine[];
};

let snapshot: RoomSnapshot = {
  phase: "connecting",
  detail: "Opening the atelier",
  peers: 0,
  lines: [],
};
let activeRoom: { disconnect: () => Promise<void> } | null = null;
const arrived = new Map<string, number>();

function lineId(line: RoomLine): string {
  return line.id;
}

function chatLineId(address: string, text: string, stamp: number, chatId?: string): string {
  if (chatId) return `dcl-${chatId}`;
  return `dcl-${address}-${stamp}-${text}`;
}

function roomDetail(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (message === "scene") return "The parcel did not answer";
  if (message === "The atelier room timed out") return message;
  return "The atelier room did not open";
}

async function closeRoom(): Promise<void> {
  const current = activeRoom;
  activeRoom = null;
  if (!current) return;
  try {
    await current.disconnect();
  } catch {
    /* the room is already gone */
  }
}

function pickSignedFetch(moduleValue: unknown): SignedFetch {
  if (typeof moduleValue === "function") return moduleValue as SignedFetch;
  if (moduleValue && typeof moduleValue === "object" && "default" in moduleValue) {
    const inner = (moduleValue as { default: unknown }).default;
    if (typeof inner === "function") return inner as SignedFetch;
    if (inner && typeof inner === "object" && "default" in inner && typeof inner.default === "function") {
      return inner.default as SignedFetch;
    }
  }
  throw new Error("Signed fetch did not load");
}

function remember(line: RoomLine) {
  const id = lineId(line);
  if (!arrived.has(id)) arrived.set(id, Date.now());
  if (snapshot.lines.some((item) => lineId(item) === id)) return;
  const lines = [...snapshot.lines, line].slice(-200);
  for (const key of arrived.keys()) {
    if (!lines.some((item) => lineId(item) === key)) arrived.delete(key);
  }
  snapshot = { ...snapshot, lines };
}

async function joinOnce(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return;
  const [{ Wallet }, { Authenticator }, { Room, RoomEvent }] = await Promise.all([
    import("ethers"),
    import("@dcl/crypto"),
    import("@livekit/rtc-node"),
  ]);
  const signedFetch = pickSignedFetch(await import("decentraland-crypto-fetch"));

  const sceneResponse = await fetch(
    `https://peer.decentraland.org/content/entities/scene?pointer=${SCENE_POINTER}`,
    { signal: AbortSignal.timeout(8000) },
  );
  if (!sceneResponse.ok) throw new Error("scene");
  const scenes: { id?: string }[] = await sceneResponse.json();
  const sceneId = scenes[0]?.id;
  if (!sceneId) throw new Error("scene");

  const owner = Wallet.createRandom();
  const ephemeral = Wallet.createRandom();
  const identity = await Authenticator.initializeAuthChain(
    owner.address,
    {
      address: ephemeral.address,
      privateKey: ephemeral.privateKey,
      publicKey: ephemeral.signingKey.publicKey,
    },
    30,
    (message: string) => owner.signMessage(message),
  );

  const response = await signedFetch("https://comms-gatekeeper.decentraland.org/get-scene-adapter", {
    method: "POST",
    identity,
    metadata: {
      signer: "decentraland-kernel-scene",
      sceneId,
      parcel: SCENE_POINTER,
      realmName: REALM,
    },
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  if (!response.ok) throw new Error("room");
  const body = (await response.json()) as { adapter?: string };
  const adapter = body.adapter ?? "";
  if (!adapter.startsWith("livekit:")) throw new Error("room");
  const url = new URL(adapter.slice("livekit:".length));
  const token = url.searchParams.get("access_token");
  url.searchParams.delete("access_token");
  if (!token) throw new Error("room");

  await closeRoom();
  const room = new Room();
  activeRoom = room;
  let closed = false;
  room.on(RoomEvent.DataReceived, (payload, participant) => {
    const bytes = payload instanceof Uint8Array ? payload : new Uint8Array(payload);
    const chat = decodeChat(bytes);
    if (!chat || !isSpokenDclChat(chat.message)) return;
    const address = (participant?.identity || "").toLowerCase();
    const raw = chat.timestamp;
    const ms = raw > 10_000_000_000 ? raw : raw > 1_000_000_000 ? raw * 1000 : 0;
    const at = ms && Math.abs(Date.now() - ms) < 5 * 60 * 1000 ? ms : Date.now();
    const text = chat.message.trim().slice(0, 500);
    if (!text) return;
    const who = address.startsWith("0x") ? address : address || "someone";
    remember({
      id: chatLineId(who, text, chat.timestamp || raw || 0, chat.id),
      address: who,
      text,
      at,
    });
  });
  const countPeers = () => {
    snapshot = { ...snapshot, peers: room.remoteParticipants.size };
  };
  room.on(RoomEvent.ParticipantConnected, countPeers);
  room.on(RoomEvent.ParticipantDisconnected, countPeers);
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("The atelier room timed out")), 12000);
      const giveUp = () => {
        clearTimeout(timer);
        void room.disconnect().catch(() => undefined);
        reject(new Error("closed"));
      };
      signal.addEventListener("abort", giveUp, { once: true });
      room.connect(url.toString(), token, { autoSubscribe: false, dynacast: false }).then(
        () => {
          clearTimeout(timer);
          signal.removeEventListener("abort", giveUp);
          resolve();
        },
        (error: unknown) => {
          clearTimeout(timer);
          signal.removeEventListener("abort", giveUp);
          reject(error);
        },
      );
    });
  } catch (error) {
    await closeRoom();
    throw error;
  }
  if (signal.aborted || activeRoom !== room) {
    await closeRoom();
    return;
  }
  snapshot = {
    phase: "live",
    detail: "Atelier",
    peers: room.remoteParticipants.size,
    lines: snapshot.lines,
  };
  const onAbort = () => {
    void room.disconnect().catch(() => undefined);
  };
  signal.addEventListener("abort", onAbort, { once: true });
  await new Promise<void>((resolve) => {
    const finish = () => {
      if (closed) return;
      closed = true;
      signal.removeEventListener("abort", onAbort);
      resolve();
    };
    signal.addEventListener("abort", finish, { once: true });
    room.on(RoomEvent.Disconnected, finish);
  });
  await closeRoom();
}

async function watchLoop(signal: AbortSignal) {
  try {
    while (!signal.aborted) {
      if (snapshot.phase === "error") {
        snapshot = { ...snapshot, phase: "connecting", detail: "Opening the atelier" };
      }
      try {
        await joinOnce(signal);
        if (signal.aborted) return;
        await sleep(1000, signal);
      } catch (error) {
        if (signal.aborted) return;
        console.error("dcl room", error);
        snapshot = { ...snapshot, phase: "error", detail: roomDetail(error), peers: 0 };
        await sleep(4000, signal);
      }
    }
  } finally {
    await closeRoom();
    snapshot = { ...snapshot, phase: "connecting", detail: "Opening the atelier", peers: 0 };
  }
}

const presence = createPresence(watchLoop);
const touchRoom = holdWhilePolled((signal) => presence.retain(signal));

export function retainRoom(signal: AbortSignal): void {
  presence.retain(signal);
}

export function roomLinesSince(since: number): RoomLine[] {
  return snapshot.lines.filter((line) => (arrived.get(lineId(line)) ?? 0) > since);
}

export async function roomSnapshot(): Promise<RoomSnapshot> {
  touchRoom();
  const startedAt = Date.now();
  while (snapshot.phase !== "live" && Date.now() - startedAt < 7000) {
    await sleep(200);
  }
  return {
    phase: snapshot.phase,
    detail: snapshot.detail,
    peers: snapshot.peers,
    lines: snapshot.lines.slice(-40),
  };
}
