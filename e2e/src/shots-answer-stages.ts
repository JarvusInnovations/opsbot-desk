import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DESKTOP, PERSON, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of an answered approval card while its answer is on its way, light and dark.
 *   bun src/shots-answer-stages.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-answer-stages.ts <directory>");
mkdirSync(into, { recursive: true });

const desk = await startDesk({ approvals: "plain" });
const { store, approvals } = desk.app;
const sam = { kind: "person", id: PERSON, name: "Sam Example" } as const;

try {
  for (const dark of [false, true]) {
    for (const [size, viewport] of [
      ["390x844", PHONE],
      ["1440x900", DESKTOP],
    ] as const) {
      store.setPresence({ state: "idle" });
      const { thread } = store.startFromBot("The new map", { text: "The fix is merged." });
      const { request } = store.requestApproval(
        thread,
        {},
        {
          why: "All checks passed, so it can go out today.",
          ends: new Date(Date.now() + 2 * 86_400_000).toISOString(),
          actions: [
            {
              id: "1",
              line: "Deploy the site to production",
              changes: "The new map goes live for everyone",
              kind: "deploy.site",
              target: "production",
              show: { text: "bin/deploy production 4f2a91c" },
            },
            {
              id: "2",
              line: "Delete last year’s archive",
              kind: "files.delete",
              target: "archive/2025",
            },
          ],
        },
      );
      await approvals.answer(sam, request.id, {
        decisions: [
          { action: "1", decision: "approved" },
          { action: "2", decision: "declined" },
        ],
      });
      const page = await desk.page({ viewport, dark });
      await page.goto(`${desk.url}/chat/${thread}`);
      const shot = async (name: string, words: string) => {
        await page.getByText(words, { exact: true }).waitFor();
        await page.waitForTimeout(400);
        await page.screenshot({
          path: join(into, `${name}-${size}-${dark ? "dark" : "light"}.png`),
        });
      };
      store.markStage([request.id], "delivered");
      await shot("delivered", "Delivered");
      await page.goto(`${desk.url}/chat`);
      await page.getByRole("img", { name: "1 message delivered" }).first().waitFor();
      await page.screenshot({ path: join(into, `list-${size}-${dark ? "dark" : "light"}.png`) });
      await page.goto(`${desk.url}/chat/${thread}`);
      store.setPresence({ state: "working", text: "Reading “The new map”" });
      store.markStage([request.id], "reading");
      await shot("reading", "Assistant is reading this");
      store.postFromBot(thread, { answers: request.message, step: "Deploying the site" });
      await approvals.claim({
        request: request.id,
        action: "1",
        fingerprint: request.actions[0]?.fingerprint,
      });
      await shot("step", "Deploying the site…");
      await page.context().close();
    }
  }
} finally {
  await desk.close();
}
