// Pushes the branch with the person's pads to origin, at the end of a cycle and run by
// cycle.d/end/90-desk-pads. The server commits there and never pushes. This touches no other branch,
// no checked-out file and no index. What became of the last push is kept beside the feed's cursors,
// so that a failure is said once and `status` can name it.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readSettings } from "./desk-lib.mjs";

const REMOTE = "origin";
/** A minute by default. The cycle waits for it. */
const PUSH_MS = Number(process.env.OPSBOT_DESK_PUSH_MS) || 60_000;

const noteFile = ({ cursorFile }) => join(dirname(cursorFile), "desk-pads-push.json");

/** `{pushed}`, the commit origin has, or `{failed}` with why, or both. */
function readNote(settings) {
  try {
    const note = JSON.parse(readFileSync(noteFile(settings), "utf8"));
    return note && typeof note === "object" ? note : {};
  } catch {
    return {};
  }
}

function writeNote(settings, note) {
  const file = noteFile(settings);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(`${file}.${process.pid}`, JSON.stringify(note), { mode: 0o600 });
  renameSync(`${file}.${process.pid}`, file);
}

function git({ repo }, args, timeout = 10_000) {
  return spawnSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    timeout,
    // Nobody is there to type a password.
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
}

/** The commit a ref is at. Empty: there is none. */
const commitOf = (pads, ref) =>
  git(pads, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).stdout?.trim() ?? "";

/** How the branch stands against origin: `{head, pushed, failed}`. Null: there is no such branch. */
export function padsPushed(settings) {
  const { pads } = settings;
  const head = pads && commitOf(pads, `refs/heads/${pads.branch}`);
  if (!head) return null;
  const note = readNote(settings);
  const pushed =
    note.pushed === head || commitOf(pads, `refs/remotes/${REMOTE}/${pads.branch}`) === head;
  return { head, pushed, failed: pushed ? "" : (note.failed ?? "") };
}

/** The line of git's output that says why, without the address it was pushed to. */
function reason({ error, stdout, stderr }) {
  if (error) return error.code === "ETIMEDOUT" ? "it took too long" : error.message;
  const lines = `${stdout}\n${stderr}`.split("\n").map((line) => line.trim());
  const refused = lines.find((line) => line.startsWith("!"));
  const word = refused && /\[[^\]]+\](?: \([^)]+\))?/.exec(refused)?.[0];
  const said = word ?? lines.find((line) => /^(?:fatal|error|ERROR):/.test(line));
  return (said ?? "git did not say why").replaceAll(/\S+:\/\/\S+/g, "the remote").slice(0, 200);
}

/** Pushes what is new. Returns what to say, once for each failure, or nothing. */
export function pushPads(settings) {
  const { pads } = settings;
  const now = padsPushed(settings);
  if (!now || now.pushed) return "";
  const before = readNote(settings);
  const ref = `refs/heads/${pads.branch}`;
  const done =
    git(pads, ["remote", "get-url", REMOTE]).status === 0
      ? git(pads, ["push", "--porcelain", REMOTE, `${now.head}:${ref}`], PUSH_MS)
      : { stdout: "", stderr: `fatal: the repository has no remote ${REMOTE}` };
  if (done.status === 0) {
    writeNote(settings, { pushed: now.head });
    return "";
  }
  const failed = reason(done);
  if (failed === before.failed) return "";
  writeNote(settings, { ...before, failed });
  return `The person's pads were not pushed: ${pads.branch} to ${REMOTE}, ${failed}. Each cycle's end tries again, and this is not said again while the reason is the same.`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const said = pushPads(readSettings());
    if (said) console.log(said);
  } catch (error) {
    console.error(`the pads were not pushed: ${error.message.split("\n")[0]}`);
  }
}
