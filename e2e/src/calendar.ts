import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLIENT, type FakeEvent, fakeGoogle } from "../../server/test/fake-google.ts";

const SIGN_IN = "made-up-sign-in-0001";

/** A stand-in for Google with one calendar, and the settings of a Desk that reads it. */
export function calendarOf(events: FakeEvent[]) {
  const dir = mkdtempSync(join(tmpdir(), "desk-calendar-"));
  const { google, stop } = fakeGoogle();
  const account = google.account(SIGN_IN, { primary: events });
  const file = (name: string, words: string) => {
    writeFileSync(join(dir, name), words, { mode: 0o600 });
    return join(dir, name);
  };
  return {
    google,
    account,
    env: {
      DESK_GOOGLE_CLIENT_FILE: file("client", JSON.stringify(CLIENT)),
      DESK_GOOGLE_ACCOUNTS: `work=${file("work", SIGN_IN)};primary`,
    },
    remove() {
      void stop();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

const me = { self: true, responseStatus: "accepted" };
const other = { email: "kim@example.com", responseStatus: "accepted" };

/** An event at hours of a day, in a zone with this offset. */
export const event = (
  id: string,
  title: string,
  [from, to]: [string, string],
  more: object = {},
): FakeEvent => ({
  id,
  summary: title,
  status: "confirmed",
  start: { dateTime: from },
  end: { dateTime: to },
  ...more,
});

/** One of each that matters to what is a meeting, on a day in a zone with this offset. */
export function dayOfMeetings(day: string, offset: string): FakeEvent[] {
  const at = (from: string, to: string): [string, string] => [
    `${day}T${from}:00${offset}`,
    `${day}T${to}:00${offset}`,
  ];
  const after = new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10);
  return [
    event("committee", "Trail committee", at("10:00", "10:30"), { attendees: [me, other] }),
    event(
      "call",
      "Call about the ridge path and who closes the gate in the winter",
      at("14:00", "15:00"),
      {
        conferenceData: {
          entryPoints: [{ entryPointType: "video", uri: "https://meet.example.com/abc-defg-hij" }],
        },
      },
    ),
    event("hold", "Hold for the draft", at("11:00", "12:00")),
    event("focus", "Focus", at("08:00", "09:30"), {
      eventType: "focusTime",
      attendees: [me, other],
    }),
    event("no", "The one declined", at("16:00", "17:00"), {
      attendees: [{ self: true, responseStatus: "declined" }, other],
    }),
    { id: "marker", summary: "Recycling day", start: { date: day }, end: { date: after } },
  ];
}
