import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DESKTOP, PERSON, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of the button to the latest message: where a link led far back, with a count, and the end
 * of the chat without it, at both widths, light and dark.
 *   bun src/shots-latest.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-latest.ts <directory>");
mkdirSync(into, { recursive: true });

const desk = await startDesk({ env: { DESK_BOT_NAME: "Robin" } });
try {
  const { store } = desk.app;
  const seed = async () => {
    const { thread, id } = store.sendFromPerson({
      person: PERSON,
      thread: null,
      text: "Plan the walk around the lake with me.",
      files: [],
      sendKey: crypto.randomUUID(),
    }).message;
    store.nameThread(thread, "bot", { title: "Around the lake", icon: "🥾" });
    const asked = await desk.post(thread, {
      answers: id,
      text: "One question first.",
      cards: [{ kind: "ask", text: "Which hut do we sleep in?", why: "Both have room in May." }],
    });
    for (let i = 1; i <= 60; i++)
      await desk.post(thread, {
        answers: id,
        text: `Stage ${i}. The path goes on along the shore, then up through the trees to the next hut. Water is at the bridge.`,
      });
    store.markRead(PERSON, thread, store.latestCursor());
    return { thread, asked: asked.id };
  };
  store.setPresence({ state: "idle" });
  for (const [size, viewport] of [
    ["390", PHONE],
    ["1440", DESKTOP],
  ] as const) {
    for (const dark of [false, true]) {
      const { thread, asked } = await seed();
      const page = await desk.page({ viewport, dark });
      const shoot = (name: string) =>
        page.screenshot({ path: join(into, `${name}-${size}-${dark ? "dark" : "light"}.png`) });
      await page.goto(`${desk.url}/chat/${thread}?m=${asked}`);
      const button = page.getByRole("button", { name: /^Jump to latest/ });
      await button.waitFor();
      await shoot("far-back");
      for (let i = 1; i <= 3; i++) await desk.post(thread, { text: `News ${i} from the hut.` });
      await page.getByRole("button", { name: /3 new messages/ }).waitFor();
      await shoot("count");
      for (let i = 4; i <= 12; i++) await desk.post(thread, { text: `News ${i} from the hut.` });
      await page.getByRole("button", { name: /12 new messages/ }).waitFor();
      await shoot("many");
      await button.click();
      await button.waitFor({ state: "detached" });
      await shoot("latest");
      await page.context().close();
    }
  }
} finally {
  await desk.close();
}
