import Fastify, { type FastifyInstance, LogController } from "fastify";
import desk from "./app.ts";
import type { Config } from "./config.ts";
import type { Push } from "./push.ts";
import { isWebAddress } from "./routes/schemas.ts";
import { type Clock, Store } from "./store/store.ts";
import { botToken, currentBotToken } from "./token.ts";

/** Builds a whole Desk on a data directory. Closing it closes the store. */
export async function buildServer(
  config: Config,
  options: { push?: Push; pretty?: boolean; now?: Clock } = {},
): Promise<FastifyInstance> {
  const store = new Store(config.dataDir, options.now ? { now: options.now } : {});
  try {
    botToken(config.dataDir);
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
    await app.register(desk, {
      config,
      store,
      botToken: () => currentBotToken(config.dataDir),
      ...(options.push ? { push: options.push } : {}),
    });
    await app.ready();
    return app;
  } catch (error) {
    store.close();
    throw error;
  }
}
