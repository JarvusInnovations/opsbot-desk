import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Page } from "playwright";
import type { Message, Synced } from "../../server/src/api.ts";
import { DESKTOP, PERSON, PHONE, type RunningDesk, startDesk, threadOf } from "./desk.ts";

/*
 * A task and its thread: a row that leads to where the task came from, and one that starts a thread.
 * The bot's side is called as the command of the skill does.
 */

setDefaultTimeout(60_000);

const TASKS = [
  { id: "renew-the-permit", title: "Renew the permit", due: "2030-01-09" },
  { id: "call-the-hut", title: "Call the hut" },
  { id: "pay-the-club", title: "Pay the club", url: "https://example.com/tasks/pay-the-club" },
];
const HUT = { sheet: "tasks", id: "call-the-hut" };
let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk();
});
afterEach(async () => {
  await desk?.closePages();
  for (const { id } of TASKS) desk.app.store.unlinkRecord({ sheet: "tasks", id });
  desk.app.store.syncRecords("tasks", []);
});
afterAll(() => desk?.close());

const sync = async (more: Record<string, object> = {}) => {
  const records = TASKS.map((task) => ({ ...task, ...more[task.id] }));
  const reply = await desk.asBot("/api/bot/records/tasks", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ records }),
  });
  if (!reply.ok) throw new Error(await reply.text());
  return (await reply.json()) as Synced;
};
/** A long chat, in which the task came up early on. */
async function talked() {
  const { thread, message } = desk.app.store.sendFromPerson({
    person: PERSON,
    thread: null,
    text: "The permit for the trail",
    files: [],
    sendKey: crypto.randomUUID(),
  });
  desk.app.store.nameThread(thread, "bot", { title: "Trail permit", icon: "🥾" });
  const from = (await desk.post(thread, { text: "It ends in May, so I made a task." })) as Message;
  for (let i = 0; i < 130; i++) {
    desk.app.store.postFromBot(thread, { answers: message.id, text: `More about it, ${i}` });
  }
  return { thread, from };
}
const needs = (page: Page) => page.locator("section:not(main section)");
const isInView = (page: Page, id: string) =>
  page.evaluate((of) => {
    const { top, bottom } = document.querySelector(`#m-${of}`)?.getBoundingClientRect() ?? {};
    return top !== undefined && bottom !== undefined && top >= 0 && bottom <= innerHeight;
  }, id);
const sideways = (page: Page) => page.evaluate(() => document.body.scrollWidth - innerWidth);

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`on ${name}, a task leads to the message it came from, and that is marked`, async () => {
    const { thread, from } = await talked();
    const { dropped } = await sync({
      "renew-the-permit": { thread, message: from.id },
      "pay-the-club": { thread: "f".repeat(20) },
    });
    expect(dropped.map(({ record }) => record)).toEqual(["tasks:pay-the-club"]);
    const page = await desk.page({ viewport });
    await page.goto(`${desk.url}/chat/needs-you`);
    const row = needs(page).getByRole("link", { name: "Open the thread for Renew the permit" });
    await row.waitFor();
    expect(await row.innerText()).toMatch(
      /Renew the permit\s+Due Wed, Jan 9, 2030[^]*Trail permit$/,
    );
    for (const item of await needs(page).getByRole("listitem").all()) {
      expect((await item.boundingBox())?.height).toBeLessThan(58);
    }
    for (const control of await needs(page).getByRole("listitem").locator("a, button").all()) {
      if (!(await control.isVisible())) continue;
      const box = await control.boundingBox();
      expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(44);
    }
    expect(await sideways(page)).toBe(0);

    await row.focus();
    await page.keyboard.press("Enter");
    const message = page.locator(`#m-${from.id}[data-lit]`);
    await message.waitFor();
    expect(threadOf(page)).toBe(thread);
    expect(await isInView(page, from.id)).toBe(true);
    expect(await page.evaluate(() => document.activeElement?.id)).toBe(`m-${from.id}`);
    // For a moment only, and a reload opens the chat as any other.
    await page.locator(`#m-${from.id}:not([data-lit])`).waitFor();
    expect(new URL(page.url()).search).toBe("");

    // In the thread the task is on top of the drawer, with the same Done.
    await page.getByRole("button", { name: /^Open items/ }).click();
    const list = page.getByRole("list", { name: "Belongs to this thread" });
    await list.getByText("Task: Renew the permit").waitFor();
    expect(await list.getByRole("listitem").count()).toBe(1);
    await list.getByRole("button", { name: "Done: Renew the permit" }).click();
    await list.getByRole("button", { name: "Undo: Renew the permit" }).click();
    await list.getByRole("button", { name: "Done: Renew the permit" }).waitFor();
    await list.getByRole("button", { name: /^Task: Renew the permit/ }).click();
    await page.locator(`#m-${from.id}[data-lit]`).waitFor();
    expect(await sideways(page)).toBe(0);
  });

  test(`on ${name}, a task without a thread starts one, and the bot is told which task`, async () => {
    await sync();
    const page = await desk.page({ viewport });
    await page.goto(`${desk.url}/chat/needs-you`);
    const view = page.locator("section:not(main section)");
    /** A narrow row has it in its menu. */
    const start = async () => {
      const name = "Start a thread about Call the hut";
      if (viewport === DESKTOP) {
        await view.getByRole("link", { name }).click();
      } else {
        await view.getByRole("button", { name: "More for Call the hut" }).click();
        await view.getByRole("menuitem", { name }).click();
      }
    };
    await start();
    const box = page.getByRole("textbox", { name: "First message" });
    await box.waitFor();
    expect(await box.inputValue()).toBe("About: Call the hut");
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("TEXTAREA");
    await page.getByRole("heading", { level: 2, name: "Call the hut" }).waitFor();
    expect(await sideways(page)).toBe(0);
    await box.fill("About: Call the hut. Is the small room free?");
    // Nothing is there until it is sent, and what was typed is kept.
    const before = desk.app.store.threads(PERSON).threads.length;
    await page.getByRole("link", { name: "Back" }).click();
    await start();
    expect(await box.inputValue()).toBe("About: Call the hut. Is the small room free?");
    expect(desk.app.store.threads(PERSON).threads).toHaveLength(before);
    await page.getByRole("button", { name: "Send", exact: true }).last().click();

    await page.waitForURL(/\/chat\/[0-9a-f]{20}$/);
    const thread = threadOf(page);
    await page.getByRole("heading", { level: 2 }).getByText("Call the hut").waitFor();
    const reply = await desk.asBot("/api/bot/inbox?since=2020-01-01T00:00:00Z");
    const { messages } = (await reply.json()) as { messages: (Message & { record: object })[] };
    const sent = messages.find((message) => message.thread === thread);
    expect(sent).toMatchObject({
      text: "About: Call the hut. Is the small room free?",
      record: HUT,
    });
    const first = page.locator(`#m-${sent?.id}`);
    await first.getByText("· Needs you").waitFor();

    // A telling without the thread leaves the link, and the row now leads there.
    await sync();
    await page.getByRole("link", { name: "Back" }).click();
    await view.getByRole("link", { name: "Open the thread for Call the hut" }).click();
    await page.locator(`#m-${sent?.id}[data-lit]`).waitFor();
    expect(threadOf(page)).toBe(thread);

    // The name of it in words is the task as it stands now.
    await desk.post(thread, { text: "I asked. See tasks:call-the-hut and tasks:nobody" });
    await page.getByText("I asked. See").getByText("· Needs you").waitFor();
    desk.app.store.markRecordDone(HUT, PERSON);
    await page.getByText("I asked. See").getByText("· Marked done").waitFor();
  });
}

test("the menu of a narrow row works by the keyboard", async () => {
  await sync();
  const page = await desk.page({ viewport: PHONE });
  await page.goto(`${desk.url}/chat/needs-you`);
  await needs(page).getByRole("button", { name: "More for Pay the club" }).focus();
  await page.keyboard.press("ArrowDown");
  // The focus goes in once the menu is open, which is a moment after the key.
  const isOn = (words: string) =>
    page.waitForFunction((of) => document.activeElement?.textContent === of, words);
  await isOn("Done with a note…");
  await page.keyboard.press("ArrowDown");
  await isOn("Start a thread");
  await page.keyboard.press("ArrowDown");
  await isOn("Open example.com");
  await page.keyboard.press("ArrowDown");
  await isOn("Done with a note…");
  await page.keyboard.press("ArrowDown");
  await isOn("Start a thread");
  await page.keyboard.press("Enter");
  await page.getByRole("textbox", { name: "First message" }).waitFor();
  await page.keyboard.press("Escape");
  await needs(page).getByRole("button", { name: "More for Pay the club" }).waitFor();
});

test("Escape goes back to the view before also when it is pressed as soon as the next is there", async () => {
  await sync();
  const page = await desk.page({ viewport: PHONE });
  await page.goto(`${desk.url}/chat/needs-you`);
  const more = needs(page).getByRole("button", { name: "More for Pay the club" });
  await more.waitFor();
  // In the page itself, because a key from here comes later than that.
  await page.evaluate(() => {
    const seen = new MutationObserver(() => {
      if (document.querySelector('textarea[aria-label="First message"]')) {
        seen.disconnect();
        document.body.dataset.pressed = location.pathname;
        const escape = { key: "Escape", bubbles: true, cancelable: true };
        document.body.dispatchEvent(new KeyboardEvent("keydown", escape));
      }
    });
    seen.observe(document.body, { childList: true, subtree: true });
  });
  await more.click();
  await page.getByRole("menuitem", { name: "Start a thread" }).click();
  await page.locator('body[data-pressed="/chat/start"]').waitFor();
  await more.waitFor();
});

test("a thread that was started elsewhere meanwhile is shown in place of a second", async () => {
  await sync();
  const page = await desk.page({ viewport: PHONE });
  await page.goto(`${desk.url}/chat/start?record=tasks%3Acall-the-hut`);
  await page.getByRole("textbox", { name: "First message" }).waitFor();
  const { thread } = desk.app.store.sendFromPerson({
    person: PERSON,
    thread: null,
    text: "About: Call the hut",
    files: [],
    sendKey: crypto.randomUUID(),
    record: HUT,
  });
  await page.getByText("This has a thread by now.").waitFor();
  await page.getByRole("link", { name: "Open the thread" }).click();
  await page.waitForURL(new RegExp(thread));
});

test("a task leads to a thread that is archived, and leaves it in the archive", async () => {
  const { thread, from } = await talked();
  await sync({ "call-the-hut": { thread, message: from.id } });
  desk.app.store.archiveThread(thread, "person", { person: PERSON });
  const page = await desk.page({ viewport: PHONE });
  await page.goto(`${desk.url}/chat/needs-you`);
  await needs(page).getByRole("link", { name: "Open the thread for Call the hut" }).click();
  await page.locator(`#m-${from.id}[data-lit]`).waitFor();
  expect(desk.app.store.thread(thread, PERSON).archived).not.toBeNull();
});
