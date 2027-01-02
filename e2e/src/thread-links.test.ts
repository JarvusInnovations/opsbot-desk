import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Locator, Page } from "playwright";
import { DESKTOP, PERSON, PHONE, type RunningDesk, startDesk, threadOf } from "./desk.ts";

/* The bot links other chats in what it says, and a tap leads there. */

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
const isArchived = (thread: string) => desk.app.store.thread(thread, PERSON).archived !== null;
/** A long chat with a message early in it, and a short one that is archived. */
async function chats(name: string) {
  const { store } = desk.app;
  const hut = say(`Hut trip on ${name}`);
  store.nameThread(hut, "bot", { title: `Hut trip on ${name}`, icon: "🛖" });
  const dates = await desk.post(hut, { text: "The dates are the 9th to the 11th." });
  for (let i = 0; i < 30; i++) await desk.post(hut, { text: `More about it, ${i}` });
  store.markRead(PERSON, hut, store.latestCursor());
  const map = say(`The map on ${name}`);
  await desk.post(map, { text: "It is at the printer." });
  store.archiveThread(map, "person", { person: PERSON });
  const here = say(`What is left on ${name}?`);
  return { hut, dates, map, here };
}
const chip = (page: Page, title: string) =>
  page.getByRole("list", { name: "Conversation" }).getByRole("link", { name: `Thread: ${title}` });
/** How high and wide what can be tapped is, past the pill itself. */
const tappable = (one: Locator) =>
  one.evaluate((el) => {
    const { width, height } = getComputedStyle(el, "::after");
    return Math.min(Number.parseFloat(width), Number.parseFloat(height));
  });

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`on ${name}, a tap on a link opens the thread, and an archived one stays archived`, async () => {
    const { hut, dates, map, here } = await chats(name);
    await desk.post(here, {
      text: `The dates are in thread:${hut}#${dates.id}, and the map was in thread:${map}. thread:${"f".repeat(20)} is gone.`,
    });
    const page = await desk.page({ viewport });
    await page.goto(`${desk.url}/chat/${here}`);
    const [toHut, toMap] = [chip(page, `Hut trip on ${name}`), chip(page, `The map on ${name}`)];
    await toMap.getByText("Archived").waitFor();
    expect(await toHut.getAttribute("data-archived")).toBe("false");
    await page.getByText("unknown thread", { exact: true }).waitFor();
    for (const one of [toHut, toMap]) expect(await tappable(one)).toBeGreaterThanOrEqual(43.9);
    expect(await page.evaluate(() => document.body.scrollWidth - innerWidth)).toBe(0);

    await toMap.click();
    await page.getByText("It is at the printer.").last().waitFor();
    expect(threadOf(page)).toBe(map);
    await page.getByText("just now by you").waitFor();
    expect(isArchived(map)).toBe(true);
    await page.goBack();

    // By keyboard, to the message, which is marked.
    await toHut.focus();
    await page.keyboard.press("Enter");
    await page.locator(`#m-${dates.id}[data-lit]`).waitFor();
    expect(threadOf(page)).toBe(hut);
    await page.goBack();

    // What is said of them follows by itself.
    desk.app.store.nameThread(hut, "bot", { title: `The cabin on ${name}` });
    await chip(page, `The cabin on ${name}`).waitFor();
    await desk.post(hut, {
      text: "One question.",
      cards: [{ kind: "ask", text: "Which bed?", why: "So." }],
    });
    await chip(page, `The cabin on ${name}`).getByText("Needs you").waitFor();
    desk.app.store.unarchiveThread(map, PERSON);
    await toMap.getByText("Archived").waitFor({ state: "detached" });
  });
}

test("a pasted address of a thread here is the same link, and the cards have them", async () => {
  const { hut, here } = await chats("a card");
  const page = await desk.page();
  await page.goto(`${desk.url}/chat/${here}`);
  await page.getByRole("textbox", { name: "Write back" }).fill(`As in ${desk.url}/chat/${hut} ?`);
  await page.getByRole("button", { name: "Send" }).last().click();
  await chip(page, "Hut trip on a card").waitFor();
  await desk.post(here, {
    cards: [
      {
        kind: "ask",
        text: `The dates of thread:${hut}?`,
        why: "So.",
        options: [{ label: `As in thread:${hut}` }, { label: "Others" }],
      },
    ],
  });
  const card = page.getByRole("region", { name: "Question: The dates of “Hut trip on a card”?" });
  await card.getByRole("link", { name: "Thread: Hut trip on a card" }).waitFor();
  await card.getByRole("button", { name: /As in “Hut trip on a card”/ }).waitFor();
  await page.goto(`${desk.url}/chat/needs-you`);
  await page
    .getByRole("region", { name: /^Needs you/ })
    .getByText("The dates of “Hut trip on a card”?")
    .waitFor();
});
