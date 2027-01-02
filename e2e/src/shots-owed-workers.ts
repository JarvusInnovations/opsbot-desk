import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DESKTOP, PERSON, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of the workers at what the bot owes: the card with one that runs and one that is finished,
 * the view of all that is owed with its chips, and the card of a worker with what it is for.
 *   bun src/shots-owed-workers.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-owed-workers.ts <directory>");
mkdirSync(into, { recursive: true });

const MINUTE = 60_000;
/** How long ago it is, as far as the server knows. */
let back = 0;
const desk = await startDesk({
  env: { DESK_BOT_NAME: "Robin" },
  now: () => new Date(Date.now() - back * MINUTE),
});
try {
  const { store, work } = desk.app;
  /** A chat in which the bot promised this, so many minutes ago. */
  const promise = async (title: string, icon: string, what: string, minutes: number) => {
    back = minutes;
    const { thread } = store.sendFromPerson({
      person: PERSON,
      thread: null,
      text: title,
      files: [],
      sendKey: crypto.randomUUID(),
    });
    store.nameThread(thread, "bot", { title, icon });
    await desk.post(thread, { text: "I will.", cards: [{ kind: "owed", what }] });
    const item = store.owing().items.find((one) => one.thread.id === thread);
    if (item?.card.kind !== "owed") throw new Error("Nothing is owed there.");
    return { thread, owed: [item.card.owed.id] };
  };
  const end = (ref: string, state: "finished" | "failed", outcome: string, minutes: number) => {
    back = minutes;
    work.end(ref, state, outcome);
  };

  const trail = await promise(
    "Get the trail page ready",
    "\u{1f97e}",
    "Put the new legend on the trail map, for small phones too",
    170,
  );
  back = 80;
  store.startWork(trail.thread, {
    ref: "a",
    label: "Builder: the legend on small phones",
    kind: "builder",
    owed: trail.owed,
  });
  end("a", "finished", "The legend folds away under 400 px, and the tests pass", 30);
  back = 9;
  store.startWork(trail.thread, {
    ref: "b",
    label: "Reviewer: the legend by night",
    kind: "reviewer",
    owed: trail.owed,
  });
  back = 0;
  work.event({ ref: "b", step: "Read client/src/colors.ts" });

  const hut = await promise(
    "Hut trip in May",
    "\u{1f3d5}\ufe0f",
    "Compare the two huts for the second weekend",
    140,
  );
  back = 20;
  for (const ref of ["c", "d"]) {
    store.startWork(hut.thread, { ref, label: `Research ${ref}`, kind: "builder", owed: hut.owed });
  }
  const grid = await promise(
    "Agree on the grid, its colors and the title section",
    "\u{1f4d0}",
    "Write the title section into the grid spec",
    60,
  );
  store.startWork(grid.thread, { ref: "e", label: "Builder", kind: "builder", owed: grid.owed });
  end("e", "finished", "Ready", 15);
  await promise("Night trains to the coast", "\u{1f682}", "Ask for the fares with bikes", 50);
  const news = await promise("The newsletter", "\u{1f4f0}", "Write the first paragraph", 20);
  store.startWork(news.thread, { ref: "f", label: "Writer", owed: news.owed });
  back = 0;
  work.event({ ref: "f", state: "waiting" });
  store.setPresence({ state: "idle" });

  for (const [size, viewport] of [
    ["390", PHONE],
    ["1440", DESKTOP],
  ] as const) {
    for (const dark of [false, true]) {
      const page = await desk.page({ viewport, dark });
      const shot = async (name: string) => {
        await page.waitForTimeout(300);
        await page.screenshot({
          path: join(into, `${name}-${size}-${dark ? "dark" : "light"}.png`),
        });
      };
      await page.goto(`${desk.url}/chat/owed`);
      await page.getByText("2 running").waitFor();
      await shot("owes-screen");
      await page.goto(`${desk.url}/chat/${trail.thread}`);
      await page.getByRole("button", { name: /^Open the reviewer working on/ }).waitFor();
      await shot("owed-card-and-work-cards");
      await page.goto(`${desk.url}/chat/owed`);
      await page.getByRole("link", { name: /: 1 reviewer running$/ }).click();
      await page.locator("div[id^=c-].outline-ink").waitFor();
      await shot("jump-to-work-card");
      await page.goto(`${desk.url}/chat/${trail.thread}`);
      await page.getByRole("button", { name: /^Open items: / }).click();
      await page.getByText("In flight").waitFor();
      await shot("drawer");
      await page.context().close();
    }
  }
} finally {
  await desk.close();
}
