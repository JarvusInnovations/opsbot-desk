import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Page } from "playwright";
import { DESKTOP, PERSON, PHONE, type RunningDesk, startDesk } from "./desk.ts";

/*
 * What a chat is called: the bot names it, the person changes it in the header, and the person wins.
 */

setDefaultTimeout(60_000);

let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk();
});
afterEach(() => desk?.closePages());
afterAll(() => desk?.close());

const say = (text: string) =>
  desk.app.store.sendFromPerson({
    person: PERSON,
    thread: null,
    text,
    files: [],
    sendKey: crypto.randomUUID(),
  }).thread;

const asBot = (thread: string, body: object) =>
  desk.asBot(`/api/bot/threads/${thread}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const rowOf = (page: Page, thread: string) => page.locator(`main a[href="/chat/${thread}"]`);

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`the bot names a thread, and the person changes it, on ${name}`, async () => {
    const thread = say("Can we go to the hut in May? I have two weekends.");
    const other = say("The legend covers the trail");
    const list = await desk.page({ viewport });
    await list.goto(`${desk.url}/chat/list`);
    await rowOf(list, thread).getByText("Can we go to the hut in May?", { exact: true }).waitFor();
    const page = await desk.page({ viewport });
    await page.goto(`${desk.url}/chat/${thread}`);
    const header = page.getByRole("region", { name: /./ }).locator("header").first();
    await header.getByRole("heading", { name: "Can we go to the hut in May?" }).waitFor();

    // Both pages show it without a reload, and the chat keeps its place.
    expect((await asBot(thread, { title: "Hut trip", icon: "🏕️" })).status).toBe(200);
    await header.getByRole("heading", { name: "Hut trip" }).waitFor();
    await header.getByRole("button", { name: "Icon: 🏕️. Change it" }).waitFor();
    await rowOf(list, thread).getByText("🏕️").waitFor();
    await rowOf(list, thread).getByText("Hut trip", { exact: true }).waitFor();
    const order = await list
      .locator('main a[href^="/chat/"]')
      .evaluateAll((rows) => rows.map((row) => row.getAttribute("href")));
    expect(order.slice(0, 2)).toEqual([`/chat/${other}`, `/chat/${thread}`]);

    // Titles start at the same edge, with an icon and without.
    const edges = await Promise.all(
      [thread, other].map((id) => rowOf(list, id).locator(".truncate").first().boundingBox()),
    );
    expect(edges[0]?.x).toBe(edges[1]?.x ?? -1);

    // Escape changes nothing and stays in the chat.
    const title = header.getByRole("button", { name: "Hut trip" });
    const box = header.getByRole("textbox", { name: "Title of this thread" });
    await title.click();
    await box.fill("Not this");
    await box.press("Escape");
    await title.waitFor();
    expect(await title.evaluate((one) => one === document.activeElement)).toBe(true);
    expect(page.url()).toEndWith(`/chat/${thread}`);

    // By keyboard alone.
    await title.press("Enter");
    expect(await page.getByText("Set by you").count()).toBe(0);
    await box.fill("May at the hut");
    await box.press("Enter");
    await header.getByRole("heading", { name: "May at the hut" }).waitFor();
    await rowOf(list, thread).getByText("May at the hut").waitFor();

    // The icon, typed and not one at first.
    await header.getByRole("button", { name: /^Icon: / }).click();
    const picker = page.getByRole("dialog", { name: "Icon of this thread" });
    const typed = picker.getByRole("textbox", { name: "An emoji of your own" });
    await typed.fill("🚲🚲");
    await typed.press("Enter");
    await picker.getByText("An icon is exactly one emoji.").waitFor();
    await typed.fill("👩🏽‍🚀");
    await typed.press("Enter");
    await picker.waitFor({ state: "detached" });
    const icon = header.getByRole("button", { name: "Icon: 👩🏽‍🚀. Change it" });
    await icon.waitFor();
    expect(await icon.evaluate((one) => one === document.activeElement)).toBe(true);
    await rowOf(list, thread).getByText("👩🏽‍🚀").waitFor();

    const refused = await asBot(thread, { title: "Hut", icon: "⚓" });
    expect(refused.status).toBe(409);
    expect((await refused.json()).held).toEqual(["title", "icon"]);

    // Given back, both are the bot's again.
    await icon.click();
    await picker.getByText("Set by you").waitFor();
    await picker.getByRole("button", { name: /^Let .* choose$/ }).click();
    await header.getByRole("button", { name: "Icon: 🏕️. Change it" }).waitFor();
    await header.getByRole("button", { name: "May at the hut" }).click();
    await header.getByText("Set by you").waitFor();
    await box.fill("");
    await box.press("Enter");
    await header.getByRole("heading", { name: "Hut trip" }).waitFor();
    expect((await asBot(thread, { title: "Hut trip in May" })).status).toBe(200);
    await rowOf(list, thread).getByText("Hut trip in May").waitFor();

    // No icon at all is the person's choice too, and a suggestion is one tap.
    await header.getByRole("button", { name: /^Icon: / }).click();
    await picker.getByRole("button", { name: "No icon" }).click();
    await header.getByRole("button", { name: "Choose an icon" }).click();
    expect((await asBot(thread, { icon: "⚓" })).status).toBe(409);
    const suggestion = picker
      .getByRole("list", { name: "Suggestions" })
      .getByRole("button")
      .first();
    const { width = 0, height = 0 } = (await suggestion.boundingBox()) ?? {};
    expect(Math.min(width, height)).toBeGreaterThanOrEqual(43.9);
    const chosen = (await suggestion.textContent()) ?? "";
    await suggestion.click();
    await rowOf(list, thread).getByText(chosen).waitFor();

    // Nothing of this was news.
    expect(desk.app.store.threads(PERSON).unread).toBe(0);
  });
}

test("leaving the box saves what was changed, and a thread that is not in the list can be named", async () => {
  const thread = say("The oldest of them all");
  for (let i = 0; i < 51; i++) say(`Another ${i}`);
  const page = await desk.page({ viewport: DESKTOP });
  await page.goto(`${desk.url}/chat/${thread}`);
  await page.getByRole("button", { name: "The oldest of them all" }).click();
  await page.getByRole("textbox", { name: "Title of this thread" }).fill("The first one");
  await page.getByRole("textbox", { name: "Write back" }).click();
  await page.getByRole("heading", { name: "The first one" }).waitFor();
  expect(desk.app.store.thread(thread, PERSON)).toMatchObject({
    title: "The first one",
    title_by: "person",
  });
  await asBot(thread, { icon: "⚓" });
  await page.getByRole("button", { name: "Icon: ⚓. Change it" }).waitFor();
});
