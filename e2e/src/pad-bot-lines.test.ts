import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Page } from "playwright";
import { DESKTOP, PHONE, type RunningDesk, startDesk } from "./desk.ts";
import { addLines, botRepo, dayBody, saveDay } from "./pads.ts";

/* Lines the bot adds to a day that is open on a page. */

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

let used = 0;
async function opened(body: string, viewport = DESKTOP, dark = false) {
  used += 1;
  const day = new Date(Date.UTC(2034, 0, used * 3)).toISOString().slice(0, 10);
  if (body) await saveDay(desk, day, body);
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
const rowOf = (page: Page, number: number) =>
  page.getByRole("listitem").filter({ has: lineOf(page, number) });
const unsaved = (page: Page) => page.getByRole("group", { name: "Unsaved changes" });

for (const [name, viewport, dark] of [
  ["a phone", PHONE, false],
  ["a phone in the dark", PHONE, true],
  ["a desktop", DESKTOP, false],
  ["a desktop in the dark", DESKTOP, true],
] as const) {
  test(`on ${name}, lines come under what is typed with the save, and typing goes on`, async () => {
    const { page, keyboard, day } = await opened("- Hut trip", viewport, dark);
    await lineOf(page, 1).focus();
    await keyboard.press("Control+End");
    await keyboard.type(" in");
    await page.getByText("Editing here").waitFor();
    expect(await addLines(desk, day, ["The stove is fine"])).toContain(" on ");
    await addLines(desk, day, ["Call the hut"], true);
    await keyboard.type(" May");
    expect(await dayBody(desk, day)).toBe("- Hut trip");
    expect(await lineOf(page, 2).count()).toBe(0);
    await keyboard.press("Control+s");
    await lineOf(page, 3).waitFor();
    await unsaved(page).waitFor({ state: "detached" });
    expect(await dayBody(desk, day)).toBe(
      "- Hut trip in May\n- The stove is fine ^bot\n- [ ] Call the hut ^bot",
    );
    expect(await lineOf(page, 2).inputValue()).toBe("The stove is fine");
    await rowOf(page, 2).getByText("Bot", { exact: true }).waitFor();
    await page.getByRole("textbox", { name: "Line 3, level 1, open todo" }).waitFor();
    // The cursor is where it was, and the next save goes through.
    await keyboard.type("!");
    expect(await lineOf(page, 1).inputValue()).toBe("Hut trip in May!");
    await keyboard.press("Control+s");
    await unsaved(page).waitFor({ state: "detached" });
    expect(await dayBody(desk, day)).toStartWith("- Hut trip in May!\n- The stove is fine ^bot");
    expect(await page.getByRole("button", { name: "Edit here" }).count()).toBe(0);
  });
}

test("they show in a day that is open and idle, and undo leaves them", async () => {
  const { page, keyboard, day } = await opened("");
  expect(await addLines(desk, day, ["The stove is fine"])).toBeNull();
  await rowOf(page, 1).getByText("Bot", { exact: true }).waitFor();
  expect(await unsaved(page).count()).toBe(0);
  // The cursor comes after them.
  await keyboard.press("Enter");
  await keyboard.type("Mine");
  expect(await lineOf(page, 2).inputValue()).toBe("Mine");
  for (let i = 0; i < 4; i += 1) await keyboard.press("Control+z");
  expect(await lineOf(page, 1).inputValue()).toBe("The stove is fine");
  expect(await lineOf(page, 2).count()).toBe(0);
});

test("the person changes one, checks it off, and takes the tag off", async () => {
  const { page, keyboard, day } = await opened("- Hut trip");
  await addLines(desk, day, ["Call the hut"], true);
  await lineOf(page, 2).click();
  await keyboard.press("Control+End");
  await keyboard.type(" today");
  const tag = rowOf(page, 2).getByText("Bot", { exact: true });
  await tag.waitFor();
  await page.getByRole("checkbox", { name: "Done: Call the hut today" }).click();
  await page.getByRole("button", { name: "More for line 2" }).click();
  await page.getByRole("menuitem", { name: "Take off the tag “Bot”" }).click();
  await tag.waitFor({ state: "detached" });
  await page.getByRole("button", { name: "Save now" }).click();
  await unsaved(page).waitFor({ state: "detached" });
  expect(await dayBody(desk, day)).toBe("- Hut trip\n- [x] Call the hut today");
  // A line of the person's has no such thing in its menu.
  await lineOf(page, 1).click();
  await page.getByRole("button", { name: "More for line 1" }).click();
  await page.getByRole("menuitem", { name: "Copy", exact: true }).waitFor();
  expect(await page.getByRole("menuitem", { name: /tag/ }).count()).toBe(0);
});
