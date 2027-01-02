import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Page } from "playwright";
import type { Card, Message } from "../../server/src/api.ts";
import { calendarOf, dayOfMeetings } from "./calendar.ts";
import { DESKTOP, PERSON, PHONE, type RunningDesk, passUndo, sendNow, startDesk } from "./desk.ts";
import { botRepo, dayBody, saveDay, takeDay } from "./pads.ts";

/*
 * The front page: the current item with its one action, what follows, what was done, the day's meetings
 * and its pad. What an action writes is compared with what the card itself writes.
 */

setDefaultTimeout(60_000);

const today = new Date().toISOString().slice(0, 10);
const after = (days: number) =>
  new Date(Date.parse(today) + days * 86_400_000).toISOString().slice(0, 10);
const repo = botRepo();
const calendar = calendarOf(dayOfMeetings(today, "+00:00"));
const SET = { DESK_BOT_NAME: "Robin", DESK_TIME_ZONE: "UTC" };
let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk({
    approvals: "plain",
    google: calendar.google,
    repo: repo.dir,
    env: { ...SET, ...calendar.env },
  });
  await saveDay(desk, today, "- Hut trip\n  - [ ] Ask the warden");
});
afterEach(async () => {
  await desk?.closePages();
  const { store } = desk.app;
  for (const { card } of store.needsYou().items) {
    if (card.kind === "ask") store.withdrawAsk(card.ask.id);
    if (card.kind === "decisions") store.withdrawDecisions(card.decisions.id);
    if (card.kind === "step") store.withdrawStep(card.step.id);
    if (card.kind === "approval") await decline(card.request);
  }
  store.syncRecords("tasks", []);
});
afterAll(async () => {
  await desk?.close();
  calendar.remove();
  repo.remove();
});

const SIZES = [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const;

const decline = ({ id, actions }: { id: string; actions: { id: string }[] }) =>
  fetch(`${desk.url}/api/approvals/${id}/answer`, {
    method: "POST",
    headers: { "x-desk": "1", "content-type": "application/json" },
    body: JSON.stringify({
      decisions: actions.map((action) => ({ action: action.id, decision: "declined" })),
    }),
  });
async function put<Kind extends Card["kind"]>(
  title: string,
  card: { kind: Kind; [more: string]: unknown },
) {
  const message: Message = await desk.startThread({ title, text: "Here it is.", cards: [card] });
  const [first] = message.cards;
  return { thread: message.thread, message, card: first as Extract<Card, { kind: Kind }> };
}
const step = (title: string, more: object = {}) =>
  put("House", { kind: "step", title, why: "They take no mail.", ...more });
const ask = (text: string, more: object = {}) =>
  put("Hut trip", {
    kind: "ask",
    text,
    why: "It opens its book on Monday.",
    options: [{ label: "The first", leads: "Everyone can come." }, { label: "The second" }],
    ...more,
  });
async function request(...actions: object[]) {
  const { thread } = await desk.startThread({ title: "The site", text: "It is built." });
  const reply = await desk.asBot(`/api/bot/threads/${thread}/approvals`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ why: "The map was looked at.", actions }),
  });
  if (!reply.ok) throw new Error(await reply.text());
  return { thread, id: ((await reply.json()) as { id: string }).id };
}
const tasks = (...titles: string[]) =>
  desk.app.store.syncRecords(
    "tasks",
    titles.map((title) => ({ id: title.toLowerCase().replaceAll(" ", "-"), title })),
  );
async function front(viewport: typeof PHONE = PHONE, path = "/chat", dark = false) {
  const page = await desk.page({ viewport, dark, clock: true });
  const told = page.waitForResponse(/\/api\/open\?needs=you/);
  await page.goto(desk.url + path);
  await told;
  const now = page.getByRole("region", { name: "Now", exact: true });
  const rest = page.getByRole("region", { name: "Then" });
  const title = (words: string) => now.getByRole("heading", { level: 2, name: words });
  const button = (name: string) => now.getByRole("button", { name, exact: true });
  return { page, now, rest, title, button };
}
const sideways = (page: Page) =>
  page.evaluate(() =>
    Math.max(
      ...[...document.querySelectorAll("main, main *:not(.sr-only)")]
        .filter((one) => getComputedStyle(one).overflowX !== "visible")
        .map((one) => one.scrollWidth - one.clientWidth),
      document.documentElement.scrollWidth - innerWidth,
    ),
  );
const doneToday = (page: Page) => page.getByRole("button", { name: /done today$/ });
const countOf = async (page: Page) =>
  Number.parseInt((await doneToday(page).count()) ? await doneToday(page).innerText() : "0", 10);

for (const [name, viewport] of SIZES) {
  test(`on ${name}, the path is in its one order, and the regions are in theirs`, async () => {
    await step("Call the town office");
    await request({ line: "Deploy the map" });
    await ask("Which weekend?");
    tasks("Buy a chain", "Return the books");
    const { page, rest, title } = await front(viewport);
    await title("Deploy the map").waitFor();
    expect(await rest.getByRole("listitem").allInnerTexts()).toEqual([
      expect.stringMatching(/^Which weekend\?/),
      expect.stringMatching(/^Call the town office/),
      expect.stringMatching(/^Buy a chain/),
      expect.stringMatching(/^Return the books/),
    ]);
    await rest.getByRole("link", { name: "All that needs you (5)" }).waitFor();
    for (const row of await rest.getByRole("link").all()) {
      expect((await row.boundingBox())?.height).toBeGreaterThanOrEqual(43.9);
    }
    await page.getByRole("list", { name: "Outline" }).waitFor();
    await page.getByRole("region", { name: "Meetings" }).waitFor();
    // The focus is on the page's heading, and the cursor is not in the pad.
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("H1");
    const places = await page.evaluate(() =>
      [
        "[data-current]",
        "section:has(> h2 + ol)",
        "main header",
        "main ul[aria-label=Outline]",
      ].map((of) => {
        const { x, y } = document.querySelector(of)?.getBoundingClientRect() ?? {};
        return { x: x ?? -1, y: y ?? -1 };
      }),
    );
    const [current, next, header, pad] = places.map(({ x, y }) => ({ x, y }));
    if (!current || !next || !header || !pad) throw new Error("Something is not there.");
    expect(next.y).toBeGreaterThan(current.y);
    expect(pad.y).toBeGreaterThan(header.y);
    if (viewport === PHONE) {
      expect(header.y).toBeGreaterThan(next.y);
    } else {
      expect(header.x).toBeGreaterThan(current.x + 400);
      expect(header.y).toBeLessThan(next.y);
    }
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    // A todo of the pad is in the pad and nowhere else.
    const left = page.locator("main div:has(> h1)");
    expect(await left.getByText("Deploy the map").count()).toBeGreaterThan(0);
    expect(await left.getByText("Ask the warden").count()).toBe(0);
    expect(await page.getByRole("textbox", { name: /open todo/ }).inputValue()).toBe(
      "Ask the warden",
    );
  });

  test(`on ${name}, a task is done with Undo, goes to Done today, and the next one is there`, async () => {
    tasks("Buy a chain", "Return the books");
    const { page, now, rest, title, button } = await front(viewport);
    await title("Buy a chain").waitFor();
    const before = await countOf(page);
    await button("Done: Buy a chain").click();
    await now.getByText("Not sent yet.").waitFor();
    await button("Undo: Buy a chain").click();
    await button("Done: Buy a chain").waitFor();
    await button("Done: Buy a chain").click();
    await button("Add a note: Buy a chain").click();
    await page.keyboard.type("The one for eleven gears");
    await page.keyboard.press("Enter");
    await sendNow(page);
    await title("Return the books").waitFor();
    expect(await rest.count()).toBe(0);
    await page.waitForFunction((n) => {
      const words = [...document.querySelectorAll("button")].map((one) => one.textContent ?? "");
      return words.some((said) => said.trim() === `${n} done today`);
    }, before + 1);
    const reply = await desk.asBot("/api/bot/records/done?since=2020-01-01T00:00:00Z");
    const { done } = (await reply.json()) as { done: object[] };
    expect(done.at(-1)).toMatchObject({
      record: { sheet: "tasks", id: "buy-a-chain" },
      note: "The one for eleven gears",
    });
    await doneToday(page).click();
    await page.getByText("Done: Buy a chain").first().waitFor();
    // Its row in the whole view is where all else about a task is done.
    await now.getByRole("link", { name: "See it in the list" }).click();
    await page.getByRole("button", { name: "More for Return the books" }).waitFor();
    await page.goBack();
    await title("Return the books").waitFor();
  });
}

test("a Done on a step is the same as on its card, and one that needs a text opens it", async () => {
  const onCard = await step("Call the hut", { returns: "Who it was", returns_optional: true });
  const onPage = await step("Call the warden", { returns: "Who it was", returns_optional: true });
  const { page, now, title, button } = await front();
  await title("Call the hut").waitFor();
  await now.getByText("On its card you can also give: Who it was").waitFor();
  await now.getByRole("link", { name: "Open its card" }).click();
  const card = page.getByRole("region", { name: "Your step: Call the hut" });
  await card.getByRole("button", { name: "Done", exact: true }).click();
  await sendNow(page);
  await card.getByText("Done, not yet checked").waitFor();
  await page.goBack();
  await title("Call the warden").waitFor();
  await button("Done").click();
  await now.getByText("Saying that it is done.").waitFor();
  await sendNow(page);
  await page.getByText("Nothing needs you").waitFor();
  const answers = [onCard, onPage].map(({ thread, message }) => {
    const [at] = desk.app.store.message(thread, message.id).cards;
    if (at?.kind !== "step") throw new Error("There is no step.");
    return at.step.answers.map(({ id: _, at: __, ...answer }) => ({
      ...answer,
      stage: answer.stage?.name,
    }));
  });
  expect(answers[1]).toEqual(answers[0] as (typeof answers)[number]);
  expect(answers[1]).toMatchObject([{ answer: "done", value: null, words: null, stage: "sent" }]);
  await page.goto(`${desk.url}/chat/${onPage.thread}`);
  await page.getByText("Done, not yet checked").waitFor();
  await page.getByRole("status").getByText("Sent", { exact: true }).waitFor();

  await step("Renew the permit", { returns: "The new number" });
  await page.goto(`${desk.url}/chat`);
  await title("Renew the permit").waitFor();
  await now.getByText("Its card asks for: The new number").waitFor();
  expect(await button("Done").count()).toBe(0);
  await now.getByRole("link", { name: "Open it" }).waitFor();
});

test("Approve shows all that is approved first, and writes what the card writes", async () => {
  const file = await desk.file("deploy.txt", "deploy --version 1.4.0");
  const { thread, id } = await request({
    line: "Deploy the map to ex\u0430mple.com",
    changes: "Everyone sees it at once.",
    show: { file },
  });
  const { page, now, button } = await front();
  const approve = button("Approve");
  await approve.waitFor();
  const said = await now.innerText();
  for (const words of [
    "Deploy the map to ex\u0430mple.com",
    "Look closely",
    "The map was looked at.",
    "You can answer until",
    "Everyone sees it at once.",
    "Only this exact version",
    "deploy.txt",
    "A record, not a lock",
    "If you do not answer, nothing happens.",
  ]) {
    expect(said).toContain(words);
  }
  // What will be run is one tap away, over the page.
  await now.getByRole("link", { name: "deploy.txt" }).click();
  await page.getByRole("dialog").getByText("deploy --version 1.4.0").waitFor();
  await page.getByRole("button", { name: /^Close/ }).click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  const claim = async () =>
    (
      (await (
        await desk.asBot("/api/bot/approvals/claim", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            request: id,
            action: "1",
            fingerprint: desk.app.store.approvalRequest(id).actions[0]?.fingerprint,
          }),
        })
      ).json()) as { ok: boolean }
    ).ok;
  await approve.click();
  await now.getByText("Not sent yet.").waitFor();
  expect(await claim()).toBe(false);
  await sendNow(page);
  await page.getByText("Nothing needs you").waitFor();
  expect(desk.app.store.approvalRecord(id)).toMatchObject({
    type: "request",
    thread,
    decided_by: PERSON,
    mode: "plain",
    actions: [{ id: "1", decision: "approved", changes: "Everyone sees it at once." }],
  });
  expect(await claim()).toBe(true);
});

test("what has more than one answer opens its card, and Back returns", async () => {
  const two = await request({ line: "Deploy the map" }, { line: "Tell the club" });
  await ask("Which hut?");
  const items = [
    { statement: "North is up", alternative: "The valley is up" },
    { statement: "Huts are red" },
  ];
  await put("The map", { kind: "decisions", title: "How the map is drawn", why: "So.", items });
  await ask("Which days?", { recommended: 1, multi: true });
  const { page, now, title } = await front();
  const { store } = desk.app;
  const open = now.getByRole("link", { name: "Open it" });
  for (const [words, card] of [
    ["2 actions to decide on", "Approval request"],
    ["Which hut?", "Question: Which hut?"],
    ["How the map is drawn", "To confirm: How the map is drawn"],
    ["Which days?", "Question: Which days?"],
  ] as const) {
    await title(words).waitFor();
    // Nothing is answered here: what can be pressed only shows more.
    expect(await now.locator("button").count()).toBe(0);
    await open.click();
    await page.locator("div[id^=c-].outline-ink").waitFor();
    await page.getByRole("region", { name: card }).waitFor();
    await page.goBack();
    await title(words).waitFor();
    expect(page.url()).toBe(`${desk.url}/chat`);
    const first = store.needsYou().items[0]?.card;
    if (first?.kind === "approval") await decline(store.approvalRequest(two.id));
    if (first?.kind === "ask") store.withdrawAsk(first.ask.id);
    if (first?.kind === "decisions") store.withdrawDecisions(first.decisions.id);
  }
  await page.getByText("Nothing needs you").waitFor();
});

test("the recommended option is answered, and the card shows it as chosen", async () => {
  const { thread, card } = await ask("Which weekend?", { recommended: 1 });
  const { page, now, button } = await front(DESKTOP);
  await now.getByText("Everyone can come.").waitFor();
  await now.getByText("An answer approves nothing.").waitFor();
  await button("The first").click();
  await now.getByText("Answering with 1. The first.").waitFor();
  await sendNow(page);
  await page.getByText("Nothing needs you").waitFor();
  expect(desk.app.store.messages(thread).messages.at(-1)?.cards[0]).toMatchObject({
    ask: { id: card.ask.id, answer: { chosen: [1], words: null, by: PERSON } },
  });
  await doneToday(page).click();
  await page.getByRole("link", { name: /^Answered: Which weekend\?/ }).click();
  const shown = page.getByRole("region", { name: "Question: Which weekend?" });
  await shown.getByText("Chosen:").waitFor({ state: "attached" });
  await shown.getByText("Everyone can come.").waitFor();
});

test("leaving the page while an answer is held takes it back, and another item does not", async () => {
  const { card } = await ask("Which weekend?", { recommended: 1 });
  tasks("Buy a chain");
  const { page, now, rest, title, button } = await front();
  const held = now.getByText("Not sent yet.");
  await button("The first").click();
  await held.waitFor();
  // One that would be first comes, and what is held stays where it is.
  await request({ line: "Deploy the map" });
  await rest.getByText("Deploy the map").waitFor();
  await title("Which weekend?").waitFor();
  const isOpen = () => {
    const { items } = desk.app.store.needsYou();
    return items.some((one) => one.card.kind === "ask" && one.card.ask.id === card.ask.id);
  };
  for (const leave of ["Chat", "Next day"]) {
    await page.getByRole("link", { name: leave }).first().click();
    await now.waitFor({ state: "detached" });
    expect(await passUndo(page)).toEqual([]);
    expect(isOpen()).toBe(true);
    await page.goBack();
    await title("Deploy the map").waitFor();
    for (const one of desk.app.store.needsYou().items) {
      if (one.card.kind === "approval") await decline(one.card.request);
    }
    await button("The first").click();
    await held.waitFor();
    if (leave === "Chat") await request({ line: "Deploy the map" });
  }
});

test("Done today follows the feed: a check that found a step not done takes it back", async () => {
  const { page, title } = await front();
  await page.getByText("Nothing needs you").waitFor();
  const before = await countOf(page);
  const { card } = await step("Water the plants");
  await title("Water the plants").waitFor();
  const shows = (n: number) =>
    n === 0
      ? doneToday(page).waitFor({ state: "detached" })
      : page.getByRole("button", { name: `${n} done today`, exact: true }).waitFor();
  desk.app.store.answerStep(card.step.id, PERSON, { answer: "done" });
  await shows(before + 1);
  await desk.asBot(`/api/bot/steps/${card.step.id}/check`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ok: false, text: "They are dry." }),
  });
  await title("Water the plants").waitFor();
  await page.getByText("They are dry.").waitFor();
  await shows(before);
  // A Later is no Done.
  const until = new Date(Date.parse(today) + 2 * 86_400_000).toISOString();
  const later = { answer: "later", day: after(2), until } as const;
  desk.app.store.answerStep(card.step.id, PERSON, later);
  await page.getByText("Nothing needs you").waitFor();
  await shows(before);
});

test("the line of what the bot owes says what the chip says, and what is next", async () => {
  const { page } = await front(DESKTOP);
  await page.getByText("Nothing needs you").waitFor();
  const line = page.locator("main").getByRole("link", { name: /^Robin owes/ });
  expect(await line.count()).toBe(0);
  const { thread } = desk.app.store.sendFromPerson({
    person: PERSON,
    thread: null,
    text: "The minutes",
    files: [],
    sendKey: crypto.randomUUID(),
  });
  const posted = (await desk.post(thread, {
    text: "I will.",
    cards: [
      { kind: "owed", what: "Write the minutes" },
      { kind: "owed", what: "Send the route", wakes_at: `${after(3)} 08:00` },
    ],
  })) as Message;
  await line.waitFor();
  expect(await line.innerText()).toMatch(/^Robin owes 1\. Next: \w{3}, \w{3} \d+.*, \d+:00 [ap]m$/);
  await page.getByRole("link", { name: "Chat", exact: false }).last().click();
  await page.getByRole("link", { name: "Robin owes 1", exact: true }).waitFor();
  await page.goBack();
  await line.click();
  await page.getByRole("heading", { name: /^Robin owes/ }).waitFor();
  await page.goBack();
  for (const card of posted.cards) {
    if (card.kind === "owed")
      desk.app.store.settleOwed(card.owed.id, { state: "dropped", words: "No." });
  }
  await line.waitFor({ state: "detached" });
});

for (const [name, viewport] of SIZES) {
  test(`on ${name}, only what is a meeting is listed, and Join opens it apart`, async () => {
    const { page } = await front(viewport);
    const list = page.getByRole("region", { name: "Meetings" });
    await list.getByRole("listitem").nth(1).waitFor();
    expect(await list.getByRole("listitem").allInnerTexts()).toEqual([
      expect.stringMatching(/^10:00 am – 10:30 am\s+Trail committee\s+Add notes$/),
      expect.stringMatching(/^2:00 pm – 3:00 pm\s+Call about the ridge path[^]*Add notes\s+Join$/),
    ]);
    // The way to the notes of each, and the one Join.
    expect(await list.getByRole("link").count()).toBe(3);
    const join = list.getByRole("link", { name: /^Join Call about the ridge/ });
    const box = await join.boundingBox();
    expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(43.9);
    await page.context().route("https://meet.example.com/**", (to) => to.fulfill({ body: "Hi" }));
    const opened = page.waitForEvent("popup");
    await join.click();
    expect((await opened).url()).toBe("https://meet.example.com/abc-defg-hij");
    expect(page.url()).toBe(`${desk.url}/chat`);
  });

  test(`on ${name}, another day has its own meetings and pad, and one line that leads back`, async () => {
    await ask("Which weekend?");
    tasks("Buy a chain", "Return the books");
    await saveDay(desk, "2027-03-14", "- A day of rest");
    const { page, now, title } = await front(viewport, "/chat/day/2027-03-14");
    await page.getByRole("heading", { level: 2, name: "Sunday, March 14, 2027" }).waitFor();
    expect(page.url()).toBe(`${desk.url}/chat?day=2027-03-14`);
    const line = page.getByRole("textbox", { name: /^Line 1/ });
    await line.waitFor();
    expect(await line.inputValue()).toBe("A day of rest");
    await page.getByText("No meetings").waitFor();
    expect(await now.count()).toBe(0);
    expect(await page.getByRole("region", { name: "Then" }).count()).toBe(0);
    await page.getByRole("link", { name: "3 need you today" }).click();
    await title("Which weekend?").waitFor();
    expect(page.url()).toBe(`${desk.url}/chat`);
    // From there by the header, with the focus on the control that was pressed.
    const next = page.getByRole("link", { name: "Next day" });
    await next.focus();
    await page.keyboard.press("Enter");
    await page.waitForURL(`${desk.url}/chat?day=${after(1)}`);
    await page.getByRole("link", { name: "3 need you today" }).waitFor();
    expect(await next.evaluate((one) => one === document.activeElement)).toBe(true);
  });
}

test("on a phone the keyboard’s bar takes the place of the screens, and another device the pad", async () => {
  const { page } = await front();
  const line = page.getByRole("textbox", { name: /^Line 2/ });
  await line.waitFor();
  const nav = page.getByRole("navigation", { name: "Screens" });
  const bar = page.getByRole("toolbar", { name: "Line" });
  expect(await bar.count()).toBe(0);
  await line.tap();
  await bar.waitFor();
  expect(await nav.count()).toBe(0);
  await page.keyboard.press("End");
  await page.keyboard.type(" today");
  const save = page.getByRole("group", { name: "Unsaved changes" });
  await save.waitFor();
  const edges = await Promise.all([save, bar].map(async (one) => one.boundingBox()));
  expect((edges[0]?.y ?? 0) + (edges[0]?.height ?? 0)).toBeLessThanOrEqual((edges[1]?.y ?? 0) + 1);
  await page.getByRole("button", { name: "Save now" }).tap();
  await save.waitFor({ state: "detached" });
  expect(await dayBody(desk, today)).toContain("Ask the warden today");
  takeDay(desk, today);
  await page.getByText(/now being edited on Safari on iPhone/).waitFor();
  await nav.waitFor();
  desk.app.pads.locks.release(`day:${today}`, "another-device-000");
});

test("the path works by the keyboard alone", async () => {
  await ask("Which weekend?", { recommended: 1 });
  await step("Call the hut");
  const { page, now, title, button } = await front(DESKTOP);
  await button("The first").waitFor();
  const focused = () => page.evaluate(() => document.activeElement?.textContent?.trim());
  expect(await focused()).toBe("Today");
  await page.keyboard.press("Tab");
  expect(await focused()).toBe("The first");
  await page.keyboard.press("Enter");
  await now.getByText("Not sent yet.").waitFor();
  expect(await focused()).toBe("Undo");
  await page.keyboard.press("Enter");
  await button("The first").waitFor();
  await button("The first").focus();
  await page.keyboard.press("Enter");
  await sendNow(page);
  await title("Call the hut").waitFor();
  // What had the focus is gone, and the next Tab goes to the next action.
  await page.waitForFunction(() => document.activeElement?.tagName === "H1");
  await page.keyboard.press("Tab");
  expect(await focused()).toBe("Done");
});

for (const dark of [false, true]) {
  test(`${dark ? "in the dark" : "in the light"}, the accent is on the one action alone`, async () => {
    await request({ line: "Deploy the map", changes: "All see it." });
    await ask("Which weekend?");
    tasks("Buy a chain");
    for (const [, viewport] of SIZES) {
      const { page, button } = await front(viewport, "/chat", dark);
      await button("Approve").waitFor();
      const found = await page.evaluate(() => {
        const probe = document.createElement("i");
        document.body.append(probe);
        const colorOf = (name: string) => {
          probe.style.color = `var(--color-${name})`;
          return getComputedStyle(probe).color;
        };
        const [go, page] = [colorOf("go"), colorOf("page")];
        const all = [...document.querySelectorAll("body *")].filter((one) => one !== probe);
        const isGo = all.filter((one) => {
          const { color, backgroundColor } = getComputedStyle(one);
          return color === go || backgroundColor === go;
        });
        const [light, dim] = [go, page]
          .map((color) => {
            const [r = 0, g = 0, b = 0] = (color.match(/[\d.]+/g) ?? []).map((part) => {
              const value = Number(part) / 255;
              return value <= 0.039_28 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          })
          .toSorted((a, b) => b - a);
        return {
          names: isGo.map((one) => one.textContent),
          contrast: ((light ?? 0) + 0.05) / ((dim ?? 0) + 0.05),
        };
      });
      expect(found.names).toEqual(["Approve"]);
      expect(found.contrast).toBeGreaterThan(4.5);
      await page.context().close();
    }
  });
}

test("with pads off there are the meetings and no pad, and Today is in the bar", async () => {
  const plain = await startDesk({ google: calendar.google, env: { ...SET, ...calendar.env } });
  try {
    const page = await plain.page({ viewport: DESKTOP });
    await page.goto(`${plain.url}/chat`);
    await page.getByText("Trail committee").waitFor();
    await page.getByRole("heading", { level: 2, name: /\d{4}$/ }).waitFor();
    expect(await page.getByRole("list", { name: "Outline" }).count()).toBe(0);
    expect(await page.getByRole("link", { name: "Open todos" }).count()).toBe(0);
    const bar = page.getByRole("navigation", { name: "Screens" }).getByRole("link");
    expect(await bar.allInnerTexts()).toEqual(["Today", "Chat"]);
    expect(await bar.first().getAttribute("aria-current")).toBe("page");
    const manifest = await page.request.get(`${plain.url}/manifest.webmanifest`);
    expect(await manifest.json()).toMatchObject({ start_url: "/chat", scope: "/chat" });
  } finally {
    await plain.close();
  }
});

test("where approvals are off a request only opens, and where both are off the path is alone", async () => {
  const bare = await startDesk({ env: SET });
  try {
    const page = await bare.page();
    await page.goto(`${bare.url}/chat`);
    await page.getByText("Nothing needs you").waitFor();
    await page.waitForTimeout(300);
    expect(await page.locator("main header").count()).toBe(0);
    expect(await page.getByText("Meetings").count()).toBe(0);
    const said = bare.app.store.sendFromPerson({
      person: PERSON,
      thread: null,
      text: "The site",
      files: [],
      sendKey: crypto.randomUUID(),
    });
    bare.app.store.requestApproval(
      said.thread,
      { answers: [said.message.id] },
      {
        why: "It is ready.",
        ends: new Date(Date.now() + 3_600_000).toISOString(),
        actions: [{ id: "1", line: "Deploy the map" }],
      },
    );
    await page.getByRole("heading", { name: "Deploy the map" }).waitFor();
    await page.getByText("Approvals are off on this Desk").waitFor();
    expect(await page.getByRole("button", { name: "Approve" }).count()).toBe(0);
    await page.getByRole("link", { name: "Open it" }).waitFor();
  } finally {
    await bare.close();
  }
});

test("on a server that is set apart there is no pad", async () => {
  const apart = await startDesk({ approvals: "separate" });
  try {
    const page = await apart.page();
    await page.goto(`${apart.url}/chat`);
    await page.getByText("Nothing needs you").waitFor();
    await page.waitForTimeout(300);
    expect(await page.getByRole("list", { name: "Outline" }).count()).toBe(0);
  } finally {
    await apart.close();
  }
});

test("the next item grows into its place, and with reduced motion nothing moves", async () => {
  for (const motion of [true, false]) {
    const first = await step("Call the hut");
    await step("Water the plants");
    const page = await desk.page({ motion });
    await page.goto(`${desk.url}/chat`);
    const title = (name: string) => page.getByRole("heading", { level: 2, name });
    await title("Call the hut").waitFor();
    const moves = () =>
      page.locator("[data-current]").evaluate((one) => getComputedStyle(one).animationName);
    expect(await moves()).toBe("none");
    desk.app.store.answerStep(first.card.step.id, PERSON, { answer: "done" });
    await title("Water the plants").waitFor();
    await page.waitForTimeout(100);
    expect(await moves()).toBe(motion ? "grow" : "none");
    for (const { card } of desk.app.store.needsYou().items) {
      if (card.kind === "step") desk.app.store.withdrawStep(card.step.id);
    }
    await page.context().close();
  }
});
