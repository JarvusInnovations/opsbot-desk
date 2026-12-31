import { Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import type { Batch } from "./api.ts";
import type { Store } from "./store/store.ts";

/*
 * Live updates: one feed at one URL, all in this file. The store only keeps the log. It follows
 * the house style for live updates.
 *
 *   GET /api/live?after=<cursor>&wait=<seconds>
 *
 * A client that names text/event-stream in Accept gets a stream. Any other gets JSON, {events,
 * cursor, reset}, held up to `wait` seconds when there is nothing new. On the stream:
 *
 *   event: ready   a first connection. Its id is where the log stands now: load what you show.
 *   event: reset   the cursor sent cannot be used. Load everything, and go on from this id.
 *   (no name)      one notice, {id, type, subjects, at}. It never carries content.
 *
 * Each connection reads the log at its own pace. A write only wakes it, so a slow reader holds
 * nothing in memory and a missed wake costs one heartbeat. A cursor is `<epoch>.<number>`, and a
 * restored store has a new epoch. A client treats it as opaque, and it works in both forms.
 */

const HEARTBEAT_MS = 15_000;
const LONGEST_WAIT_S = 25;
const BATCH = 500;
/** Held requests at a time. Apart, so that open pages can never keep the bot from hearing. */
const MAX_HELD = { person: 20, bot: 4 };

/** A stream only for a client that names the type. A wildcard gets JSON, which any can read. */
export function wantsStream(accept = ""): boolean {
  const weight = (type: string): number => {
    for (const range of accept.toLowerCase().split(",")) {
      const [name, ...params] = range.split(";").map((part) => part.trim());
      if (name === type) return Number(params.find((p) => p.startsWith("q="))?.slice(2) ?? 1);
    }
    return 0;
  };
  const stream = weight("text/event-stream");
  return stream > 0 && stream >= weight("application/json");
}

function frame(id: string, data: unknown, event?: string): string {
  return `id: ${id}\n${event ? `event: ${event}\n` : ""}data: ${JSON.stringify(data)}\n\n`;
}

/** Everything after a cursor. With no cursor: no events, only where the log stands now. */
function readAfter(store: Store, cursor: string): Batch {
  const epoch = store.epoch();
  const id = (at: number) => `${epoch}.${at}`;
  if (!cursor) return { events: [], cursor: id(store.latestCursor()), reset: false };
  const sent = /^([0-9a-f]+)\.(\d{1,15})$/.exec(cursor);
  const changes = sent?.[1] === epoch ? store.changesAfter(Number(sent[2]), BATCH) : null;
  if (!changes) return { events: [], cursor: id(store.latestCursor()), reset: true };
  const events = changes.map(({ cursor: at, ...notice }) => ({ id: id(at), ...notice }));
  return { events, cursor: events.at(-1)?.id ?? cursor, reset: false };
}

/** Resolves at the next change, after `ms`, or when the connection ends. */
function nap(store: Store, ms: number, signal: AbortSignal) {
  const { promise, resolve } = Promise.withResolvers<void>();
  const cancel = () => {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
    stop();
    resolve();
  };
  const timer = setTimeout(cancel, ms);
  const stop = store.onChange(cancel);
  signal.addEventListener("abort", cancel);
  if (signal.aborted) cancel();
  return { done: promise, cancel };
}

interface Held {
  store: Store;
  cursor: string;
  signal: AbortSignal;
  /** Asked before every answer, however long the request was held. */
  allowed: () => boolean;
}

/** The JSON form. Null: access was lost while the request was held. */
async function poll({ store, cursor, signal, allowed }: Held, waitMs: number) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    // Waiting starts before reading. The other order loses a change that lands in between.
    const next = nap(store, Math.max(0, deadline - Date.now()), signal);
    try {
      if (!allowed()) return null;
      const batch = readAfter(store, cursor);
      const quiet = cursor !== "" && !batch.reset && batch.events.length === 0;
      if (!quiet || Date.now() >= deadline || signal.aborted) return batch;
      await next.done;
    } finally {
      next.cancel();
    }
  }
}

/** The stream form. It ends when access is lost, and the reconnect gets the refusal. */
async function* follow({ store, cursor: from, signal, allowed }: Held) {
  // Spread out, so a restart does not bring every page back at once.
  yield `retry: ${1000 + Math.floor(Math.random() * 3000)}\n\n`;
  let cursor = from;
  while (!signal.aborted) {
    const next = nap(store, HEARTBEAT_MS, signal);
    try {
      if (!allowed()) return;
      const batch = readAfter(store, cursor);
      if (!cursor || batch.reset) yield frame(batch.cursor, {}, batch.reset ? "reset" : "ready");
      for (const event of batch.events) yield frame(event.id, event);
      const quiet = cursor === batch.cursor;
      cursor = batch.cursor;
      if (!quiet) continue;
      yield ": keep-alive\n\n";
      await next.done;
    } finally {
      next.cancel();
    }
  }
}

export function registerLive(app: FastifyInstance, store: Store): void {
  const closing = new AbortController();
  const held = { person: 0, bot: 0 };

  // Ends the held requests, and gives them a moment to say so before their sockets are closed.
  app.addHook("preClose", async () => {
    closing.abort();
    for (let i = 0; i < 20 && held.person + held.bot > 0; i++) await Bun.sleep(25);
  });

  app.get<{ Querystring: { after?: string; wait: number } }>(
    "/api/live",
    {
      config: { access: "both" },
      // A HEAD twin would run the stream with nobody reading it.
      exposeHeadRoute: false,
      schema: {
        querystring: {
          type: "object",
          properties: {
            after: { type: "string" },
            wait: { type: "integer", minimum: 0, maximum: LONGEST_WAIT_S, default: 0 },
          },
        },
      },
    },
    async (request, reply) => {
      const stream = wantsStream(request.headers.accept);
      const gone = new AbortController();
      // Only what is held open counts. A question that is answered at once is never refused.
      if (stream || request.query.wait > 0) {
        const { kind } = request.principal;
        if (held[kind] >= MAX_HELD[kind]) {
          return reply
            .code(429)
            .header("retry-after", "5")
            .send({ error: "too_many_held", message: "Too many pages are open on this Desk." });
        }
        held[kind] += 1;
        const release = () => {
          held[kind] -= 1;
          gone.abort();
        };
        if (reply.raw.destroyed) release();
        else reply.raw.once("close", release);
      }
      // The header wins: a browser's own reconnect repeats the first address, old cursor and all.
      const header = request.headers["last-event-id"];
      const from: Held = {
        store,
        cursor: (typeof header === "string" && header) || request.query.after || "",
        signal: AbortSignal.any([gone.signal, closing.signal]),
        allowed: () => app.stillAllowed(request),
      };
      if (!stream) {
        const batch = await poll(from, request.query.wait * 1000);
        return (
          batch ??
          reply.code(403).send({ error: "forbidden", message: "This is no longer open to you." })
        );
      }
      return reply
        .headers({
          "content-type": "text/event-stream",
          "cache-control": "no-store, no-transform",
          incremental: "?1",
          "x-accel-buffering": "no",
        })
        .send(Readable.from(follow(from)));
    },
  );
}
