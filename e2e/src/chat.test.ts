import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import type { Page } from "playwright";
import { runNightly } from "../../server/src/nightly.ts";
import { DESKTOP, PHONE, type RunningDesk, startDesk, threadOf } from "./desk.ts";

setDefaultTimeout(60_000);

let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk();
});
afterEach(() => desk?.closePages());
afterAll(() => desk?.close());

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
const CHAT = /\/chat\/[0-9a-f]{20}$/;

async function startChat(page: Page, text: string): Promise<string> {
  await page.goto(`${desk.url}/chat/list`);
  await page.getByLabel("Start a new thread").fill(text);
  await page.getByLabel("Start a new thread").press("Control+Enter");
  await page.waitForURL(CHAT);
  return threadOf(page);
}
const conversation = (page: Page) => page.getByRole("list", { name: "Conversation" });
const list = (page: Page) => page.getByRole("main");

test("steps appear as they happen, and the answer folds them into one line", async () => {
  const page = await desk.page();
  const thread = await startChat(page, "Is the night train worth it?");
  let loads = 0;
  page.on("load", () => loads++);

  await desk.post(thread, { step: "Finding night trains" });
  await conversation(page).getByText("Finding night trains…").waitFor();
  await desk.post(thread, { step: "Reading the fares" });
  await conversation(page).getByText("Reading the fares…").waitFor();
  await conversation(page).getByText("Finding night trains", { exact: true }).waitFor();

  await desk.post(thread, { text: "It costs the same once you count a hotel night." });
  await conversation(page).getByText("It costs the same").waitFor();
  const line = page.getByRole("button", { name: /^Worked for \d+:\d\d · 2 steps$/ });
  expect(await line.getAttribute("aria-expanded")).toBe("false");
  expect(await conversation(page).getByText("Reading the fares").isVisible()).toBe(false);
  await line.click();
  await conversation(page).getByText("Reading the fares").waitFor();
  expect(await page.getByRole("button", { name: "Stop" }).count()).toBe(0);
  expect(loads).toBe(0);
});

test("stop ends the run, and fix and resend takes its place", async () => {
  const page = await desk.page();
  const thread = await startChat(page, "Book the table for eight");
  await desk.post(thread, { step: "Opening the calendar" });
  await desk.post(thread, { step: "Writing to the restaurant" });
  await conversation(page).getByText("Writing to the restaurant…").waitFor();
  await page.getByRole("button", { name: "Stop" }).click();
  await page.getByRole("button", { name: "Stopped after 1 step" }).waitFor();
  await page.getByText(/“Writing to the restaurant” was under way and may be half done/).waitFor();

  await expect(desk.post(thread, { step: "Sending it" })).rejects.toThrow("409");
  await page.getByText(/has seen that you stopped it/).waitFor();

  await page.getByRole("button", { name: "Fix and resend" }).click();
  const box = page.getByLabel("Write back");
  expect(await box.inputValue()).toBe("Book the table for eight");
  await box.fill("Book the table for nine");
  await box.press("Control+Enter");
  await conversation(page).getByText("Resent below").waitFor();
  await conversation(page).getByText("Book the table for nine").waitFor();
  expect(await page.getByRole("button", { name: "Fix and resend" }).count()).toBe(0);
  await desk.post(thread, { text: "Booked for nine." });
  await conversation(page).getByText("Booked for nine.").waitFor();
});

test("three attachments go up, one can be taken off, and the rest arrive", async () => {
  const page = await desk.page();
  await page.goto(`${desk.url}/chat/list`);
  await page.locator("input[type=file]").setInputFiles([
    { name: "before.png", mimeType: "image/png", buffer: PNG },
    { name: "after.png", mimeType: "image/png", buffer: PNG },
    { name: "wrong.png", mimeType: "image/png", buffer: PNG },
    { name: "notes.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7") },
  ]);
  await page.getByRole("button", { name: "Remove wrong.png" }).click();
  await page.locator('[aria-label="Send"][aria-disabled="false"]').click();
  await page.waitForURL(CHAT);
  await page.getByRole("heading", { name: "3 attachments" }).waitFor();
  const picture = conversation(page).getByRole("img", { name: "before.png" });
  await picture.waitFor();
  expect(await picture.evaluate((img: HTMLImageElement) => img.decode().then(() => 1))).toBe(1);
  expect(
    await conversation(page)
      .getByRole("link", { name: /notes\.pdf/ })
      .count(),
  ).toBe(1);
});

test("a file the Desk does not take says why, and holds back the send", async () => {
  const page = await desk.page();
  await page.goto(`${desk.url}/chat/list`);
  await page
    .locator("input[type=file]")
    .setInputFiles([{ name: "run.exe", mimeType: "application/octet-stream", buffer: PNG }]);
  await page.getByRole("alert").getByText(".exe files are not accepted here").waitFor();
  await page.getByLabel("Start a new thread").fill("with a bad file");
  await page.getByLabel("Start a new thread").press("Control+Enter");
  expect(page.url()).toEndWith("/chat/list");
});

test("a message whose answer was lost stays in the box, and sending it again says it once", async () => {
  const page = await desk.page();
  await page.goto(`${desk.url}/chat/list`);
  const box = page.getByLabel("Start a new thread");
  // The message reaches the Desk, and only the answer is lost.
  await page.route("**/api/threads", async (route) => {
    await route.fetch();
    await route.abort();
  });
  await box.fill("Send me exactly once");
  await box.press("Control+Enter");
  await page
    .getByRole("alert")
    .getByText(/Not sent/)
    .waitFor();
  expect(await box.inputValue()).toBe("Send me exactly once");
  await page.unroute("**/api/threads");
  await box.press("Control+Enter");
  await page.waitForURL(CHAT);
  const { threads } = desk.app.store.threads("sam@example.com");
  expect(threads.filter((thread) => thread.title === "Send me exactly once")).toHaveLength(1);
});

test("an answer elsewhere counts as unread until its chat is opened", async () => {
  const page = await desk.page();
  await page.goto(`${desk.url}/chat/list`);
  await desk.startThread({ title: "Nightly report", text: "All is well." });
  const row = page.getByRole("link", { name: /Nightly report/ });
  await row.getByText("unread").waitFor({ state: "attached" });
  await row.click();
  await conversation(page).getByText("All is well.").waitFor();
  await page.getByRole("link", { name: "Back" }).click();
  await row.getByText("unread").waitFor({ state: "detached" });
});

test("search finds a word from an earlier chat and goes to it", async () => {
  const page = await desk.page();
  const old = await startChat(page, "The marmalade recipe needs twelve oranges");
  await startChat(page, "Something else");
  await conversation(page).getByText("Something else").waitFor();
  await page.keyboard.press("Escape");
  await page.waitForURL(/\/chat\/list$/);
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("option", { name: "Search messages" }).click();
  await page.getByRole("searchbox", { name: "Search messages" }).fill("marmal");
  await page
    .getByRole("dialog")
    .getByRole("link", { name: /marmalade/ })
    .click();
  await page.waitForURL(new RegExp(`/chat/${old}\\?m=`));
  await conversation(page).getByText("twelve oranges").waitFor();
  expect(await page.getByRole("dialog").count()).toBe(0);
});

test("a page whose stream was refused gets back by itself and shows what it missed", async () => {
  const page = await desk.page();
  let refused = 0;
  // What a page meets while the server restarts behind its proxy. A browser alone gives up here.
  await page.route("**/api/live?*", (route) => {
    if (refused >= 2) return route.continue();
    refused += 1;
    return route.fulfill({ status: 502 });
  });
  const thread = await startChat(page, "Are you there?");
  await desk.post(thread, { text: "I was here all along." });
  await conversation(page).getByText("I was here all along.").waitFor();
  await desk.post(thread, { text: "And I still am." });
  await conversation(page).getByText("And I still am.").waitFor({ timeout: 20_000 });
  expect(refused).toBe(2);
});

test("a page that never gets a stream still updates, from the JSON form of the same feed", async () => {
  const page = await desk.page();
  let asked = 0;
  // A host that cannot hold a stream answers every request with JSON.
  await page.route("**/api/live?*", (route) => {
    asked += 1;
    const headers = { ...route.request().headers(), accept: "application/json" };
    return route.continue({ headers });
  });
  const thread = await startChat(page, "No streams here");
  await conversation(page).getByText("No streams here").waitFor();
  await desk.post(thread, { step: "Looking" });
  await conversation(page).getByText("Looking…").waitFor();
  await desk.post(thread, { text: "Found it." });
  await conversation(page).getByText("Found it.").waitFor();
  expect(asked).toBeGreaterThan(1);
  // Held between changes, not asked in a loop.
  const before = asked;
  await page.waitForTimeout(1500);
  expect(asked - before).toBeLessThanOrEqual(1);
});

describe("the page", () => {
  test("keeps the thread beside the list on a desktop, and over it on a phone", async () => {
    const wide = await desk.page({ viewport: DESKTOP });
    await startChat(wide, "Side by side");
    expect(await list(wide).isVisible()).toBe(true);
    const narrow = await desk.page();
    await narrow.goto(wide.url());
    await conversation(narrow).getByText("Side by side").waitFor();
    expect(await narrow.getByLabel("Start a new thread").isVisible()).toBe(false);
  });

  test("a long chat scrolls inside its panel, and the box to write in stays in sight", async () => {
    for (const viewport of [PHONE, DESKTOP]) {
      const page = await desk.page({ viewport });
      const thread = await startChat(page, "A long one");
      for (let i = 0; i < 12; i++) {
        await desk.post(thread, { text: `Part ${i}.\n\n${"Several lines of it. ".repeat(20)}` });
      }
      await conversation(page).getByText("Part 11.").waitFor();
      const box = await page.getByLabel("Write back").boundingBox();
      expect((box?.y ?? 9999) + (box?.height ?? 0)).toBeLessThanOrEqual(viewport.height);
      // The newest message is in view without anyone scrolling to it.
      const last = await conversation(page).getByRole("listitem").last().boundingBox();
      expect((last?.y ?? 9999) + (last?.height ?? 0)).toBeLessThanOrEqual(box?.y ?? 0);
    }
  });

  test("is worked by keyboard: a new thread goes on in its own box, and escape leaves it", async () => {
    const page = await desk.page({ viewport: DESKTOP });
    await startChat(page, "Only keys");
    await page.waitForFunction(
      () => document.activeElement?.getAttribute("aria-label") === "Write back",
    );
    await page.keyboard.press("Escape");
    await page.waitForURL(/\/chat\/list$/);
    await list(page).getByRole("heading", { name: "Chat", exact: true }).click();
    await page.keyboard.press("/");
    await page.getByRole("searchbox").waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("searchbox").waitFor({ state: "detached" });
  });

  test("gives every control a name and room for a thumb", async () => {
    const page = await desk.page();
    const thread = await startChat(page, "Check the controls");
    await desk.post(thread, { step: "Working on it" });
    await page.getByRole("button", { name: "Stop" }).waitFor();
    for (const path of ["/chat/list", `/chat/${thread}`]) {
      await page.goto(desk.url + path);
      await page.getByRole("button", { name: "Send" }).first().waitFor();
      const small = await page.$$eval("button, a, textarea", (controls) =>
        controls
          .filter((control) => control.checkVisibility({ visibilityProperty: true }))
          .map((control) => {
            const { width, height } = control.getBoundingClientRect();
            const name = control.getAttribute("aria-label") || control.textContent;
            return { name, width, height };
          })
          .filter(({ name, width, height }) => !name || width < 44 || height < 44),
      );
      expect(small).toEqual([]);
      const fits = () => document.documentElement.scrollWidth <= innerWidth;
      expect(await page.evaluate(fits)).toBe(true);
    }
  });

  test("moves nothing when reduced motion is asked for", async () => {
    for (const motion of [false, true]) {
      const page = await desk.page({ motion });
      const thread = await startChat(page, `Motion ${motion}`);
      await desk.post(thread, { step: "Pulsing" });
      await conversation(page).getByText("Pulsing…").waitFor();
      const moving = await page.evaluate(
        () => document.getAnimations().filter((a) => a.playState === "running").length,
      );
      expect(moving > 0).toBe(motion);
    }
  });

  test("can be installed, and its worker keeps nothing", async () => {
    const page = await desk.page();
    await page.goto(`${desk.url}/chat/list`);
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    const manifest = await page.evaluate(async () => {
      const link = document.querySelector<HTMLLinkElement>("link[rel=manifest]");
      return (await fetch(link?.href ?? "")).json();
    });
    expect(manifest).toMatchObject({ name: "Desk", display: "standalone", start_url: "/chat" });
    for (const icon of manifest.icons) {
      expect((await page.request.get(desk.url + icon.src)).status()).toBe(200);
    }
    expect(await page.evaluate(() => caches.keys())).toEqual([]);
    expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
  });

  test("shows the nightly results: a quiet line when all is well, a notice when not", async () => {
    const page = await desk.page();
    await page.goto(`${desk.url}/chat/list`);
    const { store, blobs, checks, push, log } = desk.app;
    const night = { store, blobs, checks, push, log, at: 210, backupKeep: 1, wakeFile: null };
    await runNightly({ ...night, backupDir: null });
    await page.getByText(/^Checked just now$/).waitFor();
    // A backup into a place that is not a directory fails, and the page hears of it by itself.
    await runNightly({ ...night, backupDir: "/dev/null" });
    await page.getByRole("alert").getByText("The nightly backup failed.").waitFor();
    if (process.env.DESK_E2E_SHOT) {
      await page.emulateMedia({ colorScheme: "dark" });
      await page.screenshot({ path: process.env.DESK_E2E_SHOT });
    }
    // A store that takes no writes cannot tell the page by itself, so this shows at the next visit.
    const { recordCheck } = store;
    store.recordCheck = () => {
      throw new Error("attempt to write a readonly database");
    };
    await runNightly({ ...night, backupDir: null });
    store.recordCheck = recordCheck;
    await page.reload();
    await page.getByRole("alert").getByText("The last check could not be recorded.").waitFor();
    await runNightly({ ...night, backupDir: null });
  });

  test("one message that cannot be shown takes only its own place", async () => {
    const page = await desk.page();
    const thread = await startChat(page, "Show me the hut");
    await desk.post(thread, { text: "Here is the first part." });
    await desk.post(thread, {
      cards: [{ kind: "link", title: "The hut", url: "https://a.example" }],
    });
    await desk.post(thread, { text: "And the last part." });
    // What an older or a broken server might send. The route stands in for it.
    await page.route("**/messages", async (route) => {
      const reply = await route.fetch();
      const body = await reply.json();
      body.messages[1].cards = [{ kind: "question", id: "x", text: "Which?" }];
      body.messages[2].cards[0].url = "https://[";
      await route.fulfill({ response: reply, json: body });
    });
    await page.reload();
    await conversation(page).getByText("And the last part.").waitFor();
    await conversation(page).getByText("This message cannot be shown.").waitFor();
    await conversation(page).getByText("Its address cannot be opened.").waitFor();
    await page.getByLabel("Write back").waitFor();
  });

  test("says so when the Desk is not for this person", async () => {
    const page = await desk.page();
    await page.route("**/api/live?*", (route) => route.fulfill({ status: 403 }));
    await page.route("**/api/me", (route) =>
      route.fulfill({ status: 403, json: { error: "not_allowed", message: "For someone else." } }),
    );
    await page.goto(`${desk.url}/chat/list`);
    await page.getByRole("heading", { name: "You are not let in" }).waitFor();
  });
});
