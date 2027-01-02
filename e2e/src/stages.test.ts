import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { type RunningDesk, startDesk, threadOf } from "./desk.ts";

/*
 * What the page says while the bot has not begun to answer, at phone width.
 */

setDefaultTimeout(60_000);

let desk: RunningDesk;
beforeAll(async () => {
  desk = await startDesk();
});
afterEach(() => desk?.closePages());
afterAll(() => desk?.close());

test("the line under a message moves with it, and gives way to the steps", async () => {
  const { store } = desk.app;
  const page = await desk.page();
  await page.goto(`${desk.url}/chat/list`);
  const top = page.getByRole("status", { name: "What the bot is doing" });
  await top.getByText("Assistant has not said yet what it is doing").waitFor();
  store.setPresence({ state: "working", text: "Checking the backups" });
  await top
    .getByText(/^Assistant is working since \d+:\d\d [ap]m · Checking the backups$/)
    .waitFor();

  await page.getByLabel("Start a new thread").fill("Is the night train worth it?");
  await page.getByLabel("Start a new thread").press("Control+Enter");
  await page.waitForURL(/\/chat\/[0-9a-f]{20}$/);
  const thread = threadOf(page);
  const id = store.messages(thread).messages[0]?.id ?? "";
  const line = page.getByRole("list", { name: "Conversation" }).getByRole("status");
  await line.getByText("Sent", { exact: true }).waitFor();
  const icon = line.locator("svg[data-state]");
  const shows = async (state: string) => {
    await line.locator(`svg[data-state=${state}]`).waitFor();
    expect(await icon.count()).toBe(1);
    expect(await icon.getAttribute("aria-hidden")).toBe("true");
    // In the same place, and the line as high, for as long as the words fit on it.
    const [box, all] = [await icon.boundingBox(), await line.boundingBox()];
    return {
      x: box?.x,
      width: box?.width,
      above: (box?.y ?? 0) - (all?.y ?? 0),
      high: all?.height,
    };
  };
  const place = await shows("sent");
  expect(place.width).toBe(16);
  expect(await line.getAttribute("aria-live")).toBe("polite");

  store.markStage([id], "delivered");
  await line
    .getByText("Waiting: Assistant is working on something else · Checking the backups")
    .waitFor();
  await shows("waiting");
  await top.locator("svg[data-state=working]").waitFor();
  // The line at the top stays in view over an open chat, and nothing is wider than the phone.
  expect((await top.boundingBox())?.y).toBe(0);
  expect(await top.isVisible()).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  store.setPresence({ state: "asleep" });
  await line.getByText("Waking Assistant").waitFor();
  expect(await shows("waking")).toEqual(place);
  await top.locator("svg[data-state=asleep]").waitFor();
  await top.getByText(/^Assistant is asleep/).waitFor();
  store.setPresence({ state: "working" });
  store.markStage([id], "reading");
  await line.getByText("Assistant is reading this").waitFor();
  expect(await shows("reading")).toEqual(place);
  await page.reload();
  await line.getByText("Assistant is reading this").waitFor();

  await desk.post(thread, { step: "Finding night trains" });
  await page.getByText("Finding night trains…", { exact: true }).waitFor();
  await line.waitFor({ state: "detached" });
});

test("one reply to two messages takes the place of both their lines", async () => {
  const page = await desk.page();
  const { store } = desk.app;
  store.setPresence({ state: "idle" });
  await page.goto(`${desk.url}/chat/list`);
  await page.getByLabel("Start a new thread").fill("Which train?");
  await page.getByLabel("Start a new thread").press("Control+Enter");
  await page.waitForURL(/\/chat\/[0-9a-f]{20}$/);
  const thread = threadOf(page);
  await page.getByLabel("Write back").fill("And is there a sleeper?");
  await page.getByLabel("Write back").press("Control+Enter");
  const talk = page.getByRole("list", { name: "Conversation" });
  await talk.getByText("And is there a sleeper?").waitFor();
  const answers = store.messages(thread).messages.map((message) => message.id);
  store.markStage(answers, "delivered");
  await talk.getByText("Delivered").nth(1).waitFor();

  await desk.post(thread, { answers, step: "Reading the timetable" });
  await talk.getByText("Reading the timetable…").waitFor();
  expect(await talk.getByRole("status").count()).toBe(0);
  await page.getByRole("button", { name: "Stop" }).click();
  // Each can be sent again, the first one first.
  const box = page.getByLabel("Write back");
  for (const [i, text] of ["Which train?", "And is there a sleeper?"].entries()) {
    await page.getByRole("button", { name: "Fix and resend" }).click();
    expect(await box.inputValue()).toBe(text);
    await box.press("Control+Enter");
    await talk.getByText("Resent below").nth(i).waitFor();
  }
  await page.getByRole("button", { name: "Fix and resend" }).waitFor({ state: "detached" });

  const again = store.messages(thread).messages.slice(-2);
  await desk.post(thread, {
    answers: again.map(({ id }) => id),
    text: "The 9:40 pm one, and yes.",
  });
  await talk.getByText("The 9:40 pm one, and yes.").waitFor();
  expect(await talk.getByText("The 9:40 pm one, and yes.").count()).toBe(1);
  expect(await talk.getByRole("status").count()).toBe(0);
});

test("the drawings move only by transform and opacity, and stand still when asked to", async () => {
  const { store } = desk.app;
  const { thread, message } = store.sendFromPerson({
    person: "sam@example.com",
    thread: null,
    text: "Which train?",
    files: [],
    sendKey: crypto.randomUUID(),
  });
  // What each state of the top line and the message line does: how many times it plays.
  const steps: [() => void, string, string, "loops" | "rests"][] = [
    [() => store.setPresence({ state: "idle" }), "top", "idle", "rests"],
    [() => {}, "line", "sent", "rests"],
    [() => store.markStage([message.id], "delivered"), "line", "delivered", "rests"],
    [() => store.setPresence({ state: "working" }), "top", "working", "loops"],
    [() => store.markStage([message.id], "reading"), "line", "reading", "loops"],
    [() => store.setPresence({ state: "asleep" }), "top", "asleep", "rests"],
    [() => {}, "line", "read", "rests"],
  ];
  const [moving, still] = [await desk.page({ motion: true }), await desk.page()];
  for (const page of [moving, still]) await page.goto(`${desk.url}/chat/${thread}`);
  for (const [change, where, state, how] of steps) {
    change();
    for (const page of [moving, still]) {
      const icon = page.locator(`${where === "top" ? "p" : "li p"} svg[data-state=${state}]`);
      await icon.first().waitFor();
      const found = await icon.first().evaluate((svg) =>
        [...svg.querySelectorAll("*")].flatMap((part) => {
          const style = getComputedStyle(part);
          if (style.animationName === "none") return [];
          const rule = [...document.styleSheets]
            .flatMap((sheet) => [...sheet.cssRules])
            .find((r) => r instanceof CSSKeyframesRule && r.name === style.animationName);
          const moves = [...(rule as CSSKeyframesRule).cssRules].flatMap((frame) => [
            ...(frame as CSSKeyframeRule).style,
          ]);
          return [{ endless: style.animationIterationCount === "infinite", moves }];
        }),
      );
      expect({ state, moving: found.length > 0 }).toEqual({ state, moving: page === moving });
      for (const { endless, moves } of found) {
        expect({ state, endless }).toEqual({ state, endless: how === "loops" });
        expect(moves.filter((name) => name !== "transform" && name !== "opacity")).toEqual([]);
      }
    }
  }
});

test("a bot that went quiet is never shown as working", async () => {
  const page = await desk.page();
  await page.clock.install();
  desk.app.store.setPresence({ state: "working", text: "Reading the news" });
  await page.goto(`${desk.url}/chat/list`);
  const top = page.getByRole("status", { name: "What the bot is doing" });
  await top.getByText(/^Assistant is working/).waitFor();
  await page.clock.fastForward("31:00");
  // Half an hour later can be the next day.
  const since = /^Assistant has not been heard from since (yesterday, )?\d+:\d\d [ap]m$/;
  await top.getByText(since).waitFor();
  await top.locator("svg[data-state=silent]").waitFor();
});
