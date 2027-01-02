import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DESKTOP, PERSON, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of chats that are archived: the menu of a row, the time to undo, the question before, the
 * view of them, a search that found one, and the header of one, at both widths, light and dark.
 *   bun src/shots-archive.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-archive.ts <directory>");
mkdirSync(into, { recursive: true });

const HOUR = 60 * 60_000;
/** How long ago it is, as far as the server knows. */
let back = 0;
const desk = await startDesk({
  env: { DESK_BOT_NAME: "Robin" },
  now: () => new Date(Date.now() - back * HOUR),
});
try {
  const { store } = desk.app;
  const chat = async (hours: number, title: string, icon: string, answer: object) => {
    back = hours;
    const { thread } = store.sendFromPerson({
      person: PERSON,
      thread: null,
      text: title,
      files: [],
      sendKey: crypto.randomUUID(),
    });
    await desk.post(thread, answer);
    store.nameThread(thread, "bot", { title, icon });
    return thread;
  };
  const relay = await chat(90, "Relay around the lake", "🏃", {
    text: "All five legs are run, and the **photos** are in the folder.",
  });
  const receipts = await chat(60, "Receipts for the spring", "🧾", { text: "All 14 are in." });
  const long = await chat(
    50,
    "Everything that has to be packed for three nights, and who carries it",
    "🎒",
    { text: "The list is final. You carry the stove, and the rope goes in the other bag." },
  );
  await chat(30, "Night trains to the coast", "🚂", { text: "The fares with bikes are below." });
  await chat(8, "Legend on small phones", "🗺️", { text: "Fixed, and checked on three phones." });
  await chat(5, "New chain for the bike", "🚲", { text: "The receipts say it is four years old." });
  const hut = await chat(3, "Hut trip in May", "🏕️", {
    text: "One question, and I book both once you have said.",
    cards: [
      { kind: "ask", text: "Which weekend?", why: "The hut opens its book on Monday." },
      { kind: "owed", what: "Book the train" },
      { kind: "owed", what: "Pay the hut" },
    ],
  });
  back = 40;
  store.archiveThread(relay, "person", { person: PERSON });
  store.archiveThread(long, "person", { person: PERSON });
  back = 4;
  store.archiveThread(receipts, "bot", { person: PERSON, reason: "All 14 receipts are in" });
  back = 0;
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
      await page.getByRole("button", { name: "More for New chain for the bike" }).click();
      await page.getByRole("menuitem", { name: "Archive" }).waitFor();
      await shot("row-menu");
      await page.getByRole("menuitem", { name: "Archive" }).click();
      await page.getByRole("button", { name: /^Undo/ }).waitFor();
      await shot("row-undo");
      await page.getByRole("button", { name: /^Undo/ }).click();
      await page.getByRole("link", { name: "Archived (3)" }).scrollIntoViewIfNeeded();
      await shot("list-foot");
      await page.getByRole("button", { name: "More for Hut trip in May" }).click();
      await page.getByRole("menuitem", { name: "Archive" }).click();
      await page.getByRole("alertdialog").waitFor();
      await shot("guard");
      await page.goto(`${desk.url}/chat/archived`);
      await page.getByText("by Robin").waitFor();
      await shot("archived");
      await page.goto(`${desk.url}/chat/list?find=receipts`);
      await page.getByRole("dialog").getByRole("listitem").first().waitFor();
      await shot("search");
      await page.goto(`${desk.url}/chat/${receipts}`);
      await page.getByText("All 14 receipts are in").waitFor();
      await shot("header");
      await page.goto(`${desk.url}/chat/${hut}`);
      await page.getByRole("button", { name: "More for this thread" }).click();
      await shot("header-menu");
      await page.context().close();
    }
  }
} finally {
  await desk.close();
}
