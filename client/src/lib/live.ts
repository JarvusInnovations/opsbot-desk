import type { Notice } from "@opsbot-desk/server/api";

/*
 * The page's end of the live updates. The server's end, and what is on the wire, are in
 * server/src/live.ts. It follows the house style for live updates. A notice says what changed;
 * the caller fetches it.
 */

/** What to look at again: everything, or what the notices name. */
export type LiveChange = { all: true } | { all: false; notices: Notice[] };

/** Notices this close together arrive as one change. */
const WINDOW_MS = 100;
/** A phone freezes a hidden page, and its stream can be dead without saying so. */
const STALE_MS = 10_000;

const backoff = (attempt: number) =>
  Math.min(30_000, 1000 * 2 ** attempt) * (0.5 + Math.random() / 2);

/** Follows the feed until the returned function is called. */
export function followLive(
  onChange: (change: LiveChange) => void,
  /** Whether updates are arriving. False while the page is trying to get back. */
  onState: (connected: boolean) => void,
): () => void {
  let source: EventSource | undefined;
  let cursor = "";
  let attempt = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let window: ReturnType<typeof setTimeout> | undefined;
  let all = false;
  let notices: Notice[] = [];
  let hiddenAt = 0;

  const flush = () => {
    window = undefined;
    const change: LiveChange = all ? { all } : { all, notices };
    all = false;
    notices = [];
    onChange(change);
  };
  // A fixed window from the first notice. A debounce would never fire under a steady flow.
  const queue = () => {
    window ??= setTimeout(flush, WINDOW_MS);
  };

  const refresh = () => {
    all = true;
  };

  const connect = () => {
    clearTimeout(retry);
    source?.close();
    const query = cursor ? `?after=${encodeURIComponent(cursor)}` : "";
    const stream = new EventSource(`/api/live/stream${query}`);
    source = stream;
    const on = (type: string, handle: (event: MessageEvent<string>) => void) =>
      stream.addEventListener(type, (event: MessageEvent<string>) => {
        cursor = event.lastEventId;
        handle(event);
        queue();
      });
    on("ready", refresh);
    on("reset", refresh);
    on("message", ({ data }) => notices.push(JSON.parse(data) as Notice));
    stream.addEventListener("open", () => {
      attempt = 0;
      onState(true);
    });
    stream.addEventListener("error", () => {
      onState(false);
      // The browser retries a dropped stream, but gives up for good on any answer but a 200.
      if (stream.readyState === EventSource.CLOSED) {
        retry = setTimeout(connect, backoff(attempt));
        attempt += 1;
      }
    });
  };

  // The stream stays open while the page is hidden, so its title can count what is unread.
  const onVisibility = () => {
    if (document.visibilityState === "hidden") {
      hiddenAt = Date.now();
    } else if (hiddenAt && Date.now() - hiddenAt > STALE_MS) {
      connect();
    }
  };

  connect();
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    clearTimeout(retry);
    clearTimeout(window);
    source?.close();
    document.removeEventListener("visibilitychange", onVisibility);
  };
}
