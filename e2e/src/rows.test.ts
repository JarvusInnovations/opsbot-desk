import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Locator } from "playwright";
import { DESKTOP, PHONE, type RunningDesk, startDesk } from "./desk.ts";

/*
 * What marks a row, as selected or as focused, goes around everything in the row.
 */

setDefaultTimeout(60_000);

let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk();
});
afterEach(() => desk?.closePages());
afterAll(() => desk?.close());

const LONG = "The legend covers the trail on small phones, and the paths below it are all gone";

/** Room between the highlight's edges and the nearest thing in the row, in CSS pixels. */
const room = (row: Locator) =>
  row.evaluate((link) => {
    const box = link.getBoundingClientRect();
    const parts = [...link.querySelectorAll("svg, span, i")]
      .map((part) => part.getBoundingClientRect())
      .filter((part) => part.width > 1);
    return {
      left: Math.min(...parts.map((part) => part.left)) - box.left,
      right: box.right - Math.max(...parts.map((part) => part.right)),
      top: Math.min(...parts.map((part) => part.top)) - box.top,
      bottom: box.bottom - Math.max(...parts.map((part) => part.bottom)),
    };
  });

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`the highlight of a thread cuts nothing off on ${name}`, async () => {
    const chat = await desk.startThread({ title: LONG, text: `${LONG}. `.repeat(3) });
    await desk.startThread({ title: "Another", text: "Below it" });
    for (let i = 0; i < 11; i++) await desk.post(chat.thread, { text: `${i}: ${LONG}` });
    await desk.post(chat.thread, { step: "Reading the two screenshots" });
    desk.app.store.setPresence({ state: "working", text: `Reading “${LONG}”` });

    const page = await desk.page({ viewport });
    await page.goto(`${desk.url}/chat/list`);
    const row = page.locator(`main a[href="/chat/${chat.thread}"]`);
    await row.getByText("unread").waitFor();
    const wide = viewport === DESKTOP;
    // On a phone the open chat covers the list, so there the ring of the focused row is what could cut into it.
    if (wide) {
      await row.click();
      await page.locator(`main a[aria-current="page"]`).waitFor();
    } else {
      await row.focus();
    }

    if (process.env.DESK_E2E_SHOTS) {
      await page.screenshot({ path: `${process.env.DESK_E2E_SHOTS}/row-${viewport.width}.png` });
    }

    const { left, right, top, bottom } = await room(row);
    // The bar on the left edge of a selected row is 3 wide.
    expect(left).toBeGreaterThanOrEqual(8);
    expect(right).toBeGreaterThanOrEqual(8);
    expect(top).toBeGreaterThanOrEqual(4);
    expect(bottom).toBeGreaterThanOrEqual(4);

    // The words stay in line with the heading above them, and nothing scrolls sideways.
    const heading = await page.getByRole("heading", { name: "Threads", exact: true }).boundingBox();
    const icon = await row.locator("svg").first().boundingBox();
    expect(icon?.x).toBeCloseTo(heading?.x ?? -1, 0);
    const main = page.getByRole("main");
    expect(await main.evaluate((box) => box.scrollWidth - box.clientWidth)).toBe(0);
    const highlight = await row.boundingBox();
    expect(highlight?.x).toBeGreaterThanOrEqual(0);
    expect(highlight?.height).toBeLessThan(90);
  });
}

test.each([
  [320, "New"],
  [390, "New"],
  [430, "New thread"],
  [1440, "New thread"],
])("at %p wide the header of the list shows all of the day", async (width, label) => {
  const { thread } = await desk.startThread({ title: "The hut", text: "Eight beds left." });
  await desk.post(thread, { text: "Then:", cards: [{ kind: "owed", what: "Book it" }] });
  const page = await desk.page({ viewport: { width, height: 844 } });
  await page.goto(`${desk.url}/chat/list`);
  const header = page.getByRole("main").locator("header");
  await header.getByRole("link", { name: /owes/ }).waitFor();
  const button = header.getByRole("button", { name: "New thread", exact: true });
  expect(await button.innerText()).toBe(label);
  const day = header.locator("p");
  for (const text of [await day.innerText(), "Wed, Sep 30", "Wednesday, September 30"]) {
    const seen = await day.evaluate((line, words) => {
      line.textContent = words;
      const range = document.createRange();
      range.selectNodeContents(line);
      const box = line.getBoundingClientRect();
      const ink = range.getBoundingClientRect();
      const next = line.closest("header")?.querySelector("button")?.getBoundingClientRect();
      return {
        isCut: line.scrollWidth > line.clientWidth || line.scrollHeight > line.clientHeight,
        isIn: ink.left >= box.left - 1 && ink.right <= box.right + 1 && ink.left >= 0,
        isClear: ink.right <= (next?.left ?? 0),
      };
    }, text);
    expect({ text, ...seen }).toEqual({ text, isCut: false, isIn: true, isClear: true });
  }
  expect(await page.getByRole("main").evaluate((box) => box.scrollWidth - box.clientWidth)).toBe(0);
});
