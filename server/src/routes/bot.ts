import type { FastifyPluginAsync } from "fastify";
import { LIMITS, type Message } from "../api.ts";
import type { NewBotPost } from "../store/store.ts";
import { botPost, id, threadParams } from "./schemas.ts";

/** What the bot's own scripts use, with the local credential. */
export const botRoutes: FastifyPluginAsync = async (app) => {
  const { store, push, config } = app;
  const bot = { access: "bot" } as const;

  /** An answer that landed goes to the person's devices. A step never does. */
  const announce = (message: Message) => {
    if (message.landed === null) return;
    const { title } = store.thread(message.thread, "");
    const question = message.cards.find((card) => card.kind === "question");
    void push.notify({
      title,
      body: message.text || question?.text || `${config.botName} sent something.`,
      path: `/chat/${message.thread}`,
      tag: message.thread,
    });
  };

  app.get("/bot/health", { config: bot }, async () => ({
    status: "ok",
    checks: store.checks(),
    wake_file: config.wakeFile,
    sign_in: config.auth.kind,
  }));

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
      return store.inbox({ since: new Date(since).toISOString(), after, limit });
    },
  );

  app.post<{ Body: Omit<NewBotPost, "answers"> & { title: string } }>(
    "/bot/threads",
    {
      config: bot,
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["title"],
          properties: {
            ...botPost,
            answers: false,
            title: { type: "string", minLength: 1, maxLength: LIMITS.title },
          },
        },
      },
    },
    async (request, reply) => {
      const { title, ...post } = request.body;
      const { message } = store.startFromBot(title.trim(), post);
      announce(message);
      return reply.code(201).send(message);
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
      announce(message);
      return reply.code(201).send(message);
    },
  );
};
