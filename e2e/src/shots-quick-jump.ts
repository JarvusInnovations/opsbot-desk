import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DESKTOP, PERSON, PHONE, startDesk } from "./desk.ts";
import { botRepo, saveDay } from "./pads.ts";

/*
 * Pictures of the quick jump: with nothing typed, with every group, with the archived ones, with
 * nothing found, and with a phone's keyboard in the way, at both widths, light and dark.
 *   bun src/shots-quick-jump.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-quick-jump.ts <directory>");
mkdirSync(into, { recursive: true });

const HOUR = 60 * 60_000;
/** How long ago it is, as far as the server knows. */
let back = 0;
const repo = botRepo();
const desk = await startDesk({
  env: { DESK_BOT_NAME: "Robin", DESK_PADS_REPO: repo.dir, DESK_TIME_ZONE: "America/New_York" },
  now: () => new Date(Date.now() - back * HOUR),
});
try {
  const { store } = desk.app;
  const chat = (hours: number, title: string, icon?: string) => {
    back = hours;
    const { thread } = store.sendFromPerson({
      person: PERSON,
      thread: null,
      text: title,
      files: [],
      sendKey: crypto.randomUUID(),
    });
    store.nameThread(thread, "bot", { title, ...(icon ? { icon } : {}) });
    back = 0;
    return thread;
  };
  const filed = [
    chat(2000, "Hut trip last autumn", "🍂"),
    chat(1500, "Receipts from the hut trip", "🧾"),
    chat(900, "Relay around the lake", "🏃"),
  ];
  for (const thread of filed) store.archiveThread(thread, "person", { person: PERSON });
  for (let i = 7; i > 0; i -= 1) chat(200 + i * 30, `Hut trip, leg ${i}`);
  const chats = [
    chat(70, "Night trains to the coast", "🚂"),
    chat(50, "Which trip first, the hut or the coast", "🗺️"),
    chat(30, "New chain for the bike", "🚲"),
    chat(8, "Legend on small phones"),
    chat(3, "Hut trip in May", "🏕️"),
    chat(1, "Everything that has to be packed for three nights, and who carries it", "🎒"),
  ];
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/New_York" }).format();
  await saveDay(desk, today, "- [ ] Ask about the hut trip\n- [ ] Buy rope\n");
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
      for (const thread of chats) {
        await page.goto(`${desk.url}/chat/${thread}`);
        await page.waitForFunction(
          (id) => localStorage.getItem("desk.visited")?.startsWith(`["${id}"`),
          thread,
        );
      }
      await page.keyboard.press("Control+k");
      const box = page.getByRole("combobox", { name: "Jump to" });
      await page.getByRole("group", { name: "Recently visited" }).waitFor();
      await shot("empty");
      await box.fill("hut trip");
      await page.getByRole("group", { name: "Open todos" }).waitFor();
      await shot("typing");
      await page.getByRole("option", { name: "3 more" }).click();
      await page.keyboard.press("ArrowDown");
      for (let i = 0; i < 4; i += 1) await page.keyboard.press("ArrowDown");
      await shot("archived");
      await box.fill("today");
      await page.getByRole("group", { name: "Days" }).waitFor();
      await shot("day");
      await box.fill("marmalade");
      await shot("nothing");
      if (size === "390") {
        await box.fill("hut");
        await page.setViewportSize({ width: 390, height: 480 });
        await shot("keyboard");
      }
      await page.context().close();
    }
  }
} finally {
  await desk.close();
  repo.remove();
}
