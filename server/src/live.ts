import type { FastifyInstance } from "fastify";
import type { ServerResponse } from "node:http";
import type { Store } from "./store/store.ts";

/*
 * Live updates over server-sent events. Everything about the stream is in this file; the store
 * only keeps the change log.
 *
 *   event: ready   the stream is open. Its id is where the log stands now: load what you show.
 *   event: change  one line of the log, {cursor, kind, thread, message}. Never any content.
 *   event: reset   the cursor you resumed from is gone. Reload everything.
 *
 * Ids are `<epoch>.<cursor>`. A browser sends the last one back as Last-Event-ID when it
 * reconnects by itself; a page that opens a new stream passes it as `?after=`.
 */

const KEEP_ALIVE_MS = 25_000;
const RETRY_MS = 2_000;
/** A reader this far behind is not reading. It is cut off and resumes from its cursor. */
const MAX_BUFFERED = 1024 * 1024;

function cursorFrom(id: string, epoch: string): number | null {
  const match = /^([0-9a-f]+)\.(\d+)$/.exec(id);
  return match && match[1] === epoch ? Number(match[2]) : null;
}

export function registerLive(app: FastifyInstance, store: Store): void {
  const open = new Set<ServerResponse>();

  app.get<{ Querystring: { after?: string } }>(
    "/api/events",
    { config: { access: "person" } },
    (request, reply) => {
      const epoch = store.epoch();
      const header = request.headers["last-event-id"];
      const resumeFrom = (typeof header === "string" && header) || request.query.after || "";

      reply.hijack();
      const out = reply.raw;
      out.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-store",
        "x-accel-buffering": "no",
      });
      const send = (event: string, cursor: number, data: unknown) =>
        out.write(`id: ${epoch}.${cursor}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      out.write(`retry: ${RETRY_MS}\n\n`);

      let at = store.latestCursor();
      if (resumeFrom) {
        const from = cursorFrom(resumeFrom, epoch);
        if (from === null || store.changesAfter(from) === null) send("reset", at, {});
        else at = from;
      } else {
        send("ready", at, {});
      }

      const catchUp = () => {
        const changes = store.changesAfter(at);
        if (changes === null) {
          at = store.latestCursor();
          send("reset", at, {});
          return;
        }
        for (const change of changes) {
          at = change.cursor;
          send("change", at, change);
        }
        if (out.writableLength > MAX_BUFFERED) out.destroy();
      };
      catchUp();
      const stop = store.onChange(catchUp);
      const beat = setInterval(() => out.write(": still here\n\n"), KEEP_ALIVE_MS);
      open.add(out);
      out.on("close", () => {
        stop();
        clearInterval(beat);
        open.delete(out);
      });
    },
  );

  app.addHook("preClose", async () => {
    for (const out of open) out.end();
  });
}
