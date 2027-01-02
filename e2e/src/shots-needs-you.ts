import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DESKTOP, PERSON, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of what needs the person: on top of the chat list, the list without it, and the view of
 * its own, at both widths, light and dark.
 *   bun src/shots-needs-you.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-needs-you.ts <directory>");
mkdirSync(into, { recursive: true });

const desk = await startDesk({ approvals: "plain" });
try {
  const { store } = desk.app;
  store.setPresence({ state: "idle" });
  const say = (text: string) =>
    store.sendFromPerson({
      person: PERSON,
      thread: null,
      text,
      files: [],
      sendKey: crypto.randomUUID(),
    });
  const ask = (text: string) => ({
    kind: "ask",
    text,
    why: "The page cannot go out without it.",
    options: [{ label: "Yes" }, { label: "No" }],
  });
  const request = async (title: string, hours: number, ...lines: string[]) => {
    const { thread, message } = say(title);
    const reply = await desk.asBot(`/api/bot/threads/${thread}/approvals`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        answers: message.id,
        why: "The map is checked on three phones.",
        actions: lines.map((line) => ({ line })),
        ends: new Date(Date.now() + hours * 60 * 60_000).toISOString(),
      }),
    });
    if (!reply.ok) throw new Error(await reply.text());
  };
  const shoot = async (name: string, path: string, isReady: string) => {
    for (const [size, viewport] of [
      ["390", PHONE],
      ["1440", DESKTOP],
    ] as const) {
      for (const dark of [false, true]) {
        const page = await desk.page({ viewport, dark });
        await page.goto(desk.url + path);
        await page.getByText(isReady).last().waitFor();
        await page.waitForTimeout(400);
        await page.screenshot({
          path: join(into, `${name}-${size}-${dark ? "dark" : "light"}.png`),
        });
        await page.context().close();
      }
    }
  };

  const quiet = say("What is the weather on Saturday?").thread;
  await desk.post(quiet, { text: "Dry until the evening, then light rain." });
  await desk.post(say("Which font for the map?").thread, { text: "I am trying one now." });
  await shoot("home-nothing", "/chat", "Nothing needs you");
  await shoot("view-empty", "/chat/needs-you", "Nothing needs you.");

  for (const [title, ...questions] of [
    [
      "Book the hut for the second weekend, and the train there and back for all of us",
      "May 16, or May 9?",
    ],
    [
      "Get the trail page ready",
      "Show the huts on the map as well, with their phone numbers and when each of them is open?",
      "Keep the old address?",
    ],
    ["The garden", "Order the same seeds as last year?", "Is the shed to be painted this spring?"],
  ] as [string, ...string[]][]) {
    await desk.post(say(title).thread, {
      text: "Before I go on:",
      cards: questions.map((text) => ask(text)),
    });
  }
  await desk.post(say("Show how the changes stand on the map").thread, {
    text: "One thing first.",
    cards: [{ kind: "step", title: "Create a token that can read the map", why: "I need it." }],
  });
  await request("Ship the map", 3.5, "Deploy the site to production", "Tell the newsletter");
  await request("The letter to the club", 80, "Send the letter to the board");
  const icons = new Map([
    ["Book the hut", "\u{1f6d6}"],
    ["Get the trail", "\u{1f97e}"],
    ["The garden", "\u{1f331}"],
    ["Ship the map", "\u{1f5fa}\ufe0f"],
  ]);
  for (const { thread } of store.needsYou().items) {
    const icon = [...icons].find(([start]) => thread.title.startsWith(start))?.[1];
    if (icon) store.nameThread(thread.id, "bot", { icon });
  }
  await shoot("home-needs", "/chat", "All that needs you (8)");
  await shoot("view", "/chat/needs-you", "Create a token");
} finally {
  await desk.close();
}
