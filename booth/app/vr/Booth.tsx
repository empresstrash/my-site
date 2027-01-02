"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { buildChatPieces, linkParts, mentionsEmpress, parseTwitchEmoteTag, type EmoteImage, type TwitchEmoteSpan } from "@/lib/vr/chat-text";
import type { GhostStatus } from "@/lib/vr/ghost";
import { STATIONS, stationById, type NowPlaying } from "@/lib/vr/stations";
import { loadTwitchEmotes } from "@/lib/vr/twitch-emotes";
import ImagesPanel from "./ImagesPanel";

type Source = "dcl" | "twitch" | "x" | "kick";
type Filter = "all" | Source;
type Panel = "live" | "images";

type Line = {
  id: string;
  source: Source;
  name: string;
  address?: string;
  text: string;
  at: number;
  translated?: string;
  twitchEmotes?: TwitchEmoteSpan[];
};

const EMPTY_NOW: NowPlaying = { line: "Loading the current track", detail: "", art: "", next: "", endsIn: null };
const NO_EMOTES: ReadonlyMap<string, EmoteImage> = new Map();
const PLACEHOLDER_SONG = new Set(["", "On air", "Now playing unavailable", "Loading the current track"]);

function keepSong(current: NowPlaying, next: NowPlaying): NowPlaying {
  const currentReal = !PLACEHOLDER_SONG.has(current.line);
  const nextReal = !PLACEHOLDER_SONG.has(next.line);
  if (!nextReal && currentReal) return current;
  if (current.line === next.line && current.detail === next.detail && current.art === next.art && current.next === next.next) return current;
  return next;
}

function songWait(endsIn: number | null): number {
  if (endsIn == null) return 60_000;
  return Math.min(20 * 60 * 1000, Math.max(8_000, endsIn * 1000 + 1500));
}

function sourceLabel(source: Source): string {
  if (source === "dcl") return "DCL";
  if (source === "twitch") return "Twitch";
  if (source === "x") return "X";
  return "Kick";
}

let audioCtx: AudioContext | null = null;
let lastPing = 0;
const pingOn = { current: false };

function audioConstructor(): typeof AudioContext | null {
  if (typeof window === "undefined") return null;
  const legacy = window as Window & { webkitAudioContext?: typeof AudioContext };
  return window.AudioContext || legacy.webkitAudioContext || null;
}

function armChime(): Promise<void> {
  const Ctor = audioConstructor();
  if (!Ctor) return Promise.resolve();
  if (!audioCtx) audioCtx = new Ctor();
  return audioCtx.resume().then(() => undefined);
}

function playChime() {
  if (!audioCtx || audioCtx.state !== "running") return;
  const nowMs = Date.now();
  if (nowMs - lastPing < 1500) return;
  lastPing = nowMs;
  const now = audioCtx.currentTime;
  [880, 1318].forEach((freq, index) => {
    const osc = audioCtx!.createOscillator();
    const gain = audioCtx!.createGain();
    const start = now + index * 0.09;
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.16, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.28);
    osc.connect(gain);
    gain.connect(audioCtx!.destination);
    osc.start(start);
    osc.stop(start + 0.3);
  });
}

function pingMention() {
  if (!pingOn.current) return;
  playChime();
}

function EmoteImg({ name, src, fallback }: { name: string; src: string; fallback?: string }) {
  const [current, setCurrent] = useState(src);
  const [failed, setFailed] = useState(false);
  if (failed) return <>{name}</>;
  return (
    <img
      className="vr-emote"
      src={current}
      alt={name}
      title={name}
      onError={() => {
        if (fallback && current !== fallback) setCurrent(fallback);
        else setFailed(true);
      }}
    />
  );
}

function ChatBody({
  text,
  twitchEmotes,
  extras,
}: {
  text: string;
  twitchEmotes?: TwitchEmoteSpan[];
  extras: ReadonlyMap<string, EmoteImage>;
}) {
  const pieces = buildChatPieces(text, twitchEmotes ?? [], extras);
  return (
    <>
      {pieces.map((piece, index) => {
        if (piece.kind === "text") return <LinkedText key={index} text={piece.text} />;
        if (piece.kind === "image") {
          return <img key={index} className="vr-photo" src={piece.src} alt={piece.alt} />;
        }
        return <EmoteImg key={index} name={piece.name} src={piece.src} fallback={piece.fallback} />;
      })}
    </>
  );
}

function LinkedText({ text }: { text: string }) {
  return (
    <>
      {linkParts(text).map((part, index) =>
        part.kind === "link" ? (
          <a key={index} className="vr-link" href={part.href} target="_blank" rel="noopener noreferrer">
            {part.text}
          </a>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </>
  );
}

function clock(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

type LiveLine = {
  id: string;
  source: "x" | "kick" | "dcl";
  name: string;
  text: string;
  at: number;
  address?: string;
};

type LiveStatus = {
  x: "live" | "waiting";
  kick: "live" | "connecting" | "waiting";
  dcl: GhostStatus;
};

function connectLive(
  since: number,
  onHello: (since: number) => void,
  onLine: (line: LiveLine) => void,
  onStatus: (status: LiveStatus) => void,
): () => void {
  const controller = new AbortController();
  let stopped = false;
  let cursor = since;

  const apply = (event: string, raw: string) => {
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return;
    }
    if (!body || typeof body !== "object") return;
    if (event === "hello") {
      const next = (body as { since?: number }).since;
      if (typeof next === "number" && Number.isFinite(next)) {
        cursor = next;
        onHello(next);
      }
      return;
    }
    if (event === "line") {
      const line = body as LiveLine;
      if (!line.id || !line.text || (line.source !== "x" && line.source !== "kick" && line.source !== "dcl")) return;
      onLine({ ...line, name: line.name || line.source, at: line.at || Date.now() });
      return;
    }
    if (event === "status") {
      const status = body as LiveStatus;
      if (!status.dcl || (status.x !== "live" && status.x !== "waiting")) return;
      if (status.kick !== "live" && status.kick !== "connecting" && status.kick !== "waiting") return;
      onStatus(status);
    }
  };

  const run = async () => {
    while (!stopped) {
      try {
        const query = cursor ? `?since=${encodeURIComponent(String(cursor))}` : "";
        const response = await fetch(`/api/vr/live${query}`, {
          cache: "no-store",
          signal: controller.signal,
          headers: { accept: "text/event-stream" },
        });
        if (stopped) return;
        if (response.status === 401) return;
        if (!response.ok || !response.body) throw new Error("live");
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        while (!stopped) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const parts = buffer.split("\n\n");
          buffer = parts.pop() ?? "";
          for (const part of parts) {
            let event = "message";
            const data: string[] = [];
            for (const row of part.split("\n")) {
              if (!row || row.startsWith(":")) continue;
              if (row.startsWith("event:")) event = row.slice(6).trim();
              else if (row.startsWith("data:")) data.push(row.slice(5).trim());
            }
            if (data.length) apply(event, data.join("\n"));
          }
        }
      } catch {
        if (stopped || controller.signal.aborted) return;
      }
      if (!stopped) await new Promise((resolve) => setTimeout(resolve, 300));
    }
  };

  void run();
  return () => {
    stopped = true;
    controller.abort();
  };
}

function connectTwitch(onLine: (line: Line) => void, onStatus: (status: string) => void): () => void {
  let stopped = false;
  let socket: WebSocket | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;

  const open = () => {
    if (stopped) return;
    onStatus("Connecting to #empresstrash");
    const ws = new WebSocket("wss://irc-ws.chat.twitch.tv:443");
    socket = ws;
    const nick = `justinfan${Math.floor(10000 + Math.random() * 80000)}`;
    ws.onopen = () => {
      ws.send("CAP REQ :twitch.tv/tags twitch.tv/commands");
      ws.send("PASS SCHMOOPIIE");
      ws.send(`NICK ${nick}`);
      ws.send("JOIN #empresstrash");
      onStatus("Live · #empresstrash");
    };
    ws.onmessage = (event) => {
      const chunk = String(event.data);
      for (const raw of chunk.split(/\r?\n/)) {
        if (!raw) continue;
        if (raw.startsWith("PING")) {
          ws.send("PONG :tmi.twitch.tv");
          continue;
        }
        if (!raw.includes("PRIVMSG")) continue;
        const tagEnd = raw.startsWith("@") ? raw.indexOf(" ") : 0;
        const tags = raw.startsWith("@") ? raw.slice(1, tagEnd) : "";
        const display = /display-name=([^;]*)/.exec(tags)?.[1]?.replace(/\\s/g, " ");
        const login = /:([^!]+)!/.exec(raw)?.[1];
        const marker = raw.indexOf("PRIVMSG");
        const colon = raw.indexOf(" :", marker);
        const text = colon >= 0 ? raw.slice(colon + 2).replace(/\s+$/g, "") : "";
        if (!text) continue;
        const emoteTag = /(?:^|;)emotes=([^;]*)/.exec(tags)?.[1] ?? "";
        const messageId = /(?:^|;)id=([^;]*)/.exec(tags)?.[1];
        const sentAt = /(?:^|;)tmi-sent-ts=([^;]*)/.exec(tags)?.[1] ?? "";
        onLine({
          id: messageId ? `twitch-${messageId}` : `twitch-${login || "twitch"}-${sentAt}-${text}`,
          source: "twitch",
          name: display || login || "twitch",
          text,
          at: Date.now(),
          twitchEmotes: parseTwitchEmoteTag(emoteTag),
        });
      }
    };
    ws.onclose = () => {
      if (socket === ws) socket = null;
      if (stopped) return;
      onStatus("Twitch disconnected. Retrying.");
      retry = setTimeout(open, 4000);
    };
    ws.onerror = () => onStatus("Twitch chat did not connect.");
  };

  const wake = () => {
    if (document.visibilityState !== "visible" || stopped) return;
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
      try {
        socket.send("PING");
      } catch {
        /* onclose retries */
      }
      return;
    }
    if (retry) clearTimeout(retry);
    retry = null;
    open();
  };

  document.addEventListener("visibilitychange", wake);
  open();
  return () => {
    stopped = true;
    document.removeEventListener("visibilitychange", wake);
    if (retry) clearTimeout(retry);
    socket?.close();
  };
}

export default function Booth({ initialOpen = false }: { initialOpen?: boolean }) {
  const [open, setOpen] = useState(initialOpen);
  const [password, setPassword] = useState("");
  const [gateError, setGateError] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [translate, setTranslate] = useState(true);
  const [lines, setLines] = useState<Line[]>([]);
  const [dcl, setDcl] = useState<GhostStatus>({
    phase: "connecting",
    detail: "Starting the parcel listener",
    peers: 0,
  });
  const [twitchStatus, setTwitchStatus] = useState("Twitch off until the page opens");
  const [xStatus, setXStatus] = useState("X waiting");
  const [kickStatus, setKickStatus] = useState("Kick connecting");
  const [stationId, setStationId] = useState(STATIONS[0].id);
  const [stationMenuOpen, setStationMenuOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [volume, setVolume] = useState(0.8);
  const [now, setNow] = useState<NowPlaying>(EMPTY_NOW);
  const [radioError, setRadioError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [emotes, setEmotes] = useState<ReadonlyMap<string, EmoteImage>>(NO_EMOTES);
  const [ping, setPing] = useState(false);
  const [pingReady, setPingReady] = useState(false);
  const [pending, setPending] = useState(0);
  const [panel, setPanel] = useState<Panel>("live");
  const audioRef = useRef<HTMLAudioElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const stationBox = useRef<HTMLDivElement>(null);
  const songBox = useRef<HTMLSpanElement>(null);
  const [songScroll, setSongScroll] = useState(false);
  const stickToBottom = useRef(true);
  const knownIds = useRef(new Set<string>());
  const seenIds = useRef(new Set<string>());
  const filterSeen = useRef<Filter>("all");
  const names = useRef(new Map<string, string>());
  const savedScroll = useRef(0);
  const leftLive = useRef(false);
  const lang = useRef("en");
  const translateOn = useRef(true);
  const chatSince = useRef(0);

  useEffect(() => {
    lang.current = (navigator.language || "en").split("-")[0] || "en";
  }, []);

  useEffect(() => {
    translateOn.current = translate;
  }, [translate]);

  const pushLine = (line: Line) => {
    if (knownIds.current.has(line.id)) return;
    knownIds.current.add(line.id);
    setLines((current) => [...current, line].sort((a, b) => a.at - b.at).slice(-200));
    if (mentionsEmpress(line.text)) pingMention();
    queueTranslation(line.id, line.text);
  };

  const translateQueue = useRef<{ id: string; text: string }[]>([]);
  const translateTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const queueTranslation = (id: string, text: string) => {
    if (!translateOn.current || !id || !text) return;
    const to = lang.current;
    if (to === "en" && /^[\u0000-\u007F]*$/.test(text)) return;
    translateQueue.current.push({ id, text });
    if (translateTimer.current) return;
    const flush = () => {
      translateTimer.current = null;
      const batch = translateQueue.current.splice(0, 40);
      if (translateQueue.current.length) translateTimer.current = setTimeout(flush, 1500);
      if (!batch.length) return;
      void fetch("/api/vr/translate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ lines: batch, to: lang.current }),
      })
        .then(async (response) => {
          if (!response.ok) return;
          const body = (await response.json()) as { lines?: { id: string; text: string }[] };
          const translated = new Map((body.lines ?? []).map((item) => [item.id, item.text]));
          if (!translated.size) return;
          setLines((current) =>
            current.map((item) => {
              const next = translated.get(item.id);
              return next && next !== item.text ? { ...item, translated: next } : item;
            }),
          );
        })
        .catch(() => undefined);
    };
    translateTimer.current = setTimeout(flush, 1500);
  };

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/vr/unlock").then(async (response) => {
      const body = (await response.json()) as { ok?: boolean };
      if (cancelled) return;
      setOpen(Boolean(body.ok));
    });
    const savedVolume = Number(window.localStorage.getItem("atelier-volume"));
    if (savedVolume > 0 && savedVolume <= 1) setVolume(savedVolume);
    const savedStation = window.localStorage.getItem("atelier-station");
    if (savedStation && stationById(savedStation)) setStationId(savedStation);
    const savedPing = window.localStorage.getItem("atelier-ping") === "1";
    pingOn.current = savedPing;
    setPing(savedPing);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    try {
      window.localStorage.removeItem("atelier-chat-log");
    } catch {
      /* storage can be blocked; the live list still stays in this window */
    }
  }, []);

  useEffect(() => {
    if (!open) {
      chatSince.current = 0;
      return;
    }
    const takeDcl = (line: { id: string; name: string; text: string; at: number; address?: string }) => {
      const address = line.address?.startsWith("0x") ? line.address : undefined;
      const known = address ? names.current.get(address) : undefined;
      pushLine({
        id: line.id,
        source: "dcl",
        name: known || line.name,
        address,
        text: line.text,
        at: line.at,
      });
      if (!address || names.current.has(address)) return;
      names.current.set(address, known || line.name);
      void fetch(`/api/vr/name?address=${address}`).then(async (response) => {
        if (!response.ok) return;
        const body = (await response.json()) as { name?: string };
        if (!body.name) return;
        names.current.set(address, body.name);
        setLines((current) => current.map((item) => (item.address === address ? { ...item, name: body.name! } : item)));
      });
    };
    const stopLive = connectLive(
      chatSince.current,
      (since) => {
        chatSince.current = since;
      },
      (line) => {
        if (line.source !== "dcl") {
          pushLine({ id: line.id, source: line.source, name: line.name, text: line.text, at: line.at });
          return;
        }
        takeDcl(line);
      },
      (status) => {
        streamLive = status.dcl.phase === "live";
        setXStatus(status.x === "live" ? "X Live" : "X waiting");
        setKickStatus(status.kick === "live" ? "Kick Live" : "Kick connecting");
        setDcl({
          phase: status.dcl.phase === "live" || status.dcl.phase === "error" ? status.dcl.phase : "connecting",
          detail: status.dcl.detail || "Opening the atelier",
          peers: status.dcl.peers ?? 0,
        });
      },
    );
    let polling = false;
    let pollStopped = false;
    let pollTimer = 0;
    let streamLive = false;
    const poll = async () => {
      if (polling || pollStopped) return;
      polling = true;
      try {
        const [roomResponse, kickResponse, xResponse] = await Promise.all([
          fetch("/api/vr/room", { cache: "no-store" }),
          fetch("/api/vr/kick-chat", { cache: "no-store" }),
          fetch("/api/vr/x-chat", { cache: "no-store" }),
        ]);
        if (roomResponse.ok) {
          const room = (await roomResponse.json()) as {
            phase?: GhostStatus["phase"];
            detail?: string;
            peers?: number;
            lines?: { id?: string; address?: string; text?: string; at?: number }[];
          };
          setDcl({
            phase: room.phase === "live" || room.phase === "error" ? room.phase : "connecting",
            detail: room.detail || "Opening the atelier",
            peers: room.peers ?? 0,
          });
          for (const line of room.lines ?? []) {
            if (!line.id || !line.text || !line.address) continue;
            const at = line.at || Date.now();
            takeDcl({
              id: line.id,
              name: line.address.startsWith("0x") ? `${line.address.slice(0, 6)}…${line.address.slice(-4)}` : line.address,
              address: line.address,
              text: line.text,
              at,
            });
          }
        } else if (!streamLive) {
          setDcl({ phase: "error", detail: "The atelier room did not open", peers: 0 });
        }
        if (kickResponse.ok) {
          const kick = (await kickResponse.json()) as {
            status?: string;
            lines?: { id: string; name: string; text: string; at: number }[];
          };
          setKickStatus(kick.status === "live" ? "Kick Live" : "Kick connecting");
          for (const line of kick.lines ?? []) {
            if (line.id && line.text) pushLine({ id: line.id, source: "kick", name: line.name || "Kick", text: line.text, at: line.at || Date.now() });
          }
        }
        if (xResponse.ok) {
          const x = (await xResponse.json()) as {
            status?: string;
            broadcast?: string;
            lines?: { id: string; name: string; text: string; at: number }[];
          };
          setXStatus(x.status === "live" && x.broadcast ? "X Live" : "X waiting");
          for (const line of x.lines ?? []) {
            if (line.id && line.text) pushLine({ id: line.id, source: "x", name: line.name || "X", text: line.text, at: line.at || Date.now() });
          }
        }
      } catch {
        if (!streamLive) setDcl({ phase: "error", detail: "The atelier room did not open", peers: 0 });
      } finally {
        polling = false;
        if (!pollStopped) pollTimer = window.setTimeout(() => void poll(), 3000);
      }
    };
    void poll();
    return () => {
      pollStopped = true;
      stopLive();
      window.clearTimeout(pollTimer);
    };
  }, [open, attempt]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void loadTwitchEmotes().then((map) => {
      if (!cancelled) setEmotes(map);
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    return connectTwitch(
      (line) => pushLine(line),
      setTwitchStatus,
    );
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let timer = 0;
    const load = () => {
      void fetch(`/api/vr/now-playing?id=${stationId}`, { cache: "no-store" })
        .then(async (response) => {
          if (!response.ok || cancelled) return;
          const next = (await response.json()) as NowPlaying;
          if (cancelled) return;
          setNow((current) => keepSong(current, next));
          timer = window.setTimeout(load, songWait(next.endsIn));
        })
        .catch(() => {
          if (!cancelled) timer = window.setTimeout(load, 60_000);
        });
    };
    load();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, stationId]);

  const visible = useMemo(
    () => lines.filter((line) => filter === "all" || line.source === filter),
    [lines, filter],
  );

  useLayoutEffect(() => {
    const node = scroller.current;
    if (!node) return;
    if (filter !== filterSeen.current) {
      filterSeen.current = filter;
      for (const line of lines) seenIds.current.add(line.id);
      stickToBottom.current = true;
      setPending(0);
      if (panel === "live") node.scrollTop = node.scrollHeight;
      return;
    }
    const fresh = visible.filter((line) => !seenIds.current.has(line.id));
    for (const line of lines) seenIds.current.add(line.id);
    if (stickToBottom.current) {
      if (panel === "live") node.scrollTop = node.scrollHeight;
      if (fresh.length > 0) setPending((count) => (count === 0 ? count : 0));
      return;
    }
    if (fresh.length > 0) setPending((count) => count + fresh.length);
  }, [visible, filter, lines, panel]);

  useLayoutEffect(() => {
    if (panel !== "live") {
      leftLive.current = true;
      return;
    }
    if (!leftLive.current) return;
    leftLive.current = false;
    const node = scroller.current;
    if (!node) return;
    node.scrollTop = stickToBottom.current ? node.scrollHeight : savedScroll.current;
  }, [panel]);

  useEffect(() => {
    if (!open) return;
    const node = scroller.current;
    if (!node) return;
    const onScroll = () => {
      if (document.visibilityState === "hidden" || node.clientHeight < 40) return;
      const near = node.scrollHeight - node.scrollTop - node.clientHeight < 80;
      stickToBottom.current = near;
      if (near) setPending((count) => (count === 0 ? count : 0));
    };
    const snap = () => {
      if (stickToBottom.current) node.scrollTop = node.scrollHeight;
    };
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      snap();
    };
    node.addEventListener("scroll", onScroll);
    node.addEventListener("load", onVisible, true);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("resize", snap);
    window.visualViewport?.addEventListener("resize", snap);
    return () => {
      node.removeEventListener("scroll", onScroll);
      node.removeEventListener("load", onVisible, true);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("resize", snap);
      window.visualViewport?.removeEventListener("resize", snap);
    };
  }, [open]);

  function togglePing() {
    const live = Boolean(audioCtx && audioCtx.state === "running");
    if (pingOn.current && pingReady && live) {
      pingOn.current = false;
      setPing(false);
      setPingReady(false);
      window.localStorage.setItem("atelier-ping", "0");
      return;
    }
    pingOn.current = true;
    setPing(true);
    window.localStorage.setItem("atelier-ping", "1");
    void armChime()
      .then(() => {
        setPingReady(true);
        lastPing = 0;
        playChime();
      })
      .catch(() => undefined);
  }

  function choosePanel(next: Panel) {
    if (panel === "live" && next !== "live" && scroller.current) {
      savedScroll.current = scroller.current.scrollTop;
    }
    setPanel(next);
  }

  function jumpToPresent() {
    const node = scroller.current;
    stickToBottom.current = true;
    setPending(0);
    if (node) node.scrollTop = node.scrollHeight;
  }

  const station = stationById(stationId) ?? STATIONS[0];
  const groups = useMemo(() => [...new Set(STATIONS.map((item) => item.group))], []);

  useEffect(() => {
    if (!stationMenuOpen) return;
    const close = (event: MouseEvent) => {
      if (stationBox.current && !stationBox.current.contains(event.target as Node)) setStationMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setStationMenuOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [stationMenuOpen]);

  function chooseStation(nextId: string) {
    const next = stationById(nextId) ?? STATIONS[0];
    setStationId(next.id);
    window.localStorage.setItem("atelier-station", next.id);
    setNow(EMPTY_NOW);
    setStationMenuOpen(false);
    if (playing) tune(true, next);
  }
  const songExtra =
    now.detail && now.detail !== station.blurb && now.detail !== now.line
      ? now.detail
      : now.next
        ? `Next · ${now.next}`
        : "";
  const songText = [now.line, songExtra].filter(Boolean).join("   ·   ");

  useLayoutEffect(() => {
    const box = songBox.current;
    if (!box) return;

    const measure = () => {
      const sample = box.querySelector(".vr-songmeasure");
      if (!(sample instanceof HTMLElement) || box.clientWidth < 2) return;
      const needed = sample.scrollWidth;
      const width = box.clientWidth;
      setSongScroll((on) => (on ? needed > width - 32 : needed > width + 4));
      const seconds = `${Math.max(16, Math.round(needed / 28))}s`;
      if (box.style.getPropertyValue("--song-seconds") !== seconds) box.style.setProperty("--song-seconds", seconds);
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [songText, open, panel]);

  function commitVolume(next: number) {
    const clamped = Math.min(1, Math.max(0, Math.round(next * 100) / 100));
    setVolume(clamped);
    window.localStorage.setItem("atelier-volume", String(clamped));
    if (audioRef.current) audioRef.current.volume = clamped;
  }

  const tune = (nextPlaying: boolean, nextStation = station, useFallback = false) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = volume;
    if (!nextPlaying) {
      audio.pause();
      setPlaying(false);
      return;
    }
    const url = useFallback && nextStation.fallback ? nextStation.fallback : nextStation.stream;
    audio.onerror = () => {
      if (!useFallback && nextStation.fallback && audio.src !== nextStation.fallback) {
        tune(true, nextStation, true);
        return;
      }
      setPlaying(false);
      setRadioError("This stream did not start. Try another station.");
    };
    if (audio.src !== url) audio.src = url;
    const playback = audio.play();
    setPlaying(true);
    setRadioError("");
    void playback?.catch((error: unknown) => {
      const blocked = error instanceof DOMException && error.name === "NotAllowedError";
      if (blocked) {
        setPlaying(false);
        setRadioError("This browser blocked playback. Tap play once more.");
        return;
      }
      if (!useFallback && nextStation.fallback) {
        tune(true, nextStation, true);
        return;
      }
      setPlaying(false);
      setRadioError("This stream did not start. Try another station.");
    });
  };

  if (!open) {
    return (
      <div className="vr-booth">
        <form
          className="vr-gate"
          onSubmit={(event) => {
            event.preventDefault();
            setGateError("");
            void fetch("/api/vr/unlock", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ password }),
            }).then((response) => {
              if (!response.ok) {
                setGateError("Wrong password.");
                return;
              }
              setOpen(true);
            });
          }}
        >
          <h1 className="vr-title">vr booth</h1>
          <label className="vr-label" htmlFor="gate">
            Password
          </label>
          <input
            id="gate"
            className="vr-input"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          {gateError ? <p className="vr-error">{gateError}</p> : null}
          <button className="vr-button" type="submit">
            Open
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="vr-booth">
      <div className="vr-head">
        <h1 className="vr-title">vr booth</h1>
        <div className="vr-pills">
          <p className="vr-pill">
            DCL <span className={dcl.phase === "live" ? "vr-hot" : ""}>{dcl.phase === "live" ? "Live" : dcl.phase === "error" ? "Problem" : "Connecting"}</span>
          </p>
          <p className="vr-pill">
            Twitch <span className={twitchStatus.startsWith("Live") ? "vr-hot" : ""}>{twitchStatus.startsWith("Live") ? "Live" : "Connecting"}</span>
          </p>
          <p className="vr-pill">
            X <span className={xStatus.startsWith("X Live") ? "vr-hot" : ""}>{xStatus === "X Live" ? "Live" : xStatus === "X waiting" ? "Waiting" : xStatus === "X reconnecting" ? "Connecting" : "Off"}</span>
          </p>
          <p className="vr-pill">
            Kick <span className={kickStatus.startsWith("Kick Live") ? "vr-hot" : ""}>{kickStatus.startsWith("Kick Live") ? "Live" : "Connecting"}</span>
          </p>
        </div>
      </div>
      <div className="vr-tabs" role="tablist" aria-label="Booth">
        <button
          type="button"
          role="tab"
          id="vr-tab-live"
          className={panel === "live" ? "vr-chip is-on" : "vr-chip"}
          aria-selected={panel === "live"}
          aria-controls="vr-panel-live"
          onClick={() => choosePanel("live")}
        >
          Chat & radio
        </button>
        <button
          type="button"
          role="tab"
          id="vr-tab-images"
          className={panel === "images" ? "vr-chip is-on" : "vr-chip"}
          aria-selected={panel === "images"}
          aria-controls="vr-panel-images"
          onClick={() => choosePanel("images")}
        >
          Images
        </button>
        <Link href="/kid-pix?vr=1&edition=classic" className="vr-chip vr-draw-link">
          kid pix
        </Link>
      </div>
      <div className="vr-layout" id="vr-panel-live" role="tabpanel" aria-labelledby="vr-tab-live" hidden={panel !== "live"}>
        <section className="vr-chat">
          <div className="vr-bar">
            <div className="vr-filters">
              {(["all", "dcl", "twitch", "x", "kick"] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  className={filter === item ? "vr-chip is-on" : "vr-chip"}
                  onClick={() => setFilter(item)}
                >
                  {item === "all" ? "All" : sourceLabel(item)}
                </button>
              ))}
              <button
                type="button"
                className={translate ? "vr-chip is-on" : "vr-chip"}
                onClick={() => setTranslate((on) => !on)}
              >
                Translate
              </button>
              <button
                type="button"
                className={ping ? "vr-chip is-on" : "vr-chip"}
                aria-pressed={ping}
                aria-label="Toggle mention ping"
                title={ping && !pingReady ? "Tap once to allow the sound" : "Play a sound when someone mentions you"}
                onClick={togglePing}
              >
                Ping
              </button>
            </div>
          </div>
          {dcl.phase === "error" ? <p className="vr-error">{dcl.detail}</p> : null}
          <div className="vr-stream-wrap">
            <div className="vr-stream" ref={scroller}>
              {visible.length === 0 ? (
                <p className="vr-muted">
                  Text from people at the atelier, Twitch, X, and Kick show up here.
                </p>
              ) : (
                visible.map((line) => (
                  <article key={line.id} className={mentionsEmpress(line.text) ? "vr-line is-mention" : "vr-line"}>
                    <p className={`vr-meta vr-meta-${line.source}`}>
                      <span className="vr-src">{sourceLabel(line.source)}</span>
                      <span className="vr-dot"> · </span>
                      <span className="vr-name">{line.name}</span>
                      <span className="vr-dot"> · </span>
                      <span className="vr-time">{clock(line.at)}</span>
                    </p>
                    <p className="vr-text">
                      <ChatBody text={line.text} twitchEmotes={line.twitchEmotes} extras={emotes} />
                    </p>
                    {line.translated ? (
                      <p className="vr-original">
                        <LinkedText text={line.translated} />
                      </p>
                    ) : null}
                  </article>
                ))
              )}
            </div>
            {pending > 0 ? (
              <button type="button" className="vr-jump" onClick={jumpToPresent}>
                {pending === 1 ? "1 new message" : `${pending} new messages`} · jump to present
              </button>
            ) : null}
          </div>
          {dcl.phase === "error" ? (
            <button type="button" className="vr-reconnect" onClick={() => setAttempt((value) => value + 1)}>
              Reconnect parcel
            </button>
          ) : null}
        </section>
        <aside className="vr-radio">
          <div className="vr-station-row">
            <div className="vr-station" ref={stationBox}>
              <button
                type="button"
                id="station"
                className="vr-select vr-station-button"
                aria-label="Station"
                aria-haspopup="listbox"
                aria-expanded={stationMenuOpen}
                onClick={() => setStationMenuOpen((openMenu) => !openMenu)}
              >
                <span className="vr-station-name">{station.name}</span>
              </button>
              {stationMenuOpen ? (
                <div className="vr-station-menu" role="listbox" aria-label="Station">
                  {groups.map((group) => (
                    <div key={group} className="vr-station-group" role="group" aria-label={group}>
                      <p className="vr-station-group-name">{group}</p>
                      {STATIONS.filter((item) => item.group === group).map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          role="option"
                          aria-selected={item.id === stationId}
                          className={item.id === stationId ? "vr-station-option is-on" : "vr-station-option"}
                          onClick={() => chooseStation(item.id)}
                        >
                          {item.name}
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
            <button type="button" className="vr-play" onClick={() => tune(!playing)}>
              {playing ? "Pause" : "Play"}
            </button>
            <button type="button" className="vr-nudge" aria-label="Quieter" onClick={() => commitVolume(volume - 0.01)}>
              −
            </button>
            <input
              id="volume"
              className="vr-volume"
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={volume}
              aria-label="Volume"
              onChange={(event) => commitVolume(Number(event.target.value))}
            />
            <button type="button" className="vr-nudge" aria-label="Louder" onClick={() => commitVolume(volume + 0.01)}>
              +
            </button>
            <span className="vr-volume-readout">{Math.round(volume * 100)}%</span>
            {now.art.startsWith("https://") ? <img className="vr-art" src={now.art} alt="" /> : null}
            <span className="vr-songbox" ref={songBox} title={songText}>
              <span className="vr-songmeasure">{songText}</span>
              <span key={songText} className={songScroll ? "vr-songline is-scroll" : "vr-songline"}>
                <span className="vr-songcopy">{songText}</span>
                {songScroll ? (
                  <span className="vr-songcopy" aria-hidden="true">
                    {songText}
                  </span>
                ) : null}
              </span>
            </span>
            {radioError ? <span className="vr-error">{radioError}</span> : null}
          </div>
        </aside>
      </div>
      {panel === "images" ? (
        <div id="vr-panel-images" role="tabpanel" aria-labelledby="vr-tab-images" className="vr-images-slot">
          <ImagesPanel />
        </div>
      ) : null}
      <audio ref={audioRef} preload="none" />
    </div>
  );
}
