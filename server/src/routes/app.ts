import type { FastifyPluginAsync } from "fastify";
import type { Me } from "../api.ts";
import { ACCEPT } from "../files.ts";
import { isPushEndpoint } from "../push.ts";
import { personId } from "../auth.ts";

/** A browser's subscription, as it writes itself out. Any other field is refused. */
const endpoint = { type: "string", maxLength: 2000 } as const;
const key = { type: "string", pattern: "^[A-Za-z0-9_=-]{16,200}$" } as const;

/** What the page needs to know about this Desk, and the devices it may notify. */
export const appRoutes: FastifyPluginAsync = async (app) => {
  const { store, push, config, checks, approvals, pads } = app;
  const person = { access: "person" } as const;

  /** A damaged store may not say. The page must still open, to show what is wrong. */
  const presence = () => {
    try {
      return store.presence();
    } catch (error) {
      app.log.error(error, "what the bot is doing could not be read");
      return null;
    }
  };

  app.get("/me", { config: person }, async (request): Promise<Me> => ({
    person: request.principal.kind === "person" ? request.principal.name : "",
    name: config.name,
    bot: config.botName,
    dev: config.auth.kind === "dev",
    push_key: push.publicKey,
    max_attachment_bytes: config.maxAttachmentBytes,
    accept: ACCEPT,
    checks: checks.latest(),
    presence: presence(),
    approvals: approvals.state(),
    pads: await pads.state(),
    owed_stale_minutes: config.owedStaleMinutes,
  }));

  app.put<{ Body: { endpoint: string; keys: { p256dh: string; auth: string } } }>(
    "/push",
    {
      config: person,
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["endpoint", "keys"],
          properties: {
            endpoint,
            // Browsers send it, mostly null. The push service says when a device is gone.
            expirationTime: { type: ["number", "null"] },
            keys: {
              type: "object",
              additionalProperties: false,
              required: ["p256dh", "auth"],
              properties: { p256dh: key, auth: key },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const { endpoint: address, keys } = request.body;
      if (!isPushEndpoint(address)) {
        return reply
          .code(400)
          .send({ error: "invalid", message: "That is not a push service address." });
      }
      store.addPushSubscription(personId(request), {
        endpoint: address,
        p256dh: keys.p256dh,
        auth: keys.auth,
      });
      return reply.code(204).send();
    },
  );

  app.delete<{ Body: { endpoint: string } }>(
    "/push",
    {
      config: person,
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["endpoint"],
          properties: { endpoint },
        },
      },
    },
    async (request, reply) => {
      store.removePushSubscription(request.body.endpoint);
      return reply.code(204).send();
    },
  );
};
