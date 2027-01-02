import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "playwright";
import type { Message } from "../../server/src/api.ts";
import { DESKTOP, PERSON, PHONE, type RunningDesk, startDesk } from "./desk.ts";

/* What the bot owes: from the post that promises it to the one that delivers it, with the bot's own scripts. */

setDefaultTimeout(60_000);

const SKILL = join(import.meta.dir, "../../skills/opsbot-desk");
const WHAT = "Write the title section into the grid spec";
const MINUTE = 60_000;
/** How far the clock of the server is ahead. A page has its own. */
let ahead = 0;
let desk: RunningDesk;
let root: string;
beforeAll(async () => {
  desk = await startDesk({
    env: {
      DESK_BOT_NAME: "Robin",
      DESK_OWED_STALE_MINUTES: "90",
      DESK_TIME_ZONE: "America/New_York",
    },
    now: () => new Date(Date.now() + ahead),
  });
  root = mkdtempSync(join(tmpdir(), "desk-owed-"));
  const streams = {
    desk: {
      person: PERSON,
      port: Number(new URL(desk.direct).port),
      data_dir: desk.config.dataDir,
      wake_file: desk.config.wakeFile,
    },
  };
  writeFileSync(join(root, "opsbot.json"), JSON.stringify({ name: "robin", streams }));
});
/** Each test starts with nothing owed and the clock right. */
afterEach(async () => {
  await desk?.closePages();
  const { items, scheduled } = desk.app.store.owing();
  for (const { card } of [...items, ...scheduled]) {
    if (card.kind === "owed") {
      desk.app.store.settleOwed(card.owed.id, { state: "dropped", words: "The test is over" });
    }
  }
  ahead = 0;
});
afterAll(async () => {
  await desk?.close();
  rmSync(root, { recursive: true, force: true });
});

/** Runs a script of the skill as the bot's loop does, and returns what it printed. */
async function script(path: string, args: string[] = [], env: Record<string, string> = {}) {
  const child = Bun.spawn([join(SKILL, path), ...args], {
    cwd: root,
    env: { ...process.env, OPSBOT_ROOT: root, OPSBOT_DESK_SKILL: SKILL, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (code !== 0) throw new Error(`${path} ${args.join(" ")}: ${out}${err}`);
  return out;
}
const bot = (...args: string[]) => script("scripts/opsbot-desk", args);
/** The items of a check about what is owed. */
const check = async () =>
  (await script("templates/heartbeat.d/24-desk"))
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { key: string; text: string; from_operator: boolean })
    .filter(({ key }) => key.includes(":owed:"));
const say = (text: string) =>
  desk.app.store.sendFromPerson({
    person: PERSON,
    thread: null,
    text,
    files: [],
    sendKey: crypto.randomUUID(),
  });
const owedOn = (message: Message | undefined) => {
  const [card] = message?.cards ?? [];
  if (card?.kind !== "owed") throw new Error("Nothing is owed there.");
  return card.owed.id;
};
const lastIn = (thread: string) => desk.app.store.messages(thread).messages.at(-1);
/** In the header of the chat list. */
const chipOn = (page: Page) => page.locator("main header").getByRole("link", { name: /owes/ });
const widthOver = (page: Page) => page.evaluate(() => document.body.scrollWidth - innerWidth);

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`on ${name}, a promise shows until the message that delivers it`, async () => {
    const { thread, message } = say("Agree on the grid");
    const ask = { kind: "ask", text: "Twelve columns?", why: "The spec needs it." };
    await desk.post(thread, { text: "One thing:", cards: [ask] });
    const page = await desk.page({ viewport });
    await page.goto(`${desk.url}/chat`);
    const main = page.locator("main");
    const needs = main.getByRole("region", { name: /^Needs you/ });
    const count = await needs.getByRole("heading").innerText();
    const chip = chipOn(page);
    const row = main.locator(`li > a[href="/chat/${thread}"]`);
    await row.waitFor();
    expect(await chip.count()).toBe(0);

    await bot("post", thread, "--to", message.id, "--owes", WHAT, "The grid is agreed.");
    const posted = lastIn(thread);
    const id = owedOn(posted);
    await chip.and(page.getByRole("link", { name: "Robin owes 1", exact: true })).waitFor();
    expect(await main.getByText(WHAT).count()).toBe(0);
    await row.getByRole("img", { name: "Robin owes 1 thing here", exact: true }).waitFor();
    await row.getByRole("img", { name: "1 thing needs you", exact: true }).waitFor();
    expect(await needs.getByRole("heading").innerText()).toBe(count);
    expect(await widthOver(page)).toBe(0);

    // It leads to its card, which is nudged, and the loop hears of it.
    await chip.click();
    await page.getByRole("link", { name: new RegExp(`^Owed: ${WHAT}\\.`) }).click();
    const card = page.getByRole("region", { name: `Robin owes: ${WHAT}` });
    await page.locator(`#m-${posted?.id} > div[id^=c-].outline-ink`).waitFor();
    const nudge = card.getByRole("button", { name: `Nudge: ${WHAT}` });
    expect((await nudge.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await nudge.click();
    await card.getByText("Nudged just now").waitFor();
    expect(await nudge.getAttribute("aria-disabled")).toBe("true");
    expect(await nudge.evaluate((button) => button === document.activeElement)).toBe(true);
    const [item, ...more] = await check();
    expect(more).toEqual([]);
    expect(item).toMatchObject({
      key: `desk:${thread}:owed:${id}:nudge:1`,
      text: `Nudged: ${WHAT}`,
    });
    await card.getByText("Robin is reading this").waitFor();

    await bot("post", thread, "--to", message.id, "--settles", id, "It is in the spec.");
    await card.waitFor({ state: "detached" });
    const settled = page.locator(`#m-${posted?.id}`).getByText(`${WHAT} done`);
    await settled.waitFor();
    await page.getByRole("link", { name: `Show the message that delivered it: ${WHAT}` }).click();
    await page.waitForURL(`${desk.url}/chat/${thread}?m=${lastIn(thread)?.id}`);
    await page.goto(`${desk.url}/chat`);
    await row.waitFor();
    expect(await chip.count()).toBe(0);
    expect(await row.getByRole("img", { name: /owes/ }).count()).toBe(0);
    await row.getByRole("img", { name: "1 thing needs you", exact: true }).waitFor();
  });

  test(`on ${name}, everything clears live, and the whole view leads there and back`, async () => {
    const threads: string[] = [];
    for (let i = 1; i <= 7; i++) {
      const { thread } = say(`Chat ${i}`);
      threads.push(thread);
      await desk.post(thread, { text: "Yes.", cards: [{ kind: "owed", what: `Promise ${i}` }] });
    }
    const page = await desk.page({ viewport });
    await page.goto(`${desk.url}/chat`);
    const chip = chipOn(page);
    await chip.waitFor();
    expect(await chip.getAttribute("aria-label")).toBe("Robin owes 7");
    expect(await chip.innerText()).toBe("7");
    expect(await chip.getAttribute("aria-current")).toBeNull();
    expect(await page.locator("main").getByText("Promise 1").count()).toBe(0);

    // The header is one line of whole controls, and the chip comes after search by keyboard too.
    const header = page.locator("main header");
    const boxes = [];
    for (const control of await header.locator("button, a").all()) {
      boxes.push((await control.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 });
    }
    expect(boxes).toHaveLength(3);
    for (const [i, { x, y, width, height }] of boxes.entries()) {
      expect(y).toBe(boxes[0]?.y ?? -1);
      expect(height).toBe(44);
      expect(width).toBeGreaterThanOrEqual(44);
      const before = boxes[i - 1];
      expect(x).toBeGreaterThanOrEqual(before ? before.x + before.width + 8 : 0);
    }
    const title = await header.getByRole("heading").locator("..").boundingBox();
    expect(boxes[0]?.x).toBeGreaterThanOrEqual((title?.x ?? 0) + (title?.width ?? 0) + 12);
    expect(await widthOver(page)).toBe(0);
    await header.getByRole("button", { name: "Search" }).focus();
    await page.keyboard.press("Tab");
    expect(await chip.evaluate((link) => link === document.activeElement)).toBe(true);

    await page.keyboard.press("Enter");
    await page.waitForURL(`${desk.url}/chat/owed`);
    const view = page.locator("section:not(main section)", {
      has: page.getByRole("heading", { level: 2, name: /^Robin owes/ }),
    });
    await view.getByRole("listitem").first().waitFor();
    expect(await view.getByRole("listitem").count()).toBe(7);
    expect(await chip.count()).toBe(viewport === DESKTOP ? 1 : 0);
    if (viewport === DESKTOP) {
      expect(await chip.getAttribute("aria-current")).toBe("page");
    }
    expect(await page.title()).toMatch(/Robin owes · /);
    expect(await page.evaluate(() => document.activeElement?.textContent)).toMatch(/^Robin owes/);
    expect(await widthOver(page)).toBe(0);

    const row = view.getByRole("link", { name: /^Owed: Promise 6\./ });
    await row.click();
    await page.getByRole("heading", { name: "Chat 6" }).waitFor();
    await page.getByRole("link", { name: "Back" }).click();
    await page.waitForURL(`${desk.url}/chat/owed`);
    await row.waitFor();
    expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toMatch(
      /^Owed: Promise 6\./,
    );
    await page.keyboard.press("Escape");
    await page.waitForURL(`${desk.url}/chat`);
    await chip.waitFor();
    expect(await chip.evaluate((link) => link === document.activeElement)).toBe(true);

    const [first = "", ...others] = threads;
    await bot("owed", "done", owedOn(lastIn(first)), "--outcome", "It is in the spec");
    await header.getByRole("link", { name: "Robin owes 6", exact: true }).waitFor();
    await chip.click();
    for (const thread of others) {
      await bot("owed", "drop", owedOn(lastIn(thread)), "--reason", "No need");
    }
    await view.getByText("Robin owes you nothing.").waitFor();
    await page.keyboard.press("Escape");
    await page.waitForURL(`${desk.url}/chat`);
    await row.waitFor({ state: "detached" });
    expect(await chip.count()).toBe(0);
  });

  test(`on ${name}, a promise and its worker are one row of the drawer`, async () => {
    const { work, store } = desk.app;
    const { thread, message } = say("Build the grid");
    const ref = `agent-${viewport.width}`;
    store.startWork(thread, { ref, label: "Builder: the grid", message: message.id });
    work.event({ ref, step: "Read grid.md" });
    await bot("owed", thread, "--to", message.id, "--ref", ref, "Review the grid");
    const page = await desk.page({ viewport });
    await page.goto(`${desk.url}/chat/${thread}`);
    await page.getByRole("button", { name: "Open items: 1", exact: true }).click();
    const drawer = page.getByLabel("Open items", { exact: true });
    const rows = drawer.getByRole("listitem");
    await rows.first().waitFor();
    expect(await rows.count()).toBe(1);
    expect(await rows.innerText()).toMatch(/Review the grid[\s\S]*Builder: the grid\s+last: Read/);
    work.event({ ref, step: "Edit grid.ts" });
    await rows.getByText(/last: Edit grid\.ts/).waitFor();
    work.end(ref, "finished");
    await rows.getByText(/Builder/).waitFor({ state: "detached" });
    expect(await rows.innerText()).toContain("Review the grid");
    expect(store.thread(thread, PERSON).unread).toBe(0);
  });

  test(`on ${name}, what waits for its time is apart until it wakes, and brings its chat back`, async () => {
    const day = (days: number) =>
      new Date(Date.now() + days * 24 * 60 * MINUTE).toLocaleDateString("sv-SE", {
        timeZone: "America/New_York",
      });
    const { thread, message } = say("The league");
    await bot(
      "post",
      thread,
      "--to",
      message.id,
      "--owes",
      "Run the standings",
      "--wakes",
      day(3),
      "I will.",
    );
    const id = owedOn(lastIn(thread));
    await bot("owed", thread, "--to", message.id, "--wakes", `${day(9)} 14:30`, "Plan the finals");
    const page = await desk.page({ viewport, zone: "America/New_York" });
    await page.goto(`${desk.url}/chat`);
    const row = page.locator(`main li > a[href="/chat/${thread}"]`);
    await row.waitFor();
    expect(await row.getByRole("img", { name: /owes/ }).count()).toBe(0);
    const chip = chipOn(page);
    await chip.waitFor();
    expect(await chip.getAttribute("aria-label")).toBe("Robin owes nothing now, 2 scheduled");
    expect(await chip.innerText()).toBe("");
    expect((await chip.boundingBox())?.width).toBeGreaterThanOrEqual(44);

    await chip.click();
    const section = page.getByRole("region", { name: "Scheduled", exact: true });
    const rows = section.getByRole("link");
    await rows.first().waitFor();
    expect(await rows.count()).toBe(2);
    expect(await rows.nth(0).innerText()).toMatch(
      /^Run the standings\s+\w{3}, \w{3} \d+(, \d{4})?, 8:00 am\s+The league$/,
    );
    expect(await rows.nth(1).innerText()).toMatch(/Plan the finals\s+.*, 2:30 pm\s/);
    expect(await widthOver(page)).toBe(0);
    await rows.nth(0).click();
    const card = page.getByRole("region", { name: "Robin owes: Run the standings" });
    await card.getByText(/^Wakes \w{3}, .*, 8:00 am$/).waitFor();
    await page.getByRole("link", { name: "Back" }).click();
    await rows.first().waitFor();

    // The chat is put away, and the time comes while the page is open.
    await bot("thread", "archive", thread);
    await row.waitFor({ state: "detached" });
    expect(await check()).toEqual([]);
    ahead = 4 * 24 * 60 * MINUTE;
    await page.getByRole("heading", { level: 3, name: /^For less than/ }).waitFor();
    expect(await rows.count()).toBe(1);
    await page.getByRole("link", { name: /^Owed.*: Run the standings/ }).click();
    await card.getByText(/^Woke /).waitFor();
    await page.getByText("Back from the archive: Run the standings is due").waitFor();
    expect(await widthOver(page)).toBe(0);
    expect(desk.app.store.thread(thread, PERSON)).toMatchObject({ archived: null, unread: 0 });
    expect(await check()).toEqual([
      expect.objectContaining({
        key: `desk:${thread}:owed:${id}:wake:1`,
        text: "What you owe, its time has come: Run the standings",
        from_operator: false,
      }),
    ]);
  });
}

test("one that is stale is shown so by the page's own clock, and the loop gets one item each time", async () => {
  const { thread, message } = say("Agree on the colors");
  await bot("post", thread, "--to", message.id, "--owes", "Mix the colors", "Agreed.");
  const id = owedOn(lastIn(thread));
  desk.app.store.markRead(PERSON, thread, desk.app.store.latestCursor());
  const page = await desk.page({ viewport: PHONE });
  await page.clock.install();
  await page.goto(`${desk.url}/chat`);
  const row = page.locator(`main li > a[href="/chat/${thread}"]`);
  await row.getByRole("img", { name: "Robin owes 1 thing here", exact: true }).waitFor();
  expect(await check()).toEqual([]);
  const chip = chipOn(page);
  expect(await chip.getAttribute("data-stale")).toBe("false");

  await page.clock.fastForward(91 * MINUTE);
  await row.getByRole("img", { name: "Robin owes 1 thing here, for 1 h" }).waitFor();
  expect(await row.getByRole("img", { name: /owes/ }).innerText()).toBe("owes 1 · 1 h");
  expect(await chip.getAttribute("aria-label")).toBe("Robin owes 1, 1 past 1 h 30 min");
  expect(await chip.getAttribute("data-stale")).toBe("true");
  await page.goto(`${desk.url}/chat/owed`);
  await page.getByRole("heading", { level: 3, name: "For 1 h 30 min or more" }).waitFor();
  await page.getByRole("link", { name: /^Owed, still open after 1 h: Mix the colors/ }).click();
  const card = page.getByRole("region", { name: "Robin owes: Mix the colors" });
  await card.getByText("Still open after 1 h").waitFor();
  expect(await card.getAttribute("data-stale")).toBe("true");

  ahead = 91 * MINUTE;
  const stale = { from_operator: false, text: "Still owed, 1 h: Mix the colors" };
  for (let i = 0; i < 2; i++) {
    expect(await check()).toEqual([
      expect.objectContaining({ key: `desk:${thread}:owed:${id}:stale:1`, ...stale }),
    ]);
  }
  ahead = 181 * MINUTE;
  expect((await check()).map(({ key }) => key)).toEqual([`desk:${thread}:owed:${id}:stale:2`]);
  expect(desk.app.store.thread(thread, PERSON).unread).toBe(0);
});
