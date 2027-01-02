import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Locator, Page } from "playwright";
import { DESKTOP, PERSON, PHONE, type RunningDesk, passUndo, sendNow, startDesk } from "./desk.ts";

/* The bot says that all is done, and the person archives the chat on the card or says Not yet. */

setDefaultTimeout(60_000);

let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk({ env: { DESK_BOT_NAME: "Robin" } });
});
afterEach(() => desk?.closePages());
afterAll(() => desk?.close());

const say = (text: string, thread: string | null = null) =>
  desk.app.store.sendFromPerson({
    person: PERSON,
    thread,
    text,
    files: [],
    sendKey: crypto.randomUUID(),
  }).thread;
const SUMMARY = "The trip is booked, and the tickets are in the folder.";
/** A chat that the bot says is done. */
async function finished(title: string) {
  const thread = say(title);
  const message = await desk.post(thread, {
    cards: [
      {
        kind: "done",
        summary: SUMMARY,
        did: ["The hut, for two nights", "Both trains"],
        left: ["A taxi from the station: you walk"],
      },
    ],
  });
  return { thread, message };
}
const isArchived = (thread: string) => desk.app.store.thread(thread, PERSON).archived !== null;
const answers = async () => {
  const reply = await desk.asBot("/api/bot/done/answered?since=2020-01-01T00:00:00Z");
  return ((await reply.json()) as { answered: { done: { thread: string; answer: object } }[] })
    .answered;
};

const rowOf = (page: Page, thread: string) => page.locator(`main a[href="/chat/${thread}"]`);
const cardOf = (page: Page) => page.getByRole("region", { name: `All done: ${SUMMARY}` });
const focused = (one: Locator) =>
  one.evaluate(
    (el) =>
      new Promise<void>((resolve) => {
        const look = () => (el === document.activeElement ? resolve() : setTimeout(look, 20));
        look();
      }),
  );
async function isTappable(one: Locator) {
  const { width = 0, height = 0 } = (await one.boundingBox()) ?? {};
  expect(Math.min(width, height)).toBeGreaterThanOrEqual(43.9);
}

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`on ${name}, the row is ready to archive, and the card archives the thread, with Undo`, async () => {
    const title = `Trip on ${name}`;
    const { thread } = await finished(title);
    const page = await desk.page({ viewport, clock: true });
    await page.goto(`${desk.url}/chat/list`);
    const row = rowOf(page, thread);
    await row.getByText("Ready to archive").waitFor();
    await row.getByText(`Robin: All done: ${SUMMARY}`).waitFor();
    await row.getByText("unread").waitFor();
    // It asks for nothing.
    expect(await page.getByRole("heading", { name: /^Needs you/ }).count()).toBe(0);
    expect(await row.getByRole("img", { name: /need/ }).count()).toBe(0);

    await row.click();
    const card = cardOf(page);
    const archive = card.getByRole("button", { name: "Archive this thread" });
    await isTappable(archive);
    await isTappable(card.getByRole("button", { name: "Not yet" }));
    expect(await card.getByRole("listitem").allTextContents()).toEqual([
      "The hut, for two nights",
      "Both trains",
      "A taxi from the station: you walk",
    ]);

    // By keyboard alone: Undo has the focus, and gives it back.
    await archive.focus();
    await page.keyboard.press("Enter");
    const undo = card.getByRole("button", { name: `Undo: archive ${title}` });
    await focused(undo);
    await isTappable(undo);
    await card.getByText("Going to the archive. Not sent yet.").waitFor();
    await page.keyboard.press("Enter");
    await focused(archive);
    // Longer than it is held.
    expect(await passUndo(page)).toEqual([]);
    expect(isArchived(thread)).toBe(false);

    await archive.click();
    await sendNow(page);
    await card.getByText(/^Archived, /).waitFor();
    await focused(card);
    expect(isArchived(thread)).toBe(true);
    expect(await card.getByRole("button").count()).toBe(0);
    await page.getByText("just now by you").waitFor();
    expect((await answers()).find(({ done }) => done.thread === thread)?.done.answer).toMatchObject(
      { answer: "archived", by: "person" },
    );

    // It is in the view of them, and still says so when it is moved back.
    await page.goto(`${desk.url}/chat/archived`);
    const filed = page.getByRole("region", { name: /^Archived/ }).getByRole("listitem");
    await filed.filter({ hasText: title }).getByRole("link").click();
    await card.getByText(/^Archived, /).waitFor();
    await page.getByRole("button", { name: "Move back" }).click();
    await page.getByRole("button", { name: "Move back" }).waitFor({ state: "detached" });
    await card.getByText(/^Archived, /).waitFor();
    expect(
      await page.locator("#root").evaluate((root) => root.scrollWidth - root.clientWidth),
    ).toBe(0);
  });

  test(`on ${name}, Not yet takes words, can be undone, and reaches the bot`, async () => {
    const { thread, message } = await finished(`Seats on ${name}`);
    const page = await desk.page({ viewport, clock: true });
    await page.goto(`${desk.url}/chat/${thread}`);
    const card = cardOf(page);
    const notYet = card.getByRole("button", { name: "Not yet" });
    await notYet.focus();
    await page.keyboard.press("Enter");
    const box = card.getByRole("textbox", { name: "What is missing? (optional)" });
    await focused(box);
    await page.keyboard.press("Escape");
    await focused(notYet);
    await page.keyboard.press("Enter");
    await box.fill("The seats are missing");
    const send = card.getByRole("button", { name: "Send: not yet" });
    await isTappable(send);
    await send.click();
    await focused(card.getByRole("button", { name: "Undo" }));
    await card.getByText("Saying not yet. Not sent yet.").waitFor();
    await page.keyboard.press("Enter");
    await focused(box);
    expect(await box.inputValue()).toBe("The seats are missing");
    await send.click();

    const said = page.getByRole("region", { name: `Said to be done: ${SUMMARY}` });
    await sendNow(page);
    await said.waitFor();
    await focused(said);
    await said.getByText("You said: The seats are missing").waitFor();
    await said.getByText("Sent", { exact: true }).waitFor();
    expect(isArchived(thread)).toBe(false);
    expect((await answers()).find(({ done }) => done.thread === thread)).toMatchObject({
      done: { message: message.id, answer: { answer: "not_yet", words: "The seats are missing" } },
      answers: [message.id],
    });
    expect(desk.app.store.thread(thread, PERSON).ready).toBe(false);
  });

  test(`on ${name}, a new message of theirs withdraws it, and a plain one of the bot's does not`, async () => {
    const { thread } = await finished(`Ferry on ${name}`);
    const page = await desk.page({ viewport, clock: true });
    await page.goto(`${desk.url}/chat/${thread}`);
    const card = cardOf(page);
    await card.waitFor();
    await desk.post(thread, { text: "It leaves at nine." });
    await page.getByText("It leaves at nine.").last().waitFor();
    await card.getByRole("button", { name: "Archive this thread" }).waitFor();

    await page.getByRole("textbox", { name: "Write back" }).fill("And the bikes?");
    await page.getByRole("button", { name: "Send" }).last().click();
    const said = page.getByRole("region", { name: `Said to be done: ${SUMMARY}` });
    await said.getByText(/^Withdrawn, .*: something new came up$/).waitFor();
    expect(await said.getByRole("button").count()).toBe(0);
    await page.goto(`${desk.url}/chat/list`);
    await rowOf(page, thread).getByText("You: And the bikes?").waitFor();
    expect(await rowOf(page, thread).getByText("Ready to archive").count()).toBe(0);
  });
}

test("archived from its row, the card is answered on every open page", async () => {
  const title = "Swept from the list";
  const { thread } = await finished(title);
  const chat = await desk.page({ viewport: DESKTOP });
  await chat.goto(`${desk.url}/chat/${thread}`);
  await cardOf(chat).waitFor();
  const list = await desk.page({ clock: true });
  await list.goto(`${desk.url}/chat/list`);
  await list.getByRole("button", { name: `More for ${title}`, exact: true }).click();
  await list.getByRole("menuitem", { name: "Archive" }).click();
  await sendNow(list);
  await rowOf(list, thread).waitFor({ state: "detached" });
  await cardOf(chat)
    .getByText(/^Archived, /)
    .waitFor();
});
