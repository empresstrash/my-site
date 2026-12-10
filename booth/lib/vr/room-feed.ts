import { isSpokenDclChat } from "@/lib/vr/chat-text";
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

export type RoomLine = { address: string; text: string; at: number };

export type RoomSnapshot = {
  phase: "connecting" | "live" | "error";
  detail: string;
  peers: number;
  lines: RoomLine[];
};

const IDLE_MS = 90_000;

let snapshot: RoomSnapshot = {
  phase: "connecting",
  detail: "Opening the atelier",
  peers: 0,
  lines: [],
};
let running = false;
let watchGen = 0;
let lastRead = 0;
let activeRoom: { disconnect: () => Promise<void> } | null = null;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
  if (snapshot.lines.some((item) => item.address === line.address && item.text === line.text && item.at === line.at)) return;
  snapshot = { ...snapshot, lines: [...snapshot.lines, line].slice(-80) };
}

async function joinOnce(): Promise<void> {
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
    remember({
      address: address.startsWith("0x") ? address : address || "someone",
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
      room.connect(url.toString(), token, { autoSubscribe: false, dynacast: false }).then(
        () => {
          clearTimeout(timer);
          resolve();
        },
        (error: unknown) => {
          clearTimeout(timer);
          reject(error);
        },
      );
    });
  } catch (error) {
    await closeRoom();
    throw error;
  }
  if (activeRoom !== room) return;
  snapshot = {
    phase: "live",
    detail: "Atelier",
    peers: room.remoteParticipants.size,
    lines: snapshot.lines,
  };
  await new Promise<void>((resolve) => {
    const finish = () => {
      if (closed) return;
      closed = true;
      clearInterval(idle);
      resolve();
    };
    const idle = setInterval(() => {
      if (Date.now() - lastRead <= IDLE_MS) return;
      finish();
      void room.disconnect().catch(() => undefined);
    }, 5000);
    room.on(RoomEvent.Disconnected, finish);
  });
  await closeRoom();
}

async function loop(gen: number) {
  try {
    while (gen === watchGen && Date.now() - lastRead < IDLE_MS) {
      if (snapshot.phase === "error") {
        snapshot = { ...snapshot, phase: "connecting", detail: "Opening the atelier" };
      }
      try {
        await joinOnce();
      } catch (error) {
        console.error("dcl room", error);
        snapshot = { ...snapshot, phase: "error", detail: roomDetail(error), peers: 0 };
        await sleep(4000);
      }
    }
  } finally {
    await closeRoom();
    if (gen === watchGen) {
      snapshot = { ...snapshot, phase: "connecting", detail: "Opening the atelier", peers: 0 };
    }
  }
}

export async function roomSnapshot(): Promise<RoomSnapshot> {
  lastRead = Date.now();
  if (!running) {
    running = true;
    const gen = ++watchGen;
    void loop(gen).finally(() => {
      if (gen === watchGen) running = false;
    });
  }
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
