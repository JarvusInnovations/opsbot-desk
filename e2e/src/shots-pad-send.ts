import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DESKTOP, PHONE, startDesk } from "./desk.ts";
import { addLines, botRepo, saveDay } from "./pads.ts";

/*
 * Pictures of sending lines of a pad: the line that is typed in, lines being chosen, where they go, their
 * tags and the message in the chat, and then lines the bot added, at both widths, light and dark.
 *   bun src/shots-pad-send.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-pad-send.ts <directory>");
mkdirSync(into, { recursive: true });

const repo = botRepo();
const desk = await startDesk({
  repo: repo.dir,
  env: { DESK_BOT_NAME: "Robin", DESK_TIME_ZONE: "Europe/Zurich" },
});
const DAY = "2027-03-14";
const BODY = `- Hut trip in May
  - [ ] Ask the warden about the stove, and whether the small room is free for the second night
    - He is there on Mondays
  - [x] Book the train
- The ridge path is closed until April
- [ ] New chain for the bike`;
try {
  for (const [title, icon] of [
    ["Packing list for the hut", "🎒"],
    ["Trail committee", "🥾"],
    ["Bike service", "🚲"],
  ]) {
    await desk.startThread({ title, icon, text: "So far." });
  }
  for (const [size, viewport] of [
    ["390", PHONE],
    ["1440", DESKTOP],
  ] as const) {
    for (const dark of [false, true]) {
      await saveDay(desk, DAY, BODY);
      const page = await desk.page({ viewport, dark });
      const shot = async (name: string) => {
        await page.waitForTimeout(300);
        await page.screenshot({
          path: join(into, `${name}-${size}-${dark ? "dark" : "light"}.png`),
        });
      };
      await page.goto(`${desk.url}/chat/day/${DAY}`);
      const line = page.getByRole("textbox", { name: /^Line 2/ });
      await line.click();
      await shot("1-typing");
      await page.getByRole("button", { name: "More for line 2" }).click();
      await shot("2-menu");
      await page.getByRole("menuitem", { name: "Select line(s)" }).click();
      await page.getByRole("checkbox", { name: /^Select line 5/ }).click();
      await shot("3-choosing");
      await page
        .getByRole("group", { name: "Selected lines" })
        .getByRole("button", { name: "Send to Robin" })
        .click();
      await page.getByRole("button", { name: "Trail committee" }).waitFor();
      await shot("4-where-to");
      await page.getByRole("button", { name: "Start a new thread" }).click();
      const tag = page.getByRole("link", { name: "Sent: open the thread" });
      await tag.nth(1).waitFor();
      await shot("5-sent");
      await tag.first().click();
      await page.getByRole("link", { name: /^From your pad/ }).waitFor();
      await shot("6-in-the-chat");
      await addLines(desk, DAY, ["The warden says the stove is fine, and the small room is free"]);
      await addLines(desk, DAY, ["Pay for the small room"], true);
      await page.goto(`${desk.url}/chat/day/${DAY}`);
      const bots = page.getByRole("textbox", { name: /^Line 7/ });
      await bots.click();
      await shot("7-lines-of-the-bot");
      await page.getByRole("button", { name: "More for line 7" }).click();
      await shot("8-menu-of-one");
      await page.context().close();
    }
  }
} finally {
  await desk.close();
  repo.remove();
}
