export type XChatLine = { id: string; name: string; text: string; at: number };

export function parseBroadcastChat(message: { kind?: number; payload?: string }): XChatLine | null {
  if (message.kind !== 1 || !message.payload) return null;
  let outer: { body?: unknown; sender?: { username?: string; display_name?: string } };
  try {
    outer = JSON.parse(message.payload) as typeof outer;
  } catch {
    return null;
  }
  let inner: {
    body?: string;
    timestamp?: number;
    programDateTime?: string;
    username?: string;
    displayName?: string;
    uuid?: string;
  } = {};
  if (typeof outer.body === "string") {
    try {
      inner = JSON.parse(outer.body) as typeof inner;
    } catch {
      return null;
    }
  } else if (outer.body && typeof outer.body === "object") {
    inner = outer.body as typeof inner;
  }
  const text = typeof inner.body === "string" ? inner.body.trim().slice(0, 500) : "";
  const rawId = typeof inner.uuid === "string" ? inner.uuid : "";
  if (!text || !rawId) return null;
  const name = (inner.displayName || outer.sender?.display_name || inner.username || outer.sender?.username || "X").slice(0, 80);
  const at = typeof inner.timestamp === "number" ? inner.timestamp : Date.parse(inner.programDateTime || "") || Date.now();
  return { id: `x-${rawId}`, name, text, at };
}
