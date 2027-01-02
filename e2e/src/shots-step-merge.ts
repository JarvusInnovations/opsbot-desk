import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TOKEN, type FakePull, fakeGitHub } from "../../server/test/fake-github.ts";
import { DESKTOP, PERSON, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of the button that merges, however the pull request stands, at both widths, light and dark.
 *   bun src/shots-step-merge.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-step-merge.ts <directory>");
mkdirSync(into, { recursive: true });

const MERGE = "made-up-merge-token-9876543210";
const { github, stop } = fakeGitHub();
github.mergeToken = MERGE;
const dir = mkdtempSync(join(tmpdir(), "desk-merge-shots-"));
writeFileSync(join(dir, "merge"), MERGE, { mode: 0o600 });
const run = (name: string, conclusion: string | null) => ({
  name,
  status: conclusion ? "completed" : "in_progress",
  conclusion,
});
const passed = [run("Lint", "success"), run("Browser", "success")];
const red = [run("Lint", "success"), run("Browser", "failure"), run("Types", null)];
const moving = { title: "Show the huts", runs: passed };
const PULLS: Record<string, FakePull> = {
  ready: { title: "Night colors for the trail map", runs: passed },
  failing: { title: "Keep the legend off the trail on small phones", runs: red },
  confirm: { title: "Keep the legend off the trail on small phones", runs: red },
  conflicts: { title: "Move the huts", mergeable: false, runs: passed },
  blocked: { title: "Offline tiles", mergeable_state: "blocked", awaited: true, runs: passed },
  behind: { title: "Larger numbers", mergeable_state: "behind", runs: passed },
  draft: { title: "Try another font", draft: true },
  "working-out": { title: "Sort the photos", mergeable: null, runs: passed },
  "no-checks": { title: "A new legend" },
  "new-commits": moving,
  "new-base": moving,
  long: { title: "Night colors", base: `release/${"a-long-name-".repeat(6)}`, runs: passed },
  merging: { title: "Shorter names", runs: passed },
  done: { title: "Warmer grays", runs: passed },
  "merged-elsewhere": { title: "Move the photos", state: "closed", merged: true },
  closed: { title: "Rewrite the importer", state: "closed" },
};
github.past.add("example/trail");

let first = 0;
/** The server's clock runs ahead, since one Desk asks GitHub for only so much in a minute. */
let ahead = 0;
for (const [size, viewport] of [
  ["390", PHONE],
  ["1440", DESKTOP],
] as const) {
  for (const dark of [false, true]) {
    const desk = await startDesk({
      env: {
        DESK_GITHUB_TOKEN: TOKEN,
        DESK_GITHUB_MERGE_TOKEN_FILES: `example=${join(dir, "merge")}`,
        DESK_REPO_TAGS: "example/trail=TRAIL",
      },
      githubApi: github.api,
      now: () => new Date(Date.now() + ahead),
    });
    try {
      desk.app.store.setPresence({ state: "idle" });
      const page = await desk.page({ viewport, dark });
      for (const [name, pull] of Object.entries(PULLS)) {
        const number = ++first;
        ahead += 61_000;
        github.pulls.set(`example/trail#${number}`, { ...pull });
        const { thread } = desk.app.store.sendFromPerson({
          person: PERSON,
          thread: null,
          text: "Is the map ready?",
          files: [],
          sendKey: crypto.randomUUID(),
        });
        await desk.post(thread, {
          text: "One thing only you can do:",
          cards: [
            {
              kind: "step",
              title: "Merge the pull request",
              why: "I may not merge it, and the map waits on it.",
              link: `https://github.com/example/trail/pull/${number}`,
            },
          ],
        });
        await page.goto(`${desk.url}/chat/${thread}`);
        const step = page.getByRole("region", { name: /^Your step: / });
        await step.locator("[data-reference]").first().waitFor({ timeout: 90_000 });
        const button = step.getByRole("button", { name: /^Merge example/ });
        if (name === "confirm" || name === "no-checks") await button.click();
        if (name === "ready" || name === "long") await button.click({ trial: true });
        if (name === "new-commits" || name === "new-base") {
          await button.click({ trial: true });
          const change = name === "new-base" ? { base: "main" } : { pushed: 1 };
          github.pulls.set(`example/trail#${number}`, { ...moving, ...change });
          ahead += 61_000;
          await desk.app.references.look();
          await step.getByRole("button", { name: "I have looked at this" }).click({ trial: true });
        }
        if (name === "done") {
          await button.click();
          await step.getByText("Done, not yet checked").waitFor();
        }
        let go = () => {};
        if (name === "merging") {
          github.onMerge = () => new Promise((done) => (go = () => done(undefined)));
          await button.click();
          await step.getByText("Merging…").waitFor();
        }
        await step.scrollIntoViewIfNeeded();
        await page.waitForTimeout(400);
        await page.screenshot({
          path: join(into, `${name}-${size}-${dark ? "dark" : "light"}.png`),
        });
        go();
        github.onMerge = null;
      }
    } finally {
      await desk.close();
    }
  }
}
stop();
rmSync(dir, { recursive: true, force: true });
