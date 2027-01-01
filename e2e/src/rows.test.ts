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

const LONG =
  "The legend covers the trail on small phones, and the jogging paths underneath it are gone";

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
  test(`the highlight of a chat cuts nothing off on ${name}`, async () => {
    const chat = await desk.startThread({ title: LONG, text: `${LONG}. `.repeat(3) });
    await desk.startThread({ title: "Another", text: "Below it" });
    for (let i = 0; i < 11; i++) await desk.post(chat.thread, { text: `${i}: ${LONG}` });
    await desk.post(chat.thread, { step: "Reading the two screenshots" });
    desk.app.store.setPresence({ state: "working", text: `Reading “${LONG}”` });

    const page = await desk.page({ viewport });
    await page.goto(`${desk.url}/chat`);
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
    const heading = await page.getByRole("heading", { name: "Chats", exact: true }).boundingBox();
    const icon = await row.locator("svg").first().boundingBox();
    expect(icon?.x).toBeCloseTo(heading?.x ?? -1, 0);
    const main = page.getByRole("main");
    expect(await main.evaluate((box) => box.scrollWidth - box.clientWidth)).toBe(0);
    const highlight = await row.boundingBox();
    expect(highlight?.x).toBeGreaterThanOrEqual(0);
    expect(highlight?.height).toBeLessThan(90);
  });
}
