import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import type { ApprovalRequest, ApprovalsMode, Message } from "../src/api.ts";
import type { Config } from "../src/config.ts";
import { buildServer, listen } from "../src/server.ts";
import { PERSON, TestDesk, cleanUp, tempDir, testConfig } from "./helpers.ts";

/*
 * A Desk whose bot is another user of the host, which is what approvals need. That user is
 * `nobody`, who is on every host and owns nothing. The stand-in for the private network's proxy
 * knows who asks by the device they ask from, as a real one does. The host itself is nobody's.
 */

export const BOT_USER = "nobody";
/** What the person's own device adds, for the stand-in only. It takes it off again. */
export const PHONE_HEADER = { "x-test-device": "phone" };

const IDENTITY = "tailscale-user-login";

export function startProxy(person: string) {
  const proxy = {
    /** The socket the Desk listens on for it, or else the port. */
    socket: "",
    port: 0,
    /** The network has the person's identity for the whole host, as for a laptop of theirs. */
    hostIsPerson: false,
    /** It leaves an identity in that the request brought along. */
    passesOn: false,
    down: false,
    losesWhoAsked: false,
  };
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    fetch(request) {
      // Before there is a Desk behind it, too: anything on the host may knock at a new port.
      if (proxy.down || !(proxy.socket || proxy.port)) return new Response("no", { status: 502 });
      const { pathname, search } = new URL(request.url);
      const headers = new Headers(request.headers);
      const isPhone = headers.get("x-test-device") === "phone";
      headers.delete("x-test-device");
      if (!proxy.passesOn) headers.delete(IDENTITY);
      if (isPhone || proxy.hostIsPerson) {
        headers.set(IDENTITY, person);
        headers.set("tailscale-user-name", "Sam Example");
      }
      headers.set("x-forwarded-for", "100.64.0.1");
      headers.set("accept-encoding", "identity");
      if (proxy.losesWhoAsked && headers.get("sec-fetch-dest") === "document") {
        headers.set("sec-fetch-site", "cross-site");
      }
      const desk = proxy.socket ? "http://desk" : `http://127.0.0.1:${proxy.port}`;
      return fetch(`${desk}${pathname}${search}`, {
        ...(proxy.socket ? { unix: proxy.socket } : {}),
        method: request.method,
        headers,
        body: request.body,
        redirect: "manual",
        signal: request.signal,
      });
    },
  });
  return Object.assign(proxy, {
    host: `127.0.0.1:${server.port}`,
    url: `http://127.0.0.1:${server.port}`,
    stop: (_now?: boolean) => server.stop(true),
  });
}

/** Makes the repository for the records, and the settings that set the Desk apart. */
export function apartEnv(dir: string): Record<string, string> {
  const repo = join(dir, "repo");
  Bun.spawnSync(["git", "init", "-q", "-b", "desk", repo]);
  for (const name of ["person", "shared", "client"]) mkdirSync(join(dir, name), { mode: 0o755 });
  return {
    DESK_BOT_USER: BOT_USER,
    DESK_SOCKET: join(dir, "person/person.sock"),
    DESK_BOT_SOCKET: join(dir, "shared/bot.sock"),
    DESK_TOKEN_FILE: join(dir, "shared/bot-token"),
    DESK_WAKE_FILE: join(dir, "shared/wake.jsonl"),
    DESK_CLIENT_DIR: join(dir, "client"),
    DESK_REPO: repo,
  };
}

/** Starts it on its two doors, and waits until it has looked whether approvals can be on. */
export async function startApart(config: Config, now?: () => Date): Promise<FastifyInstance> {
  const app = await buildServer(config, now ? { now } : {});
  await listen(app, config);
  await app.approvals.checkSeparation();
  return app;
}

/** What a deployment that runs the bot and the Desk as one user sets. */
export function plainEnv(dir: string): Record<string, string> {
  const repo = join(dir, "repo");
  Bun.spawnSync(["git", "init", "-q", "-b", "desk", repo]);
  return { DESK_APPROVALS: "plain", DESK_REPO: repo, DESK_PORT: "0" };
}

export const MODES = ["separate", "plain"] as const satisfies ApprovalsMode[];

interface DeskOptions {
  now?: () => Date;
  env?: Record<string, string>;
  /** Runs before the start, with the repository for the records. */
  prepare?: (repo: string) => void;
}

/** A whole Desk set apart, with its proxy and its repository. */
export const apartDesk = (options: DeskOptions = {}) => deskIn("separate", options);

/** A whole Desk where approvals are on, in either mode, with a repository for its records. */
export async function deskIn(mode: ApprovalsMode, options: DeskOptions = {}) {
  const dir = tempDir();
  const proxy = startProxy(PERSON);
  cleanUp(() => proxy.stop());
  const env: Record<string, string> = {
    ...(mode === "plain" ? plainEnv(dir) : apartEnv(dir)),
    DESK_ALLOWED_HOSTS: proxy.host,
    ...options.env,
  };
  proxy.socket = env.DESK_SOCKET ?? "";
  options.prepare?.(join(dir, "repo"));
  const config = testConfig(env);
  const app = await startApart(config, options.now);
  const at = app.server.address();
  if (at && typeof at === "object") proxy.port = at.port;
  const desk = await TestDesk.around(app);
  const repo = join(dir, "repo");
  const git = (...args: string[]) => {
    const { stdout, stderr, exitCode } = Bun.spawnSync(["git", "-C", repo, ...args]);
    if (exitCode) throw new Error(stderr.toString());
    return stdout.toString().trim();
  };
  const host = { host: proxy.host };
  /** As the person, past the proxy, the way `TestDesk.person` does it. */
  const person = (method: "GET" | "POST", url: string, payload?: object) =>
    app.inject({
      method,
      url,
      headers: {
        "tailscale-user-login": PERSON,
        "tailscale-user-name": "Sam Example",
        "x-forwarded-for": "100.64.0.1",
        "x-desk": "1",
        ...host,
      },
      ...(payload ? { payload } : {}),
    });
  return {
    desk,
    app,
    /** Where the bot's own requests go. Empty in plain mode, where one port is for both. */
    botSocket: env.DESK_BOT_SOCKET ?? "",
    dir,
    proxy,
    repo,
    git,
    person,
    /** A chat where the person has written, and a request for these actions in it. */
    async ask(actions: object[] = asks(3), extra: object = {}) {
      const key = crypto.randomUUID();
      const said = await person("POST", "/api/threads", { text: "Get it out", key });
      const message: Message = said.json();
      const reply = await desk.bot("POST", `/api/bot/threads/${message.thread}/approvals`, {
        answers: message.id,
        why: "The fix is merged.",
        actions,
        ...extra,
      });
      if (reply.statusCode !== 201) throw new Error(reply.body);
      return { message, request: reply.json() as ApprovalRequest };
    },
    answer(request: ApprovalRequest, decisions: (boolean | object)[], words?: string) {
      return person("POST", `/api/approvals/${request.id}/answer`, {
        decisions: decisions.map((decision, i) => ({
          action: String(i + 1),
          ...(typeof decision === "boolean"
            ? { decision: decision ? "approved" : "declined" }
            : { decision: "approved", always: decision }),
        })),
        ...(words ? { words } : {}),
      });
    },
    check: async (question: object) =>
      (await desk.bot("POST", "/api/bot/approvals/check", question)).json(),
    claim: async (question: object) =>
      (await desk.bot("POST", "/api/bot/approvals/claim", question)).json(),
    used: (report: object) => desk.bot("POST", "/api/bot/approvals/used", report),
  };
}

/** Some actions to ask for, each on a target of its own. */
export const asks = (count: number) =>
  ["production", "client@example.com", "archive"].slice(0, count).map((target, i) => ({
    line: ["Deploy the site", "Send the draft to the client", "Delete the old archive"][i],
    kind: ["deploy.site", "email.send", "files.delete"][i],
    target,
  }));
