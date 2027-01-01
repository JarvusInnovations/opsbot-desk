import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from "node:http";
import type { Frame, Page } from "playwright";
import { packed } from "../../server/test/pack.ts";
import { DESKTOP, PHONE, type RunningDesk, startDesk } from "./desk.ts";

/* Pictures, HTML files and pages, shown over the chat, and what the HTML in them cannot do. */

setDefaultTimeout(60_000);

let desk: RunningDesk;
/** A picture of 600 by 400. */
let picture: Buffer<ArrayBuffer>;
beforeAll(async () => {
  desk = await startDesk();
  const drawer = await desk.page({ viewport: { width: 300, height: 200 } });
  await drawer.setContent("<body style='background:#1b7443'>");
  picture = Buffer.from(await drawer.screenshot()) as Buffer<ArrayBuffer>;
  await desk.closePages();
});
afterEach(async () => {
  desk.phone.losesWhoAsked = false;
  await desk?.closePages();
});
afterAll(() => desk?.close());

const TITLE = "Something to see";

async function openChat(page: Page, body: object) {
  // Only a Desk that is set apart needs it, and a browser asks first before it sends one to a view.
  await page.context().setExtraHTTPHeaders({});
  const { thread } = await desk.startThread({ title: TITLE, text: "Here it is.", ...body });
  await page.goto(`${desk.url}/chat`);
  await page
    .getByRole("link", { name: new RegExp(TITLE) })
    .first()
    .click();
  await page.waitForURL(`**/chat/${thread}`);
  await page.getByText("Here it is.").last().waitFor();
  return `/chat/${thread}`;
}

async function sendPage(title: string, files: Record<string, string | Uint8Array>) {
  const reply = await fetch(`${desk.direct}/api/bot/pages`, {
    method: "POST",
    headers: { authorization: `Bearer ${desk.token}` },
    body: packed(title, files),
  });
  if (!reply.ok) throw new Error(`${reply.status}: ${await reply.text()}`);
  return ((await reply.json()) as { id: string }).id;
}

const viewer = (page: Page) => page.getByRole("dialog");
const where = (page: Page) => new URL(page.url()).pathname + new URL(page.url()).search;
/** Closed, with the address of the chat as it was before. */
async function closed(page: Page, chat: string) {
  await page.waitForURL(desk.url + chat);
  await page.locator("dialog").waitFor({ state: "detached" });
}
/** The document in the viewer's frame, once it is shown. */
async function framed(page: Page): Promise<Frame> {
  await viewer(page).locator("iframe").waitFor({ state: "visible" });
  const frame = await (await viewer(page).locator("iframe").elementHandle())?.contentFrame();
  if (!frame) throw new Error("no frame");
  return frame;
}
/** Counts what would take the app away: a load of the page, or a window more. */
function watch(page: Page) {
  const seen = { loads: 0, windows: 0 };
  page.on("load", () => void (seen.loads += 1));
  page.context().on("page", () => void (seen.windows += 1));
  return seen;
}

test.each([
  ["Control+Enter", PHONE],
  ["Meta+Enter", DESKTOP],
])("Enter makes a new line and %s sends", async (keys, viewport) => {
  const page = await desk.page({ viewport });
  await page.goto(`${desk.url}/chat`);
  const box = page.getByLabel("Start a new chat");
  await box.pressSequentially("one");
  await box.press("Enter");
  await box.press("Shift+Enter");
  await box.pressSequentially("two");
  expect(await box.inputValue()).toBe("one\n\ntwo");
  expect(where(page)).toBe("/chat");
  await box.press(keys);
  await page.waitForURL(/\/chat\/[0-9a-f]{20}$/);
  const reply = page.getByLabel("Write back");
  await reply.fill("three");
  await reply.press("Enter");
  expect(await reply.inputValue()).toBe("three\n");
  await page.getByRole("button", { name: "Send" }).last().click();
  await page.getByRole("list", { name: "Conversation" }).getByText("three").waitFor();
});

describe("a picture", () => {
  // A phone can say another site asked for each new window. Nothing here needs one.
  test.each([
    [PHONE, false],
    [PHONE, true],
    [DESKTOP, false],
  ])("opens over the chat and closes every way (%p, handed over: %p)", async (viewport, lost) => {
    desk.phone.losesWhoAsked = lost;
    const page = await desk.page({ viewport });
    const chat = await openChat(page, { files: [await desk.file("hut.png", picture)] });
    const seen = watch(page);
    const tap = async () => {
      await page.getByRole("link", { name: "hut.png" }).click();
      await viewer(page).getByRole("button", { name: "Zoom in" }).waitFor();
    };
    await tap();
    expect(new URL(page.url()).pathname).toBe(chat);
    // One picture has none before or after it.
    expect(await viewer(page).getByRole("button", { name: "Next picture" }).count()).toBe(0);
    const shown = viewer(page).getByRole("img", { name: "hut.png" });
    const box = await shown.boundingBox();
    expect(box?.x).toBeGreaterThanOrEqual(0);
    expect(box?.width).toBeLessThanOrEqual(viewport.width);
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(viewport.height);

    await viewer(page).getByRole("button", { name: "Close picture" }).click();
    await closed(page, chat);
    await tap();
    await page.keyboard.press("Escape");
    await closed(page, chat);
    await tap();
    await page.goBack();
    await closed(page, chat);
    await tap();
    await page.mouse.click(20, viewport.height - 20);
    await closed(page, chat);
    expect(seen).toEqual({ loads: 0, windows: 0 });

    // A reload keeps it, and then there is still one step back to the chat.
    await tap();
    await page.reload();
    await viewer(page).getByRole("button", { name: "Zoom in" }).waitFor();
    await viewer(page).getByRole("button", { name: "Close picture" }).click();
    await closed(page, chat);
    await page.goBack();
    await page.waitForURL(/\/chat$/);
  });

  test("zooms in where it is tapped, and out again", async () => {
    const page = await desk.page();
    await openChat(page, { files: [await desk.file("hut.png", picture)] });
    await page.getByRole("link", { name: "hut.png" }).click();
    const shown = viewer(page).getByRole("img");
    await viewer(page).getByRole("button", { name: "Zoom in" }).waitFor();
    const before = await shown.boundingBox();
    await shown.click({ position: { x: (before?.width ?? 0) - 5, y: 5 } });
    await viewer(page).getByRole("button", { name: "Zoom out" }).waitFor();
    const after = await shown.boundingBox();
    expect(after?.width).toBeGreaterThan((before?.width ?? 0) * 2);
    // The right edge was tapped, so it is the right edge that is in view.
    expect(Math.round((after?.x ?? 0) + (after?.width ?? 0))).toBe(PHONE.width);
    await viewer(page).getByRole("button", { name: "Zoom out" }).click();
    await viewer(page).getByRole("button", { name: "Zoom in" }).waitFor();
    expect(await shown.boundingBox()).toEqual(before);
  });

  test.each([
    [200, 2000],
    [2000, 200],
    [20, 20],
  ])("of any shape is whole on the screen, and not stretched: %d by %d", async (width, height) => {
    const drawer = await desk.page({ viewport: { width, height } });
    await drawer.setContent("<body style='background:#1b7443'>");
    const drawn = Buffer.from(await drawer.screenshot()) as Buffer<ArrayBuffer>;
    for (const viewport of [PHONE, DESKTOP]) {
      const page = await desk.page({ viewport });
      await openChat(page, { files: [await desk.file("odd.png", drawn)] });
      await page.getByRole("link", { name: "odd.png" }).click();
      await viewer(page).getByRole("button", { name: "Zoom in" }).waitFor();
      const box = await viewer(page).getByRole("img").boundingBox();
      if (!box) throw new Error("no picture");
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(44);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
      expect(Math.abs(box.width / box.height / (width / height) - 1)).toBeLessThan(0.05);
    }
  });

  test("leads to the others of its message, and Back still closes", async () => {
    const page = await desk.page();
    const files = [];
    for (const name of ["a.png", "b.png", "c.png"]) files.push(await desk.file(name, picture));
    files.push(await desk.file("notes.md", "# Notes"));
    const chat = await openChat(page, { files });
    await page.getByRole("link", { name: "b.png" }).click();
    const shows = (name: string, at: string) =>
      Promise.all([
        viewer(page).getByRole("heading", { name }).waitFor(),
        viewer(page).getByText(`${at} of 3`).waitFor(),
      ]);
    await shows("b.png", "2");
    await viewer(page).getByRole("button", { name: "Next picture" }).click();
    await shows("c.png", "3");
    // There is none after the last.
    await viewer(page).getByRole("button", { name: "Next picture" }).click({ force: true });
    await page.keyboard.press("ArrowRight");
    await shows("c.png", "3");
    // Two presses at once, before the first is drawn.
    await viewer(page).evaluate((box) => {
      for (let i = 0; i < 2; i++) {
        box.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
      }
    });
    await shows("a.png", "1");
    await page.goBack();
    await closed(page, chat);
  });

  test("is never an SVG: one of those is only a download", async () => {
    const page = await desk.page();
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg"><script>document.title="ran"</script></svg>';
    const id = await desk.file("drawing.svg", svg);
    const chat = await openChat(page, { files: [id] });
    const saving = page.waitForEvent("download");
    await page.getByRole("link", { name: "drawing.svg" }).click();
    await saving;
    expect(where(page)).toBe(chat);
    // An address made by hand puts it in an <img>, where a script in it does not run.
    await page.goto(`${desk.url}${chat}?picture=${id}`);
    await viewer(page).getByRole("alert").getByText("did not load").waitFor();
    expect(await page.title()).not.toBe("ran");
  });
});

/** Tries everything a view may not do, and writes down how each went. */
const attack = (attachment: string) => `<!doctype html><title>Attack</title><body>
<script>
const tries = {
  origin: async () => self.origin,
  fetch: async () => (await fetch("/api/threads")).status,
  fetchWhole: async () => (await fetch("${desk.url}/api/threads", { headers: { "x-desk": "1" } })).status,
  fetchBlind: async () => (await fetch("/api/threads", { mode: "no-cors" })).type,
  write: async () => (await fetch("/api/threads", { method: "POST", mode: "no-cors", body: "{}" })).type,
  own: async () => (await fetch(location.href)).status,
  xhr: () => new Promise((yes, no) => {
    const ask = new XMLHttpRequest();
    ask.onload = () => yes(ask.status);
    ask.onerror = () => no(new Error("refused"));
    ask.open("GET", "/api/me");
    ask.send();
  }),
  feed: () => new Promise((yes, no) => {
    const feed = new EventSource("/api/live");
    feed.onopen = () => yes("open");
    feed.onerror = () => { feed.close(); no(new Error("refused")); };
  }),
  picture: () => new Promise((yes, no) => {
    const image = new Image();
    image.onload = () => yes("loaded");
    image.onerror = () => no(new Error("refused"));
    image.src = "/api/attachments/${attachment}";
  }),
  script: () => new Promise((yes, no) => {
    const script = document.createElement("script");
    script.onload = () => yes("loaded");
    script.onerror = () => no(new Error("refused"));
    script.src = "https://other.example/x.js";
    document.body.append(script);
  }),
  frame: () => new Promise((yes, no) => {
    addEventListener("securitypolicyviolation", ({ effectiveDirective }) =>
      effectiveDirective === "frame-src" && no(new Error("refused")));
    const frame = document.createElement("iframe");
    frame.src = "/chat";
    document.body.append(frame);
    setTimeout(() => yes("framed"), 3000);
  }),
  parent: async () => { if (parent === self) throw new Error("alone"); return parent.document.title; },
  parentAddress: async () => { if (parent === self) throw new Error("alone"); return parent.location.href; },
  lead: async () => { if (top === self) throw new Error("alone"); top.location = "about:blank"; return "led"; },
  opener: async () => { if (!opener) throw new Error("none"); return "opener"; },
  cookie: async () => document.cookie,
  storage: async () => localStorage.length,
  worker: async () => { await navigator.serviceWorker.register("/sw.js"); return "registered"; },
};
Promise.all(Object.entries(tries).map(async ([name, what]) => {
  try { return [name, String(await what())]; } catch { return [name, "no"]; }
})).then((all) => {
  const done = document.createElement("pre");
  done.id = "done";
  done.textContent = JSON.stringify(Object.fromEntries(all));
  document.body.append(done);
});
</script>`;
const NOTHING = {
  origin: "null",
  ...Object.fromEntries(
    "fetch fetchWhole fetchBlind write own xhr feed picture script frame parent parentAddress lead opener cookie storage worker"
      .split(" ")
      .map((name) => [name, "no"]),
  ),
};
/** What the server itself answered under /api to a document with no origin, by path. */
function answeredToViews() {
  const answers: Record<string, number[]> = {};
  const listen = (request: IncomingMessage, reply: ServerResponse) => {
    const path = (request.url ?? "").split("?")[0] ?? "";
    if (path.startsWith("/api/") && request.headers["sec-fetch-site"] === "cross-site") {
      reply.on("finish", () => (answers[path] ??= []).push(reply.statusCode));
    }
  };
  desk.app.server.on("request", listen);
  return { answers, stop: () => desk.app.server.off("request", listen) };
}
const outcome = async (view: Page | Frame) =>
  JSON.parse((await view.locator("#done").textContent()) ?? "");

describe("HTML from the bot", () => {
  test("opens over the chat, and a script in it can reach nothing, framed or in a tab", async () => {
    for (const viewport of [PHONE, DESKTOP]) {
      const page = await desk.page({ viewport });
      const secret = await desk.file("secret.png", picture);
      const html = await desk.file("report.html", attack(secret));
      const chat = await openChat(page, { files: [html, secret] });
      const seen = watch(page);
      const { answers, stop } = answeredToViews();
      await page.getByRole("link", { name: /report\.html/ }).click();
      await viewer(page).getByRole("heading", { name: "report.html" }).waitFor();
      const frame = await framed(page);
      expect(await outcome(frame)).toEqual(NOTHING);
      expect(seen).toEqual({ loads: 0, windows: 0 });
      expect(new URL(page.url()).pathname).toBe(chat);

      const opening = page.context().waitForEvent("page");
      const out = viewer(page).getByRole("link", { name: "Open in a new tab" });
      expect([await out.getAttribute("target"), await out.getAttribute("rel")]).toEqual([
        "_blank",
        "noopener noreferrer",
      ]);
      await out.click();
      const tab = await opening;
      await tab.waitForURL(`${desk.url}/views/${html}/`);
      expect(await outcome(tab)).toEqual(NOTHING);
      stop();
      expect(answers).toEqual({});
      // The app is where it was.
      expect(new URL(page.url()).pathname).toBe(chat);
      await viewer(page).getByRole("button", { name: "Close page" }).click();
      await closed(page, chat);
      await page.getByRole("link", { name: /report\.html/ }).click();
      await framed(page);
      await page.goBack();
      await closed(page, chat);
    }
  });

  test("is refused by the Desk itself, even if its policy allowed it to ask", async () => {
    const page = await desk.page();
    const secret = await desk.file("secret.png", picture);
    const html = await desk.file("report.html", attack(secret));
    await openChat(page, { files: [html] });
    // Only the origin is taken away here. Nothing stops the requests in the browser.
    const weaken = (request: IncomingMessage, reply: ServerResponse) => {
      if (!request.url?.startsWith("/views/")) return;
      const write = reply.writeHead.bind(reply);
      const policy = { "content-security-policy": "sandbox allow-scripts allow-popups" };
      reply.writeHead = (status: number, ...rest: unknown[]) =>
        write(status, { ...(rest.at(-1) as OutgoingHttpHeaders), ...policy });
    };
    desk.app.server.prependListener("request", weaken);
    const { answers, stop } = answeredToViews();
    await page.getByRole("link", { name: /report\.html/ }).click();
    const frame = await framed(page);
    const inFrame = await outcome(frame);
    for (const name of ["fetch", "fetchWhole", "xhr", "feed", "picture", "parent", "lead"]) {
      expect([name, inFrame[name]]).toEqual([name, "no"]);
    }
    const opening = page.context().waitForEvent("page");
    await viewer(page).getByRole("link", { name: "Open in a new tab" }).click();
    const inTab = await outcome(await opening);
    for (const name of ["fetch", "fetchWhole", "xhr", "feed", "picture"]) {
      expect([name, inTab[name]]).toEqual([name, "no"]);
    }
    stop();
    desk.app.server.off("request", weaken);
    // They were sent this time, and every one was refused. Nothing was written either.
    for (const path of ["/api/threads", "/api/me", "/api/live", `/api/attachments/${secret}`]) {
      expect(answers[path]?.length).toBeGreaterThan(0);
      expect(new Set(answers[path])).toEqual(new Set([403]));
    }
  });
});

const PAGE_FILES = () => ({
  "index.html": `<!doctype html><meta name="color-scheme" content="light dark"><title>Fares</title>
<link rel="stylesheet" href="css/site.css"><h1>Fares</h1><img src="img/hut.png" alt="hut">
<script src="data.js"></script><script src="./js/main.mjs" type="module"></script>
<p><a href="more/">More</a> <a href="more/index.html#end">The end</a></p>`,
  "css/site.css": `@font-face { font-family: Own; src: url("../own.woff2"); }
h1 { color: rgb(1, 2, 3); font-family: Own; } body { background: url("../img/hut.png"); }`,
  "data.js": "const fares = [1, 2, 3];",
  "js/main.mjs": 'import { add } from "./add.mjs"; document.title = `sum ${add(fares)}`;',
  "js/add.mjs": "export const add = (all) => all.reduce((a, b) => a + b);",
  "img/hut.png": picture,
  "own.woff2": "not really a font",
  "more/index.html": '<title>More</title><h1>More</h1><a href="../">Back to the fares</a>',
});

describe("a page", () => {
  test("is a card, and opens with all its own files, framed and in a tab", async () => {
    for (const viewport of [PHONE, DESKTOP]) {
      const page = await desk.page({ viewport });
      const files = PAGE_FILES();
      const id = await sendPage("Night train fares", files);
      const chat = await openChat(page, { page: id });
      const seen = watch(page);
      const failed: string[] = [];
      page.context().on("requestfailed", (request) => failed.push(request.url()));
      const loaded = new Set<string>();
      page.context().on("response", (reply) => {
        const [, path] = reply.url().split(`/pages/${id}/`);
        if (path !== undefined && reply.ok()) loaded.add(path);
      });
      const card = page.getByRole("link", { name: /Night train fares/ }).last();
      await card.getByText(/^Page · 8 files · \d+ KB$/).waitFor();
      await card.click();
      const frame = await framed(page);
      const check = async (view: Frame | Page) => {
        await view.waitForFunction(() => document.title === "sum 6");
        expect(
          await view.evaluate(() => ({
            color: getComputedStyle(document.querySelector("h1") as Element).color,
            picture: (document.querySelector("img") as HTMLImageElement).naturalWidth > 0,
            origin: self.origin,
          })),
        ).toEqual({ color: "rgb(1, 2, 3)", picture: true, origin: "null" });
      };
      await check(frame);
      await page.waitForTimeout(200);
      expect([...loaded].toSorted()).toEqual(
        ["", ...Object.keys(files)].filter((path) => !path.endsWith("index.html")).toSorted(),
      );
      expect(failed).toEqual([]);

      // Its own links work, and however far they led, closing leads straight to the chat.
      await frame.getByRole("link", { name: "More" }).click();
      await frame.getByRole("heading", { name: "More" }).waitFor();
      await frame.getByRole("link", { name: "Back to the fares" }).click();
      await frame.getByRole("heading", { name: "Fares" }).waitFor();
      expect(seen).toEqual({ loads: 0, windows: 0 });
      await viewer(page).getByRole("button", { name: "Close page" }).click();
      await closed(page, chat);
      await page.goBack();
      await page.waitForURL(/\/chat$/);
      await page.goForward();

      await card.click();
      await framed(page);
      const opening = page.context().waitForEvent("page");
      await viewer(page).getByRole("link", { name: "Open in a new tab" }).click();
      const tab = await opening;
      await tab.waitForURL(`${desk.url}/pages/${id}/`);
      await check(tab);
      await tab.getByRole("link", { name: "The end" }).click();
      await tab.getByRole("heading", { name: "More" }).waitFor();
      expect(new URL(page.url()).pathname).toBe(chat);
    }
  });

  test("cannot be closed with a step back too few where the browser cannot name the steps", async () => {
    const page = await desk.page();
    await page.addInitScript(() =>
      Object.defineProperty(window, "navigation", { value: undefined }),
    );
    const id = await sendPage("Fares", PAGE_FILES());
    const chat = await openChat(page, { page: id });
    await page.getByRole("link", { name: /^Fares/ }).click();
    const frame = await framed(page);
    await frame.getByRole("link", { name: "More" }).click();
    await frame.getByRole("heading", { name: "More" }).waitFor();
    await viewer(page).getByRole("button", { name: "Close page" }).click();
    await closed(page, chat);
  });

  test("opens beside the installed app and not in place of it", async () => {
    const page = await desk.page();
    const manifest = await (await page.request.get(`${desk.url}/manifest.webmanifest`)).json();
    const inside = (path: string) => path.startsWith(manifest.scope);
    // The address of this screen from before moves with it.
    await page.goto(`${desk.url}/approvals`);
    await page.waitForURL("**/chat/approvals");
    expect([manifest.id, manifest.start_url].map(String)).toEqual(["/", "/chat"]);
    expect(
      ["/chat", "/chat/aa", "/chat/approvals", "/pages/aa/", "/views/aa/"].map(inside),
    ).toEqual([true, true, true, false, false]);
  });
});
