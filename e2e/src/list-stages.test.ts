import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { PERSON, PHONE, type RunningDesk, startDesk } from "./desk.ts";

/*
 * Where each chat's messages are, at a glance down the list.
 */

setDefaultTimeout(60_000);

let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk();
});
afterEach(() => desk?.closePages());
afterAll(() => desk?.close());

const say = (text: string, thread: string | null = null) =>
  desk.app.store.sendFromPerson({
    person: PERSON,
    thread,
    text,
    files: [],
    sendKey: crypto.randomUUID(),
  });

test("the drawing on a row moves with its message, and gives way to the steps", async () => {
  const { store } = desk.app;
  store.setPresence({ state: "idle" });
  const { thread, message } = say(
    "Is the night train worth it, or is it better to go by day and see the lakes on the way?",
  );
  const page = await desk.page();
  await page.goto(`${desk.url}/chat/list`);
  const row = page.locator(`main a[href="/chat/${thread}"]`);
  const shown = async () => {
    const [all, title] = [
      await row.boundingBox(),
      await row.locator("span.truncate").first().boundingBox(),
    ];
    return { high: all?.height, title: title?.width };
  };
  const shows = async (state: string, words: string) => {
    const icon = row.getByRole("img", { name: words, exact: true });
    await icon.locator(`svg[data-state=${state}]`).waitFor();
    expect(await row.locator("svg[data-state]").count()).toBe(1);
  };
  await shows("sent", "1 message sent");
  const size = await shown();
  store.markStage([message.id], "delivered");
  await shows("delivered", "1 message delivered");
  store.setPresence({ state: "working" });
  store.markStage([message.id], "reading");
  await shows("reading", "1 message being read");
  const { message: second } = say("And the way back?", thread);
  store.markStage([second.id], "delivered");
  await shows("waiting", "1 of 2 messages waiting");
  // Only the bot's state changes here, and no message.
  store.setPresence({ state: "asleep" });
  await shows("waking", "1 of 2 messages waiting, waking Assistant");
  expect(await shown()).toEqual(size);

  await desk.post(thread, { step: "Finding night trains" });
  await row.getByText("Working", { exact: true }).waitFor();
  expect(await row.locator("svg[data-state]").count()).toBe(0);
  expect(await shown()).toEqual(size);
});

test("an answer the bot read and says nothing about comes to rest, on its card and on the row", async () => {
  const { store } = desk.app;
  store.setPresence({ state: "idle" });
  const { thread } = say("Plan the trip");
  const card = { kind: "ask", text: "Which weekend?", why: "The hut fills up." };
  const message = await desk.post(thread, { text: "One question.", cards: [card] });
  const [asked] = message.cards;
  if (asked?.kind !== "ask") throw new Error("There is no ask.");
  store.answerAsk(asked.ask.id, PERSON, { chosen: [], words: "The second" });
  const list = await desk.page({ motion: true });
  await list.goto(`${desk.url}/chat/list`);
  const open = await desk.page({ motion: true });
  await open.goto(`${desk.url}/chat/${thread}`);
  const row = list.locator(`main a[href="/chat/${thread}"] svg[data-state]`);
  const line = open.locator(`#m-${message.id} svg[data-state]`);
  const icons = [row, line];
  const are = async (state: string) => {
    for (const icon of icons) {
      await icon.and(icon.page().locator(`[data-state=${state}]`)).waitFor();
    }
  };
  /** Whether anything in the drawing goes on for good. */
  const isMoving = (icon: (typeof icons)[number]) =>
    icon.evaluate((svg) =>
      svg
        .getAnimations({ subtree: true })
        .some((one) => one.effect?.getTiming().iterations === Infinity),
    );
  store.setPresence({ state: "working" });
  store.markStage([asked.ask.id], "reading");
  await are("reading");
  expect(await Promise.all(icons.map(isMoving))).toEqual([true, true]);

  store.setPresence({ state: "idle" });
  await are("read");
  await open.getByText("Assistant has read this").waitFor();
  // The bot is at work again, on something else.
  store.setPresence({ state: "working", text: "Checking the backups" });
  for (const page of [list, open]) await page.getByText("Checking the backups").waitFor();
  await are("read");
  expect(await Promise.all(icons.map(isMoving))).toEqual([false, false]);

  await desk.asBot(`/api/bot/threads/${thread}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ answers: message.id, text: "The second it is." }),
  });
  for (const icon of icons) await icon.waitFor({ state: "detached" });
});

test("an older answer about the list never takes the place of a newer one", async () => {
  const { store } = desk.app;
  store.setPresence({ state: "working" });
  const { thread, message } = say("Which hut is open in May?");
  const page = await desk.page();
  await page.goto(`${desk.url}/chat/list`);
  const icon = page.locator(`main a[href="/chat/${thread}"] svg[data-state]`);
  await icon.waitFor();
  // The next answer is read now and arrives after the one that follows it.
  const { promise: held, resolve: release } = Promise.withResolvers<void>();
  const { promise: read, resolve: isRead } = Promise.withResolvers<void>();
  const { promise: late, resolve: arrived } = Promise.withResolvers<void>();
  let first = true;
  await page.route("**/api/threads?*", async (route) => {
    if (!first) return route.continue();
    first = false;
    const response = await route.fetch();
    isRead();
    await held;
    await route.fulfill({ response });
    arrived();
  });
  store.markStage([message.id], "delivered");
  await read;
  store.markStage([message.id], "reading");
  const reading = page.locator(`main a[href="/chat/${thread}"] svg[data-state=reading]`);
  await reading.waitFor();
  release();
  await late;
  await page.waitForTimeout(200);
  expect(await reading.count()).toBe(1);
});

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", { width: 1280, height: 900 }],
] as const) {
  test(`chats in every stage fit on ${name}, in both schemes`, async () => {
    const { store } = desk.app;
    store.setPresence({ state: "working", text: "Checking the backups" });
    const answered = say("Is the old bike rack still for sale?");
    await desk.post(answered.thread, { text: "It is. You last mentioned it in June." });
    const begun = say("Book the hut for the second weekend");
    await desk.post(begun.thread, { step: "Opening the hut’s page" });
    const reading = say("The legend covers the trail on small phones, and the paths under it");
    store.markStage([reading.message.id], "reading");
    const both = say("Plan the week’s meals");
    store.markStage([both.message.id], "reading");
    store.markStage([say("Without mushrooms, please", both.thread).message.id], "delivered");
    const several = await desk.startThread({ title: "Backups", text: "All is well." });
    for (const text of ["Since when?", "And the photos?"]) {
      store.markStage([say(text, several.thread).message.id], "delivered");
    }
    const sent = say("What is the weather on Saturday?");

    const page = await desk.page({ viewport });
    await page.goto(`${desk.url}/chat/list`);
    const rowOf = (thread: string) => page.locator(`main a[href="/chat/${thread}"]`);
    for (const [thread, words] of [
      [sent.thread, "1 message sent"],
      [several.thread, "2 messages waiting"],
      [both.thread, "1 of 2 messages waiting"],
      [reading.thread, "1 message being read"],
    ] as const) {
      await rowOf(thread).getByRole("img", { name: words, exact: true }).waitFor();
    }
    for (const { thread } of [answered, begun]) {
      expect(await rowOf(thread).getByRole("img").count()).toBe(0);
    }
    const row = rowOf(several.thread);
    if (viewport === PHONE) {
      await row.focus();
    } else {
      await row.click();
      await page.locator('main a[aria-current="page"]').waitFor();
    }
    const [box, icon, other] = [
      await row.boundingBox(),
      await row.getByRole("img", { name: "2 messages waiting" }).boundingBox(),
      await rowOf(answered.thread).boundingBox(),
    ];
    expect(icon?.width).toBe(16);
    expect(box?.height).toBe(other?.height ?? 0);
    expect((box?.y ?? 0) + (box?.height ?? 0)).toBeGreaterThan((icon?.y ?? 0) + 16 + 4);
    const main = page.getByRole("main");
    expect(await main.evaluate((list) => list.scrollWidth - list.clientWidth)).toBe(0);
    if (process.env.DESK_E2E_SHOTS) {
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        const size = `${viewport.width}x${viewport.height}`;
        const path = `${process.env.DESK_E2E_SHOTS}/list-stages-${size}-${colorScheme}.png`;
        await page.screenshot({ path });
      }
    }
  });
}

test("the drawings in the list stand still when asked to", async () => {
  const { store } = desk.app;
  store.setPresence({ state: "working" });
  const { thread, message } = say("Which train?");
  store.markStage([message.id], "delivered");
  for (const motion of [true, false]) {
    const page = await desk.page({ motion });
    await page.goto(`${desk.url}/chat/list`);
    const icon = page.locator(`main a[href="/chat/${thread}"] svg[data-state=waiting]`);
    await icon.waitFor();
    const moving = await icon.evaluate((svg) => svg.getAnimations({ subtree: true }).length);
    expect(moving > 0).toBe(motion);
  }
});
