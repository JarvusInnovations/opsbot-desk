import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { TOKEN, fakeGitHub } from "../../server/test/fake-github.ts";
import { PERSON, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of a worker's card with its pull request: on a phone in the dark, and wide in the light.
 *   bun src/shots-work-references.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-work-references.ts <directory>");
mkdirSync(into, { recursive: true });

const { github, stop } = fakeGitHub();
const passed = [{ status: "completed", conclusion: "success" }];
github.pulls.set("example/trail#12", { title: "Night colors for the trail map", runs: passed });
github.pulls.set("example/trail#13", {
  title: "Keep the legend off the trail",
  head: "feat/legend",
  runs: [{ status: "in_progress", conclusion: null, name: "Browser tests" }],
});

const desk = await startDesk({
  env: { DESK_GITHUB_TOKEN: TOKEN, DESK_REPO_TAGS: "example/trail=TRAIL" },
  githubApi: github.api,
});
try {
  const { store, work, branches, references } = desk.app;
  store.setPresence({ state: "working" });
  const { thread, message } = store.sendFromPerson({
    person: PERSON,
    thread: null,
    text: "Make the trail map readable at night, and keep the legend off the trail.",
    files: [],
    sendKey: crypto.randomUUID(),
  });
  await desk.post(thread, { text: "Two builders are on it, one for each." });
  const start = (ref: string, label: string, on?: { repo: string; branch: string }) =>
    store.startWork(thread, { ref, label, kind: "builder", message: message.id, on });
  start("agent-1", "Builder: night colors");
  start("agent-2", "Builder: the legend", { repo: "example/trail", branch: "feat/legend" });
  const at = () => new Date().toISOString();
  work.event({ ref: "agent-1", at: at(), step: "Bash git push" });
  const item = { repo: "example/trail", number: 12, type: "pr" } as const;
  work.event({ ref: "agent-1", at: at(), seen: "reported", references: [item] });
  work.event({ ref: "agent-2", at: at(), step: "Edit client/src/legend.ts" });
  for (let i = 0; i < 100 && store.references.ofThread(thread).length < 2; i++) {
    await branches.look();
    await Bun.sleep(50);
  }
  await references.look();
  for (const [name, options] of [
    ["worker-pull-request-390-dark", { viewport: PHONE, dark: true }],
    ["worker-pull-request-1280-light", { viewport: { width: 1280, height: 800 }, dark: false }],
  ] as const) {
    const page = await desk.page(options);
    await page.goto(`${desk.url}/chat/${thread}`);
    await page.getByRole("link", { name: /TRAIL PR#13/ }).waitFor();
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(into, `${name}.png`) });
    await page.context().close();
  }
} finally {
  await desk.close();
  stop();
}
