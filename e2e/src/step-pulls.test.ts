import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { TOKEN, fakeGitHub } from "../../server/test/fake-github.ts";
import { DESKTOP, PERSON, PHONE, type RunningDesk, sendNow, startDesk } from "./desk.ts";

/*
 * A step that leads to pull requests, as the person sees it. GitHub is a stand-in on this machine.
 * It has a Desk of its own, because one Desk asks GitHub for only so much in a minute.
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
    const page = await desk.page({ viewport, clock: true });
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
    await sendNow(page);
    await step.getByText("Done, not yet checked").waitFor();
  });
}
