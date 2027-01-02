import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DESKTOP, PERSON, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of a note on a Done: the time in which one can be added, the field, the menu, the field that
 * comes first, and the row at rest, in the list, the full view and the drawer of a thread.
 *   bun src/shots-done-note.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-done-note.ts <directory>");
mkdirSync(into, { recursive: true });

const desk = await startDesk({ env: { DESK_BOT_NAME: "Robin" } });
try {
  const { store } = desk.app;
  const { thread } = store.sendFromPerson({
    person: PERSON,
    thread: null,
    text: "Hut trip in May",
    files: [],
    sendKey: crypto.randomUUID(),
  });
  const TASKS = [
    { id: "hut", title: "Call the hut about the small room", due: "2030-01-09" },
    { id: "club", title: "Pay the club", rank: 1, url: "https://example.com/tasks/club" },
    { id: "train", title: "Book the night train", rank: 2, thread },
  ];
  for (const [size, viewport] of [
    ["390", PHONE],
    ["1440", DESKTOP],
  ] as const) {
    for (const dark of [false, true]) {
      // Nothing of the round before is left.
      store.syncRecords("tasks", []);
      store.syncRecords("tasks", TASKS);
      const page = await desk.page({ viewport, dark });
      const shot = async (name: string) => {
        await page.waitForTimeout(200);
        await page.screenshot({
          path: join(into, `${name}-${size}-${dark ? "dark" : "light"}.png`),
        });
      };
      await page.goto(`${desk.url}/chat/needs-you`);
      const view = page.locator("section:not(main section)");
      const button = (name: string) => view.getByRole("button", { name, exact: true });
      await button("More for Pay the club").click();
      await shot("menu");
      await view.getByRole("menuitem", { name: /^Done with a note/ }).click();
      await view.getByRole("textbox").fill("In cash, to the treasurer");
      await shot("note-first");
      await button("Leave the note out: Pay the club").click();
      await button("Done: Call the hut about the small room").click();
      await shot("held");
      await button("Add a note: Call the hut about the small room").click();
      await view.getByRole("textbox").fill("They keep two beds until Friday");
      await shot("field");
      await page.keyboard.press("Enter");
      await view.getByText("Sent to Robin").waitFor({ timeout: 15_000 });
      await shot("rest");
      await page.goto(`${desk.url}/chat/list`);
      await page.getByText("“They keep two beds until Friday”").waitFor();
      await shot("home");
      await page.goto(`${desk.url}/chat/${thread}`);
      await page.getByRole("button", { name: /^Open items/ }).click();
      const list = page.getByRole("list", { name: "Belongs to this thread" });
      await list.getByRole("button", { name: /^Done: / }).click();
      await list.getByRole("button", { name: /^Add a note: / }).click();
      await list.getByRole("textbox").fill("Seats by the window");
      await shot("in-thread");
      await page.context().close();
    }
  }
} finally {
  await desk.close();
}
