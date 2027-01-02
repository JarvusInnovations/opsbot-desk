import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DESKTOP, PERSON, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of what the bot owes: its card in every state, the drawer, the chat list with both kinds
 * of count, and the chip in its header, at both widths, light and dark.
 *   bun src/shots-owed.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-owed.ts <directory>");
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
  const say = (text: string, thread: string | null = null) =>
    store.sendFromPerson({
      person: PERSON,
      thread,
      text,
      files: [],
      sendKey: crypto.randomUUID(),
    });
  const owed = (what: string, more: object = {}) => ({ kind: "owed", what, ...more });
  const idOf = (what: string) => {
    for (const { card } of store.owing().items) {
      if (card.kind === "owed" && card.owed.what === what) return card.owed.id;
    }
    throw new Error(`Nobody owes ${what}.`);
  };

  back = 400;
  const states = say("Agree on the grid, its colors and the title");
  await desk.post(states.thread, {
    text: "Agreed on all three. I write the title section and the color table next.",
    cards: [
      owed("Write the title section into the grid spec", { waits_on: "the builder" }),
      owed("Put the color table into the spec"),
      owed("Draw the second layout"),
    ],
  });
  back = 200;
  say("Good. We go with the first layout.", states.thread);
  await desk.post(states.thread, {
    text: "The color table is in the spec, with the contrast of each pair.",
    settles: [idOf("Put the color table into the spec")],
  });
  store.settleOwed(idOf("Draw the second layout"), {
    state: "dropped",
    words: "You chose the first layout",
  });
  back = 12;
  await desk.post(states.thread, {
    text: "I will tell the others once it is out.",
    cards: [owed("Tell the others that the spec is out")],
  });
  back = 4;
  store.nudgeOwed(idOf("Tell the others that the spec is out"), PERSON);

  back = 170;
  const busy = say("Get the trail page ready");
  const ask = {
    kind: "ask",
    text: "Show the huts on the map as well?",
    why: "The page cannot go out without it.",
    options: [{ label: "Yes" }, { label: "No" }],
  };
  await desk.post(busy.thread, {
    text: "One question. I review the map as soon as the builder is done.",
    cards: [ask, owed("Review the new map and say what is left", { ref: "map" })],
  });
  back = 30;
  await desk.post(busy.thread, { text: "Then this.", cards: [owed("Check it on three phones")] });
  back = 9;
  store.startWork(busy.thread, { ref: "map", label: "Builder: the legend on small phones" });
  store.startWork(busy.thread, { ref: "check", label: "Reviewer: night colors" });
  back = 0;
  work.event({ ref: "map", step: "Edit client/src/map.ts" });
  work.event({ ref: "check", step: "Read client/src/colors.ts" });

  const more: [number, string, string, string][] = [
    [90, "Hut trip in May", "\u{1f3d5}\ufe0f", "Compare the two huts for the second weekend"],
    [50, "Night trains to the coast", "\u{1f682}", "Ask for the fares with bikes"],
    [20, "The newsletter", "\u{1f4f0}", "Write the first paragraph about the trail"],
  ];
  for (const [minutes, title, icon, what] of more) {
    back = minutes;
    const { thread } = say(title);
    store.nameThread(thread, "bot", { title, icon });
    await desk.post(thread, { text: "I will.", cards: [owed(what)] });
  }
  back = 0;
  store.setPresence({ state: "idle" });

  for (const [size, viewport] of [
    ["390", PHONE],
    ["1440", DESKTOP],
  ] as const) {
    for (const dark of [false, true]) {
      const page = await desk.page({ viewport, dark });
      const shot = (name: string) =>
        page.screenshot({ path: join(into, `${name}-${size}-${dark ? "dark" : "light"}.png`) });
      await page.goto(`${desk.url}/chat/list`);
      await page.getByRole("link", { name: "Robin owes 7, 2 past two hours" }).waitFor();
      await page.waitForTimeout(300);
      await shot("home");
      await page
        .getByRole("heading", { name: "Threads" })
        .evaluate((list) => list.scrollIntoView());
      await shot("list");
      await page.goto(`${desk.url}/chat/owed`);
      await page.getByRole("heading", { level: 3 }).first().waitFor();
      await page.waitForTimeout(300);
      await shot("all");
      await page.goto(`${desk.url}/chat/${states.thread}`);
      await page.getByText("Nudged 4 min ago").waitFor();
      await page
        .getByText("Nudged 4 min ago")
        .evaluate((line) => line.scrollIntoView({ block: "center" }));
      await page.waitForTimeout(300);
      await shot("card-open-nudged");
      await page.getByText("Still open after").scrollIntoViewIfNeeded();
      await page
        .locator("[data-stale=true]")
        .first()
        .evaluate((card) => {
          card.scrollIntoView({ block: "start" });
        });
      await shot("card-stale-done-dropped");
      await page.goto(`${desk.url}/chat/${busy.thread}`);
      await page.getByRole("button", { name: /^Open items: / }).click();
      await page.getByText("In flight").waitFor();
      await page.waitForTimeout(300);
      await shot("drawer");
      await page.context().close();
    }
  }

  // The chip once nothing is stale.
  for (const what of [
    "Write the title section into the grid spec",
    "Review the new map and say what is left",
  ]) {
    store.settleOwed(idOf(what), { state: "done", words: "It is done" });
  }
  for (const [size, viewport] of [
    ["390", PHONE],
    ["1440", DESKTOP],
  ] as const) {
    for (const dark of [false, true]) {
      const page = await desk.page({ viewport, dark });
      await page.goto(`${desk.url}/chat/list`);
      await page.getByRole("link", { name: "Robin owes 5", exact: true }).waitFor();
      await page.waitForTimeout(300);
      await page.screenshot({
        path: join(into, `home-quiet-${size}-${dark ? "dark" : "light"}.png`),
      });
      await page.context().close();
    }
  }
} finally {
  await desk.close();
}
