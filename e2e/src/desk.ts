import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, type BrowserContext, type Page, type Request, chromium } from "playwright";
import type { ApprovalsMode, Message } from "../../server/src/api.ts";
import { resolveConfig } from "../../server/src/config.ts";
import { buildServer } from "../../server/src/server.ts";
import { newTopic } from "../../server/test/helpers.ts";
import { PHONE_HEADER, apartEnv, startApart, startProxy } from "../../server/test/apart.ts";

const CLIENT = join(import.meta.dir, "../../client/dist");
export const PERSON = "sam@example.com";

/** The two widths the design is drawn at. */
export const PHONE = { width: 390, height: 844 };
export const DESKTOP = { width: 1440, height: 900 };

/**
 * Whether pads are kept in the bot's own checkout, as on a Desk that names no remote. `bun run test` runs
 * the files of pads once each way.
 */
const IS_OLD = process.env.DESK_TEST_PADS === "checkout";

export interface DeskOptions {
  approvals?: "off" | ApprovalsMode;
  /** More settings, and a stand-in for GitHub. For one that is not set apart. */
  env?: Record<string, string>;
  githubApi?: string;
  /** A stand-in for Google. See calendar.ts. */
  google?: { api: string; token: string };
  /** A bot's repository on this disk: the remote, which no setting can name. See `IS_OLD`. */
  repo?: string;
  /** The server's clock. A page has its own, `page.clock`. */
  now?: () => Date;
  /** Use the whole browser. The small one the other tests run in shows no notifications. */
  notifies?: boolean;
}

/** A Desk as most run it, with the bot as the same user, and with approvals in plain mode or off. */
async function plainDesk(
  dir: string,
  { approvals = "off", env = {}, repo, githubApi, google, now }: DeskOptions,
) {
  // The proxy comes first, because the Desk is told the names it is served at. It says who the
  // person is, on every request the browser makes, and passes on the host the browser asked for.
  let direct = "";
  const phone = { losesWhoAsked: false };
  const proxy = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    fetch(request) {
      // Another file can have had this port a moment ago, and something may still ask there.
      if (!direct) return new Response(null, { status: 503 });
      const { pathname, search } = new URL(request.url);
      const headers = new Headers(request.headers);
      headers.set("tailscale-user-login", PERSON);
      headers.set("x-forwarded-for", "100.64.0.1");
      headers.set("accept-encoding", "identity");
      if (phone.losesWhoAsked && headers.get("sec-fetch-dest") === "document") {
        headers.set("sec-fetch-site", "cross-site");
      }
      return fetch(direct + pathname + search, {
        method: request.method,
        headers,
        body: request.body,
        redirect: "manual",
        signal: request.signal,
      });
    },
  });
  const config = resolveConfig({
    DESK_ALLOWED_IDENTITY: PERSON,
    DESK_ALLOWED_HOSTS: `127.0.0.1:${proxy.port},localhost:${proxy.port}`,
    DESK_DATA_DIR: join(dir, "data"),
    DESK_WAKE_FILE: join(dir, "wake.jsonl"),
    DESK_PORT: "0",
    DESK_LOG_LEVEL: "silent",
    DESK_APPROVALS: approvals,
    // The tests of one file share a Desk. What the limit does is tested in the server.
    DESK_BOT_THREADS_PER_DAY: "1000",
    ...(repo && IS_OLD ? { DESK_PADS_REPO: repo } : {}),
    ...env,
  });
  if (repo && !IS_OLD) config.records = { ...config.records, remote: repo };
  const app = await buildServer(config, {
    ...(githubApi ? { githubApi } : {}),
    ...(google ? { google } : {}),
    ...(now ? { now } : {}),
  });
  await app.listen({ host: config.host, port: 0 });
  const { port } = app.server.address() as { port: number };
  direct = `http://127.0.0.1:${port}`;
  // What a start does as well.
  await app.approvals.checkSeparation();
  await app.records.sync();
  return {
    proxy,
    phone,
    url: `http://127.0.0.1:${proxy.port}`,
    config,
    app,
    direct,
    unix: undefined,
  };
}

/**
 * A Desk where approvals are on in separate mode: its bot is another user, and its proxy knows the person by their
 * device. See apart.ts.
 */
async function apartDesk(dir: string) {
  const proxy = startProxy(PERSON);
  const env = apartEnv(dir);
  proxy.socket = env.DESK_SOCKET ?? "";
  const config = resolveConfig({
    ...env,
    DESK_ALLOWED_IDENTITY: PERSON,
    DESK_ALLOWED_HOSTS: proxy.host,
    DESK_DATA_DIR: join(dir, "data"),
    DESK_CLIENT_DIR: CLIENT,
    DESK_LOG_LEVEL: "silent",
    DESK_BOT_THREADS_PER_DAY: "1000",
  });
  const app = await startApart(config);
  const unix = env.DESK_BOT_SOCKET ?? "";
  return { proxy, phone: proxy, url: proxy.url, config, app, direct: "http://desk", unix };
}

/**
 * A whole Desk with the built page, a stand-in for the private network's proxy, and a private
 * browser of its own.
 */
export async function startDesk(options: DeskOptions = {}) {
  if (!existsSync(join(CLIENT, "index.html"))) {
    throw new Error("Build the page first: bun run build, in the root of the repository.");
  }
  const dir = mkdtempSync(join(tmpdir(), "desk-e2e-"));
  const { proxy, phone, url, config, app, direct, unix } =
    options.approvals === "separate" ? await apartDesk(dir) : await plainDesk(dir, options);
  /** A request of the bot's, at the port or the socket that is for it. */
  const asBot = (path: string, { headers, ...init }: RequestInit = {}) =>
    fetch(direct + path, {
      ...init,
      ...(unix ? { unix } : {}),
      headers: { ...headers, authorization: `Bearer ${token}` },
    });
  const token = (
    await Bun.file(config.tokenFile ?? join(config.dataDir, "bot-token")).text()
  ).trim();
  const executablePath = process.env.DESK_E2E_BROWSER;
  const browser: Browser = await chromium.launch(
    executablePath ? { executablePath } : options.notifies ? { channel: "chromium" } : {},
  );

  const bot = async (path: string, body: unknown): Promise<Message> => {
    const reply = await asBot(`/api/bot${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!reply.ok) throw new Error(`${reply.status}: ${await reply.text()}`);
    return (await reply.json()) as Message;
  };

  const contexts: BrowserContext[] = [];
  return {
    app,
    /** With approvals `separate`: the stand-in, whose `hostIsPerson` can be set. */
    proxy,
    /**
     * Android can pass a new window from one app or window to another. The browser then no longer
     * knows who asked and says another site did. Set this to have every opened page say so.
     */
    phone,
    url,
    direct,
    asBot,
    token,
    dir,
    config,
    /** Posts as the bot, in answer to the latest message of a thread. */
    async post(thread: string, body: object) {
      const { messages } = app.store.messages(thread);
      const answers = messages.findLast((message) => message.author === "person")?.id;
      return bot(`/threads/${thread}/messages`, { ...(answers ? { answers } : {}), ...body });
    },
    /** Uploads a file as the bot, for a post to name. */
    async file(name: string, body: string | Buffer<ArrayBuffer>): Promise<string> {
      const reply = await asBot(`/api/attachments?name=${encodeURIComponent(name)}`, {
        method: "POST",
        body,
      });
      if (!reply.ok) throw new Error(`${reply.status}: ${await reply.text()}`);
      return ((await reply.json()) as { id: string }).id;
    },
    /** The bot starts a chat, on a topic of its own unless the body has one. */
    startThread: (body: object) => bot("/threads", { topic: newTopic(), ...body }),
    async page(
      options: {
        viewport?: typeof PHONE;
        motion?: boolean;
        dark?: boolean;
        zone?: string;
        /** Its clock can be moved on, as `passUndo` does. */
        clock?: boolean;
      } = {},
    ) {
      const context = await browser.newContext({
        viewport: options.viewport ?? PHONE,
        deviceScaleFactor: 2,
        hasTouch: (options.viewport ?? PHONE).width < 700,
        ...(options.zone ? { timezoneId: options.zone } : {}),
        colorScheme: options.dark ? "dark" : "light",
        // A device of the person's. Only the proxy of a Desk that is set apart looks at it.
        extraHTTPHeaders: PHONE_HEADER,
        reducedMotion: options.motion ? "no-preference" : "reduce",
      });
      contexts.push(context);
      const page: Page = await context.newPage();
      page.setDefaultTimeout(8000);
      if (options.clock) await page.clock.install();
      return page;
    },
    /** After each test, so no page of one is still following the feed in the next. */
    async closePages() {
      for (const context of contexts.splice(0)) {
        // A request that a test still holds up fails with its page, and would be put on the next test.
        for (const page of context.pages()) await page.unrouteAll({ behavior: "ignoreErrors" });
        await context.close();
      }
    },
    async close() {
      await this.closePages();
      await browser.close();
      await proxy.stop(true);
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export type RunningDesk = Awaited<ReturnType<typeof startDesk>>;

/** A little longer than an answer is held before it is sent: `UNDO_MS` in client/src/lib/desk.ts. */
const HELD_MS = 6500;

/**
 * Moves the clock of a page past the time in which an answer can be undone, without waiting for it.
 * The page must have been made with `clock`. Returns what it sent to the server because of that.
 */
export async function passUndo(page: Page): Promise<string[]> {
  const sent: string[] = [];
  const note = (request: Request) => {
    if (request.method() !== "GET") sent.push(new URL(request.url()).pathname);
  };
  page.on("request", note);
  await page.clock.fastForward(HELD_MS);
  // Whatever it sent, it sent before this.
  await page.evaluate(() => fetch("/api/me").then((reply) => reply.text()));
  page.off("request", note);
  return sent;
}

/** Sends what can still be undone on a page: waits until it says so, and lets its time pass. */
export async function sendNow(page: Page): Promise<void> {
  await page.getByRole("button", { name: /^Undo/ }).first().waitFor();
  await passUndo(page);
}

export const threadOf = (page: Page) => new URL(page.url()).pathname.split("/")[2] ?? "";
