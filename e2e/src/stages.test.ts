import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { type RunningDesk, startDesk, threadOf } from "./desk.ts";

/*
 * What the page says while the bot has not begun to answer, at phone width.
 */

setDefaultTimeout(60_000);

let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk();
});
afterEach(() => desk?.closePages());
afterAll(() => desk?.close());

test("the line under a message moves with it, and gives way to the steps", async () => {
  const { store } = desk.app;
  const page = await desk.page();
  await page.goto(`${desk.url}/chat`);
  const top = page.getByRole("status", { name: "What the bot is doing" });
  await top.getByText("Assistant has not said yet what it is doing").waitFor();
  store.setPresence({ state: "working", text: "Checking the backups" });
  await top
    .getByText(/^Assistant is working since \d+:\d\d [ap]m · Checking the backups$/)
    .waitFor();

  await page.getByLabel("Start a new chat").fill("Is the night train worth it?");
  await page.getByLabel("Start a new chat").press("Enter");
  await page.waitForURL(/\/chat\/[0-9a-f]{20}$/);
  const thread = threadOf(page);
  const id = store.messages(thread).messages[0]?.id ?? "";
  const line = page.getByRole("list", { name: "Conversation" }).getByRole("status");
  await line.getByText("Sent", { exact: true }).waitFor();
  expect(await line.getAttribute("aria-live")).toBe("polite");

  store.markStage([id], "delivered");
  await line
    .getByText("Waiting: Assistant is working on something else · Checking the backups")
    .waitFor();
  // The line at the top stays in view over an open chat, and nothing is wider than the phone.
  expect((await top.boundingBox())?.y).toBe(0);
  expect(await top.isVisible()).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  store.setPresence({ state: "asleep" });
  await line.getByText("Waking Assistant").waitFor();
  await top.getByText(/^Assistant is asleep/).waitFor();
  store.setPresence({ state: "working" });
  store.markStage([id], "reading");
  await line.getByText("Assistant is reading this").waitFor();
  await page.reload();
  await line.getByText("Assistant is reading this").waitFor();

  await desk.post(thread, { step: "Finding night trains" });
  await page.getByText("Finding night trains…", { exact: true }).waitFor();
  await line.waitFor({ state: "detached" });
});

test("a bot that went quiet is never shown as working", async () => {
  const page = await desk.page();
  await page.clock.install();
  desk.app.store.setPresence({ state: "working", text: "Reading the news" });
  await page.goto(`${desk.url}/chat`);
  const top = page.getByRole("status", { name: "What the bot is doing" });
  await top.getByText(/^Assistant is working/).waitFor();
  await page.clock.fastForward("31:00");
  await top.getByText(/^Assistant has not been heard from since \d+:\d\d [ap]m$/).waitFor();
});
