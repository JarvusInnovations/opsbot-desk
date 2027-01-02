import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Page } from "playwright";
import type { Message, NeedsYou, ThreadList } from "../../server/src/api.ts";
import { DESKTOP, PERSON, PHONE, type RunningDesk, sendNow, startDesk } from "./desk.ts";

/* What needs the person in all chats, in the view of its own. The front page has tests of its own. */

setDefaultTimeout(60_000);

const HOUR = 60 * 60_000;
let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk({ approvals: "plain" });
});
/** Each test starts with nothing that needs the person. */
afterEach(async () => {
  await desk?.closePages();
  const { store } = desk.app;
  for (const { card } of store.needsYou().items) {
    if (card.kind === "ask") store.withdrawAsk(card.ask.id);
    if (card.kind === "approval") await decline(card.request.id);
    if (card.kind === "step") store.withdrawStep(card.step.id);
  }
});
afterAll(() => desk?.close());

const asPerson = (path: string, init: RequestInit = {}) =>
  fetch(`${desk.url}/api${path}`, {
    ...init,
    headers: { "x-desk": "1", "content-type": "application/json" },
  });
const decline = (id: string) =>
  asPerson(`/approvals/${id}/answer`, {
    method: "POST",
    body: JSON.stringify({ decisions: [{ action: "1", decision: "declined" }] }),
  });

const say = (text: string, thread: string | null = null) =>
  desk.app.store.sendFromPerson({
    person: PERSON,
    thread,
    text,
    files: [],
    sendKey: crypto.randomUUID(),
  });
const ask = (text: string) => ({
  kind: "ask",
  text,
  why: "The hut opens its book on Monday.",
  options: [{ label: "The first" }, { label: "The second" }],
});
/** A chat with one question, and when asked for with much said after it. */
async function asked(title: string, text: string, between = 0) {
  const { thread } = say(title);
  const message = (await desk.post(thread, { text: "First:", cards: [ask(text)] })) as Message;
  for (let i = 0; i < between; i++) say(`Message ${i}`, thread);
  return { thread, message };
}
async function request(title: string, line: string, hours: number) {
  const { thread, message } = say(title);
  const reply = await desk.asBot(`/api/bot/threads/${thread}/approvals`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      answers: message.id,
      why: "It is ready.",
      actions: [{ line }],
      ends: new Date(Date.now() + hours * HOUR).toISOString(),
    }),
  });
  if (!reply.ok) throw new Error(await reply.text());
  return { thread };
}

async function home(viewport: typeof PHONE, path = "/chat/needs-you") {
  const page = await desk.page({ viewport, clock: true });
  const told = page.waitForResponse(/\/api\/open\?needs=you/);
  await page.goto(desk.url + path);
  await told;
  const view = page.locator("section:not(main section)", {
    has: page.getByRole("heading", { level: 2, name: /^Needs you/ }),
  });
  return { page, view };
}
/** The card the item led to: marked, focused and in view, in a chat whose address is its own again. */
async function landedOn(page: Page, thread: string, message: string) {
  await page.locator(`#m-${message} > div[id^=c-].outline-ink`).waitFor();
  await page.waitForFunction(
    (id) => document.activeElement?.parentElement?.id === `m-${id}`,
    message,
  );
  await page.waitForURL(`${desk.url}/chat/${thread}`);
  const isInView = await page.locator(`#m-${message} > div[id^=c-]`).evaluate((card) => {
    const list = card.closest("ol")?.parentElement?.getBoundingClientRect();
    const box = card.getBoundingClientRect();
    return Boolean(list && box.top >= list.top && box.bottom <= list.bottom);
  });
  expect(isInView).toBe(true);
}
/** The sum of what the rows of the chat list say. */
const counted = (page: Page) =>
  page
    .locator("main")
    .getByRole("img", { name: /needs? you$/ })
    .evaluateAll((marks) =>
      marks.reduce((sum, mark) => sum + Number.parseInt(mark.textContent ?? "0", 10), 0),
    );

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`on ${name}, the view comes and goes with what needs the person`, async () => {
    const { page, view } = await home(viewport);
    const list = await desk.page({ viewport });
    await list.goto(`${desk.url}/chat/list`);
    await view.getByText("Nothing needs you.").waitFor();
    await asked("Plan the trip", "Which weekend?");
    await request("Ship the map", "Deploy the site", 3.5);
    await view.getByRole("heading", { name: "Needs you 2" }).waitFor();
    const rows = view.getByRole("listitem");
    expect(await rows.allInnerTexts()).toEqual([
      expect.stringMatching(/^Deploy the site\s+ends in 3 h\s+Ship the map/),
      expect.stringMatching(/^Which weekend\?\s+now\s+Plan the trip/),
    ]);
    await list
      .getByRole("img", { name: /needs? you$/ })
      .nth(1)
      .waitFor();
    expect(await counted(list)).toBe(2);

    await rows
      .getByRole("link", { name: /^Question: Which weekend\?.* In Plan the trip$/ })
      .click();
    const first = page.getByRole("button", { name: /The first/ });
    await first.click();
    await sendNow(page);
    await page.getByRole("status").getByText("Sent", { exact: true }).waitFor();
    await page.goBack();
    await view.getByRole("heading", { name: "Needs you 1" }).waitFor();
    expect(await view.getByText("Which weekend?").count()).toBe(0);
    // The list is another page, which hears of it by itself.
    const marks = list.getByRole("img", { name: /needs? you$/ });
    await marks.nth(1).waitFor({ state: "detached" });
    expect(await counted(list)).toBe(1);

    for (const { card } of desk.app.store.needsYou().items) {
      if (card.kind === "approval") await decline(card.request.id);
    }
    await view.getByText("Nothing needs you.").waitFor();
    await list
      .getByRole("img", { name: /needs? you$/ })
      .first()
      .waitFor({ state: "detached" });
  });

  test(`on ${name}, the whole view leads to a card far above and back to where it was left`, async () => {
    const far = await asked("The oldest thread", "Which hut?", 120);
    desk.app.store.markRead(PERSON, far.thread, desk.app.store.latestCursor());
    for (let i = 1; i <= 24; i++) await asked(`Chat ${i}`, `Ask ${i}`);
    await request("Ship the map", "Deploy the site", 90);
    await request("Tell them", "Send the letter", 2.5);
    const { page, view } = await home(viewport, "/chat");
    await page.getByRole("link", { name: "All that needs you (27)" }).click();
    await page.waitForURL(`${desk.url}/chat/needs-you`);
    await view.getByRole("listitem").first().waitFor();
    expect(await view.getByRole("heading", { level: 3 }).allInnerTexts()).toEqual(
      ["Ends within 24 hours", "Approvals", "Questions"].map((words) =>
        expect.stringMatching(new RegExp(`^${words}$`, "i")),
      ),
    );
    expect(await view.getByRole("listitem").count()).toBe(27);
    expect(await page.evaluate(() => document.activeElement?.textContent)).toMatch(/^Needs you/);
    await page.waitForFunction(() => document.title.includes("Needs you · "));
    expect(await page.evaluate(() => document.body.scrollWidth - innerWidth)).toBe(0);

    await view.getByRole("link", { name: /^Question: Which hut/ }).click();
    await landedOn(page, far.thread, far.message.id);
    await page.goBack();

    const box = view.locator("> div");
    const row = view.getByRole("link", { name: /^Question: Ask 20\./ });
    await row.scrollIntoViewIfNeeded();
    const top = await box.evaluate((list) => list.scrollTop);
    expect(top).toBeGreaterThan(0);
    await row.click();
    await page.getByRole("heading", { name: "Chat 20" }).waitFor();
    // The control on the page, this time, which does what the phone's own does.
    await page.getByRole("link", { name: "Back" }).click();
    await page.waitForURL(`${desk.url}/chat/needs-you`);
    await row.waitFor();
    expect(await box.evaluate((list) => list.scrollTop)).toBe(top);
    expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toMatch(
      /^Question: Ask 20\./,
    );
    await page.keyboard.press("Escape");
    await page.waitForURL(`${desk.url}/chat`);
    // Back where it was opened, at what led to it.
    await page.waitForFunction(
      () => document.activeElement?.textContent === "All that needs you (27)",
    );
  });

  test(`on ${name}, an item leads past the line above what is new`, async () => {
    const { thread, message } = await asked("How is the walk?", "Which path?");
    const { store } = desk.app;
    const post = (i: number) =>
      desk.post(thread, { text: `Part ${i}. ${"Along the lake and up. ".repeat(20)}` });
    for (let i = 0; i < 8; i++) await post(i);
    store.markRead(PERSON, thread, store.latestCursor());
    for (let i = 8; i < 17; i++) await post(i);
    const { page, view } = await home(viewport);
    await view.getByRole("link", { name: /^Question: Which path/ }).click();
    await landedOn(page, thread, message.id);
    await desk.post(thread, { text: "One more thing." });
    await page.getByText("One more thing.", { exact: true }).waitFor();
    await page.waitForTimeout(300);
    const card = await page.locator(`#m-${message.id} > div[id^=c-]`).boundingBox();
    expect(card?.y).toBeGreaterThan(0);
    expect(card?.y).toBeLessThan(viewport.height);
  });
}

test("the whole view is live, and says when nothing needs the person", async () => {
  const { page, view } = await home(PHONE);
  await view.getByText("Nothing needs you.").waitFor();
  const { message } = await asked("Plan the trip", "Which weekend?");
  const row = view.getByRole("link", { name: /^Question: Which weekend/ });
  await row.focus();
  const [card] = message.cards;
  if (card?.kind !== "ask") throw new Error("There is no ask.");
  desk.app.store.answerAsk(card.ask.id, PERSON, { chosen: [1] });
  await view.getByText("Nothing needs you.").waitFor();
  expect(await page.evaluate(() => document.activeElement?.textContent)).toMatch(/^Needs you/);
  // Opened by its address, it has the list to go back to.
  await page.getByRole("link", { name: "Back" }).click();
  await page.waitForURL(`${desk.url}/chat/list`);
});

test("a request moves up and then leaves by the page's own clock, and the count with it", async () => {
  await request("Ship the map", "Deploy the site", 24.1);
  await asked("Plan the trip", "Which weekend?");
  const page = await desk.page({ viewport: DESKTOP });
  await page.clock.install();
  await page.goto(`${desk.url}/chat/needs-you`);
  const groups = page.getByRole("heading", { level: 3 });
  await groups.first().waitFor();
  const names = async () => (await groups.allInnerTexts()).map((name) => name.toLowerCase());
  expect(await names()).toEqual(["approvals", "questions"]);
  expect(await counted(page)).toBe(2);
  await page.clock.fastForward(HOUR);
  await page.getByText("ends in 23 h").last().waitFor();
  expect(await names()).toEqual(["ends within 24 hours", "questions"]);
  await page.clock.fastForward(24 * HOUR);
  await page.getByRole("heading", { level: 2, name: "Needs you 1" }).last().waitFor();
  expect(await names()).toEqual(["questions"]);
  expect(await counted(page)).toBe(1);
});

test("a step that was put off comes back when its day begins, by the page's own clock", async () => {
  const { thread } = say("Show the states on the map");
  const body = {
    text: "One thing:",
    cards: [{ kind: "step", title: "Call the hut", why: "No mail." }],
  };
  const [card] = ((await desk.post(thread, body)) as Message).cards;
  if (card?.kind !== "step") throw new Error("There is no step.");
  const page = await desk.page({ viewport: DESKTOP });
  await page.clock.install();
  await page.goto(`${desk.url}/chat/needs-you`);
  const row = page.getByRole("link", { name: /^Your step: Call the hut/ });
  await row.waitFor();
  const until = new Date();
  until.setHours(24, 0, 0, 0);
  const day = `${until.getFullYear()}-${String(until.getMonth() + 1).padStart(2, "0")}-${String(until.getDate()).padStart(2, "0")}`;
  desk.app.store.answerStep(card.step.id, PERSON, {
    answer: "later",
    day,
    until: until.toISOString(),
  });
  await row.waitFor({ state: "detached" });
  expect(await counted(page)).toBe(0);
  await page.clock.fastForward(until.getTime() - Date.now() + 60_000);
  await row.waitFor();
  expect(await counted(page)).toBe(1);
});

test("a thread that is named shows its icon and title there, with no reload", async () => {
  const { thread } = await asked("Plan the trip", "Which weekend?");
  const { view } = await home(PHONE);
  await view.getByText("Plan the trip").waitFor();
  desk.app.store.nameThread(thread, "bot", { title: "The ride in May", icon: "\u{1f6b2}" });
  const row = view.getByRole("link", { name: /^Question: Which weekend\?.* In The ride in May$/ });
  await row.waitFor();
  expect(await row.innerText()).toMatch(/\u{1f6b2}\s*The ride in May/u);
});

test("what the page is told and what the list counts are the same number", async () => {
  await asked("Plan the trip", "Which weekend?");
  await request("Ship the map", "Deploy the site", 3);
  const { thread } = say("Show the states on the map");
  const step = (title: string) => ({ kind: "step", title, why: "It waits." });
  const cards = [step("Call the hut"), step("Create a token")];
  const posted = (await desk.post(thread, { text: "Two things:", cards })) as Message;
  const [put] = posted.cards;
  if (put?.kind !== "step") throw new Error("There is no step.");
  const tomorrow = new Date(
    Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() + 1),
  );
  desk.app.store.answerStep(put.step.id, PERSON, {
    answer: "later",
    day: tomorrow.toISOString().slice(0, 10),
    until: tomorrow.toISOString(),
  });
  const { page, view } = await home(DESKTOP);
  await view.getByRole("heading", { name: "Needs you 3" }).waitFor();
  await view.getByRole("link", { name: /^Your step: Create a token/ }).waitFor();
  expect(await view.getByText("Call the hut").count()).toBe(0);
  expect(await counted(page)).toBe(3);
  const found = (await (await asPerson("/open?needs=you")).json()) as NeedsYou;
  const { threads } = (await (await asPerson("/threads?limit=200")).json()) as ThreadList;
  const sum = threads.reduce(
    (all, { needs }) => all + (needs ? needs.asks + needs.steps + needs.approvals.length : 0),
    0,
  );
  expect([found.count, sum]).toEqual([3, 3]);
});
