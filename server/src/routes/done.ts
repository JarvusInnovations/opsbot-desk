import type { FastifyPluginAsync } from "fastify";
import { LIMITS } from "../api.ts";
import { isWellFormed } from "../plain.ts";
import { StoreError } from "../store/errors.ts";
import { timeFrom } from "../time.ts";
import { id, writtenText } from "./schemas.ts";

const byId = { type: "object", required: ["id"], properties: { id } } as const;

/**
 * The card that says all is done in a thread. The bot posts it on a message (routes/bot.ts), and the
 * person answers it by archiving the thread (routes/threads.ts) or with a Not yet, here.
 */
export const doneRoutes: FastifyPluginAsync = async (app) => {
  const { store } = app;
  const bot = { access: "bot" } as const;

  app.addHook("preValidation", async ({ body }) => {
    if (!isWellFormed(body)) {
      throw new StoreError("invalid", "The text has half a character in it, which cannot be kept.");
    }
  });

  app.post<{ Params: { id: string }; Body: { words?: string } }>(
    "/done/:id/not-yet",
    {
      config: { access: "person" },
      schema: {
        params: byId,
        body: {
          type: "object",
          additionalProperties: false,
          properties: { words: { type: "string", maxLength: LIMITS.words } },
        },
      },
    },
    async ({ params, body }) => {
      const done = store.answerNotYet(params.id, body.words);
      app.wakeLoop({
        created_at: done.answer?.at ?? "",
        thread: done.thread,
        id: done.message,
        done: done.id,
      });
      return done;
    },
  );

  app.post<{ Params: { id: string }; Body: { reason?: string } }>(
    "/bot/done/:id/withdraw",
    {
      config: bot,
      schema: {
        params: byId,
        body: {
          type: "object",
          additionalProperties: false,
          properties: { reason: writtenText(LIMITS.option) },
        },
      },
    },
    async ({ params, body }) => store.withdrawDone(params.id, body.reason?.trim()),
  );

  app.get<{ Querystring: { since: string } }>(
    "/bot/done/answered",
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
    async ({ query }) => ({ answered: store.answeredDone(timeFrom(query.since)) }),
  );
};
