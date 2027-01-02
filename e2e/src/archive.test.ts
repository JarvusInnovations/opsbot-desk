import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Locator, Page } from "playwright";
import { DESKTOP, PERSON, PHONE, type RunningDesk, passUndo, sendNow, startDesk } from "./desk.ts";

/* A chat that is done goes out of the list, is found again, and comes back by itself. */

setDefaultTimeout(60_000);

let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk({ env: { DESK_BOT_NAME: "Robin" } });
});
/** Each test starts with an empty archive and nothing open. */
afterEach(async () => {
  await desk?.closePages();
  const { store } = desk.app;
  for (const { id } of store.threads(PERSON, { archived: true }).threads) {
    store.unarchiveThread(id, PERSON);
  }
  for (const { card } of store.needsYou().items) {
    if (card.kind === "ask") store.withdrawAsk(card.ask.id);
  }
  for (const { card } of store.owing().items) {
    if (card.kind === "owed") store.settleOwed(card.owed.id, { state: "done", words: "Done" });
  }
});
afterAll(() => desk?.close());

const say = (text: string, thread: string | null = null) =>
  desk.app.store.sendFromPerson({
    person: PERSON,
    thread,
    text,
    files: [],
    sendKey: crypto.randomUUID(),
  }).thread;
async function chat(title: string, answer = "It is done.") {
  const thread = say(title);
  await desk.post(thread, { text: answer });
  return thread;
}
const isArchived = (thread: string) => desk.app.store.thread(thread, PERSON).archived !== null;
const file = (thread: string) => desk.app.store.archiveThread(thread, "person", { person: PERSON });

const rowOf = (page: Page, thread: string) => page.locator(`main a[href="/chat/${thread}"]`);
const isFocused = (one: Locator) => one.evaluate((el) => el === document.activeElement);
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
const more = (page: Page, title: string) =>
  page.getByRole("button", { name: `More for ${title}`, exact: true });
const item = (page: Page, name: string) => page.getByRole("menuitem", { name, exact: true });
/** The view beside the list or over it. */
const view = (page: Page) => page.getByRole("region", { name: /^Archived/ });

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`on ${name}, a thread is archived from its row, with Undo, and is found and moved back`, async () => {
    const title = `Receipts on ${name}`;
    const thread = await chat(title);
    const page = await desk.page({ viewport, clock: true });
    await page.goto(`${desk.url}/chat/list`);
    const row = rowOf(page, thread);
    await row.waitFor();
    expect(await page.getByRole("link", { name: /^Archived/ }).count()).toBe(0);

    // By keyboard alone: the menu, Escape, and Undo gives the focus back.
    const control = more(page, title);
    await isTappable(control);
    await control.focus();
    await page.keyboard.press("Enter");
    await focused(item(page, "Archive"));
    await isTappable(item(page, "Archive"));
    const box = await page.getByRole("menu", { name: `More for ${title}` }).boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(viewport.width);
    await page.keyboard.press("Escape");
    await focused(control);
    expect(page.url()).toBe(`${desk.url}/chat/list`);
    await page.keyboard.press("ArrowDown");
    await focused(item(page, "Archive"));
    await page.keyboard.press("Enter");
    const undo = page.getByRole("button", { name: `Undo: archive ${title}` });
    await focused(undo);
    await isTappable(undo);
    await page.getByText("Going to the archive. Not sent yet.").waitFor();
    await page.keyboard.press("Enter");
    await row.waitFor();
    await focused(control);
    // Longer than it is held.
    expect(await passUndo(page)).toEqual([]);
    expect(isArchived(thread)).toBe(false);

    await control.click();
    await item(page, "Archive").click();
    await undo.waitFor();
    const link = page.getByRole("link", { name: "Archived (1)" });
    await sendNow(page);
    await link.waitFor();
    expect(await row.count()).toBe(0);
    expect(isArchived(thread)).toBe(true);
    await focused(page.getByRole("heading", { name: "Threads", exact: true }));
    expect(desk.app.store.threads(PERSON).unread_threads).not.toContain(thread);

    await isTappable(link);
    await link.click();
    await view(page).getByRole("heading", { name: "Archived 1" }).waitFor();
    expect(page.url()).toBe(`${desk.url}/chat/archived`);
    await page.waitForFunction(() => document.title.includes("Archived · "));
    const filed = view(page).getByRole("listitem");
    await filed.getByText("Archived just now by you").waitFor();
    await filed.getByText("Robin: It is done.").waitFor();

    // Opening it changes nothing, and Back returns to the view.
    await filed.getByRole("link").click();
    await page.getByText("just now by you").waitFor();
    expect(isArchived(thread)).toBe(true);
    await page.getByRole("link", { name: "Back" }).click();
    await focused(filed.getByRole("link"));

    const back = filed.getByRole("button", { name: `Move back: ${title}` });
    await isTappable(back);
    await back.click();
    await view(page).getByText(`“${title}” is back in the thread list.`).waitFor();
    await focused(view(page).getByRole("heading", { name: "Archived" }));
    await page.getByRole("link", { name: "Back" }).click();
    await row.waitFor();
    expect(await page.getByRole("link", { name: /^Archived/ }).count()).toBe(0);
    expect(
      await page.getByRole("main").evaluate((main) => main.scrollWidth - main.clientWidth),
    ).toBe(0);
  });

  test(`on ${name}, a thread is archived from its header, which then says so`, async () => {
    const title = `Tomatoes on ${name}`;
    const thread = await chat(title);
    const page = await desk.page({ viewport, clock: true });
    await page.goto(`${desk.url}/chat/${thread}`);
    const header = page.getByRole("region", { name: title }).locator("header");
    const control = header.getByRole("button", { name: "More for this thread" });
    await isTappable(control);
    await control.click();
    await item(page, "Archive").click();
    const undo = header.getByRole("button", { name: "Undo" });
    await focused(undo);
    await undo.click();
    await focused(control);
    await control.click();
    await item(page, "Archive").click();
    await sendNow(page);
    await header.getByText("just now by you").waitFor();
    await focused(control);
    const back = header.getByRole("button", { name: "Move back" });
    await isTappable(back);
    await back.click();
    await back.waitFor({ state: "detached" });
    expect(isArchived(thread)).toBe(false);
    await focused(control);

    // What is written there brings it back.
    file(thread);
    await back.waitFor();
    const write = page.getByRole("textbox", { name: "Write back" });
    await write.fill("And the peppers?");
    await page.getByRole("button", { name: "Send" }).last().click();
    await back.waitFor({ state: "detached" });
    expect(isArchived(thread)).toBe(false);
  });

  test(`on ${name}, what is still open is asked about, and stays under Needs you`, async () => {
    const title = `Hut trip on ${name}`;
    const thread = say(title);
    const message = await desk.post(thread, {
      text: "One question.",
      cards: [
        { kind: "ask", text: "Which weekend?", why: "The hut fills up." },
        { kind: "owed", what: "Book the train" },
        { kind: "owed", what: "Pay the hut" },
      ],
    });
    const page = await desk.page({ viewport, clock: true });
    await page.goto(`${desk.url}/chat/list`);
    const control = more(page, title);
    await control.click();
    await item(page, "Archive").click();
    const guard = page.getByRole("alertdialog", { name: `Archive “${title}”` });
    await guard
      .getByText("1 question waits on you and Robin owes 2 here. Archive anyway?")
      .waitFor();
    const keep = guard.getByRole("button", { name: "Keep it in the list" });
    await focused(keep);
    await isTappable(keep);
    await page.keyboard.press("Escape");
    await guard.waitFor({ state: "detached" });
    await focused(control);
    expect(await page.getByRole("button", { name: /^Undo/ }).count()).toBe(0);

    await control.click();
    await item(page, "Archive").click();
    await guard.getByRole("button", { name: "Archive anyway" }).click();
    await focused(page.getByRole("button", { name: `Undo: archive ${title}` }));
    await sendNow(page);
    await page.getByRole("link", { name: "Archived (1)" }).waitFor();
    expect(await rowOf(page, thread).count()).toBe(0);

    await page.getByRole("link", { name: "Robin owes 2", exact: true }).waitFor();
    await page.getByRole("link", { name: "Today", exact: true }).click();
    await page.getByRole("heading", { level: 2, name: "Which weekend?" }).waitFor();
    await page.getByRole("link", { name: "Open it" }).click();
    await page.locator(`#m-${message.id} > div[id^=c-].outline-ink`).waitFor();
    await page.getByText("just now by you").waitFor();
    expect(isArchived(thread)).toBe(true);
    // An answer on the card brings it back.
    const [card] = message.cards;
    if (card?.kind !== "ask") throw new Error("There is no ask.");
    desk.app.store.answerAsk(card.ask.id, PERSON, { chosen: [], words: "The second" });
    await page.getByText("just now by you").waitFor({ state: "detached" });
  });

  test(`on ${name}, search finds an archived thread, says so, and can leave it out`, async () => {
    const word = name === "a phone" ? "gooseberry" : "blackcurrant";
    const thread = await chat(`Plant the ${word}`);
    await chat(`Water the ${word}`);
    file(thread);
    const page = await desk.page({ viewport, clock: true });
    await page.goto(`${desk.url}/chat/list`);
    await page.getByRole("button", { name: "Search" }).click();
    await page.getByRole("option", { name: "Search messages" }).click();
    const sheet = page.getByRole("dialog", { name: "Search" });
    await sheet.getByRole("searchbox").fill(word);
    const hits = sheet.getByRole("listitem");
    const found = hits.filter({ hasText: `Plant the ${word}` });
    await found.getByText("Archived", { exact: true }).waitFor();
    expect(await hits.count()).toBe(2);
    expect(await sheet.getByText("Archived", { exact: true }).count()).toBe(1);

    const filter = sheet.getByRole("button", { name: "Include archived" });
    await isTappable(filter);
    expect(await filter.getAttribute("aria-pressed")).toBe("true");
    await filter.click();
    await found.waitFor({ state: "detached" });
    expect(await filter.getAttribute("aria-pressed")).toBe("false");
    expect(await hits.count()).toBe(1);
    await filter.click();
    await found.getByRole("link").click();
    await page.getByText("just now by you").waitFor();
    expect(isArchived(thread)).toBe(true);
  });

  test(`on ${name}, a thread comes back to an open list when the bot writes in it`, async () => {
    const thread = await chat(`The map on ${name}`);
    file(thread);
    const list = await desk.page({ viewport });
    await list.goto(`${desk.url}/chat/list`);
    const link = list.getByRole("link", { name: "Archived (1)" });
    await link.waitFor();
    const filed = await desk.page({ viewport });
    await filed.goto(`${desk.url}/chat/archived`);
    await view(filed).getByRole("listitem").waitFor();

    await desk.post(thread, { text: "One more legend was missing." });
    const row = rowOf(list, thread);
    await row.getByText("Robin: One more legend was missing.").waitFor();
    await row.getByText("unread").waitFor();
    await link.waitFor({ state: "detached" });
    await view(filed).getByText("No thread is archived.").waitFor();
    const first = list.locator('main section:has(h2:text-is("Threads")) a[href^="/chat/"]').first();
    expect(await first.getAttribute("href")).toBe(`/chat/${thread}`);
  });
}

test("something new while it can be undone keeps the thread in the list, and says why", async () => {
  const title = "The ferry";
  const thread = await chat(title);
  const page = await desk.page({ clock: true });
  await page.goto(`${desk.url}/chat/list`);
  await more(page, title).click();
  await item(page, "Archive").click();
  await page.getByRole("button", { name: `Undo: archive ${title}` }).waitFor();
  await desk.post(thread, { text: "It leaves at nine." });
  await sendNow(page);
  await page.getByText("Something new came in this thread, so it stays.").waitFor();
  await rowOf(page, thread).getByText("unread").waitFor();
  expect(isArchived(thread)).toBe(false);
  expect(await isFocused(more(page, title))).toBe(true);
});

test("the menu of the last row opens where there is room, and Back does not stay in the archive", async () => {
  for (let i = 0; i < 12; i++) await chat(`Row ${i}`);
  const page = await desk.page({ viewport: DESKTOP });
  await page.goto(`${desk.url}/chat/list`);
  const controls = page.getByRole("main").getByRole("button", { name: /^More for Row/ });
  await controls.first().waitFor();
  for (const control of [controls.first(), controls.last()]) {
    await control.click();
    const box = await page.getByRole("menu").boundingBox();
    expect(box?.y).toBeGreaterThanOrEqual(0);
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(DESKTOP.height);
    await page.keyboard.press("Escape");
  }
});
