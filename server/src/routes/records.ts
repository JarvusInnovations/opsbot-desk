import type { FastifyPluginAsync } from "fastify";
import { LIMITS, type RecordName } from "../api.ts";
import { isWellFormed } from "../plain.ts";
import { StoreError } from "../store/errors.ts";
import type { NewTold } from "../store/records.ts";
import { timeFrom } from "../time.ts";
import { id, recordName, shownLine, shownText } from "./schemas.ts";

const { sheet } = recordName;
const body = (properties: object, ...required: string[]) =>
  ({
    type: "object",
    additionalProperties: false,
    required: ["sheet", "id", ...required],
    properties: { ...recordName, ...properties },
  }) as const;

/**
 * The bot's own records, as it tells the Desk of them: which need the person, and what became of one.
 * The person marks one as done. The link from a card is posted with the card (routes/bot.ts).
 */
export const recordRoutes: FastifyPluginAsync = async (app) => {
  const { store } = app;
  const bot = { access: "bot" } as const;

  app.addHook("preValidation", async (request) => {
    if (!isWellFormed(request.body)) {
      throw new StoreError("invalid", "The text has half a character in it, which cannot be kept.");
    }
  });

  const note = shownLine(LIMITS.note);

  app.post<{ Body: RecordName & { note?: string } }>(
    "/records/done",
    { config: { access: "person" }, schema: { body: body({ note }) } },
    async (request) => {
      const { principal } = request;
      if (principal.kind !== "person") throw new Error("This route is for the person.");
      const { note: words, ...record } = request.body;
      const { done, repeated } = store.markRecordDone(record, principal.id, words);
      if (!repeated) {
        app.wakeForRecord(done);
        return done;
      }
      // Another device was first, and what was written here is not lost.
      return words !== undefined && words !== done.note ? noteOn(done.id, words) : done;
    },
  );

  /** With the Done, when the bot has not got that yet, and otherwise by itself. */
  const noteOn = (done: string, words: string) => {
    const { done: noted, follows } = store.noteRecordDone(done, words);
    if (follows) app.wakeForRecord(follows, true);
    return noted;
  };

  app.post<{ Params: { done: string }; Body: { note: string } }>(
    "/records/done/:done/note",
    {
      config: { access: "person" },
      schema: {
        params: { type: "object", required: ["done"], properties: { done: id } },
        body: {
          type: "object",
          additionalProperties: false,
          required: ["note"],
          properties: { note },
        },
      },
    },
    async ({ params, body: { note: words } }) => noteOn(params.done, words),
  );

  app.put<{ Params: { sheet: string }; Body: { records: NewTold[] } }>(
    "/bot/records/:sheet",
    {
      config: bot,
      // A full sheet with long addresses is more than other requests may be.
      bodyLimit: 2 * 1024 * 1024,
      schema: {
        params: { type: "object", required: ["sheet"], properties: { sheet } },
        body: {
          type: "object",
          additionalProperties: false,
          required: ["records"],
          properties: {
            records: {
              type: "array",
              maxItems: LIMITS.records,
              items: {
                type: "object",
                additionalProperties: false,
                required: ["id", "title"],
                properties: {
                  id: recordName.id,
                  title: shownLine(LIMITS.option),
                  due: { type: "string", format: "day-or-time" },
                  url: { type: "string", maxLength: 2000, format: "https-address" },
                  rank: { type: "number" },
                  // One that is not there is left out and named in the answer, so any words will do.
                  thread: { type: ["string", "null"], maxLength: 200 },
                  message: { type: ["string", "null"], maxLength: 200 },
                },
              },
            },
          },
        },
      },
    },
    async (request) => store.syncRecords(request.params.sheet, request.body.records),
  );

  app.get<{ Querystring: { sheet?: string } }>(
    "/bot/records",
    { config: bot, schema: { querystring: { type: "object", properties: { sheet } } } },
    async (request) => ({ sheets: store.toldRecords(request.query.sheet) }),
  );

  app.post<{ Body: RecordName & { outcome?: string } }>(
    "/bot/records/closed",
    { config: bot, schema: { body: body({ outcome: shownText(LIMITS.ask) }) } },
    async (request) => {
      const { outcome, ...record } = request.body;
      return store.recordClosed(record, outcome?.trim());
    },
  );

  app.post<{ Body: RecordName & { title: string } }>(
    "/bot/records/changed",
    { config: bot, schema: { body: body({ title: shownLine(LIMITS.option) }, "title") } },
    async (request) => {
      const { title, ...record } = request.body;
      return store.recordChanged(record, title);
    },
  );

  app.post<{ Body: RecordName & { thread: string; message?: string } }>(
    "/bot/records/link",
    { config: bot, schema: { body: body({ thread: id, message: id }, "thread") } },
    async (request) => {
      const { thread, message, ...record } = request.body;
      return store.linkRecord(record, thread, message);
    },
  );

  app.post<{ Body: RecordName }>(
    "/bot/records/unlink",
    { config: bot, schema: { body: body({}) } },
    async (request) => ({ unlinked: store.unlinkRecord(request.body) }),
  );

  /** What is asked for here counts as handed to the bot, unless it only peeks. */
  app.get<{ Querystring: { since: string; peek: boolean } }>(
    "/bot/records/done",
    {
      config: bot,
      schema: {
        querystring: {
          type: "object",
          required: ["since"],
          properties: {
            since: { type: "string", format: "date-time" },
            peek: { type: "boolean", default: false },
          },
        },
      },
    },
    async ({ query }) => store.doneRecords(timeFrom(query.since), query),
  );
};
