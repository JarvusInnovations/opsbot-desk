import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Message } from "../../server/src/api.ts";
import { DESKTOP, PERSON, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of a step only the person can take, however it stands, and of its row in the drawer, at
 * both widths, light and dark.
 *   bun src/shots-your-step.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-your-step.ts <directory>");
mkdirSync(into, { recursive: true });

const TOKEN = {
  kind: "step",
  title: "Create a token that can read the trail repository",
  why: "The map is to show how its pull requests stand, and I have no way to read them.",
  waits: "The states on the map, and the page for the newsletter after it",
  how: [
    "Open [the token page](https://example.com/settings/tokens) and choose New token.",
    "Give it read access to example/trail and nothing else.",
    "Save it in a file on this host that only you can read, with the command below.",
  ],
  link: "https://example.com/settings/tokens/new",
  copy: [
    { label: "The name to give it", text: "trail-map" },
    {
      label: "The command that saves it",
      text: "install -m 600 /dev/stdin ~/.config/trail/reader",
    },
  ],
  returns: "The path of the file you saved it in",
  due: new Date(Date.now() + 4 * 24 * 3_600_000).toISOString().slice(0, 10),
};
const CALL = {
  kind: "step",
  title: "Call the hut and ask for the small room",
  why: "They take no mail, and the book opens on Monday.",
  how: ["Say that we are four.", "Ask whether the path is clear."],
  returns: "Anything they said",
  returns_optional: true,
};
const ahead = new Date();
ahead.setDate(ahead.getDate() + 3);
ahead.setHours(0, 0, 0, 0);
const two = (n: number) => String(n).padStart(2, "0");
const day = `${ahead.getFullYear()}-${two(ahead.getMonth() + 1)}-${two(ahead.getDate())}`;

const desk = await startDesk();
try {
  const { store } = desk.app;
  store.setPresence({ state: "idle" });
  const given = async (text: string, ...cards: object[]) => {
    const { thread } = store.sendFromPerson({
      person: PERSON,
      thread: null,
      text,
      files: [],
      sendKey: crypto.randomUUID(),
    });
    const message = (await desk.post(thread, {
      text: "One thing only you can do:",
      cards,
    })) as Message;
    const ids = message.cards.flatMap((card) => (card.kind === "step" ? [card.step.id] : []));
    return { thread, id: ids[0] ?? "" };
  };
  const done = { answer: "done", value: "~/.config/trail/reader" } as const;

  const open = await given("Show the states on the map", TOKEN);
  const said = await given("Show the states on the new map", TOKEN);
  store.answerStep(said.id, PERSON, { ...done, words: "It ends in May." });
  const checked = await given("Show the states on the old map", TOKEN);
  store.answerStep(checked.id, PERSON, done);
  store.checkStep(checked.id, true, "It reads example/trail, and nothing else.");
  const failed = await given("Show the states on the big map", TOKEN);
  store.answerStep(failed.id, PERSON, done);
  store.checkStep(failed.id, false, "There is a file at that path, and it is empty.");
  const later = await given("Book the hut", CALL);
  store.answerStep(later.id, PERSON, { answer: "later", day, until: ahead.toISOString() });
  const cant = await given("Book the other hut", CALL);
  store.answerStep(cant.id, PERSON, {
    answer: "cant",
    words: "The number is not theirs any more.",
  });
  const optional = await given("Book the third hut", CALL);
  const drawer = await given(
    "Get the trail page ready",
    { kind: "ask", text: "Show the huts on the map as well?", why: "It is the last thing open." },
    TOKEN,
    CALL,
  );

  for (const [size, viewport] of [
    ["390", PHONE],
    ["1440", DESKTOP],
  ] as const) {
    for (const dark of [false, true]) {
      const page = await desk.page({ viewport, dark });
      const shot = (name: string) =>
        page.screenshot({ path: join(into, `${name}-${size}-${dark ? "dark" : "light"}.png`) });
      const show = async (thread: string) => {
        await page.goto(`${desk.url}/chat/${thread}`);
        await page
          .getByRole("region", { name: /^Your step: / })
          .first()
          .waitFor();
        await page.waitForTimeout(400);
      };
      await show(optional.thread);
      await page.getByRole("button", { name: "Done", exact: true }).scrollIntoViewIfNeeded();
      await shot("open-optional");
      await show(open.thread);
      await page.getByRole("region", { name: /^Your step: / }).scrollIntoViewIfNeeded();
      await shot("open-end");
      await page
        .locator("li[id^=m-]")
        .nth(1)
        .evaluate((it) => it.scrollIntoView());
      await shot("open-start");
      await page.getByRole("button", { name: "Later", exact: true }).click();
      await page.getByLabel("Not before this day").scrollIntoViewIfNeeded();
      await shot("choosing-later");
      for (const [name, { thread }] of Object.entries({ said, checked, later, cant })) {
        await show(thread);
        await shot(name);
      }
      await show(failed.thread);
      await shot("failed-end");
      await page
        .locator("li[id^=m-]")
        .nth(1)
        .evaluate((it) => it.scrollIntoView());
      await shot("failed-start");
      await show(drawer.thread);
      await page.getByRole("button", { name: /^Open items: / }).click();
      await page.waitForTimeout(400);
      await shot("drawer");
      await page.goto(`${desk.url}/chat/list`);
      await page.getByRole("img", { name: /need/ }).first().waitFor();
      await shot("list");
      await page.context().close();
    }
  }
} finally {
  await desk.close();
}
