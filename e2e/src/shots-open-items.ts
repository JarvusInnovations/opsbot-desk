import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { TOKEN, fakeGitHub } from "../../server/test/fake-github.ts";
import { DESKTOP, PERSON, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of the drawer of open items, its control and the counts in the chat list, at both widths,
 * light and dark.
 *   bun src/shots-open-items.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-open-items.ts <directory>");
mkdirSync(into, { recursive: true });

const { github, stop } = fakeGitHub();
const passed = [{ status: "completed", conclusion: "success" }];
const failed = [{ status: "completed", conclusion: "failure" }];
const pull = (n: number, title: string, more: object = {}) =>
  github.pulls.set(`example/trail#${n}`, { title, ...more });
pull(12, "Night colors for the trail map", {
  runs: passed,
  reviews: [{ user: { id: 1 }, state: "APPROVED" }],
});
pull(13, "Keep the legend off the trail on small phones, in both directions", {
  runs: failed,
  reviews: [{ user: { id: 1 }, state: "CHANGES_REQUESTED" }],
});
pull(15, "Try another font", { draft: true });
github.issues.set("example/trail#21", { title: "The legend covers the trail" });
const at = (kind: string, n: number) => `https://github.com/example/trail/${kind}/${n}`;

const desk = await startDesk({
  approvals: "plain",
  env: { DESK_GITHUB_TOKEN: TOKEN, DESK_REPO_TAGS: "example/trail=TRAIL" },
  githubApi: github.api,
});
try {
  const { store, references, work } = desk.app;
  store.setPresence({ state: "idle" });
  const say = (text: string, thread: string | null = null) =>
    store.sendFromPerson({
      person: PERSON,
      thread,
      text,
      files: [],
      sendKey: crypto.randomUUID(),
    }).thread;
  const ask = (text: string, more: object = {}) => ({
    kind: "ask",
    text,
    why: "The page cannot go out without it.",
    options: [{ label: "Yes" }, { label: "No" }],
    ...more,
  });
  const request = async (thread: string, ...lines: string[]) => {
    const { messages } = store.messages(thread);
    const reply = await desk.asBot(`/api/bot/threads/${thread}/approvals`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        answers: messages.findLast(({ author }) => author === "person")?.id,
        why: "The map is checked on three phones.",
        actions: lines.map((line) => ({ line, kind: "deploy.site", target: "production" })),
      }),
    });
    if (!reply.ok) throw new Error(await reply.text());
  };

  const quiet = say("What is the weather on Saturday?");
  await desk.post(quiet, { text: "Dry until the evening, then light rain." });
  const flight = say("Which font for the map?");
  await desk.post(flight, { text: `I am trying one in ${at("pull", 15)}.` });
  store.startWork(flight, { ref: "font", label: "Builder: another font" });
  const one = say(
    "Book the hut for the second weekend, and the train there and back for all of us",
  );
  await desk.post(one, { text: "One thing first.", cards: [ask("May 16, or May 9?")] });
  const busy = say("Get the trail page ready");
  await desk.post(busy, {
    text: "Two questions, and then it can go out.",
    cards: [
      ask("Show the huts on the map as well, with their phone numbers?"),
      ask("Keep the old address?"),
    ],
  });
  say(`What about ${at("pull", 12)} and ${at("pull", 13)}? And ${at("issues", 21)}`, busy);
  store.startWork(busy, { ref: "map", label: "Builder: the legend on small phones" });
  work.event({ ref: "map", step: "Edit map.ts" });
  store.startWork(busy, { ref: "review", label: "Reviewer: night colors" });
  work.event({ ref: "review", state: "waiting" });
  await request(busy, "Deploy the site to production", "Tell the newsletter");
  await references.look();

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
        await page.getByRole("button", { name: /^Open items: / }).waitFor();
        await page.waitForTimeout(400);
      };
      await page.goto(`${desk.url}/chat`);
      await page.getByRole("img", { name: /need/ }).first().waitFor();
      await shot("list");
      await open(flight);
      await shot("control-quiet");
      await open(busy);
      await shot("control-strong");
      await page.getByRole("button", { name: /^Open items: / }).click();
      await page.waitForTimeout(300);
      await shot("drawer");
      await page.getByRole("button", { name: /^Question: Show the huts/ }).click();
      await page.locator("div[id^=c-].outline-ink").waitFor();
      await shot("landed");
      await open(quiet);
      if (viewport === PHONE) {
        await page.getByRole("button", { name: /^Open items: / }).click();
      }
      await page.getByText("Nothing is open in this chat.").waitFor();
      await shot("drawer-empty");
      await page.context().close();
    }
  }
} finally {
  await desk.close();
  stop();
}
