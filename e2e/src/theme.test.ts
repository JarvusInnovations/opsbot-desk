import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Page } from "playwright";
import { PHONE, type RunningDesk, startDesk } from "./desk.ts";

/* What the browser paints before, around and between the app's own layouts. */

setDefaultTimeout(60_000);

let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk();
});
afterEach(() => desk?.closePages());
afterAll(() => desk?.close());

const PAGE = { light: "rgb(241, 244, 244)", dark: "rgb(16, 20, 21)" };

/** How much of each picture is nearly white, in percent. Words make a few. */
async function whiteIn(reader: Page, pictures: string[]): Promise<number[]> {
  return reader.evaluate(
    (all) =>
      Promise.all(
        all.map(async (data) => {
          const image = new Image();
          image.src = data;
          await image.decode();
          const canvas = new OffscreenCanvas(image.width, image.height);
          const context = canvas.getContext("2d");
          if (!context) throw new Error("no canvas");
          context.drawImage(image, 0, 0);
          const { data: dots } = context.getImageData(0, 0, image.width, image.height);
          let white = 0;
          for (let i = 0; i < dots.length; i += 4) {
            if (Math.min(dots[i] ?? 0, dots[i + 1] ?? 0, dots[i + 2] ?? 0) > 200) white += 1;
          }
          return (white * 400) / dots.length;
        }),
      ),
    pictures,
  );
}

test.each(["light", "dark"] as const)("the page itself has the %s color", async (colorScheme) => {
  const page = await desk.page();
  await page.emulateMedia({ colorScheme });
  await page.goto(`${desk.url}/chat`);
  await page.getByLabel("Start a new chat").waitFor();
  const colors = await page.evaluate(() =>
    [document.documentElement, document.body].map((one) => getComputedStyle(one).backgroundColor),
  );
  expect(colors).toEqual([PAGE[colorScheme], PAGE[colorScheme]]);
});

test("a dark device is dark before any stylesheet or script has come", async () => {
  const page = await desk.page();
  await page.emulateMedia({ colorScheme: "dark" });
  await page.route("**/assets/*", (route) => route.abort());
  await page.goto(`${desk.url}/chat`);
  expect(await page.evaluate(() => document.styleSheets.length)).toBeLessThan(2);
  const shot = `data:image/png;base64,${(await page.screenshot()).toString("base64")}`;
  expect(await whiteIn(await desk.page(), [shot])).toEqual([0]);
  // The installed app paints its manifest's color before there is a page at all.
  const manifest = await page.request.get(`${desk.url}/manifest.webmanifest`);
  expect(await manifest.json()).toMatchObject({
    background_color: "#101415",
    theme_color: "#101415",
  });
});

test("nothing white is painted on the way through the app in the dark", async () => {
  const page = await desk.page({ viewport: PHONE, motion: true });
  await page.emulateMedia({ colorScheme: "dark" });
  const frames: string[] = [];
  const cast = await page.context().newCDPSession(page);
  cast.on("Page.screencastFrame", ({ data, sessionId }) => {
    frames.push(`data:image/jpeg;base64,${data}`);
    void cast.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });
  const picture = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
    "base64",
  );
  const files = [
    await desk.file("notes.md", "# Notes\n\nA line."),
    await desk.file("a.png", picture),
  ];
  await desk.startThread({ title: "In the dark", text: "Here it is.", files });
  // A picture that is slow to come shows its place and not a white box.
  await page.route("**/api/attachments/*", async (route) => {
    await Bun.sleep(300);
    await route.continue();
  });

  // The empty tab before the first page is the browser's own, and is white. A load from nothing is
  // in the reloads.
  await page.goto(`${desk.url}/chat`);
  await page.getByLabel("Start a new chat").waitFor();
  await cast.send("Page.startScreencast", { format: "jpeg", quality: 60, everyNthFrame: 1 });
  await page.reload();
  await page.getByRole("link", { name: /In the dark/ }).click();
  await page.getByRole("link", { name: /notes\.md/ }).click();
  await page.getByRole("dialog").getByRole("heading", { name: "Notes", exact: true }).waitFor();
  await page.getByRole("button", { name: "Close file" }).click();
  // The keyboard of a phone comes and goes.
  await page.setViewportSize({ width: PHONE.width, height: 480 });
  await page.waitForTimeout(200);
  await page.setViewportSize(PHONE);
  await page.getByRole("link", { name: "Back" }).click();
  await page.getByLabel("Start a new chat").fill("And now?");
  await page.getByRole("button", { name: "Send" }).click();
  await page.waitForURL(/\/chat\/[0-9a-f]{20}/);
  await page.reload();
  await page.getByText("And now?").last().waitFor();
  await cast.send("Page.stopScreencast");

  expect(frames.length).toBeGreaterThan(10);
  const shares = await whiteIn(await desk.page(), frames);
  expect(Math.max(...shares)).toBeLessThan(10);
});
