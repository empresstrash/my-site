export type GhostPhase = "connecting" | "live" | "error";

export type GhostStatus = {
  phase: GhostPhase;
  detail: string;
  peers: number;
};

export type GhostChat = {
  address: string;
  text: string;
  at: number;
};

type GhostHandlers = {
  onStatus: (status: GhostStatus) => void;
  onChat: (chat: GhostChat) => void;
};

export function startParcelGhost(handlers: GhostHandlers): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const seen = new Set<string>();

  const poll = async () => {
    if (stopped) return;
    try {
      const response = await fetch("/api/vr/room", { cache: "no-store" });
      if (!response.ok) throw new Error("room");
      const body = (await response.json()) as {
        phase?: GhostPhase;
        detail?: string;
        peers?: number;
        lines?: GhostChat[];
      };
      handlers.onStatus({
        phase: body.phase === "live" || body.phase === "error" ? body.phase : "connecting",
        detail: body.detail || "Opening the atelier",
        peers: body.peers ?? 0,
      });
      for (const line of body.lines ?? []) {
        if (!line?.text || !line.address) continue;
        const key = `${line.at}:${line.address}:${line.text}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (seen.size > 400) seen.delete(seen.values().next().value || key);
        handlers.onChat({ address: line.address, text: line.text.slice(0, 500), at: line.at || Date.now() });
      }
    } catch {
      if (!stopped) handlers.onStatus({ phase: "error", detail: "The atelier room did not open", peers: 0 });
    }
    if (!stopped) timer = setTimeout(() => void poll(), 3000);
  };

  void poll();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
