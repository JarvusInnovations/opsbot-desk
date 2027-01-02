import type { FastifyPluginAsync } from "fastify";
import { LIMITS, type PresenceState } from "../api.ts";
import type { NewBotPost, NewBotThread } from "../store/store.ts";
import { timeFrom } from "../time.ts";
import { thePerson } from "../auth.ts";
import { botPost, botThread, id, naming, threadParams, writtenLine } from "./schemas.ts";

/** What the bot's own scripts use, with the local credential. */
export const botRoutes: FastifyPluginAsync = async (app) => {
  const { store, config, checks, approvals, references, merges, pads, calendar, records } = app;
  const bot = { access: "bot" } as const;
  const person = thePerson(config.auth);

  app.get("/bot/health", { config: bot }, async () => ({
    status: "ok",
    checks: checks.latest(),
    wake_file: config.wakeFile,
    sign_in: config.auth.kind,
    presence: store.presence(),
    approvals: approvals.state(),
    github: references.state(),
    merging: merges.state(),
    pads: await pads.state(),
    records: records.state(),
    calendar: calendar.state(),
  }));

  app.put<{ Body: { state: PresenceState; text?: string; observed?: boolean } }>(
    "/bot/presence",
    {
      config: bot,
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["state"],
          properties: {
            state: { enum: ["idle", "working", "asleep"] },
            text: { type: "string", maxLength: LIMITS.activity },
            observed: { type: "boolean" },
          },
        },
      },
    },
    async (request) => store.setPresence(request.body),
  );

  app.post<{ Body: { stage: "delivered" | "reading"; messages: string[] } }>(
    "/bot/stages",
    {
      config: bot,
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["stage", "messages"],
          properties: {
            stage: { enum: ["delivered", "reading"] },
            messages: { type: "array", minItems: 1, maxItems: 200, items: id },
          },
        },
      },
    },
    async (request) => ({
      moved: store.markStage(request.body.messages, request.body.stage),
    }),
  );

  app.get<{ Querystring: { since: string; after?: string; limit: number } }>(
    "/bot/inbox",
    {
      config: bot,
      schema: {
        querystring: {
          type: "object",
          required: ["since"],
          properties: {
            since: { type: "string", format: "date-time" },
            after: id,
            limit: { type: "integer", minimum: 1, maximum: 200, default: 100 },
          },
        },
      },
    },
    async (request) => {
      const { since, after, limit } = request.query;
      return store.inbox({ since: timeFrom(since), after, limit });
    },
  );

  app.get<{ Querystring: { limit: number; archived: "without" | "with" | "only" } }>(
    "/bot/threads",
    {
      config: bot,
      schema: {
        querystring: {
          type: "object",
          properties: {
            limit: { type: "integer", minimum: 1, maximum: 200, default: 30 },
            archived: { enum: ["without", "with", "only"], default: "without" },
          },
        },
      },
    },
    async ({ query }) => ({ threads: store.threadsForBot(query.limit, query.archived) }),
  );

  app.put<{ Params: { thread: string }; Body: { reason?: string } }>(
    "/bot/threads/:thread/archived",
    {
      config: bot,
      schema: {
        params: threadParams,
        body: {
          type: "object",
          additionalProperties: false,
          properties: { reason: writtenLine(LIMITS.archiveReason) },
        },
      },
    },
    async (request) => {
      const { thread } = request.params;
      const { title, archived } = store.archiveThread(thread, "bot", { person, ...request.body });
      return { id: thread, title, archived };
    },
  );

  app.delete<{ Params: { thread: string } }>(
    "/bot/threads/:thread/archived",
    { config: bot, schema: { params: threadParams } },
    async ({ params: { thread } }) => {
      const { title, archived } = store.unarchiveThread(thread, person);
      return { id: thread, title, archived };
    },
  );

  app.patch<{ Params: { thread: string }; Body: { title?: string; icon?: string | null } }>(
    "/bot/threads/:thread",
    {
      config: bot,
      schema: {
        params: threadParams,
        body: {
          type: "object",
          additionalProperties: false,
          minProperties: 1,
          properties: { title: naming.title, icon: naming.icon },
        },
      },
    },
    async (request) => store.nameThread(request.params.thread, "bot", request.body),
  );

  app.post<{ Body: NewBotPost & NewBotThread }>(
    "/bot/threads",
    {
      config: bot,
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["title", "topic"],
          properties: { ...botPost, ...botThread },
        },
      },
    },
    async (request, reply) => {
      const { title, icon, topic, from, ...post } = request.body;
      const start = { title, icon, topic, from };
      const started = store.startFromBot(start, post, config.botThreadsPerDay);
      if ("existing" in started) return started;
      const { message } = started;
      app.announce(message);
      return reply.code(201).send({ ...message, ...store.unknownThreads(message) });
    },
  );

  app.post<{ Params: { thread: string }; Body: NewBotPost }>(
    "/bot/threads/:thread/messages",
    {
      config: bot,
      schema: {
        params: threadParams,
        body: { type: "object", additionalProperties: false, properties: botPost },
      },
    },
    async (request, reply) => {
      const message = store.postFromBot(request.params.thread, request.body);
      app.announce(message);
      return reply.code(201).send({ ...message, ...store.unknownThreads(message) });
    },
  );
};
