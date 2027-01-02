import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Notice, OpenedPad, PadSaved } from "../src/api.ts";
import { ME, TestDesk, tempDir, testConfig } from "./helpers.ts";

/*
 * A Desk with pads, against a repository that is made for each test. It stands in for the bot's: it has
 * a branch checked out, with a file in it.
 */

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

export function gitIn(repo: string) {
  return (...args: string[]) => {
    const { stdout, stderr, exitCode } = Bun.spawnSync([
      "git",
      "-C",
      repo,
      "-c",
      "user.name=Bot",
      "-c",
      "user.email=bot@example.com",
      ...args,
    ]);
    if (exitCode) throw new Error(stderr.toString());
    return stdout.toString().trimEnd();
  };
}

/** The bot's repository, with something of its own in it. */
export function botRepo() {
  const repo = join(tempDir(), "bot");
  Bun.spawnSync(["git", "init", "-q", "-b", "main", repo]);
  const git = gitIn(repo);
  writeFileSync(join(repo, "README.md"), "The bot\n");
  git("add", "README.md");
  git("commit", "-qm", "The bot's own");
  return { repo, git };
}

export interface Save {
  body: string;
  base?: string | null;
  device?: string;
  event?: object;
}

export async function padDesk(options: { now?: () => Date; env?: Record<string, string> } = {}) {
  const { repo, git } = botRepo();
  const desk = await TestDesk.start(
    testConfig({ DESK_PADS_REPO: repo, DESK_TIME_ZONE: "Europe/Zurich", ...options.env }),
    options.now,
  );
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
    repo,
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
