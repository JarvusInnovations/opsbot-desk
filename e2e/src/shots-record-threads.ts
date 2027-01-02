import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright";
import type { Message } from "../../server/src/api.ts";
import { DESKTOP, PERSON, PHONE, startDesk } from "./desk.ts";

/*
 * Pictures of tasks with a thread and without, of a thread that is about to be started from one, and
 * of the tasks of a thread, at both widths, light and dark.
 *   bun src/shots-record-threads.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-record-threads.ts <directory>");
mkdirSync(into, { recursive: true });

const desk = await startDesk();
try {
  const { store } = desk.app;
  const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const say = (text: string, record?: { sheet: string; id: string }) =>
    store.sendFromPerson({
      person: PERSON,
      thread: null,
      text,
      files: [],
      sendKey: crypto.randomUUID(),
      record,
    });
  const shoot = async (
    name: string,
    path: string,
    act: (page: Page, isPhone: boolean) => Promise<unknown>,
  ) => {
    for (const [size, viewport] of [
      ["390", PHONE],
      ["1440", DESKTOP],
    ] as const) {
      for (const dark of [false, true]) {
        const page = await desk.page({ viewport, dark });
        await page.goto(desk.url + path);
        await act(page, viewport === PHONE);
        await page.waitForTimeout(300);
        await page.screenshot({
          path: join(into, `${name}-${size}-${dark ? "dark" : "light"}.png`),
        });
        await page.context().close();
      }
    }
  };
  const permit = say("The permit for the trail ends in May, can you keep an eye on it?");
  store.nameThread(permit.thread, "bot", { title: "Trail permit", icon: "🥾" });
  const from = (await desk.post(permit.thread, {
    text: "Yes. I made two tasks for you: tasks:renew-the-permit first, and then tasks:boots.",
  })) as Message;
  const club = say("The club and its yearly fee, and who keeps the list of the members");
  const url = "https://example.com/tasks/pay";
  const TASKS = [
    {
      id: "renew-the-permit",
      title: "Renew the permit at the town office before the season begins",
      due: day(4),
      thread: permit.thread,
      message: from.id,
    },
    { id: "call-the-hut", title: "Call the hut about the small room", due: day(9) },
    { id: "pay-the-club", title: "Pay the club", rank: 1, url },
    { id: "members", title: "Look through the members", rank: 2, url, thread: club.thread },
    { id: "boots", title: "Bring the boots to be mended", rank: 3, thread: permit.thread },
  ];
  store.syncRecords("tasks", TASKS);
  store.setPresence({ state: "idle" });
  const ready = (page: Page) =>
    page.getByRole("button", { name: "Done: Pay the club" }).last().waitFor();
  await shoot("rows", "/chat/list", ready);
  await shoot("view", "/chat/needs-you", ready);
  await shoot("menu", "/chat/list", async (page, isPhone) => {
    await ready(page);
    if (isPhone) await page.getByRole("button", { name: "More for Pay the club" }).click();
  });
  await shoot("start", "/chat/start?record=tasks%3Acall-the-hut", (page) =>
    page.getByRole("textbox", { name: "First message" }).waitFor(),
  );
  await shoot("in-thread", `/chat/${permit.thread}`, async (page) => {
    await page.getByText("Needs you").last().waitFor();
    const drawer = page.getByRole("button", { name: /^Open items/ });
    if ((await drawer.getAttribute("aria-expanded")) !== "true") await drawer.click();
    await page.getByRole("list", { name: "Belongs to this thread" }).waitFor();
  });
  await shoot("words", `/chat/${permit.thread}`, (page) =>
    page.getByText("· Needs you").first().waitFor(),
  );
  const begun = say("About: Call the hut about the small room. Ask for two nights.", {
    sheet: "tasks",
    id: "call-the-hut",
  });
  await shoot("started", `/chat/${begun.thread}`, (page) =>
    page.getByText("· Needs you").first().waitFor(),
  );
} finally {
  await desk.close();
}
