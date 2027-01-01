import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fakeGitHub, TOKEN } from "../../server/test/fake-github.ts";
import type { Message } from "../../server/src/api.ts";
import { DESKTOP, PERSON, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of pull requests and issues in a chat and of asks, at both widths, light and dark.
 *   bun src/shots-references.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-references.ts <directory>");
mkdirSync(into, { recursive: true });

const { github, stop } = fakeGitHub();
const passed = [{ status: "completed", conclusion: "success" }];
const pull = (n: number, title: string, more: object = {}) =>
  github.pulls.set(`example/trail#${n}`, { title, ...more });
pull(12, "Night colors for the trail map", {
  runs: passed,
  reviews: [{ user: { id: 1 }, state: "APPROVED" }],
});
pull(13, "Keep the legend off the trail on small phones, in both directions of the map", {
  runs: [{ status: "completed", conclusion: "failure" }],
  reviews: [{ user: { id: 1 }, state: "CHANGES_REQUESTED" }],
});
pull(14, "Offline tiles", { runs: [{ status: "in_progress", conclusion: null }], awaited: true });
pull(15, "Try another font", { draft: true });
pull(9, "Move the photos", { state: "closed", merged: true });
pull(8, "Rewrite the importer", { state: "closed" });
const issue = (n: number, title: string, more: object = {}) =>
  github.issues.set(`example/trail#${n}`, { title, ...more });
issue(21, "The legend covers the trail");
issue(18, "Photos load twice", { state: "closed", state_reason: "completed" });
issue(17, "Support paper maps", { state: "closed", state_reason: "not_planned" });
const at = (kind: string, n: number) => `https://github.com/example/trail/${kind}/${n}`;

const desk = await startDesk({
  env: { DESK_GITHUB_TOKEN: TOKEN, DESK_REPO_TAGS: "example/trail=TRAIL" },
  githubApi: github.api,
});
try {
  const { store, references } = desk.app;
  store.setPresence({ state: "idle" });
  const say = (text: string) =>
    store.sendFromPerson({
      person: PERSON,
      thread: null,
      text,
      files: [],
      sendKey: crypto.randomUUID(),
    });

  const states = say(`What about ${at("pull", 12)} and the rest?`);
  await desk.post(states.thread, {
    text: [
      `${at("pull", 12)} is ready. ${at("pull", 13)} needs work, as [this comment](${at("pull", 13)}#issuecomment-5) says.`,
      "",
      `- Under way: ${at("pull", 14)} and ${at("pull", 15)}`,
      `- Over: ${at("pull", 9)}, ${at("pull", 8)}`,
      `- Issues: ${at("issues", 21)}, ${at("issues", 18)}, ${at("issues", 17)}`,
      "- Not mine to read: https://github.com/example/private-notes/issues/3",
      `- As typed: \`${at("pull", 12)}\``,
    ].join("\n"),
  });
  await references.look();

  const weekend = {
    kind: "ask",
    text: "Which weekend for the hut?",
    why: "The hut opens its book on Monday morning, and the good rooms go within the hour.",
    blocks: "The booking, and the train tickets after it",
    if_silent: "I book the second weekend on Sunday evening.",
    options: [
      { label: "May 9 to 11", leads: "Two beds are left. The path may still have snow." },
      { label: "May 16 to 18", leads: "Four beds, and a longer walk from the station." },
      { label: "Not this spring" },
    ],
    recommended: 2,
  };
  const one = say("Book the hut for us");
  await desk.post(one.thread, { text: "I need one thing from you first.", cards: [weekend] });
  const answered = say("Book the hut for all of us");
  const { cards } = (await desk.post(answered.thread, {
    text: "I need one thing from you first.",
    cards: [
      weekend,
      { kind: "ask", text: "Do you still have the key?", why: "It was not in the box." },
    ],
  })) as Message;
  const [first, second] = cards.flatMap((card) => (card.kind === "ask" ? [card.ask.id] : []));
  store.answerAsk(first ?? "", PERSON, { chosen: [2], words: "Ask for the small room, please." });
  store.withdrawAsk(second ?? "", "I found it in the other box");
  const six = say("Get the trail page ready");
  const short = (text: string, labels: string[], more: object = {}) => ({
    kind: "ask",
    text,
    why: "The page cannot go out without it.",
    options: labels.map((label) => ({ label })),
    ...more,
  });
  await desk.post(six.thread, {
    text: "Six questions, and then it can go out.",
    cards: [
      short("What color is the trail?", ["Orange", "Blue"], { recommended: 1 }),
      short("Show the huts?", ["Yes", "No"], { recommended: 1 }),
      short("Which languages?", ["English", "German", "Italian"], { multi: true }),
      short("Who is thanked?", []),
      short("Keep the old address?", ["Yes, for a year", "No"]),
      short("When?", ["Friday", "Monday"], { if_silent: "It goes out on Monday." }),
    ],
  });

  for (const [size, viewport] of [
    ["390", PHONE],
    ["1440", DESKTOP],
  ] as const) {
    for (const dark of [false, true]) {
      const page = await desk.page({ viewport, dark });
      const shot = (name: string) =>
        page.screenshot({ path: join(into, `${name}-${size}-${dark ? "dark" : "light"}.png`) });
      const open = async (thread: string) => {
        await page.goto(`${desk.url}/chat/${thread}`);
        await page.locator("li[id^=m-]").nth(1).waitFor();
        await page.waitForTimeout(400);
      };
      await open(states.thread);
      await shot("references-end");
      await page.locator("li[id^=m-]").first().scrollIntoViewIfNeeded();
      await shot("references-start");
      await open(one.thread);
      await shot("ask-open");
      await open(answered.thread);
      await shot("ask-answered");
      await open(six.thread);
      await shot("asks-six-end");
      await page.locator("li[id^=m-]").first().scrollIntoViewIfNeeded();
      await shot("asks-six-start");
      await page.getByRole("button", { name: /Orange/ }).click();
      await page.getByRole("button", { name: "Undo" }).waitFor();
      await shot("ask-undo");
      await page.context().close();
    }
  }
} finally {
  await desk.close();
  stop();
}
