import type { FastifyPluginAsync } from "fastify";
import { LIMITS } from "../api.ts";
import type { NewWork, SessionReport, WorkEvent } from "../store/store.ts";
import { SEEN } from "../store/work-state.ts";
import { id, threadParams, writtenLine } from "./schemas.ts";

const line = (maxLength: number) =>
  ({ type: "string", minLength: 1, maxLength, format: "plain-line" }) as const;
const ref = line(LIMITS.workRef);
/** Written one way, so that two can be compared as they are. */
const at = {
  type: "string",
  pattern: "^\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d\\.\\d{3}Z$",
} as const;
const alive = { type: "array", maxItems: LIMITS.workAlive, items: ref } as const;
/** Cards of what the bot owes in the same thread. */
const owed = {
  type: "array",
  minItems: 1,
  maxItems: LIMITS.cards,
  uniqueItems: true,
  items: id,
} as const;

interface Links {
  ref: string;
  owed: string[];
}

interface End {
  ref: string;
  state: "finished" | "failed" | "stopped";
  outcome?: string;
}

/** The workers the bot started for a thread. The person sees each as a card on a message. */
export const workRoutes: FastifyPluginAsync = async (app) => {
  const { store, work } = app;
  const bot = { access: "bot" } as const;

  app.get<{ Querystring: { thread?: string } }>(
    "/bot/work",
    {
      config: bot,
      schema: { querystring: { type: "object", properties: { thread: id } } },
    },
    async (request) => ({ work: store.openWork(request.query.thread) }),
  );

  app.post<{ Params: { thread: string }; Body: NewWork }>(
    "/bot/threads/:thread/work",
    {
      config: bot,
      schema: {
        params: threadParams,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["label", "ref"],
          properties: {
            message: id,
            label: writtenLine(LIMITS.workLabel),
            kind: { type: "string", pattern: "^[\\p{L}\\p{N}][\\p{L}\\p{N}-]{0,23}$" },
            ref,
            owed,
          },
        },
      },
    },
    async (request, reply) => {
      const started = work.start(request.params.thread, request.body);
      return reply.code(started.repeated ? 200 : 201).send(started);
    },
  );

  const links = {
    body: {
      type: "object",
      additionalProperties: false,
      required: ["ref", "owed"],
      properties: { ref, owed },
    },
  } as const;

  app.post<{ Body: Links }>("/bot/work/link", { config: bot, schema: links }, async ({ body }) => ({
    work: store.linkWork(body.ref, body.owed),
  }));

  app.post<{ Body: Links }>(
    "/bot/work/unlink",
    { config: bot, schema: links },
    async ({ body }) => ({ work: store.unlinkWork(body.ref, body.owed) }),
  );

  // An unknown key is no error: a harness reports every worker, and most are on no thread.
  app.post<{ Body: WorkEvent }>(
    "/bot/work/event",
    {
      config: bot,
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["ref"],
          minProperties: 2,
          properties: {
            ref,
            step: line(LIMITS.workStep),
            state: { enum: ["running", "waiting"] },
            link: { type: "string", maxLength: 2000, format: "https-address" },
            at,
            seen: { enum: SEEN },
            on: line(LIMITS.workStep),
            waits: alive,
            why: line(LIMITS.workOutcome),
            session: ref,
          },
          // How it stands is told by the harness, with a time, or by the bot, without one.
          dependencies: {
            seen: ["at"],
            on: ["seen"],
            waits: ["seen"],
            why: ["seen"],
          },
          not: { required: ["at", "state"] },
        },
      },
    },
    async (request) => ({ work: work.event(request.body) }),
  );

  app.post<{ Body: SessionReport }>(
    "/bot/work/session",
    {
      config: bot,
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["session", "at", "alive"],
          properties: { session: ref, at, alive, over: { type: "boolean" } },
        },
      },
    },
    async (request) => ({ ended: work.session(request.body).length }),
  );

  app.post<{ Body: End }>(
    "/bot/work/end",
    {
      config: bot,
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["ref", "state"],
          properties: {
            ref,
            state: { enum: ["finished", "failed", "stopped"] },
            outcome: writtenLine(LIMITS.workOutcome),
          },
        },
      },
    },
    async (request) => {
      const { ref: key, state, outcome } = request.body;
      return { work: work.end(key, state, outcome) };
    },
  );
};
