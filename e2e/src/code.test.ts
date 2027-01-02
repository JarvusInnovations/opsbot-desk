import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Page } from "playwright";
import { DESKTOP, PERSON, PHONE, type RunningDesk, startDesk } from "./desk.ts";

/* Code in backticks, in a message and on a card, and how it is copied with a mouse, a key and a finger. */

setDefaultTimeout(60_000);

let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk();
});
afterEach(() => desk?.closePages());
afterAll(() => desk?.close());

const COMMAND = "install -m 600 /dev/stdin ~/.config/example/token-file";
const LINE = `On the host run \`${COMMAND}\`, then paste the token.`;
const STEP = {
  kind: "step",
  title: "Save the token on the host",
  why: "The `map` job waits for it.",
  how: [LINE, "Press Enter, then Ctrl+D."],
};
const TEXT = [
  "Run `npm test`, then `git push` and wait.",
  "",
  "```sh",
  "one",
  "  two",
  "```",
  "",
  "| a |",
  "| - |",
  "| `in a table` |",
].join("\n");

async function given(viewport: typeof PHONE) {
  const { thread } = desk.app.store.sendFromPerson({
    person: PERSON,
    thread: null,
    text: "What do I run?",
    files: [],
    sendKey: crypto.randomUUID(),
  });
  await desk.post(thread, { text: TEXT, cards: [STEP] });
  const page = await desk.page({ viewport });
  await page.addInitScript(() => {
    const kept = { copied: [] as string[], refuses: false };
    Object.assign(window, { kept });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          if (kept.refuses) throw new Error("no");
          kept.copied.push(text);
        },
      },
    });
  });
  await page.goto(`${desk.url}/chat/${thread}`);
  const card = page.getByRole("region", { name: `Your step: ${STEP.title}` });
  await card.waitFor();
  return { page, card, control: page.getByRole("button", { name: `Copy: ${COMMAND}` }) };
}
type Kept = { kept: { copied: string[]; refuses: boolean } };
const copied = (page: Page) => page.evaluate(() => (window as unknown as Kept).kept.copied);
const opacity = (at: ReturnType<Page["locator"]>) =>
  at.evaluate((it) => getComputedStyle(it).opacity);

test("with a mouse the control comes up over the code, copies it, and moves nothing", async () => {
  const { page, card, control } = await given(DESKTOP);
  const code = card.locator("code", { hasText: "install" });
  const line = card.getByRole("listitem").first();
  const place = async () => [await code.boundingBox(), await line.boundingBox()];
  const before = await place();
  expect(await opacity(control)).toBe("0");
  await code.hover();
  expect(await opacity(control)).toBe("1");
  expect(await place()).toEqual(before);
  // It stands on the line of the code that is pointed at, and the mouse gets to it without leaving either.
  const lines = await code.evaluate((it) =>
    [...it.getClientRects()].map(({ right, top, height }) => ({ right, top, height })),
  );
  expect(lines.length).toBeGreaterThan(1);
  for (const { right, top, height } of lines) {
    await page.mouse.move(0, 0);
    await page.mouse.move(right - 8, top + height - 2);
    const over = await control.boundingBox();
    const into = (over?.y ?? 0) + (over?.height ?? 0) - top;
    expect(into).toBeGreaterThanOrEqual(0);
    expect(into).toBeLessThanOrEqual(3);
    expect(Math.abs((over?.x ?? 0) + (over?.width ?? 0) - right)).toBeLessThanOrEqual(1);
  }
  await control.click();
  expect(await copied(page)).toEqual([COMMAND]);
  expect(await control.innerText()).toBe("Copied");
  expect(await place()).toEqual(before);
  await card.getByRole("status").getByText("Copied", { exact: true }).waitFor();
  // A click of the mouse on the code selects, and copies nothing.
  await code.click();
  expect(await copied(page)).toHaveLength(1);
});

test("the control takes no room, and the words are selected without it", async () => {
  const { page } = await given(DESKTOP);
  const line = page.getByText("Run npm test, then git push and wait.", { exact: true });
  const [withIt, without, selected] = await line.evaluate((it) => {
    const size = () => JSON.stringify(it.getBoundingClientRect());
    getSelection()?.selectAllChildren(it);
    const words = getSelection()?.toString();
    const first = size();
    for (const one of it.querySelectorAll(".copy-code, [role=status]")) one.remove();
    return [first, size(), words];
  });
  expect(withIt).toBe(without ?? "");
  expect(selected?.trim()).toBe("Run npm test, then git push and wait.");
});

test("a keyboard reaches the control, and where the browser refuses the code is selected", async () => {
  const { page, control } = await given(DESKTOP);
  await control.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  expect(await control.evaluate((it) => it === document.activeElement)).toBe(true);
  expect(await opacity(control)).toBe("1");
  await page.keyboard.press("Enter");
  expect(await copied(page)).toEqual([COMMAND]);
  await page.evaluate(() => void ((window as unknown as Kept).kept.refuses = true));
  await page.keyboard.press("Enter");
  await control.getByText("Selected").waitFor();
  expect(await page.evaluate(() => getSelection()?.toString())).toBe(COMMAND);
});

test("a block is copied as it was written, and so is code in a table", async () => {
  const { page } = await given(DESKTOP);
  await page.locator("pre code").hover();
  await page.getByRole("button", { name: "Copy this code" }).click();
  await page.locator("td code").hover();
  await page.getByRole("button", { name: "Copy: in a table" }).click();
  expect(await copied(page)).toEqual(["one\n  two", "in a table"]);
});

test("on a phone a tap on the code copies it, and nothing is wider than the page", async () => {
  const { page, card, control } = await given(PHONE);
  const code = card.locator("code", { hasText: "install" });
  const before = await code.boundingBox();
  await code.tap();
  expect(await copied(page)).toEqual([COMMAND]);
  expect(await control.innerText()).toBe("Copied");
  expect(await opacity(control)).toBe("1");
  expect(await code.boundingBox()).toEqual(before);
  await page.locator("pre code").tap();
  expect(await copied(page)).toEqual([COMMAND, "one\n  two"]);
  const wide = await page
    .getByRole("list", { name: "Conversation" })
    .evaluate((list) => [
      list.scrollWidth - list.clientWidth,
      document.body.scrollWidth - innerWidth,
    ]);
  expect(wide).toEqual([0, 0]);
});
