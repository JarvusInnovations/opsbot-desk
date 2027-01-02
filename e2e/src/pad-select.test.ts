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
import { botRepo, dayBody, saveDay } from "./pads.ts";

/* Lines of a pad are selected, and copied, moved, indented and deleted, from the menu and the bar. */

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
- New chain`;
const ACTIONS = ["Copy", "Send to Robin", "Move", "Indent", "Unindent", "Delete"];

let used = 0;
async function opened(body = BODY, viewport = DESKTOP, dark = false) {
  used += 1;
  const day = new Date(Date.UTC(2033, 0, used * 3)).toISOString().slice(0, 10);
  await saveDay(desk, day, body);
  const page = await desk.page({ viewport, dark });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto(`${desk.url}/chat/day/${day}`);
  await lineOf(page, 1).waitFor();
  return { day, page, keyboard: page.keyboard };
}
const lineOf = (page: Page, number: number) =>
  page.getByRole("textbox", { name: new RegExp(`^Line ${number},`) });
const boxOf = (page: Page, number: number) =>
  page.getByRole("checkbox", { name: new RegExp(`^Select line ${number},`) });
const bar = (page: Page) => page.getByRole("group", { name: "Selected lines" });
const does = (page: Page, name: string) =>
  bar(page).getByRole("toolbar").getByRole("button", { name, exact: true });
const moveBar = (page: Page) => page.getByRole("group", { name: "Move the selected lines" });
const drop = (page: Page) => page.getByRole("slider", { name: "Where the selected lines go" });
const copied = (page: Page) => page.evaluate(() => navigator.clipboard.readText());
const focused = (page: Page) => page.evaluate(() => document.activeElement?.ariaLabel);
async function until(what: () => Promise<boolean>) {
  for (let i = 0; i < 160; i += 1) {
    if (await what()) return;
    await Bun.sleep(50);
  }
  throw new Error("It did not happen.");
}
const aimedAt = (page: Page, words: string) =>
  until(async () => (await drop(page).getAttribute("aria-valuetext")) === words);
/** Saves what is there, and waits until the record has it. */
async function saves(page: Page, day: string, body: string) {
  await page.getByRole("button", { name: "Save now" }).click();
  await until(async () => (await dayBody(desk, day)) === body);
}
async function fromMenu(page: Page, number: number, item: string) {
  await lineOf(page, number).click();
  await page.getByRole("button", { name: `More for line ${number}` }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const middle = async (page: Page, of: ReturnType<typeof boxOf>) => {
  const { x = 0, y = 0, width = 0, height = 0 } = (await of.boundingBox()) ?? {};
  return { x: x + width / 2, y: y + height / 2, top: y, bottom: y + height };
};

for (const [name, viewport, dark] of [
  ["a phone", PHONE, false],
  ["a phone in the dark", PHONE, true],
  ["a desktop", DESKTOP, false],
  ["a desktop in the dark", DESKTOP, true],
] as const) {
  test(`on ${name}, the menu and the bar have the same things to do`, async () => {
    const { page } = await opened(BODY, viewport, dark);
    await lineOf(page, 2).click();
    await page.getByRole("button", { name: "More for line 2" }).click();
    const menu = page.getByRole("menu", { name: "More for line 2" });
    const items = await menu.getByRole("menuitem").allTextContents();
    expect(items).toEqual([
      "Select line(s)",
      "Copy line",
      "Copy with nested lines",
      ...ACTIONS.slice(1),
    ]);
    expect(await menu.getByRole("separator").count()).toBe(1);
    const box = await menu.boundingBox();
    expect(box?.y).toBeGreaterThanOrEqual(0);
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(viewport.height);
    await menu.getByRole("menuitem", { name: "Select line(s)" }).click();
    await bar(page).getByText("1 selected, 2 in all").waitFor();
    expect(await boxOf(page, 2).isChecked()).toBe(true);
    // What is under it goes along, and is not selected.
    expect(await boxOf(page, 3).isChecked()).toBe(false);
    for (const action of ACTIONS) {
      const { width = 0, height = 0 } = (await does(page, action).boundingBox()) ?? {};
      expect(Math.min(width, height)).toBeGreaterThanOrEqual(43.9);
    }
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    await boxOf(page, 5).click();
    await boxOf(page, 6).click();
    await bar(page).getByText("3 selected, 4 in all").waitFor();
    await boxOf(page, 6).click();
    await bar(page).getByText("2 selected, 3 in all").waitFor();
    // The last line can be brought clear of the bar.
    await boxOf(page, 6).scrollIntoViewIfNeeded();
    const last = await middle(page, boxOf(page, 6));
    expect(last.bottom).toBeLessThanOrEqual((await bar(page).boundingBox())?.y ?? 0);
    await bar(page).getByRole("button", { name: "Done" }).click();
    await bar(page).waitFor({ state: "detached" });
    expect(await lineOf(page, 1).count()).toBe(1);
  });
}

describe("with a selection", () => {
  test("Copy puts a Markdown list on the clipboard, and says so", async () => {
    const { page } = await opened();
    await fromMenu(page, 2, "Copy line");
    await page.getByText("Copied 1 line").last().waitFor();
    expect(await copied(page)).toBe("- [ ] Ask the warden about the stove");
    await fromMenu(page, 2, "Copy with nested lines");
    await page.getByText("Copied 2 lines").last().waitFor();
    expect(await copied(page)).toBe(
      "- [ ] Ask the warden about the stove\n  - He is there on Mondays",
    );
    await fromMenu(page, 4, "Select line(s)");
    await boxOf(page, 5).click();
    await does(page, "Copy").click();
    await bar(page).getByText("Copied 2 lines").waitFor();
    expect(await copied(page)).toBe("  - [x] Book the train\n- The ridge path is closed");
    // It is said for a moment.
    await bar(page).getByText("2 selected").waitFor();
  });

  test("Indent and Unindent keep the lines as they are to each other", async () => {
    const { page, day, keyboard } = await opened();
    await fromMenu(page, 3, "Select line(s)");
    await boxOf(page, 4).click();
    await does(page, "Unindent").click();
    // One of them is at the left now.
    expect(await does(page, "Unindent").isDisabled()).toBe(true);
    await bar(page).getByText("2 selected").waitFor();
    await saves(
      page,
      day,
      BODY.replace("    - He is", "  - He is").replace("  - [x] Book", "- [x] Book"),
    );
    await does(page, "Indent").click();
    await boxOf(page, 4).focus();
    await keyboard.press("Control+z");
    await keyboard.press("Control+z");
    await boxOf(page, 3)
      .and(page.getByRole("checkbox", { name: /level 3/ }))
      .waitFor();
    await saves(page, day, BODY);
  });

  test("Delete asks once for more than a line, and can be undone", async () => {
    const { page, day } = await opened();
    await fromMenu(page, 6, "Delete");
    await page.getByText("Deleted 1 line").last().waitFor();
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await lineOf(page, 6).waitFor();
    await fromMenu(page, 2, "Select line(s)");
    await boxOf(page, 5).click();
    await does(page, "Delete").click();
    const sheet = page.getByRole("alertdialog", { name: "Delete 3 lines?" });
    await sheet.getByText("1 line under what you selected goes too.").waitFor();
    await sheet.getByRole("button", { name: "Keep them" }).click();
    await bar(page).getByText("2 selected, 3 in all").waitFor();
    await does(page, "Delete").click();
    await sheet.getByRole("button", { name: "Delete" }).click();
    await bar(page).waitFor({ state: "detached" });
    expect(await focused(page)).toBe("Line 1, level 1, bullet");
    await saves(page, day, "- Hut trip in May\n  - [x] Book the train\n- New chain");
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await saves(page, day, BODY);
  });

  test("the tag of the bot is taken off all of them", async () => {
    const { page, day } = await opened("- One ^bot\n- Two\n- Three ^bot");
    await fromMenu(page, 1, "Select line(s)");
    await boxOf(page, 3).click();
    await bar(page).getByRole("button", { name: "Take off the tag “Bot”" }).click();
    await saves(page, day, "- One\n- Two\n- Three");
    expect(await bar(page).getByRole("button", { name: /tag/ }).count()).toBe(0);
  });
});

describe("Move", () => {
  test("by keyboard: the line goes from place to place, and nothing moves until Enter", async () => {
    const { page, day, keyboard } = await opened();
    await fromMenu(page, 5, "Select line(s)");
    await boxOf(page, 2).click();
    await does(page, "Move").click();
    expect(await moveBar(page).getByRole("button").allTextContents()).toEqual(["Cancel", "Move"]);
    expect(await focused(page)).toBe("Where the selected lines go");
    await aimedAt(page, "After line 1, level 2");
    await keyboard.press("ArrowDown");
    await aimedAt(page, "After line 4, level 2");
    await keyboard.press("ArrowDown");
    await keyboard.press("ArrowLeft");
    await aimedAt(page, "After line 6, level 1");
    // Back to the selection as it was.
    await keyboard.press("Escape");
    await bar(page).getByText("2 selected, 3 in all").waitFor();
    expect(await page.getByRole("group", { name: "Unsaved changes" }).count()).toBe(0);
    await does(page, "Move").click();
    await keyboard.press("End");
    await keyboard.press("ArrowLeft");
    await keyboard.press("Enter");
    await bar(page).getByText("Moved 3 lines").waitFor();
    const moved = `- Hut trip in May
  - [x] Book the train
- New chain
- [ ] Ask the warden about the stove
  - He is there on Mondays
- The ridge path is closed`;
    await saves(page, day, moved);
    await bar(page).getByRole("button", { name: "Undo" }).click();
    await saves(page, day, BODY);
  });

  test("by mouse: it is dragged as often as one likes, and sideways for the level", async () => {
    const { page, day } = await opened();
    await fromMenu(page, 6, "Move");
    await aimedAt(page, "After line 5, level 1");
    const drag = async (to: { x?: number; y: number }) => {
      const from = await middle(page, drop(page));
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + (to.x ?? 0) / 2, (from.y + to.y) / 2);
      await page.mouse.move(from.x + (to.x ?? 0), to.y);
      await page.mouse.up();
    };
    const second = await middle(page, boxOf(page, 2));
    await drag({ y: second.top + 3 });
    await aimedAt(page, "After line 1, level 2");
    const third = await middle(page, boxOf(page, 3));
    await drag({ y: third.bottom + 2 });
    await aimedAt(page, "After line 3, level 2");
    await drag({ x: 60, y: third.bottom });
    await aimedAt(page, "After line 3, level 4");
    await drag({ x: -30, y: third.bottom });
    await aimedAt(page, "After line 3, level 3");
    await moveBar(page).getByRole("button", { name: "Move" }).click();
    // It began at one line, so the text is there again.
    await lineOf(page, 4).waitFor();
    expect(await bar(page).count()).toBe(0);
    await saves(
      page,
      day,
      BODY.replace("\n- New chain", "").replace("Mondays\n", "Mondays\n    - New chain\n"),
    );
  });

  test("by touch, in a pad longer than the screen: it goes on at the edge", async () => {
    const long = Array.from({ length: 40 }, (_, i) => `- Line of text ${i + 1}`).join("\n");
    const { page, day } = await opened(long, PHONE);
    await fromMenu(page, 2, "Move");
    await aimedAt(page, "After line 1, level 1");
    expect((await drop(page).boundingBox())?.height).toBeGreaterThanOrEqual(43.9);
    const keys = await page.context().newCDPSession(page);
    const touch = (type: string, points: { x: number; y: number }[]) =>
      keys.send("Input.dispatchTouchEvent", { type: type as "touchMove", touchPoints: points });
    const { x, y } = await middle(page, drop(page));
    const edge = ((await moveBar(page).boundingBox())?.y ?? 0) - 6;
    await touch("touchStart", [{ x, y }]);
    await touch("touchMove", [{ x, y: y + 60 }]);
    await touch("touchMove", [{ x, y: edge }]);
    await aimedAt(page, "After line 40, level 1");
    await touch("touchEnd", []);
    // It is in view, clear of the bar.
    const at = await middle(page, drop(page));
    expect(at.y).toBeLessThan((await moveBar(page).boundingBox())?.y ?? 0);
    await moveBar(page).getByRole("button", { name: "Move" }).tap();
    await saves(page, day, `${long.replace("- Line of text 2\n", "")}\n- Line of text 2`);
  });
});
