import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DESKTOP, PERSON, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of what the bot owes at a later time: its card before and after it woke, the line of a chat
 * that came back from the archive, the view of all that is owed, and the chip without a number.
 *   bun src/shots-owed-wakes.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-owed-wakes.ts <directory>");
mkdirSync(into, { recursive: true });

const ZONE = "America/New_York";
const MINUTE = 60_000;
/** A Saturday, 10:00 am in New York. */
const SATURDAY = Date.parse("2026-01-03T15:00:00Z");
let now = SATURDAY;
const desk = await startDesk({
  env: { DESK_BOT_NAME: "Robin", DESK_TIME_ZONE: ZONE },
  now: () => new Date(now),
});
try {
  const { store, owedWakes } = desk.app;
  const say = (text: string) =>
    store.sendFromPerson({
      person: PERSON,
      thread: null,
      text,
      files: [],
      sendKey: crypto.randomUUID(),
    });
  const promise = async (title: string, icon: string, what: string, wakes?: string) => {
    const { thread } = say(title);
    store.nameThread(thread, "bot", { title, icon });
    await desk.post(thread, {
      text: "I will.",
      cards: [{ kind: "owed", what, ...(wakes ? { wakes_at: wakes } : {}) }],
    });
    return thread;
  };
  const league = await promise("The winter league", "🏆", "Run the standings", "2026-01-05");
  const design = await promise(
    "Trail map, second edition",
    "🗺️",
    "Start the design of the back of the map, with the huts and the two new trails",
    "2026-01-09 14:30",
  );
  await promise("Hut trip in May", "🏕️", "Look whether the book of the hut is open", "2026-02-02");

  const shoot = async (name: string, path: string, until: string) => {
    for (const [size, viewport] of [
      ["390", PHONE],
      ["1440", DESKTOP],
    ] as const) {
      for (const dark of [false, true]) {
        const page = await desk.page({ viewport, dark, zone: ZONE });
        await page.clock.install({ time: now });
        await page.goto(desk.url + path);
        await page.getByText(until).filter({ visible: true }).first().waitFor();
        await page.waitForTimeout(300);
        await page.screenshot({ path: join(into, `${name}-${size}${dark ? "-dark" : ""}.png`) });
        await desk.closePages();
      }
    }
  };
  await shoot("list-only-scheduled", "/chat/list", "Hut trip in May");
  await shoot("view-only-scheduled", "/chat/owed", "Hut trip in May");
  await shoot("card-scheduled", `/chat/${design}`, "Wakes");

  store.archiveThread(league, "person", { person: PERSON });
  now = Date.parse("2026-01-05T13:00:00Z");
  owedWakes.look();
  now += 12 * MINUTE;
  await promise("Receipts", "🧾", "Put the three missing receipts into the folder");
  now += 3 * MINUTE;
  await shoot("view-both", "/chat/owed", "Run the standings");
  await shoot("card-woken", `/chat/${league}`, "Back from the archive");
} finally {
  await desk.close();
}
