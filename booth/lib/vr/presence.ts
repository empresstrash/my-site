// One upstream connection while a booth window is open. The last window to close stops it.

type Presence = {
  retain(signal: AbortSignal): void;
};

export function createPresence(start: (signal: AbortSignal) => Promise<void>): Presence {
  let count = 0;
  let controller: AbortController | null = null;
  let running: Promise<void> | null = null;

  const ensure = () => {
    if (running) return;
    const current = new AbortController();
    controller = current;
    running = start(current.signal)
      .catch(() => undefined)
      .finally(() => {
        if (controller !== current) return;
        controller = null;
        running = null;
        if (count > 0) ensure();
      });
  };

  return {
    retain(signal: AbortSignal) {
      count += 1;
      ensure();
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        count = Math.max(0, count - 1);
        if (count === 0) controller?.abort();
      };
      if (signal.aborted) release();
      else signal.addEventListener("abort", release, { once: true });
    },
  };
}

export function holdWhilePolled(retain: (signal: AbortSignal) => void, ms = 15_000): () => void {
  let hold: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  return () => {
    if (!hold || hold.signal.aborted) {
      hold = new AbortController();
      retain(hold.signal);
    }
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => hold?.abort(), ms);
  };
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    let timer: ReturnType<typeof setTimeout>;
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    timer = setTimeout(finish, ms);
    signal?.addEventListener("abort", finish, { once: true });
  });
}
