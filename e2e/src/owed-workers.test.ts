import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Locator, Page } from "playwright";
import { DESKTOP, PERSON, PHONE, type RunningDesk, startDesk } from "./desk.ts";

/* The workers at what the bot owes, linked with the bot's own command and followed from card to card. */

setDefaultTimeout(60_000);

const SKILL = join(import.meta.dir, "../../skills/opsbot-desk");
const WHAT = "Write the title section into the grid spec";
let desk: RunningDesk;
let root: string;
beforeAll(async () => {
  desk = await startDesk({ env: { DESK_BOT_NAME: "Robin" } });
  root = mkdtempSync(join(tmpdir(), "desk-owed-workers-"));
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
afterEach(async () => {
  await desk?.closePages();
  for (const { card } of desk.app.store.owing().items) {
    if (card.kind === "owed") {
      desk.app.store.settleOwed(card.owed.id, { state: "dropped", words: "The test is over" });
    }
  }
});
afterAll(async () => {
  await desk?.close();
  rmSync(root, { recursive: true, force: true });
});

/** Runs the bot's command and returns what it printed. The first words are split at the spaces. */
async function bot(words: string, ...quoted: string[]) {
  const args = [...words.split(" "), ...quoted];
  const child = Bun.spawn([join(SKILL, "scripts/opsbot-desk"), ...args], {
    cwd: root,
    env: { ...process.env, OPSBOT_ROOT: root, OPSBOT_DESK_SKILL: SKILL },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (code !== 0) throw new Error(`${args.join(" ")}: ${out}${err}`);
  return out;
}
const say = (text: string, thread: string | null = null) =>
  desk.app.store.sendFromPerson({
    person: PERSON,
    thread,
    text,
    files: [],
    sendKey: crypto.randomUUID(),
  });
/** The bot owes this in a new chat. Enough is said after it that its card and a later one are never both in view. */
async function promise(title: string) {
  const { thread, message } = say(title);
  const out = await bot(`post ${thread} --to ${message.id} --owes`, WHAT, "I write it next.");
  const owed = /^ {2}([0-9a-f]{20}),/m.exec(out)?.[1] ?? "";
  for (let i = 1; i <= 12; i++) say(`More about it, part ${i}.\n\nAnd a second line.`, thread);
  return { thread, owed };
}
const isLit = (page: Page, text: string) =>
  page.locator("div[id^=c-].outline-ink", { hasText: text }).waitFor();
const hasFocus = (at: Locator) => at.evaluate((element) => element === document.activeElement);
const isInView = (at: Locator) =>
  at.evaluate((element) => {
    const { top, bottom } = element.getBoundingClientRect();
    return top >= 0 && bottom <= innerHeight;
  });

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`on ${name}, a promise shows its worker, and a tap leads to it and back`, async () => {
    const { thread, owed } = await promise("Agree on the grid");
    const ref = `agent-${viewport.width}`;
    const page = await desk.page({ viewport });
    await page.goto(`${desk.url}/chat/owed`);
    const row = page.getByRole("link", { name: new RegExp(`^Owed: ${WHAT}\\.`) });
    await row.waitFor();
    const chip = page.getByRole("link", { name: new RegExp(`on ${WHAT}: `) });
    expect(await chip.count()).toBe(0);
    const before = await row.boundingBox();

    // The link shows without a reload.
    const label = "Builder: the title section";
    await bot(`work start ${thread} --kind builder --ref ${ref} --owed ${owed} --label`, label);
    await page
      .getByRole("link", { name: `Open the builder working on ${WHAT}: 1 builder running` })
      .waitFor();
    expect(await chip.innerText()).toBe("1 builder running");
    expect(await chip.getAttribute("data-state")).toBe("running");
    const whole = await row.boundingBox();
    expect(Math.abs((whole?.height ?? 0) - (before?.height ?? 0))).toBeLessThanOrEqual(6);
    expect(whole?.height ?? 99).toBeLessThanOrEqual(70);
    expect(await page.evaluate(() => document.body.scrollWidth - innerWidth)).toBe(0);
    // A finger above the chip still gets it, and one beside it gets the row.
    const box = await chip.boundingBox();
    const at = (x: number, y: number) =>
      page.evaluate(
        ([left, top]) =>
          document
            .elementFromPoint(left ?? 0, top ?? 0)
            ?.closest("a")
            ?.getAttribute("aria-label"),
        [x, y],
      );
    const middle = (box?.x ?? 0) + (box?.width ?? 0) / 2;
    const bottom = (whole?.y ?? 0) + (whole?.height ?? 0);
    expect(await at(middle, bottom - 42)).toStartWith("Open the builder");
    expect(await at(middle, bottom - 2)).toStartWith("Open the builder");
    expect(await at((box?.x ?? 0) - 30, (box?.y ?? 0) + 5)).toStartWith("Owed: ");

    // By keyboard the chip comes after its row, and leads to the card of the worker.
    await row.focus();
    await page.keyboard.press("Tab");
    expect(await hasFocus(chip)).toBe(true);
    await page.keyboard.press("Enter");
    await isLit(page, label);
    const work = page.locator("div[id^=c-]", { hasText: "Running, started" });
    expect(await isInView(work)).toBe(true);
    expect(await hasFocus(work)).toBe(true);

    // From there to what it is for, and from that to the worker again, as the drawer leads.
    const reason = work.getByRole("button", { name: `For: ${WHAT}. Open what Robin owes` });
    expect((await reason.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await reason.click();
    await isLit(page, "Robin owes");
    const card = page.getByRole("region", { name: `Robin owes: ${WHAT}` });
    expect(await isInView(card)).toBe(true);
    const line = card.getByRole("button", { name: `Open the builder working on ${WHAT}` });
    expect((await line.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    expect(await line.innerText()).toMatch(/Builder: the title section\s*(· )?running/);
    await line.click();
    await isLit(page, label);
    expect(await isInView(work)).toBe(true);

    await page.getByRole("link", { name: "Back" }).click();
    await page.waitForURL(`${desk.url}/chat/owed`);
    await chip.waitFor();
    expect(await hasFocus(chip)).toBe(true);

    // It ends, and what is owed is still owed.
    await bot(`work end --ref ${ref} --state finished --outcome`, "Ready to read");
    await page
      .getByRole("link", { name: `Open the builder that worked on ${WHAT}: builder finished` })
      .waitFor();
    expect(await chip.getAttribute("data-state")).toBe("finished");
    expect(desk.app.store.owing().count).toBe(1);
    await row.click();
    await isLit(page, "Robin owes");
    await card.getByText("finished: Ready to read").waitFor();
    await card.getByRole("button", { name: `Nudge: ${WHAT}` }).waitFor();

    await bot(`work unlink --ref ${ref} --owed ${owed}`);
    await card.getByRole("button", { name: /^Open the builder/ }).waitFor({ state: "detached" });
    await card.waitFor();
  });
}

test("a jump into an archived thread opens it and leaves it archived", async () => {
  const { thread, owed } = await promise("An old one");
  await bot(`work start ${thread} --ref agent-old --owed ${owed} --label`, "Builder: the old one");
  const { store } = desk.app;
  store.archiveThread(thread, "person", { person: PERSON, after: store.latestCursor() });
  const page = await desk.page({ viewport: PHONE });
  await page.goto(`${desk.url}/chat/owed`);
  await page.getByRole("link", { name: /: 1 worker running$/ }).click();
  await isLit(page, "Builder: the old one");
  await page
    .getByText(/^Archived/)
    .filter({ visible: true })
    .first()
    .waitFor();
  expect(store.thread(thread, PERSON).archived).not.toBeNull();
});

test("the drawing moves only while someone is at it, and not with reduced motion", async () => {
  const { thread, owed } = await promise("The colors");
  await bot(`work start ${thread} --ref agent-m --owed ${owed} --label`, "Builder");
  const moving = (page: Page) =>
    page
      .locator("a[data-state]")
      .first()
      .evaluate((chip) =>
        chip
          .getAnimations({ subtree: true })
          .some(({ effect }) => effect?.getTiming().iterations === Number.POSITIVE_INFINITY),
      );
  const pages = [await desk.page({ motion: true }), await desk.page()] as const;
  for (const page of pages) {
    await page.goto(`${desk.url}/chat/owed`);
    await page.getByText("1 worker running").waitFor();
  }
  expect([await moving(pages[0]), await moving(pages[1])]).toEqual([true, false]);
  await bot("work end --ref agent-m --state failed --outcome", "No colors");
  await pages[0].getByText("worker failed").waitFor();
  expect(await moving(pages[0])).toBe(false);
});
