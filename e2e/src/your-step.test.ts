import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Page } from "playwright";
import type { Message, YourStep } from "../../server/src/api.ts";
import { DESKTOP, PERSON, PHONE, type RunningDesk, passUndo, sendNow, startDesk } from "./desk.ts";

/*
 * A step only the person can take, on its card, in the drawer and in the chat list. The clocks of
 * the server and of the page go only where a test puts them.
 */

setDefaultTimeout(60_000);

/** The person is in New York, where a day begins five hours after it does in UTC. */
const ZONE = "America/New_York";
const there = (day: number, hour = 0) => new Date(Date.UTC(2026, 0, day, hour + 5));
const noon = (day: number) => there(day, 12);
let now = noon(5);
let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk({ now: () => now });
});
afterEach(async () => {
  await desk?.closePages();
  now = noon(5);
});
afterAll(() => desk?.close());

const TOKEN = {
  kind: "step",
  title: "Create a token",
  why: "The map shows how its pull requests stand.",
  waits: "The states on the map",
  how: ["Open [the token page](https://example.com/tokens) and choose New.", "Save it in a file."],
  link: "https://example.com/tokens/new",
  copy: [{ label: "The lines", text: "name: trail-map\n  <b>read</b>: example/trail" }],
  returns: "The path of the file",
  due: "2026-01-09",
};
const CALL = { kind: "step", title: "Call the hut", why: "They take no mail." };

async function given(card: object, viewport = PHONE) {
  const { store } = desk.app;
  const { thread } = store.sendFromPerson({
    person: PERSON,
    thread: null,
    text: "Show the states on the map",
    files: [],
    sendKey: crypto.randomUUID(),
  });
  const message = (await desk.post(thread, { text: "One thing first.", cards: [card] })) as Message;
  const [put] = message.cards;
  if (put?.kind !== "step") throw new Error("There is no step.");
  const page = await desk.page({ viewport, zone: ZONE, clock: true });
  await page.clock.setFixedTime(now);
  await page.goto(`${desk.url}/chat/${thread}`);
  const region = page.getByRole("region", { name: `Your step: ${put.step.title}` });
  await region.waitFor();
  return {
    thread,
    message,
    page,
    store,
    id: put.step.id,
    card: region,
    button: (name: string | RegExp) =>
      region.getByRole("button", { name, exact: typeof name === "string" }),
    step: (): YourStep => {
      const [shown] = store.message(thread, message.id).cards;
      if (shown?.kind !== "step") throw new Error("There is no step.");
      return shown.step;
    },
    control: page.getByRole("button", { name: /^Open items: / }),
  };
}
const focused = (page: Page) =>
  page.evaluate(() => {
    const { activeElement: it } = document;
    return it instanceof HTMLInputElement ? it.type : (it?.textContent ?? "");
  });
/** The clocks go to a time, and the pages look at theirs, as they do every 20 seconds. */
async function goTo(time: Date, ...pages: Page[]) {
  now = time;
  for (const page of pages) {
    await page.clock.setFixedTime(time);
    await page.clock.runFor(21_000);
    await page.clock.setFixedTime(time);
  }
}
/** Past the time in which an answer can be undone. */
async function sent(page: Page) {
  await sendNow(page);
  await page.clock.setFixedTime(now);
}

test("done with the path asked for, looked at, not done, done again and checked", async () => {
  const { page, card, button, step, id, control, store, thread } = await given(TOKEN);
  expect(await control.getAttribute("aria-label")).toBe("Open items: 1, 1 thing needs you");
  expect(await card.getByText("Due Fri, Jan 9").count()).toBe(1);
  // The text is there as it was given, and is no HTML.
  expect(await card.locator("pre").innerText()).toBe(TOKEN.copy[0]?.text ?? "");
  const link = card.getByRole("link", { name: "Open example.com in a new tab" });
  expect(await link.getAttribute("href")).toBe(TOKEN.link);
  expect(await link.getAttribute("target")).toBe("_blank");

  const path = card.getByRole("textbox", { name: "The path of the file" });
  expect(await path.getAttribute("aria-describedby")).toBeTruthy();
  expect(await button("Done").isDisabled()).toBe(true);
  // It says why, also to a screen reader, and leads to the box.
  await card.getByText("Enter The path of the file first", { exact: true }).waitFor();
  const why = (await button("Done").getAttribute("aria-describedby")) ?? "";
  expect(await page.locator(`[id="${why}"]`).innerText()).toBe("Enter The path of the file first");
  await button("Done").focus();
  await page.keyboard.press("Enter");
  expect(await path.evaluate((it) => it === document.activeElement)).toBe(true);
  // What looks like a token is stopped here already. In parts, so that no scanner takes it for one.
  await path.fill(["ghp", "0000example0000example0000"].join("_"));
  await card.getByText(/^This looks like a token or a key/).waitFor();
  expect(await button("Done").isDisabled()).toBe(true);
  await path.fill(" ~/.config/trail/token ");
  await button("Done").click();
  await card.getByText("Saying that it is done.").waitFor();
  expect(await focused(page)).toBe("Undo");
  await button("Undo").click();
  expect(await path.inputValue()).toBe("~/.config/trail/token");
  expect(await passUndo(page)).toEqual([]);
  await page.clock.setFixedTime(now);
  expect(step().answers).toEqual([]);

  await button("Add words").click();
  await card.getByRole("textbox", { name: "A few words, if you like" }).fill("It ends in May");
  await button("Done").click();
  await sent(page);
  await card.getByText("Done, not yet checked").waitFor();
  await card.getByText("Sent", { exact: true }).waitFor();
  expect(step().answers).toMatchObject([
    { answer: "done", value: "~/.config/trail/token", words: "It ends in May" },
  ]);
  expect(await control.getAttribute("aria-label")).toBe("Open items: none");
  store.markStage([step().answers[0]?.id ?? ""], "reading");
  await card.getByText("Assistant has read this").waitFor();

  store.checkStep(id, false, "There is no such file");
  await card.getByText("Checked, and not done yet: There is no such file").waitFor();
  await page.getByRole("button", { name: "Open items: 1, 1 thing needs you" }).waitFor();
  const past = card.getByRole("list", { name: "Before this" });
  expect(await past.innerText()).toContain("The path of the file: ~/.config/trail/token");
  // It starts afresh.
  expect(await path.inputValue()).toBe("");
  await path.fill("/tmp/token");
  await button("Done").click();
  await sent(page);
  await card.getByText("Done, not yet checked").waitFor();
  store.checkStep(id, true, "It reads example/trail");
  await card.getByText("Done, and checked: It reads example/trail").waitFor();
  expect(await past.getByRole("listitem").count()).toBe(2);
  expect(await card.getByRole("button").count()).toBe(0);
  expect(store.openCards(thread).count).toBe(0);
  await page.reload();
  await card.getByText("Done, and checked: It reads example/trail").waitFor();
});

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`done with the optional box empty, on ${name}`, async () => {
    const note = { ...CALL, returns: "Anything they said", returns_optional: true };
    const { page, card, button, step } = await given(note, viewport);
    const box = card.getByRole("textbox", { name: "Anything they said (optional)", exact: true });
    await box.fill(["ghp", "0000example0000example0000"].join("_"));
    await card.getByText(/^This looks like a token or a key/).waitFor();
    expect(await button("Done").isDisabled()).toBe(true);
    await box.fill("");
    expect(await card.getByText(/^Enter .* first$/).count()).toBe(0);
    expect(await page.evaluate(() => document.body.scrollWidth - innerWidth)).toBe(0);
    await button("Done").click();
    await sent(page);
    await card.getByText("Done, not yet checked").waitFor();
    expect(step().answers).toMatchObject([{ answer: "done", value: null, words: null }]);
  });
}

test("the server's own refusal of a secret is said on the card, with what was typed", async () => {
  const { page, card, button, step } = await given(CALL);
  // As an older page would send it.
  await page.route("**/api/steps/*/answer", (route) =>
    route.continue({
      postData: JSON.stringify({
        answer: "cant",
        words: ["ghp", "0000example0000example0000"].join("_"),
      }),
    }),
  );
  await button("Can’t").click();
  await card.getByRole("textbox", { name: "What is in the way" }).fill("They are closed");
  await button("I can’t do this").click();
  await sent(page);
  await card.getByText(/a secret must not go here/).waitFor();
  expect(await card.getByRole("textbox").inputValue()).toBe("They are closed");
  expect(step().answers).toEqual([]);
});

test("that it cannot be done takes words, and hands it back", async () => {
  const { page, card, button, step, control } = await given(CALL);
  await button("Can’t").click();
  const box = card.getByRole("textbox", { name: "What is in the way" });
  expect(await box.evaluate((it) => it === document.activeElement)).toBe(true);
  expect(await button("I can’t do this").isDisabled()).toBe(true);
  await page.keyboard.press("Escape");
  expect(await focused(page)).toBe("Can’t");
  await button("Can’t").click();
  await box.fill("Nobody picks up");
  await button("I can’t do this").click();
  await sent(page);
  await card.getByText("Can’t: Nobody picks up").waitFor();
  expect(step().answers).toMatchObject([{ answer: "cant", words: "Nobody picks up" }]);
  expect(await control.getAttribute("aria-label")).toBe("Open items: none");
});

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`later leaves the count until its day begins, with no reload, on ${name}`, async () => {
    const { page, card, button, step, control, thread } = await given(CALL, viewport);
    const list = await desk.page({ viewport, zone: ZONE, clock: true });
    await list.clock.setFixedTime(now);
    await list.goto(`${desk.url}/chat/list`);
    const mark = list
      .locator(`main a[href="/chat/${thread}"]`)
      .getByRole("img", { name: "1 thing needs you" });
    await mark.waitFor();

    await button("Later").click();
    expect(await focused(page)).toBe("date");
    const day = card.getByLabel("Not before this day");
    expect([await day.inputValue(), await day.getAttribute("min")]).toEqual([
      "2026-01-06",
      "2026-01-06",
    ]);
    await day.fill("2026-01-05");
    expect(await button("Choose a day after today").isDisabled()).toBe(true);
    await button("Back").click();
    expect(await focused(page)).toBe("Later");
    await button("Later").click();
    await day.fill("2026-01-07");
    await button("Later, until Wed, Jan 7").click();
    await sent(page);
    await card.getByText("Later: until Wed, Jan 7").waitFor();
    expect(step().answers).toMatchObject([
      { day: "2026-01-07", until: "2026-01-07T05:00:00.000Z" },
    ]);
    expect(await control.getAttribute("aria-label")).toBe("Open items: none");
    await mark.waitFor({ state: "detached" });
    // It can be looked at before, and answered.
    await button("Show the step").click();
    await button("Done").waitFor();

    await goTo(new Date(there(7).getTime() - 30_000), page, list);
    expect(await control.getAttribute("aria-label")).toBe("Open items: none");
    expect(await mark.count()).toBe(0);
    await goTo(there(7), page, list);
    await page.getByRole("button", { name: "Open items: 1, 1 thing needs you" }).waitFor();
    await mark.waitFor();
    await card.getByText(/^Later, until Wed, Jan 7/).waitFor();

    // In the drawer it is a step, and leads to its card.
    await control.click();
    await page.getByRole("button", { name: /^Your step: Call the hut\. Since/ }).click();
    await page.locator("div[id^=c-].outline-ink").waitFor();
  });
}

test("one the bot withdraws says so, and can be answered no more", async () => {
  const { card, id, store } = await given(CALL);
  store.withdrawStep(id, "They wrote to us");
  await card.getByText(/^Withdrawn, .+: They wrote to us$/).waitFor();
  expect(await card.getByRole("button").count()).toBe(0);
});

test("a text is copied with its button, and selected where the browser refuses", async () => {
  const { page, card, button } = await given(TOKEN);
  const copied = (works: boolean) =>
    page.evaluate((isOn) => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            if (!isOn) throw new Error("no");
            (window as unknown as { copied: string }).copied = text;
          },
        },
      });
    }, works);
  await copied(true);
  await button("Copy: The lines").click();
  await card.getByText("Copied", { exact: true }).first().waitFor();
  expect(await page.evaluate(() => (window as unknown as { copied: string }).copied)).toBe(
    TOKEN.copy[0]?.text ?? "",
  );
  await copied(false);
  await button("Copy: The lines").click();
  await card.getByText(/It is selected, so you can copy it/).waitFor();
  expect(await page.evaluate(() => getSelection()?.toString())).toBe(TOKEN.copy[0]?.text ?? "");
});

for (const [name, viewport] of [
  ["a phone", PHONE],
  ["a desktop", DESKTOP],
] as const) {
  test(`long words, addresses and texts fit on ${name}`, async () => {
    const long = "x".repeat(200);
    const { page, button } = await given(
      {
        ...TOKEN,
        title: long,
        waits: long,
        how: [`https://example.com/${long}`, long],
        link: `https://${"a".repeat(60)}.${"b".repeat(60)}.example.com/`,
        copy: [{ label: long, text: long }],
        returns: long,
      },
      viewport,
    );
    await button("Later").click();
    const wide = await page
      .getByRole("list", { name: "Conversation" })
      .evaluate((list) => [
        list.scrollWidth - list.clientWidth,
        document.body.scrollWidth - innerWidth,
      ]);
    expect(wide).toEqual([0, 0]);
  });
}
