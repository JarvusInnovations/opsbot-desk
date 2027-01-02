import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "playwright";
import type { Reference } from "../../server/src/api.ts";
import { type FakePull, TOKEN, fakeGitHub, headOf } from "../../server/test/fake-github.ts";
import { DESKTOP, PERSON, PHONE, type RunningDesk, startDesk } from "./desk.ts";

/*
 * Pull requests and issues that a message names: the button that merges one from its own card, how all
 * of its cards change together, and the details over the page. GitHub is a stand-in on this machine.
 */

setDefaultTimeout(60_000);

const MERGE = "made-up-merge-token-9876543210";
const { github, stop } = fakeGitHub();
github.mergeToken = MERGE;
const dir = mkdtempSync(join(tmpdir(), "desk-mentions-"));
let desk: RunningDesk;
/** The server's clock runs ahead, since one Desk asks GitHub for only so much in a minute. */
let ahead = 0;
beforeAll(async () => {
  const file = join(dir, "merge");
  writeFileSync(file, MERGE, { mode: 0o600 });
  desk = await startDesk({
    env: {
      DESK_GITHUB_TOKEN: TOKEN,
      DESK_GITHUB_MERGE_TOKEN_FILES: `example=${file}`,
      DESK_REPO_TAGS: "example/trail=TRAIL",
    },
    githubApi: github.api,
    now: () => new Date(Date.now() + ahead),
  });
});
afterEach(() => desk?.closePages());
afterAll(async () => {
  await desk?.close();
  stop();
  rmSync(dir, { recursive: true, force: true });
});

const run = (name: string, conclusion: string | null) => ({
  name,
  status: conclusion ? "completed" : "in_progress",
  conclusion,
});
const pullAt = (n: number) => `https://github.com/example/trail/pull/${n}`;
let last = 60;

const BODY = `Shows the **huts** at night.

<img src="https://example.com/pixel.png" onerror="alert(1)"> ![A map](https://example.com/map.png)

- [x] Tested on a phone
- [ ] [Merge it](javascript:alert(1)) and [read on](https://example.com/more)

${"It goes on about the trail for a good while. ".repeat(20)}

The end of it.`;

/** A message that names a pull request of its own, and a step that leads to it when asked for. */
async function given(pull: Partial<FakePull>, viewport: typeof PHONE, withStep = false) {
  const number = ++last;
  ahead += 61_000;
  const key = `example/trail#${number}`;
  github.pulls.set(key, {
    title: "Night colors",
    runs: [run("Lint", "success")],
    body: BODY,
    labels: ["map", "night"],
    ...pull,
  });
  const { thread } = desk.app.store.sendFromPerson({
    person: PERSON,
    thread: null,
    text: "Is it ready?",
    files: [],
    sendKey: crypto.randomUUID(),
  });
  await desk.post(thread, { text: `Here it is: ${pullAt(number)}` });
  const { cards } = withStep
    ? await desk.post(thread, {
        cards: [{ kind: "step", title: "Merge it", why: "I may not.", link: pullAt(number) }],
      })
    : { cards: [] };
  await desk.app.references.look();
  const page = await desk.page({ viewport, clock: true });
  await page.goto(`${desk.url}/chat/${thread}`);
  const shown = () =>
    desk.app.store.references.find({ repo: "example/trail", number }) as Reference;
  const card = page
    .locator('[id^="c-"]')
    .filter({ has: page.locator(`a[href="${pullAt(number)}"][aria-label]`) })
    .first();
  const link = card.locator("a[aria-label]");
  await link.waitFor();
  return {
    page,
    number,
    thread,
    card,
    link,
    /** The address in the sentence. */
    inline: page.locator(`.markdown a[href="${pullAt(number)}"][aria-expanded]`),
    step: page.getByRole("region", { name: "Your step: Merge it" }),
    stepCard: cards[0],
    shown,
    pull: () => github.pulls.get(key) as FakePull,
    name: (base = "develop") => `Merge example/trail #${number} into ${base}`,
    button: (name: string) => card.getByRole("button", { name, exact: true }),
    details: page.getByRole("dialog", { name: "Night colors" }),
    merges: () => github.merges.filter(({ path }) => path.endsWith(`/${number}/merge`)),
    async readAgain() {
      ahead += 61_000;
      await desk.app.references.look();
    },
  };
}
const fits = (page: Page) =>
  page.evaluate(() => {
    const list = document.querySelector('[aria-label="Conversation"]');
    return [
      (list?.scrollWidth ?? 0) - (list?.clientWidth ?? 0),
      document.body.scrollWidth - innerWidth,
    ];
  });

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`a merge on a step changes the card of the message beside it, on ${name}`, async () => {
    const it = await given({}, viewport, true);
    await it.button(it.name()).waitFor();
    let loads = 0;
    it.page.on("load", () => void (loads += 1));
    // GitHub's next answers are slow, and no card waits for them.
    await it.step.getByRole("button", { name: it.name(), exact: true }).click();
    await it.card.getByText(`TRAIL PR#${it.number} · Merged`).waitFor();
    await it.step.getByText("Done, not yet checked").waitFor();
    await it.page
      .getByRole("link", { name: `Pull request, Merged: TRAIL\u00A0PR#${it.number}` })
      .waitFor();
    expect(await it.button(it.name()).count()).toBe(0);
    expect([loads, it.merges().length]).toEqual([0, 1]);
  });

  test(`a merge on the card of a message leaves the step to the person, on ${name}`, async () => {
    const it = await given({}, viewport, true);
    await it.button(it.name()).waitFor();
    expect(await fits(it.page)).toEqual([0, 0]);
    // Twice in a row is one.
    await it.button(it.name()).dblclick();
    await it.card.getByText(`TRAIL PR#${it.number} · Merged`).waitFor();
    await it.step.getByText(`TRAIL PR#${it.number} is merged.`).waitFor();
    await it.step.getByRole("button", { name: "Done", exact: true }).waitFor();
    expect(it.merges().map(({ body }) => body)).toEqual([
      { sha: headOf(it.number), merge_method: "merge" },
    ]);
    const { stepCard } = it;
    if (stepCard?.kind !== "step") throw new Error("There is no step.");
    expect(desk.app.store.step(stepCard.step.id).answers).toEqual([]);
  });

  test(`a check that failed takes a second tap on the card of a message, on ${name}`, async () => {
    const it = await given({ runs: [run("Browser", "failure")] }, viewport);
    await it.button(it.name()).dblclick();
    const box = it.card.getByRole("group", { name: "Merge it all the same?" });
    expect(await box.getByRole("listitem").allInnerTexts()).toEqual(["Browser failed"]);
    expect(await fits(it.page)).toEqual([0, 0]);
    await it.page.keyboard.press("Escape");
    await it.button(it.name()).waitFor();
    expect(it.merges()).toEqual([]);
    await it.button(it.name()).click();
    await it.button(`${it.name()} all the same`).click();
    await it.card.getByText(`TRAIL PR#${it.number} · Merged`).waitFor();
    expect(it.merges()).toHaveLength(1);
  });
}

test("new commits on the card of a message take a look and a tap of their own", async () => {
  const it = await given({}, PHONE);
  await it.button(it.name()).click({ trial: true });
  it.pull().pushed = 1;
  await it.readAgain();
  await it.card.getByRole("group", { name: "New commits since you looked" }).waitFor();
  expect(await it.button(it.name()).count()).toBe(0);
  await it.page.reload();
  await it.button("I have looked at this").click();
  await it.button(it.name()).click();
  await it.card.getByText(`TRAIL PR#${it.number} · Merged`).waitFor();
  expect(it.merges()).toMatchObject([{ body: { sha: headOf(it.number, 1) } }]);
});

test("a card that was not in sight does not count as looked at", async () => {
  const it = await given({}, PHONE);
  await it.button(it.name()).click({ trial: true });
  // It lands while nobody looks.
  const url = it.page.url();
  await it.page.goto("about:blank");
  ahead += 61_000;
  const number = ++last;
  github.pulls.set(`example/trail#${number}`, { title: "Far up", runs: [run("Lint", "success")] });
  await desk.post(it.thread, { text: pullAt(number) });
  await desk.post(it.thread, { text: "A long answer.\n\n".repeat(120) });
  await desk.app.references.look();
  // Read elsewhere, so that the chat opens at its end and not at the card.
  desk.app.store.markRead(PERSON, it.thread, desk.app.store.latestCursor());
  await it.page.goto(url);
  const far = it.page.getByRole("button", { name: `Merge example/trail #${number} into develop` });
  await far.waitFor({ state: "attached" });
  // Longer than the page waits before it says again what it shows.
  await it.page.clock.runFor(7000);
  await it.page.evaluate(() => fetch("/api/me").then((reply) => reply.text()));
  const looked = () =>
    desk.app.store.references.find({ repo: "example/trail", number })?.looked ?? null;
  expect(looked()).toBeNull();
  await far.scrollIntoViewIfNeeded();
  await far.click({ trial: true });
  expect(looked()).toEqual({ head: headOf(number), base: "develop" });
});

test("where it cannot be merged there is no button, and the card says why", async () => {
  for (const [pull, why] of [
    [{ mergeable: false }, /has conflicts with/],
    [{ mergeable_state: "blocked" }, /rules of that branch/],
    [{ draft: true }, /it is a draft/],
  ] as const) {
    const it = await given(pull, PHONE);
    await it.card.getByText(why).waitFor();
    expect(await it.button(it.name()).count()).toBe(0);
  }
});

test("neither an issue nor a repository without a token to merge with has a button", async () => {
  github.issues.set("example/trail#7", { title: "Too dark", body: "At night." });
  github.pulls.set("other/site#3", { title: "Another", runs: [run("Lint", "success")] });
  const it = await given({}, PHONE);
  await desk.post(it.thread, {
    text: "https://github.com/example/trail/issues/7 https://github.com/other/site/pull/3",
  });
  await desk.app.references.look();
  await it.page.getByRole("link", { name: /^Too dark\./ }).waitFor();
  await it.page.getByRole("link", { name: /^Another\. .*Checks passing/ }).waitFor();
  expect(await it.page.getByRole("button", { name: /^Merge / }).count()).toBe(1);
});

test("the mouse on a mention opens its details, which go when it moves away", async () => {
  const it = await given({ runs: [run("Lint", "success"), run("Build", "failure")] }, DESKTOP);
  const outside: string[] = [];
  it.page.on("request", (request) => {
    if (!request.url().startsWith(desk.url)) outside.push(request.url());
  });
  // One that only passes over it opens nothing.
  await it.inline.hover();
  await it.page.mouse.move(5, 5);
  await it.page.clock.runFor(1000);
  expect(await it.details.count()).toBe(0);

  await it.inline.hover();
  await it.details.waitFor();
  await it.details.getByText("By kim-example").waitFor();
  const words = await it.details.innerText();
  for (const part of [
    `TRAIL PR#${it.number} · Open · Checks failing`,
    "feat/night into develop",
    "3 files changed",
    "+42",
    "−7",
    "map",
    "Lint",
    "passed",
    "Build",
    "failed",
  ]) {
    expect(words).toContain(part);
  }
  // What somebody wrote there is only ever words: no picture, no HTML, and no link that runs.
  expect(words).toContain('<img src="https://example.com/pixel.png" onerror="alert(1)">');
  expect(await it.details.locator("img, script, iframe, form").count()).toBe(0);
  const links = await it.details
    .getByRole("link")
    .evaluateAll((all) => all.map((link) => link.getAttribute("href")));
  expect(links).toEqual([
    "https://example.com/pixel.png",
    "https://example.com/map.png",
    "https://example.com/more",
    pullAt(it.number),
  ]);
  expect(await it.details.getByRole("button", { name: /Merge/ }).count()).toBe(0);

  // The mouse goes into it, and more of it is there on a click.
  await it.details.hover();
  expect(await it.details.getByText("The end of it.").count()).toBe(0);
  await it.details.getByRole("button", { name: "More of the description" }).click();
  await it.details.getByText("The end of it.").waitFor();
  await it.page.mouse.move(5, 5);
  await it.details.waitFor({ state: "detached" });
  expect(outside).toEqual([]);

  // On the card it stands clear of the button, which the mouse can go to.
  await it.link.hover();
  await it.details.waitFor();
  const [button, box] = [await it.button(it.name()).boundingBox(), await it.details.boundingBox()];
  if (!button || !box) throw new Error("Something is not there.");
  expect(box.y >= button.y + button.height || box.y + box.height <= button.y).toBe(true);
  await it.page.keyboard.press("Escape");
  await it.details.waitFor({ state: "detached" });
  // That key was for the details, and did not leave the chat.
  expect(it.page.url()).toContain(it.thread);
});

test("the details follow what changes while they are open", async () => {
  const it = await given({}, DESKTOP);
  await it.link.hover();
  await it.details.getByText(/Open · Checks passing/).waitFor();
  Object.assign(it.pull(), { title: "Night colors", draft: true, body: "Now with stars." });
  await it.readAgain();
  await it.details.getByText(/ · Draft/).waitFor();
  await it.details.getByText("Now with stars.").waitFor();
});

test("the keyboard opens the details, goes through them and on, and is never held", async () => {
  const it = await given({ body: "Short. [More](https://example.com/more)" }, DESKTOP);
  await it.button(it.name()).click({ trial: true });
  await it.page.mouse.move(5, 5);
  await it.inline.focus();
  await it.page.keyboard.press("Shift+Tab");
  await it.page.keyboard.press("Tab");
  const focused = () => it.page.evaluate(() => document.activeElement?.textContent);
  await it.details.getByText("By kim-example").waitFor();
  expect(await it.inline.getAttribute("aria-expanded")).toBe("true");
  await it.details.getByRole("status").filter({ hasText: "are shown" }).waitFor();
  await it.page.keyboard.press("Tab");
  expect(await focused()).toBe("More");
  // Escape leads back to the mention, which does not open it again.
  await it.page.keyboard.press("Escape");
  await it.details.waitFor({ state: "detached" });
  expect(await it.inline.evaluate((link) => link === document.activeElement)).toBe(true);
  await it.page.clock.runFor(1000);
  expect(await it.details.count()).toBe(0);
  // From the card's link through the details and out at the other end.
  await it.page.keyboard.press("Tab");
  await it.details.getByText("By kim-example").waitFor();
  await it.page.keyboard.press("Tab");
  await it.page.keyboard.press("Tab");
  expect(await focused()).toBe("Open at GitHub");
  await it.page.keyboard.press("Tab");
  expect(await focused()).toBe(it.name());
  await it.details.waitFor({ state: "detached" });
});

test("a finger opens the details from a control on the card, or by holding a mention", async () => {
  const it = await given({}, PHONE);
  await it.button(`More about TRAIL PR#${it.number}`).tap();
  await it.details.getByText("By kim-example").waitFor();
  expect(await fits(it.page)).toEqual([0, 0]);
  const close = it.details.getByRole("button", { name: "Close", exact: true });
  const size = await close.boundingBox();
  expect([size?.width, size?.height]).toEqual([44, 44]);
  await close.tap();
  await it.details.waitFor({ state: "detached" });

  const at = await it.inline.boundingBox();
  if (!at) throw new Error("There is no mention.");
  const [x, y] = [at.x + 20, at.y + at.height / 2];
  const touch = await it.page.context().newCDPSession(it.page);
  const opened: unknown[] = [];
  it.page.context().on("page", (other) => opened.push(other));
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  await it.details.getByText("By kim-example").waitFor();
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await it.page.clock.runFor(1000);
  expect([await it.details.count(), opened.length]).toEqual([1, 0]);
  // A tap beside it closes it, and reaches nothing under it.
  await it.page.touchscreen.tap(x, 20);
  await it.details.waitFor({ state: "detached" });
  expect(it.page.url()).toContain(it.thread);

  // A finger that moves is scrolling.
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  await touch.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x, y: y + 40 }],
  });
  await it.page.clock.runFor(1000);
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  expect(await it.details.count()).toBe(0);
});
