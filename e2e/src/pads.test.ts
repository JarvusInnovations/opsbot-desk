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
    repo: repo.dir,
    env: { DESK_BOT_NAME: "Robin", DESK_TIME_ZONE: "Pacific/Auckland" },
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
  `${desk.url}/chat?day=${day}${line ? `&line=${line}` : ""}`;
const lineOf = (page: Page, number: number) =>
  page.getByRole("textbox", { name: new RegExp(`^Line ${number},`) });
/** Puts the cursor at the end of the pad once it is there, as a tap does. The page does not do it. */
async function begin(page: Page) {
  const last = page.getByRole("list", { name: "Outline" }).getByRole("textbox").last();
  await last.waitFor();
  await last.evaluate((box) => {
    const { length } = (box as HTMLTextAreaElement).value;
    (box as HTMLTextAreaElement).focus();
    (box as HTMLTextAreaElement).setSelectionRange(length, length);
  });
}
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
    // An empty day is one empty line. The cursor is not in it until it is put there.
    await lineOf(page, 1).waitFor();
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("H1");
    await begin(page);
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
    await desk.app.records.sync();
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

test("on a phone the last line comes clear of the bars, and so does what says who took the day", async () => {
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
  // The line comes clear by itself.
  await until(async () => (await edge(last, "bottom")) <= (await edge(bar(page), "top")));
  expect(await edge(bar(page), "bottom")).toBeLessThanOrEqual(
    await edge(page.getByRole("toolbar", { name: "Line" }), "top"),
  );
  // Far down in a long pad it is still seen that another device took it.
  takeDay(desk, day);
  const notice = page.getByText(/now being edited on Safari on iPhone/);
  await notice.waitFor();
  const nav = page.getByRole("navigation", { name: "Screens" });
  await until(async () => (await edge(notice, "bottom")) <= (await edge(nav, "top")));
  expect(await edge(notice, "top")).toBeGreaterThan(0);
  desk.app.pads.locks.release(`day:${day}`, "another-device-000");
});

test("Save now saves, Discard goes back, and what was discarded can be restored", async () => {
  const day = newDay();
  await saveDay(desk, day, "- One");
  const page = await desk.page({ viewport: DESKTOP });
  await page.goto(at(day));
  await begin(page);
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
  await begin(page);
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
  await begin(page);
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
  await begin(one);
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
  await begin(two);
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
  await begin(one);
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

test("the app opens at today in the Desk's time zone, and the old addresses of a day lead there", async () => {
  // Hours behind the Desk, which is in Auckland.
  const page = await desk.page({ zone: "America/Los_Angeles" });
  await page.goto(`${desk.url}/chat/list`);
  await page.getByLabel("Start a new thread").waitFor();
  await page.goto(desk.url);
  const today = new Date().toLocaleDateString("en-US", {
    timeZone: "Pacific/Auckland",
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
  await page.getByRole("heading", { name: today }).waitFor();
  expect(page.url()).toBe(`${desk.url}/chat`);
  for (const old of ["/day/2032-02-29", "/chat/day/2032-02-29"]) {
    await page.goto(`${desk.url}${old}?line=1`);
    await page.getByRole("heading", { name: "Sunday, February 29, 2032" }).waitFor();
    expect(page.url()).toBe(`${desk.url}/chat?day=2032-02-29&line=1`);
    await page.locator("main header").getByRole("link", { name: "Today" }).click();
    await page.getByRole("heading", { name: today }).waitFor();
    expect(page.url()).toBe(`${desk.url}/chat`);
  }
  for (const old of ["/day", "/chat/day", "/chat/day/2032-02-31", "/chat?day=nothing"]) {
    await page.goto(`${desk.url}${old}`);
    await page.getByRole("heading", { name: today }).waitFor();
    expect(page.url()).toBe(`${desk.url}/chat`);
  }
});

for (const [name, viewport] of [
  ...SIZES,
  ["a narrow phone", { width: 320, height: 640 }],
  ["a window as wide as the page and a little more", { width: 762, height: 700 }],
] as const) {
  test(`on ${name}, the header holds still whatever the day is and however it stands`, async () => {
    const page = await desk.page({ viewport });
    await page.clock.install({ time: new Date("2027-01-02T12:02:00+13:00") });
    const day = newDay();
    const long = newDay();
    await saveDay(desk, day, "- One\n- Two");
    await saveDay(desk, long, Array.from({ length: 60 }, (_, i) => `- Line ${i + 1}`).join("\n"));
    const header = page.locator("main header");
    const outline = page.getByRole("list", { name: "Outline" });
    /** Where each control is, the line the date has, and where the outline begins, at one moment. */
    const boxes = () =>
      page.evaluate(() => {
        const boxOf = (one?: Element | null) => {
          const { x, y, width, height } = one?.getBoundingClientRect() ?? new DOMRect();
          return { x, y, width, height };
        };
        const top = document.querySelector("main header");
        // From its own top: on a phone what is above it is another thing on another day.
        const from = boxOf(top).y;
        const inTop = (one?: Element | null) => {
          const box = boxOf(one);
          return { ...box, y: box.y - from };
        };
        const { x, y, height } = inTop(top?.querySelector("h2"));
        return {
          names: [...(top?.querySelectorAll(":is(a, button):not([popover] *)") ?? [])].map(
            (one) => one.ariaLabel ?? one.textContent,
          ),
          controls: [...(top?.querySelectorAll(":is(a, button):not([popover] *)") ?? [])].map(
            inTop,
          ),
          heading: { x, y, height },
          end: top?.getBoundingClientRect().right,
          outline: inTop(document.querySelector("main ul[aria-label=Outline]")).y,
        };
      });
    const open = async (to: string) => {
      await page.goto(at(to));
      await outline.waitFor();
    };
    await open("2026-09-30");
    await page.getByRole("heading", { name: "Wednesday, September 30, 2026" }).waitFor();
    const first = await boxes();
    expect(first.names).toEqual(["Previous day", "Next day", "Today", "Calendar", "Open todos"]);
    // In one row, in view, and as large as a tap needs.
    for (const box of first.controls) {
      expect(box.y).toBe(first.controls[0]?.y as number);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(43.9);
    }
    // The open todos are at the end of the row, and the ways to other days together at its beginning.
    const gaps = first.controls.slice(1).map(({ x }, i) => {
      const before = first.controls[i];
      return x - (before ? before.x + before.width : 0);
    });
    const last = first.controls[4];
    expect((last?.x ?? 0) + (last?.width ?? 0)).toBeCloseTo(first.end ?? 0, 0);
    expect(Math.max(...gaps.slice(0, 3))).toBeLessThanOrEqual(6.1);
    expect(gaps[3]).toBeGreaterThanOrEqual(12);
    const stays = async (isOutlineToo = true) => {
      const now = await boxes();
      expect(isOutlineToo ? now : { ...now, outline: first.outline }).toEqual(first);
      expect(await overflow(page)).toBeLessThanOrEqual(0);
    };
    await stays();
    for (const other of ["2026-05-01", "2026-12-30", "2027-01-01", "2027-01-02"]) {
      await open(other);
      await stays();
    }
    await header.locator("p", { hasText: "Today" }).waitFor();
    for (const [control, date] of [
      ["Previous day", "Friday, January 1, 2027"],
      ["Previous day", "Thursday, December 31, 2026"],
      ["Next day", "Friday, January 1, 2027"],
      ["Next day", "Saturday, January 2, 2027"],
      ["Next day", "Sunday, January 3, 2027"],
    ] as const) {
      await page.getByRole("link", { name: control }).click();
      await page.getByRole("heading", { name: date }).waitFor();
      // Also while the day is not there yet.
      await stays(false);
      await outline.waitFor();
      await stays();
    }
    await page.goto(at(long, 1));
    await lineOf(page, 60).waitFor();
    await stays();

    // And through every state of one day.
    await open(day);
    await stays();
    await lineOf(page, 2).click();
    await page.keyboard.press("End");
    await page.keyboard.type(" and more");
    await bar(page).waitFor();
    await header.getByText("Editing here").waitFor();
    await stays();
    let letGo = () => {};
    const isHeld = new Promise<void>((done) => {
      letGo = done;
    });
    await page.route("**/api/pads/*", async (route) => {
      if (route.request().method() === "PUT") await isHeld;
      await route.continue();
    });
    await page.getByRole("button", { name: "Save now" }).click();
    await page.getByText("Saving", { exact: true }).waitFor();
    await stays();
    letGo();
    await bar(page).waitFor({ state: "detached" });
    await stays();
    await page.unroute("**/api/pads/*");
    await page.keyboard.type("!");
    await page.getByRole("button", { name: "Discard" }).click();
    // What was discarded is shown above the outline, and under the header.
    await page.getByRole("button", { name: "Restore what you discarded" }).waitFor();
    await stays(false);
    await page.keyboard.type("?");
    await bar(page).waitFor();
    takeDay(desk, day);
    await page.getByText(/now being edited on Safari on iPhone/).waitFor();
    await header.getByText("Read only").waitFor();
    await stays(false);
    const remove = page.getByRole("button", { name: /^Remove/ });
    while ((await remove.count()) > 0) await remove.first().click();
    await stays();
    await page.reload();
    await page.getByText("Editing on Safari on iPhone").waitFor();
    await stays();
    desk.app.pads.locks.release(`day:${day}`, "another-device-000");
    await page.getByText("Editing on Safari on iPhone").waitFor({ state: "detached" });
    await stays();
    await page.context().setOffline(true);
    await until(async () => {
      await page.clock.runFor(5000);
      return (await page.getByText("Reconnecting").count()) > 0;
    });
    await stays();
  });
}

test("a page left open past midnight says so, and Today leads to the day it is by then", async () => {
  const page = await desk.page({ viewport: DESKTOP, zone: "America/Los_Angeles" });
  // Ten seconds before midnight in Auckland.
  await page.clock.install({ time: new Date("2034-03-14T23:59:50+13:00") });
  await page.goto(`${desk.url}/chat`);
  const header = page.locator("main header");
  const heading = (name: string) => page.getByRole("heading", { name });
  await heading("Tuesday, March 14, 2034").waitFor();
  await header.locator("p", { hasText: "Today" }).waitFor();
  await begin(page);
  await page.keyboard.type("Late");
  await page.clock.runFor(15_000);
  // It is still the page that was typed in, and no longer called today.
  await header.locator("p", { hasText: "Yesterday" }).waitFor();
  await heading("Tuesday, March 14, 2034").waitFor();
  expect(await lineOf(page, 1).inputValue()).toBe("Late");
  const today = header.getByRole("link", { name: "Today", exact: true });
  await today.click();
  await heading("Wednesday, March 15, 2034").waitFor();
  await header.locator("p", { hasText: "Today" }).waitFor();
  await saved("2034-03-14", "- Late");

  // The clock of a page that slept is right at the press, before any timer of it ran.
  await page.clock.setFixedTime(new Date("2034-03-17T08:00:00+13:00"));
  await today.click();
  await heading("Friday, March 17, 2034").waitFor();
  await header.locator("p", { hasText: "Today" }).waitFor();
});

test("Today on today goes to the top of the pad and changes nothing", async () => {
  const page = await desk.page({ viewport: { width: 1440, height: 500 } });
  await page.clock.install({ time: new Date("2034-05-10T12:00:00+12:00") });
  await saveDay(desk, "2034-05-10", Array.from({ length: 40 }, (_, i) => `- ${i + 1}`).join("\n"));
  for (const path of ["/chat?", "/chat?day=2034-05-10&"]) {
    await page.goto(`${desk.url}${path}line=12`);
    await lineOf(page, 40).waitFor();
    const scrolled = () =>
      page.evaluate(
        () => document.querySelector("main header")?.closest(".overflow-y-auto")?.scrollTop ?? 0,
      );
    await until(async () => (await scrolled()) > 0);
    const before = page.url();
    const top = page.locator("main header").getByRole("link", { name: "Today", exact: true });
    await top.press("Enter");
    // All but the margin above it.
    await until(async () => (await scrolled()) <= 20);
    expect(page.url()).toBe(before);
  }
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
  await page.waitForURL(/\/chat\?day=2033-01-10&line=2$/);
  await page.locator("li.outline-ink", { hasText: "Weigh the pack" }).waitFor();
  await page.goBack();
  await box("Weigh the pack").waitFor();
});

test("search finds a line of a pad, after the messages, and leads to it", async () => {
  await saveDay(desk, "2033-02-03", "- One\n- The cornice above the couloir");
  await desk.startThread({ title: "Routes", text: "Mind the cornice." });
  const page = await desk.page({ viewport: DESKTOP });
  await page.goto(`${desk.url}/chat/list?find=cornice`);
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
    await begin(page);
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

  test("an empty todo is a bullet once it goes in or out, and each is one step to undo", async () => {
    const { page, keyboard } = await opened("- One\n- [x] Two");
    await put(page, 2, 3);
    await keyboard.press("Enter");
    const open = "Line 3, level 1, open todo: ";
    expect((await names(page))[2]).toBe(open);
    const list = page.getByRole("list", { name: "Outline" });
    for (const [key, became] of [
      ["Tab", "Line 3, level 2, bullet: "],
      ["Enter", "Line 3, level 1, bullet: "],
    ] as const) {
      await keyboard.press(key);
      expect((await names(page))[2]).toBe(became);
      await keyboard.press("Control+z");
      expect((await names(page))[2]).toBe(open);
    }
    await keyboard.press("Tab");
    await keyboard.press("Control+Enter");
    await keyboard.press("Shift+Tab");
    expect((await names(page))[2]).toBe("Line 3, level 1, bullet: ");
    await page.getByText("Level 1, bullet").waitFor({ state: "attached" });
    await keyboard.press("Control+z");
    expect((await names(page))[2]).toBe("Line 3, level 2, open todo: ");
    await keyboard.press("Backspace");
    expect((await names(page))[2]).toBe("Line 3, level 1, bullet: ");
    expect(await list.getByRole("textbox").count()).toBe(3);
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
    await page.getByRole("menuitem", { name: "Copy", exact: true }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("- One");
    await lineOf(page, 1).click();
    await keyboard.press("Escape");
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("H2");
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
    await tools.getByRole("button", { name: "Indent", exact: true }).tap();
    await tools.getByRole("button", { name: "Bullet, todo or done" }).tap();
    expect((await names(page))[1]).toBe("Line 2, level 2, open todo: Two");
    // The keyboard stays: the line still has the focus.
    expect((await caret(page))[0]).toBe(2);
    await tools.getByRole("button", { name: "Unindent" }).tap();
    expect((await names(page))[1]).toBe("Line 2, level 1, open todo: Two");
    // An empty todo is a bullet once it was moved.
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    expect((await names(page))[2]).toBe("Line 3, level 1, open todo: ");
    await tools.getByRole("button", { name: "Indent", exact: true }).tap();
    expect((await names(page))[2]).toBe("Line 3, level 2, bullet: ");
    await page.keyboard.press("Control+z");
    await page.keyboard.press("Backspace");
    await tools.getByRole("button", { name: "Done typing" }).tap();
    await tools.waitFor({ state: "detached" });
    // A tap on a box needs no keyboard.
    await page.getByRole("checkbox", { name: "Done: Two" }).tap();
    expect((await names(page))[1]).toBe("Line 2, level 1, done todo: Two");
    expect(await tools.count()).toBe(0);
  });
});

test("without pads the page has none, and no way to the open todos", async () => {
  const plain = await startDesk();
  try {
    const page = await plain.page();
    for (const path of ["/chat/day", "/chat/todos", "/chat"]) {
      await page.goto(plain.url + path);
      await page.getByText("Nothing needs you").waitFor();
      expect(page.url()).toBe(`${plain.url}/chat`);
      expect(await page.getByRole("list", { name: "Outline" }).count()).toBe(0);
      expect(await page.getByRole("link", { name: "Open todos" }).count()).toBe(0);
      // Nobody meant to have them here, so there is nothing to say.
      expect(await page.getByText("Your pad is not here").count()).toBe(0);
    }
  } finally {
    await plain.close();
  }
});
