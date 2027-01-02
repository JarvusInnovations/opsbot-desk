import { chmodSync, lstatSync, unlinkSync } from "node:fs";
import { type Server, createServer } from "node:http";
import Fastify, { type FastifyInstance, LogController } from "fastify";
import desk from "./app.ts";
import { markBotsDoor } from "./auth.ts";
import type { Config } from "./config.ts";
import { isPlainLine, isPlainText } from "./plain.ts";
import type { Push } from "./push.ts";
import { isSecureAddress, isWebAddress } from "./routes/schemas.ts";
import { type Clock, Store } from "./store/store.ts";
import { isDay, isDayOrTime } from "./time.ts";
import { botToken, currentBotToken } from "./token.ts";
import { mayMergeIn } from "./merges.ts";

/** The second door of each Desk that has one. */
const botsDoors = new WeakMap<FastifyInstance, Server>();

/** Builds a whole Desk on a data directory. Closing it closes the store. */
export async function buildServer(
  config: Config,
  options: {
    push?: Push;
    pretty?: boolean;
    now?: Clock;
    /** For tests: stand-ins for GitHub and Google, and where the log goes. */
    githubApi?: string;
    google?: { api: string; token: string };
    logTo?: { write: (line: string) => void };
  } = {},
): Promise<FastifyInstance> {
  const store = new Store(config.dataDir, {
    tags: config.github.tags,
    mayMerge: mayMergeIn(config),
    timeZone: config.timeZone,
    ...(options.now ? { now: options.now } : {}),
  });
  try {
    botToken(config);
    const app = Fastify({
      logController: new LogController({ disableRequestLogging: true }),
      forceCloseConnections: true,
      bodyLimit: 256 * 1024,
      // The key of an event's pad is longer than any other id.
      routerOptions: { maxParamLength: 300 },
      ajv: {
        customOptions: {
          removeAdditional: false,
          allowUnionTypes: true,
          strict: false,
          // So that what is wrong with a card is said of its own kind.
          discriminator: true,
          formats: {
            "web-address": isWebAddress,
            "https-address": isSecureAddress,
            day: isDay,
            "day-or-time": isDayOrTime,
            "plain-line": isPlainLine,
            "plain-text": isPlainText,
          },
        },
      },
      logger: {
        level: config.logLevel,
        ...(options.logTo ? { stream: options.logTo } : {}),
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
      githubApi: options.githubApi,
      google: options.google,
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

/** Left by a server that was killed. This one holds the data directory, so no other is using it. */
function clearSocket(path: string): void {
  if (lstatSync(path, { throwIfNoEntry: false })?.isSocket()) unlinkSync(path);
}

/**
 * Opens the doors, and then looks whether approvals can be on. Set apart there are two sockets and no
 * port: the person's, which only the proxy can open, and the bot's, which takes the bot's credential
 * and nothing else. Otherwise one port is for both. Returns the port, where there is one.
 */
export async function listen(app: FastifyInstance, config: Config): Promise<number | null> {
  const { socket, botSocket } = config.approvals;
  if (!socket || !botSocket) {
    await app.listen({ host: config.host, port: config.port });
    void app.approvals.checkSeparation();
    return (app.server.address() as { port: number }).port;
  }
  clearSocket(socket);
  clearSocket(botSocket);
  await app.listen({ path: socket });
  const door = createServer((request, reply) => {
    markBotsDoor(request);
    app.routing(request, reply);
  });
  botsDoors.set(app, door);
  await new Promise<void>((resolve, reject) => {
    door.once("error", reject);
    door.listen(botSocket, resolve);
  });
  // To open a socket is to write to it. Its group is the bot's, as for the credential beside it.
  chmodSync(botSocket, 0o660);
  void app.approvals.checkSeparation();
  return null;
}
