import type { FastifyPluginAsync } from "fastify";
import { LIMITS } from "../api.ts";
import { ITEM_ADDRESS, type Item, REPO, itemAt } from "../references/address.ts";
import type { NewWork, SessionReport, WorkEvent, WorkLinks } from "../store/store.ts";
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

/** Pull requests and issues, each by its plain address. Anything else is refused. */
const references = {
  type: "array",
  minItems: 1,
  maxItems: LIMITS.workReferences,
  uniqueItems: true,
  items: { type: "string", maxLength: 200, pattern: ITEM_ADDRESS },
} as const;
/** A branch by git's own rules, as far as they keep it one plain word. */
const branch = {
  repo: { type: "string", pattern: REPO },
  branch: {
    type: "string",
    maxLength: LIMITS.branch,
    format: "plain-line",
    pattern: String.raw`^(?![-/.])(?!.*(?:\.\.|//|@\{|[/.]$))[^ ~^:?*[\]\\]+$`,
  },
} as const;
const together = { repo: ["branch"], branch: ["repo"] } as const;

/** As the routes get them: items by their addresses, and a branch in two fields. */
interface Found {
  references?: string[];
  repo?: string;
  branch?: string;
}
const itemsAt = (addresses: string[] | undefined): Item[] =>
  (addresses ?? []).flatMap((address) => itemAt(address) ?? []);
const branchIn = ({ repo, branch: name }: Found) =>
  repo !== undefined && name !== undefined ? { repo, branch: name } : undefined;

type Links = Found & { ref: string; owed?: string[] };
const linksIn = (body: Found & { owed?: string[] | undefined }): WorkLinks => ({
  owed: body.owed,
  references: itemsAt(body.references),
  on: branchIn(body),
});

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

  app.post<{
    Params: { thread: string };
    Body: Omit<NewWork, "references" | "on"> & Found;
  }>(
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
            references,
            ...branch,
          },
          dependencies: together,
        },
      },
    },
    async (request, reply) => {
      const { message, label, kind, ref: key } = request.body;
      const started = work.start(request.params.thread, {
        message,
        label,
        kind,
        ref: key,
        ...linksIn(request.body),
      });
      return reply.code(started.repeated ? 200 : 201).send(started);
    },
  );

  const links = {
    type: "object",
    additionalProperties: false,
    required: ["ref"],
    minProperties: 2,
  } as const;

  app.post<{ Body: Links }>(
    "/bot/work/link",
    {
      config: bot,
      schema: {
        body: {
          ...links,
          properties: { ref, owed, references, ...branch },
          dependencies: together,
        },
      },
    },
    async ({ body }) => ({ work: store.linkWork(body.ref, linksIn(body)) }),
  );

  app.post<{ Body: Links }>(
    "/bot/work/unlink",
    { config: bot, schema: { body: { ...links, properties: { ref, owed, references } } } },
    async ({ body }) => ({ work: store.unlinkWork(body.ref, linksIn(body)) }),
  );

  // An unknown key is no error: a harness reports every worker, and most are on no thread.
  app.post<{ Body: Omit<WorkEvent, "references" | "branch"> & Found }>(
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
            references,
            ...branch,
          },
          // How it stands is told by the harness, with a time, or by the bot, without one.
          dependencies: {
            seen: ["at"],
            on: ["seen"],
            waits: ["seen"],
            why: ["seen"],
            ...together,
          },
          not: { required: ["at", "state"] },
        },
      },
    },
    async ({ body: { repo: _, branch: __, references: addresses, ...event }, body }) => ({
      work: work.event({ ...event, references: itemsAt(addresses), branch: branchIn(body) }),
    }),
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
