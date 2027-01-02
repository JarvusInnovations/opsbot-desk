import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Message } from "../../server/src/api.ts";
import { DESKTOP, PERSON, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of the bot's tasks in what needs the person, with cards and without, when the list is old,
 * and of a card that closed with its task, at both widths, light and dark.
 *   bun src/shots-records.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-records.ts <directory>");
mkdirSync(into, { recursive: true });

const HOUR = 60 * 60_000;
let ago = 0;
const desk = await startDesk({ now: () => new Date(Date.now() - ago) });
try {
  const { store } = desk.app;
  const day = (days: number) => new Date(Date.now() + days * 24 * HOUR).toISOString().slice(0, 10);
  const say = (text: string) =>
    store.sendFromPerson({
      person: PERSON,
      thread: null,
      text,
      files: [],
      sendKey: crypto.randomUUID(),
    }).thread;
  const step = async (thread: string, title: string, record?: object) => {
    const card = {
      kind: "step",
      title,
      why: "The old one ends in May.",
      ...(record && { record }),
    };
    return (await desk.post(thread, { text: "One thing for you:", cards: [card] })) as Message;
  };
  const shoot = async (name: string, path: string, isReady: string, act = async () => {}) => {
    for (const [size, viewport] of [
      ["390", PHONE],
      ["1440", DESKTOP],
    ] as const) {
      for (const dark of [false, true]) {
        const page = await desk.page({ viewport, dark });
        await page.goto(desk.url + path);
        await page.getByText(isReady).last().waitFor();
        await act();
        await page.waitForTimeout(400);
        await page.screenshot({
          path: join(into, `${name}-${size}-${dark ? "dark" : "light"}.png`),
        });
        await page.context().close();
      }
    }
  };
  const TASKS = [
    { id: "renew-the-permit", title: "Renew the permit", due: day(40) },
    {
      id: "call-the-hut",
      title: "Call the hut and ask whether the small room is free for the second weekend in May",
      due: day(4),
      url: "https://example.com/tasks/call-the-hut",
    },
    { id: "pay-the-club", title: "Pay the club", rank: 1, url: "https://example.com/tasks/pay" },
    { id: "seeds", title: "Choose the seeds for the garden", rank: 2 },
    { id: "boots", title: "Bring the boots to be mended", rank: 3 },
  ];

  ago = 3.3 * HOUR;
  await desk.post(say("What is the weather on Saturday?"), { text: "Dry until the evening." });
  const permit = say("The permit for the trail");
  const { record } = { record: { sheet: "tasks", id: "renew-the-permit" } };
  await step(permit, "Renew the permit at the town office", record);
  store.setPresence({ state: "idle" });
  await shoot("home-untold", "/chat", "has not sent this list yet");
  store.syncRecords("tasks", TASKS);
  await shoot("home-stale", "/chat", "as of 3 h ago");
  await shoot("view-stale", "/chat/needs-you", "as of 3 h ago");

  ago = 0;
  store.syncRecords("tasks", TASKS);
  store.setPresence({ state: "idle" });
  await step(say("Show how the changes stand on the map"), "Create a token that can read the map");
  await shoot("home", "/chat", "Show all");
  await shoot("view", "/chat/needs-you", "Bring the boots");
  store.markRecordDone({ sheet: "tasks", id: "call-the-hut" }, PERSON);
  await shoot("home-sent", "/chat", "Sent to Assistant");
  await shoot("card-open", `/chat/${permit}`, "Never paste a secret");
  store.recordClosed(record, "You told me on the phone that the office renewed it.");
  await shoot("card-closed", `/chat/${permit}`, "Done outside the Desk");
} finally {
  await desk.close();
}
