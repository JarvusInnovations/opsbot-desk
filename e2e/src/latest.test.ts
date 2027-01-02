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

/* The button to the latest message of a chat. */

setDefaultTimeout(60_000);

let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk();
});
afterEach(() => desk?.closePages());
afterAll(() => desk?.close());

const LONG = "The path goes on along the lake and then up through the trees. ".repeat(5);

const conversation = (page: Page) => page.getByRole("list", { name: "Conversation" });
const button = (page: Page) => page.getByRole("button", { name: /^Jump to latest/ });
const focused = (page: Page) => page.evaluate(() => document.activeElement?.tagName);

/** A chat with an open ask at its start and so many answers after it, the last of them not read. */
async function seed(read: number, unread = 0) {
  const { store } = desk.app;
  const { thread, id: answers } = store.sendFromPerson({
    person: PERSON,
    thread: null,
    text: "How is the walk?",
    files: [],
    sendKey: crypto.randomUUID(),
  }).message;
  const asked = await desk.post(thread, {
    answers,
    text: "One question first.",
    cards: [{ kind: "ask", text: "Which hut?", why: "Both have room." }],
  });
  const post = (i: number) => desk.post(thread, { answers, text: `Part ${i}. ${LONG}` });
  for (let i = 1; i <= read; i++) await post(i);
  store.markRead(PERSON, thread, store.latestCursor());
  for (let i = read + 1; i <= read + unread; i++) await post(i);
  return { thread, answers, asked: asked.id };
}

async function open(page: Page, thread: string, query = "") {
  await page.goto(`${desk.url}/chat/${thread}${query}`);
  await conversation(page).getByRole("listitem").first().waitFor();
}

/** How far the end is below what is in view, and where the conversation is. */
const place = (page: Page) =>
  page.evaluate(async () => {
    for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
    const box = document.querySelector("ol[aria-label=Conversation]")?.parentElement;
    if (!box) throw new Error("No conversation is open.");
    return {
      top: box.scrollTop,
      toEnd: box.scrollHeight - box.scrollTop - box.clientHeight,
      room: box.clientHeight,
      height: box.scrollHeight,
    };
  });

const scrollBy = (page: Page, by: number) =>
  conversation(page).evaluate((list, y) => list.parentElement?.scrollBy(0, y), by);

const press = (page: Page, isPhone: boolean) =>
  isPhone ? button(page).tap() : button(page).click();

describe.each([
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
])("on %s", (_, viewport) => {
  const isPhone = viewport === PHONE;

  test.each(["m", "at", "card"] as const)(
    "a link far back shows the button, and it leads to the latest (%s)",
    async (kind) => {
      // More than one page of messages, so what the link names is on an earlier one.
      const { thread, asked } = await seed(70);
      const card = desk.app.store.message(thread, asked).cards[0]?.id;
      const page = await desk.page({ viewport });
      await open(page, thread, kind === "card" ? `?m=${asked}&c=${card}` : `?${kind}=${asked}`);
      await button(page).waitFor();
      await page.locator(`#m-${asked}`).waitFor();
      const before = await place(page);
      expect(before.toEnd).toBeGreaterThan(before.room);
      expect(await button(page).getAttribute("aria-label")).toBe("Jump to latest");

      // Over the lower right of the conversation, above the box to write in.
      const at = await button(page).boundingBox();
      const write = await page.getByLabel("Write back").locator("..").boundingBox();
      if (!at || !write) throw new Error("Not on the page.");
      expect(at.width).toBe(44);
      expect(at.height).toBe(44);
      expect(at.y + at.height).toBeLessThanOrEqual(write.y);
      expect(at.x + at.width).toBeCloseTo(write.x + write.width, 0);

      const had = await focused(page);
      await press(page, isPhone);
      await button(page).waitFor({ state: "detached" });
      const after = await place(page);
      expect(after.toEnd).toBeLessThan(2);
      expect(after.room).toBe(before.room);
      expect(await focused(page)).toBe(had);
      expect(had).not.toBe("TEXTAREA");
      const last = await conversation(page).getByText("Part 70.").boundingBox();
      expect(last).not.toBeNull();

      // It follows its end again.
      await desk.post(thread, { text: `And then. ${LONG}` });
      await conversation(page).getByText("And then.").waitFor();
      expect((await place(page)).toEnd).toBeLessThan(2);
      expect(await button(page).count()).toBe(0);
    },
  );

  test("what lands while the person is further up is counted and moves nothing", async () => {
    const { thread } = await seed(12);
    const page = await desk.page({ viewport });
    await open(page, thread);
    expect((await place(page)).toEnd).toBeLessThan(2);
    expect(await button(page).count()).toBe(0);
    // Up to a screen it stays away.
    await scrollBy(page, -200);
    await place(page);
    expect(await button(page).count()).toBe(0);
    await scrollBy(page, -(await place(page)).room);
    await button(page).waitFor();
    const { top, room } = await place(page);

    await desk.post(thread, { text: "One more thing." });
    await page.getByRole("button", { name: "Jump to latest, 1 new message" }).waitFor();
    for (let i = 2; i <= 10; i++) await desk.post(thread, { text: `More, ${i}.` });
    await page.getByRole("button", { name: "Jump to latest, 10 new messages" }).waitFor();
    expect(await button(page).innerText()).toBe("9+");
    expect(await place(page)).toMatchObject({ top, room });

    await press(page, isPhone);
    await button(page).waitFor({ state: "detached" });
    expect((await place(page)).toEnd).toBeLessThan(2);
    // They were seen.
    await scrollBy(page, -2 * room);
    await button(page).waitFor();
    expect(await button(page).getAttribute("aria-label")).toBe("Jump to latest");
  });

  test.each(["m", "at"])(
    "with something unread below a link the first tap goes to the line New (%s)",
    async (kind) => {
      const { thread, asked } = await seed(60, 8);
      const page = await desk.page({ viewport });
      await open(page, thread, `?${kind}=${asked}`);
      await page.getByRole("button", { name: "Jump to latest, 8 new messages" }).waitFor();
      await press(page, isPhone);
      await page.getByRole("button", { name: "Jump to latest", exact: true }).waitFor();
      await place(page);
      const line = await page.getByRole("separator", { name: "8 new messages" }).boundingBox();
      const header = await page.locator("section > header").boundingBox();
      if (!line || !header) throw new Error("Not on the page.");
      const below = line.y - header.y - header.height;
      expect(below).toBeGreaterThanOrEqual(12);
      expect(below).toBeLessThanOrEqual(16);
      await press(page, isPhone);
      await button(page).waitFor({ state: "detached" });
      expect((await place(page)).toEnd).toBeLessThan(2);
    },
  );
});

test("it glides to the latest, also when something lands on the way", async () => {
  const { thread, asked } = await seed(70);
  const page = await desk.page({ motion: true });
  await open(page, thread, `?m=${asked}`);
  await button(page).waitFor();
  const start = (await place(page)).top;
  // The end moves while the conversation is on its way there.
  await conversation(page).evaluate((list) => {
    const box = list.parentElement as HTMLElement;
    const tops: number[] = [];
    Object.assign(window, { tops });
    box.addEventListener("scroll", () => {
      tops.push(box.scrollTop);
      if (tops.length === 3) (list.lastElementChild as HTMLElement).style.paddingBottom = "700px";
    });
  });
  await button(page).tap();
  await button(page).waitFor({ state: "detached" });
  expect((await place(page)).toEnd).toBeLessThan(2);
  const tops = await page.evaluate(() => (window as unknown as { tops: number[] }).tops);
  expect(tops.length).toBeGreaterThan(4);
  expect(tops[0]).toBeLessThan(start + 5000);
});

test("by keyboard it is after the messages, and the focus goes along", async () => {
  const { thread, asked } = await seed(20);
  const page = await desk.page({ viewport: DESKTOP });
  await open(page, thread, `?m=${asked}`);
  await button(page).waitFor();
  await page.getByLabel("Write back").locator("..").getByLabel("Attach files").focus();
  await page.keyboard.press("Shift+Tab");
  expect(await button(page).evaluate((node) => node === document.activeElement)).toBe(true);
  await page.keyboard.press("Enter");
  await button(page).waitFor({ state: "detached" });
  expect((await place(page)).toEnd).toBeLessThan(2);
  expect(await page.evaluate(() => document.activeElement?.textContent)).toContain("Part 20.");
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe(
    "Attach files",
  );
});

test("a tap leaves the keyboard of a phone as it is", async () => {
  const { thread, asked } = await seed(20);
  const page = await desk.page();
  await open(page, thread, `?m=${asked}`);
  await button(page).waitFor();
  await page.getByLabel("Write back").tap();
  expect(await focused(page)).toBe("TEXTAREA");
  await button(page).tap();
  await button(page).waitFor({ state: "detached" });
  expect(await focused(page)).toBe("TEXTAREA");
});

test("a render between a scroll and its event does not lead back to the end", async () => {
  const { thread } = await seed(12);
  const page = await desk.page({ viewport: DESKTOP });
  await open(page, thread);
  expect((await place(page)).toEnd).toBeLessThan(2);
  // All in one go, so the browser has not told of the scroll when the page is drawn again, twice.
  const top = await conversation(page).evaluate((list) => {
    const box = list.parentElement as HTMLElement;
    const items = document.querySelector<HTMLElement>('button[aria-label^="Open items"]');
    if (!items) throw new Error("Not on the page.");
    box.scrollBy(0, -2 * box.clientHeight);
    const { scrollTop } = box;
    items.click();
    items.click();
    return scrollTop;
  });
  await button(page).waitFor();
  expect((await place(page)).top).toBe(top);
});
