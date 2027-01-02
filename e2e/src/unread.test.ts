import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import type { Page } from "playwright";
import { DESKTOP, PERSON, PHONE, type RunningDesk, startDesk } from "./desk.ts";

setDefaultTimeout(60_000);

let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk();
});
afterEach(() => desk?.closePages());
afterAll(() => desk?.close());

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
/** The token `new` of the design, in each theme. */
const RED = { light: "rgb(200, 23, 47)", dark: "rgb(255, 97, 102)" };
const LONG = "The path goes on along the lake and then up through the trees. ".repeat(9);

const conversation = (page: Page) => page.getByRole("list", { name: "Conversation" });
const line = (page: Page) => page.getByRole("separator", { name: /new message/i });

/** A thread with so many answers read and so many not. A read or an unread one can have a picture. */
async function seed(
  read: number,
  unread: number,
  options: { text?: string; pictures?: number[] } = {},
) {
  const { store } = desk.app;
  const { text = LONG, pictures = [] } = options;
  const { thread, id: answers } = store.sendFromPerson({
    person: PERSON,
    thread: null,
    text: "How is the walk?",
    files: [],
    sendKey: crypto.randomUUID(),
  }).message;
  const post = async (i: number) => {
    const files = pictures.includes(i) ? [await desk.file("lake.png", PNG)] : [];
    await desk.post(thread, { answers, text: `Part ${i}. ${text}`, files });
  };
  for (let i = 1; i <= read; i++) await post(i);
  store.markRead(PERSON, thread, store.latestCursor());
  for (let i = read + 1; i <= read + unread; i++) await post(i);
  return thread;
}

async function open(page: Page, thread: string, query = "") {
  await page.goto(`${desk.url}/chat/${thread}${query}`);
  await conversation(page).getByRole("listitem").first().waitFor();
}

/** Where the line and the two ends of the conversation are, once two frames have been drawn. */
const places = (page: Page) =>
  page.evaluate(async () => {
    for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
    const list = document.querySelector("ol[aria-label=Conversation]");
    const box = list?.parentElement;
    const header = document.querySelector("section > header");
    if (!box || !header) throw new Error("No conversation is open.");
    const mark = list.querySelector("[role=separator]")?.getBoundingClientRect();
    return {
      belowHeader: mark ? mark.top - header.getBoundingClientRect().bottom : null,
      toEnd: box.scrollHeight - box.scrollTop - box.clientHeight,
      top: box.scrollTop,
    };
  });

async function expectAtLine(page: Page) {
  const { belowHeader, toEnd } = await places(page);
  expect(belowHeader).toBeGreaterThanOrEqual(12);
  expect(belowHeader).toBeLessThanOrEqual(16);
  expect(toEnd).toBeGreaterThan(100);
}

describe.each([
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
])("on %s", (_, viewport) => {
  test("a thread opens at the line above what is new, and at its end the next time", async () => {
    const thread = await seed(8, 9);
    const page = await desk.page({ viewport });
    await open(page, thread);
    await line(page).waitFor();
    expect(await line(page).getAttribute("aria-label")).toBe("9 new messages");
    expect(await line(page).innerText()).toBe("9 new");
    await expectAtLine(page);
    // Right above the first of them.
    expect(
      await line(page).evaluate((mark) => mark.closest("li")?.nextElementSibling?.textContent),
    ).toContain("Part 9.");

    // Being marked read does not take it away.
    for (let i = 0; i < 50 && desk.app.store.thread(thread, PERSON).unread; i++)
      await Bun.sleep(50);
    expect(desk.app.store.thread(thread, PERSON).unread).toBe(0);
    await expectAtLine(page);

    await page.goto(`${desk.url}/chat/list`);
    await open(page, thread);
    expect(await line(page).count()).toBe(0);
    expect((await places(page)).toEnd).toBeLessThan(2);
  });

  test.each(["light", "dark"] as const)(
    "the line and its words are red in the %s",
    async (theme) => {
      const thread = await seed(8, 3);
      const page = await desk.page({ viewport, dark: theme === "dark" });
      await open(page, thread);
      await line(page).waitFor();
      expect(await line(page).innerText()).toBe("3 new");
      const colors = await line(page).evaluate((mark) => [
        getComputedStyle(mark).color,
        getComputedStyle(mark, "::after").backgroundColor,
      ]);
      expect(colors).toEqual([RED[theme], RED[theme]]);
      if (process.env.DESK_E2E_SHOTS) {
        const path = `${process.env.DESK_E2E_SHOTS}/new-line-${viewport.width}-${theme}.png`;
        await page.screenshot({ path });
      }
    },
  );

  test("what is new and fits on the screen is shown from the end", async () => {
    const thread = await seed(12, 1, { text: "Short." });
    const page = await desk.page({ viewport });
    await open(page, thread);
    await line(page).waitFor();
    expect(await line(page).innerText()).toBe("New");
    const { toEnd, belowHeader } = await places(page);
    expect(toEnd).toBeLessThan(2);
    expect(belowHeader).toBeGreaterThan(16);
    // Whoever is at the end goes on following it.
    await desk.post(thread, { text: LONG.repeat(4) });
    await conversation(page).getByText(LONG.slice(0, 40)).waitFor();
    expect((await places(page)).toEnd).toBeLessThan(2);
  });

  test("pictures that take their height late do not push the line away", async () => {
    // One above the line and one below it.
    const thread = await seed(8, 8, { pictures: [7, 9] });
    const page = await desk.page({ viewport });
    const { promise: loads, resolve: load } = Promise.withResolvers<void>();
    await page.route("**/api/attachments/*", async (route) => {
      await loads;
      await route.continue();
    });
    // The Desk keeps a place for its pictures. Without that, one has no height until it is there.
    // Not every browser makes up for what grows above, so this one may not either.
    await page.addInitScript(() => {
      addEventListener("DOMContentLoaded", () => {
        const style = document.createElement("style");
        style.textContent =
          "li img { aspect-ratio: auto !important; height: auto !important } * { overflow-anchor: none }";
        document.head.append(style);
      });
    });
    await open(page, thread);
    await line(page).waitFor();
    await expectAtLine(page);
    const heights = () =>
      conversation(page)
        .locator("img")
        .evaluateAll((all) => all.map((img) => img.getBoundingClientRect().height));
    const before = await heights();
    load();
    await page.waitForFunction(() =>
      [...document.querySelectorAll<HTMLImageElement>("li img")].every(
        (img) => img.complete && img.naturalWidth > 0,
      ),
    );
    const after = await heights();
    expect(after).toHaveLength(2);
    for (const [i, height] of after.entries())
      expect(height - (before[i] ?? 0)).toBeGreaterThan(100);
    await expectAtLine(page);
  });

  test("whoever has scrolled is never moved", async () => {
    const thread = await seed(8, 9);
    for (const way of ["wheel", "script"] as const) {
      // Read again from the same place, so each way starts at the line.
      const other = way === "wheel" ? thread : await seed(8, 9);
      const page = await desk.page({ viewport });
      await open(page, other);
      await line(page).waitFor();
      await expectAtLine(page);
      const start = (await places(page)).top;
      const box = conversation(page).locator("..");
      if (way === "wheel") {
        await box.hover();
        await page.mouse.wheel(0, -300);
      } else {
        // What a screen reader, a search in the page or a link to a card does.
        await box.evaluate((node) => node.scrollBy(0, -300));
      }
      await page.waitForFunction(
        (from) => (document.querySelector("ol")?.parentElement?.scrollTop ?? from) <= from - 299,
        start,
      );
      const { top } = await places(page);
      // Something below grows, and something new lands.
      await conversation(page).evaluate((list) => {
        (list.lastElementChild as HTMLElement).style.paddingBottom = "400px";
      });
      expect((await places(page)).top).toBe(top);
      await desk.post(other, { text: "One more thing." });
      await conversation(page).getByText("One more thing.").waitFor();
      expect((await places(page)).top).toBe(top);
      expect(await line(page).count()).toBe(1);
    }
  });
});

test("going from one chat to another beside the list starts over each time", async () => {
  const one = await seed(8, 9);
  const two = await seed(8, 7);
  const page = await desk.page({ viewport: DESKTOP });
  await open(page, one);
  await expectAtLine(page);
  await conversation(page).locator("..").hover();
  await page.mouse.wheel(0, -300);
  await page.locator(`a[href="/chat/${two}"]`).click();
  await page.getByRole("separator", { name: "7 new messages" }).waitFor();
  await expectAtLine(page);
  // It is held here too: what grows above it does not move it.
  await conversation(page).evaluate((list) => {
    (list.firstElementChild as HTMLElement).style.paddingBottom = "400px";
  });
  await expectAtLine(page);
});

test("something that lands while the line is at the top moves nothing", async () => {
  const thread = await seed(6, 9);
  const page = await desk.page();
  await open(page, thread);
  await line(page).waitFor();
  const { top } = await places(page);
  await desk.post(thread, { text: "One more thing." });
  await conversation(page).getByText("One more thing.").waitFor();
  expect((await places(page)).top).toBe(top);
  expect(await line(page).innerText()).toBe("9 new");
});

test("the line is found on an earlier page of a very long thread", async () => {
  const thread = await seed(3, 104, { text: "Short." });
  const page = await desk.page();
  await open(page, thread);
  await line(page).waitFor();
  expect(await line(page).innerText()).toBe("104 new");
  await expectAtLine(page);
});

test("the line stays when the thread is read again once live updates connect", async () => {
  const thread = await seed(3, 104, { text: "Short." });
  const page = await desk.page();
  let connect = () => {};
  const connecting = new Promise<void>((resolve) => (connect = resolve));
  await page.route("**/api/live*", async (route) => {
    await connecting;
    await route.continue();
  });
  await open(page, thread);
  await line(page).waitFor();
  // Every change of the conversation is looked at, so not even one frame without it goes by.
  await conversation(page).evaluate((list) => {
    new MutationObserver(() => {
      if (!list.querySelector("[role=separator]")) document.body.dataset.lost = "yes";
    }).observe(list, { childList: true, subtree: true });
  });
  const again = page.waitForResponse((reply) => reply.url().includes(`${thread}/messages?before=`));
  connect();
  await again;
  await Bun.sleep(300);
  expect(await page.evaluate(() => document.body.dataset.lost)).toBeUndefined();
  await expectAtLine(page);
});

test("a thread the person just started follows its end, however soon the answers come", async () => {
  const page = await desk.page();
  // The answers are there before the chat is first read.
  let thread = "";
  await page.route("**/api/threads/*/messages", async (route) => {
    if (!thread) {
      thread = new URL(route.request().url()).pathname.split("/")[3] ?? "";
      for (let i = 1; i <= 6; i++) await desk.post(thread, { text: `Part ${i}. ${LONG}` });
    }
    await route.continue();
  });
  await page.goto(`${desk.url}/chat/list`);
  await page.getByLabel("Start a new thread").fill("How is the walk?");
  await page.getByLabel("Start a new thread").press("Control+Enter");
  await conversation(page).getByText("Part 6.").waitFor();
  expect(await line(page).count()).toBe(0);
  expect((await places(page)).toEnd).toBeLessThan(2);
});

test("a link to one message goes there and not to the line", async () => {
  const thread = await seed(8, 9);
  const { id } = desk.app.store.messages(thread).messages[2] ?? { id: "" };
  const page = await desk.page();
  await open(page, thread, `?m=${id}`);
  await line(page).waitFor({ state: "attached" });
  await places(page);
  const found = await page.locator(`#m-${id}`).boundingBox();
  expect(found?.y).toBeGreaterThan(0);
  expect(found?.y).toBeLessThan(PHONE.height);
  expect((await places(page)).belowHeader).toBeGreaterThan(PHONE.height);
});

/** Hides the page or shows it, as far as the page can tell. A browser without a window never does. */
const turn = (page: Page, state: "hidden" | "visible") =>
  page.evaluate((next) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => next });
    Object.defineProperty(document, "hidden", { configurable: true, get: () => next === "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    if (next === "visible") window.dispatchEvent(new Event("focus"));
  }, state);

const unreadIn = (thread: string) => desk.app.store.thread(thread, PERSON).unread;
async function isRead(thread: string) {
  for (let i = 0; i < 100 && unreadIn(thread); i++) await Bun.sleep(50);
  expect(unreadIn(thread)).toBe(0);
}
const windowTop = (page: Page) =>
  page.evaluate(() => [
    window.scrollY,
    document.documentElement.scrollTop,
    document.body.scrollTop,
  ]);
/** The text of what comes right after the line. */
const afterLine = (page: Page) =>
  line(page).evaluate((mark) => mark.closest("li")?.nextElementSibling?.textContent);

describe.each([
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
])("back at an open thread on %s", (_, viewport) => {
  // A phone stops a hidden page, which then hears of nothing until it is back.
  test.each([
    ["told at once", true],
    ["told nothing while hidden", false],
  ])("what landed meanwhile is below the line, for a page %s", async (_told, live) => {
    const thread = await seed(8, 0);
    const page = await desk.page({ viewport });
    if (!live) await page.route("**/api/live*", (route) => route.abort());
    await open(page, thread);
    expect((await places(page)).toEnd).toBeLessThan(2);

    await turn(page, "hidden");
    await desk.post(thread, { text: `First news. ${LONG.repeat(2)}` });
    await desk.post(thread, { text: `Second news. ${LONG.repeat(3)}` });
    if (live) await conversation(page).getByText("Second news.").waitFor();
    await Bun.sleep(400);
    expect(unreadIn(thread)).toBe(2);
    expect(await line(page).count()).toBe(0);

    await turn(page, "visible");
    await page.getByRole("separator", { name: "2 new messages" }).waitFor();
    expect(await line(page).innerText()).toBe("2 new");
    expect(await afterLine(page)).toContain("First news.");
    await expectAtLine(page);
    expect(await windowTop(page)).toEqual([0, 0, 0]);
    await isRead(thread);
    await expectAtLine(page);
    if (process.env.DESK_E2E_SHOTS && live) {
      await page.screenshot({ path: `${process.env.DESK_E2E_SHOTS}/return-${viewport.width}.png` });
    }

    // Gone and back with nothing new: the line stays, and the person too.
    await turn(page, "hidden");
    await turn(page, "visible");
    await Bun.sleep(300);
    expect(await line(page).count()).toBe(1);
    await expectAtLine(page);
  });

  test("whoever was reading further up stays there", async () => {
    // It opens with a line of its own, which goes away above the reader.
    const thread = await seed(3, 9);
    const page = await desk.page({ viewport });
    // Not every browser makes up for what goes away above.
    await page.addInitScript(() => {
      addEventListener("DOMContentLoaded", () => {
        const style = document.createElement("style");
        style.textContent = "* { overflow-anchor: none }";
        document.head.append(style);
      });
    });
    await open(page, thread);
    await line(page).waitFor();
    await isRead(thread);
    await conversation(page).locator("..").hover();
    await page.mouse.wheel(0, 500);
    await page.waitForFunction(
      () => (document.querySelector("[role=separator]")?.getBoundingClientRect().bottom ?? 0) < 0,
    );
    await Bun.sleep(300);
    const reading = () =>
      conversation(page)
        .getByText("Part 7.")
        .evaluate((part) => part.getBoundingClientRect().top);
    await places(page);
    const before = await reading();

    await turn(page, "hidden");
    await desk.post(thread, { text: `First news. ${LONG}` });
    await desk.post(thread, { text: `Second news. ${LONG}` });
    await conversation(page).getByText("Second news.").waitFor();
    expect(unreadIn(thread)).toBe(2);
    await turn(page, "visible");
    await page.getByRole("separator", { name: "2 new messages" }).waitFor({ state: "attached" });
    expect(await afterLine(page)).toContain("First news.");
    await isRead(thread);
    await places(page);
    expect(Math.abs((await reading()) - before)).toBeLessThan(1.5);
    expect((await places(page)).toEnd).toBeGreaterThan(100);
    expect(await windowTop(page)).toEqual([0, 0, 0]);
  });
});
