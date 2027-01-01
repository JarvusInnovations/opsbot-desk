import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, type BrowserContext, type Page, chromium } from "playwright";
import type { Message } from "../../server/src/api.ts";
import { resolveConfig } from "../../server/src/config.ts";
import { buildServer } from "../../server/src/server.ts";

const CLIENT = join(import.meta.dir, "../../client/dist");
export const PERSON = "sam@example.com";

/** The two widths the design is drawn at. */
export const PHONE = { width: 390, height: 844 };
export const DESKTOP = { width: 1440, height: 900 };

/**
 * A whole Desk with the built page, a stand-in for the private network's proxy, and a private
 * browser of its own.
 */
export async function startDesk() {
  if (!existsSync(join(CLIENT, "index.html"))) {
    throw new Error("Build the page first: bun run build, in the root of the repository.");
  }
  const dir = mkdtempSync(join(tmpdir(), "desk-e2e-"));
  // The proxy comes first, because the Desk is told the names it is served at. It says who the
  // person is, on every request the browser makes, and passes on the host the browser asked for.
  let direct = "";
  const phone = { losesWhoAsked: false };
  const proxy = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    fetch(request) {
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
  });
  const app = await buildServer(config);
  await app.listen({ host: config.host, port: 0 });
  const { port } = app.server.address() as { port: number };
  direct = `http://127.0.0.1:${port}`;
  const url = `http://127.0.0.1:${proxy.port}`;
  const token = (await Bun.file(join(config.dataDir, "bot-token")).text()).trim();
  const executablePath = process.env.DESK_E2E_BROWSER;
  const browser: Browser = await chromium.launch(executablePath ? { executablePath } : {});

  const bot = async (path: string, body: unknown): Promise<Message> => {
    const reply = await fetch(`${direct}/api/bot${path}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!reply.ok) throw new Error(`${reply.status}: ${await reply.text()}`);
    return (await reply.json()) as Message;
  };

  const contexts: BrowserContext[] = [];
  return {
    app,
    /**
     * Android can pass a new window from one app or window to another. The browser then no longer
     * knows who asked and says another site did. Set this to have every opened page say so.
     */
    phone,
    url,
    direct,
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
      const reply = await fetch(`${direct}/api/attachments?name=${encodeURIComponent(name)}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body,
      });
      if (!reply.ok) throw new Error(`${reply.status}: ${await reply.text()}`);
      return ((await reply.json()) as { id: string }).id;
    },
    startThread: (body: unknown) => bot("/threads", body),
    async page(options: { viewport?: typeof PHONE; motion?: boolean } = {}) {
      const context = await browser.newContext({
        viewport: options.viewport ?? PHONE,
        deviceScaleFactor: 2,
        hasTouch: (options.viewport ?? PHONE).width < 700,
        colorScheme: "light",
        reducedMotion: options.motion ? "no-preference" : "reduce",
      });
      contexts.push(context);
      const page: Page = await context.newPage();
      page.setDefaultTimeout(8000);
      return page;
    },
    /** After each test, so no page of one is still following the feed in the next. */
    async closePages() {
      for (const context of contexts.splice(0)) await context.close();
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

export const threadOf = (page: Page) => new URL(page.url()).pathname.split("/")[2] ?? "";
