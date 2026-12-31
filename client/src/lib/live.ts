import type { Change } from "@opsbot-desk/server/api";

/*
 * The page's end of the live updates. The server's end, and the protocol, are in
 * server/src/live.ts. An event says what changed; the caller fetches it.
 */

export interface LiveHandlers {
  /** The stream is open for the first time, or cannot pick up where it was: load everything. */
  onReload: () => void;
  onChange: (change: Change) => void;
  /** Whether updates are arriving. False while the page is trying to get back. */
  onState: (connected: boolean) => void;
}

const RETRY_MS = 3000;
/** A phone freezes a hidden page, and its stream can be dead without saying so. */
const STALE_MS = 10_000;

export function openLive(handlers: LiveHandlers): () => void {
  let source: EventSource | null = null;
  let last = "";
  let retry: ReturnType<typeof setTimeout> | undefined;
  let hiddenAt = 0;

  const connect = () => {
    clearTimeout(retry);
    source?.close();
    const stream = new EventSource(last ? `/api/events?after=${last}` : "/api/events");
    source = stream;
    const reload = (event: MessageEvent) => {
      last = event.lastEventId;
      handlers.onReload();
    };
    stream.addEventListener("open", () => handlers.onState(true));
    stream.addEventListener("ready", reload);
    stream.addEventListener("reset", reload);
    stream.addEventListener("change", (event: MessageEvent<string>) => {
      last = event.lastEventId;
      handlers.onChange(JSON.parse(event.data) as Change);
    });
    stream.addEventListener("error", () => {
      handlers.onState(false);
      // The browser retries a dropped stream itself, but gives up on one that was refused.
      if (stream.readyState === EventSource.CLOSED) {
        retry = setTimeout(connect, RETRY_MS);
      }
    });
  };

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
    source?.close();
    document.removeEventListener("visibilitychange", onVisibility);
  };
}
