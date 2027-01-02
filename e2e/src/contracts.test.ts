import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, rmSync } from "node:fs";
import type { Page } from "playwright";
import { BotRepository, task } from "../../server/test/bot-repository.ts";
import { DESKTOP, PERSON, PHONE, type RunningDesk, passUndo, sendNow, startDesk } from "./desk.ts";

/*
 * The bot's tasks where they are: a repository with a remote, of which the server has a clone. What
 * the person does is in the remote, as a commit of theirs.
 */

setDefaultTimeout(90_000);

const open = (id: string, title: string, more = {}) => ({
  [`tasks/open/${id}.md`]: task({ id, title, state: "open", source: "a letter", ...more }),
});
let bot: BotRepository;
let desk: RunningDesk;
beforeAll(async () => {
  bot = new BotRepository();
  desk = await startDesk({ repo: bot.origin });
});
afterEach(() => desk?.closePages());
afterAll(async () => {
  await desk?.close();
  rmSync(bot.dir, { recursive: true, force: true });
});

const inRemote = (path: string) => {
  try {
    return bot.remote("show", `main:${path}`);
  } catch {
    return null;
  }
};
async function until(holds: () => boolean) {
  for (let i = 0; i < 400 && !holds(); i++) await Bun.sleep(50);
  expect(holds()).toBe(true);
}
/** The bot pushes these and nothing else, and the server has read them. */
async function given(files: Record<string, string>) {
  bot.git("pull", "-q", "--ff-only");
  const old = bot.git("ls-files", "tasks").split("\n").filter(Boolean);
  bot.save({ ...Object.fromEntries(old.map((path) => [path, null])), ...files });
  await desk.app.records.sync();
}
const tasksOn = (page: Page) => page.getByRole("region", { name: "Tasks" });
const settle = (page: Page) => page.evaluate(() => document.body.scrollWidth - innerWidth);

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`on ${name}, Done on a task is written to the task, and its row is gone`, async () => {
    await given({
      ...open("call-the-hut", "Call the hut"),
      ...open("pay-the-club", "Pay the club", { due: "2030-01-09" }),
    });
    const before = bot.remote("rev-parse", "main");
    const page = await desk.page({ viewport, clock: true });
    await page.goto(`${desk.url}/chat/needs-you`);
    const tasks = tasksOn(page);
    await tasks.getByText("Pay the club").waitFor();
    expect(await tasks.getByRole("listitem").count()).toBe(2);
    await tasks.getByRole("button", { name: "Done: Call the hut" }).click();
    await sendNow(page);
    await tasks.getByText("Call the hut").waitFor({ state: "detached" });
    // Nothing is waited for: it is not “sent”, it is done.
    expect(await page.getByText("Sent to Assistant").count()).toBe(0);
    await page.getByRole("heading", { level: 2, name: "Needs you 1" }).waitFor();

    await until(() => inRemote("tasks/done/call-the-hut.md") !== null);
    const text = inRemote("tasks/done/call-the-hut.md");
    expect(text).toContain('state = "done"');
    expect(text).toContain('source = "a letter"');
    expect(inRemote("tasks/open/call-the-hut.md")).toBeNull();
    expect(bot.remote("log", "--format=%ae %s", `${before}..main`)).toBe(
      `${PERSON} desk: done in tasks: Call the hut`,
    );
    expect(await settle(page)).toBe(0);

    // What the bot pushes is there without a reload.
    bot.git("pull", "-q", "--ff-only");
    bot.save(open("buy-rope", "Buy rope"));
    await desk.app.records.sync();
    await tasks.getByText("Buy rope").waitFor();
  });

  test(`on ${name}, a Done on the front page is written once it cannot be undone, and not before`, async () => {
    const title = `Air the tent, on ${name}`;
    await given({
      ...open("air-the-tent", title, { rank: 1 }),
      ...open("pay-the-club", "Pay the club", { rank: 2 }),
    });
    const before = bot.remote("rev-parse", "main");
    const acts = () => desk.app.store.acts.open().length;
    const page = await desk.page({ viewport, clock: true });
    await page.goto(desk.url);
    const now = page.getByRole("region", { name: "Now" });
    const done = now.getByRole("button", { name: `Done: ${title}` });
    const undo = now.getByRole("button", { name: `Undo: ${title}` });
    await done.click();
    await undo.click();
    await done.waitFor();
    // Leaving the page takes it back as well.
    await done.click();
    await undo.waitFor();
    await page.getByRole("link", { name: "See it in the list" }).click();
    await page.getByRole("button", { name: `Done: ${title}` }).waitFor();
    // Longer than a Done is held.
    expect(await passUndo(page)).toEqual([]);
    await desk.app.records.sync();
    expect([acts(), bot.remote("rev-parse", "main")]).toEqual([0, before]);

    await page.goto(desk.url);
    await done.click();
    // The next one is in its place, and the other is among what was done today.
    await sendNow(page);
    await now.getByText("Pay the club").waitFor();
    await page.getByRole("button", { name: /done today/ }).click();
    await page.getByText(`Done: ${title}`).waitFor();
    await until(() => inRemote("tasks/done/air-the-tent.md") !== null);
    expect(bot.remote("log", "--format=%ae %s", `${before}..main`)).toBe(
      `${PERSON} desk: done in tasks: ${title}`,
    );
  });

  test(`on ${name}, a Done that is not saved with the bot yet says so until it is`, async () => {
    await given(open("call-the-hut", "Call the hut"));
    const page = await desk.page({ viewport, clock: true });
    await page.goto(desk.url);
    const now = page.getByRole("region", { name: "Now" });
    await now.getByText("Call the hut").waitFor();
    bot.down();
    try {
      await now.getByRole("button", { name: /^Done/ }).first().click();
      const notice = page.getByRole("status").filter({ hasText: "not saved with Assistant yet" });
      await sendNow(page);
      await notice.waitFor({ timeout: 20_000 });
      expect(await notice.innerText()).toContain("It is tried again by itself.");
      // The task is done all the same.
      await now.getByText("Nothing needs you").waitFor();
      expect(await settle(page)).toBe(0);
      await page.goto(`${desk.url}/chat/needs-you`);
      await tasksOn(page).getByText("not saved with Assistant yet").waitFor();
      await page.goto(desk.url);
      await notice.waitFor();
      bot.up();
      await desk.app.records.sync();
      await notice.waitFor({ state: "detached" });
    } finally {
      if (!existsSync(bot.origin)) bot.up();
    }
    await until(() => inRemote("tasks/done/call-the-hut.md") !== null);
  });
}

test("a sheet that does not fit says that it is not set up, and why", async () => {
  await given(open("call-the-hut", "Call the hut"));
  const fits = bot.git("show", "HEAD:.gitsheets/tasks.toml");
  bot.save({ ".gitsheets/tasks.toml": fits.replaceAll("done_note", "words") });
  await desk.app.records.sync();
  const page = await desk.page();
  await page.goto(`${desk.url}/chat/needs-you`);
  const tasks = tasksOn(page);
  await tasks.getByText("Tasks are not set up. The task contract does not fit").waitFor();
  expect(await tasks.getByRole("listitem").count()).toBe(0);
  bot.save({ ".gitsheets/tasks.toml": fits });
  await desk.app.records.sync();
  await tasks.getByText("Call the hut").waitFor();
});
