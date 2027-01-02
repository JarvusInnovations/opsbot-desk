import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Locator, Page } from "playwright";
import { DESKTOP, PERSON, PHONE, type RunningDesk, startDesk, threadOf } from "./desk.ts";

/* The bot starts a chat: it arrives by itself, says whose it is, and links to where it came from. */

setDefaultTimeout(60_000);

let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk({ env: { DESK_BOT_NAME: "Robin" } });
});
afterEach(() => desk?.closePages());
afterAll(() => desk?.close());

const say = (text: string) =>
  desk.app.store.sendFromPerson({
    person: PERSON,
    thread: null,
    text,
    files: [],
    sendKey: crypto.randomUUID(),
  });
const row = (page: Page, title: string) =>
  page.getByRole("link").and(page.locator(".row")).filter({ hasText: title });
const mark = (one: Locator) => one.getByRole("img", { name: "Started by Robin", exact: true });
const header = (page: Page, title: string) =>
  page.getByRole("region", { name: title, exact: true }).locator("header");

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`on ${name}, it arrives unread with its mark, and the two chats lead to each other`, async () => {
    const title = `Small room for ${name}`;
    const asked = `Can we go to the hut in May with ${name}?`;
    const { thread: origin, message } = say(asked);
    await desk.post(origin, { text: "I ask the hut." });
    const other = say(`The legend on ${name}`).thread;

    // The person is writing in another chat, and stays there.
    const page = await desk.page({ viewport });
    await page.goto(`${desk.url}/chat/${other}`);
    const box = page.getByRole("textbox", { name: "Write back" });
    await box.fill("It covers the");
    const { thread } = await desk.startThread({
      title,
      icon: "🛏️",
      from: { thread: origin, message: message.id },
      cards: [{ kind: "ask", text: "Do we take it?", why: "The big room is taken." }],
    });
    if (viewport === DESKTOP) {
      await mark(row(page, title)).waitFor();
    } else {
      // The list is not in sight, and the title counts what is unread.
      await page.waitForFunction(() => document.title.startsWith("("));
    }
    expect(threadOf(page)).toBe(other);
    expect(await box.evaluate((el) => el === document.activeElement)).toBe(true);
    expect(await box.inputValue()).toBe("It covers the");

    await page.goto(`${desk.url}/chat/list`);
    const arrived = row(page, title);
    await mark(arrived).waitFor();
    await arrived.getByText("unread").waitFor();
    expect(await mark(row(page, asked)).count()).toBe(0);
    expect(await page.evaluate(() => document.body.scrollWidth - innerWidth)).toBe(0);

    await arrived.click();
    const top = header(page, title);
    await top.getByText("Started by Robin").waitFor();
    await page.getByRole("region", { name: "Question: Do we take it?" }).waitFor();

    // Back to where it came from, at the message, with the line under it.
    await top.getByRole("link", { name: `Thread: ${asked}` }).click();
    await page.locator(`#m-${message.id}[data-lit]`).waitFor();
    expect(threadOf(page)).toBe(origin);
    expect(await header(page, asked).getByText("Started by").count()).toBe(0);
    const talk = page.getByRole("list", { name: "Conversation" });
    await talk.getByText("Robin started a thread").waitFor();
    await talk.getByRole("link", { name: `Thread: ${title}` }).click();
    await page.getByRole("region", { name: "Question: Do we take it?" }).waitFor();
    expect(threadOf(page)).toBe(thread);

    // It is archived like any chat, and the mark stays.
    desk.app.store.archiveThread(thread, "person", { person: PERSON });
    await top.getByText("just now by you").waitFor();
    await top.getByText("Started by Robin").waitFor();
  });
}

test("the line appears in an open thread by itself, and moves it nowhere", async () => {
  const { thread: origin } = say("What did the hut write?");
  await desk.post(origin, { text: "Two things." });
  desk.app.store.markRead(PERSON, origin, desk.app.store.latestCursor());
  const page = await desk.page();
  await page.goto(`${desk.url}/chat/${origin}`);
  await page.getByText("Two things.", { exact: true }).waitFor();
  const before = desk.app.store.thread(origin, PERSON);
  await desk.startThread({ title: "The stove", text: "It is broken.", from: { thread: origin } });
  await page.getByText("Robin started a thread").waitFor();
  await page.getByRole("link", { name: "Thread: The stove" }).waitFor();
  expect(desk.app.store.thread(origin, PERSON)).toEqual(before);
});
