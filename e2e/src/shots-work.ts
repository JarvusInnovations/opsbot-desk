import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DESKTOP, PERSON, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of the workers of a bot, in a thread and in the list, at both widths, light and dark.
 *   bun src/shots-work.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-work.ts <directory>");
mkdirSync(into, { recursive: true });

const MINUTE = 60_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

const desk = await startDesk();
/** Only to put times in the past, which nothing else can. */
const raw = new Database(join(desk.config.dataDir, "desk.sqlite"));
try {
  const { store, work } = desk.app;
  store.setPresence({ state: "working" });
  const say = (text: string) =>
    store.sendFromPerson({
      person: PERSON,
      thread: null,
      text,
      files: [],
      sendKey: crypto.randomUUID(),
    });
  let keys = 0;
  interface Past {
    label: string;
    kind: string;
    /** How long ago it started, was last heard from and ended, in milliseconds. */
    started: number;
    last: number;
    ended?: number;
    steps: number;
    step: string;
    link?: string;
  }
  const put = (thread: string, message: string, { label, kind, step, link, ...past }: Past) => {
    const ref = `agent-${++keys}`;
    const { id } = store.startWork(thread, { ref, label, kind, message }).work;
    work.event({ ref, step, link });
    return {
      ref,
      age: () =>
        raw
          .query(
            `UPDATE work SET started_at = ?, last_at = ?, steps = ?,
             ended_at = CASE WHEN ended_at IS NULL THEN NULL ELSE ? END WHERE id = ?`,
          )
          .run(ago(past.started), ago(past.last), past.steps, ago(past.ended ?? 0), id),
    };
  };

  const two = say("Show attachments in the app, and have someone review it before it ships.");
  await desk.post(two.thread, {
    text: "A builder has done the viewers. The review of them is running now.",
  });
  const built = put(two.thread, two.message.id, {
    label: "Builder: attachment viewers",
    kind: "builder",
    started: 61 * MINUTE,
    last: 19 * MINUTE,
    ended: 19 * MINUTE,
    steps: 311,
    step: "Bash git push",
    link: "https://example.com/app/pull/14",
  });
  work.end(built.ref, "finished", "ready for your review");
  built.age();
  const reviewing = put(two.thread, two.message.id, {
    label: "Review: attachment viewers",
    kind: "review",
    started: 12 * MINUTE,
    last: 20_000,
    steps: 37,
    step: "Read server/src/pages.ts",
  });
  reviewing.age();

  const quiet = say("Find out which night trains still run next winter");
  await desk.post(quiet.thread, { text: "Someone is looking through the timetables." });
  put(quiet.thread, quiet.message.id, {
    label: "Research: night trains next winter",
    kind: "research",
    started: 31 * MINUTE,
    last: 12 * MINUTE,
    steps: 54,
    step: "WebFetch timetables.example.com",
  }).age();

  const failed = say("Move the photos to the new store");
  await desk.post(failed.thread, { text: "The first try broke off. I am starting another." });
  const broke = put(failed.thread, failed.message.id, {
    label: "Builder: move the photos",
    kind: "builder",
    started: 50 * MINUTE,
    last: 42 * MINUTE,
    ended: 42 * MINUTE,
    steps: 63,
    step: "Bash bun run move",
  });
  work.end(broke.ref, "failed", "the new store refused files over 25 MB, and nothing was moved");
  broke.age();
  const again = put(failed.thread, failed.message.id, {
    label: "Builder: move the photos in parts",
    kind: "builder",
    started: 6 * MINUTE,
    last: 2 * MINUTE,
    steps: 18,
    step: "Edit scripts/move-photos.ts",
  });
  work.event({ ref: again.ref, state: "waiting" });
  again.age();

  const both = say("Check the backups and the alerts");
  await desk.post(both.thread, { text: "Two are on it." });
  for (const label of ["Check the backups", "Check the alerts"]) {
    put(both.thread, both.message.id, {
      label,
      kind: "research",
      started: 3 * MINUTE,
      last: 5000,
      steps: 9,
      step: "Bash df -h",
    }).age();
  }

  for (const [size, viewport] of [
    ["390", PHONE],
    ["1440", DESKTOP],
  ] as const) {
    for (const colorScheme of ["light", "dark"] as const) {
      const page = await desk.page({ viewport });
      await page.emulateMedia({ colorScheme });
      const shot = (name: string) =>
        page.screenshot({ path: join(into, `${name}-${size}-${colorScheme}.png`) });
      await page.goto(`${desk.url}/chat/list`);
      await page.getByRole("img", { name: "2 workers running", exact: true }).waitFor();
      await shot("list-marks");
      for (const [name, thread, state] of [
        ["running-and-finished", two.thread, "running"],
        ["quiet", quiet.thread, "quiet"],
        ["failed-and-waiting", failed.thread, "failed"],
      ] as const) {
        reviewing.age();
        await page.goto(`${desk.url}/chat/${thread}`);
        await page.locator(`li[id^=m-] + li svg[data-state=${state}]`).waitFor();
        await page.waitForTimeout(300);
        await shot(name);
      }
      await page.context().close();
    }
  }
} finally {
  raw.close();
  await desk.close();
}
