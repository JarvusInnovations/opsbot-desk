import type { FastifyPluginAsync } from "fastify";
import { LIMITS } from "../api.ts";
import type { NewAnswer } from "../store/asks.ts";
import { timeFrom } from "../time.ts";
import { id, writtenWords } from "./schemas.ts";

const byId = { type: "object", required: ["id"], properties: { id } } as const;

/**
 * Answering an ask, withdrawing it, and what was answered. The bot posts one as a card of a message
 * (routes/bot.ts). Only the person answers, and only the bot withdraws.
 */
export const askRoutes: FastifyPluginAsync = async (app) => {
  const { store } = app;
  const bot = { access: "bot" } as const;

  app.post<{ Params: { id: string }; Body: NewAnswer }>(
    "/asks/:id/answer",
    {
      config: { access: "person" },
      schema: {
        params: byId,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["chosen"],
          properties: {
            chosen: {
              type: "array",
              maxItems: LIMITS.options,
              uniqueItems: true,
              items: { type: "integer", minimum: 1, maximum: LIMITS.options },
            },
            words: { type: "string", maxLength: LIMITS.words },
          },
        },
      },
    },
    async (request) => {
      const { principal } = request;
      if (principal.kind !== "person") throw new Error("This route is for the person.");
      const ask = store.answerAsk(request.params.id, principal.id, request.body);
      app.wakeLoop({
        created_at: ask.answer?.at ?? "",
        thread: ask.thread,
        id: ask.message,
        ask: ask.id,
      });
      return ask;
    },
  );

  app.post<{ Params: { id: string }; Body: { reason?: string } }>(
    "/bot/asks/:id/withdraw",
    {
      config: bot,
      schema: {
        params: byId,
        body: {
          type: "object",
          additionalProperties: false,
          properties: { reason: writtenWords(LIMITS.option) },
        },
      },
    },
    async (request) => store.withdrawAsk(request.params.id, request.body.reason?.trim()),
  );

  app.get<{ Querystring: { since: string } }>(
    "/bot/asks/answered",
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
    async (request) => ({ answered: store.answeredAsks(timeFrom(request.query.since)) }),
  );
};
