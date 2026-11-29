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

let snapshot: RoomSnapshot = {
  phase: "connecting",
  detail: "Opening the atelier",
  peers: 0,
  lines: [],
};
let started = false;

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

  const room = new Room();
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
  await room.connect(url.toString(), token, { autoSubscribe: false, dynacast: false });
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
      resolve();
    };
    room.on(RoomEvent.Disconnected, finish);
    setTimeout(() => {
      finish();
      room.disconnect();
    }, 15 * 60 * 1000);
  });
}

async function loop() {
  for (;;) {
    snapshot = { ...snapshot, phase: "connecting", detail: "Opening the atelier" };
    try {
      await joinOnce();
    } catch (error) {
      console.error("dcl room", error);
      snapshot = { ...snapshot, phase: "error", detail: "The atelier room did not open", peers: 0 };
      await new Promise((resolve) => setTimeout(resolve, 8000));
    }
  }
}

export function roomSnapshot(): RoomSnapshot {
  if (!started) {
    started = true;
    void loop();
  }
  return {
    phase: snapshot.phase,
    detail: snapshot.detail,
    peers: snapshot.peers,
    lines: snapshot.lines.slice(-40),
  };
}
