import type { FastifyError, FastifyPluginAsync } from "fastify";
import fp from "fastify-plugin";
import type { Message } from "./api.ts";
import { registerGateway } from "./auth.ts";
import type { Config } from "./config.ts";
import { BlobStore, FileRefused } from "./files.ts";
import { registerLive } from "./live.ts";
import { Push } from "./push.ts";
import { appRoutes } from "./routes/app.ts";
import { botRoutes } from "./routes/bot.ts";
import { clientRoutes } from "./routes/client.ts";
import { fileRoutes } from "./routes/files.ts";
import { threadRoutes } from "./routes/threads.ts";
import { StoreError } from "./store/errors.ts";
import type { Store } from "./store/store.ts";
import { appendWakeLine } from "./wake.ts";

declare module "fastify" {
  interface FastifyInstance {
    config: Config;
    store: Store;
    blobs: BlobStore;
    push: Push;
    /** Tells the bot's loop the person wrote. Never holds up or fails the message itself. */
    wakeLoop: (message: Message) => void;
  }
}

export interface AppOptions {
  config: Config;
  store: Store;
  botToken: () => string;
  push?: Push;
}

const STATUS: Record<StoreError["code"], number> = {
  not_found: 404,
  invalid: 400,
  stopped: 409,
  replaced: 409,
  already_replaced: 409,
  not_stopped: 409,
};
const FILE_STATUS: Record<FileRefused["code"], number> = {
  too_large: 413,
  type_refused: 415,
  empty: 400,
};

const PAGE_POLICY = [
  "default-src 'self'",
  "img-src 'self' blob: data:",
  "style-src 'self' 'unsafe-inline'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const desk: FastifyPluginAsync<AppOptions> = async (app, { config, store, botToken, push }) => {
  app.decorate("config", config);
  app.decorate("store", store);
  app.decorate("blobs", new BlobStore(config.dataDir));
  app.decorate("push", push ?? new Push({ store, log: app.log, contact: config.pushContact }));
  app.decorate("wakeLoop", (message: Message) => {
    if (!config.wakeFile) return;
    appendWakeLine(config.wakeFile, {
      at: message.created_at,
      thread: message.thread,
      message: message.id,
    }).catch((error: unknown) => app.log.error(error, "the wake file was not written"));
  });

  app.addHook("preClose", async () => app.push.close());

  registerGateway(app, { mode: config.auth, botToken });

  app.addHook("onSend", async (_request, reply) => {
    if (!reply.hasHeader("content-security-policy")) {
      reply.header("content-security-policy", PAGE_POLICY);
    }
    if (!reply.hasHeader("cache-control")) reply.header("cache-control", "no-store");
    reply.header("x-content-type-options", "nosniff");
    reply.header("referrer-policy", "no-referrer");
  });
  // The route's pattern, never its address: ids and search words stay out of the log.
  app.addHook("onResponse", async (request, reply) => {
    request.log.info({
      method: request.method,
      route: request.routeOptions.url ?? "none",
      status: reply.statusCode,
      ms: Math.round(reply.elapsedTime),
    });
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof StoreError) {
      return reply.code(STATUS[error.code]).send({ error: error.code, message: error.message });
    }
    if (error instanceof FileRefused) {
      return reply
        .code(FILE_STATUS[error.code])
        .send({ error: error.code, message: error.message });
    }
    const status = error.statusCode ?? 500;
    if (status < 500) {
      return reply.code(status).send({ error: "invalid", message: error.message });
    }
    request.log.error(error);
    return reply.code(500).send({ error: "failed", message: "The Desk could not do that." });
  });
  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).send({ error: "not_found", message: "There is nothing here." }),
  );

  registerLive(app, store);
  await app.register(appRoutes, { prefix: "/api" });
  await app.register(threadRoutes, { prefix: "/api" });
  await app.register(fileRoutes, { prefix: "/api" });
  await app.register(botRoutes, { prefix: "/api" });
  await app.register(clientRoutes);
};

export default fp(desk, { fastify: "5.x", name: "desk" });
