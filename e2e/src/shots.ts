import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DESKTOP, PHONE, startDesk, threadOf } from "./desk.ts";

/*
 * Pictures of the main screens at the widths the design is drawn at, to hold beside the mock.
 *   bun src/shots.ts <directory>
 */

const picture = (label: string, y: number) =>
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#e4e9e9"/><path d="M0 400Q200 220 400 340T800 260V600H0z" fill="#d3dada"/><path d="M60 500C220 260 360 520 500 330S700 200 760 120" fill="none" stroke="#4f5b5e" stroke-width="25" stroke-linecap="round"/><rect x="${y > 100 ? 440 : 50}" y="${y}" width="260" height="${y > 100 ? 180 : 100}" rx="20" fill="#fbfcfc" stroke="#748184" stroke-width="10"/><title>${label}</title></svg>`,
  );

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots.ts <directory>");
mkdirSync(into, { recursive: true });

const desk = await startDesk();
try {
  // Real PNG files, drawn by the browser from the shapes above.
  const drawer = await desk.page({ viewport: { width: 800, height: 600 } });
  const files: { name: string; mimeType: string; buffer: Buffer }[] = [];
  for (const [name, y] of [
    ["legend-before.png", 160],
    ["legend-after.png", 50],
  ] as const) {
    await drawer.setContent(`<style>*{margin:0}</style>${picture(name, y).toString()}`);
    files.push({ name, mimeType: "image/png", buffer: await drawer.screenshot() });
  }
  files.push({
    name: "notes.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.7\n% invented notes\n"),
  });

  const rack = await desk.startThread({
    title: "Old bike rack",
    text: "You last mentioned it in June. Nothing here depends on it.",
  });
  const hut = await desk.startThread({ title: "Hut trip in May", step: "Reading the thread" });
  await desk.post(hut.thread, { step: "Opening the hut’s page" });
  await desk.post(hut.thread, {
    text: "The hut has **eight beds left** for the second weekend. Booking opens on January 15.",
    cards: [
      {
        kind: "link",
        title: "Hut booking, May",
        url: "https://example.com/hut",
        line: "Opens January 15",
      },
    ],
  });

  desk.app.store.setPresence({ state: "working", text: "Checking last night’s backups" });

  for (const [size, viewport] of [
    ["390", PHONE],
    ["1440", DESKTOP],
  ] as const) {
    const page = await desk.page({ viewport });
    const shot = (name: string) => page.screenshot({ path: join(into, `${name}-${size}.png`) });
    await page.goto(`${desk.url}/chat`);
    await page.getByRole("link", { name: /Old bike rack/ }).waitFor();
    await page.waitForTimeout(300);
    await shot("chat-list");

    await page.locator("input[type=file]").setInputFiles(files);
    await page
      .getByLabel("Start a new chat")
      .fill("The legend covers the trail on small phones. Before and after, plus my notes.");
    await page.getByText("Uploading").first().waitFor({ state: "hidden" });
    await shot("drop-box");

    await page.getByRole("button", { name: "Send" }).click();
    await page.waitForURL(/\/chat\/[0-9a-f]{20}/);
    const thread = threadOf(page);
    const { messages } = desk.app.store.messages(thread);
    desk.app.store.markStage(
      messages.map((message) => message.id),
      "delivered",
    );
    await page.getByText(/^Waiting: /).waitFor();
    await page.waitForTimeout(300);
    await shot("thread-waiting");
    for (const step of ["Reading the two screenshots", "Opening notes.pdf", "Reading your note"]) {
      await desk.post(thread, { step });
    }
    await page.getByText("Reading your note…").last().waitFor();
    await page.waitForLoadState("networkidle").catch(() => {});
    await shot("thread-live");

    await desk.post(thread, {
      text: "In the first one the legend covers the trail. In the second it does not. I kept both here beside your note.",
    });
    await page.getByText(/Worked for/).waitFor();
    await shot("thread-finished");

    await page.getByLabel("Write back").fill("Now try it on a smaller phone");
    await page.getByLabel("Write back").press("Enter");
    await page.getByText("Now try it on a smaller phone").last().waitFor();
    await desk.post(thread, { step: "Opening the small phone view" });
    await desk.post(thread, { step: "Moving the legend" });
    await page.getByRole("button", { name: "Stop" }).click();
    await page.getByRole("button", { name: "Fix and resend" }).waitFor();
    await shot("thread-stopped");
    await page.goto(`${desk.url}/chat/${rack.thread}?find=legend`);
    await page.getByRole("dialog").getByRole("link").first().waitFor();
    await shot("search");
    await page.context().close();
  }
} finally {
  await desk.close();
}
