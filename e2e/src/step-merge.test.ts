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
const BUTTON = "Merge, and mark as done";

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`one tap merges what is green, and the step is done, on ${name}`, async () => {
    const { card, button, number, step, merges, fits } = await given({}, viewport);
    await button(BUTTON).waitFor();
    expect(await fits()).toEqual([0, 0]);
    // A finger that taps twice.
    await button(BUTTON).dblclick();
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
    const { page, card, button, merges, step, fits } = await given({ runs }, viewport);
    // Twice in a row, by finger and by key, is not yet the second tap.
    await button(BUTTON).dblclick();
    const box = card.getByRole("group", { name: "Merge it all the same?" });
    expect(await box.getByRole("listitem").allInnerTexts()).toEqual([
      "Browser failed",
      "Types has not finished",
    ]);
    expect(await fits()).toEqual([0, 0]);
    const hasFocus = (it: Element) => it === document.activeElement;
    expect(await box.evaluate(hasFocus)).toBe(true);
    await page.keyboard.press("Escape");
    expect(await button(BUTTON).evaluate(hasFocus)).toBe(true);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    await box.waitFor();
    await button("Back").click();
    expect(merges()).toEqual([]);
    await button(BUTTON).click();
    await button("Merge all the same").click();
    await card.getByText("Done, not yet checked").waitFor();
    expect(merges()).toHaveLength(1);
    expect(step().answers).toHaveLength(1);
  });

  test(`new commits are shown first, and take a tap of their own, on ${name}`, async () => {
    const { card, button, number, pull, merges, step } = await given({}, viewport);
    await card.getByText(`A merge commit of ${headOf(number).slice(0, 7)}`).waitFor();
    pull().pushed = 1;
    await button(BUTTON).click();
    await card.getByText(/^It was not merged\. It has new commits/).waitFor();
    await card.getByText(`A merge commit of ${headOf(number, 1).slice(0, 7)}`).waitFor();
    expect(merges()).toEqual([]);
    expect(step().answers).toEqual([]);
    await button(BUTTON).click();
    await card.getByText("Done, not yet checked").waitFor();
    expect(merges()).toHaveLength(1);
  });
}

test("where GitHub would not merge it there is no button, and the card says why", async () => {
  for (const [pull, why] of [
    [{ mergeable: false }, /has conflicts/],
    [{ mergeable_state: "blocked" }, /rules of the branch/],
    [{ draft: true }, /it is a draft/],
  ] as const) {
    const { card, button } = await given(pull, PHONE);
    await card.getByText(why).waitFor();
    expect(await button(BUTTON).count()).toBe(0);
    await button("Done").waitFor();
  }
});

test("GitHub's refusal is said in its words, and the step stays", async () => {
  const { card, button, step } = await given({}, PHONE);
  github.onMerge = () =>
    Response.json({ message: "Merge commits are not allowed here." }, { status: 405 });
  await button(BUTTON).click();
  await card.getByText(/GitHub says: Merge commits are not allowed here\./).waitFor();
  github.onMerge = null;
  expect(step().answers).toEqual([]);
  await button(BUTTON).waitFor();
});
