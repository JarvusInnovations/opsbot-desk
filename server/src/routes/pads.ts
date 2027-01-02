import type { FastifyPluginAsync } from "fastify";
import {
  type Annotation,
  type BotLine,
  LIMITS,
  type PadAdded,
  type PadAnnotated,
  type PadSent,
} from "../api.ts";
import { authorOf } from "../approvals.ts";
import { personId } from "../auth.ts";
import { isAnnotationValue, isLabel } from "../event-pads.ts";
import { deviceName } from "../pad-lock.ts";
import { type NewPadEvent, type PadName, padName } from "../pads.ts";
import { withoutMarks } from "../outline.ts";
import { NOT_PAIRED, PAIRED, isWellFormed } from "../plain.ts";
import { StoreError } from "../store/errors.ts";
import { isDay } from "../time.ts";
import { id, sendKey } from "./schemas.ts";

interface Key {
  key: string;
}
interface Range {
  from: string;
  to: string;
}

const params = {
  type: "object",
  required: ["key"],
  properties: {
    key: {
      type: "string",
      pattern: `^(?:day:\\d{4}-\\d\\d-\\d\\d|event:[A-Za-z0-9_-]{1,${LIMITS.padId}})$`,
    },
  },
} as const;
const device = { type: "string", pattern: "^[A-Za-z0-9-]{16,64}$" } as const;
const day = { type: "string", pattern: "^\\d{4}-\\d\\d-\\d\\d$" } as const;
const range = {
  type: "object",
  required: ["from", "to"],
  properties: { from: day, to: day },
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;

function named({ key }: Key): PadName {
  const name = padName(key);
  if (name.kind === "day" && !isDay(name.of)) {
    throw new StoreError("invalid", `“${name.of}” is no day of the calendar.`);
  }
  return name;
}

function checked({ from, to }: Range): [string, string] {
  if (!isDay(from) || !isDay(to)) {
    throw new StoreError("invalid", "from and to must be days of the calendar.");
  }
  const days = (Date.parse(to) - Date.parse(from)) / DAY_MS + 1;
  if (days < 1 || days > LIMITS.padDays) {
    throw new StoreError(
      "invalid",
      `from must not be after to, and at most ${LIMITS.padDays} days can be asked for.`,
    );
  }
  return [from, to];
}

/** A line of the bot's as it is kept: one line, and only its words. */
function botLine({ text, todo = false }: { text: string; todo?: boolean }): BotLine {
  const words = withoutMarks(text.trim()).trim();
  if (!words || /[\p{Cc}\u2028\u2029]/u.test(words)) {
    throw new StoreError("invalid", "A line is one line of words, without breaks or tabs.");
  }
  if (/^\[[ xX]\](?: |$)/.test(words)) {
    throw new StoreError("invalid", "A line is only its words. Say apart that it is a todo.");
  }
  return { text: words, todo };
}

/** What the person reads of an annotation has to be all there is of it. */
function checkedAnnotations(set: Annotation[], unset: string[]): void {
  const labels = [...set.map(({ label }) => label), ...unset];
  if (!labels.length) throw new StoreError("invalid", "Say what to set or to take off.");
  for (const label of labels) {
    if (isLabel(label)) continue;
    throw new StoreError(
      "invalid",
      `A label is one line of at most ${LIMITS.annotationLabel} characters, with nothing hidden in it and no “=”.`,
    );
  }
  for (const { label, value } of set) {
    if (isAnnotationValue(value)) {
      if (new RegExp(PAIRED, "u").test(value)) continue;
      throw new StoreError("invalid", `The value of “${label}” ${NOT_PAIRED}.`);
    }
    throw new StoreError(
      "invalid",
      `The value of “${label}” is one line of at most ${LIMITS.annotationValue} characters, with nothing hidden in it.`,
    );
  }
  const twice = labels.find((label, i) => labels.indexOf(label) !== i);
  if (twice !== undefined) throw new StoreError("invalid", `“${twice}” is there twice.`);
}

/**
 * Pads, for the person who types in them and for the bot, which reads them when it is told to, and adds
 * lines and annotations of its own. Nothing here wakes the bot, writes to its wake file or is pushed, but for lines the person sends it.
 */
export const padRoutes: FastifyPluginAsync = async (app) => {
  const { pads, store } = app;
  const person = { access: "person" } as const;
  const bot = { access: "bot" } as const;

  app.addHook("preValidation", async (request) => {
    if (!isWellFormed(request.body)) {
      throw new StoreError("invalid", "The text has half a character in it, which cannot be kept.");
    }
  });

  app.get<{ Querystring: Range }>(
    "/pads/days",
    { config: person, schema: { querystring: range } },
    async ({ query }) => ({ days: await pads.daysWithNotes(...checked(query)) }),
  );

  app.get("/pads/todos", { config: person }, async () => ({ todos: await pads.openTodos() }));

  app.get<{ Params: Key; Querystring: { device?: string } }>(
    "/pads/:key",
    {
      config: person,
      schema: { params, querystring: { type: "object", properties: { device } } },
    },
    async (request) => {
      const name = named(request.params);
      const pad = await pads.read(name);
      return { pad, lock: pads.lockOf(name, request.query.device) };
    },
  );

  app.put<{
    Params: Key;
    Body: { body: string; base: string | null; device: string; event?: NewPadEvent };
  }>(
    "/pads/:key",
    {
      config: person,
      // The longest text is more bytes than other requests may have.
      bodyLimit: 1024 * 1024,
      schema: {
        params,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["body", "base", "device"],
          properties: {
            body: { type: "string", maxLength: LIMITS.pad },
            base: { type: ["string", "null"], maxLength: 64 },
            device,
            event: {
              type: "object",
              additionalProperties: false,
              required: ["calendar", "event", "start", "title"],
              properties: {
                calendar: { type: "string", minLength: 1, maxLength: 200 },
                event: { type: "string", minLength: 1, maxLength: 1024 },
                start: { type: "string", format: "day-or-time" },
                title: { type: "string", maxLength: 1000 },
              },
            },
          },
        },
      },
    },
    async (request) => {
      const { principal } = request;
      if (principal.kind !== "person") throw new Error("This route is for the person.");
      return pads.save(named(request.params), authorOf(principal), request.body);
    },
  );

  /** The one way from a pad to the bot: some lines, as a message of the person's. */
  app.post<{
    Params: Key;
    Body: {
      lines: number[];
      version: string;
      device: string;
      thread: string | null;
      key: string;
    };
  }>(
    "/pads/:key/send",
    {
      config: person,
      schema: {
        params,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["lines", "version", "device", "thread", "key"],
          properties: {
            /** Their numbers, from 1. What is under each goes with it. */
            lines: {
              type: "array",
              minItems: 1,
              maxItems: LIMITS.pad,
              items: { type: "integer", minimum: 1 },
            },
            /** What the numbers were read from. */
            version: { type: "string", maxLength: 64 },
            device,
            /** Null: a new one. */
            thread: { ...id, type: ["string", "null"] },
            key: sendKey,
          },
        },
      },
    },
    async (request, reply): Promise<PadSent> => {
      const { principal } = request;
      if (principal.kind !== "person") throw new Error("This route is for the person.");
      const name = named(request.params);
      const { lines, version: base, device: by, thread, key } = request.body;
      const before = store.sentWith(key);
      const message =
        before ??
        (await pads.send(name, authorOf(principal), { lines, base, device: by }, (text, pad) => {
          const sent = store.sendFromPerson({
            person: personId(request),
            thread,
            text,
            files: [],
            sendKey: key,
            pad,
          });
          if (!sent.repeated) app.wakeLoop(sent.message);
          return sent;
        }));
      reply.code(201);
      return { message, pad: await pads.read(name) };
    },
  );

  app.post<{ Params: Key; Body: { device: string; take?: boolean } }>(
    "/pads/:key/lock",
    {
      config: person,
      schema: {
        params,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["device"],
          properties: { device, take: { type: "boolean" } },
        },
      },
    },
    async (request) => {
      const { device: id, take = false } = request.body;
      const name = named(request.params);
      await pads.needed();
      return { lock: pads.lock(name, id, deviceName(request.headers["user-agent"]), take) };
    },
  );

  app.delete<{ Params: Key; Body: { device: string } }>(
    "/pads/:key/lock",
    {
      config: person,
      schema: {
        params,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["device"],
          properties: { device },
        },
      },
    },
    async (request, reply) => {
      await pads.needed();
      pads.locks.release(named(request.params).key, request.body.device);
      return reply.code(204).send();
    },
  );

  // ------------------------------------------------------------------------- for the bot

  app.get<{ Querystring: Range }>(
    "/bot/pads",
    { config: bot, schema: { querystring: range } },
    async ({ query }) => ({ pads: await pads.between(...checked(query)) }),
  );

  app.get("/bot/pads/todos", { config: bot }, async () => ({ todos: await pads.openTodos() }));

  app.get<{ Params: Key }>(
    "/bot/pads/:key",
    { config: bot, schema: { params } },
    async (request) => ({ pad: await pads.read(named(request.params)) }),
  );

  app.post<{
    Body: { event: string; calendar?: string; set?: Annotation[]; unset?: string[] };
  }>(
    "/bot/pads/annotations",
    {
      config: bot,
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["event"],
          properties: {
            event: { type: "string", minLength: 1, maxLength: 1024 },
            calendar: { type: "string", minLength: 1, maxLength: 200 },
            set: {
              type: "array",
              maxItems: 50,
              items: {
                type: "object",
                additionalProperties: false,
                required: ["label", "value"],
                properties: { label: { type: "string" }, value: { type: "string" } },
              },
            },
            unset: { type: "array", maxItems: 50, items: { type: "string" } },
          },
        },
      },
    },
    async ({ body: { event, calendar, set = [], unset = [] } }): Promise<PadAnnotated> => {
      checkedAnnotations(set, unset);
      return pads.annotate({ event, calendar }, { set, unset });
    },
  );

  app.post<{ Params: Key; Body: { lines: { text: string; todo?: boolean }[] } }>(
    "/bot/pads/:key/lines",
    {
      config: bot,
      schema: {
        params,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["lines"],
          properties: {
            lines: {
              type: "array",
              minItems: 1,
              maxItems: LIMITS.padLines,
              items: {
                type: "object",
                additionalProperties: false,
                required: ["text"],
                properties: {
                  text: { type: "string", minLength: 1, maxLength: LIMITS.padLine },
                  todo: { type: "boolean" },
                },
              },
            },
          },
        },
      },
    },
    async (request, reply): Promise<PadAdded> => {
      const added = await pads.add(named(request.params), request.body.lines.map(botLine));
      reply.code(201);
      return added;
    },
  );
};
