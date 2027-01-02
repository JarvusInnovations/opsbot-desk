import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DESKTOP, PHONE, startDesk } from "./desk.ts";
import { botRepo, saveDay, takeDay } from "./pads.ts";

/*
 * Pictures of pads: a day with an outline, the bar while it is not saved, a day that another device
 * edits, one that was taken over, the calendar, the open todos and a search, at both widths, light and
 * dark.
 *   bun src/shots-pads.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-pads.ts <directory>");
mkdirSync(into, { recursive: true });

const ZONE = "Europe/Zurich";
const now = new Date("2027-03-14T09:20:00+01:00");
const repo = botRepo();
const desk = await startDesk({
  env: { DESK_BOT_NAME: "Robin", DESK_PADS_REPO: repo.dir, DESK_TIME_ZONE: ZONE },
});
try {
  const { thread } = await desk.startThread({ title: "Hut trip in May", text: "Booked." });
  await desk.startThread({ title: "The stove", text: "The warden says the stove is fine." });
  await saveDay(
    desk,
    "2027-03-14",
    `- Hut trip in May
  - [ ] Ask the warden about the stove [sent](/chat/${thread})
  - [x] Book the train
  - Who carries what
    - Sam: rope, stove, and the big pot if it fits beside the sleeping bags
      - [ ] Weigh the pack
    - Kim: tent
- The ridge path is closed until April, see https://example.com/trails/ridge
- [ ] New chain for the bike
- Snow line at 1,900 m ^bot`,
  );
  await saveDay(
    desk,
    "2027-03-11",
    "- Trail committee\n  - [ ] Send the minutes\n  - Next one in May",
  );
  await saveDay(desk, "2027-03-05", "- [ ] Return the library books\n- Rain all day");
  await saveDay(desk, "2027-03-22", "- [ ] Water the plants before the trip");

  for (const [size, viewport] of [
    ["390", PHONE],
    ["1440", DESKTOP],
  ] as const) {
    for (const dark of [false, true]) {
      const page = await desk.page({ viewport, dark });
      await page.clock.install({ time: now });
      const shot = async (name: string) => {
        await page.clock.runFor(300);
        await page.waitForTimeout(250);
        await page.screenshot({
          path: join(into, `${name}-${size}-${dark ? "dark" : "light"}.png`),
        });
      };
      await page.goto(`${desk.url}/chat/day`);
      const line = page.getByRole("textbox", { name: /^Line 8/ });
      await line.waitFor();
      await shot("day");

      await line.click();
      // End alone is the end of the row, which on a phone is before the link.
      await page.keyboard.press("Control+End");
      await page.keyboard.type(", and a new tube");
      await page.getByRole("button", { name: "Save now" }).waitFor();
      await page.clock.runFor(3000);
      await shot("save-bar");
      await page.evaluate(() => {
        const box = document.querySelector("main")?.firstElementChild;
        if (box) box.scrollTop = box.scrollHeight;
      });
      await shot("save-bar-end");
      await page.getByRole("button", { name: "Discard" }).click();
      await shot("discarded");
      await page.getByRole("button", { name: /^Remove/ }).click();

      await page.getByRole("button", { name: "Calendar" }).click();
      await page.locator("[data-day='2027-03-11'][data-notes=true]").waitFor();
      await shot("calendar");
      await page.keyboard.press("Escape");

      await line.click();
      await page.keyboard.press("Control+End");
      await page.keyboard.type(" today");
      takeDay(desk, "2027-03-14");
      await page.clock.runFor(500);
      await page.getByText("now being edited on Safari on iPhone").waitFor();
      await shot("taken-over");
      await page.getByRole("button", { name: /^Remove/ }).click();
      await page.reload();
      await page.getByText("Editing on Safari on iPhone").waitFor();
      await shot("read-only");
      desk.app.pads.locks.release("day:2027-03-14", "another-device-000");

      await page.getByRole("link", { name: "Open todos" }).click();
      await page.getByText("Water the plants").waitFor();
      await shot("todos");
      await page.goto(`${desk.url}/chat/list?find=stove`);
      await page.clock.runFor(500);
      await page.getByRole("dialog").getByText("Pad", { exact: true }).first().waitFor();
      await shot("search");
      await page.goto(`${desk.url}/chat/day/2027-03-15`);
      await page.getByRole("textbox", { name: /^Line 1/ }).waitFor();
      await shot("empty-day");
      await page.goto(`${desk.url}/chat/list`);
      await page.getByLabel("Start a new chat").waitFor();
      await shot("chat-nav");
      await page.context().close();
    }
  }
} finally {
  await desk.close();
  repo.remove();
}
