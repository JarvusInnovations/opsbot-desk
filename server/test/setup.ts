import { afterAll, afterEach } from "bun:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { runCleanups, tempDirs } from "./helpers.ts";

/*
 * For every test file. Hooks set in a shared module count only for the first file that loads it,
 * so they are set here, in the preload.
 */

/** In the environment of every process a test starts, and of what that one starts in turn. */
const MARK = `DESK_TEST_RUN=${process.pid}-${Date.now()}`;
process.env.DESK_TEST_RUN = MARK.slice(MARK.indexOf("=") + 1);

/** The command lines of processes this run started that are still there. Linux only. */
function leftRunning(): string[] {
  if (!existsSync("/proc/self/environ")) return [];
  return readdirSync("/proc")
    .filter((pid) => /^\d+$/.test(pid) && Number(pid) !== process.pid)
    .flatMap((pid) => {
      try {
        if (!readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").includes(MARK)) return [];
        return [readFileSync(`/proc/${pid}/cmdline`, "utf8").replaceAll("\0", " ").trim()];
      } catch {
        // Gone since, or another user's.
        return [];
      }
    });
}

afterEach(runCleanups);

afterAll(async () => {
  await runCleanups();
  let running = leftRunning();
  for (let i = 0; i < 40 && running.length; i++) {
    await Bun.sleep(50);
    running = leftRunning();
  }
  const dirs = tempDirs.filter((dir) => existsSync(dir));
  if (running.length || dirs.length) {
    throw new Error(`The tests left behind: ${[...running, ...dirs].join(", ")}`);
  }
});
