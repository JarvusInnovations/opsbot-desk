import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DESKTOP, PERSON, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of links to other chats: in a message, with each way a chat can stand, on cards, and in a
 * message of the person's, at both widths, light and dark.
 *   bun src/shots-thread-links.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-thread-links.ts <directory>");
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
  const chat = async (title: string, icon: string | null, answer: object, isRead = true) => {
    const thread = say(title);
    await desk.post(thread, answer);
    store.nameThread(thread, "bot", { title, ...(icon ? { icon } : {}) });
    if (isRead) store.markRead(PERSON, thread, store.latestCursor());
    return thread;
  };
  const trains = await chat("Night trains to the coast", null, { text: "The fares are below." });
  const bike = await chat("New chain for the bike", "🚲", { text: "It is ordered." }, false);
  const hut = await chat("Hut trip in May", "🏕️", {
    text: "One question.",
    cards: [{ kind: "ask", text: "Which weekend?", why: "The hut opens its book on Monday." }],
  });
  const relay = await chat("Relay around the lake", "🏃", { text: "All five legs are run." });
  const long = await chat("Everything to pack for three nights, and who carries it", "🎒", {
    text: "The list is final.",
  });
  for (const id of [relay, long]) store.archiveThread(id, "person", { person: PERSON });
  const here = say("Where did we settle the dates?");
  const gone = "f".repeat(20);
  await desk.post(here, {
    text: `In thread:${trains}, and the hut is still open in thread:${hut}. The bike is in thread:${bike}.\n\nFrom last year: thread:${relay} and thread:${long}. The first plan was in thread:${gone}.`,
  });
  say(`And what of ${desk.url}/chat/${relay} ?`, here);
  await desk.post(here, {
    text: "That one is done.",
    cards: [
      {
        kind: "ask",
        text: `Do we go by the dates in thread:${trains}?`,
        why: `They clash with thread:${hut}.`,
        options: [{ label: `As in thread:${trains}` }, { label: "Other dates" }],
      },
      { kind: "owed", what: `Move the packing list over from thread:${long}` },
    ],
  });
  store.setPresence({ state: "idle" });
  store.markRead(PERSON, here, store.latestCursor());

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
      await page.goto(`${desk.url}/chat/${here}`);
      await page.locator("[data-archived=true]").first().waitFor();
      await shot("cards");
      await page
        .getByRole("list", { name: "Conversation" })
        .evaluate((list) => list.parentElement?.scrollTo(0, 0));
      await shot("message");
      await page.context().close();
    }
  }
} finally {
  await desk.close();
}
