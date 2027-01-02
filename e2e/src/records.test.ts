import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Page } from "playwright";
import type { Message, NeedsYou, RecordDone } from "../../server/src/api.ts";
import { DESKTOP, PERSON, PHONE, type RunningDesk, startDesk } from "./desk.ts";

/*
 * The bot's tasks in what needs the person: one of them as a card, the others as rows, and what
 * becomes of each. The bot's side is called as the command of the skill does.
 */

setDefaultTimeout(60_000);

const HOUR = 60 * 60_000;
const TASKS = [
  { id: "renew-the-permit", title: "Renew the permit" },
  { id: "call-the-hut", title: "Call the hut", url: "https://example.com/tasks/call-the-hut" },
  { id: "pay-the-club", title: "Pay the club", due: "2030-01-09" },
];
let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk();
});
afterEach(async () => {
  await desk?.closePages();
  const { store } = desk.app;
  for (const { card } of store.needsYou().items) {
    if (card.kind === "step") store.withdrawStep(card.step.id);
  }
  store.syncRecords("tasks", []);
});
afterAll(() => desk?.close());

const asBot = async (method: string, path: string, body?: object) => {
  const reply = await desk.asBot(`/api/bot/records${path}`, {
    method,
    headers: { "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!reply.ok) throw new Error(await reply.text());
  return reply.json();
};
const sync = (records: object[] = TASKS) => asBot("PUT", "/tasks", { records });
/** A chat with the permit on a card. */
async function carded() {
  const { thread } = desk.app.store.sendFromPerson({
    person: PERSON,
    thread: null,
    text: "The permit for the trail",
    files: [],
    sendKey: crypto.randomUUID(),
  });
  const card = {
    kind: "step",
    title: "Renew the permit at the town office",
    why: "It ends in May.",
    record: { sheet: "tasks", id: "renew-the-permit" },
  };
  const message = (await desk.post(thread, { text: "One thing:", cards: [card] })) as Message;
  return { thread, message };
}
const section = (page: Page) => page.locator("main").getByRole("region", { name: /^Needs you/ });
const panel = (page: Page) =>
  page.locator("section:not(main section)", {
    has: page.getByRole("heading", { level: 2, name: /^Needs you/ }),
  });
const focused = (page: Page) =>
  page.evaluate(() => document.activeElement?.getAttribute("aria-label"));

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`on ${name}, a task is there once, as its card or as a row, and each closes its own way`, async () => {
    await sync();
    const { thread } = await carded();
    const page = await desk.page({ viewport });
    await page.goto(`${desk.url}/chat`);
    const needs = section(page);
    await needs.getByRole("heading", { level: 2, name: "Needs you 3" }).waitFor();
    const tasks = needs.getByRole("region", { name: "Tasks" });
    // The one with a date is first.
    expect(await needs.getByRole("listitem").allInnerTexts()).toEqual([
      expect.stringMatching(/^Renew the permit at the town office/),
      expect.stringMatching(/^Pay the club\s+Due Wed, Jan 9, 2030/),
      expect.stringMatching(/^Call the hut/),
    ]);
    expect(await needs.getByText(/Renew the permit/).count()).toBe(1);
    // A record is in no chat, so the chat list counts the card alone.
    const marks = page.locator("main").getByRole("img", { name: /needs? you$/ });
    expect(await marks.allInnerTexts()).toEqual(["1"]);
    // A narrow row has the way to the page, and to a thread, in its menu.
    const open =
      viewport === PHONE
        ? tasks.getByRole("button", { name: "More for Call the hut" })
        : tasks.getByRole("link", { name: "Open example.com in a new tab: Call the hut" });
    if (viewport === PHONE) {
      await open.click();
      const item = tasks.getByRole("menuitem", { name: /^Open example.com/ });
      expect(await item.getAttribute("href")).toBe("https://example.com/tasks/call-the-hut");
      await page.keyboard.press("Escape");
      expect(await focused(page)).toBe("More for Call the hut");
    } else {
      expect(await open.getAttribute("href")).toBe("https://example.com/tasks/call-the-hut");
    }
    const done = tasks.getByRole("button", { name: "Done: Call the hut" });
    for (const control of [open, done]) {
      const box = await control.boundingBox();
      expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(44);
    }
    for (const row of await needs.getByRole("listitem").all()) {
      expect((await row.boundingBox())?.height).toBeLessThan(58);
    }
    expect(await page.evaluate(() => document.body.scrollWidth - innerWidth)).toBe(0);

    // By the keyboard: taken back once, and then meant.
    await done.focus();
    await page.keyboard.press("Enter");
    const undo = tasks.getByRole("button", { name: "Undo: Call the hut" });
    await undo.waitFor();
    expect(await focused(page)).toBe("Undo: Call the hut");
    await page.keyboard.press("Enter");
    await done.waitFor();
    expect(await focused(page)).toBe("Done: Call the hut");
    await page.keyboard.press("Enter");
    await tasks.getByText("Sent to Assistant").waitFor({ timeout: 15_000 });
    await needs.getByRole("heading", { level: 2, name: "Needs you 2" }).waitFor();
    expect(
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.record),
    ).toBe("tasks:call-the-hut");
    const { done: items } = (await asBot("GET", "/done?since=2020-01-01T00:00:00Z")) as {
      done: RecordDone[];
    };
    expect(items.at(-1)).toMatchObject({
      record: { sheet: "tasks", id: "call-the-hut" },
      title: "Call the hut",
    });
    await sync(TASKS.filter(({ id }) => id !== "call-the-hut"));
    await tasks.getByText("Call the hut").waitFor({ state: "detached" });

    // The one on the card closes while the chat is open.
    await needs.getByRole("link", { name: /^Your step: Renew the permit/ }).click();
    const card = page.getByRole("region", { name: /^Your step: Renew the permit/ });
    await card.getByRole("button", { name: "Done", exact: true }).waitFor();
    await card.getByText("Tasks: Renew the permit", { exact: true }).waitFor();
    const unread = desk.app.store.thread(thread, PERSON).unread;
    await asBot("POST", "/closed", {
      sheet: "tasks",
      id: "renew-the-permit",
      outcome: "You told me that it is renewed.",
    });
    await card.getByText("Done outside the Desk: You told me that it is renewed.").waitFor();
    expect(await card.getByRole("button").count()).toBe(0);
    expect(desk.app.store.thread(thread, PERSON).unread).toBe(unread);
    await page.getByRole("link", { name: "Back" }).click();
    await needs.getByRole("heading", { level: 2, name: "Needs you 1" }).waitFor();
    expect(await needs.getByText("Renew the permit").count()).toBe(0);
  });

  test(`on ${name}, the whole view has what the section has no room for`, async () => {
    await sync(Array.from({ length: 9 }, (_, i) => ({ id: `t${i}`, title: `Task ${i}` })));
    await carded();
    const page = await desk.page({ viewport });
    await page.goto(`${desk.url}/chat`);
    await section(page).getByRole("heading", { level: 2, name: "Needs you 10" }).waitFor();
    expect(await section(page).getByRole("listitem").count()).toBe(5);
    await section(page).getByRole("link", { name: "Show all (10)" }).click();
    const view = panel(page);
    await view.getByRole("button", { name: "Done: Task 8" }).waitFor();
    expect(await view.getByRole("listitem").count()).toBe(10);
    const names = await view.getByRole("heading", { level: 3 }).allInnerTexts();
    expect(names.map((text) => text.toLowerCase())).toEqual(["your steps", "tasks"]);
    expect(await page.evaluate(() => document.body.scrollWidth - innerWidth)).toBe(0);
  });
}

test("how old the list is shows by the page's own clock, and goes with the next telling", async () => {
  await sync();
  const page = await desk.page({ viewport: PHONE });
  await page.clock.install();
  await page.goto(`${desk.url}/chat/needs-you`);
  await panel(page).getByRole("button", { name: "Done: Call the hut" }).waitFor();
  expect(await panel(page).getByText(/as of/).count()).toBe(0);
  await page.clock.fastForward(3.2 * HOUR);
  await panel(page).getByText("as of 3 h ago").waitFor();
  await sync([]);
  await panel(page).getByText("Nothing needs you.").waitFor();
});

test("the number on top is the cards and the records without one", async () => {
  await sync();
  await carded();
  const reply = await fetch(`${desk.url}/api/open?needs=you`, { headers: { "x-desk": "1" } });
  const found = (await reply.json()) as NeedsYou;
  const rows = found.sheets.flatMap(({ records }) => records).length;
  expect([found.count, found.items.length, rows]).toEqual([3, 1, 2]);
});

test("the tasks are under what needs the person, before the chats", async () => {
  await sync();
  const { thread } = await carded();
  await desk.post(thread, { text: "Then:", cards: [{ kind: "owed", what: "Tell the club" }] });
  const page = await desk.page({ viewport: PHONE });
  await page.goto(`${desk.url}/chat`);
  await page.getByRole("button", { name: "Done: Call the hut" }).waitFor();
  // What the bot owes is a number in the header, and no part of the list.
  await page.getByRole("link", { name: "Assistant owes 1", exact: true }).waitFor();
  expect(await page.getByText("Tell the club").count()).toBe(0);
  const names = await page.locator("main").getByRole("heading").allInnerTexts();
  expect(names.map((text) => text.replaceAll(/\s+/g, " ").toLowerCase())).toEqual([
    "chat",
    "needs you 3",
    "tasks",
    "chats",
  ]);
});
