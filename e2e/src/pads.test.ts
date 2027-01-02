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

/* A day is opened, typed into by keyboard, saved, and edited on one device at a time. */

setDefaultTimeout(60_000);

const repo = botRepo();
let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk({
    env: { DESK_BOT_NAME: "Robin", DESK_PADS_REPO: repo.dir, DESK_TIME_ZONE: "Pacific/Auckland" },
  });
});
afterEach(() => desk?.closePages());
afterAll(async () => {
  await desk?.close();
  repo.remove();
});

const SIZES = [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const;

/** Each test has a day of its own. */
let used = 0;
function newDay(): string {
  used += 1;
  return new Date(Date.UTC(2031, 0, used * 3)).toISOString().slice(0, 10);
}
const at = (day: string, line?: number) =>
  `${desk.url}/chat/day/${day}${line ? `?line=${line}` : ""}`;
const lineOf = (page: Page, number: number) =>
  page.getByRole("textbox", { name: new RegExp(`^Line ${number},`) });
const names = (page: Page) =>
  page
    .getByRole("list", { name: "Outline" })
    .getByRole("textbox")
    .evaluateAll((all) =>
      all.map((one) => `${one.getAttribute("aria-label")}: ${(one as HTMLTextAreaElement).value}`),
    );
const bar = (page: Page) => page.getByRole("group", { name: "Unsaved changes" });
/** Where the cursor is: the number of the line, and the place in it. */
const caret = (page: Page) =>
  page.evaluate(() => {
    const box = document.activeElement as HTMLTextAreaElement;
    const number = /^Line (\d+)/.exec(box.getAttribute("aria-label") ?? "")?.[1];
    return [Number(number), box.selectionStart];
  });
const put = (page: Page, number: number, place: number) =>
  lineOf(page, number).evaluate((box, to) => {
    (box as HTMLTextAreaElement).focus();
    (box as HTMLTextAreaElement).setSelectionRange(to, to);
  }, place);
async function until(what: () => Promise<boolean>) {
  for (let i = 0; i < 160; i += 1) {
    if (await what()) return;
    await Bun.sleep(50);
  }
  throw new Error("It did not happen.");
}
/** How many dots of two pictures are not the same, in percent. */
const differing = (page: Page, one: Buffer, other: Buffer) =>
  page.evaluate(
    async (pictures) => {
      const [a, b] = await Promise.all(
        pictures.map(async (data) => {
          const image = new Image();
          image.src = `data:image/png;base64,${data}`;
          await image.decode();
          const canvas = new OffscreenCanvas(image.width, image.height);
          const context = canvas.getContext("2d");
          if (!context) throw new Error("no canvas");
          context.drawImage(image, 0, 0);
          return context.getImageData(0, 0, image.width, image.height).data;
        }),
      );
      if (!a || !b || a.length !== b.length) return 100;
      let count = 0;
      for (let i = 0; i < a.length; i += 4) {
        if (Math.abs((a[i] ?? 0) - (b[i] ?? 0)) > 40) count += 1;
      }
      return (count * 400) / a.length;
    },
    [one.toString("base64"), other.toString("base64")],
  );
const saved = (day: string, body: string) => until(async () => (await dayBody(desk, day)) === body);
const overflow = (page: Page) =>
  page.evaluate(() =>
    Math.max(
      ...[...document.querySelectorAll("main, main *:not(.sr-only)")]
        .filter((one) => getComputedStyle(one).overflowX !== "visible")
        .map((one) => one.scrollWidth - one.clientWidth),
      document.documentElement.scrollWidth - innerWidth,
    ),
  );

for (const [name, viewport] of SIZES) {
  test(`on ${name}, an outline is typed by keyboard alone, counts down, is saved and is there again`, async () => {
    const day = newDay();
    const page = await desk.page({ viewport });
    await page.clock.install();
    await page.goto(at(day));
    // An empty day is one empty line with the cursor in it.
    await lineOf(page, 1).waitFor();
    expect(await caret(page)).toEqual([1, 0]);
    expect(await bar(page).count()).toBe(0);

    const { keyboard } = page;
    await keyboard.type("Hut trip");
    await keyboard.press("Enter");
    await keyboard.press("Tab");
    await keyboard.type("Ask the warden");
    await keyboard.press("Control+Enter");
    await keyboard.press("Enter");
    await keyboard.type("Book the train");
    await keyboard.press("Control+Enter");
    await keyboard.press("Enter");
    await keyboard.press("Control+Enter");
    await keyboard.press("Control+Enter");
    await keyboard.press("Enter");
    await keyboard.type("Snow line");
    expect(await names(page)).toEqual([
      "Line 1, level 1, bullet: Hut trip",
      "Line 2, level 2, open todo: Ask the warden",
      "Line 3, level 2, done todo: Book the train",
      "Line 4, level 1, bullet: Snow line",
    ]);
    // Up with what is under it, and back.
    await keyboard.press("Alt+ArrowUp");
    expect((await names(page))[0]).toBe("Line 1, level 1, bullet: Snow line");
    expect(await caret(page)).toEqual([1, 9]);
    await keyboard.press("Alt+ArrowDown");

    await page.getByText("Saves in 20 s").waitFor();
    await page.clock.runFor(5000);
    await page.getByText("Saves in 15 s").waitFor();
    await keyboard.type("!");
    await page.getByText("Saves in 20 s").waitFor();
    expect(await dayBody(desk, day)).toBe("");
    await page.clock.runFor(20_500);
    await bar(page).waitFor({ state: "detached" });
    const body = "- Hut trip\n  - [ ] Ask the warden\n  - [x] Book the train\n- Snow line!";
    expect(await dayBody(desk, day)).toBe(body);
    expect(repo.git("log", "-1", "--format=%s %ae", "desk/pads")).toBe(
      `pads: ${day} (4 lines) sam@example.com`,
    );

    await page.reload();
    await lineOf(page, 4).waitFor();
    expect(await names(page)).toHaveLength(4);
    // The same tab after a reload is the same device.
    expect(await page.getByRole("button", { name: "Edit here" }).count()).toBe(0);
    expect(await dayBody(desk, day)).toBe(body);
    expect(await overflow(page)).toBeLessThanOrEqual(0);
  });

  test(`on ${name}, six levels deep nothing scrolls sideways`, async () => {
    const day = newDay();
    const deep = [0, 1, 2, 3, 4, 5, 6].map(
      (depth) =>
        `${"  ".repeat(depth)}- [ ] Level ${depth} with https://example.com/${"a".repeat(60)} ^bot`,
    );
    await saveDay(desk, day, deep.join("\n"));
    const page = await desk.page({ viewport });
    await page.goto(at(day));
    await lineOf(page, 7).click();
    expect(await overflow(page)).toBeLessThanOrEqual(0);
    const { width = 0 } = (await lineOf(page, 7).boundingBox()) ?? {};
    expect(width).toBeGreaterThan(120);
    // The box of a line is as high as its text, so none of it is cut off.
    const cut = await lineOf(page, 7).evaluate((box) => box.scrollHeight - box.clientHeight);
    expect(cut).toBeLessThanOrEqual(0);
  });
}

for (const [name, viewport] of SIZES) {
  test(`on ${name}, a link is drawn where it is in the text, also with words typed behind it`, async () => {
    const A = "https://example.com/trails/ridge";
    const B = "https://example.com/b";
    const day = newDay();
    const lines = [
      `The ridge path is closed until April, see ${A}`,
      `${A} at the start of a line that goes on for more than one row`,
      `Either ${A} or ${B}, and then ${A}`,
    ];
    await saveDay(desk, day, lines.map((line) => `- ${line}`).join("\n"));
    const page = await desk.page({ viewport });
    await page.goto(at(day));
    // A tap on a line does not wrap its text anew.
    const height = async () => (await lineOf(page, 3).boundingBox())?.height;
    await lineOf(page, 1).click();
    const before = await height();
    await lineOf(page, 3).click();
    expect(await height()).toBe(before);
    await lineOf(page, 1).click();
    // End alone goes to the end of the row, and the link begins the next one.
    await page.keyboard.press("Control+End");
    await page.keyboard.type(", and a new tube");
    lines[0] += ", and a new tube";
    // A box that is checked for spelling has lines of its own.
    await page
      .getByRole("list", { name: "Outline" })
      .getByRole("textbox")
      .evaluateAll((all) => {
        for (const one of all) (one as HTMLTextAreaElement).spellcheck = false;
      });
    for (const isFocused of [true, false]) {
      if (!isFocused) await page.keyboard.press("Escape");
      for (const [i, text] of lines.entries()) {
        if (isFocused) await lineOf(page, i + 1).focus();
        expect(await lineOf(page, i + 1).inputValue()).toBe(text);
        const row = page.getByRole("listitem").filter({ has: lineOf(page, i + 1) });
        const copy = row.locator("[data-copy]");
        expect((await copy.textContent())?.replace("\u200B", "")).toBe(text);
        expect(await copy.locator("span").allTextContents()).toEqual(
          text.match(/https:[^ ,]+/g) ?? [],
        );
        // What is typed and the copy that draws the links are the same picture, letter on letter.
        const typed = await row.screenshot();
        await row.evaluate((one) => {
          const box = one.querySelector("textarea");
          const under = one.querySelector<HTMLElement>("[data-copy]");
          if (box) box.style.color = "transparent";
          if (under) under.style.color = "var(--color-ink)";
        });
        const drawn = await row.screenshot();
        await row.evaluate((one) => {
          for (const part of one.querySelectorAll<HTMLElement>("textarea, [data-copy]")) {
            part.style.color = "";
          }
        });
        const hidden = await row.evaluate((one) => {
          const box = one.querySelector("textarea");
          return box && getComputedStyle(box).color;
        });
        expect(hidden).not.toBe("rgba(0, 0, 0, 0)");
        expect(await differing(page, typed, drawn)).toBeLessThan(0.1);
      }
    }
  });
}

test("on a phone the last line and the note under it come clear of the bars", async () => {
  const day = newDay();
  const body = Array.from({ length: 30 }, (_, i) => `- Line of text ${i + 1}`).join("\n");
  await saveDay(desk, day, body);
  const page = await desk.page();
  await page.goto(at(day));
  const last = lineOf(page, 30);
  await last.tap();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" with a few more words, so that it takes a second row on a phone");
  await bar(page).waitFor();
  await page.getByRole("toolbar", { name: "Line" }).waitFor();
  const edge = async (one: ReturnType<typeof bar>, side: "top" | "bottom") =>
    one.evaluate((el, which) => el.getBoundingClientRect()[which], side);
  // The line comes clear by itself, and the note when the person scrolls.
  await until(async () => (await edge(last, "bottom")) <= (await edge(bar(page), "top")));
  const note = page.getByText("Editing here");
  await note.evaluate((one) => {
    const box = one.closest("main")?.firstElementChild;
    if (box) box.scrollTop = box.scrollHeight;
  });
  expect(await edge(note, "bottom")).toBeLessThanOrEqual(await edge(bar(page), "top"));
  expect(await edge(bar(page), "bottom")).toBeLessThanOrEqual(
    await edge(page.getByRole("toolbar", { name: "Line" }), "top"),
  );
  // Far down in a long pad it is still seen that another device took it.
  takeDay(desk, day);
  const notice = page.getByText(/now being edited on Safari on iPhone/);
  await notice.waitFor();
  await until(async () => (await edge(notice, "top")) > 0);
  desk.app.pads.locks.release(`day:${day}`, "another-device-000");
});

test("Save now saves, Discard goes back, and what was discarded can be restored", async () => {
  const day = newDay();
  await saveDay(desk, day, "- One");
  const page = await desk.page({ viewport: DESKTOP });
  await page.goto(at(day));
  await lineOf(page, 1).waitFor();
  await page.keyboard.type(" and more");
  await page.getByRole("button", { name: "Discard" }).click();
  await bar(page).waitFor({ state: "detached" });
  expect(await lineOf(page, 1).inputValue()).toBe("One");
  await page.getByRole("button", { name: "Restore what you discarded" }).click();
  expect(await lineOf(page, 1).inputValue()).toBe("One and more");
  // The focus is in the line again, and not lost with the button.
  await page.keyboard.type("!");
  await page.getByRole("button", { name: "Save now" }).click();
  await saved(day, "- One and more!");
  await bar(page).waitFor({ state: "detached" });
  await page.keyboard.type("?");
  await page.keyboard.press("Control+s");
  await saved(day, "- One and more!?");
});

test("a save that fails keeps the text and says why", async () => {
  const day = newDay();
  const page = await desk.page({ viewport: DESKTOP });
  await page.goto(at(day));
  await lineOf(page, 1).waitFor();
  await page.keyboard.type("One");
  await page.route("**/api/pads/*", (route) =>
    route.request().method() === "PUT" ? route.abort() : route.continue(),
  );
  await page.getByRole("button", { name: "Save now" }).click();
  await page.getByText("Not saved. The Desk did not answer.").waitFor();
  expect(await lineOf(page, 1).inputValue()).toBe("One");
  await page.unroute("**/api/pads/*");
  await page.getByRole("button", { name: "Save now" }).click();
  await saved(day, "- One");
});

test("leaving a day saves it", async () => {
  const day = newDay();
  const page = await desk.page({ viewport: DESKTOP });
  await page.goto(at(day));
  await lineOf(page, 1).waitFor();
  await page.keyboard.type("Jotted");
  await page.getByRole("link", { name: "Next day" }).click();
  await saved(day, "- Jotted");
  await page.getByRole("link", { name: "Previous day" }).click();
  await until(async () => (await names(page))[0]?.endsWith("Jotted") ?? false);
});

test("a second tab can only read, sees each save, and takes over with Edit here", async () => {
  const day = newDay();
  const one = await desk.page({ viewport: DESKTOP });
  await one.goto(at(day));
  await lineOf(one, 1).waitFor();
  await one.keyboard.type("First");
  await one.getByText("Editing here").waitFor();
  const two = await one.context().newPage();
  await two.goto(at(day));
  await two.getByText(/^Editing on .+ on /).waitFor();
  expect(await two.getByRole("textbox").count()).toBe(0);
  await one.getByRole("button", { name: "Save now" }).click();
  const outline = two.getByRole("list", { name: "Outline" });
  await outline.getByText("First").waitFor();
  await one.keyboard.press("Enter");
  await one.keyboard.type("Not saved yet");

  await two.getByRole("button", { name: "Edit here" }).click();
  await lineOf(two, 1).waitFor();
  await two.keyboard.type(" and second");
  await one.getByText(/is now being edited on .+ on .+no longer here/).waitFor();
  expect(await one.getByRole("textbox").count()).toBe(0);
  const kept = one.getByRole("region", { name: "Your unsaved text" });
  expect(await kept.locator("pre").textContent()).toBe("- First\n- Not saved yet");
  // The line that had the focus is gone. What says so has it.
  expect(await one.evaluate(() => document.activeElement?.textContent)).toContain("no longer here");
  await two.getByRole("button", { name: "Save now" }).click();
  await one.getByRole("list", { name: "Outline" }).getByText("First and second").waitFor();
  await saved(day, "- First and second");
  await kept.getByRole("button", { name: /^Remove/ }).click();
  await kept.waitFor({ state: "detached" });
});

test("a copy of a tab is a device of its own", async () => {
  const day = newDay();
  const one = await desk.page({ viewport: DESKTOP });
  await one.goto(at(day));
  await lineOf(one, 1).waitFor();
  const name = await one.evaluate(() => sessionStorage.getItem("desk.tab"));
  await one.keyboard.type("First");
  await one.getByText("Editing here").waitFor();
  const two = await one.context().newPage();
  // As a browser does when a tab is copied.
  await two.addInitScript((kept) => sessionStorage.setItem("desk.tab", kept ?? ""), name);
  await two.goto(at(day));
  await two.getByText(/^Editing on .+ on /).waitFor();
});

test("the days are gone through, and the calendar marks those that have notes", async () => {
  await saveDay(desk, "2032-05-06", "- Something");
  const page = await desk.page({ viewport: DESKTOP });
  await page.goto(at("2032-05-20"));
  await page.getByRole("heading", { name: "Thursday, May 20, 2032" }).waitFor();
  const control = page.getByRole("button", { name: "Calendar" });
  await control.press("Enter");
  const marked = page.getByRole("button", { name: "Thursday, May 6, 2032, has notes" });
  await marked.waitFor();
  expect(await page.locator("[data-notes=true]").count()).toBe(1);
  // A save from elsewhere marks its day while it is open.
  await saveDay(desk, "2032-05-07", "- And this");
  await page.getByRole("button", { name: "Friday, May 7, 2032, has notes" }).waitFor();
  const focused = () => page.evaluate(() => (document.activeElement as HTMLElement).dataset.day);
  await until(async () => (await focused()) === "2032-05-20");
  for (const [key, day] of [
    ["ArrowUp", "2032-05-13"],
    ["PageDown", "2032-06-13"],
    ["PageUp", "2032-05-13"],
    ["ArrowUp", "2032-05-06"],
  ] as const) {
    await page.keyboard.press(key);
    await until(async () => (await focused()) === day);
  }
  await page.keyboard.press("Enter");
  await page.getByRole("heading", { name: "Thursday, May 6, 2032" }).waitFor();
  expect(await lineOf(page, 1).inputValue()).toBe("Something");
  await control.click();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  expect(await control.evaluate((one) => one === document.activeElement)).toBe(true);
});

test("the day screen is beside the chat, and opens at today in the Desk's time zone", async () => {
  // Hours behind the Desk, which is in Auckland.
  const page = await desk.page({ zone: "America/Los_Angeles" });
  await page.goto(desk.url);
  await page.getByLabel("Start a new chat").waitFor();
  await page.getByRole("link", { name: "Day", exact: true }).click();
  const today = new Date().toLocaleDateString("en-US", {
    timeZone: "Pacific/Auckland",
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
  await page.getByRole("heading", { name: today }).waitFor();
  expect(new URL(page.url()).pathname).toBe("/chat/day");
  await page.goto(`${desk.url}/day/2032-02-29`);
  await page.getByRole("heading", { name: "Sunday, February 29, 2032" }).waitFor();
  await page.getByRole("link", { name: "Today" }).click();
  await page.getByRole("heading", { name: today }).waitFor();
});

test("the open todos are listed, lead to their line, and are checked off", async () => {
  await saveDay(desk, "2033-01-10", "- Trip\n  - [ ] Weigh the pack\n  - [ ] Buy rope ^bot");
  await saveDay(desk, "2033-01-12", "- [ ] Call the hut");
  const page = await desk.page();
  await page.goto(at("2033-01-10"));
  await page.getByRole("link", { name: "Open todos" }).click();
  await page.getByRole("heading", { name: "Open todos" }).waitFor();
  const box = (text: string) => page.getByRole("checkbox", { name: `Done: ${text}` });
  await box("Weigh the pack").waitFor();
  const rows = await page
    .getByRole("checkbox")
    .evaluateAll((all) => all.map((one) => one.ariaLabel));
  expect(rows.indexOf("Done: Call the hut")).toBeLessThan(rows.indexOf("Done: Weigh the pack"));

  await box("Buy rope").click();
  await box("Buy rope").waitFor({ state: "detached" });
  expect(await dayBody(desk, "2033-01-10")).toBe(
    "- Trip\n  - [ ] Weigh the pack\n  - [x] Buy rope ^bot",
  );
  takeDay(desk, "2033-01-10");
  await box("Weigh the pack").click();
  await page.getByText(/being edited on Safari on iPhone. Nothing was changed/).waitFor();
  desk.app.pads.locks.release("day:2033-01-10", "another-device-000");

  await page.getByRole("link", { name: "Weigh the pack" }).click();
  await page.waitForURL(/\/chat\/day\/2033-01-10\?line=2$/);
  await page.locator("li.outline-ink", { hasText: "Weigh the pack" }).waitFor();
  await page.goBack();
  await box("Weigh the pack").waitFor();
});

test("search finds a line of a pad, after the messages, and leads to it", async () => {
  await saveDay(desk, "2033-02-03", "- One\n- The cornice above the couloir");
  await desk.startThread({ title: "Routes", text: "Mind the cornice." });
  const page = await desk.page({ viewport: DESKTOP });
  await page.goto(`${desk.url}/chat?find=cornice`);
  const hits = page.getByRole("dialog").getByRole("listitem");
  await hits.nth(1).waitFor();
  expect(await hits.nth(0).textContent()).toContain("Routes");
  expect(await hits.nth(1).textContent()).toMatch(/Feb 3, 2033.*Pad.*cornice/);
  await hits.nth(1).getByRole("link").click();
  await page.locator("li.outline-ink", { hasText: "The cornice" }).waitFor();
  expect((await caret(page))[0]).toBe(2);
});

describe("the keys that need a browser", () => {
  async function opened(body: string, viewport: typeof PHONE = DESKTOP) {
    const day = newDay();
    if (body) await saveDay(desk, day, body);
    const page = await desk.page({ viewport });
    await page.goto(at(day));
    await lineOf(page, 1).waitFor();
    return { day, page, keyboard: page.keyboard };
  }

  test("Up and Down keep the column, over short lines and rows of a long one", async () => {
    const long = "word ".repeat(40).trim();
    const { page, keyboard } = await opened(
      `- A line of some length\n- a\n- ${long}\n- Last of all`,
    );
    await put(page, 1, 8);
    await keyboard.press("ArrowDown");
    expect(await caret(page)).toEqual([2, 1]);
    await keyboard.press("ArrowDown");
    const [line, place = 0] = await caret(page);
    expect(line).toBe(3);
    expect(Math.abs(place - 8)).toBeLessThanOrEqual(3);
    // Its next row, and not yet the next line.
    await keyboard.press("ArrowDown");
    const [still, further = 0] = await caret(page);
    expect(still).toBe(3);
    expect(further).toBeGreaterThan(40);
    for (let i = 0; i < 3 && (await caret(page))[0] === 3; i += 1) {
      await keyboard.press("ArrowDown");
    }
    expect((await caret(page))[0]).toBe(4);
    await keyboard.press("ArrowUp");
    expect((await caret(page))[0]).toBe(3);
    expect((await caret(page))[1]).toBeGreaterThan(further - 1);
    // Left at the start of a line is the end of the one above.
    await keyboard.press("Home");
    await put(page, 2, 0);
    await keyboard.press("ArrowLeft");
    expect(await caret(page)).toEqual([1, 21]);
    await keyboard.press("ArrowRight");
    expect(await caret(page)).toEqual([2, 0]);
  });

  test("Ctrl+Z takes back letters and lines, and Ctrl+Shift+Z puts them there again", async () => {
    const { page, keyboard } = await opened("- One");
    await keyboard.type("!");
    await keyboard.press("Enter");
    await keyboard.press("Tab");
    await keyboard.type("Two");
    await keyboard.press("Control+z");
    await keyboard.press("Control+z");
    await keyboard.press("Control+z");
    expect(await names(page)).toEqual(["Line 1, level 1, bullet: One!"]);
    await keyboard.press("Control+z");
    expect(await bar(page).count()).toBe(0);
    for (let i = 0; i < 4; i += 1) await keyboard.press("Control+Shift+z");
    expect((await names(page))[1]).toBe("Line 2, level 2, bullet: Two");
    expect(await caret(page)).toEqual([2, 3]);
  });

  test("a pasted list becomes lines, and a word is pasted into its line", async () => {
    const { page } = await opened("- Bring ");
    const paste = (text: string) =>
      page.evaluate((words) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData("text/plain", words);
        const event = new ClipboardEvent("paste", {
          clipboardData,
          bubbles: true,
          cancelable: true,
        });
        return document.activeElement?.dispatchEvent(event);
      }, text);
    expect(await paste("rope")).toBe(true);
    expect(await paste("rope\n  * [ ] long\n  * short\n")).toBe(false);
    expect(await names(page)).toEqual([
      "Line 1, level 1, bullet: Bring rope",
      "Line 2, level 2, open todo: long",
      "Line 3, level 2, bullet: short",
    ]);
  });

  test("a link opens apart with Ctrl and a click, or by its control", async () => {
    const { page } = await opened("- https://example.com/trail");
    await page
      .context()
      .route("https://example.com/**", (route) => route.fulfill({ body: "Trail" }));
    const first = page.waitForEvent("popup");
    await lineOf(page, 1).click({ modifiers: ["Control"], position: { x: 30, y: 12 } });
    expect((await first).url()).toContain("example.com/trail");
    const second = page.waitForEvent("popup");
    await page.getByRole("link", { name: "Open example.com in a new tab" }).click();
    expect((await second).url()).toContain("example.com/trail");
  });

  test("Escape is the way out for the keyboard, and the line can be copied from its menu", async () => {
    const { page, keyboard } = await opened("- One ^bot");
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.getByRole("button", { name: "More for line 1" }).click();
    await page.getByRole("menuitem", { name: "Copy line" }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("One");
    await lineOf(page, 1).click();
    await keyboard.press("Escape");
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("H1");
    await keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.ariaLabel)).toBe("Previous day");
  });

  test("words that a keyboard composes arrive whole, and its line break is Enter", async () => {
    const { page, day } = await opened("");
    const keys = await page.context().newCDPSession(page);
    for (const text of ["に", "にほ", "にほん"]) {
      await keys.send("Input.imeSetComposition", { text, selectionStart: 3, selectionEnd: 3 });
    }
    await keys.send("Input.insertText", { text: "日本" });
    // No key comes with this, as from many keyboards of phones.
    await page.evaluate(() => document.execCommand("insertLineBreak"));
    await page.keyboard.insertText("[ ] Two");
    expect(await names(page)).toEqual([
      "Line 1, level 1, bullet: 日本",
      "Line 2, level 1, open todo: Two",
    ]);
    await page.keyboard.press("Control+s");
    await saved(day, "- 日本\n- [ ] Two");
  });

  test("on a phone the bar above the keyboard moves a line and changes what it is", async () => {
    const { page } = await opened("- One\n- Two", PHONE);
    await lineOf(page, 2).tap();
    const tools = page.getByRole("toolbar", { name: "Line" });
    for (const button of await tools.getByRole("button").all()) {
      const { width = 0, height = 0 } = (await button.boundingBox()) ?? {};
      expect(Math.min(width, height)).toBeGreaterThanOrEqual(43.9);
    }
    await tools.getByRole("button", { name: "Indent" }).tap();
    await tools.getByRole("button", { name: "Bullet, todo or done" }).tap();
    expect((await names(page))[1]).toBe("Line 2, level 2, open todo: Two");
    // The keyboard stays: the line still has the focus.
    expect((await caret(page))[0]).toBe(2);
    await tools.getByRole("button", { name: "Outdent" }).tap();
    expect((await names(page))[1]).toBe("Line 2, level 1, open todo: Two");
    await tools.getByRole("button", { name: "Done typing" }).tap();
    await tools.waitFor({ state: "detached" });
    // A tap on a box needs no keyboard.
    await page.getByRole("checkbox", { name: "Done: Two" }).tap();
    expect((await names(page))[1]).toBe("Line 2, level 1, done todo: Two");
    expect(await tools.count()).toBe(0);
  });
});

test("without pads there is no way to the day screen", async () => {
  const plain = await startDesk();
  try {
    const page = await plain.page();
    await page.goto(`${plain.url}/chat/day`);
    await page.getByLabel("Start a new chat").waitFor();
    expect(new URL(page.url()).pathname).toBe("/chat");
    expect(await page.getByRole("link", { name: "Day", exact: true }).count()).toBe(0);
  } finally {
    await plain.close();
  }
});
