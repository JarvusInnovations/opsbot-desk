import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DESKTOP, PERSON, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of chats the bot started: in the list, the header with where one came from, and the line in
 * that chat, at both widths, light and dark.
 *   bun src/shots-bot-threads.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-bot-threads.ts <directory>");
mkdirSync(into, { recursive: true });

const desk = await startDesk({ env: { DESK_BOT_NAME: "Robin" } });
try {
  const { store } = desk.app;
  const chat = async (title: string, icon: string, text: string, answer: string) => {
    const { thread, message } = store.sendFromPerson({
      person: PERSON,
      thread: null,
      text,
      files: [],
      sendKey: crypto.randomUUID(),
    });
    await desk.post(thread, { text: answer });
    store.nameThread(thread, "bot", { title, icon });
    store.markRead(PERSON, thread, store.latestCursor());
    return { thread, message: message.id };
  };
  await chat("Legend on small phones", "🗺️", "It covers the trail.", "It is at the bottom now.");
  const report = await desk.startThread({
    title: "Nightly report",
    icon: "🌙",
    text: "All is well. The backups ran, and nothing waits on you.",
  });
  store.markRead(PERSON, report.thread, store.latestCursor());
  const hut = await chat(
    "Hut trip in May",
    "🏕️",
    "Can we go to the hut in May? Ask them for the big room.",
    "I wrote to them. They mostly answer within a day.",
  );
  const room = await desk.startThread({
    title: "Another room for the hut trip, or another weekend",
    icon: "🛏️",
    from: hut,
    text: "The hut wrote back: the big room is taken that weekend.",
    cards: [
      {
        kind: "ask",
        text: "What should I book?",
        why: "They hold the small room until Friday.",
        options: [
          { label: "The small room", leads: "Four beds, and two of us sleep in the hall" },
          { label: "Another weekend", leads: "The big room is free from the 22nd" },
        ],
        recommended: 2,
      },
    ],
  });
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
      await page.goto(`${desk.url}/chat/list`);
      await page.getByRole("img", { name: "Started by Robin" }).first().waitFor();
      await shot("list");
      await page.goto(`${desk.url}/chat/${hut.thread}`);
      await page.getByText("Robin started a thread").waitFor();
      await shot("origin");
      await page.goto(`${desk.url}/chat/${room.thread}`);
      await page.locator("header [data-archived=false]").waitFor();
      await shot("chat");
      await page.context().close();
    }
  }
} finally {
  await desk.close();
}
