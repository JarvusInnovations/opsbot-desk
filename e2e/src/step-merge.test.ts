import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { YourStep } from "../../server/src/api.ts";
import {
  type FakePull,
  MERGE_SHA,
  TOKEN,
  fakeGitHub,
  headOf,
} from "../../server/test/fake-github.ts";
import { DESKTOP, PERSON, PHONE, type RunningDesk, startDesk } from "./desk.ts";

/* The person merges a pull request from its step. GitHub is a stand-in on this machine. */

setDefaultTimeout(60_000);

const MERGE = "made-up-merge-token-9876543210";
const { github, stop } = fakeGitHub();
github.mergeToken = MERGE;
const dir = mkdtempSync(join(tmpdir(), "desk-merge-"));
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
let last = 40;

/** A step that leads to a pull request of its own, on an open page. */
async function given(pull: Partial<FakePull>, viewport: typeof PHONE) {
  const number = ++last;
  ahead += 61_000;
  const key = `example/trail#${number}`;
  github.pulls.set(key, { title: "Night colors", runs: [run("Lint", "success")], ...pull });
  const { thread } = desk.app.store.sendFromPerson({
    person: PERSON,
    thread: null,
    text: "Is it ready?",
    files: [],
    sendKey: crypto.randomUUID(),
  });
  const { cards } = await desk.post(thread, {
    cards: [
      {
        kind: "step",
        title: "Merge it",
        why: "I may not.",
        link: `https://github.com/example/trail/pull/${number}`,
      },
    ],
  });
  const [put] = cards;
  if (put?.kind !== "step") throw new Error("There is no step.");
  const page = await desk.page({ viewport });
  await page.goto(`${desk.url}/chat/${thread}`);
  const card = page.getByRole("region", { name: "Your step: Merge it" });
  return {
    page,
    card,
    number,
    pull: () => github.pulls.get(key) as FakePull,
    thread,
    /** What the button says. */
    name: (base = "develop") => `Merge example/trail #${number} into ${base}`,
    /** The server reads it again, as it does each minute, and tells every open page. */
    async readAgain() {
      ahead += 61_000;
      await desk.app.references.look();
    },
    button: (name: string) => card.getByRole("button", { name, exact: true }),
    step: (): YourStep => desk.app.store.step(put.step.id),
    merges: () => github.merges.filter(({ path }) => path.endsWith(`/${number}/merge`)),
    fits: () =>
      page.evaluate(() => {
        const list = document.querySelector('[aria-label="Conversation"]');
        return [
          (list?.scrollWidth ?? 0) - (list?.clientWidth ?? 0),
          document.body.scrollWidth - innerWidth,
        ];
      }),
  };
}

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`one tap merges what is green, and the step is done, on ${name}`, async () => {
    const { card, button, name: nameOf, number, step, merges, fits } = await given({}, viewport);
    await button(nameOf()).waitFor();
    expect(await fits()).toEqual([0, 0]);
    // A finger that taps twice.
    await button(nameOf()).dblclick();
    await card.getByText("Done, not yet checked").waitFor();
    const line = `Merged example/trail pull request ${number} as ${MERGE_SHA.slice(0, 7)}`;
    await card.getByText(line).waitFor();
    expect(step().answers).toMatchObject([{ answer: "done", words: line }]);
    expect(merges().map(({ body }) => body)).toEqual([
      { sha: headOf(number), merge_method: "merge" },
    ]);
    expect(await card.getByRole("button").count()).toBe(0);
  });

  test(`a check that failed or runs takes a second tap that names it, on ${name}`, async () => {
    const runs = [run("Browser", "failure"), run("Types", null)];
    const {
      page,
      card,
      button,
      name: nameOf,
      merges,
      step,
      fits,
    } = await given({ runs }, viewport);
    // Twice in a row, by finger and by key, is not yet the second tap.
    await button(nameOf()).dblclick();
    const box = card.getByRole("group", { name: "Merge it all the same?" });
    expect(await box.getByRole("listitem").allInnerTexts()).toEqual([
      "Browser failed",
      "Types has not finished",
    ]);
    expect(await fits()).toEqual([0, 0]);
    const hasFocus = (it: Element) => it === document.activeElement;
    expect(await box.evaluate(hasFocus)).toBe(true);
    await page.keyboard.press("Escape");
    expect(await button(nameOf()).evaluate(hasFocus)).toBe(true);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await box.waitFor();
    await button("Back").click();
    expect(merges()).toEqual([]);
    await button(nameOf()).click();
    await button(`${nameOf()} all the same`).click();
    await card.getByText("Done, not yet checked").waitFor();
    expect(merges()).toHaveLength(1);
    expect(step().answers).toHaveLength(1);
  });

  test(`what changes while the card is open takes a look and a tap of its own, on ${name}`, async () => {
    const it = await given({}, viewport);
    const { page, card, button, name: nameOf, number, pull, merges, step, fits } = it;
    const old = headOf(number).slice(0, 7);
    await card.getByText(`A merge commit of ${old}`).waitFor();
    await button(nameOf()).waitFor();
    await page.waitForFunction(() => !document.querySelector("[data-merge=ready] button:disabled"));
    expect(step().looked).toEqual({ head: headOf(number), base: "develop" });

    // The feed brings it, with no tap and no reload.
    pull().pushed = 1;
    await it.readAgain();
    const box = card.getByRole("group", { name: "New commits since you looked" });
    await box.getByText(`You saw ${old}. Now it is ${headOf(number, 1).slice(0, 7)}.`).waitFor();
    expect(await button(nameOf()).count()).toBe(0);
    expect(await fits()).toEqual([0, 0]);
    const compare = `compare/${headOf(number)}...${headOf(number, 1)}`;
    expect(await box.getByRole("link").getAttribute("href")).toEndWith(compare);

    // Neither a reload nor another device takes it for seen.
    await page.reload();
    await box.waitFor();
    const other = await desk.page({ viewport });
    await other.goto(page.url());
    await other.getByRole("group", { name: "New commits since you looked" }).waitFor();
    expect(step().looked?.head).toBe(headOf(number));

    // Then it is aimed at another branch as well.
    pull().base = "main";
    await it.readAgain();
    const both = "New commits since you looked, and it now goes into main";
    await card.getByText("It went into develop. Now it goes into main.").waitFor();
    await card.getByRole("group", { name: both }).waitFor();
    expect(await fits()).toEqual([0, 0]);
    // Twice in a row is not yet a merge.
    await button("I have looked at this").dblclick();
    await button(nameOf("main")).waitFor();
    expect(merges()).toEqual([]);
    expect(step().looked).toEqual({ head: headOf(number, 1), base: "main" });
    // What was said on one device holds on the other.
    await other.getByRole("button", { name: nameOf("main"), exact: true }).waitFor();
    await button(nameOf("main")).click();
    await card.getByText("Done, not yet checked").waitFor();
    await card.getByText(`example/trail #${number} into main, at `).waitFor();
    expect(merges()).toHaveLength(1);
  });

  test(`what changed after the last look is refused, and then shown, on ${name}`, async () => {
    const { card, button, name: nameOf, pull, merges, step } = await given({}, viewport);
    await button(nameOf()).waitFor();
    pull().base = "main";
    await button(nameOf()).click();
    await card
      .getByText(/^It was not merged\. It now goes into main, and not into develop/)
      .waitFor();
    await card.getByRole("group", { name: "It now goes into main" }).waitFor();
    expect([merges(), step().answers]).toEqual([[], []]);
  });
}

test("where GitHub would not merge it there is no button, and the card says why", async () => {
  for (const [pull, why] of [
    [{ mergeable: false }, /has conflicts with/],
    [{ mergeable_state: "blocked" }, /rules of that branch/],
    [{ draft: true }, /it is a draft/],
  ] as const) {
    const { card, button, name: nameOf } = await given(pull, PHONE);
    await card.getByText(why).waitFor();
    expect(await button(nameOf()).count()).toBe(0);
    await button("Done").waitFor();
  }
});

test("GitHub's refusal is said in its words, and the step stays", async () => {
  const { card, button, name: nameOf, step } = await given({}, PHONE);
  github.onMerge = () =>
    Response.json({ message: "Merge commits are not allowed here." }, { status: 405 });
  await button(nameOf()).click();
  await card.getByText(/GitHub says: Merge commits are not allowed here\./).waitFor();
  github.onMerge = null;
  expect(step().answers).toEqual([]);
  await button(nameOf()).waitFor();
});

test("a commit that no check has reported on takes a second tap where there are checks", async () => {
  github.past.add("example/trail");
  const { card, button, name: nameOf, merges } = await given({ runs: [] }, PHONE);
  await button(nameOf()).click();
  await card.getByText("No checks have run on this commit").waitFor();
  expect(merges()).toEqual([]);
  await button(`${nameOf()} all the same`).click();
  await card.getByText("Merged although: No checks have run on this commit").waitFor();
  github.past.clear();
});

test("on the front page such a step opens its card, and nothing merges or says done there", async () => {
  for (const { card } of desk.app.store.needsYou().items) {
    if (card.kind === "step") desk.app.store.withdrawStep(card.step.id);
  }
  const it = await given({}, PHONE);
  await it.button("Merge, and mark as done").waitFor();
  await it.page.goto(`${desk.url}/chat`);
  const now = it.page.getByRole("region", { name: "Now", exact: true });
  await now.getByText("On its card you can merge it, or say that it is done.").waitFor();
  expect(await now.getByRole("button", { name: /Merge|Done/ }).count()).toBe(0);
  await now.getByRole("link", { name: "Open it" }).click();
  await it.button("Merge, and mark as done").waitFor();
  expect(it.merges()).toEqual([]);
});
