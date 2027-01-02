import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Message } from "../../server/src/api.ts";
import { DESKTOP, PERSON, PHONE, type RunningDesk, sendNow, startDesk } from "./desk.ts";

/*
 * Choices the bot made, confirmed at once or changed line by line on their card, and what the bot's
 * own check then lists.
 */

setDefaultTimeout(60_000);

const SKILL = join(import.meta.dir, "../../skills/opsbot-desk");
let desk: RunningDesk;
let bot = "";
beforeAll(async () => {
  desk = await startDesk();
  bot = join(desk.dir, "bot");
  mkdirSync(bot);
  const settings = {
    person: PERSON,
    host: new URL(desk.url).host,
    port: Number(new URL(desk.direct).port),
    data_dir: desk.config.dataDir,
    wake_file: desk.config.wakeFile,
  };
  writeFileSync(
    join(bot, "opsbot.json"),
    JSON.stringify({ name: "examplebot", streams: { desk: settings } }),
  );
});
afterEach(() => desk?.closePages());
afterAll(() => desk?.close());

/** What the bot's check lists of this thread's answer. */
async function itemOf(thread: string) {
  const child = Bun.spawn([join(SKILL, "templates/heartbeat.d/24-desk")], {
    cwd: bot,
    env: { ...process.env, OPSBOT_ROOT: bot, OPSBOT_DESK_SKILL: SKILL },
    stdout: "pipe",
    stderr: "inherit",
  });
  const out = await new Response(child.stdout).text();
  expect(await child.exited).toBe(0);
  return out
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .find(({ key }) => key.startsWith(`desk:${thread}:decisions:`));
}

const LONG =
  "It is the color on the signs along the way, and it can be told from the rivers and from the roads also by people who do not see red and green apart.";
const SIX = {
  kind: "decisions",
  title: "Six choices the new map made",
  why: "The map is drawn, and these were open.",
  blocks: "Sending it to the printer",
  if_silent: "I go on with the back.",
  items: [
    { statement: "The trail is red", detail: LONG, alternative: "Blue, as on the old map" },
    { statement: "North is at the top" },
    { statement: "Huts have no phone numbers" },
    { statement: "The legend is at the bottom left", alternative: "At the top right" },
    { statement: "Heights are in meters" },
    { statement: "It folds to the size of a pocket" },
  ],
};

async function given(card: object, name: string, viewport = PHONE) {
  const { store } = desk.app;
  const { thread } = store.sendFromPerson({
    person: PERSON,
    thread: null,
    text: "Draw the map",
    files: [],
    sendKey: crypto.randomUUID(),
  });
  const message = (await desk.post(thread, { text: "It is drawn.", cards: [card] })) as Message;
  const page = await desk.page({ viewport, clock: true });
  await page.goto(`${desk.url}/chat/${thread}`);
  const region = page.getByRole("region", { name });
  await region.waitFor();
  const button = (label: string) => region.getByRole("button", { name: label, exact: true });
  const needs = (words: string) =>
    page.getByRole("button", { name: `Open items: ${words}`, exact: true }).waitFor();
  return { thread, message, page, card: region, button, needs };
}
const CARD = `To confirm: ${SIX.title}`;

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`on ${name}, six are confirmed with one tap`, async () => {
    const { thread, page, card, button, needs } = await given(SIX, CARD, viewport);
    await needs("1, 1 thing needs you");
    expect(await card.getByRole("button", { name: /^\d\. .+: keep$/ }).count()).toBe(6);
    await button("Confirm all").click();
    await card.getByText("Confirming all 6.").waitFor();
    await sendNow(page);
    await card.getByText(/^You confirmed all 6, /).waitFor();
    await needs("none");
    expect(desk.app.store.thread(thread, PERSON).needs).toBeNull();
    expect(await card.getByRole("button").count()).toBe(0);
    expect(await itemOf(thread)).toMatchObject({
      text: "Confirmed all 6.",
      decisions: { kept: [1, 2, 3, 4, 5, 6], changed: [] },
    });
  });

  test(`on ${name}, two are changed in the person's words, and the bot's item lists them`, async () => {
    const { thread, message, page, card, button, needs } = await given(SIX, CARD, viewport);
    await button("3. Huts have no phone numbers: keep").click();
    // Words are needed here, so the box has the focus.
    const huts = card.getByRole("textbox", { name: "What instead of 3?" });
    await page.waitForFunction(() => document.activeElement instanceof HTMLInputElement);
    await button("Send: keep 5, change 1").click({ force: true });
    await card.getByText("Say what you want instead of 3.").waitFor();
    expect(await huts.getAttribute("aria-invalid")).toBe("true");
    await huts.fill("Only for the open ones");
    await huts.press("Enter");
    expect(await button("Undo").count()).toBe(0);
    await button("4. The legend is at the bottom left: keep").click();
    await card.getByText("Instead: At the top right").waitFor();
    await card.getByRole("textbox", { name: "What instead of 4?" }).fill("On the back");
    await button("Send: keep 4, change 2").click();
    await button("Undo").click();
    expect(await huts.inputValue()).toBe("Only for the open ones");
    await button("Send: keep 4, change 2").click();
    await sendNow(page);
    await card.getByText(/^You kept 4 and changed 2, /).waitFor();
    await needs("none");
    const [huttext, legend] = [SIX.items[2], SIX.items[3]];
    expect(await itemOf(thread)).toMatchObject({
      text: "Kept 1, 2, 5, 6. Changed 3: Only for the open ones. Changed 4: On the back.",
      reply: `${thread} --to ${message.id}`,
      decisions: {
        kept: [1, 2, 5, 6],
        changed: [
          { n: 3, statement: huttext?.statement, words: "Only for the open ones" },
          { n: 4, statement: legend?.statement, words: "On the back" },
        ],
      },
    });
    await page.reload();
    await card.getByText("Only for the open ones").waitFor();
  });

  test(`on ${name}, an ask with nothing ticked says why it waits, or is sent where it may be`, async () => {
    const extras = {
      kind: "ask",
      text: "Which extras?",
      why: "They can be added now.",
      options: [{ label: "A cover" }, { label: "A case" }],
      multi: true,
    };
    const strict = await given(extras, "Question: Which extras?", viewport);
    await strict.card.getByText("Tick at least one, or use your own words.").waitFor();
    expect(await strict.button("Answer").isDisabled()).toBe(true);
    await strict.card.getByRole("checkbox", { name: "A case" }).check();
    await strict.button("Answer with 1").waitFor();
    const loose = await given({ ...extras, allow_none: true }, "Question: Which extras?", viewport);
    await loose.button("Answer: none of these").click();
    await loose.card.getByText("Answering with none of these.").waitFor();
    await sendNow(loose.page);
    await loose.card.getByText(/^Answered, /).waitFor();
    await loose.needs("none");
  });

  test(`on ${name}, every control is large enough, and nothing widens the page`, async () => {
    const wide = "x".repeat(200);
    const items = [...SIX.items, { statement: wide, detail: wide, alternative: wide }];
    const { page, card } = await given({ ...SIX, items }, CARD, viewport);
    await card.getByRole("button", { name: `7. ${wide}: keep` }).click();
    const boxes = await card.getByRole("button").evaluateAll((all) =>
      all
        .map((button) => button.getBoundingClientRect())
        .filter(({ width }) => width > 0)
        .map(({ width, height }) => Math.min(width, height)),
    );
    expect(Math.min(...boxes)).toBeGreaterThanOrEqual(44);
    const over = await page
      .getByRole("list", { name: "Conversation" })
      .evaluate((list) => [
        list.scrollWidth - list.clientWidth,
        document.body.scrollWidth - innerWidth,
      ]);
    expect(over).toEqual([0, 0]);
    // A long detail is one line on a phone until it is tapped.
    const more = card.getByRole("button", { name: LONG });
    expect(await more.count()).toBe(viewport === PHONE ? 1 : 0);
    if (viewport === PHONE) {
      const before = (await more.boundingBox())?.height ?? 0;
      await more.click();
      expect((await more.boundingBox())?.height ?? 0).toBeGreaterThan(before);
    }
  });
}

test("with the keyboard, space flips a line, Escape in its box flips it back, and Enter sends nothing", async () => {
  const { page, card, button } = await given(SIX, CARD, DESKTOP);
  const named = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
  await button("1. The trail is red: keep").focus();
  await page.keyboard.press("Tab");
  expect(await named()).toBe("2. North is at the top: keep");
  await page.keyboard.press("Space");
  await card.getByRole("textbox", { name: "What instead of 2?" }).waitFor();
  expect(await named()).toBe("What instead of 2?");
  await page.keyboard.type("East");
  await page.keyboard.press("Enter");
  expect(await named()).toBe("What instead of 2?");
  await page.keyboard.press("Escape");
  expect(await named()).toBe("2. North is at the top: keep");
  await button("Confirm all").waitFor();
  // What was typed is still there when the line is flipped again.
  await page.keyboard.press("Space");
  expect(await card.getByRole("textbox", { name: "What instead of 2?" }).inputValue()).toBe("East");
  // One with something offered instead leaves the focus where it is.
  await button("1. The trail is red: keep").focus();
  await page.keyboard.press("Space");
  await card.getByText("Instead: Blue, as on the old map").waitFor();
  expect(await named()).toBe("1. The trail is red: change");
});

test("it is in the drawer and in what needs the person, and the bot can withdraw it", async () => {
  const { message, page, card } = await given(SIX, CARD, DESKTOP);
  const list = await page.context().newPage();
  await list.goto(`${desk.url}/chat/needs-you`);
  // Other tests left choices with the same words.
  const row = list.locator(`a[data-row="${message.cards[0]?.id}"]`);
  await row.waitFor();
  await page.getByRole("button", { name: /^Open items: / }).click();
  await page
    .getByRole("complementary", { name: "Open items" })
    .getByRole("button", { name: /^To confirm, 6 choices: Six choices/ })
    .waitFor();
  const [put] = message.cards;
  if (put?.kind !== "decisions") throw new Error("There are no decisions.");
  desk.app.store.withdrawDecisions(put.decisions.id, "You settled these above");
  await card.getByText(/^Withdrawn, .+: You settled these above$/).waitFor();
  await page.getByRole("button", { name: "Open items: none" }).waitFor();
  await row.waitFor({ state: "detached" });
  expect(await card.getByRole("button").count()).toBe(0);
});
