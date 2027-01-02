import type { FastifyPluginAsync } from "fastify";
import { LIMITS } from "../api.ts";
import type { NewOwed } from "../store/owed.ts";
import { timeFrom } from "../time.ts";
import { id, owedCard, threadParams, wakesAt, writtenLine } from "./schemas.ts";

const sinceQuery = {
  type: "object",
  required: ["since"],
  properties: { since: { type: "string", format: "date-time" } },
} as const;
const byId = { type: "object", required: ["id"], properties: { id } } as const;

/**
 * What the bot owes in a thread. It mostly comes as a card of a post and is settled by one
 * (routes/bot.ts). Here the bot puts one on a thread without a message, says when it wakes, settles it
 * and lists them.
 * All the person can do is nudge.
 */
export const owedRoutes: FastifyPluginAsync = async (app) => {
  const { store, config } = app;
  const bot = { access: "bot" } as const;
  const staleMs = config.owedStaleMinutes * 60_000;

  app.post<{ Params: { thread: string }; Body: NewOwed & { messages?: string[] } }>(
    "/bot/threads/:thread/owed",
    {
      config: bot,
      schema: {
        params: threadParams,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["what"],
          properties: {
            /** What it is about. The card goes under the last of them. */
            messages: { type: "array", maxItems: LIMITS.answers, items: id },
            ...owedCard,
          },
        },
      },
    },
    async (request, reply) => {
      const { messages = [], ...owed } = request.body;
      const made = store.owe(request.params.thread, owed, messages);
      return reply.code(201).send({ ...made, ...store.unknownThreads(owed) });
    },
  );

  app.post<{ Params: { id: string }; Body: { outcome?: string; message?: string } }>(
    "/bot/owed/:id/done",
    {
      config: bot,
      schema: {
        params: byId,
        body: {
          type: "object",
          additionalProperties: false,
          minProperties: 1,
          properties: { outcome: writtenLine(LIMITS.owedWords), message: id },
        },
      },
    },
    async ({ params, body }) =>
      store.settleOwed(params.id, { state: "done", words: body.outcome, message: body.message }),
  );

  app.post<{ Params: { id: string }; Body: { reason: string } }>(
    "/bot/owed/:id/drop",
    {
      config: bot,
      schema: {
        params: byId,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["reason"],
          properties: { reason: writtenLine(LIMITS.owedWords) },
        },
      },
    },
    async ({ params, body }) =>
      store.settleOwed(params.id, { state: "dropped", words: body.reason }),
  );

  /** Sets when it wakes, or moves that. With null it has no such time. */
  app.put<{ Params: { id: string }; Body: { at: string | null } }>(
    "/bot/owed/:id/wake",
    {
      config: bot,
      schema: {
        params: byId,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["at"],
          properties: { at: { ...wakesAt, type: ["string", "null"] } },
        },
      },
    },
    async ({ params, body }) => store.scheduleOwed(params.id, body.at),
  );

  /** For a bot that is about to sleep: when it has to be up again. */
  app.get("/bot/owed/scheduled", { config: bot }, async () => ({
    scheduled: store.scheduledOwed(),
  }));

  app.get<{ Querystring: { since: string } }>(
    "/bot/owed/woken",
    { config: bot, schema: { querystring: sinceQuery } },
    async ({ query }) => ({ woken: store.wokenOwed(timeFrom(query.since)) }),
  );

  app.get<{ Querystring: { thread?: string; all: boolean } }>(
    "/bot/owed",
    {
      config: bot,
      schema: {
        querystring: {
          type: "object",
          properties: { thread: id, all: { type: "boolean", default: false } },
        },
      },
    },
    async ({ query }) => ({
      stale_minutes: config.owedStaleMinutes,
      owed: store.owedForBot(staleMs, query),
    }),
  );

  app.get<{ Querystring: { since: string } }>(
    "/bot/owed/nudged",
    {
      config: bot,
      schema: { querystring: sinceQuery },
    },
    async ({ query }) => ({ nudged: store.nudgedOwed(timeFrom(query.since)) }),
  );

  app.post<{ Params: { id: string } }>(
    "/owed/:id/nudge",
    { config: { access: "person" }, schema: { params: byId } },
    async ({ params, principal }) => {
      if (principal.kind !== "person") throw new Error("This route is for the person.");
      const { owed, nudge } = store.nudgeOwed(params.id, principal.id);
      app.wakeLoop({
        created_at: nudge.at,
        thread: owed.thread,
        id: owed.message,
        owed: { id: owed.id, nudge: nudge.id, number: nudge.number },
      });
      return owed;
    },
  );
};
