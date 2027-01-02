import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { calendarOf, dayOfMeetings } from "./calendar.ts";
import { DESKTOP, PHONE, type RunningDesk, startDesk } from "./desk.ts";
import { botRepo, saveDay, takeDay } from "./pads.ts";

/*
 * Pictures of the front page in its main states, at both widths, light and dark.
 *   bun src/shots-front-page.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-front-page.ts <directory>");
mkdirSync(into, { recursive: true });

const ZONE = "America/New_York";
const DAY = "2027-03-10";
const TIME = new Date(`${DAY}T09:20:00-05:00`);
const SIZES = [
  ["390", PHONE],
  ["1440", DESKTOP],
] as const;
const now = () => TIME;

type Shot = (name: string, more?: { full?: boolean }) => Promise<void>;
async function each(
  desk: RunningDesk,
  path: string,
  work: (page: Awaited<ReturnType<RunningDesk["page"]>>, shot: Shot) => Promise<void>,
) {
  for (const [size, viewport] of SIZES) {
    for (const dark of [false, true]) {
      const page = await desk.page({ viewport, dark, zone: ZONE });
      await page.clock.install({ time: TIME });
      await page.goto(desk.url + path);
      await page.getByRole("navigation", { name: "Screens" }).waitFor();
      await page.waitForTimeout(600);
      await work(page, async (name) => {
        await page.waitForTimeout(250);
        await page.screenshot({
          path: join(into as string, `${name}-${size}-${dark ? "dark" : "light"}.png`),
        });
      });
      await desk.closePages();
    }
  }
}
const toEnd = (page: Awaited<ReturnType<RunningDesk["page"]>>) =>
  page.evaluate(() => {
    for (const box of document.querySelectorAll("main .overflow-y-auto")) {
      box.scrollTop = box.scrollHeight;
    }
  });

const repo = botRepo();
const calendar = calendarOf(dayOfMeetings(DAY, "-05:00"));
const desk = await startDesk({
  approvals: "plain",
  now,
  google: calendar.google,
  env: {
    ...calendar.env,
    DESK_BOT_NAME: "Robin",
    DESK_PADS_REPO: repo.dir,
    DESK_TIME_ZONE: ZONE,
  },
});
try {
  const { store } = desk.app;
  await saveDay(
    desk,
    DAY,
    `- Hut trip in May
  - [ ] Ask the warden about the stove
  - [x] Book the train
- The ridge path is closed until April, see https://example.com/trails/ridge
- [ ] New chain for the bike`,
  );
  const nothing = async (name: string) =>
    each(desk, "/chat", async (page, shot) => {
      await page.getByText("Nothing needs you").waitFor();
      await shot(name);
    });
  await nothing("nothing-waiting");

  const chat = async (title: string, icon: string, cards: object[] = []) => {
    const posted = await desk.startThread({ title, text: "Here it is.", icon, cards });
    return posted;
  };
  await chat("The ridge path", "\u{1f97e}", [
    {
      kind: "ask",
      text: "Which weekend should I book the hut for?",
      why: "It opens its book on Monday, and May goes first.",
      blocks: "the train",
      if_silent: "I ask again on Friday.",
      options: [
        { label: "May 8 and 9", leads: "Everyone can come. The path may still have snow." },
        { label: "May 22 and 23", leads: "No snow. Kim is away." },
      ],
      recommended: 1,
    },
  ]);
  await chat("House", "\u{1f3e0}", [
    {
      kind: "step",
      title: "Call the town office about the permit",
      why: "They take no mail, and it runs out in May.",
      waits: "the sign at the trail",
      how: ["Ask for the trail desk", "Give them the number below"],
      copy: [{ label: "The number of the permit", text: "TR-2207" }],
      returns: "Who you spoke with",
      returns_optional: true,
    },
  ]);
  await chat("The map", "\u{1f5fa}\ufe0f", [
    {
      kind: "decisions",
      title: "How the map is drawn",
      why: "The next version is built on them.",
      items: [{ statement: "North is up" }, { statement: "Huts are red" }],
    },
    {
      kind: "owed",
      what: "Write up the minutes",
    },
    { kind: "owed", what: "Send the route", wakes_at: "2027-03-12 08:00" },
  ]);
  await desk.asBot("/api/bot/records/tasks", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      records: [
        { id: "chain", title: "Buy a new chain for the bike", due: "2027-03-12" },
        { id: "library", title: "Return the library books" },
        { id: "photos", title: "Send the photos of the hut to everyone who came along" },
        { id: "stove", title: "Clean the stove" },
      ],
    }),
  });
  await each(desk, "/chat", async (page, shot) => {
    await page.getByRole("button", { name: "May 8 and 9" }).waitFor();
    await shot("waiting-ask");
    await toEnd(page);
    await shot("waiting-ask-end");
    await page.getByRole("button", { name: "May 8 and 9" }).click();
    await page.getByRole("button", { name: "Undo" }).waitFor();
    await shot("held");
    await page.getByRole("button", { name: "Undo" }).click();
  });
  const first = store.needsYou().items[0]?.card;
  if (first?.kind === "ask") store.answerAsk(first.ask.id, "sam@example.com", { chosen: [1] });
  const second = store.needsYou().items[0]?.card;
  if (second?.kind === "decisions") {
    await each(desk, "/chat", async (page, shot) => {
      await page.getByRole("link", { name: "Open it" }).waitFor();
      await shot("waiting-decisions");
    });
    store.answerDecisions(second.decisions.id, "sam@example.com", { changed: [] });
  }
  await each(desk, "/chat", async (page, shot) => {
    await page.getByRole("button", { name: "Done", exact: true }).waitFor();
    await shot("waiting-step");
    await page.getByRole("button", { name: /done today/ }).click();
    await shot("done-today-open");
  });
  const { thread } = await chat("The site", "\u{1f310}");
  await desk.asBot(`/api/bot/threads/${thread}/approvals`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      why: "The new map is ready and was looked at.",
      waits: "the mail to the club",
      actions: [
        {
          line: "Deploy the map to trails.example.com",
          changes: "Everyone sees the new map at once.",
          show: { text: "deploy --site trails.example.com --version 1.4.0" },
        },
      ],
    }),
  });
  await each(desk, "/chat", async (page, shot) => {
    await page.getByRole("button", { name: "Approve" }).waitFor();
    await shot("waiting-approval");
  });
  await each(desk, "/chat?day=2027-03-11", async (page, shot) => {
    await page.getByRole("link", { name: /need you today/ }).waitFor();
    await shot("another-day");
  });
  takeDay(desk, DAY);
  await each(desk, "/chat", async (page, shot) => {
    await page.getByText("Editing on Safari on iPhone").waitFor();
    await toEnd(page);
    await shot("pad-locked");
  });
  desk.app.pads.locks.release(`day:${DAY}`, "another-device-000");
  for (const { card } of store.needsYou().items) {
    if (card.kind === "step") store.withdrawStep(card.step.id);
    if (card.kind === "approval") {
      await fetch(`${desk.url}/api/approvals/${card.request.id}/answer`, {
        method: "POST",
        headers: { "x-desk": "1", "content-type": "application/json" },
        body: JSON.stringify({ decisions: [{ action: "1", decision: "declined" }] }),
      });
    }
  }
  await each(desk, "/chat", async (page, shot) => {
    await page.getByRole("button", { name: "Done: Buy a new chain for the bike" }).waitFor();
    await shot("waiting-task");
    await page.getByRole("button", { name: "Done: Buy a new chain for the bike" }).click();
    await shot("task-held");
    await page.getByRole("button", { name: /^Undo/ }).click();
  });
  await each(desk, "/chat/list", async (_, shot) => shot("chat-list"));
} finally {
  await desk.close();
  calendar.remove();
}

const plain = await startDesk({
  now,
  env: { DESK_BOT_NAME: "Robin", DESK_PADS_REPO: repo.dir, DESK_TIME_ZONE: ZONE },
});
try {
  await each(plain, "/chat", async (_, shot) => shot("no-calendar"));
} finally {
  await plain.close();
  repo.remove();
}
const bare = await startDesk({ now, env: { DESK_BOT_NAME: "Robin", DESK_TIME_ZONE: ZONE } });
try {
  await bare.startThread({
    title: "House",
    text: "One thing:",
    cards: [{ kind: "step", title: "Water the plants", why: "It is dry." }],
  });
  await each(bare, "/chat", async (_, shot) => shot("path-alone"));
} finally {
  await bare.close();
}
