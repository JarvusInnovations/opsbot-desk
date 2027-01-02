import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Message } from "../../server/src/api.ts";
import { TOKEN, fakeGitHub } from "../../server/test/fake-github.ts";
import { DESKTOP, PERSON, PHONE, type RunningDesk, startDesk } from "./desk.ts";

/*
 * Pull requests and issues named in a chat, and the bot's asks, as the person sees them. GitHub is
 * a stand-in on this machine.
 */

setDefaultTimeout(60_000);

const { github, stop } = fakeGitHub();
let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk({
    env: { DESK_GITHUB_TOKEN: TOKEN, DESK_REPO_TAGS: "example/trail=TRAIL" },
    githubApi: github.api,
  });
});
afterEach(() => desk?.closePages());
afterAll(async () => {
  await desk?.close();
  stop();
});

const say = (text: string, thread: string | null = null) =>
  desk.app.store.sendFromPerson({
    person: PERSON,
    thread,
    text,
    files: [],
    sendKey: crypto.randomUUID(),
  });
const pullAt = (n: number) => `https://github.com/example/trail/pull/${n}`;

/** Has the server ask for an item again now, which it would do within a minute. */
async function askAgain(thread: string) {
  const { store, references } = desk.app;
  for (const { id } of store.references.ofThread(thread)) {
    const facts = { ...store.references.get(id) } as Parameters<typeof store.references.record>[1];
    const { type, state, title, checks, review, opened_at } = facts;
    store.references.record(id, { type, state, title, checks, review, opened_at }, {}, () => 0);
  }
  await references.look();
}

test("an address is short at once, gets its state live, and its card follows it to the end", async () => {
  github.pulls.set("example/trail#12", { title: "Night colors", statuses: "pending" });
  const { thread } = say("Is it ready?");
  await desk.post(thread, { text: "Soon." });
  const page = await desk.page();
  const outside: string[] = [];
  page.on("request", (request) => {
    if (!request.url().startsWith(desk.url)) outside.push(request.url());
  });
  await page.goto(`${desk.url}/chat/${thread}`);
  await page.getByRole("textbox", { name: "Write back" }).fill(`And ${pullAt(12)}#issuecomment-1?`);
  await page.getByRole("button", { name: "Send" }).click();
  const link = page.getByRole("link", {
    name: /^Pull request, Open, Checks running: TRAIL.PR#12$/,
  });
  await link.waitFor();
  expect(await link.getAttribute("href")).toBe(`${pullAt(12)}#issuecomment-1`);
  const card = page.getByRole("link", {
    name: "Night colors. TRAIL PR#12, Open, Checks running",
    exact: true,
  });
  await card.waitFor();
  expect(await card.getAttribute("href")).toBe(pullAt(12));

  // Named again, it is a link and no second card.
  await desk.post(thread, { text: `[The colors](${pullAt(12)}) are nearly done.` });
  await page.getByRole("link", { name: /The colors$/ }).waitFor();
  expect(await card.count()).toBe(1);

  const unread = desk.app.store.thread(thread, PERSON).unread;
  github.pulls.set("example/trail#12", { title: "Night colors", state: "closed", merged: true });
  await askAgain(thread);
  await page
    .getByRole("link", { name: "Night colors. TRAIL PR#12, Merged", exact: true })
    .waitFor();
  await page.getByRole("link", { name: /^Pull request, Merged: TRAIL.PR#12$/ }).waitFor();
  await page.getByRole("link", { name: /^Pull request, Merged: The colors$/ }).waitFor();
  expect(desk.app.store.thread(thread, PERSON).unread).toBe(unread);
  // The page itself never asks GitHub.
  expect(outside).toEqual([]);
});

test("a card lists its checks while one runs or has failed, and no longer once all passed", async () => {
  const build = (status: string, conclusion: string | null = null) =>
    github.pulls.set("example/trail#30", {
      title: "Offline tiles",
      runs: [
        { name: "Lint", status: "completed", conclusion: "success" },
        {
          name: `Build ${"the whole map ".repeat(6)}`,
          status,
          conclusion,
          html_url: "https://github.com/example/trail/runs/30",
        },
      ],
    });
  build("queued");
  const { thread } = say(pullAt(30));
  await desk.app.references.look();
  const page = await desk.page({ motion: true });
  await page.goto(`${desk.url}/chat/${thread}`);
  const list = page.getByRole("list", { name: "Checks" });
  const row = (state: string) =>
    list.getByRole("listitem").filter({ hasText: new RegExp(`Build .*: ${state}$`) });
  await row("queued").waitFor();
  expect(await list.getByRole("listitem").first().innerText()).toContain("Build");
  const box = await row("queued").boundingBox();
  // On one line and inside the card, and as close to the next as with a mouse.
  expect(box?.height).toBeLessThan(20);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThan(PHONE.width);
  // No line is a target for a finger. The whole list is one.
  expect(await list.getByRole("link").count()).toBe(0);
  const whole = page.getByRole("link").filter({ has: list });
  expect(await whole.getAttribute("href")).toBe(`${pullAt(30)}/checks`);
  expect((await whole.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  const { unread } = desk.app.store.thread(thread, PERSON);

  const next = async (status: string, conclusion: string | null = null) => {
    build(status, conclusion);
    await askAgain(thread);
  };
  await next("in_progress");
  await row("running").waitFor();
  const motion = () =>
    page.locator('[data-check="running"] g').evaluate((g) => getComputedStyle(g).animationName);
  expect(await motion()).toBe("gear");
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await motion()).toBe("none");
  await next("completed", "failure");
  await row("failed").waitFor();
  await page.reload();
  await row("failed").waitFor();
  await next("completed", "success");
  await page.getByText(/Open · Checks passing/).waitFor();
  expect(await list.count()).toBe(0);
  expect(desk.app.store.thread(thread, PERSON).unread).toBe(unread);

  // With a mouse each line leads to its own check.
  await next("in_progress");
  const wide = await desk.page({ viewport: DESKTOP });
  await wide.goto(`${desk.url}/chat/${thread}`);
  const line = wide.getByRole("list", { name: "Checks" }).getByRole("link");
  await line.waitFor();
  expect((await line.boundingBox())?.height).toBeLessThan(20);
  expect(await line.getAttribute("href")).toBe("https://github.com/example/trail/runs/30");
  expect(await wide.locator('a[href$="/checks"]').count()).toBe(0);
});

const WEEKEND = {
  kind: "ask",
  text: "Which weekend?",
  why: "The hut opens its book on Monday.",
  if_silent: "I book the second.",
  options: [{ label: "The first", leads: "Two beds" }, { label: "The second" }],
  recommended: 2,
};

async function asked(...cards: object[]) {
  const { thread } = say("Plan the trip");
  const message = (await desk.post(thread, { text: "First:", cards })) as Message;
  const page = await desk.page();
  await page.goto(`${desk.url}/chat/${thread}`);
  await page
    .getByRole("region", { name: /^Question: / })
    .first()
    .waitFor();
  return {
    thread,
    message,
    page,
    ask: (text: string) => page.getByRole("region", { name: `Question: ${text}` }),
  };
}

test("an ask is answered with one tap, can be undone with what was typed, and is then sent once", async () => {
  const { page, ask, message } = await asked(WEEKEND);
  const card = ask("Which weekend?");
  expect(await card.innerText()).toContain("If you say nothing: I book the second.");
  expect(await card.innerText()).toContain("An answer approves nothing.");
  await card.getByRole("button", { name: "Use your own words" }).click();
  await card.getByRole("textbox").fill("The small room");
  await card.getByRole("button", { name: /The first/ }).click();
  await card.getByText("Answering with 1. The first, and your own words.").waitFor();
  const state = () => {
    const [shown] = desk.app.store.message(message.thread, message.id).cards;
    return shown?.kind === "ask" ? shown.ask.answer : undefined;
  };
  expect(state()).toBeNull();
  await card.getByRole("button", { name: "Undo" }).click();
  expect(await card.getByRole("textbox").inputValue()).toBe("The small room");
  await page.waitForTimeout(6500);
  expect(state()).toBeNull();

  await card.getByRole("button", { name: /The second/ }).click();
  await card.getByText(/^Answered, /).waitFor({ timeout: 10_000 });
  expect(state()).toMatchObject({ chosen: [2], words: "The small room" });
  expect(await card.getByRole("button").count()).toBe(0);
  await page.reload();
  await card.getByText("The small room").waitFor();
});

test("several asks are answered each by itself, with several options or only words", async () => {
  const many = { ...WEEKEND, text: "Which languages?", multi: true };
  const open = { kind: "ask", text: "Who is thanked?", why: "It goes at the foot." };
  const { page, ask, thread } = await asked(WEEKEND, many, open);
  const languages = ask("Which languages?");
  const send = languages.getByRole("button", { name: /^Answer/ });
  expect(await send.isDisabled()).toBe(true);
  await languages.getByRole("checkbox", { name: /The second/ }).check();
  await languages.getByRole("checkbox", { name: /The first/ }).check();
  await languages.getByRole("button", { name: "Answer with 2" }).click();
  const thanked = ask("Who is thanked?");
  await thanked.getByRole("textbox", { name: "Your answer" }).fill("Everyone");
  await thanked.getByRole("button", { name: "Answer in your words" }).click();
  await languages.getByText(/^Answered, /).waitFor({ timeout: 10_000 });
  await thanked.getByText(/^Answered, /).waitFor({ timeout: 10_000 });
  // A message answers none.
  say("The second", thread);
  await page.getByText("The second", { exact: true }).last().waitFor();
  const { open: left } = desk.app.store.openCards(thread);
  expect(left.ask?.map(({ card }) => card.kind === "ask" && card.ask.text)).toEqual([
    "Which weekend?",
  ]);
  expect(
    await ask("Which weekend?")
      .getByRole("button", { name: /The first/ })
      .count(),
  ).toBe(1);
});

test("an ask the bot withdraws says so, also when an answer to it was under way", async () => {
  const { ask, message } = await asked(WEEKEND);
  const card = ask("Which weekend?");
  await card.getByRole("button", { name: /The first/ }).click();
  await card.getByRole("button", { name: "Undo" }).waitFor();
  const [shown] = message.cards;
  if (shown?.kind !== "ask") throw new Error("There is no ask.");
  desk.app.store.withdrawAsk(shown.ask.id, "You said it above");
  await card.getByText(/^Withdrawn, .+: You said it above$/).waitFor();
  expect(await card.getByRole("button").count()).toBe(0);
});

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`a step shows its pull requests live and is not done by a merge, on ${name}`, async () => {
    // What was merged is not read again, so each has one of its own.
    const first = name === "a phone" ? 31 : 33;
    const title = "Keep the legend off the trail on small phones, in both directions of the map";
    github.pulls.set(`example/trail#${first}`, { title, mergeable: false });
    github.pulls.set(`example/trail#${first + 1}`, { title: "Offline tiles", draft: true });
    const { thread } = say("Is it ready?");
    const { cards } = await desk.post(thread, {
      text: "One thing only you can do:",
      cards: [
        {
          kind: "step",
          title: "Merge two",
          why: "I may not.",
          how: [
            `Merge ${pullAt(first)}`,
            `Then ${pullAt(first + 1)}, and ${pullAt(39)} after both of them`,
          ],
          link: pullAt(first),
        },
      ],
    });
    expect(cards.map(({ kind }) => kind)).toEqual(["step"]);
    const page = await desk.page({ viewport });
    await page.goto(`${desk.url}/chat/${thread}`);
    const step = page.getByRole("region", { name: "Your step: Merge two" });
    const link = (words: string) => step.getByRole("link", { name: words, exact: true });
    await link(`${title}. TRAIL PR#${first}, Open, Conflicts`).waitFor();
    await link(`Pull request, Open, Conflicts: TRAIL\u00A0PR#${first}`).waitFor();
    await link(`Pull request, Draft: TRAIL\u00A0PR#${first + 1}`).waitFor();
    // One that is not there for the Desk is the address it was.
    await link(pullAt(39)).waitFor();
    expect(await link("Open github.com in a new tab").getAttribute("href")).toBe(pullAt(first));
    expect(
      await page.evaluate(() => {
        const list = document.querySelector('[aria-label="Conversation"]');
        return [
          (list?.scrollWidth ?? 0) - (list?.clientWidth ?? 0),
          document.body.scrollWidth - innerWidth,
        ];
      }),
    ).toEqual([0, 0]);

    github.pulls.set(`example/trail#${first}`, { title, state: "closed", merged: true });
    await askAgain(thread);
    await link(`${title}. TRAIL PR#${first}, Merged`).waitFor();
    await step.getByText("1 of 3 pull requests is merged.").waitFor();
    expect(desk.app.store.openCards(thread).open.step).toHaveLength(1);
    await step.getByRole("button", { name: "Done", exact: true }).click();
    await step.getByText("Done, not yet checked").waitFor({ timeout: 10_000 });
  });
}

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`long names, titles and options fit on ${name}`, async () => {
    const long = "x".repeat(90);
    github.pulls.set(`example/${long}#1`, { title: long + long, awaited: true });
    const { thread } = say(`https://github.com/example/${long}/pull/1 and ${pullAt(12)}`);
    const options = [{ label: long + long, leads: long + long }, { label: "B" }];
    await desk.post(thread, { text: "So:", cards: [{ ...WEEKEND, text: long + long, options }] });
    await desk.app.references.look();
    const page = await desk.page({ viewport });
    await page.goto(`${desk.url}/chat/${thread}`);
    await page.locator('[data-reference="pr open"]').first().waitFor();
    const wide = await page
      .getByRole("list", { name: "Conversation" })
      .evaluate((list) => [
        list.scrollWidth - list.clientWidth,
        document.body.scrollWidth - innerWidth,
      ]);
    expect(wide).toEqual([0, 0]);
  });
}
