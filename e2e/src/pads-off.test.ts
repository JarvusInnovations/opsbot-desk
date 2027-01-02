import { expect, setDefaultTimeout, test } from "bun:test";
import { rmSync } from "node:fs";
import { BotRepository } from "../../server/test/bot-repository.ts";
import { calendarOf, dayOfMeetings } from "./calendar.ts";
import { DESKTOP, PHONE, startDesk } from "./desk.ts";
import { botRepo, saveDay } from "./pads.ts";

/* Pads that the deployment means to have and that are off: the page says why, and nothing is lost. */

setDefaultTimeout(90_000);

const today = new Date().toISOString().slice(0, 10);
const SIZES = [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const;

for (const [name, viewport, isHeard] of [
  // The page hears of it while the person types, or only when it saves.
  ["a phone", PHONE, false],
  ["a phone that hears of it at once", PHONE, true],
  ["a desktop", DESKTOP, false],
  ["a desktop that hears of it at once", DESKTOP, true],
] as const) {
  test(`on ${name}, text that was not saved is there again after pads were off`, async () => {
    const repo = botRepo();
    const desk = await startDesk({ env: { DESK_PADS_REPO: repo.dir, DESK_TIME_ZONE: "UTC" } });
    try {
      await saveDay(desk, today, "- Hut trip");
      const page = await desk.page({ viewport });
      await page.goto(desk.url);
      const line = page.getByRole("textbox", { name: /^Line 1,/ });
      await line.click();
      await page.keyboard.press("End");
      await page.keyboard.type(" in May");
      const why = page.getByRole("status").filter({ hasText: "Your pad is not here now." });
      if (isHeard) {
        repo.git("checkout", "-q", "desk/pads");
        desk.app.store.setPresence({ state: "working" });
        await why.waitFor();
        expect(await line.count()).toBe(0);
      } else {
        // What the page asks about itself waits, so the editor is still there.
        await page.route("**/api/me", () => {});
        repo.git("checkout", "-q", "desk/pads");
        await page.getByRole("button", { name: "Save now" }).click();
        await page.getByText(/Not saved\. The branch desk\/pads is checked out/).waitFor();
        expect(await line.inputValue()).toBe("Hut trip in May");
        await page.unroute("**/api/me");
      }

      await page.reload();
      await why.waitFor();
      expect(await why.innerText()).toContain("The branch desk/pads is checked out");
      expect(await line.count()).toBe(0);
      expect(await page.evaluate(() => document.body.scrollWidth - innerWidth)).toBe(0);

      repo.git("checkout", "-q", "main");
      await page.reload();
      const kept = page.getByRole("region", { name: "Your text from the last time" });
      await kept.getByText("Hut trip in May").waitFor();
      await kept.getByRole("button", { name: "Put it back" }).click();
      await page.getByRole("button", { name: "Save now" }).click();
      await page.getByRole("group", { name: "Unsaved changes" }).waitFor({ state: "detached" });
      expect(
        repo.git(
          "show",
          `desk/pads:pads/days/${today.slice(0, 4)}/${today.slice(5, 7)}/${today}.md`,
        ),
      ).toEndWith("- Hut trip in May");
    } finally {
      await desk.close();
      repo.remove();
    }
  });
}

for (const [name, viewport] of SIZES) {
  test(`on ${name}, pads that are not at the remote yet are said to be away, beside the meetings, until they are`, async () => {
    const bot = new BotRepository();
    const before = await startDesk({
      env: { DESK_PADS_REPO: bot.checkout, DESK_TIME_ZONE: "UTC" },
    });
    await saveDay(before, today, "- Hut trip");
    await before.close();
    const calendar = calendarOf(dayOfMeetings(today, "+00:00"));
    const desk = await startDesk({
      repo: bot.origin,
      google: calendar.google,
      env: { ...calendar.env, DESK_PADS_REPO: bot.checkout, DESK_TIME_ZONE: "UTC" },
    });
    try {
      const page = await desk.page({ viewport });
      await page.goto(desk.url);
      const why = page.getByText(/^Your pad is not here now\. Pads that were saved before are/);
      await why.waitFor();
      expect(await page.getByRole("textbox", { name: /^Line 1,/ }).count()).toBe(0);
      expect(await page.evaluate(() => document.body.scrollWidth - innerWidth)).toBe(0);
      bot.git("push", "-q", "origin", "desk/pads");
      await desk.app.records.sync();
      // Without a reload.
      const line = page.getByRole("textbox", { name: /^Line 1,/ });
      await line.waitFor();
      expect(await line.inputValue()).toBe("Hut trip");
      expect(await why.count()).toBe(0);
    } finally {
      await desk.close();
      calendar.remove();
      rmSync(bot.dir, { recursive: true, force: true });
    }
  });
}
