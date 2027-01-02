import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { calendarOf, dayOfMeetings } from "./calendar.ts";
import { DESKTOP, PHONE, startDesk } from "./desk.ts";
import { botRepo, saveDay } from "./pads.ts";

/*
 * Pictures of the notes of meetings: the rows on the front page with and without notes, one with the
 * focus, an event's pad with annotations and blank, and one that was cancelled, at both widths, light
 * and dark.
 *   bun src/shots-event-pads.ts <directory>
 */

const into = process.argv[2];
if (!into) throw new Error("usage: bun src/shots-event-pads.ts <directory>");
mkdirSync(into, { recursive: true });

const DAY = "2027-03-10";
let at = Date.parse(`${DAY}T09:20:00-05:00`);
const repo = botRepo();
const events = dayOfMeetings(DAY, "-05:00");
const calendar = calendarOf([
  ...events,
  {
    ...events[0],
    id: "review",
    summary: "Review of the map",
    start: { dateTime: `${DAY}T15:30:00-05:00` },
    end: { dateTime: `${DAY}T16:00:00-05:00` },
  },
]);
const desk = await startDesk({
  now: () => new Date(at),
  google: calendar.google,
  repo: repo.dir,
  env: { ...calendar.env, DESK_BOT_NAME: "Robin", DESK_TIME_ZONE: "America/New_York" },
});

async function note(id: string, body: string) {
  const day = desk.app.calendar.opened(DAY, await desk.app.pads.ofEvents());
  const event = day.on ? day.events.find((one) => one.id === id) : undefined;
  const key = event?.pad?.key;
  if (!event || !key) throw new Error("There is no such event.");
  const device = "another-device-000";
  const name = { key, kind: "event", of: key.slice(6) } as const;
  desk.app.pads.lock(name, device, "Safari on iPhone", true);
  const { calendar: of, start, title } = event;
  await desk.app.pads.save(
    name,
    { name: "Sam", email: "sam@example.com" },
    { body, base: null, device, event: { calendar: of, event: id, start, title } },
  );
  desk.app.pads.locks.release(key, device);
}
const annotate = (event: string, set: { label: string; value: string }[]) =>
  desk.app.pads.annotate({ event }, { set, unset: [] });

try {
  await desk.app.calendar.look();
  await saveDay(desk, DAY, "- Hut trip in May\n  - [ ] Ask the warden about the stove");
  await note(
    "committee",
    `- The sign at the lower gate
  - [ ] Ask who has the paint
  - [x] Measure the post
- The ridge path is closed until April, see https://example.com/trails/ridge
- Next one in May ^bot`,
  );
  await note("review", "- North is up");
  await annotate("committee", [{ label: "room", value: "3B" }]);
  await annotate("call", [
    { label: "room", value: "3B, by the stairs" },
    { label: "agenda", value: "https://example.com/agenda/2027-03-10-ridge-path" },
    { label: "bring", value: "The old map" },
  ]);
  await annotate("hold", [{ label: "room", value: "Library" }]);
  calendar.account.calendars.set(
    "primary",
    (calendar.account.calendars.get("primary") ?? []).map((one) =>
      one.id === "review" ? { id: "review", status: "cancelled" } : one,
    ),
  );
  at += 31 * 60_000;
  await desk.app.calendar.look();
  await desk.app.pads.follow([]);

  for (const [size, viewport] of [
    ["390", PHONE],
    ["1440", DESKTOP],
  ] as const) {
    for (const dark of [false, true]) {
      const page = await desk.page({ viewport, dark });
      await page.clock.install({ time: new Date(at) });
      const shot = async (name: string) => {
        await page.clock.runFor(300);
        await page.waitForTimeout(250);
        await page.screenshot({
          path: join(into, `${name}-${size}-${dark ? "dark" : "light"}.png`),
        });
      };
      await page.goto(`${desk.url}/chat`);
      const meetings = page.getByRole("region", { name: "Meetings" });
      await meetings.getByText("5 lines of notes").waitFor();
      await shot("front");
      await page.getByRole("link", { name: "Open todos" }).focus();
      await page.keyboard.press("Tab");
      await shot("front-focus");
      await meetings.getByRole("link", { name: /Trail committee/ }).click();
      await page
        .getByText("Measure the post")
        .or(page.getByRole("textbox").nth(2))
        .first()
        .waitFor();
      await shot("event");
      await page.goto(`${desk.url}/chat/event/work--call?day=${DAY}`);
      await page.getByText("The old map").waitFor();
      await shot("event-annotated");
      const line = page.getByRole("textbox", { name: /^Line 1,/ });
      await line.click();
      await page.keyboard.type("Who closes the gate?");
      await page.getByRole("button", { name: "Save now" }).waitFor();
      await shot("event-typing");
      await page.getByRole("button", { name: "Discard" }).click();
      await page.goto(`${desk.url}/chat/event/work--review?day=${DAY}`);
      await page.getByText("Cancelled", { exact: true }).waitFor();
      await shot("event-cancelled");
      await page.context().close();
    }
  }
} finally {
  await desk.close();
  calendar.remove();
  repo.remove();
}
