import type { FastifyPluginAsync, FastifyRequest } from "fastify";
import { LIMITS, type Message, type NeedsYou, type PadHit, type RecordName } from "../api.ts";
import { authorOf } from "../approvals.ts";
import { personId } from "../auth.ts";
import { PadRefused } from "../pads.ts";
import { files, id, messageParams, naming, recordName, sendKey, threadParams } from "./schemas.ts";

interface Send {
  text: string;
  files?: string[];
  key: string;
}

const send = {
  text: { type: "string", maxLength: LIMITS.text },
  files,
  key: sendKey,
} as const;

const page = (limit: number) => ({ type: "integer", minimum: 1, maximum: 200, default: limit });

/** What the person does in the conversation. */
export const threadRoutes: FastifyPluginAsync = async (app) => {
  const { store, references, pads, records } = app;
  const person = { access: "person" } as const;

  /** Who what the message writes to a record of the bot's is from. */
  const writer = ({ principal }: FastifyRequest) =>
    principal.kind === "person" ? { author: authorOf(principal) } : {};
  /** The loop hears of a message once what came with it is written onto the record it starts from. */
  const pass = async ({ message, repeated }: { message: Message; repeated: boolean }) => {
    if (repeated) return;
    if (store.acts.open().some(({ commit, problem }) => !commit && !problem)) {
      await records.writeOpen();
    }
    app.wakeLoop(message);
  };

  const needs = (): NeedsYou => {
    const all = store.needsYou();
    return { ...all, sheets: records.say(all.sheets) };
  };

  app.get<{ Querystring: { before?: number; limit: number; archived: boolean } }>(
    "/threads",
    {
      config: person,
      schema: {
        querystring: {
          type: "object",
          properties: {
            before: { type: "integer", minimum: 0 },
            limit: page(50),
            archived: { type: "boolean", default: false },
          },
        },
      },
    },
    async (request) => store.threads(personId(request), request.query),
  );

  /** Every thread by its title and nothing more, archived ones as well. The page looks through them itself. */
  app.get("/threads/titles", { config: person }, async () => store.titles());

  /** `record`: the one of the bot's that the person starts this from. */
  app.post<{ Body: Send & { record?: RecordName } }>(
    "/threads",
    {
      config: person,
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["text", "key"],
          properties: {
            ...send,
            record: {
              type: "object",
              additionalProperties: false,
              required: ["sheet", "id"],
              properties: recordName,
            },
          },
        },
      },
    },
    async (request, reply) => {
      const { text, files: attached = [], key, record } = request.body;
      const sent = store.sendFromPerson({
        person: personId(request),
        thread: null,
        text,
        files: attached,
        sendKey: key,
        record,
        ...writer(request),
      });
      await pass(sent);
      return reply.code(201).send(sent.message);
    },
  );

  app.get<{ Params: { thread: string } }>(
    "/threads/:thread",
    { config: person, schema: { params: threadParams } },
    async (request) => store.thread(request.params.thread, personId(request)),
  );

  /** `back` gives a title or an icon back to the bot. */
  app.patch<{
    Params: { thread: string };
    Body: { title?: string; icon?: string | null; back?: ("title" | "icon")[] };
  }>(
    "/threads/:thread",
    {
      config: person,
      schema: {
        params: threadParams,
        body: {
          type: "object",
          additionalProperties: false,
          minProperties: 1,
          properties: {
            ...naming,
            back: { type: "array", uniqueItems: true, items: { enum: ["title", "icon"] } },
          },
        },
      },
    },
    async (request) => {
      const { back = [], icon, ...change } = request.body;
      return store.nameThread(request.params.thread, "person", {
        ...change,
        ...(icon === undefined ? {} : { icon: icon ?? "" }),
        ...Object.fromEntries(back.map((field) => [field, null])),
      });
    },
  );

  /** `after`: how far the log went for the person when they chose to. */
  app.put<{ Params: { thread: string }; Body: { after: number } }>(
    "/threads/:thread/archived",
    {
      config: person,
      schema: {
        params: threadParams,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["after"],
          properties: { after: { type: "integer", minimum: 0 } },
        },
      },
    },
    async (request) =>
      store.archiveThread(request.params.thread, "person", {
        person: personId(request),
        after: request.body.after,
      }),
  );

  app.delete<{ Params: { thread: string } }>(
    "/threads/:thread/archived",
    { config: person, schema: { params: threadParams } },
    async (request) => store.unarchiveThread(request.params.thread, personId(request)),
  );

  app.get<{ Params: { thread: string }; Querystring: { before?: string; limit: number } }>(
    "/threads/:thread/messages",
    {
      config: { access: "both" },
      schema: {
        params: threadParams,
        querystring: { type: "object", properties: { before: id, limit: page(100) } },
      },
    },
    async (request) => {
      const { thread } = request.params;
      const person = request.principal.kind === "person" ? personId(request) : undefined;
      const page = store.messages(thread, { ...request.query, person });
      // The person opens the thread, and may be told of what was reopened since.
      if (person && !request.query.before) references.opened(thread);
      return page;
    },
  );

  app.get<{ Params: { thread: string } }>(
    "/threads/:thread/references",
    { config: person, schema: { params: threadParams } },
    async (request) => ({ references: store.references.ofThread(request.params.thread) }),
  );

  app.get<{ Params: { thread: string } }>(
    "/threads/:thread/open",
    { config: person, schema: { params: threadParams } },
    async (request) => store.openCards(request.params.thread),
  );

  /** The bot's records that belong to it, and those its messages name. */
  app.get<{ Params: { thread: string } }>(
    "/threads/:thread/records",
    { config: person, schema: { params: threadParams } },
    async (request) => ({ records: store.recordsOf(request.params.thread) }),
  );

  /** The other threads that its messages and cards name. One that is not there is left out. */
  app.get<{ Params: { thread: string } }>(
    "/threads/:thread/links",
    { config: person, schema: { params: threadParams } },
    async (request) => ({ links: store.linksOf(request.params.thread, personId(request)) }),
  );

  /** Of all threads: what needs the person, or what waits for the bot because it owes it. */
  app.get<{ Querystring: { needs: "you" | "bot" } }>(
    "/open",
    {
      config: person,
      schema: {
        querystring: {
          type: "object",
          required: ["needs"],
          properties: { needs: { enum: ["you", "bot"] } },
        },
      },
    },
    async ({ query }) => (query.needs === "you" ? needs() : store.owing()),
  );

  app.post<{ Params: { thread: string }; Body: Send & { replaces?: string } }>(
    "/threads/:thread/messages",
    {
      config: person,
      schema: {
        params: threadParams,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["text", "key"],
          properties: { ...send, replaces: id },
        },
      },
    },
    async (request, reply) => {
      const { text, files: attached = [], key, replaces } = request.body;
      const sent = store.sendFromPerson({
        person: personId(request),
        thread: request.params.thread,
        text,
        files: attached,
        sendKey: key,
        replaces,
        ...writer(request),
      });
      await pass(sent);
      return reply.code(201).send(sent.message);
    },
  );

  app.get<{ Params: { thread: string; message: string } }>(
    "/threads/:thread/messages/:message",
    { config: person, schema: { params: messageParams } },
    async (request) => store.message(request.params.thread, request.params.message),
  );

  app.post<{ Params: { thread: string; message: string } }>(
    "/threads/:thread/messages/:message/stop",
    { config: person, schema: { params: messageParams } },
    async (request) => store.stop(request.params.thread, request.params.message),
  );

  app.put<{ Params: { thread: string }; Body: { cursor: number } }>(
    "/threads/:thread/read",
    {
      config: person,
      schema: {
        params: threadParams,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["cursor"],
          properties: { cursor: { type: "integer", minimum: 0 } },
        },
      },
    },
    async (request, reply) => {
      store.markRead(personId(request), request.params.thread, request.body.cursor);
      return reply.code(204).send();
    },
  );

  /** What is found in pads. Where they cannot be read, the messages that were found still show. */
  const padHits = async (words: string): Promise<PadHit[]> => {
    try {
      return await pads.search(words);
    } catch (error) {
      if (!(error instanceof PadRefused)) app.log.error(error, "the pads were not searched");
      return [];
    }
  };

  app.get<{ Querystring: { q: string; archived: boolean } }>(
    "/search",
    {
      config: person,
      schema: {
        querystring: {
          type: "object",
          required: ["q"],
          properties: {
            q: { type: "string", maxLength: 200 },
            archived: { type: "boolean", default: true },
          },
        },
      },
    },
    async ({ query }) => ({
      hits: [...store.search(query.q, query), ...(await padHits(query.q))],
    }),
  );
};
