import type { Batch, Notice } from "@opsbot-desk/server/api";
import { parseEventStream } from "./event-stream.ts";

// One request follows another here: each needs the cursor of the one before.
/* oxlint-disable no-await-in-loop */

/*
 * The page's end of the live updates. The server's end, and what is on the wire, are in
 * server/src/live.ts. It follows the house style for live updates. A notice says what changed;
 * the caller fetches it.
 *
 * One request works either way: the server answers with a stream, or with JSON it has held for a
 * while. Reading the stream with fetch() and not EventSource is what lets the page see a refusal,
 * and notice a connection that died without a word, as a phone's does.
 */

/** What to look at again: everything, or what the notices name. */
export type LiveChange = { all: true } | { all: false; notices: Notice[] };

export interface LiveHandlers {
  onChange: (change: LiveChange) => void;
  /** Whether updates are arriving. False while the page is trying to get back. */
  onState: (connected: boolean) => void;
  /** This person is not let in. The feed has stopped. */
  onDenied: () => void;
}

/** Notices this close together arrive as one change. */
const WINDOW_MS = 100;
/** The longest hold the server allows. A stream ignores it. */
const WAIT_S = 25;
/** A connection quieter than this is dead. It is above the wait and the server's heartbeat. */
const SILENCE_MS = 40_000;
/** The pace for a server that answers at once with nothing. */
const MIN_GAP_MS = 5000;
/** How long to leave a server that ended a stream on purpose. */
const REOPEN_MS = 2000;
/** A page hidden this long asks again at once when it is shown. */
const STALE_MS = 10_000;

/** Waits, or stops waiting when the signal says so. */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const cut = AbortSignal.any([signal, AbortSignal.timeout(ms)]);
    if (cut.aborted) {
      resolve();
    } else {
      cut.addEventListener("abort", () => resolve(), { once: true });
    }
  });
}

/** Follows the feed until the returned function is called. */
export function followLive({ onChange, onState, onDenied }: LiveHandlers): () => void {
  const stop = new AbortController();
  /** Ends one attempt, so the next starts now. */
  let attempt = new AbortController();
  let cursor = "";
  let failures = 0;
  let hiddenAt = 0;

  let gathering: ReturnType<typeof setTimeout> | undefined;
  let all = false;
  let notices: Notice[] = [];
  const flush = () => {
    gathering = undefined;
    const change: LiveChange = all ? { all } : { all, notices };
    all = false;
    notices = [];
    onChange(change);
  };
  /** Moves the cursor on. A fixed window, since a debounce would never fire in a steady flow. */
  const take = (next: string, refresh: boolean, found: Notice[]) => {
    cursor = next;
    failures = 0;
    all ||= refresh;
    notices.push(...found);
    if (refresh || found.length > 0) {
      gathering ??= setTimeout(flush, WINDOW_MS);
    }
  };

  /** One request, for as long as it lasts. Returns how long to wait before the next. */
  const ask = async (signal: AbortSignal): Promise<number> => {
    const started = Date.now();
    const quiet = new AbortController();
    let timer = setTimeout(() => quiet.abort(), SILENCE_MS);
    try {
      const query = new URLSearchParams({ wait: String(WAIT_S) });
      if (cursor) {
        query.set("after", cursor);
      }
      const reply = await fetch(`/api/live?${query}`, {
        headers: { accept: "text/event-stream, application/json;q=0.9" },
        cache: "no-store",
        signal: AbortSignal.any([signal, quiet.signal]),
      });
      if (reply.status === 401 || reply.status === 403) {
        stop.abort();
        onDenied();
        return 0;
      }
      if (reply.status !== 200) {
        void reply.body?.cancel();
        throw new Error(`The live feed answered ${reply.status}.`);
      }
      onState(true);
      if (!reply.headers.get("content-type")?.startsWith("text/event-stream") || !reply.body) {
        const batch = (await reply.json()) as Batch;
        const refresh = !cursor || batch.reset;
        take(batch.cursor, refresh, batch.events);
        const nothing = !refresh && batch.events.length === 0;
        return nothing ? Math.max(0, MIN_GAP_MS - (Date.now() - started)) : 0;
      }
      const messages = parseEventStream(reply.body, () => {
        clearTimeout(timer);
        timer = setTimeout(() => quiet.abort(), SILENCE_MS);
      });
      for await (const { event, data, id } of messages) {
        if (event === "ready" || event === "reset") {
          take(id, true, []);
        } else if (event === "message") {
          take(id, false, [JSON.parse(data) as Notice]);
        }
      }
      return REOPEN_MS;
    } finally {
      clearTimeout(timer);
    }
  };

  const run = async () => {
    while (!stop.signal.aborted) {
      attempt = new AbortController();
      const signal = AbortSignal.any([stop.signal, attempt.signal]);
      let pause: number;
      try {
        pause = await ask(signal);
      } catch {
        // Cut short on purpose: go again now. Anything else backs off, with some spread.
        pause = signal.aborted
          ? 0
          : Math.min(30_000, 1000 * 2 ** failures) * (0.5 + Math.random() / 2);
        if (!signal.aborted) {
          failures += 1;
          onState(false);
        }
      }
      await sleep(pause, signal);
    }
  };

  // The feed stays open while the page is hidden, so its title can count what is unread.
  const onVisibility = () => {
    if (document.visibilityState === "hidden") {
      hiddenAt = Date.now();
    } else if (hiddenAt && Date.now() - hiddenAt > STALE_MS) {
      attempt.abort();
    }
  };

  void run();
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    stop.abort();
    clearTimeout(gathering);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}
