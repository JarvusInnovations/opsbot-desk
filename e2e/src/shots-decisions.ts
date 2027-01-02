import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Message } from "../../server/src/api.ts";
import { DESKTOP, PERSON, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of the card with decisions to confirm, and of an ask with nothing ticked, at both widths,
 * light and dark.
 *   bun src/shots-decisions.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-decisions.ts <directory>");
mkdirSync(into, { recursive: true });

const SIX = {
  kind: "decisions",
  title: "Six choices the new map made",
  why: "The map is drawn, and these were open in the brief.",
  blocks: "Sending it to the printer",
  if_silent: "I go on with the back of the map.",
  items: [
    {
      statement: "The trail is red",
      detail:
        "It is the color on the signs along the way, and it can be told from the rivers and the roads on a phone in the sun.",
      alternative: "Blue, as on the old map",
    },
    { statement: "North is at the top, also on the inset of the village" },
    { statement: "Huts have no phone numbers on the map", detail: "They change every season." },
    { statement: "The legend is at the bottom left", alternative: "At the top right" },
    { statement: "Heights are in meters" },
    { statement: "It folds to the size of a pocket" },
  ],
};

const DROP = {
  kind: "decisions",
  title: "Drop these three tasks as overtaken?",
  why: "The new map makes them pointless.",
  keep_label: "Drop",
  items: [
    { statement: "“Mend the old map” is dropped", detail: "The new one takes its place." },
    { statement: "“Ask for the old printer” is dropped", alternative: "I ask once more in May" },
    { statement: "“Find the lost legend” is dropped" },
  ],
};

const desk = await startDesk();
try {
  const { store } = desk.app;
  store.setPresence({ state: "idle" });
  const given = async (text: string, card: object) => {
    const { thread } = store.sendFromPerson({
      person: PERSON,
      thread: null,
      text,
      files: [],
      sendKey: crypto.randomUUID(),
    });
    const message = (await desk.post(thread, { text: "It is drawn.", cards: [card] })) as Message;
    const [put] = message.cards;
    return { thread, id: put?.kind === "decisions" ? put.decisions.id : "" };
  };
  const extras = {
    kind: "ask",
    text: "Which extras for the map?",
    why: "The printer can add them now.",
    options: [{ label: "A cover" }, { label: "A plastic case" }],
    multi: true,
  };
  const open = await given("Draw the new map", SIX);
  const all = await given("Draw the map of the valley", SIX);
  store.answerDecisions(all.id, PERSON, { changed: [] });
  const some = await given("Draw the map of the lakes", SIX);
  store.answerDecisions(some.id, PERSON, {
    changed: [{ n: 3, words: "Only for those open all year" }, { n: 4 }],
  });
  const drop = await given("What is left of the old map?", DROP);
  const ask = await given("Print the map", extras);
  const none = await given("Print the other map", { ...extras, allow_none: true });

  for (const [size, viewport] of [
    ["390", PHONE],
    ["1440", DESKTOP],
  ] as const) {
    for (const dark of [false, true]) {
      // High enough for the whole card.
      const page = await desk.page({ viewport: { ...viewport, height: 1000 }, dark });
      const shot = (name: string) =>
        page.screenshot({ path: join(into, `${name}-${size}-${dark ? "dark" : "light"}.png`) });
      const show = async (thread: string) => {
        await page.goto(`${desk.url}/chat/${thread}`);
        await page
          .getByRole("region", { name: /^(?:To confirm|Question): / })
          .last()
          .waitFor();
        await page.waitForTimeout(400);
      };
      await show(open.thread);
      await shot("unanswered");
      await page.getByRole("button", { name: /^3\. .+: keep$/ }).click();
      await page
        .getByRole("textbox", { name: "What instead of 3?" })
        .fill("Only for those open all year");
      await page.getByRole("button", { name: /^4\. .+: keep$/ }).click();
      await page.getByRole("button", { name: /^Send: / }).scrollIntoViewIfNeeded();
      await page.waitForTimeout(200);
      await shot("two-flipped");
      await show(drop.thread);
      await page.getByRole("button", { name: /^2\. .+: drop$/ }).click();
      await page.getByRole("button", { name: "Send: drop 2, change 1" }).waitFor();
      await page.waitForTimeout(200);
      await shot("own-word");
      for (const [name, { thread }] of Object.entries({
        "answered-all": all,
        "answered-changed": some,
        "ask-nothing-ticked": ask,
        "ask-none-allowed": none,
      })) {
        await show(thread);
        await shot(name);
      }
      await page.context().close();
    }
  }
} finally {
  await desk.close();
}
