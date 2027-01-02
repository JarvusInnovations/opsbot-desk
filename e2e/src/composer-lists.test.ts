import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Locator, Page } from "playwright";
import { DESKTOP, PHONE, type RunningDesk, startDesk } from "./desk.ts";

/* Lists in the box to write in: what a new line and Tab do there, in a real browser. */

setDefaultTimeout(60_000);

let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk();
});
afterEach(() => desk?.closePages());
afterAll(() => desk?.close());

async function open(viewport: typeof PHONE): Promise<{ page: Page; box: Locator }> {
  const page = await desk.page({ viewport });
  await page.goto(`${desk.url}/chat/list`);
  const box = page.getByLabel("Start a new thread");
  await box.fill("");
  await box.focus();
  return { page, box };
}
/** The text, with `|` where the cursor is. */
const shown = (box: Locator) =>
  box.evaluate((el: HTMLTextAreaElement) => {
    const { value, selectionStart: at } = el;
    return `${value.slice(0, at)}|${value.slice(at)}`;
  });

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`on ${name}, a list goes on, ends, and is sent as it stands`, async () => {
    const { page, box } = await open(viewport);
    const { keyboard } = page;
    const height = async () => (await box.boundingBox())?.height ?? 0;
    const low = await height();
    await keyboard.type("- one");
    await keyboard.press("Enter");
    await keyboard.type("two");
    await keyboard.press("Shift+Enter");
    expect(await shown(box)).toBe("- one\n- two\n- |");
    expect(await height()).toBeGreaterThan(low);
    await keyboard.press("Enter");
    expect(await shown(box)).toBe("- one\n- two\n|");
    await keyboard.press("Enter");
    await keyboard.type("1. three");
    await keyboard.press("Enter");
    await keyboard.type("four");
    const text = "- one\n- two\n\n1. three\n2. four";
    expect(await box.inputValue()).toBe(text);

    // The keys that send add no item.
    await keyboard.press("Control+Enter");
    await page.waitForURL(/\/chat\/[0-9a-f]{20}$/);
    const said = page.getByRole("list", { name: "Conversation" }).getByText("four");
    await said.waitFor();
    const reply = await desk.asBot("/api/bot/inbox?since=2020-01-01T00:00:00Z");
    expect(await reply.text()).toContain(JSON.stringify(text));
  });
}

test("one undo takes the new item back, and another the end of a list", async () => {
  const { page, box } = await open(DESKTOP);
  const { keyboard } = page;
  await keyboard.type("- one two");
  await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(5, 5));
  await keyboard.press("Enter");
  expect(await shown(box)).toBe("- one\n- |two");
  await keyboard.press("Control+z");
  expect(await box.inputValue()).toBe("- one two");
  await keyboard.press("Control+Shift+z");
  expect(await box.inputValue()).toBe("- one\n- two");

  await box.fill("- one\n  - ");
  await keyboard.press("Enter");
  expect(await shown(box)).toBe("- one\n- |");
  await keyboard.press("Enter");
  expect(await shown(box)).toBe("- one\n|");
  await keyboard.press("Control+z");
  expect(await box.inputValue()).toBe("- one\n- ");
});

test("code gets a plain new line", async () => {
  const { page, box } = await open(DESKTOP);
  await box.fill("```\n- one");
  await page.keyboard.press("Enter");
  expect(await shown(box)).toBe("```\n- one\n|");
});

const focused = (page: Page) =>
  page.evaluate(() => document.activeElement?.getAttribute("aria-label"));

test("Tab and Shift+Tab move the lines of a list, and never the focus", async () => {
  const { page, box } = await open(DESKTOP);
  const { keyboard } = page;
  await keyboard.type("- one");
  await keyboard.press("Enter");
  await keyboard.type("two");
  await keyboard.press("Tab");
  expect(await shown(box)).toBe("- one\n  - two|");
  await keyboard.press("Control+z");
  expect(await box.inputValue()).toBe("- one\n- two");
  await keyboard.press("Control+Shift+z");
  expect(await box.inputValue()).toBe("- one\n  - two");
  await keyboard.press("Shift+Tab");
  expect(await box.inputValue()).toBe("- one\n- two");
  await keyboard.press("Shift+Tab");
  expect(await box.inputValue()).toBe("- one\n- two");

  // Several lines are one change, and stay selected.
  await box.fill("- one\nplain\n1. two");
  await keyboard.press("Control+a");
  await keyboard.press("Tab");
  expect(await box.inputValue()).toBe("  - one\nplain\n  1. two");
  const selected = await box.evaluate((el: HTMLTextAreaElement) =>
    el.value.slice(el.selectionStart, el.selectionEnd),
  );
  expect(selected).toBe("- one\nplain\n  1. two");
  await keyboard.press("Control+z");
  expect(await box.inputValue()).toBe("- one\nplain\n1. two");

  await box.fill("plain");
  await keyboard.press("Tab");
  await keyboard.press("Shift+Tab");
  expect(await shown(box)).toBe("plain|");

  await box.fill("```\nab");
  await keyboard.press("Tab");
  expect(await shown(box)).toBe("```\nab  |");
  expect(await focused(page)).toBe("Start a new thread");
});

test("Escape leads from the box to Send, and says so", async () => {
  const { page, box } = await open(DESKTOP);
  const hint = await box.evaluate(
    (el) => document.getElementById(el.getAttribute("aria-describedby") ?? "")?.textContent,
  );
  expect(hint).toBe("Tab indents. Escape leaves the box.");
  await page.keyboard.type("By keys alone");
  await page.keyboard.press("Escape");
  expect(await focused(page)).toBe("Send");
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/chat\/[0-9a-f]{20}$/);

  // Beside an open thread, Escape closes that first, as it does anywhere on the screen.
  await page.getByLabel("Write back").waitFor();
  await box.focus();
  await page.keyboard.press("Escape");
  await page.waitForURL(/\/chat\/list$/);
  // The address is there before the screen is.
  await page.getByLabel("Write back").waitFor({ state: "detached" });
  expect(await focused(page)).toBe("Start a new thread");
  await page.keyboard.press("Escape");
  expect(await focused(page)).toBe("Send");
});

test("nothing is added while an input method is composing", async () => {
  const { page, box } = await open(DESKTOP);
  await page.keyboard.type("- ");
  const session = await page.context().newCDPSession(page);
  await session.send("Input.imeSetComposition", { text: "に", selectionStart: 1, selectionEnd: 1 });
  const isLeft = await box.evaluate((el) =>
    el.dispatchEvent(
      new InputEvent("beforeinput", {
        inputType: "insertLineBreak",
        isComposing: true,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  expect(isLeft).toBe(true);
  const isTabLeft = await box.evaluate((el) =>
    el.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Tab",
        isComposing: true,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  expect(isTabLeft).toBe(true);
  expect(await box.inputValue()).toBe("- に");
  await session.send("Input.insertText", { text: "日" });
  expect(await box.inputValue()).toBe("- 日");
  await page.keyboard.press("Enter");
  expect(await shown(box)).toBe("- 日\n- |");
});
