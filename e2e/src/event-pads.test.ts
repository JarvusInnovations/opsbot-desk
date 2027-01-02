import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import type { Page } from "playwright";
import type { FakeEvent } from "../../server/test/fake-google.ts";
import { calendarOf, dayOfMeetings, event } from "./calendar.ts";
import { DESKTOP, PHONE, type RunningDesk, startDesk } from "./desk.ts";
import { botRepo, saveDay } from "./pads.ts";

/* The notes of a meeting: from its row on the front page and back, at both widths. */

setDefaultTimeout(90_000);

const today = new Date().toISOString().slice(0, 10);
const after = (days: number) =>
  new Date(Date.parse(today) + days * 86_400_000).toISOString().slice(0, 10);
const TOMORROW = after(1);
const AFTER = after(2);
const SIZES = [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const;

let desk: RunningDesk;
let calendar: ReturnType<typeof calendarOf>;
let repo: ReturnType<typeof botRepo>;
/** The Desk reads the calendar every 5 minutes and more, and here whenever a test says so. */
let skipped = 0;
beforeAll(() => {
  repo = botRepo();
  calendar = calendarOf([]);
});
beforeEach(async () => {
  repo.remove();
  repo = botRepo();
  calendar.account.calendars.set("primary", dayOfMeetings(today, "+00:00"));
  skipped = 0;
  desk = await startDesk({
    google: calendar.google,
    repo: repo.dir,
    now: () => new Date(Date.now() + skipped),
    env: { DESK_BOT_NAME: "Robin", DESK_TIME_ZONE: "UTC", ...calendar.env },
  });
  await saveDay(desk, today, "- Hut trip");
  await desk.app.calendar.look();
});
afterEach(async () => {
  await desk.close();
});
afterAll(() => {
  calendar.remove();
  repo.remove();
});

/** Google has other events from now on, and the Desk has read them. */
async function has(events: FakeEvent[]) {
  calendar.account.calendars.set("primary", events);
  skipped += 31 * 60_000;
  await desk.app.calendar.look();
  await desk.app.pads.follow([]);
}
async function annotate(id: string, ...set: [string, string][]) {
  const reply = await desk.asBot("/api/bot/pads/annotations", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ event: id, set: set.map(([label, value]) => ({ label, value })) }),
  });
  if (!reply.ok) throw new Error(await reply.text());
  return ((await reply.json()) as { key: string }).key;
}
const meetings = (page: Page) => page.getByRole("region", { name: "Meetings" });
const row = (page: Page, title: string) =>
  meetings(page).getByRole("listitem").filter({ hasText: title });
const notes = (page: Page, title: string) =>
  row(page, title)
    .getByRole("link", { name: new RegExp(title) })
    .first();
const line = (page: Page) => page.getByRole("textbox", { name: /^Line 1,/ });
/** Where there is a keyboard the cursor goes into the pad by itself, a moment after it is there. */
const isTyping = (page: Page) =>
  page.waitForFunction(() => document.activeElement instanceof HTMLTextAreaElement);
const heading = (page: Page, title: string) => page.getByRole("heading", { level: 1, name: title });
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
async function front(viewport = PHONE, path = "/chat") {
  const page = await desk.page({ viewport });
  await page.goto(desk.url + path);
  await meetings(page).waitFor();
  return page;
}

for (const [name, viewport] of SIZES) {
  test(`on ${name}, a meeting's row opens its notes, and says so once there are any`, async () => {
    const page = await front(viewport);
    const box = await row(page, "Trail committee").boundingBox();
    if (!box) throw new Error("There is no row.");
    expect(box.height).toBeGreaterThanOrEqual(43.9);
    await row(page, "Trail committee").getByText("Add notes").waitFor();
    // At the far end of the row, where no word is.
    const at = { x: box.x + box.width - 6, y: box.y + box.height / 2 };
    await (viewport === PHONE ? page.touchscreen.tap(at.x, at.y) : page.mouse.click(at.x, at.y));
    await heading(page, "Trail committee").waitFor();
    expect(new URL(page.url()).pathname).toBe("/chat/event/work--committee");
    await page.getByText("10:00 am – 10:30 am").waitFor();
    await line(page).waitFor();
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    // Where there is a keyboard the cursor is in it, and on a phone nothing covers the page.
    if (viewport === PHONE) {
      expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("H1");
      await line(page).tap();
    }
    await isTyping(page);
    await page.keyboard.type("The sign");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Paint it");
    // Leaving saves it.
    await page.getByRole("link", { name: "Today", exact: true }).first().click();
    await row(page, "Trail committee").getByText("2 lines of notes").waitFor();
    await row(page, "Call about").getByText("Add notes").waitFor();
    expect(new URL(page.url()).pathname).toBe("/chat");
    await notes(page, "Trail committee").click();
    await page.reload();
    await line(page).waitFor();
    expect(await line(page).inputValue()).toBe("The sign");
    const { body, event: of } = await desk.app.pads.read({
      key: "event:work--committee",
      kind: "event",
      of: "work--committee",
    });
    expect(body).toBe("- The sign\n- Paint it");
    expect(JSON.stringify(of)).not.toContain("kim@example.com");
  });

  test(`on ${name}, Join opens the meeting and not its notes`, async () => {
    const page = await front(viewport);
    await page
      .context()
      .route("https://meet.example.com/**", (route) =>
        route.fulfill({ contentType: "text/html", body: "The call" }),
      );
    const join = meetings(page).getByRole("link", { name: /^Join Call about/ });
    const opens = page.context().waitForEvent("page");
    await (viewport === PHONE ? join.tap() : join.click());
    const other = await opens;
    await other.waitForURL("https://meet.example.com/abc-defg-hij");
    expect(new URL(page.url()).pathname).toBe("/chat");
    await other.close();
    // It is there in the notes as well.
    await notes(page, "Call about").click();
    await heading(page, "Call about the ridge").waitFor();
    expect(await page.getByRole("link", { name: /^Join/ }).getAttribute("href")).toBe(
      "https://meet.example.com/abc-defg-hij",
    );
  });

  test(`on ${name}, annotations are in the header, and only a web address is a link`, async () => {
    await annotate(
      "committee",
      ["room", "3B"],
      ["agenda", "https://example.com/agenda"],
      ["script", "javascript:alert(1)"],
      ["html", "<b>bold</b>"],
    );
    const page = await front(viewport);
    // They are no notes.
    await row(page, "Trail committee").getByText("Add notes").waitFor();
    await notes(page, "Trail committee").click();
    await heading(page, "Trail committee").waitFor();
    const about = page.locator("dl");
    await about.getByText("3B").waitFor();
    expect(await about.locator("dt").allInnerTexts()).toEqual(["room", "agenda", "script", "html"]);
    expect(await about.getByText("<b>bold</b>").count()).toBe(1);
    expect(await about.locator("b").count()).toBe(0);
    const links = about.getByRole("link");
    expect(await links.count()).toBe(1);
    expect(await links.getAttribute("href")).toBe("https://example.com/agenda");
    expect(await links.getAttribute("target")).toBe("_blank");
    // One that comes while something is typed is shown, and the text stays.
    await line(page).click();
    await page.keyboard.type("Typed here");
    await page.getByText("Editing here").waitFor();
    await annotate("committee", ["room", "4A"]);
    await about.getByText("4A").waitFor();
    expect(await line(page).inputValue()).toBe("Typed here");
    await page.getByRole("button", { name: "Save now" }).click();
    await page.getByRole("button", { name: "Save now" }).waitFor({ state: "detached" });
    expect(await page.getByRole("alert").count()).toBe(0);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });

  test(`on ${name}, all of it works by the keyboard`, async () => {
    const page = await front(viewport);
    const to = async (what: RegExp) => {
      for (let i = 0; i < 40; i += 1) {
        await page.keyboard.press("Tab");
        const said = await page.evaluate(
          () =>
            document.activeElement?.getAttribute("aria-label") ??
            document.activeElement?.textContent ??
            "",
        );
        if (what.test(said)) return;
      }
      throw new Error(`Tab does not lead to ${what}.`);
    };
    await to(/Trail committee/);
    // What has the focus is the whole row.
    const ring = await page.evaluate(() => {
      const { outlineStyle, outlineWidth, width } = getComputedStyle(
        document.activeElement as Element,
        "::after",
      );
      return { outlineStyle, outlineWidth, width: Number.parseFloat(width) };
    });
    expect(ring).toMatchObject({ outlineStyle: "solid", outlineWidth: "3px" });
    expect(ring.width).toBeGreaterThan(340);
    await to(/^Call about|Call about.*Add notes/);
    await to(/^Join Call about/);
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Enter");
    await heading(page, "Call about the ridge").waitFor();
    await line(page).waitFor();
    if (viewport === PHONE) await to(/^Line 1,/);
    await isTyping(page);
    await page.keyboard.type("By key");
    await page.keyboard.press("Escape");
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("H1");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Enter");
    await row(page, "Call about").getByText("1 line of notes").waitFor();
    // And the focus is on the row that was left.
    expect(await page.evaluate(() => document.activeElement?.textContent)).toContain("Call about");
  });
}

test("a meeting that repeats has notes of its own each time", async () => {
  const at = (day: string): [string, string] => [`${day}T09:00:00Z`, `${day}T09:30:00Z`];
  const more = {
    recurringEventId: "weekly",
    attendees: [{ self: true }, { email: "kim@example.com" }],
  };
  await has([
    event("weekly_1", "Weekly", at(today), more),
    event("weekly_2", "Weekly", at(TOMORROW), more),
  ]);
  const page = await front(DESKTOP);
  await notes(page, "Weekly").click();
  await line(page).waitFor();
  expect(new URL(page.url()).pathname).toBe(`/chat/event/work--weekly_1--${today}`);
  await isTyping(page);
  await page.keyboard.type("The first time");
  await page.getByRole("link", { name: "Today", exact: true }).first().click();
  await row(page, "Weekly").getByText("1 line of notes").waitFor();
  await page.getByRole("link", { name: "Next day" }).click();
  await row(page, "Weekly").getByText("Add notes").waitFor();
  await notes(page, "Weekly").click();
  await line(page).waitFor();
  expect(new URL(page.url()).pathname).toBe(`/chat/event/work--weekly_2--${TOMORROW}`);
  expect(await line(page).inputValue()).toBe("");
});

test("an event that is no meeting is there once it has a note or an annotation", async () => {
  const page = await front();
  expect(await row(page, "Hold for the draft").count()).toBe(0);
  await annotate("hold", ["room", "3B"]);
  // The open page hears of it.
  await row(page, "Hold for the draft").getByText("Add notes").waitFor();
  await notes(page, "Hold for the draft").click();
  await line(page).tap();
  await page.keyboard.type("Begin with the map");
  await page.getByRole("link", { name: "Today", exact: true }).first().click();
  await row(page, "Hold for the draft").getByText("1 line of notes").waitFor();
});

test("a change in the calendar shows on the open day, and the notes go along", async () => {
  const page = await front(DESKTOP);
  await notes(page, "Trail committee").click();
  await line(page).waitFor();
  await isTyping(page);
  await page.keyboard.type("[ ] The sign");
  await page.getByRole("button", { name: "Save now" }).click();
  await page.getByRole("button", { name: "Save now" }).waitFor({ state: "detached" });
  const moved = dayOfMeetings(AFTER, "+00:00").filter(({ id }) => id === "committee");
  await has([...dayOfMeetings(today, "+00:00").filter(({ id }) => id !== "committee"), ...moved]);
  // Also where its notes are open.
  await page.getByRole("link", { name: "Today", exact: true }).first().waitFor();
  await page.waitForFunction(
    (words) => document.querySelector("header")?.textContent?.includes(words),
    new Date(AFTER).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" }),
  );
  expect(await line(page).inputValue()).toBe("The sign");
  await page.goto(`${desk.url}/chat`);
  await row(page, "Call about").waitFor();
  expect(await row(page, "Trail committee").count()).toBe(0);
  await page.goto(`${desk.url}/chat?day=${AFTER}`);
  await row(page, "Trail committee").getByText("1 line of notes").waitFor();

  // An open todo of it leads there, from the view of them, the quick jump and the search.
  const isThere = async () => {
    await heading(page, "Trail committee").waitFor();
    expect(new URL(page.url()).pathname).toBe("/chat/event/work--committee");
    expect(await line(page).inputValue()).toBe("The sign");
  };
  await page.goto(`${desk.url}/chat/todos`);
  await page.getByRole("link", { name: /^The sign/ }).click();
  await isThere();
  await page.goto(`${desk.url}/chat/list`);
  await page.getByLabel("Start a new thread").waitFor();
  await page.keyboard.press("Control+k");
  await page.getByRole("combobox").waitFor();
  await page.keyboard.type("the sign");
  await page.getByRole("option", { name: /The sign/ }).click();
  await isThere();
  await page.goto(`${desk.url}/chat/list?find=sign`);
  await page
    .getByRole("dialog")
    .getByRole("link", { name: /Trail committee/ })
    .click();
  await isThere();

  await has([{ id: "committee", status: "cancelled" }]);
  await page.getByText("Cancelled", { exact: true }).waitFor();
  await page.goto(`${desk.url}/chat?day=${AFTER}`);
  await row(page, "Trail committee").getByText("Cancelled").waitFor();
  await notes(page, "Trail committee").click();
  await isThere();
});

test("an address of an event that is not there says so, and one of no pad leads to today", async () => {
  const page = await front();
  await page.goto(`${desk.url}/chat/event/work--nobody?day=${today}`);
  await page.getByText("The calendar has no such event on this day").waitFor();
  expect(await line(page).count()).toBe(0);
  await page.goto(`${desk.url}/chat/event/${encodeURIComponent("../days")}`);
  await meetings(page).waitFor();
  expect(new URL(page.url()).pathname).toBe("/chat");
});

test("lines of an event's notes are sent, and the bot's come into them", async () => {
  const page = await front(DESKTOP);
  await notes(page, "Trail committee").click();
  await line(page).waitFor();
  await isTyping(page);
  await page.keyboard.type("Who paints the sign?");
  await page.keyboard.press("Control+Shift+Enter");
  await page.getByRole("button", { name: "Start a new thread" }).click();
  await page.getByRole("link", { name: "Sent: open the thread" }).click();
  await page.waitForURL(/\/chat\/[0-9a-f]{20}/);
  // The message says which event it is from, and leads back to it.
  await page.getByRole("link", { name: /From your pad: Trail committee/ }).click();
  await heading(page, "Trail committee").waitFor();
  await page.getByRole("link", { name: "Sent: open the thread" }).waitFor();
  await page.getByText("Editing here").waitFor({ state: "detached" });
  const reply = await desk.asBot("/api/bot/pads/event:work--committee/lines", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lines: [{ text: "Paint is in the shed" }] }),
  });
  expect(reply.status).toBe(201);
  const added = page.getByRole("textbox", { name: /^Line 2,/ });
  await added.waitFor();
  expect(await added.inputValue()).toBe("Paint is in the shed");
});

test("without pads a meeting has its way in and nothing else", async () => {
  const bare = await startDesk({
    google: calendar.google,
    env: { DESK_TIME_ZONE: "UTC", ...calendar.env },
  });
  try {
    await bare.app.calendar.look();
    const page = await bare.page({ viewport: PHONE });
    await page.goto(`${bare.url}/chat`);
    await row(page, "Call about").getByRole("link", { name: /^Join/ }).waitFor();
    expect(await meetings(page).getByRole("link").count()).toBe(1);
    expect(await meetings(page).getByText("Add notes").count()).toBe(0);
    await page.goto(`${bare.url}/chat/event/work--committee?day=${today}`);
    await meetings(page).waitFor();
    expect(new URL(page.url()).pathname).toBe("/chat");
  } finally {
    await bare.close();
  }
});
