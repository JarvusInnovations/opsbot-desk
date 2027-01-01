import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DESKTOP, PERSON, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of what says that approvals are in plain mode, light and dark.
 *   bun src/shots-plain-mode.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-plain-mode.ts <directory>");
mkdirSync(into, { recursive: true });

const desk = await startDesk({ approvals: "plain" });
const { store, approvals } = desk.app;

function ask(title: string) {
  const { thread } = store.startFromBot(title, { text: "The fix is merged. It needs you." });
  const action = {
    id: "1",
    line: "Deploy the site to production",
    changes: "The new map goes live for everyone",
    kind: "deploy.site",
    target: "production",
    show: { text: "bin/deploy production 4f2a91c" },
  };
  const ends = new Date(Date.now() + 2 * 86_400_000).toISOString();
  const why = "All checks passed, so it can go out today.";
  return store.requestApproval(thread, {}, { why, ends, actions: [action] }).request;
}

try {
  const open = ask("The new map");
  const done = ask("The map, last week");
  await approvals.answer({ kind: "person", id: PERSON, name: "Sam Example" }, done.id, {
    decisions: [{ action: "1", decision: "approved", always: {} }],
  });
  for (const [width, viewport] of [
    ["390", PHONE],
    ["1440", DESKTOP],
  ] as const) {
    for (const dark of [false, true]) {
      const page = await desk.page({ viewport, dark });
      const shot = (name: string) =>
        page.screenshot({ path: join(into, `${name}-${width}-${dark ? "dark" : "light"}.png`) });
      const card = page.getByRole("region", { name: "Approval request" });
      const mark = card.getByText("A record, not a lock", { exact: true });
      await page.goto(`${desk.url}/chat/${open.thread}`);
      await mark.scrollIntoViewIfNeeded();
      await shot("card");
      await mark.click();
      await card.getByText("Your answer is recorded").scrollIntoViewIfNeeded();
      await shot("card-what-it-means");
      await page.goto(`${desk.url}/chat/${done.thread}`);
      await mark.scrollIntoViewIfNeeded();
      await shot("card-answered");
      await page.goto(`${desk.url}/chat`);
      await page.getByText("Approvals are on, in plain mode").scrollIntoViewIfNeeded();
      await shot("status-line");
      await page.goto(`${desk.url}/chat/approvals`);
      await page.getByRole("heading", { name: "deploy.site" }).waitFor();
      await shot("standing");
      await page.context().close();
    }
  }
} finally {
  await desk.close();
}
