import type { FastifyPluginAsync } from "fastify";
import { type ApprovalAction, LIMITS } from "../api.ts";
import type { ActionDecision, Question } from "../approvals.ts";
import { isWellFormed } from "../plain.ts";
import { StoreError } from "../store/errors.ts";
import { timeFrom } from "../time.ts";
import { botPost, id, threadParams } from "./schemas.ts";

/** A sort of action, such as `deploy.site` or `email.send`. */
const kind = { type: "string", pattern: "^[a-z0-9]+([.-][a-z0-9]+)*$", maxLength: 80 } as const;
const line = { type: "string", minLength: 1, maxLength: 300, format: "plain-line" } as const;
const words = { type: "string", minLength: 1, maxLength: 1000, pattern: "\\S" } as const;
/** Words on the card itself, where nothing may be hidden. */
const shown = { type: "string", minLength: 1, maxLength: 1000, format: "plain-text" } as const;
const fingerprint = { type: "string", pattern: "^[!-~]{1,200}$" } as const;
const time = { type: "string", format: "date-time" } as const;
/** An action's number on its card. */
const number = { type: "string", pattern: "^[1-9][0-9]?$" } as const;

const action = {
  type: "object",
  additionalProperties: false,
  required: ["line", "kind", "target"],
  properties: {
    line,
    changes: line,
    kind,
    target: line,
    fingerprint,
    fingerprint_of: { ...line, maxLength: 60 },
    show: {
      type: "object",
      oneOf: [
        {
          additionalProperties: false,
          required: ["text"],
          properties: { text: { type: "string", minLength: 1, maxLength: LIMITS.text } },
        },
        { additionalProperties: false, required: ["file"], properties: { file: id } },
      ],
    },
  },
} as const;

type Asked = {
  answers?: string | string[];
  text?: string;
  why: string;
  waits?: string;
  ends?: string;
  actions: Omit<ApprovalAction, "id">[];
};

const byId = { type: "object", required: ["id"], properties: { id } } as const;

const require_mode = { enum: ["plain", "separate"] } as const;

/** One action of a request, or a kind and a target. */
const question = {
  type: "object",
  oneOf: [
    {
      additionalProperties: false,
      required: ["request", "action"],
      properties: { request: id, action: number, fingerprint, require_mode },
    },
    {
      additionalProperties: false,
      required: ["kind", "target"],
      properties: { kind, target: line, fingerprint, require_mode },
    },
  ],
} as const;

/** Asking for an approval, answering it, claiming it and reporting. Each has one side only. */
export const approvalRoutes: FastifyPluginAsync = async (app) => {
  const { store, approvals } = app;
  const bot = { access: "bot" } as const;
  const person = { access: "person" } as const;

  app.addHook("preValidation", async ({ body }) => {
    if (!isWellFormed(body)) {
      throw new StoreError("invalid", "The text has half a character in it, which cannot be kept.");
    }
  });

  // ------------------------------------------------------------------ the person

  app.post<{ Params: { id: string }; Body: { decisions: ActionDecision[]; words?: string } }>(
    "/approvals/:id/answer",
    {
      config: person,
      schema: {
        params: byId,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["decisions"],
          properties: {
            words: { type: "string", maxLength: LIMITS.words },
            decisions: {
              type: "array",
              minItems: 1,
              maxItems: LIMITS.actions,
              items: {
                type: "object",
                additionalProperties: false,
                required: ["action", "decision"],
                properties: {
                  action: number,
                  decision: { enum: ["approved", "declined"] },
                  always: {
                    type: "object",
                    additionalProperties: false,
                    properties: { any_target: { type: "boolean" }, ends: time },
                  },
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
      const answered = await approvals.answer(principal, request.params.id, request.body);
      app.wakeLoop({
        created_at: answered.answer?.at ?? "",
        thread: answered.thread,
        id: answered.message,
        approval: answered.id,
      });
      return answered;
    },
  );

  app.post<{ Params: { id: string }; Body: { action: string } }>(
    "/approvals/:id/withdraw",
    {
      config: person,
      schema: {
        params: byId,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["action"],
          properties: { action: number },
        },
      },
    },
    async (request) => {
      const { principal } = request;
      if (principal.kind !== "person") throw new Error("This route is for the person.");
      return approvals.withdraw(principal, request.params.id, request.body.action);
    },
  );

  app.get("/approvals/standing", { config: person }, async () => ({
    standing: await approvals.standing(),
  }));

  app.post<{ Params: { id: string } }>(
    "/approvals/standing/:id/end",
    { config: person, schema: { params: byId } },
    async (request) => {
      const { principal } = request;
      if (principal.kind !== "person") throw new Error("This route is for the person.");
      return approvals.endStanding(principal, request.params.id);
    },
  );

  // --------------------------------------------------------------------- the bot

  app.post<{ Params: { thread: string }; Body: Asked }>(
    "/bot/threads/:thread/approvals",
    {
      config: bot,
      schema: {
        params: threadParams,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["why", "actions"],
          properties: {
            answers: botPost.answers,
            text: botPost.text,
            why: shown,
            waits: shown,
            ends: time,
            actions: { type: "array", minItems: 1, maxItems: LIMITS.actions, items: action },
          },
        },
      },
    },
    async (request, reply) => {
      approvals.requireOn();
      const { answers, text, why, waits, ends, actions } = request.body;
      const asked = store.requestApproval(
        request.params.thread,
        { answers, text },
        {
          why: why.trim(),
          ...(waits ? { waits: waits.trim() } : {}),
          ends: approvals.endOf(ends),
          actions: actions.map((one, i) => ({ ...one, id: String(i + 1) })),
        },
      );
      app.announce(asked.message);
      return reply.code(201).send(asked.request);
    },
  );

  app.post<{ Body: Question }>(
    "/bot/approvals/check",
    { config: bot, schema: { body: question } },
    async (request) => approvals.check(request.body),
  );

  app.post<{ Body: Question }>(
    "/bot/approvals/claim",
    { config: bot, schema: { body: question } },
    async (request) => approvals.claim(request.body),
  );

  app.post<{ Body: Parameters<typeof approvals.used>[0] }>(
    "/bot/approvals/used",
    {
      config: bot,
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["claim", "ok", "outcome"],
          properties: { claim: id, fingerprint, ok: { type: "boolean" }, outcome: words },
        },
      },
    },
    async (request) => approvals.used(request.body),
  );

  app.get<{ Querystring: { since: string } }>(
    "/bot/approvals/answered",
    {
      config: bot,
      schema: {
        querystring: { type: "object", required: ["since"], properties: { since: time } },
      },
    },
    async (request) => ({
      answered: store.answeredRequests(timeFrom(request.query.since)),
    }),
  );
};
