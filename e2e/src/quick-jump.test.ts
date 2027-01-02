import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Locator, Page } from "playwright";
import { DESKTOP, PERSON, PHONE, type RunningDesk, startDesk } from "./desk.ts";
import { botRepo, dayBody, saveDay } from "./pads.ts";

/* From anywhere to any chat, day or screen by what it is called. The order is in client/src/lib/jump.test.ts. */

setDefaultTimeout(60_000);

const repo = botRepo();
const DAY = "2027-03-14";
const NOON = new Date(`${DAY}T17:00:00Z`);
/** How long ago it is, as far as the server knows. */
let back = 0;
let desk: RunningDesk;
const chats: Record<string, string> = {};

/** A chat in which something happened so many hours ago. */
function chat(title: string, hours: number, icon: string | null = null): string {
  back = hours;
  const { thread } = desk.app.store.sendFromPerson({
    person: PERSON,
    thread: null,
    text: title,
    files: [],
    sendKey: crypto.randomUUID(),
  });
  desk.app.store.nameThread(thread, "bot", { title, ...(icon ? { icon } : {}) });
  back = 0;
  return thread;
}

beforeAll(async () => {
  desk = await startDesk({
    repo: repo.dir,
    env: {
      DESK_BOT_NAME: "Robin",
      DESK_TIME_ZONE: "America/New_York",
    },
    now: () => new Date(NOON.getTime() - back * 3_600_000),
  });
  chats.attic = chat("The attic, from long ago", 900);
  for (let i = 60; i > 0; i -= 1) {
    chat(`Errand ${i}`, 100 + i);
  }
  chats.relay = chat("Relay, with the hut trip after", 90);
  desk.app.store.archiveThread(chats.relay, "person", { person: PERSON });
  chats.hut = chat("Hut trip in May", 50, "🏕️");
  chats.train = chat("Train for the hut trip", 20, "🚂");
  chats.swapped = chat("A trip to the hut, one day", 2);
  await saveDay(desk, DAY, "- [ ] Ask about the hut trip\n- Bread\n");
});
afterEach(() => desk?.closePages());
afterAll(async () => {
  await desk?.close();
  repo.remove();
});

const KEYS = "Control+k";
const jump = (page: Page) => page.getByRole("dialog", { name: "Quick jump" });
const box = (page: Page) => jump(page).getByRole("combobox", { name: "Jump to" });
const active = (page: Page) => jump(page).locator('[role="option"][aria-selected="true"]');
const group = (page: Page, name: string) => jump(page).getByRole("group", { name, exact: true });
/** Looks anew each time, because the screen can still be on its way. */
async function focused(one: Locator) {
  for (let i = 0; i < 160; i += 1) {
    if (await one.evaluate((el) => el === document.activeElement)) return;
    await Bun.sleep(50);
  }
  throw new Error("It never got the focus.");
}
/** All that is offered, by the words of each row. */
const rows = async (page: Page) =>
  (await jump(page).getByRole("option").allInnerTexts()).map((text) =>
    text.replaceAll(/\s+/gu, " ").trim(),
  );

async function open(viewport: typeof PHONE, path: string, platform?: string) {
  const page = await desk.page({ viewport, zone: "America/New_York" });
  await page.clock.install({ time: NOON });
  if (platform) {
    await page.addInitScript(
      (name) => Object.defineProperty(navigator, "platform", { get: () => name }),
      platform,
    );
  }
  const titles = page.waitForResponse((reply) => reply.url().endsWith("/api/threads/titles"));
  await page.goto(desk.url + path);
  await titles;
  return page;
}

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`on ${name}, it opens from the box of a thread and gives the focus back`, async () => {
    const page = await open(viewport, `/chat/${chats.hut}`);
    const composer = page.getByRole("textbox", { name: /reply|write|message/iu }).last();
    await composer.fill("Half a thought");
    await composer.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(4, 4));
    await page.keyboard.press(KEYS);
    await focused(box(page));
    await page.keyboard.type("hut trip");
    await page.keyboard.press("Escape");
    await jump(page).waitFor({ state: "detached" });
    await focused(composer);
    // Nothing was typed there, and the next letter goes where the cursor was.
    await page.keyboard.type("!");
    expect(await composer.inputValue()).toBe("Half! a thought");
    expect(page.url()).toBe(`${desk.url}/chat/${chats.hut}`);

    // The same keys close it as well.
    await page.keyboard.press(KEYS);
    await focused(box(page));
    await page.keyboard.press(KEYS);
    await jump(page).waitFor({ state: "detached" });
    await focused(composer);
    expect(await composer.inputValue()).toBe("Half! a thought");
  });

  test(`on ${name}, the first row is the most recent chat with the text in its title`, async () => {
    const page = await open(viewport, `/chat/${chats.hut}`);
    await page.keyboard.press(KEYS);
    await focused(box(page));
    await page.keyboard.type("hut trip");
    await group(page, "Open todos").waitFor();
    expect(await rows(page)).toEqual([
      "🚂 Train for the hut trip 20h",
      "🏕️ Hut trip in May 2d",
      "A trip to the hut, one day 2h",
      "Relay, with the hut trip after Archived 3d",
      "Ask about the hut trip Today",
      "Search messages for “hut trip”",
    ]);
    for (const [label, rowsIn] of [
      ["Threads", 2],
      ["Close matches", 1],
      ["Archived", 1],
      ["Open todos", 1],
    ] as const) {
      expect(await group(page, label).getByRole("option").count()).toBe(rowsIn);
    }
    expect(await active(page).innerText()).toContain("Train for the hut trip");
    expect(await active(page).locator("mark").innerText()).toBe("hut trip");
    expect(await box(page).getAttribute("aria-activedescendant")).toBe(
      await active(page).getAttribute("id"),
    );
    expect(await jump(page).getByRole("status").innerText()).toBe("5 results");

    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    expect(await active(page).innerText()).toContain("A trip to the hut");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await page.waitForURL(`${desk.url}/chat/${chats.train}`);
    await jump(page).waitFor({ state: "detached" });
    const composer = page.getByRole("textbox").last();
    if (name === "a desktop") {
      await focused(composer);
    } else {
      // A phone's keyboard stays away.
      await page.getByRole("heading", { name: "Train for the hut trip" }).waitFor();
      expect(await page.evaluate(() => document.activeElement?.matches("textarea, input"))).toBe(
        false,
      );
    }
  });

  test(`on ${name}, it opens from a pad, types nothing there and gives the line back`, async () => {
    const page = await open(viewport, "/chat");
    const line = page.getByRole("textbox").nth(1);
    await line.waitFor();
    await line.click();
    await line.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 2));
    await page.keyboard.press(KEYS);
    await focused(box(page));
    await page.keyboard.type("hut trip");
    expect(await active(page).innerText()).toContain("Train for the hut trip");
    await page.keyboard.press("Escape");
    await focused(line);
    expect(await line.evaluate((el: HTMLTextAreaElement) => [el.value, el.selectionStart])).toEqual(
      ["Bread", 2],
    );
    expect(page.url()).toBe(`${desk.url}/chat`);

    await page.keyboard.press(KEYS);
    await page.keyboard.type("train");
    await page.keyboard.press("Enter");
    await page.waitForURL(`${desk.url}/chat/${chats.train}`);
    expect(await dayBody(desk, DAY)).toBe("- [ ] Ask about the hut trip\n- Bread");
  });

  test(`on ${name}, the keys and Enter go to the thread before, and back again`, async () => {
    const page = await open(viewport, `/chat/${chats.hut}`);
    const at = async (thread: string | undefined, title: string) => {
      await page.waitForURL(`${desk.url}/chat/${thread}`);
      await page.getByRole("heading", { name: title }).waitFor();
      await page.waitForFunction(
        (id) => localStorage.getItem("desk.visited")?.startsWith(`["${id}"`),
        thread,
      );
    };
    await at(chats.hut, "Hut trip in May");
    await page.keyboard.press(KEYS);
    await page.keyboard.type("train for");
    await page.keyboard.press("Enter");
    await at(chats.train, "Train for the hut trip");
    for (const [thread, title] of [
      [chats.hut, "Hut trip in May"],
      [chats.train, "Train for the hut trip"],
    ] as const) {
      await page.keyboard.press(KEYS);
      await group(page, "Recently visited").waitFor();
      expect(await group(page, "Recently visited").getByRole("option").count()).toBe(1);
      await page.keyboard.press("Enter");
      await at(thread, title);
    }
    expect(await page.evaluate(() => localStorage.getItem("desk.visited"))).toBe(
      JSON.stringify([chats.train, chats.hut]),
    );
  });
}

test("a thread that the thread list is too short for is found, and more of a group by its last row", async () => {
  const page = await open(DESKTOP, "/chat/list");
  expect(await page.locator("main").getByText("The attic").count()).toBe(0);
  await page.keyboard.press(KEYS);
  await page.keyboard.type("attic");
  expect(await active(page).innerText()).toContain("The attic, from long ago");
  await box(page).fill("errand");
  const errands = group(page, "Threads").getByRole("option");
  expect(await errands.count()).toBe(6);
  await jump(page).getByRole("option", { name: "20 more" }).waitFor();
  for (let i = 0; i < 5; i += 1) {
    await page.keyboard.press("ArrowDown");
  }
  await page.keyboard.press("Enter");
  expect(await errands.count()).toBe(26);
  expect(await active(page).innerText()).toContain("Errand 6");
  // The row the keys are at is in view, and nothing but the list moved.
  for (let i = 0; i < 15; i += 1) {
    await page.keyboard.press("ArrowDown");
  }
  const row = await active(page).boundingBox();
  const last = await jump(page)
    .getByRole("option", { name: /^Search/ })
    .boundingBox();
  expect((row?.y ?? 0) + (row?.height ?? 0)).toBeLessThanOrEqual((last?.y ?? 0) + 1);
  expect(await page.evaluate(() => [window.scrollY, document.body.scrollTop])).toEqual([0, 0]);
});

test("from the box for a new thread, the box of the thread that was opened gets the focus", async () => {
  const page = await open(DESKTOP, "/chat/list");
  await page.getByRole("textbox", { name: "Start a new thread" }).click();
  await page.keyboard.press(KEYS);
  await page.keyboard.type("hut trip in");
  await page.keyboard.press("Enter");
  const box = page.getByRole("textbox", { name: "Write back" });
  await box.waitFor();
  await focused(box);
  // It stays there.
  await page.waitForTimeout(300);
  await page.keyboard.type("Hello");
  expect(await box.inputValue()).toBe("Hello");
});

test("days and screens are found, and the last row leads to the search", async () => {
  const page = await open(DESKTOP, `/chat/${chats.hut}`);
  await page.keyboard.press(KEYS);
  await page.keyboard.type("yesterday");
  await group(page, "Days").getByText("Yesterday").waitFor();
  expect(await rows(page)).toEqual([
    "Saturday, March 13, 2027 Yesterday",
    "Search messages for “yesterday”",
  ]);
  await page.keyboard.press("Enter");
  await page.waitForURL(`${desk.url}/chat?day=2027-03-13`);
  // Each screen is waited for. One that comes after the keys closes the quick jump again.
  await page.getByRole("heading", { name: "Saturday, March 13, 2027" }).waitFor();
  // The front page is a screen with a name of its own.
  await page.keyboard.press(KEYS);
  await page.keyboard.type("today");
  await group(page, "Screens").getByRole("option", { name: "Today" }).click();
  await page.waitForURL(`${desk.url}/chat`);
  await page.getByRole("heading", { name: "Sunday, March 14, 2027" }).waitFor();
  await page.keyboard.press(KEYS);
  await page.keyboard.type("robin owes");
  await page.keyboard.press("Enter");
  await page.waitForURL(`${desk.url}/chat/owed`);
  await page.getByRole("heading", { name: /^Robin owes/ }).waitFor();
  // The screen below has an Escape of its own, which goes back to the list.
  await page.keyboard.press(KEYS);
  await page.keyboard.press("Escape");
  await jump(page).waitFor({ state: "detached" });
  expect(page.url()).toBe(`${desk.url}/chat/owed`);

  await page.goto(`${desk.url}/chat`);
  await page.getByRole("textbox").first().waitFor();
  await page.keyboard.press(KEYS);
  await page.keyboard.type("marmalade");
  expect(await rows(page)).toEqual(["Search messages for “marmalade”"]);
  await page.keyboard.press("Enter");
  const search = page.getByRole("dialog", { name: "Search" });
  expect(await search.getByRole("searchbox").inputValue()).toBe("marmalade");
  // Over the search it opens as well, and closes alone.
  await page.keyboard.press(KEYS);
  await focused(box(page));
  await page.keyboard.press("Escape");
  await focused(search.getByRole("searchbox"));
});

test("Ctrl and Enter open a new tab, and Tab stays in the window", async () => {
  const page = await open(DESKTOP, `/chat/${chats.hut}`);
  await page.keyboard.press(KEYS);
  await page.keyboard.type("train for");
  const other = page.context().waitForEvent("page");
  await page.keyboard.press("Control+Enter");
  expect(new URL((await other).url() || desk.url).origin).toBe(desk.url);
  await (await other).waitForURL(`${desk.url}/chat/${chats.train}`);
  expect(page.url()).toBe(`${desk.url}/chat/${chats.hut}`);
  await page.bringToFront();
  for (let i = 0; i < 4; i += 1) {
    await page.keyboard.press("Tab");
    expect(
      await page.evaluate(
        () =>
          document.activeElement === document.body ||
          document.activeElement?.closest("dialog") !== null,
      ),
    ).toBe(true);
  }
});

test("on a Mac it is Cmd+K, and Ctrl+K stays the browser's", async () => {
  const page = await open(DESKTOP, `/chat/${chats.hut}`, "MacIntel");
  await page.getByRole("textbox").last().click();
  await page.keyboard.press("Control+k");
  expect(await jump(page).count()).toBe(0);
  await page.keyboard.press("Meta+k");
  await focused(box(page));
});

test("a question that waits is answered first", async () => {
  const thread = chat("Ask me first", 1);
  await desk.post(thread, {
    text: "Which?",
    cards: [{ kind: "ask", text: "Which weekend?", why: "The hut asks." }],
  });
  const page = await open(DESKTOP, `/chat/${thread}`);
  await page.getByRole("button", { name: "More for this thread" }).click();
  await page.getByRole("menuitem", { name: "Archive" }).click();
  await page.getByRole("alertdialog").waitFor();
  await page.keyboard.press(KEYS);
  await page.waitForTimeout(200);
  expect(await jump(page).count()).toBe(0);
});

test("on a phone the lens opens it over the whole screen, and a tap goes there", async () => {
  const page = await open(PHONE, "/chat/list");
  await page.getByRole("button", { name: "Search" }).tap();
  await focused(box(page));
  const sheet = await jump(page).boundingBox();
  expect(sheet).toEqual({ x: 0, y: 0, width: 390, height: 844 });
  // The keyboard takes half of it. What is last is still in view.
  await page.setViewportSize({ width: 390, height: 430 });
  await box(page).fill("hut trip");
  const where = () =>
    jump(page)
      .getByRole("option", { name: /^Search/ })
      .boundingBox();
  // The page hears of the new height a moment later.
  let last = await where();
  for (let i = 0; i < 100 && last && last.y + last.height > 431; i++) {
    await Bun.sleep(20);
    last = await where();
  }
  expect(Math.round((last?.y ?? 0) + (last?.height ?? 0))).toBe(430);
  expect(last?.height).toBeGreaterThanOrEqual(44);
  await jump(page)
    .getByRole("option", { name: /Hut trip in May/ })
    .tap();
  await page.waitForURL(`${desk.url}/chat/${chats.hut}`);
  expect(await jump(page).count()).toBe(0);
});
