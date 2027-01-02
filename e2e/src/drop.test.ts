import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "playwright";
import { DESKTOP, PHONE, type RunningDesk, startDesk } from "./desk.ts";

/* Files dropped on the app and pasted into it. The drags are the browser's own, with real files. */

setDefaultTimeout(60_000);

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

let desk: RunningDesk;
const at = (name: string) => join(desk.dir, name);
beforeAll(async () => {
  desk = await startDesk();
  await Bun.write(at("map.png"), PNG);
  await Bun.write(at("notes.md"), "# Notes");
  await Bun.write(at("run.exe"), "no");
  mkdirSync(at("photos"));
});
afterEach(() => desk?.closePages());
afterAll(() => desk?.close());

/** A drag of these files from outside the browser. */
async function drag(page: Page, names: string[]) {
  const browser = await page.context().newCDPSession(page);
  const data = { items: [], files: names.map(at), dragOperationsMask: 1 };
  const send = (type: "dragEnter" | "dragOver" | "drop", x: number, y: number) =>
    browser.send("Input.dispatchDragEvent", { type, x, y, data });
  let isIn = false;
  const over = async (x: number, y: number) => {
    if (!isIn) await send("dragEnter", x, y);
    isIn = true;
    await send("dragOver", x, y);
  };
  const middle = async (place: Locator) => {
    const box = await place.boundingBox();
    if (!box) throw new Error("It is not in sight.");
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  };
  return {
    over,
    overIt: async (place: Locator) => over(...(await middle(place))),
    /** Out of the window. */
    leave: () => send("dragOver", -5, -5),
    drop: async (place: Locator) => {
      const [x, y] = await middle(place);
      await over(x, y);
      await send("drop", x, y);
    },
  };
}

const layer = (page: Page) => page.locator("div[aria-hidden]", { hasText: "Drop to attach" });
const attached = (place: Locator) => place.getByRole("list", { name: "Attached" });
const conversation = (page: Page) => page.getByRole("list", { name: "Conversation" });

async function openChat(page: Page, title: string) {
  const { thread } = await desk.startThread({ title, text: `All about ${title}.` });
  await page.goto(`${desk.url}/chat/${thread}`);
  await page.getByLabel("Write back").waitFor();
  return { thread, panel: page.getByRole("region", { name: title }) };
}

test.each([false, true])(
  "files dropped on a thread are attached there (dark: %p)",
  async (dark) => {
    const page = await desk.page({ viewport: DESKTOP, dark });
    const { thread, panel } = await openChat(page, "Trail map");
    await page.getByLabel("Write back").fill("The new ones");
    const files = await drag(page, ["map.png", "run.exe", "photos", "notes.md"]);

    await files.overIt(conversation(page));
    await layer(page).waitFor();
    await panel.getByRole("status").getByText("Drop to attach").waitFor({ state: "attached" });
    expect(await layer(page).boundingBox()).toEqual(
      await panel.evaluate((box) => {
        const { x, y, width, height } = box.getBoundingClientRect();
        return { x: x + box.clientLeft, y, width: width - box.clientLeft, height };
      }),
    );
    if (process.env.DESK_E2E_SHOT) {
      await page.screenshot({
        path: `${process.env.DESK_E2E_SHOT}-${dark ? "dark" : "light"}.png`,
      });
    }
    // From one thing in the chat to the next it is the same layer all the time.
    await layer(page).evaluate((element) => element.setAttribute("data-same", ""));
    const { x, y, width, height } = (await panel.boundingBox()) ?? DOMRect.prototype;
    for (const share of [0.05, 0.3, 0.5, 0.8, 0.97]) {
      await files.over(x + width * share, y + height * share);
      expect(await page.locator("[data-same]").count()).toBe(1);
    }
    await files.overIt(page.getByRole("heading", { name: "Chat", exact: true }));
    await layer(page).waitFor({ state: "detached" });
    await files.overIt(panel);
    await layer(page).waitFor();
    await files.leave();
    await layer(page).waitFor({ state: "detached" });

    await files.drop(conversation(page));
    await layer(page).waitFor({ state: "detached" });
    await attached(panel).getByText(".exe files are not accepted here").waitFor();
    await attached(panel).getByText("A folder cannot be attached").waitFor();
    await page.getByText("Uploading").first().waitFor({ state: "detached" });
    expect(await attached(panel).getByRole("listitem").count()).toBe(4);
    expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe(
      "Write back",
    );
    expect(await page.getByLabel("Write back").inputValue()).toBe("The new ones");
    expect(desk.app.store.messages(thread).messages).toHaveLength(1);

    // It is the draft of that chat, which waits for the person as any other.
    await panel.getByRole("link", { name: "Back" }).click();
    await panel.waitFor({ state: "detached" });
    await page
      .getByRole("link", { name: /Trail map/ })
      .first()
      .click();
    await panel.getByRole("button", { name: "Remove run.exe" }).click();
    await panel.getByRole("button", { name: "Remove photos" }).click();
    await panel.getByRole("button", { name: "Send" }).click();
    await conversation(page).getByRole("img", { name: "map.png" }).waitFor();
    await conversation(page)
      .getByRole("link", { name: /notes\.md/ })
      .waitFor();
  },
);

test("Escape takes the offer away and leaves the thread open", async () => {
  const page = await desk.page({ viewport: DESKTOP });
  const { thread, panel } = await openChat(page, "Night trains");
  const files = await drag(page, ["map.png"]);
  await files.overIt(panel);
  await layer(page).waitFor();
  await page.keyboard.press("Escape");
  await layer(page).waitFor({ state: "detached" });
  await files.drop(panel);
  expect(page.url()).toBe(`${desk.url}/chat/${thread}`);
  expect(await attached(panel).count()).toBe(0);
});

test("a file dropped beside a thread does nothing, and the box for a new thread takes it", async () => {
  const page = await desk.page({ viewport: DESKTOP });
  const { thread } = await openChat(page, "Bike rack");
  let loads = 0;
  page.on("framenavigated", () => loads++);
  for (const path of [`/chat/${thread}`, "/chat/list"]) {
    await page.goto(desk.url + path);
    await page
      .getByRole("link", { name: /Bike rack/ })
      .first()
      .waitFor();
    loads = 0;
    const files = await drag(page, ["notes.md"]);
    await files.overIt(page.getByRole("main"));
    expect(await layer(page).count()).toBe(0);
    await files.drop(page.getByRole("main"));
    await page.waitForTimeout(300);
    expect([page.url(), loads, page.context().pages().length]).toEqual([desk.url + path, 0, 1]);
    expect(await attached(page.locator("body")).count()).toBe(0);
  }
  const files = await drag(page, ["notes.md"]);
  await files.overIt(page.getByLabel("Start a new thread"));
  await layer(page).waitFor();
  await files.drop(page.getByLabel("Start a new thread"));
  await attached(page.locator("body")).getByText("notes.md").waitFor();
  expect(new URL(page.url()).pathname).toBe("/chat/list");
});

test("the view that starts a thread about a record takes files all over it", async () => {
  desk.app.store.syncRecords("tasks", [{ id: "call-the-hut", title: "Call the hut" }]);
  const page = await desk.page({ viewport: DESKTOP });
  await page.goto(`${desk.url}/chat/start?record=tasks:call-the-hut`);
  const panel = page.getByRole("region", { name: "Start a thread about Call the hut" });
  await panel.getByLabel("First message").waitFor();
  const files = await drag(page, ["notes.md"]);
  await files.overIt(panel);
  await layer(page).waitFor();
  await files.drop(panel);
  await attached(panel).getByText("notes.md").waitFor();
  expect(await panel.getByLabel("First message").inputValue()).not.toBe("");
});

test("a file dropped on a web page from the bot does not open", async () => {
  const page = await desk.page({ viewport: DESKTOP });
  const view = await desk.file("plan.html", "<!doctype html><p>The plan</p>");
  const { thread } = await desk.startThread({ title: "Plan", text: "Here.", files: [view] });
  await page.goto(`${desk.url}/chat/${thread}?html=${view}`);
  await page.frameLocator("iframe").getByText("The plan").waitFor();
  const at = page.url();
  const files = await drag(page, ["notes.md"]);
  await files.over(5, 5);
  await files.drop(page.locator("iframe"));
  await page.waitForTimeout(300);
  await page.frameLocator("iframe").getByText("The plan").waitFor();
  expect([page.url(), page.context().pages().length]).toEqual([at, 1]);
  expect(await page.getByRole("list", { name: "Attached" }).count()).toBe(0);
});

test.each([PHONE, DESKTOP])(
  "a picture is pasted into the box, and so are words (%p)",
  async (viewport) => {
    const page = await desk.page({ viewport });
    const { panel } = await openChat(page, `Pasting at ${viewport.width}`);
    const box = page.getByLabel("Write back");
    const paste = (what: { words: string } | { picture: string }) =>
      box.evaluate((area, given) => {
        const clipboardData = new DataTransfer();
        if ("words" in given) {
          clipboardData.setData("text/plain", given.words);
        } else {
          const bytes = Uint8Array.from(atob(given.picture), (letter) => letter.charCodeAt(0));
          clipboardData.items.add(new File([bytes], "image.png", { type: "image/png" }));
        }
        // False when the page took it and the browser is to do nothing more.
        return area.dispatchEvent(
          new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
        );
      }, what);
    expect(await paste({ words: "Only words" })).toBe(true);
    expect(await attached(panel).count()).toBe(0);
    expect(await paste({ picture: PNG.toString("base64") })).toBe(false);
    await attached(panel).getByRole("img", { name: "image.png" }).waitFor();
    await panel.locator('[aria-label="Send"][aria-disabled="false"]').waitFor();
  },
);

test("on a phone the box is as it was, and files are picked as before", async () => {
  const page = await desk.page({ viewport: PHONE });
  await page.goto(`${desk.url}/chat/list`);
  const form = page.locator("form", { has: page.getByLabel("Start a new thread") });
  const box = await form.boundingBox();
  expect([box?.x, box?.width]).toEqual([16, PHONE.width - 32]);
  const { panel } = await openChat(page, "On the phone");
  expect(await layer(page).count()).toBe(0);
  await panel.locator("input[type=file]").setInputFiles(at("map.png"));
  await attached(panel).getByRole("img", { name: "map.png" }).waitFor();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(PHONE.width);
});
