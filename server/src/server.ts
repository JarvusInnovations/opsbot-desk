import { lstatSync, unlinkSync } from "node:fs";
import { type Server, createServer } from "node:http";
import Fastify, { type FastifyInstance, LogController } from "fastify";
import desk from "./app.ts";
import { markBotsDoor } from "./auth.ts";
import type { Config } from "./config.ts";
import type { Push } from "./push.ts";
import { isWebAddress } from "./routes/schemas.ts";
import { type Clock, Store } from "./store/store.ts";
import { botToken, currentBotToken } from "./token.ts";

/** The second door of each Desk that has one. */
const botsDoors = new WeakMap<FastifyInstance, Server>();

/** Builds a whole Desk on a data directory. Closing it closes the store. */
export async function buildServer(
  config: Config,
  options: { push?: Push; pretty?: boolean; now?: Clock } = {},
): Promise<FastifyInstance> {
  const store = new Store(config.dataDir, options.now ? { now: options.now } : {});
  try {
    botToken(config);
    const app = Fastify({
      logController: new LogController({ disableRequestLogging: true }),
      forceCloseConnections: true,
      bodyLimit: 256 * 1024,
      ajv: {
        customOptions: {
          removeAdditional: false,
          allowUnionTypes: true,
          strict: false,
          formats: { "web-address": isWebAddress },
        },
      },
      logger: {
        level: config.logLevel,
        ...(options.pretty
          ? { transport: { target: "pino-pretty", options: { ignore: "pid,hostname" } } }
          : {}),
      },
    });
    app.addHook("onClose", async () => store.close());
    app.addHook("onClose", async () => {
      const door = botsDoors.get(app);
      door?.close();
      door?.closeAllConnections();
    });
    await app.register(desk, {
      config,
      store,
      botToken: () => currentBotToken(config),
      ...(options.push ? { push: options.push } : {}),
      ...(options.now ? { now: options.now } : {}),
    });
    await app.ready();
    return app;
  } catch (error) {
    store.close();
    throw error;
  }
}

/**
 * Opens the doors, and then looks whether approvals can be on. With a socket set there are two: the
 * socket for the person, which only the proxy can open, and the port, which takes the bot's
 * credential and nothing else. Without one, the port is for both. Returns the port.
 */
export async function listen(app: FastifyInstance, config: Config): Promise<number> {
  const { socket } = config.approvals;
  if (!socket) {
    await app.listen({ host: config.host, port: config.port });
    void app.approvals.checkSeparation();
    return (app.server.address() as { port: number }).port;
  }
  // Left by a server that was killed. This one holds the data directory, so no other is using it.
  if (lstatSync(socket, { throwIfNoEntry: false })?.isSocket()) unlinkSync(socket);
  await app.listen({ path: socket });
  const door = createServer((request, reply) => {
    markBotsDoor(request);
    app.routing(request, reply);
  });
  botsDoors.set(app, door);
  const port = await new Promise<number>((resolve, reject) => {
    door.once("error", reject);
    door.listen(config.port, config.host, () => resolve((door.address() as { port: number }).port));
  });
  void app.approvals.checkSeparation();
  return port;
}
