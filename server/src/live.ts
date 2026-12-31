import { Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import type { Change } from "./api.ts";
import type { Store } from "./store/store.ts";

/*
 * Live updates over server-sent events. The stream is all in this file; the store only keeps the
 * log. It follows the house style for live updates.
 *
 *   event: ready   a first connection. Its id is where the log stands now: load what you show.
 *   event: reset   the cursor sent cannot be used. Load everything, and go on from this id.
 *   (no name)      one notice, {id, type, subjects, at}. It never carries content.
 *
 * Each connection reads the log at its own pace. A write only wakes it, so a slow reader holds
 * nothing in memory and a missed wake costs one heartbeat. A cursor is `<epoch>.<number>`, and a
 * restored store has a new epoch. A client treats it as opaque.
 */

const HEARTBEAT_MS = 15_000;
const BATCH = 500;
/** One person's pages, and a few more. */
const MAX_HELD = 20;

function frame(id: string, data: unknown, event?: string): string {
  return `id: ${id}\n${event ? `event: ${event}\n` : ""}data: ${JSON.stringify(data)}\n\n`;
}

/** Resolves at the next change, after the heartbeat, or when the connection ends. */
function nap(store: Store, signal: AbortSignal) {
  const { promise, resolve } = Promise.withResolvers<void>();
  const cancel = () => {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
    stop();
    resolve();
  };
  const timer = setTimeout(cancel, HEARTBEAT_MS);
  const stop = store.onChange(cancel);
  signal.addEventListener("abort", cancel);
  if (signal.aborted) cancel();
  return { done: promise, cancel };
}

async function* follow(store: Store, resumeFrom: string, signal: AbortSignal) {
  // Spread out, so a restart does not bring every page back at once.
  yield `retry: ${1000 + Math.floor(Math.random() * 3000)}\n\n`;
  const epoch = store.epoch();
  const id = (cursor: number) => `${epoch}.${cursor}`;
  const sent = /^([0-9a-f]+)\.(\d{1,15})$/.exec(resumeFrom);
  /** Below zero: a cursor that cannot be used. Null: none was sent. */
  let at = !resumeFrom ? null : sent?.[1] === epoch ? Number(sent[2]) : -1;

  while (!signal.aborted) {
    // Waiting starts before reading. The other order loses a change that lands in between.
    const next = nap(store, signal);
    try {
      const changes: Change[] | null = at === null ? null : store.changesAfter(at, BATCH);
      if (changes === null) {
        const event = at === null ? "ready" : "reset";
        at = store.latestCursor();
        yield frame(id(at), {}, event);
        continue;
      }
      for (const { cursor, ...notice } of changes) {
        at = cursor;
        yield frame(id(cursor), { id: id(cursor), ...notice });
      }
      if (changes.length > 0) continue;
      yield ": keep-alive\n\n";
      await next.done;
    } finally {
      next.cancel();
    }
  }
}

export function registerLive(app: FastifyInstance, store: Store): void {
  const closing = new AbortController();
  let held = 0;

  // Ends the held streams, and gives them a moment to say so before their sockets are closed.
  app.addHook("preClose", async () => {
    closing.abort();
    for (let i = 0; i < 20 && held > 0; i++) await Bun.sleep(25);
  });

  app.get<{ Querystring: { after?: string } }>(
    "/api/live/stream",
    {
      config: { access: "person" },
      // A HEAD twin would run the stream with nobody reading it.
      exposeHeadRoute: false,
      schema: { querystring: { type: "object", properties: { after: { type: "string" } } } },
    },
    async (request, reply) => {
      if (held >= MAX_HELD) {
        return reply
          .code(429)
          .header("retry-after", "5")
          .send({ error: "too_many_streams", message: "Too many pages are open on this Desk." });
      }
      const gone = new AbortController();
      if (reply.raw.destroyed) gone.abort();
      else {
        held += 1;
        reply.raw.once("close", () => {
          held -= 1;
          gone.abort();
        });
      }
      // The header wins: a browser's own reconnect repeats the first address, old cursor and all.
      const header = request.headers["last-event-id"];
      const resumeFrom = (typeof header === "string" && header) || request.query.after || "";
      return reply
        .headers({
          "content-type": "text/event-stream",
          "cache-control": "no-store, no-transform",
          incremental: "?1",
          "x-accel-buffering": "no",
        })
        .send(
          Readable.from(follow(store, resumeFrom, AbortSignal.any([gone.signal, closing.signal]))),
        );
    },
  );
}
