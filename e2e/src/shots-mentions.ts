import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type FakePull, TOKEN, fakeGitHub } from "../../server/test/fake-github.ts";
import { PERSON, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of a pull request that a message names: the button on its card, what it asks before the
 * second tap, how it changes with a step beside it, and its details.
 *   bun src/shots-mentions.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-mentions.ts <directory>");
mkdirSync(into, { recursive: true });

const MERGE = "made-up-merge-token-9876543210";
const { github, stop } = fakeGitHub();
github.mergeToken = MERGE;
const dir = mkdtempSync(join(tmpdir(), "desk-mentions-shots-"));
writeFileSync(join(dir, "merge"), MERGE, { mode: 0o600 });
const run = (name: string, conclusion: string | null) => ({
  name,
  status: conclusion ? "completed" : "in_progress",
  conclusion,
});
const passed = [run("Lint", "success"), run("Browser", "success"), run("Types", "success")];
const red = [run("Lint", "success"), run("Browser", "failure"), run("Types", null)];
const body = `The trail map is hard to read at night. This gives it **colors of its own** after sunset.

- [x] Huts and springs keep their shapes
- [x] The legend follows
- [ ] Photos are left as they are

See \`colors.ts\` for the values. ${"Each color was looked at on a phone outside, next to the day's. ".repeat(12)}

## How it was tested

On two phones, in the dark.`;
const PULLS: Record<string, FakePull> = {
  ready: { title: "Night colors for the trail map", runs: passed },
  confirm: { title: "Keep the legend off the trail on small phones", runs: red },
  blocked: { title: "Offline tiles", mergeable_state: "blocked", awaited: true, runs: passed },
  "new-commits": { title: "Show the huts", runs: passed },
  merged: { title: "Warmer grays", runs: passed },
  details: { title: "Night colors for the trail map", runs: red },
};

let number = 0;
/** The server's clock runs ahead, since one Desk asks GitHub for only so much in a minute. */
let ahead = 0;
for (const { size, viewport, dark } of [
  { size: "390", viewport: PHONE, dark: true },
  { size: "1280", viewport: { width: 1280, height: 860 }, dark: false },
]) {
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
      number += 1;
      ahead += 61_000;
      const key = `example/trail#${number}`;
      const link = `https://github.com/example/trail/pull/${number}`;
      github.pulls.set(key, { body, labels: ["map", "night"], files: 6, ...pull });
      const { thread } = desk.app.store.sendFromPerson({
        person: PERSON,
        thread: null,
        text: "How far is the map?",
        files: [],
        sendKey: crypto.randomUUID(),
      });
      await desk.post(thread, { text: `The colors are ready to look at: ${link}` });
      if (name === "merged") {
        await desk.post(thread, {
          cards: [{ kind: "step", title: "Merge it", why: "The map waits on it.", link }],
        });
      }
      await desk.app.references.look();
      await page.goto(`${desk.url}/chat/${thread}`);
      const card = page.locator('[id^="c-"]').first();
      await card.locator("[data-reference]").first().waitFor();
      const button = card.getByRole("button", { name: /^Merge example/ });
      if (name !== "blocked") await button.click({ trial: true });
      if (name === "confirm" || name === "merged") await button.click();
      if (name === "merged") await page.getByText(/ is merged\./).waitFor();
      if (name === "new-commits") {
        github.pulls.set(key, { body, ...pull, pushed: 1 });
        ahead += 61_000;
        await desk.app.references.look();
        await card.getByRole("button", { name: "I have looked at this" }).click({ trial: true });
      }
      if (name === "details") {
        if (viewport === PHONE) await card.getByRole("button", { name: /^More about/ }).tap();
        else await page.locator(".markdown a[aria-expanded]").first().hover();
        await page.getByRole("dialog").getByText("By kim-example").waitFor();
      } else await page.mouse.move(2, 2);
      await page.waitForTimeout(500);
      await page.screenshot({ path: join(into, `${name}-${size}-${dark ? "dark" : "light"}.png`) });
    }
  } finally {
    await desk.close();
  }
}
stop();
rmSync(dir, { recursive: true, force: true });
