import type { FastifyPluginAsync } from "fastify";
import { LIMITS } from "../api.ts";
import { isWellFormed } from "../plain.ts";
import type { NewConfirmation } from "../store/decisions.ts";
import { StoreError } from "../store/errors.ts";
import { timeFrom } from "../time.ts";
import { id, writtenText } from "./schemas.ts";

const byId = { type: "object", required: ["id"], properties: { id } } as const;

/**
 * Confirming decisions of the bot's, withdrawing them, and what was answered. The bot posts them as
 * one card of a message (routes/bot.ts). Only the person answers, and only the bot withdraws.
 */
export const decisionRoutes: FastifyPluginAsync = async (app) => {
  const { store } = app;
  const bot = { access: "bot" } as const;

  app.addHook("preValidation", async ({ body }) => {
    if (!isWellFormed(body)) {
      throw new StoreError("invalid", "The text has half a character in it, which cannot be kept.");
    }
  });

  app.post<{ Params: { id: string }; Body: NewConfirmation }>(
    "/decisions/:id/answer",
    {
      config: { access: "person" },
      schema: {
        params: byId,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["changed"],
          properties: {
            changed: {
              type: "array",
              maxItems: LIMITS.decisions,
              items: {
                type: "object",
                additionalProperties: false,
                required: ["n"],
                properties: {
                  n: { type: "integer", minimum: 1, maximum: LIMITS.decisions },
                  words: { type: "string", maxLength: LIMITS.instead },
                },
              },
            },
          },
        },
      },
    },
    async (request) => {
      const { principal } = request;
      if (principal.kind !== "person") throw new Error("This route is for the person.");
      const decisions = store.answerDecisions(request.params.id, principal.id, request.body);
      app.wakeLoop({
        created_at: decisions.answer?.at ?? "",
        thread: decisions.thread,
        id: decisions.message,
        decisions: decisions.id,
      });
      return decisions;
    },
  );

  app.post<{ Params: { id: string }; Body: { reason?: string } }>(
    "/bot/decisions/:id/withdraw",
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
    async (request) => store.withdrawDecisions(request.params.id, request.body.reason?.trim()),
  );

  app.get<{ Querystring: { since: string } }>(
    "/bot/decisions/answered",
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
    async (request) => ({ answered: store.answeredDecisions(timeFrom(request.query.since)) }),
  );
};
