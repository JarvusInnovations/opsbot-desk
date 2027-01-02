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
import { DESKTOP, PHONE, type RunningDesk, startDesk } from "./desk.ts";
import { botRepo, dayBody, saveDay, takeDay } from "./pads.ts";

/* Lines of a pad are chosen and sent to the bot, with keys and by touch. */

setDefaultTimeout(60_000);

const repo = botRepo();
let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk({
    repo: repo.dir,
    env: { DESK_BOT_NAME: "Robin", DESK_TIME_ZONE: "Pacific/Auckland" },
  });
});
afterEach(() => desk?.closePages());
afterAll(async () => {
  await desk?.close();
  repo.remove();
});

const BODY = `- Hut trip in May
  - [ ] Ask the warden about the stove
    - He is there on Mondays
  - [x] Book the train
- The ridge path is closed
- `;

let used = 0;
async function opened(body = BODY, viewport = DESKTOP, dark = false) {
  used += 1;
  const day = new Date(Date.UTC(2032, 0, used * 3)).toISOString().slice(0, 10);
  await saveDay(desk, day, body);
  const page = await desk.page({ viewport, dark });
  await page.goto(`${desk.url}/chat/day/${day}`);
  await lineOf(page, 1).waitFor();
  // The front page puts the cursor nowhere by itself.
  if (viewport === DESKTOP) {
    await page
      .getByRole("textbox", { name: /^Line \d+,/ })
      .last()
      .press("Control+End");
  }
  return { day, page, keyboard: page.keyboard };
}
const lineOf = (page: Page, number: number) =>
  page.getByRole("textbox", { name: new RegExp(`^Line ${number},`) });
const boxOf = (page: Page, number: number) =>
  page.getByRole("checkbox", { name: new RegExp(`^Select line ${number},`) });
const sheet = (page: Page) => page.getByRole("dialog", { name: "Send to Robin" });
const bar = (page: Page) => page.getByRole("group", { name: "Selected lines" });
const tags = (page: Page) => page.getByRole("link", { name: "Sent: open the thread" });
const newest = () => {
  const { messages } = desk.app.store.inbox({ since: "2000-01-01T00:00:00.000Z", limit: 200 });
  const last = messages.at(-1);
  if (!last) throw new Error("Nothing was sent.");
  return last;
};
const count = () =>
  desk.app.store.inbox({ since: "2000-01-01T00:00:00.000Z", limit: 200 }).messages.length;
const focused = (page: Page) => page.evaluate(() => document.activeElement?.ariaLabel);
const overflow = (page: Page) =>
  page.evaluate(() =>
    Math.max(
      ...[
        ...document.querySelectorAll("main, dialog, main *:not(.sr-only), dialog *:not(.sr-only)"),
      ]
        .filter((one) => !["visible", "clip", "hidden"].includes(getComputedStyle(one).overflowX))
        .map((one) => one.scrollWidth - one.clientWidth),
      document.documentElement.scrollWidth - innerWidth,
    ),
  );

for (const [name, viewport, dark] of [
  ["a phone", PHONE, false],
  ["a phone in the dark", PHONE, true],
  ["a desktop", DESKTOP, false],
  ["a desktop in the dark", DESKTOP, true],
] as const) {
  test(`on ${name}, lines are chosen and sent with keys alone, and lead there and back`, async () => {
    const { page, keyboard, day } = await opened(BODY, viewport, dark);
    await lineOf(page, 2).focus();
    await keyboard.press("Control+End");
    await keyboard.type("?");
    // The line itself, what comes after what is under it, and the next at the left.
    await keyboard.press("Shift+ArrowDown");
    await boxOf(page, 2).waitFor();
    expect(await focused(page)).toBe(
      "Select line 2, level 2, open todo: Ask the warden about the stove?",
    );
    await keyboard.press("Shift+ArrowDown");
    await keyboard.press("Shift+ArrowDown");
    await keyboard.press("Shift+ArrowUp");
    await keyboard.press("Shift+ArrowDown");
    await bar(page).getByText("3 selected, 4 in all").waitFor();
    expect(await page.getByRole("toolbar", { name: "Line" }).count()).toBe(0);
    // One of them is let go.
    await keyboard.press("ArrowUp");
    await keyboard.press("Space");
    await bar(page).getByText("2 selected, 3 in all").waitFor();
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await keyboard.press("Enter");

    await sheet(page).waitFor();
    const going = sheet(page).getByRole("list", { name: "What is sent" }).getByRole("listitem");
    expect(await going.allTextContents()).toEqual([
      "open todo: Ask the warden about the stove?",
      "He is there on Mondays",
      "The ridge path is closed",
    ]);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await keyboard.press("Enter");
    await sheet(page).waitFor({ state: "detached" });
    await tags(page).nth(1).waitFor();
    expect(await tags(page).count()).toBe(2);

    const { id, thread, title, text, pad } = newest();
    expect(title).toBe("Ask the warden about the stove?");
    expect(text).toBe(
      "- [ ] Ask the warden about the stove?\n  - He is there on Mondays\n- The ridge path is closed",
    );
    expect(pad?.lines.map(({ kind, depth }) => [kind, depth])).toEqual([
      ["open", 1],
      ["bullet", 2],
      ["bullet", 0],
    ]);
    const mark = ` [sent](/chat/${thread})`;
    expect(await dayBody(desk, day)).toBe(
      BODY.replace("the stove", `the stove?${mark}`).replace("is closed", `is closed${mark}`),
    );
    // Nothing is left to save.
    expect(await page.getByRole("group", { name: "Unsaved changes" }).count()).toBe(0);

    await tags(page).first().click();
    await page.waitForURL(new RegExp(`/chat/${thread}$`));
    const message = page.locator(`[id="m-${id}"]`);
    await message.getByRole("checkbox", { name: "Not done" }).waitFor();
    await message.getByText("He is there on Mondays").waitFor();
    await message.getByRole("link", { name: /^From your pad: / }).click();
    await page.waitForURL(new RegExp(`/chat\\?day=${day}$`));
  });
}

describe("on a phone", () => {
  test("the bar above the keyboard sends the line with what is under it", async () => {
    const { page, day } = await opened(BODY, PHONE);
    await lineOf(page, 2).tap();
    await page
      .getByRole("toolbar", { name: "Line" })
      .getByRole("button", { name: "Send to Robin" })
      .tap();
    await sheet(page).waitFor();
    for (const button of await sheet(page).getByRole("button").all()) {
      const { height = 0 } = (await button.boundingBox()) ?? {};
      expect(height).toBeGreaterThanOrEqual(43.9);
    }
    await sheet(page).getByRole("button", { name: "Start a new thread" }).tap();
    await tags(page).waitFor();
    expect(newest().pad?.lines).toHaveLength(2);
    // The keyboard stays down, and the focus is at the way to the chat.
    expect(await focused(page)).toBe("Sent: open the thread");
    expect(await dayBody(desk, day)).toContain("the stove [sent](/chat/");
  });

  test("lines are chosen by a tap, and go into a thread that is picked", async () => {
    await desk.startThread({ title: "Packing list", text: "So far." });
    const { thread } = await desk.startThread({ title: "Hut trip", text: "Booked." });
    const { page } = await opened(BODY, PHONE);
    await lineOf(page, 5).tap();
    await page.getByRole("button", { name: "More for line 5" }).tap();
    await page.getByRole("menuitem", { name: "Select line(s)" }).tap();
    await boxOf(page, 4).tap();
    await bar(page).getByText("2 selected").waitFor();
    // One with a selected one under it. That one goes once.
    await boxOf(page, 1).tap();
    await bar(page).getByText("3 selected, 5 in all").waitFor();
    await boxOf(page, 1).tap();
    await boxOf(page, 4).tap();
    await bar(page).getByText("1 selected").waitFor();
    await bar(page).getByRole("button", { name: "Send to Robin" }).tap();
    await sheet(page).getByRole("searchbox").fill("hut");
    expect(await sheet(page).getByRole("button", { name: "Packing list" }).count()).toBe(0);
    await sheet(page).getByRole("button", { name: "Hut trip", exact: true }).tap();
    await tags(page).waitFor();
    expect(newest()).toMatchObject({ thread, text: "- The ridge path is closed" });
    expect(await tags(page).getAttribute("href")).toBe(`/chat/${thread}`);
    await bar(page).waitFor({ state: "detached" });
  });
});

describe("with keys", () => {
  test("Ctrl+Shift+Enter sends one line, and typing goes on where it was", async () => {
    const { page, keyboard, day } = await opened("- One");
    const before = count();
    await keyboard.press("Control+End");
    await keyboard.type(" more");
    await keyboard.press("Control+Shift+Enter");
    // It is asked first, and Escape sends nothing.
    await sheet(page).waitFor();
    await keyboard.press("Escape");
    await sheet(page).waitFor({ state: "detached" });
    expect(count()).toBe(before);
    expect(await focused(page)).toBe("Line 1, level 1, bullet");
    await keyboard.press("Control+Shift+Enter");
    await keyboard.press("Enter");
    await tags(page).waitFor();
    await sheet(page).waitFor({ state: "detached" });
    await keyboard.type("!");
    expect(await lineOf(page, 1).inputValue()).toBe("One more!");
    // Undo takes back the words, and not that it was sent.
    for (let i = 0; i < 4; i += 1) await keyboard.press("Control+z");
    expect(await lineOf(page, 1).inputValue()).toBe("One");
    expect(await tags(page).count()).toBe(1);
    await keyboard.press("Control+s");
    await page.getByRole("group", { name: "Unsaved changes" }).waitFor({ state: "detached" });
    expect(await dayBody(desk, day)).toBe(`- One [sent](/chat/${newest().thread})`);
    // Sent again, it has two.
    await keyboard.press("Control+Shift+Enter");
    await keyboard.press("Enter");
    await tags(page).nth(1).waitFor();
    expect(newest().text).toBe("- One");
  });

  test("an empty line is not sent, and Shift with an arrow in the words selects letters", async () => {
    const { page, keyboard } = await opened("- One\n- ");
    await lineOf(page, 2).focus();
    await keyboard.press("Control+Shift+Enter");
    await page.getByText("There is nothing in this line to send.").waitFor({ state: "attached" });
    expect(await sheet(page).count()).toBe(0);
    await page.getByRole("button", { name: "More for line 2" }).click();
    expect(await page.getByRole("menuitem", { name: "Send to Robin" }).isDisabled()).toBe(true);
    await keyboard.press("Escape");
    await lineOf(page, 1).focus();
    await keyboard.press("Control+Home");
    await keyboard.press("Shift+ArrowDown");
    expect(await page.evaluate(() => String(getSelection()))).toBe("One");
    await keyboard.press("Shift+ArrowDown");
    await boxOf(page, 1).waitFor();
    // Escape goes back to the words.
    await keyboard.press("Escape");
    expect(await focused(page)).toBe("Line 1, level 1, bullet");
    expect(await bar(page).count()).toBe(0);
  });

  test("a day that another device took sends nothing and says so", async () => {
    const { page, keyboard, day } = await opened("- One");
    const before = count();
    await keyboard.press("Control+Shift+Enter");
    await sheet(page).waitFor();
    takeDay(desk, day);
    await page.getByText(/Safari on iPhone/).waitFor();
    await sheet(page).waitFor({ state: "detached" });
    expect(count()).toBe(before);
    expect(await dayBody(desk, day)).toBe("- One");
    desk.app.pads.locks.release(`day:${day}`, "another-device-000");
  });
});
