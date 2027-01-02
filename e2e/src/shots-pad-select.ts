import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { PHONE, startDesk } from "./desk.ts";
import { botRepo, saveDay } from "./pads.ts";

/*
 * Pictures of selecting lines of a pad: the menu of a line, three lines selected, the line that says where
 * they go, and the question before they are deleted, on a phone and on a desktop, light and dark.
 *   bun src/shots-pad-select.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-pad-select.ts <directory>");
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
- [ ] New chain for the bike
- Trail committee
  - Who brings the saw?
  - [ ] Send the map around`;
try {
  await saveDay(desk, DAY, BODY);
  for (const [size, viewport] of [
    ["390", PHONE],
    ["1280", { width: 1280, height: 800 }],
  ] as const) {
    for (const dark of [false, true]) {
      const page = await desk.page({ viewport, dark });
      const shot = async (name: string) => {
        await page.waitForTimeout(300);
        await page.screenshot({
          path: join(into, `${name}-${size}-${dark ? "dark" : "light"}.png`),
        });
      };
      const bar = page.getByRole("group", { name: "Selected lines" });
      await page.goto(`${desk.url}/chat/day/${DAY}`);
      await page.getByRole("textbox", { name: /^Line 2,/ }).click();
      await page.getByRole("button", { name: "More for line 2" }).click();
      await shot("1-menu");
      await page.getByRole("menuitem", { name: "Select line(s)" }).click();
      await page.getByRole("checkbox", { name: /^Select line 5,/ }).click();
      await page.getByRole("checkbox", { name: /^Select line 6,/ }).click();
      await shot("2-selected");
      await bar.getByRole("button", { name: "Move" }).click();
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("ArrowDown");
      await shot("3-moving");
      await page.keyboard.press("Escape");
      await bar.getByRole("button", { name: "Delete" }).click();
      await shot("4-delete");
      await page.context().close();
    }
  }
} finally {
  await desk.close();
  repo.remove();
}
