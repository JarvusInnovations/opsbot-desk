import type { FastifyPluginAsync } from "fastify";
import { type Deprecated, LIMITS, type RecordName } from "../api.ts";
import { authorOf } from "../approvals.ts";
import { checkContracts } from "../records/contracts.ts";
import { isWellFormed } from "../plain.ts";
import { StoreError } from "../store/errors.ts";
import type { NewTold } from "../store/records.ts";
import { timeFrom } from "../time.ts";
import { id, recordName, shownLine, writtenText } from "./schemas.ts";

const { sheet } = recordName;
const body = (properties: object, ...required: string[]) =>
  ({
    type: "object",
    additionalProperties: false,
    required: ["sheet", "id", ...required],
    properties: { ...recordName, ...properties },
  }) as const;

const TELLING =
  "This command goes with the next release. Map the sheet to the task contract, and the Desk reads the tasks where they are: references/contracts.md of the skill.";
const READ =
  "The Desk reads this sheet where it is, so nothing was taken. This command goes with the next release.";

/**
 * The bot's own records. Those of a sheet that is mapped to a contract are read where they are, and a
 * Done is written there. Of any other the bot tells the Desk, as before there were contracts, which goes
 * with the next release. The link from a card is posted with the card (routes/bot.ts).
 */
export const recordRoutes: FastifyPluginAsync = async (app) => {
  const { store, records } = app;
  /** What the bot is told beside what it asked for. */
  const going = ({ sheet: of }: Pick<RecordName, "sheet">): Deprecated => ({
    deprecated: store.isMapped(of) ? READ : TELLING,
  });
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
      if (store.isMapped(record.sheet)) {
        return records.done({ id: principal.id, author: authorOf(principal) }, record, words);
      }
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
    async ({ principal, params, body: { note: words } }) => {
      if (principal.kind !== "person") throw new Error("This route is for the person.");
      return store.writtenBy(params.done)
        ? records.note({ id: principal.id, author: authorOf(principal) }, params.done, words)
        : noteOn(params.done, words);
    },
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
    async ({ params, body: told }) => ({
      ...store.syncRecords(params.sheet, told.records),
      ...going(params),
    }),
  );

  app.get<{ Querystring: { sheet?: string } }>(
    "/bot/records",
    { config: bot, schema: { querystring: { type: "object", properties: { sheet } } } },
    async (request) => ({ sheets: store.toldRecords(request.query.sheet) }),
  );

  app.post<{ Body: RecordName & { outcome?: string } }>(
    "/bot/records/closed",
    { config: bot, schema: { body: body({ outcome: writtenText(LIMITS.ask) }) } },
    async (request) => {
      const { outcome, ...record } = request.body;
      return { ...store.recordClosed(record, outcome?.trim()), ...going(record) };
    },
  );

  app.post<{ Body: RecordName & { title: string } }>(
    "/bot/records/changed",
    { config: bot, schema: { body: body({ title: shownLine(LIMITS.option) }, "title") } },
    async (request) => {
      const { title, ...record } = request.body;
      return { ...store.recordChanged(record, title), ...going(record) };
    },
  );

  app.post<{ Body: RecordName & { thread: string; message?: string } }>(
    "/bot/records/link",
    { config: bot, schema: { body: body({ thread: id, message: id }, "thread") } },
    async (request) => {
      const { thread, message, ...record } = request.body;
      return { ...store.linkRecord(record, thread, message), ...going(record) };
    },
  );

  app.post<{ Body: RecordName }>(
    "/bot/records/unlink",
    { config: bot, schema: { body: body({}) } },
    async (request) => ({ unlinked: store.unlinkRecord(request.body), ...going(request.body) }),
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

  // ------------------------------------------------------------------- with a contract

  /** What the person did to records that have a contract, once the bot's remote has it. */
  app.get<{ Querystring: { since: string } }>(
    "/bot/records/changes",
    {
      config: bot,
      schema: {
        querystring: {
          type: "object",
          required: ["since"],
          properties: { since: { type: "string", format: "date-time" } },
        },
      },
    },
    async ({ query }) => ({ changes: store.acts.since(timeFrom(query.since)) }),
  );

  /** The bot's cycle has ended, so what it wrote is pushed, or is about to be. */
  app.post("/bot/records/pull", { config: bot }, async (_request, reply) => {
    records.cycleEnded();
    return reply.code(202).send({ records: records.state() });
  });

  /** A mapping against the definitions of the bot's sheets, before either is committed. */
  app.post<{ Body: { contracts?: unknown; sheets: Record<string, string> } }>(
    "/bot/contracts/check",
    {
      config: bot,
      bodyLimit: 2 * 1024 * 1024,
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["sheets"],
          properties: {
            contracts: {},
            sheets: {
              type: "object",
              maxProperties: 500,
              additionalProperties: { type: "string", maxLength: 1024 * 1024 },
            },
          },
        },
      },
    },
    async ({ body: { contracts, sheets } }) => ({
      contracts: checkContracts(contracts, new Map(Object.entries(sheets))).map(
        ({ mapped: _, ...check }) => check,
      ),
    }),
  );
};
