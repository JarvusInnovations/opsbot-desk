import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DESKTOP, PERSON, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of what chats are called: the list with and without icons, the title being edited, and the
 * picker, at both widths, light and dark.
 *   bun src/shots-thread-names.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-thread-names.ts <directory>");
mkdirSync(into, { recursive: true });

const desk = await startDesk();
try {
  const { store } = desk.app;
  store.setPresence({ state: "idle" });
  const say = (text: string) =>
    store.sendFromPerson({
      person: PERSON,
      thread: null,
      text,
      files: [],
      sendKey: crypto.randomUUID(),
    }).thread;
  const chat = async (text: string, answer: string, title?: string, icon?: string) => {
    const thread = say(text);
    await desk.post(thread, { text: answer });
    if (title) store.nameThread(thread, "bot", { title, ...(icon ? { icon } : {}) });
    return thread;
  };
  await chat("What is the weather on Saturday?", "Dry until the evening.");
  await chat("Sort the receipts", "All 14 are in.", "Receipts for the spring", "🧾");
  await chat("Plan the relay", "Here is a first plan.", "Relay around the lake", "🏳️‍🌈");
  const snail = await chat("Water the tomatoes?", "Every second day.", "Tomatoes", "🌱");
  store.nameThread(snail, "person", { icon: "🍅" });
  await chat("The legend covers the trail on small phones", "Fixed.", "Legend on small phones");
  await chat("Look at the bike", "The chain is worn.", "New chain for the bike", "🚲");
  const hut = await chat(
    "Can we go to the hut in May? I have two weekends.",
    "The second weekend has four beds left, and the train is cheaper.",
    "Hut trip in May",
    "🏕️",
  );
  const long = await chat("Long", "Yes.", "x");
  store.nameThread(long, "person", {
    title: "Everything that has to be packed for three nights, and who of us carries it",
    icon: "🎒",
  });

  for (const [size, viewport] of [
    ["390", PHONE],
    ["1440", DESKTOP],
  ] as const) {
    for (const dark of [false, true]) {
      const page = await desk.page({ viewport, dark });
      const shot = (name: string) =>
        page.screenshot({ path: join(into, `${name}-${size}-${dark ? "dark" : "light"}.png`) });
      await page.goto(`${desk.url}/chat/list`);
      await page.getByText("Hut trip in May").waitFor();
      await shot("list");
      await page.goto(`${desk.url}/chat/${long}`);
      await page.getByRole("heading", { name: /^Everything/ }).waitFor();
      await shot("header-long");
      await page.goto(`${desk.url}/chat/${hut}`);
      store.nameThread(hut, "person", { title: "May at the hut" });
      await page.getByRole("heading", { name: "May at the hut" }).waitFor();
      await shot("header");
      await page.getByRole("button", { name: "May at the hut" }).click();
      await page.getByText("Set by you").waitFor();
      await shot("title-edited");
      await page.keyboard.press("Escape");
      store.nameThread(hut, "person", { title: null, icon: "🏔️" });
      await page.getByRole("button", { name: "Icon: 🏔️. Change it" }).click();
      await page.getByRole("dialog").getByText("Set by you").waitFor();
      await page.waitForTimeout(300);
      await shot("picker");
      store.nameThread(hut, "person", { icon: null });
      await page.context().close();
    }
  }
} finally {
  await desk.close();
}
