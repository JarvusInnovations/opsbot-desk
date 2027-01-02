import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { TOKEN, type FakePull, fakeGitHub } from "../../server/test/fake-github.ts";
import { DESKTOP, PERSON, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of steps that lead to pull requests, however those stand, at both widths, light and dark.
 *   bun src/shots-step-pulls.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-step-pulls.ts <directory>");
mkdirSync(into, { recursive: true });

const { github, stop } = fakeGitHub();
const run = (name: string, conclusion: string | null) => ({
  name,
  status: conclusion ? "completed" : "in_progress",
  conclusion,
});
const passed = [run("Lint", "success"), run("Browser", "success")];
const pulls: [string, FakePull | null][] = [
  [
    "green",
    {
      title: "Night colors for the trail map",
      runs: passed,
      reviews: [{ user: { id: 1 }, state: "APPROVED" }],
    },
  ],
  [
    "failing",
    {
      title: "Keep the legend off the trail on small phones, in both directions of the map",
      runs: [run("Lint", "success"), run("Browser", "failure")],
    },
  ],
  ["pending", { title: "Offline tiles", runs: [run("Lint", "success"), run("Browser", null)] }],
  ["draft", { title: "Try another font", draft: true }],
  ["conflicts", { title: "Move the huts", mergeable: false, runs: passed }],
  ["merged", { title: "Move the photos", state: "closed", merged: true }],
  ["closed", { title: "Rewrite the importer", state: "closed" }],
  ["unreadable", null],
];
const at = (n: number) => `https://github.com/example/trail/pull/${n}`;
pulls.forEach(([, pull], i) => pull && github.pulls.set(`example/trail#${i + 1}`, pull));

const desk = await startDesk({
  env: { DESK_GITHUB_TOKEN: TOKEN, DESK_REPO_TAGS: "example/trail=TRAIL" },
  githubApi: github.api,
});
try {
  const { store, references } = desk.app;
  store.setPresence({ state: "idle" });
  const given = async (name: string, card: object) => {
    const { thread } = store.sendFromPerson({
      person: PERSON,
      thread: null,
      text: "Is the map ready?",
      files: [],
      sendKey: crypto.randomUUID(),
    });
    await desk.post(thread, {
      text: "One thing only you can do:",
      cards: [{ kind: "step", why: "I may not merge it, and the map waits on it.", ...card }],
    });
    return [name, thread] as const;
  };
  const threads = [];
  for (const [i, [name]] of pulls.entries()) {
    threads.push(
      await given(name, { title: "Merge the pull request", how: ["Read it."], link: at(i + 1) }),
    );
  }
  threads.push(
    await given("several", {
      title: "Merge these, in this order",
      how: [
        `Merge ${at(6)}`,
        `Then ${at(1)}`,
        `Then ${at(2)}, once it is green`,
        `Then [the one that moves the huts](${at(5)})`,
        `Then ${at(3)} and ${at(4)}`,
        `Last ${at(8)}`,
      ],
      link: at(1),
    }),
  );
  await references.look();

  for (const [size, viewport] of [
    ["390", PHONE],
    ["1440", DESKTOP],
  ] as const) {
    for (const dark of [false, true]) {
      const page = await desk.page({ viewport, dark });
      for (const [name, thread] of threads) {
        await page.goto(`${desk.url}/chat/${thread}`);
        const step = page.getByRole("region", { name: /^Your step: / });
        await step.waitFor();
        await step.scrollIntoViewIfNeeded();
        await page.waitForTimeout(300);
        await page.screenshot({
          path: join(into, `${name}-${size}-${dark ? "dark" : "light"}.png`),
        });
      }
      await page.context().close();
    }
  }
} finally {
  await desk.close();
  stop();
}
