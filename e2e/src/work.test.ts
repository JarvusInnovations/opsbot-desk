import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { DESKTOP, PERSON, PHONE, type RunningDesk, startDesk } from "./desk.ts";

/*
 * The workers the bot started, as the person sees them in a thread and down the list.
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

let keys = 0;
/** Starts work as the bot does, and returns its key. */
function start(thread: string, label: string, message?: string, kind?: string) {
  const ref = `agent-${++keys}`;
  desk.app.store.startWork(thread, { ref, label, message, kind });
  return ref;
}

const MINUTE = 60_000;

test("a card follows its work from the start to the end, without a reload", async () => {
  const { work, store } = desk.app;
  const { thread, message } = say("Show the attachments in the app");
  const page = await desk.page();
  let lists = 0;
  page.on("request", (request) => {
    if (request.url().includes("/api/threads?")) lists += 1;
  });
  // From then on the page hears of changes. Before, it loads everything.
  const live = page.waitForResponse((reply) => reply.url().includes("/api/live"));
  await page.goto(`${desk.url}/chat/${thread}`);
  await page.locator(`#m-${message.id}`).waitFor();
  await live;

  const ref = start(thread, "Builder: attachment viewers", message.id, "builder");
  const under = page.locator(`#m-${message.id} + li`);
  await under.getByText(/^Running, started .+, no step yet$/).waitFor();
  expect(await under.innerText()).toContain("builder");
  await page.waitForTimeout(500);
  const before = lists;
  work.event({ ref, step: "Read server/src/pages.ts" });
  await under.getByText("last: Read server/src/pages.ts").waitFor();
  const height = (await under.boundingBox())?.height;
  for (let i = 0; i < 20; i++) work.event({ ref, step: `Edit ${"client/src/".repeat(8)}${i}.ts` });
  await under.getByText(/Running, started .+, 21 steps/).waitFor();
  await under.getByText("just now").waitFor();
  expect((await under.boundingBox())?.height).toBe(height);
  // Steps never ask for the list again.
  expect(lists).toBe(before);

  work.event({ ref, state: "waiting", link: "https://example.com/app/pull/14/" });
  await under.getByText(/^Waiting, started/).waitFor();
  const link = under.getByRole("link", { name: "example.com/app/pull/14" });
  expect(await link.getAttribute("href")).toBe("https://example.com/app/pull/14/");
  expect(await link.getAttribute("target")).toBe("_blank");

  work.end(ref, "finished", "ready for your review");
  await under.getByText(/finished in 1?\d s, 21 steps: ready for your review/).waitFor();
  expect(await under.locator("svg[data-state=finished]").count()).toBe(1);
  expect(store.thread(thread, PERSON).unread).toBe(0);
  await page.reload();
  await under.getByText(/finished in/).waitFor();
});

test("a card waits on its worker's own work, ends with the report, and runs again on more work", async () => {
  const { work, store } = desk.app;
  const { thread, message } = say("Make the viewers faster");
  const owed = store.owe(thread, { what: "Make them faster" });
  const ref = `agent-${++keys}`;
  store.startWork(thread, {
    ref,
    label: "Builder: faster viewers",
    message: message.id,
    owed: [owed.id],
  });
  // Each a little later than the one before, as the hook has them.
  let time = Date.now();
  const tell = (said: object) =>
    work.event({ ref, at: new Date((time += 10)).toISOString(), ...said });
  const page = await desk.page();
  const live = page.waitForResponse((reply) => reply.url().includes("/api/live"));
  await page.goto(`${desk.url}/chat/${thread}`);
  const card = page.locator(`#m-${message.id} + li`);
  await card.getByText(/^Running, started/).waitFor();
  await live;
  tell({ step: "Bash bun test" });
  await card.getByText("last: Bash bun test").waitFor();
  const height = (await card.boundingBox())?.height;

  tell({ seen: "paused", on: "Full test run", waits: ["b1"] });
  await card.getByText(/^Waiting, started .+, 1 step$/).waitFor();
  await card.getByText("on its own work: Full test run").waitFor();
  // On its own card, and on the one of what it is for, which is under the same message.
  expect(await card.locator("svg[data-state=waiting]").count()).toBe(2);
  expect((await card.boundingBox())?.height).toBe(height);

  tell({ seen: "started" });
  await card.getByText(/^Running, started/).waitFor();
  expect(await card.getByText("given more work").count()).toBe(0);
  const before = new Date(time).toISOString();
  tell({ seen: "reported" });
  await card.getByText(/finished in/).waitFor();

  tell({ seen: "more" });
  await card.getByText(/^given more work \d+:\d\d [ap]m$/).waitFor();
  await card.getByText(/^Running, started/).waitFor();
  await card.getByRole("button", { name: /^For: Make them faster/ }).waitFor();
  // An end from before that closes nothing.
  work.event({ ref, at: before, seen: "ended" });
  tell({ step: "Edit viewers.ts" });
  await card.getByText("last: Edit viewers.ts").waitFor();
  await card.getByText(/^Running, started/).waitFor();
  // It is the same card, and no second one. What it is for stands on that alone.
  expect(await page.getByRole("button", { name: /^For: Make them faster/ }).count()).toBe(1);
  tell({ seen: "reported" });
  await card.getByText(/finished in/).waitFor();
});

test("a row of the list shows open work and how many, and nothing once it ended", async () => {
  const { work } = desk.app;
  const { thread, message } = say("Two things at once");
  desk.app.store.markStage([message.id], "reading");
  await desk.post(thread, { text: "Both are under way." });
  const page = await desk.page();
  await page.goto(`${desk.url}/chat/list`);
  const row = page.locator(`main a[href="/chat/${thread}"]`);
  await row.waitFor();
  expect(await row.getByRole("img").count()).toBe(0);
  const height = (await row.boundingBox())?.height;
  const first = start(thread, "Builder");
  await row.getByRole("img", { name: "1 worker running", exact: true }).waitFor();
  expect(await row.getByRole("img").innerText()).toBe("");
  const second = start(thread, "Reviewer");
  await row.getByRole("img", { name: "2 workers running", exact: true }).waitFor();
  expect(await row.getByRole("img").innerText()).toBe("2");
  expect((await row.boundingBox())?.height).toBe(height);
  work.event({ ref: second, state: "waiting" });
  await row.getByRole("img", { name: "1 of 2 workers running", exact: true }).waitFor();
  work.end(first, "finished");
  work.end(second, "failed");
  await row.getByRole("img").waitFor({ state: "detached" });
});

test("work that took no step for a while says so, by the page's own clock, and a step wakes it", async () => {
  const { work } = desk.app;
  const { thread, message } = say("Something slow");
  await desk.post(thread, { text: "It is under way." });
  const ref = start(thread, "Research: night trains", message.id);
  work.event({ ref, step: "Bash bun test" });
  const page = await desk.page({ viewport: DESKTOP });
  await page.clock.install();
  await page.goto(`${desk.url}/chat/${thread}`);
  const card = page.locator(`#m-${message.id} + li`);
  await card.getByText(/^Running/).waitFor();
  await page.clock.runFor(3 * MINUTE);
  await card.getByText("3 min ago").waitFor();
  await page.clock.runFor(9 * MINUTE);
  await card.getByText(/^No step for 12 min, started/).waitFor();
  expect(await card.locator("svg[data-state=quiet]").count()).toBe(1);
  const row = page.locator(`main a[href="/chat/${thread}"]`);
  await row.getByRole("img", { name: "1 worker running, no step for 12 min" }).waitFor();
});

test("work on no message stands under the latest one, and only what runs moves", async () => {
  const { work } = desk.app;
  const { thread } = say("And this?");
  const answer = await desk.post(thread, { text: "I am looking into it." });
  const ref = start(thread, "Builder");
  for (const motion of [true, false]) {
    const page = await desk.page({ motion });
    await page.goto(`${desk.url}/chat/${thread}`);
    const icon = page.locator(`#m-${answer.id} svg[data-state=running]`);
    await icon.waitFor();
    const moving = await icon.evaluate((svg) => svg.getAnimations({ subtree: true }).length);
    expect(moving > 0).toBe(motion);
  }
  work.end(ref, "stopped", "you asked for it");
  const page = await desk.page({ motion: true });
  await page.goto(`${desk.url}/chat/${thread}`);
  const still = page.locator(`#m-${answer.id} svg[data-state=stopped]`);
  await still.waitFor();
  expect(await still.evaluate((svg) => svg.getAnimations({ subtree: true }).length)).toBe(0);
});

test("a step on a message that is not loaded does not put it at the end", async () => {
  const { work } = desk.app;
  const { thread, message } = say("The first of many");
  const ref = start(thread, "Builder: the long one", message.id);
  for (let i = 0; i < 105; i++) say(`Message ${i}`, thread);
  const page = await desk.page();
  const live = page.waitForResponse((reply) => reply.url().includes("/api/live"));
  await page.goto(`${desk.url}/chat/${thread}`);
  await live;
  await page.getByText("Message 104", { exact: true }).waitFor();
  // What the page loads when the feed is there has to be over, or the step is a part of it.
  await page.waitForTimeout(1000);
  const fetched = page.waitForResponse((reply) => reply.url().endsWith(`/messages/${message.id}`));
  work.event({ ref, step: "Read a.ts" });
  await fetched;
  await page.waitForTimeout(200);
  expect(await page.locator(`#m-${message.id}`).count()).toBe(0);
  while ((await page.locator(`#m-${message.id}`).count()) === 0) {
    await page.getByRole("button", { name: "Show earlier messages" }).click();
    await page.waitForTimeout(200);
  }
  await page.locator(`#m-${message.id} + li`).getByText("last: Read a.ts").waitFor();
});

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`long labels, steps and outcomes fit on ${name}`, async () => {
    const { work } = desk.app;
    const { thread, message } = say("A lot at once");
    const long = "x".repeat(100);
    const running = start(thread, long, message.id, "researcher");
    work.event({ ref: running, step: `Bash ${long}`, link: `https://example.com/${long}${long}` });
    const ended = start(thread, `Builder ${long}`, message.id);
    work.event({ ref: ended, link: `https://example.com/${long}${long}` });
    work.end(ended, "failed", long + long);
    const page = await desk.page({ viewport });
    await page.goto(`${desk.url}/chat/${thread}`);
    await page.locator("svg[data-state=failed]").waitFor();
    const wide = await page
      .getByRole("list", { name: "Conversation" })
      .evaluate((list) => [
        list.scrollWidth - list.clientWidth,
        document.body.scrollWidth - innerWidth,
      ]);
    expect(wide).toEqual([0, 0]);
  });
}
