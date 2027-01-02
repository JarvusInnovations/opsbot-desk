import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Page } from "playwright";
import type { RecordDone, RecordNote } from "../../server/src/api.ts";
import { DESKTOP, PERSON, PHONE, type RunningDesk, sendNow, startDesk } from "./desk.ts";

/* A note of the person's on a task they mark as done, in the list and in the thread of the task. */

setDefaultTimeout(60_000);

const TASKS = [
  { id: "call-the-hut", title: "Call the hut", url: "https://example.com/tasks/hut" },
  { id: "pay-the-club", title: "Pay the club" },
  { id: "book-the-train", title: "Book the train" },
];
let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk();
});
afterEach(async () => {
  await desk?.closePages();
  desk.app.store.syncRecords("tasks", []);
});
afterAll(() => desk?.close());

/** What the bot's check gets, which then has it. */
const handed = async () => {
  const reply = await desk.asBot("/api/bot/records/done?since=2020-01-01T00:00:00Z");
  return (await reply.json()) as { done: RecordDone[]; notes: RecordNote[] };
};
const focused = (page: Page) =>
  page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
const sideways = (page: Page) => page.evaluate(() => document.body.scrollWidth - innerWidth);

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`on ${name}, a Done takes a note while it is held, after it, or with it from the start`, async () => {
    desk.app.store.syncRecords("tasks", TASKS);
    const chats = desk.app.store.threads(PERSON).threads.length;
    const page = await desk.page({ viewport, clock: true });
    await page.goto(`${desk.url}/chat/needs-you`);
    const tasks = page.getByRole("region", { name: "Tasks" });
    const button = (label: string) => tasks.getByRole("button", { name: label, exact: true });

    // One tap, and then a note in the time to undo.
    expect(await tasks.getByText("Add a note").count()).toBe(0);
    await button("Done: Call the hut").click();
    const add = button("Add a note: Call the hut");
    for (const control of [add, button("Undo: Call the hut")]) {
      const box = await control.boundingBox();
      expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(44);
    }
    await add.click();
    const field = tasks.getByRole("textbox", { name: "Note on Call the hut" });
    await field.waitFor();
    expect(await focused(page)).toBe("Note on Call the hut");
    expect(await sideways(page)).toBe(0);
    await page.keyboard.type("They keep two beds until Friday");
    await page.keyboard.press("Enter");
    await field.waitFor({ state: "detached" });
    await tasks.getByText("“They keep two beds until Friday”").waitFor();
    expect(await focused(page)).toBe("Undo: Call the hut");
    await sendNow(page);
    await tasks.getByText("Sent to Assistant").waitFor();
    expect(await tasks.getByText("Add a note").count()).toBe(0);
    await tasks.getByText("“They keep two beds until Friday”").waitFor();
    expect((await handed()).done.at(-1)).toMatchObject({
      record: { id: "call-the-hut" },
      note: "They keep two beds until Friday",
    });

    // The Done goes while the person still writes, and the bot even closes the task meanwhile.
    await button("Done: Pay the club").click();
    await button("Add a note: Pay the club").click();
    await page.keyboard.type("In cash,");
    await sendNow(page);
    await tasks.getByText("Sent to Assistant").nth(1).waitFor();
    expect((await handed()).done.at(-1)).toMatchObject({
      record: { id: "pay-the-club" },
      note: null,
    });
    desk.app.store.syncRecords("tasks", TASKS.slice(2));
    await tasks.getByText("Call the hut").waitFor({ state: "detached" });
    await page.keyboard.type(" to the treasurer");
    await button("Save the note on Pay the club").click();
    await tasks.getByText("Pay the club").waitFor({ state: "detached" });
    expect((await handed()).notes.at(-1)).toMatchObject({
      record: { id: "pay-the-club" },
      note: "In cash, to the treasurer",
    });

    // From the menu by the keyboard, with the note first.
    const menu = button("More for Book the train");
    await menu.focus();
    await page.keyboard.press("ArrowDown");
    await page.waitForFunction(() => document.activeElement?.textContent === "Done with a note…");
    await page.keyboard.press("Enter");
    const last = tasks.getByRole("textbox", { name: "Note on Book the train" });
    await last.waitFor();
    expect(await focused(page)).toBe("Note on Book the train");
    await page.keyboard.press("Escape");
    await last.waitFor({ state: "detached" });
    expect(await focused(page)).toBe("Done: Book the train");
    expect(new URL(page.url()).pathname).toBe("/chat/needs-you");
    await menu.click();
    await tasks.getByRole("menuitem", { name: "Done with a note: Book the train" }).click();
    await last.fill("The night\u200b one");
    await page.keyboard.press("Enter");
    await tasks
      .getByRole("alert")
      .getByText(/cannot be seen/)
      .waitFor();
    await last.fill("The night one");
    await button("Done with this note: Book the train").click();
    await button("Undo: Book the train").waitFor();
    await sendNow(page);
    await tasks.getByText("Sent to Assistant").waitFor();
    expect((await handed()).done.at(-1)).toMatchObject({
      record: { id: "book-the-train" },
      note: "The night one",
    });
    await tasks.getByText("“The night one”").waitFor();
    desk.app.store.syncRecords("tasks", []);
    await tasks.waitFor({ state: "detached" });
    expect(desk.app.store.threads(PERSON).threads).toHaveLength(chats);
  });
}

test("the Done in the thread of a task takes a note as well", async () => {
  const { thread } = desk.app.store.sendFromPerson({
    person: PERSON,
    thread: null,
    text: "The hut",
    files: [],
    sendKey: crypto.randomUUID(),
  });
  desk.app.store.syncRecords("tasks", [{ id: "call-the-hut", title: "Call the hut", thread }]);
  const messages = desk.app.store.messages(thread).messages.length;
  const page = await desk.page({ viewport: PHONE, clock: true });
  await page.goto(`${desk.url}/chat/${thread}`);
  await page.getByRole("button", { name: /^Open items/ }).click();
  const list = page.getByRole("list", { name: "Belongs to this thread" });
  await list.getByRole("button", { name: "More for Call the hut" }).click();
  await list.getByRole("menuitem", { name: "Done with a note: Call the hut" }).click();
  const field = list.getByRole("textbox", { name: "Note on Call the hut" });
  // Escape closes the field, and not the drawer around it.
  await field.press("Escape");
  await field.waitFor({ state: "detached" });
  await list.getByRole("button", { name: "Done: Call the hut" }).click();
  await list.getByRole("button", { name: "Add a note: Call the hut" }).click();
  await field.fill("Two beds");
  await field.press("Enter");
  await sendNow(page);
  await list.getByText("Sent to Assistant").waitFor();
  await list.getByText("“Two beds”").waitFor();
  expect(desk.app.store.messages(thread).messages).toHaveLength(messages);
});
