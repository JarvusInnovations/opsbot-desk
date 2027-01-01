import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { TOKEN, fakeGitHub } from "../../server/test/fake-github.ts";
import { DESKTOP, PERSON, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of the checks on the card of a pull request, at both widths, light and dark.
 *   bun src/shots-checks.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-checks.ts <directory>");
mkdirSync(into, { recursive: true });

const { github, stop } = fakeGitHub();
const check = (name: string, conclusion: string | null, status = "completed") => ({
  name,
  status,
  conclusion,
  html_url: "https://github.com/example/trail/runs/1",
});
const page = "https://example.com/ci";
github.pulls.set("example/trail#12", {
  title: "Night colors for the trail map",
  awaited: true,
  runs: [
    check("Lint, format, types (server)", "success"),
    check("Tests (server)", "failure"),
    check(
      "Main flows in the browser, on a phone and on a desktop, light and dark",
      null,
      "in_progress",
    ),
    check("Tests (client)", null, "in_progress"),
    check("Deploy preview", null, "queued"),
    check("Docs", "skipped"),
    check("Nightly", "cancelled"),
  ],
  contexts: [
    { context: "ci/tiles", state: "success", target_url: page },
    { context: "ci/legend", state: "success" },
    { context: "ci/fonts", state: "success", target_url: page },
  ],
});
github.pulls.set("example/trail#13", {
  title: "Offline tiles",
  runs: [check("Build", null, "in_progress"), check("Lint", "success")],
});
github.pulls.set("example/trail#14", { title: "Another font", runs: [check("Build", "success")] });
const at = (n: number) => `https://github.com/example/trail/pull/${n}`;

const desk = await startDesk({
  env: { DESK_GITHUB_TOKEN: TOKEN, DESK_REPO_TAGS: "example/trail=TRAIL" },
  githubApi: github.api,
});
try {
  const { store, references } = desk.app;
  store.setPresence({ state: "idle" });
  const { thread } = store.sendFromPerson({
    person: PERSON,
    thread: null,
    text: "How far is the map?",
    files: [],
    sendKey: crypto.randomUUID(),
  });
  await desk.post(thread, {
    text: `${at(12)} needs work, ${at(13)} is nearly there, ${at(14)} is ready.`,
  });
  await references.look();
  for (const [size, viewport] of [
    ["390", PHONE],
    ["1440", DESKTOP],
  ] as const) {
    for (const dark of [false, true]) {
      const tab = await desk.page({ viewport, dark });
      await tab.goto(`${desk.url}/chat/${thread}`);
      await tab.getByRole("list", { name: "Checks" }).first().waitFor();
      await tab.waitForTimeout(400);
      await tab.screenshot({ path: join(into, `checks-${size}-${dark ? "dark" : "light"}.png`) });
      await tab.context().close();
    }
  }
} finally {
  await desk.close();
  stop();
}
