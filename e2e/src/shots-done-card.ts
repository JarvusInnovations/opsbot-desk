import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DESKTOP, PERSON, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of a card that says all is done: open, being archived, with the box for what is missing,
 * and after each answer, and of the mark on the chat's row, at both widths, light and dark.
 *   bun src/shots-done-card.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-done-card.ts <directory>");
mkdirSync(into, { recursive: true });

const desk = await startDesk({ env: { DESK_BOT_NAME: "Robin" } });
try {
  const { store } = desk.app;
  const say = (text: string, thread: string | null = null) =>
    store.sendFromPerson({
      person: PERSON,
      thread,
      text,
      files: [],
      sendKey: crypto.randomUUID(),
    }).thread;
  const chat = async (title: string, icon: string, answer: object) => {
    const thread = say(title);
    const message = await desk.post(thread, answer);
    store.nameThread(thread, "bot", { title, icon });
    return { thread, message };
  };
  const trip = {
    kind: "done",
    summary: "The trip is booked, and both of you have the tickets.",
    did: [
      "The hut is booked for two nights, with breakfast",
      "Both trains are paid, with room for the bikes",
      "The tickets are in the folder",
    ],
    left: ["A taxi from the station: you walk, as you said"],
  };
  const idOf = ({ message }: Awaited<ReturnType<typeof chat>>) => {
    const card = message.cards.find(({ kind }) => kind === "done");
    return card?.kind === "done" ? card.done.id : "";
  };
  await chat("Night trains to the coast", "🚂", { text: "The fares with bikes are below." });
  await chat("New chain for the bike", "🚲", {
    text: "One question.",
    cards: [
      { kind: "ask", text: "Which shop?", why: "Both have it." },
      { kind: "owed", what: "Order it" },
    ],
  });
  const archived = await chat("Relay around the lake", "🏃", {
    cards: [{ ...trip, summary: "All five legs are run.", did: [], left: [] }],
  });
  store.archiveThread(archived.thread, "person", { person: PERSON });
  const notYet = await chat("Seats for the ferry", "⛴️", { cards: [trip] });
  store.answerNotYet(idOf(notYet), "The bikes have no place yet");
  const withdrawn = await chat("Receipts for the spring", "🧾", { cards: [trip] });
  say("And the one from June?", withdrawn.thread);
  await chat("Legend on small phones", "🗺️", {
    cards: [{ kind: "done", summary: "The legend no longer covers the trail on small phones." }],
  });
  const open = await chat("Hut trip in May", "🏕️", {
    text: "That was the last of it.",
    cards: [trip],
  });
  store.setPresence({ state: "idle" });

  for (const [size, viewport] of [
    ["390", PHONE],
    ["1440", DESKTOP],
  ] as const) {
    for (const dark of [false, true]) {
      const page = await desk.page({ viewport, dark });
      const shot = async (name: string) => {
        await page.waitForTimeout(250);
        await page.screenshot({
          path: join(into, `${name}-${size}-${dark ? "dark" : "light"}.png`),
        });
      };
      await page.goto(`${desk.url}/chat/list`);
      await page.getByText("Ready to archive").first().waitFor();
      await shot("row");
      await page.goto(`${desk.url}/chat/${open.thread}`);
      const card = page.getByRole("region", { name: /^All done/ });
      await card.waitFor();
      await shot("open");
      await card.getByRole("button", { name: "Archive this thread" }).click();
      await card.getByRole("button", { name: /^Undo/ }).waitFor();
      await shot("undo");
      await card.getByRole("button", { name: /^Undo/ }).click();
      await card.getByRole("button", { name: "Not yet" }).click();
      await card.getByRole("textbox").fill("The bikes have no place yet");
      await shot("missing");
      for (const [name, { thread }] of [
        ["archived", archived],
        ["not-yet", notYet],
        ["withdrawn", withdrawn],
      ] as const) {
        await page.goto(`${desk.url}/chat/${thread}`);
        await page.getByRole("region", { name: /^(All|Said to be) done/ }).waitFor();
        await shot(name);
      }
      await page.context().close();
    }
  }
} finally {
  await desk.close();
}
