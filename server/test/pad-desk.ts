import { test } from "bun:test";
import type { Notice, OpenedPad, PadSaved } from "../src/api.ts";
import { BotRepository, deskOn } from "./bot-repository.ts";
import { ME } from "./helpers.ts";

/*
 * A Desk with pads, against a repository that is made for each test. It stands in for the bot's: it has
 * a branch checked out, with a file in it.
 */

/**
 * Whether these run on a Desk that keeps pads in the bot's own checkout. `bun run test` runs the files of
 * pads once each way.
 */
export const IS_OLD = process.env.DESK_TEST_PADS === "checkout";
/** For what only the clone does. */
export const cloneTest = test.skipIf(IS_OLD);

export const LAPTOP = "laptop-0000000000";
export const PHONE = "phone-00000000000";
export const DAY = "day:2027-03-14";
export const BODY =
  "- Hut trip in May\n  - [ ] Ask the warden\n  - [x] Book the train\n- The ridge is closed";
export const MEETING = "event:work--evt7f3a--2027-03-15";
export const EVENT = {
  calendar: "work",
  event: "evt7f3a",
  start: "2027-03-15T09:00:00+01:00",
  title: "Trail committee",
};
export const CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

export interface Save {
  body: string;
  base?: string | null;
  device?: string;
  event?: object;
}

export async function padDesk(
  options: { now?: () => Date; env?: Record<string, string>; isOld?: boolean } = {},
) {
  const bot = new BotRepository();
  const isOld = options.isOld ?? IS_OLD;
  const env = { DESK_TIME_ZONE: "Europe/Zurich", ...options.env };
  const desk = await deskOn(bot, env, options.now, isOld);
  /** Where the server commits: its clone, or the bot's checkout. */
  const git = (...args: string[]) => bot.at(isOld ? bot.checkout : desk.clone, ...args);
  const url = (key: string) => `/api/pads/${encodeURIComponent(key)}`;
  const lock = (key = DAY, device = LAPTOP, take = false) =>
    desk.app.inject({
      method: "POST",
      url: `${url(key)}/lock`,
      headers: { ...ME, "x-desk": "1", "user-agent": CHROME },
      payload: { device, ...(take ? { take } : {}) },
    });
  const put = (key: string, { body, base = null, device = LAPTOP, event }: Save) =>
    desk.person("PUT", url(key), { body, base, device, ...(event ? { event } : {}) });
  return {
    desk,
    bot,
    git,
    lock,
    put,
    read: async (key = DAY, device = LAPTOP): Promise<OpenedPad> =>
      (await desk.person("GET", `${url(key)}?device=${device}`)).json(),
    release: (key = DAY, device = LAPTOP) => desk.person("DELETE", `${url(key)}/lock`, { device }),
    /** Takes the lock and saves what follows on what is there. */
    async write(key: string, body: string, event?: object): Promise<PadSaved> {
      await lock(key);
      const { pad } = (await desk.person("GET", url(key))).json() as OpenedPad;
      const reply = await put(key, { body, base: pad.version, ...(event ? { event } : {}) });
      if (reply.statusCode !== 200) throw new Error(reply.body);
      return reply.json();
    },
    /** What the feed says from a cursor on. */
    async notices(after: string): Promise<Notice[]> {
      return (await desk.person("GET", `/api/live?after=${after}`)).json().events;
    },
    cursor: async (): Promise<string> => (await desk.person("GET", "/api/live")).json().cursor,
    commits: () => git("log", "--format=%s", "desk/pads").split("\n"),
  };
}
