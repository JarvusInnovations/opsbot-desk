import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Locator, Page } from "playwright";
import type { ApprovalRequest, Message } from "../../server/src/api.ts";
import { TOKEN, fakeGitHub } from "../../server/test/fake-github.ts";
import { DESKTOP, PERSON, PHONE, type RunningDesk, sendNow, startDesk } from "./desk.ts";

/*
 * The drawer of what is open in a chat, and the count in the chat list. GitHub is a stand-in on
 * this machine.
 */

setDefaultTimeout(60_000);

const { github, stop } = fakeGitHub();
let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk({
    approvals: "plain",
    env: { DESK_GITHUB_TOKEN: TOKEN, DESK_REPO_TAGS: "example/trail=TRAIL" },
    githubApi: github.api,
  });
});
afterEach(() => desk?.closePages());
afterAll(async () => {
  await desk?.close();
  stop();
});

const say = (text: string, thread: string | null = null) =>
  desk.app.store.sendFromPerson({
    person: PERSON,
    thread,
    text,
    files: [],
    sendKey: crypto.randomUUID(),
  });

const WEEKEND = {
  kind: "ask",
  text: "Which weekend?",
  why: "The hut opens its book on Monday.",
  options: [{ label: "The first" }, { label: "The second" }],
};

async function request(thread: string, line: string, ends?: string): Promise<ApprovalRequest> {
  const { messages } = desk.app.store.messages(thread);
  const reply = await desk.asBot(`/api/bot/threads/${thread}/approvals`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      answers: messages.findLast(({ author }) => author === "person")?.id,
      why: "It is ready.",
      actions: [{ line }],
      ...(ends ? { ends } : {}),
    }),
  });
  if (!reply.ok) throw new Error(await reply.text());
  return (await reply.json()) as ApprovalRequest;
}

let number = 100;
/** A chat with one of everything open, the ask far above the end. */
async function busy({ between = 30 } = {}) {
  number += 1;
  const n = number;
  github.pulls.set(`example/trail#${n}`, { title: `Night colors ${n}`, statuses: "success" });
  const { thread } = say(`Plan the trip ${n}`);
  const asked = (await desk.post(thread, { text: "First:", cards: [WEEKEND] })) as Message;
  for (let i = 0; i < between; i++) say(`Message ${i}`, thread);
  say(`Look at https://github.com/example/trail/pull/${n}`, thread);
  const ref = `agent-${n}`;
  desk.app.store.startWork(thread, { ref, label: "Builder: the map" });
  await request(thread, "Deploy the site");
  await desk.app.references.look();
  return { thread, asked, ref, n };
}

/** Has the server ask for an item again now, which it would do within a minute. */
async function askAgain(thread: string) {
  const { store, references } = desk.app;
  for (const { id } of store.references.ofThread(thread)) {
    const facts = { ...store.references.get(id) } as Parameters<typeof store.references.record>[1];
    const { type, state, title, checks, review, opened_at } = facts;
    store.references.record(id, { type, state, title, checks, review, opened_at }, {}, () => 0);
  }
  await references.look();
}

async function opened(thread: string, viewport: typeof PHONE, path = "") {
  const page = await desk.page({ viewport, clock: true });
  await page.goto(`${desk.url}/chat/${thread}${path}`);
  const control = page.getByRole("button", { name: /^Open items: / });
  await control.waitFor();
  const drawer =
    viewport === PHONE
      ? page.getByRole("dialog", { name: "Open items" })
      : page.getByRole("complementary", { name: "Open items" });
  return { page, control, drawer };
}
/** What each row is. The sheet opens by way of the address, so its rows can be a moment away. */
async function rows(drawer: Locator) {
  const all = drawer.getByRole("listitem").getByRole("button");
  await all.first().waitFor();
  return all.evaluateAll((found) =>
    found.map((row) => row.getAttribute("aria-label")?.split(/[:,]/)[0]),
  );
}
const focused = (page: Page) =>
  page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "");
/** The card of this message that the row led to: marked, in the middle of the view, and focused. */
async function landedOn(page: Page, message: string) {
  const card = page.locator(`#m-${message} > div[id^=c-].outline-ink`);
  await card.waitFor();
  await page.waitForFunction(
    (id) => document.activeElement?.parentElement?.id === `m-${id}`,
    message,
  );
  const box = await card.boundingBox();
  const { height } = page.viewportSize() ?? PHONE;
  expect(box?.y).toBeGreaterThan(40);
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThan(height);
  await page.locator(".outline-ink").waitFor({ state: "detached" });
}

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`on ${name}, a row leads to its card and marks it, also far above`, async () => {
    const { thread, asked } = await busy({ between: 120 });
    // Unread, the page would load back to it by itself.
    desk.app.store.markRead(PERSON, thread, desk.app.store.latestCursor());
    const { page, control, drawer } = await opened(thread, viewport);
    expect(await control.getAttribute("aria-label")).toBe("Open items: 4, 2 things need you");
    expect(await page.locator(`#m-${asked.id}`).count()).toBe(0);
    await control.click();
    expect(await rows(drawer)).toEqual(["Question", "Approval request", "Work", "Pull request"]);
    await drawer.getByRole("button", { name: /^Question: Which weekend/ }).click();
    await landedOn(page, asked.id);
    expect(await drawer.count()).toBe(viewport === PHONE ? 0 : 1);
    expect(new URL(page.url()).search).toBe("");
    // The card is the one to answer on.
    await page.getByRole("button", { name: /The first/ }).click();
    await page.getByRole("button", { name: "Undo" }).waitFor();
  });

  test(`on ${name}, a pull request and an issue show their short names, and only the titles are cut`, async () => {
    const title =
      "Keep the legend off the trail on small phones, in both directions, also at night";
    const names = [
      ["example/trail", "pull", 912, "Pull request", "TRAIL PR#912"],
      ["example/trail", "issues", 946, "Issue", "TRAIL#946"],
      [
        "example/a-repository-nobody-tagged",
        "pull",
        7,
        "Pull request",
        "example/a-repository-nobody-tagged PR#7",
      ],
    ] as const;
    for (const [repo, kind, n] of names) {
      (kind === "pull" ? github.pulls : github.issues).set(`${repo}#${n}`, { title });
    }
    const { thread } = say(
      names.map(([repo, kind, n]) => `https://github.com/${repo}/${kind}/${n}`).join(" "),
    );
    await desk.app.references.look();
    const { control, drawer } = await opened(thread, viewport);
    await control.click();
    for (const [, , , kind, short] of names) {
      const row = drawer.getByRole("button", { name: `${kind}, ${short}: ${title}` });
      const [named, titled] = [row.getByText(short, { exact: true }), row.getByText(title)];
      await titled.waitFor();
      const fits = (element: Locator) =>
        element.evaluate((found) => found.scrollWidth <= found.clientWidth || !found.clientWidth);
      expect([short, await fits(named), await fits(titled)]).toEqual([short, true, false]);
      // All of it is inside its row, and the title has room to say something.
      const [outer, inner, words] = await Promise.all(
        [row, named, titled].map((element) => element.boundingBox()),
      );
      if (!outer || !inner || !words) throw new Error("It is not shown.");
      expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
      expect(words.width).toBeGreaterThanOrEqual(80);
    }
  });

  test(`on ${name}, what is answered, merged or over leaves the open drawer by itself`, async () => {
    const { thread, asked, ref, n } = await busy({ between: 0 });
    const { page, control, drawer } = await opened(thread, viewport);
    await control.click();
    const count = (words: string) =>
      // The sheet keeps what is under it from a screen reader.
      page.locator(`button[aria-label="Open items: ${words}"]`).waitFor();
    await count("4, 2 things need you");
    const [card] = asked.cards;
    if (card?.kind !== "ask") throw new Error("There is no ask.");
    desk.app.store.answerAsk(card.ask.id, PERSON, { chosen: [2] });
    await count("3, 1 thing needs you");
    expect(await rows(drawer)).toEqual(["Approval request", "Work", "Pull request"]);
    github.pulls.set(`example/trail#${n}`, { title: "x", state: "closed", merged: true });
    await askAgain(thread);
    await count("2, 1 thing needs you");
    expect(await rows(drawer)).toEqual(["Approval request", "Work"]);
    desk.app.work.end(ref, "finished", "ready");
    await count("1, 1 thing needs you");
    await desk.post(thread, { text: "One more:", cards: [WEEKEND] });
    await count("2, 2 things need you");
    expect(await rows(drawer)).toEqual(["Question", "Approval request"]);
  });

  test(`on ${name}, an empty drawer says so, and long words fit`, async () => {
    const { thread } = say("Nothing to do here");
    const { page, control, drawer } = await opened(thread, viewport);
    expect(await control.getAttribute("aria-label")).toBe("Open items: none");
    await control.click();
    await drawer.getByText("Nothing is open in this thread.").waitFor();
    await desk.post(thread, { text: "So:", cards: [{ ...WEEKEND, text: "x".repeat(300) }] });
    const row = drawer.getByRole("listitem");
    await row.waitFor();
    expect((await row.boundingBox())?.height).toBeLessThan(50);
    expect(await page.evaluate(() => document.body.scrollWidth - innerWidth)).toBe(0);
    expect(await drawer.evaluate((box) => box.scrollWidth - box.clientWidth)).toBe(0);
  });
}

/** A chat with an ask that was read, and after it so much read and so much not. */
async function unreadAfter(read: number, unread: number, text = "") {
  const { store } = desk.app;
  const { thread, message } = say("How is the walk?");
  const asked = (await desk.post(thread, { text: "First:", cards: [WEEKEND] })) as Message;
  const post = (i: number) =>
    desk.post(thread, { answers: message.id, text: `Part ${i}. ${text}` });
  for (let i = 1; i <= read; i++) await post(i);
  store.markRead(PERSON, thread, store.latestCursor());
  for (let i = read + 1; i <= read + unread; i++) await post(i);
  return { thread, asked };
}
const LONG = "The path goes on along the lake and then up through the trees. ".repeat(9);
const isInView = (page: Page, message: string) =>
  page.locator(`#m-${message} > div[id^=c-]`).evaluate((card) => {
    const list = card.closest("ol")?.parentElement?.getBoundingClientRect();
    const box = card.getBoundingClientRect();
    return Boolean(list && box.top >= list.top && box.bottom <= list.bottom);
  });

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`on ${name}, a row leads away from the line above what is new, and nothing leads back`, async () => {
    const { thread, asked } = await unreadAfter(8, 9, LONG);
    const { page, control, drawer } = await opened(thread, viewport);
    const line = page.getByRole("separator", { name: "9 new messages" });
    await line.waitFor();
    expect(await isInView(page, asked.id)).toBe(false);
    await control.click();
    await drawer.getByRole("button", { name: /^Question/ }).click();
    await landedOn(page, asked.id);
    expect(await isInView(page, asked.id)).toBe(true);
    // What would put the line back in its place: something new, and another size.
    await desk.post(thread, { text: "One more thing." });
    await page.getByText("One more thing.", { exact: true }).waitFor();
    expect(await isInView(page, asked.id)).toBe(true);
    await page.setViewportSize({ ...viewport, height: viewport.height - 60 });
    await page.waitForTimeout(300);
    expect(await isInView(page, asked.id)).toBe(true);
    expect(await line.count()).toBe(1);
  });
}

test("a row leads to its card also while the page still loads back to what is new", async () => {
  const { thread, asked } = await unreadAfter(1, 210);
  const { page, control, drawer } = await opened(thread, DESKTOP);
  // The pages from before come slowly, so the tap is in time.
  await page.route("**/messages?before=*", async (route) => {
    await Bun.sleep(300);
    await route.continue();
  });
  await page.reload();
  await control.click();
  await drawer.getByRole("button", { name: /^Question/ }).click();
  await landedOn(page, asked.id);
  await page.waitForTimeout(500);
  expect(await isInView(page, asked.id)).toBe(true);
});

test("answering on a card takes it out of the drawer beside it and off the count in the list", async () => {
  const { thread } = await busy({ between: 0 });
  const { page, control, drawer } = await opened(thread, DESKTOP);
  const row = page.locator(`main a[href="/chat/${thread}"]`);
  await row.getByRole("img", { name: "2 things need you" }).waitFor();
  const height = (await row.boundingBox())?.height;
  await control.click();
  await page.getByRole("button", { name: /The first/ }).click();
  await sendNow(page);
  await drawer.getByRole("button", { name: /^Question/ }).waitFor({ state: "detached" });
  await row.getByRole("img", { name: "1 thing needs you" }).waitFor();
  const card = page.getByRole("region", { name: "Approval request" });
  await card.getByRole("button", { name: "No", exact: true }).click();
  await sendNow(page);
  await drawer.getByRole("button", { name: /^Approval/ }).waitFor({ state: "detached" });
  await row.getByRole("img", { name: /need/ }).waitFor({ state: "detached" });
  expect((await row.boundingBox())?.height).toBe(height);
  await page.getByRole("button", { name: "Open items: 2", exact: true }).waitFor();
});

test("an answer on its way is on its card and in its row, and what it answered is open no more", async () => {
  const { thread } = await desk.startThread({
    title: "The trip",
    text: "Two things.",
    cards: [WEEKEND, { ...WEEKEND, text: "Which hut?" }],
  });
  const { page, control, drawer } = await opened(thread, DESKTOP);
  await control.click();
  const row = page.locator(`main a[href="/chat/${thread}"]`);
  const needs = (n: string) => row.getByRole("img", { name: n, exact: true });
  await needs("2 things need you").waitFor();
  const first = page.locator("div[id^=c-]", { hasText: "Which weekend?" });
  await first.getByRole("button", { name: /The first/ }).click();
  // While it can be undone nothing was answered.
  await first.getByRole("button", { name: "Undo" }).waitFor();
  expect(await rows(drawer)).toEqual(["Question", "Question"]);
  expect(await needs("2 things need you").count()).toBe(1);
  expect(await row.getByRole("img", { name: /message/ }).count()).toBe(0);

  await sendNow(page);
  await first.getByRole("status").getByText("Sent", { exact: true }).waitFor();
  await needs("1 thing needs you").waitFor();
  await needs("1 message sent").waitFor();
  await drawer.getByRole("button", { name: /Which weekend/ }).waitFor({ state: "detached" });
  expect(await rows(drawer)).toEqual(["Question"]);
});

test("a request leaves the drawer and the count when its time has passed, by the page's clock", async () => {
  const { thread } = say("Ship the map");
  await request(thread, "Deploy the site", new Date(Date.now() + 10 * 60_000).toISOString());
  const page = await desk.page({ viewport: DESKTOP });
  await page.clock.install();
  await page.goto(`${desk.url}/chat/${thread}`);
  await page.getByRole("button", { name: "Open items: 1, 1 thing needs you" }).waitFor();
  const mark = page.locator(`main a[href="/chat/${thread}"]`).getByRole("img", { name: /need/ });
  await mark.waitFor();
  await page.clock.runFor(11 * 60_000);
  await page.getByRole("button", { name: "Open items: none" }).waitFor();
  expect(await mark.count()).toBe(0);
});

test("the sheet holds the focus, and Back, Escape, its control and a tap beside it close it", async () => {
  const { thread } = await busy({ between: 0 });
  const { page, control, drawer } = await opened(thread, PHONE);
  const here = page.url();
  const closings = {
    back: () => page.goBack(),
    escape: () => page.keyboard.press("Escape"),
    control: () => drawer.getByRole("button", { name: "Close open items" }).click(),
    beside: () => page.mouse.click(200, 100),
  };
  for (const [name, close] of Object.entries(closings)) {
    await control.click();
    await drawer.waitFor();
    expect(page.url()).toBe(`${here}?drawer=open`);
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Tab");
      const isOutside = await page.evaluate(
        () =>
          document.activeElement !== document.body && !document.activeElement?.closest("dialog"),
      );
      expect(isOutside).toBe(false);
    }
    await close();
    await drawer.waitFor({ state: "detached" });
    await page.waitForURL(here);
    expect([name, await focused(page)]).toEqual([name, "Open items: 4, 2 things need you"]);
  }
  // None of them left a step behind that opens it again.
  await page.goForward();
  await drawer.waitFor();
  // A reload keeps it open, and there it has the chat to go back to.
  await page.reload();
  await drawer.waitFor();
  await page.keyboard.press("Escape");
  // A closed dialog is gone at once, and the address follows.
  await page.waitForURL(here);
  expect(await drawer.count()).toBe(0);
});

test("an address that opens the sheet can be closed, and stays in the thread", async () => {
  const { thread } = await busy({ between: 0 });
  const { page, drawer } = await opened(thread, PHONE, "?drawer=open");
  await drawer.waitFor();
  await page.keyboard.press("Escape");
  await page.waitForURL(`${desk.url}/chat/${thread}`);
  expect(await drawer.count()).toBe(0);
});

test("beside the conversation it stays, from chat to chat and after a reload, until it is closed", async () => {
  const { thread } = await busy({ between: 0 });
  const other = say("Another chat");
  const { page, control, drawer } = await opened(thread, DESKTOP);
  await page.getByRole("button", { name: /^Open items: 4/ }).click();
  expect(await focused(page)).toBe("Open items");
  // It covers nothing of the conversation, and what is beside it can be used.
  const [side, said] = [
    await drawer.boundingBox(),
    await page.getByRole("list", { name: "Conversation" }).boundingBox(),
  ];
  expect((said?.x ?? 0) + (said?.width ?? 0)).toBeLessThanOrEqual(side?.x ?? 0);
  await page.getByRole("textbox", { name: "Write back" }).fill("Fine");

  await page.locator(`main a[href="/chat/${other.thread}"]`).click();
  await drawer.getByText("Nothing is open in this thread.").waitFor();
  // It was open already, so it takes the focus from nothing.
  expect(await focused(page)).not.toBe("Open items");
  await page.goBack();
  await drawer.getByRole("button", { name: /^Question/ }).waitFor();
  await page.reload();
  await drawer.getByRole("button", { name: /^Question/ }).waitFor();

  await drawer.getByRole("button", { name: "Close open items" }).click();
  await drawer.waitFor({ state: "detached" });
  expect(await focused(page)).toBe("Open items: 4, 2 things need you");
  await control.click();
  await drawer.waitFor();
  await page.keyboard.press("Escape");
  await drawer.waitFor({ state: "detached" });
  expect(page.url()).toBe(`${desk.url}/chat/${thread}`);
  await page.reload();
  await control.waitFor();
  expect(await drawer.count()).toBe(0);
  // With nothing more to close, Escape leaves the chat as before.
  await page.keyboard.press("Escape");
  await page.waitForURL(`${desk.url}/chat/list`);
});

test("the mark on a card fades, and without motion it is there and then gone", async () => {
  const { thread } = await busy({ between: 0 });
  for (const motion of [true, false]) {
    const page = await desk.page({ viewport: DESKTOP, motion });
    await page.goto(`${desk.url}/chat/${thread}`);
    await page.getByRole("button", { name: /^Open items: 4/ }).click();
    await page.getByRole("button", { name: /^Work, / }).click();
    const card = page.locator("div[id^=c-].outline-ink");
    await card.waitFor();
    expect((await card.evaluate((box) => box.getAnimations().length)) > 0).toBe(motion);
    await card.waitFor({ state: "detached" });
  }
});
