import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PERSON, type RunningDesk } from "./desk.ts";

/** A repository that stands in for the bot's, with one commit in it. */
export function botRepo() {
  const dir = mkdtempSync(join(tmpdir(), "desk-pads-"));
  const git = (...args: string[]) => {
    const who = ["-c", "user.name=Bot", "-c", "user.email=bot@example.com"];
    const { stdout, stderr, exitCode } = Bun.spawnSync(["git", "-C", dir, ...who, ...args]);
    if (exitCode) throw new Error(stderr.toString());
    return stdout.toString().trimEnd();
  };
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "The bot's own");
  return { dir, git, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

const DEVICE = "another-device-000";

/** Saves a day as another device does, and gives the lock up. */
export async function saveDay(desk: RunningDesk, day: string, body: string) {
  const { pads } = desk.app;
  const name = { key: `day:${day}`, kind: "day", of: day } as const;
  pads.lock(name, DEVICE, "Safari on iPhone", true);
  const { version: base } = await pads.read(name);
  await pads.save(name, { name: "Sam", email: PERSON }, { body, base, device: DEVICE });
  pads.locks.release(name.key, DEVICE);
}

export async function dayBody(desk: RunningDesk, day: string): Promise<string> {
  return (await desk.app.pads.read({ key: `day:${day}`, kind: "day", of: day })).body;
}

/** Another device takes a day, as with Edit here. */
export const takeDay = (desk: RunningDesk, day: string) =>
  desk.app.pads.lock({ key: `day:${day}`, kind: "day", of: day }, DEVICE, "Safari on iPhone", true);

/** The bot adds lines to a day. Returns the device they wait for, if they do. */
export async function addLines(desk: RunningDesk, day: string, lines: string[], todo = false) {
  const reply = await desk.asBot(`/api/bot/pads/day:${day}/lines`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lines: lines.map((text) => ({ text, todo })) }),
  });
  if (!reply.ok) throw new Error(await reply.text());
  return ((await reply.json()) as { waits_for: string | null }).waits_for;
}
