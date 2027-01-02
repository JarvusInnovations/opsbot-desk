import type { FastifyPluginAsync } from "fastify";
import { LIMITS, type YourStep } from "../api.ts";
import { personId } from "../auth.ts";
import type { MergeAsked } from "../merges.ts";
import { MOST_IN_THE_WAY } from "../references/in-the-way.ts";
import { isWellFormed } from "../plain.ts";
import { StoreError } from "../store/errors.ts";
import type { NewStepAnswer } from "../store/steps.ts";
import { timeFrom } from "../time.ts";
import { id, shownLine, shownText } from "./schemas.ts";

const byId = { type: "object", required: ["id"], properties: { id } } as const;

/**
 * Answering a step only the person can take, checking it, withdrawing it, and what was answered. The
 * bot posts one as a card of a message (routes/bot.ts). Only the person answers, and only the bot
 * checks and withdraws.
 */
export const stepRoutes: FastifyPluginAsync = async (app) => {
  const { store } = app;
  const bot = { access: "bot" } as const;

  const wake = (step: YourStep) => {
    const last = step.answers.at(-1);
    if (!last) return;
    app.wakeLoop({
      created_at: last.at,
      thread: step.thread,
      id: step.message,
      step: { id: step.id, answer: last.id, number: last.number },
    });
  };

  app.addHook("preValidation", async ({ body }) => {
    if (!isWellFormed(body)) {
      throw new StoreError("invalid", "The text has half a character in it, which cannot be kept.");
    }
  });

  app.post<{ Params: { id: string }; Body: NewStepAnswer }>(
    "/steps/:id/answer",
    {
      config: { access: "person" },
      schema: {
        params: byId,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["answer"],
          properties: {
            answer: { enum: ["done", "cant", "later"] },
            words: { type: "string", maxLength: LIMITS.words },
            value: shownLine(LIMITS.option),
            day: { type: "string", format: "date" },
            until: { type: "string", format: "date-time" },
          },
        },
      },
    },
    async (request) => {
      const step = store.answerStep(request.params.id, personId(request), request.body);
      wake(step);
      return step;
    },
  );

  /*
   * The one place where the Desk changes something at GitHub. It is the person's alone: the gateway
   * refuses the bot's credential before this runs, and no command of the bot's leads here.
   */
  app.post<{ Params: { id: string }; Body: MergeAsked }>(
    "/steps/:id/merge",
    {
      config: { access: "person" },
      schema: {
        params: byId,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["sha"],
          properties: {
            sha: { type: "string", pattern: "^[0-9a-f]{40,64}$" },
            over: {
              type: "array",
              maxItems: MOST_IN_THE_WAY,
              items: { type: "string", maxLength: 200 },
            },
            words: { type: "string", maxLength: LIMITS.words },
            value: shownLine(LIMITS.option),
          },
        },
      },
    },
    (request) => app.merges.merge(request.params.id, personId(request), request.body, wake),
  );

  app.post<{ Params: { id: string }; Body: { ok: boolean; text: string } }>(
    "/bot/steps/:id/check",
    {
      config: bot,
      schema: {
        params: byId,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["ok", "text"],
          properties: { ok: { type: "boolean" }, text: shownText(LIMITS.ask) },
        },
      },
    },
    async (request) =>
      store.checkStep(request.params.id, request.body.ok, request.body.text.trim()),
  );

  app.post<{ Params: { id: string }; Body: { reason?: string } }>(
    "/bot/steps/:id/withdraw",
    {
      config: bot,
      schema: {
        params: byId,
        body: {
          type: "object",
          additionalProperties: false,
          properties: { reason: shownText(LIMITS.option) },
        },
      },
    },
    async (request) => store.withdrawStep(request.params.id, request.body.reason?.trim()),
  );

  app.get<{ Querystring: { since: string } }>(
    "/bot/steps/answered",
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
    async (request) => ({ answered: store.answeredSteps(timeFrom(request.query.since)) }),
  );
};
