import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { startDesk } from "./desk.ts";

/*
 * One real push, from the server through the browser vendor's push service to a real browser with
 * the page closed. It needs the internet and Google Chrome, so CI does not run it.
 *   DESK_E2E_BROWSER=<path to Google Chrome> bun run test:push
 */

const executablePath = process.env.DESK_E2E_BROWSER;
if (!executablePath) throw new Error("Set DESK_E2E_BROWSER to a Google Chrome on this machine.");

const desk = await startDesk();
const profile = mkdtempSync(join(desk.dir, "profile-"));
// Push needs a profile of its own: a private window has none.
const context = await chromium.launchPersistentContext(profile, {
  executablePath,
  args: ["--headless=new"],
});
try {
  // Browsers treat localhost as secure, so no certificate is needed here.
  const url = desk.url.replace("127.0.0.1", "localhost");
  await context.grantPermissions(["notifications"], { origin: url });
  const page = await context.newPage();
  await page.goto(`${url}/chat/list`);
  await page.getByLabel("Start a new thread").fill("When does the ferry leave?");
  await page.getByLabel("Start a new thread").press("Control+Enter");
  await page.waitForURL(/\/chat\/[0-9a-f]{20}$/);
  const thread = new URL(page.url()).pathname.split("/")[2] ?? "";
  await page.getByRole("link", { name: "Back" }).click();
  await page.getByRole("button", { name: "Turn on notifications" }).click();
  await page.getByText("This device is told when an answer lands").waitFor({ timeout: 20_000 });

  // Leave the Desk altogether, and let the answer land.
  await page.goto("about:blank");
  await desk.post(thread, { text: "At noon, from the north pier." });
  const sent = Date.now();

  // Look every few seconds. A notification counts only when it was made before the look, while no
  // page of the Desk was open.
  const look = async () => {
    const opened = Date.now();
    const page = await context.newPage();
    await page.goto(`${url}/icons/icon.svg`);
    const shown = await page.evaluate(async () => {
      const worker = await navigator.serviceWorker.getRegistration("/");
      const notifications = (await worker?.getNotifications()) ?? [];
      return notifications.map((shown) => ({
        body: shown.body,
        path: String(shown.data.path),
        at: (shown as Notification & { timestamp: number }).timestamp,
      }));
    });
    await page.close();
    return { opened, shown };
  };
  for (let tries = 1; ; tries++) {
    await Bun.sleep(4000);
    const { opened, shown } = await look();
    console.log(`after ${Math.round((opened - sent) / 1000)} s: ${JSON.stringify(shown)}`);
    const [first] = shown;
    if (first) {
      if (first.body !== "At noon, from the north pier." || first.path !== `/chat/${thread}`) {
        throw new Error("The notification does not lead to its thread.");
      }
      if (first.at >= opened) throw new Error("It was shown only once a page was open again.");
      console.log(`A real push arrived ${first.at - sent} ms after the answer, with no page open.`);
      break;
    }
    if (tries === 22) throw new Error("The notification did not arrive.");
  }
} finally {
  await context.close();
  await desk.close();
  rmSync(profile, { recursive: true, force: true });
}
