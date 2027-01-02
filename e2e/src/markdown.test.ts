import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Page } from "playwright";
import { DESKTOP, PHONE, type RunningDesk, startDesk } from "./desk.ts";

/* Markdown as a person reads it: a long file over the chat, and a message in it. */

setDefaultTimeout(60_000);

let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk();
});
afterEach(() => desk?.closePages());
afterAll(() => desk?.close());

const LONG = "https://a.example/a-very-long-address/".padEnd(300, "without-a-break-");
const PLAN = `# Three nights at the hut

The **second weekend** in May still has *eight beds*. Booking opens on January 15, and the last two years it was full by noon. See [the hut's page](https://a.example/hut) or ${LONG}.

## What to decide

1. Which train to take
   - The night train leaves at 9:10 pm
     - A couchette is ~~sold out~~ back on sale
   - The morning train needs \`2 changes\`
2. Who brings the stove

- [x] Ask about the dog
- [ ] Book the beds

### The trains

| Train | Leaves | Arrives | Changes | Price for two | What is good or bad about it |
| --- | --- | --- | :-: | --: | --- |
| Night train | 9:10 pm | 7:42 am | 0 | 184.00 | You sleep on the way, and wake beside the lake |
| Morning train | 6:25 am | 1:15 pm | 2 | 96.50 | The second change is only six minutes long |
| Bus and train | 8:00 am | 4:40 pm | 1 | 61.00 | Cheapest, and it has room for the bikes |

> The path above the lake can hold snow until June.
> Bring poles.

\`\`\`sh
# How the prices were read
curl --silent "https://a.example/fares?from=home&to=lake&date=2027-05-14" | jq '.fares[] | {train, price}'
\`\`\`

---

#### A last word

![A map of the path](https://pictures.example/map.png) and <img src="https://pictures.example/spy.png" onerror="document.title='ran'">.
`;

/** A chat with one file in it, opened. */
async function open(page: Page, name: string, body: string) {
  const files = [await desk.file(name, body)];
  const { thread } = await desk.startThread({ title: "Files", text: "Here it is.", files });
  await page.goto(`${desk.url}/chat/${thread}`);
  await page.getByRole("link", { name }).click();
  return page.getByRole("dialog").getByRole("region");
}
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("a Markdown file is real headings, lists, tables and code, and fits the page", async () => {
  for (const viewport of [PHONE, { width: 1280, height: 900 }]) {
    const page = await desk.page({ viewport });
    const asked: string[] = [];
    page.on("request", (request) => asked.push(new URL(request.url()).host));
    const sheet = await open(page, "plan.md", PLAN);
    await sheet.getByRole("heading", { level: 1, name: "Three nights at the hut" }).waitFor();
    for (const [level, name] of [
      [2, "What to decide"],
      [3, "The trains"],
      [4, "A last word"],
    ] as const) {
      expect(await sheet.getByRole("heading", { level, name }).count()).toBe(1);
    }
    const sizes = await sheet
      .locator("h1, h2, h3, h4")
      .evaluateAll((all) => all.map((one) => Number.parseFloat(getComputedStyle(one).fontSize)));
    expect(sizes).toEqual(sizes.toSorted((a, b) => b - a));
    expect(sizes[0]).toBeGreaterThan(sizes[1] ?? 0);

    expect(await sheet.locator("ol > li > ul > li > ul > li del").textContent()).toBe("sold out");
    expect(await sheet.getByRole("checkbox", { name: "Done", exact: true }).isChecked()).toBe(true);
    expect(await sheet.getByRole("checkbox", { name: "Not done" }).isChecked()).toBe(false);
    expect(await sheet.getByRole("columnheader").count()).toBe(6);
    expect(await sheet.getByRole("cell", { name: "184.00" }).count()).toBe(1);
    expect(await sheet.locator("pre code").textContent()).toStartWith("# How the prices");
    expect(
      await sheet.locator("pre").evaluate((code) => getComputedStyle(code).fontFamily),
    ).toContain("mono");

    // What is wide scrolls in its own place. Nothing widens the sheet or the page.
    expect(await sheet.evaluate((box) => box.scrollWidth - box.clientWidth)).toBe(0);
    expect(await sideways(page)).toBe(0);
    for (const label of ["Table", "Code"]) {
      const box = sheet.getByRole("group", { name: label });
      const moved = await box.evaluate((element) => {
        element.scrollLeft = 1000;
        const { scrollLeft } = element;
        element.scrollLeft = 0;
        return scrollLeft;
      });
      if (viewport === PHONE) expect(moved).toBeGreaterThan(0);
    }

    // The picture is a link, and no other host was asked for anything.
    await sheet.getByRole("link", { name: "A map of the path" }).waitFor();
    expect(await sheet.locator("img").count()).toBe(0);
    expect(new Set(asked)).toEqual(new Set([new URL(desk.url).host]));
    expect(await page.title()).not.toBe("ran");

    if (process.env.DESK_E2E_SHOTS) {
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        const at = `${process.env.DESK_E2E_SHOTS}/sheet-${viewport.width}x${viewport.height}-${colorScheme}`;
        await page.screenshot({ path: `${at}.png` });
        await sheet.evaluate((box) => box.scrollTo(0, box.scrollHeight));
        await page.screenshot({ path: `${at}-end.png` });
        await sheet.evaluate((box) => box.scrollTo(0, 0));
      }
    }
  }
});

test("a message shows the same, at the size of a message", async () => {
  for (const viewport of [PHONE, DESKTOP]) {
    const page = await desk.page({ viewport });
    const { thread, message } = desk.app.store.sendFromPerson({
      person: "sam@example.com",
      thread: null,
      text: "My list:\n- poles\n- `stove`\n\n| a | b |\n|---|---|\n| one | two |\n\nFirst line\nsecond line",
      files: [],
      sendKey: crypto.randomUUID(),
    });
    await desk.post(thread, { text: PLAN });
    await page.goto(`${desk.url}/chat/${thread}`);
    const chat = page.getByRole("list", { name: "Conversation" });
    const title = chat.getByRole("heading", { name: "Three nights at the hut" });
    await title.waitFor();
    const size = await title.evaluate((one) => Number.parseFloat(getComputedStyle(one).fontSize));
    expect(size).toBeLessThanOrEqual(18);
    const mine = page.locator(`#m-${message.id}`);
    expect(await mine.locator("ul > li").allTextContents()).toEqual(["poles", "stove"]);
    expect(await mine.getByRole("cell").count()).toBe(2);
    expect(await mine.locator("p br").count()).toBe(1);
    expect(await chat.evaluate((list) => list.scrollWidth - list.clientWidth)).toBe(0);
    expect(await sideways(page)).toBe(0);
    if (process.env.DESK_E2E_SHOTS) {
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        await mine.evaluate((item) => item.scrollIntoView());
        const path = `${process.env.DESK_E2E_SHOTS}/chat-${viewport.width}-${colorScheme}.png`;
        await page.screenshot({ path });
      }
    }
  }
});

test("a file of 1 MB opens without holding up the page", async () => {
  const text = `${PLAN}\n`.repeat(Math.floor((1024 * 1024) / Buffer.byteLength(`${PLAN}\n`)));
  const page = await desk.page();
  await page.addInitScript(() => {
    const held = { longest: 0 };
    Object.assign(window, { held });
    new PerformanceObserver((list) => {
      for (const { duration } of list.getEntries()) held.longest = Math.max(held.longest, duration);
    }).observe({ type: "longtask" });
  });
  const started = performance.now();
  const sheet = await open(page, "long.md", `${text}\n\nThe very end.`);
  await sheet.getByRole("heading", { level: 1 }).first().waitFor();
  const first = performance.now() - started;
  await sheet.locator("[aria-busy=false]").waitFor({ timeout: 50_000 });
  const all = performance.now() - started;
  await sheet.getByText("The very end.").scrollIntoViewIfNeeded();
  const longest = await page.evaluate(
    () => (window as unknown as { held: { longest: number } }).held.longest,
  );
  const elements = await sheet.locator("*").count();
  console.log(
    `1 MB, ${elements} elements: begins in ${Math.round(first)} ms, whole in ${Math.round(all)} ms, longest hold ${Math.round(longest)} ms`,
  );
  expect(first).toBeLessThan(5000);
  await page.getByRole("button", { name: "Close file" }).click();
  await page.locator("dialog").waitFor({ state: "detached" });
});
