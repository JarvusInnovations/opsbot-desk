// What templates/hooks/desk-work-hook runs in the background: reads one event of a Claude Code hook
// on stdin and tells the Desk about it. A tool call inside a subagent is a step of its work, and a
// subagent that stops has finished. The Desk drops what is about a subagent nobody put on a thread.
//
// What leaves this process is a tool's name and a short target, and nothing else of the event:
// never what a tool gave back, what is written to a file, or the environment. The target is made
// from the few fields named in TARGETS. Any other tool is sent by its name alone.
//
// Two settings in the environment, each a list of tool names with commas, where * stands for
// anything: DESK_WORK_SILENT adds to the tools nothing is sent for, and DESK_WORK_NAME_ONLY names
// those whose target is left out.
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { endWork, readSettings, reportWork } from "./desk-lib.mjs";

const TIMEOUT_MS = 2000;
/** The longest line the Desk takes. */
const LINE = 120;
const COMMAND = 60;
const PATH = 70;
const MASK = "***";

/** The harness's own bookkeeping, which is no work the person would know. */
const SILENT = [
  "SubagentHandback",
  "SendMessage",
  "ToolSearch",
  "TodoWrite",
  "TaskCreate",
  "TaskUpdate",
  "TaskGet",
  "TaskList",
];

const HIDDEN = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/gu;

/** One line as the Desk takes it: nothing hidden, and single spaces. */
const plain = (text) =>
  text
    .replaceAll(/\s+/g, " ")
    .replaceAll(HIDDEN, "")
    .replaceAll(/\p{Zs}+/gu, " ")
    .trim();

function cut(text, most) {
  const letters = [...text];
  return letters.length > most
    ? `${letters
        .slice(0, most - 1)
        .join("")
        .trimEnd()}…`
    : text;
}

/** The value after a name: its quoted parts and its bare ones, up to the next space. */
const VALUE = String.raw`(?:"(?:\\.|[^"\\])*(?:"|$)|'[^']*(?:'|$)|\\.|[^\s"'\\])+`;
const SECRET_WORD = "token|password|passwd|passphrase|secret|credentials?|api-?key|auth|key|pwd";
const MASKS = [
  // What is piped into something, or written to a file.
  [/\b((?:echo|printf)\s+).*(?=[|>])/, `$1${MASK} `],
  [/(<<<\s*).*$/, `$1${MASK}`],
  // NAME=$(…) can hold anything up to its end, so nothing after it is shown.
  [/([\w.-]+=)["']?(?:\$\(|`|<\().*$/, `$1${MASK}`],
  [new RegExp(`([\\w.\\]-]+=)${VALUE}`, "g"), `$1${MASK}`],
  // --token abc, --api-key "abc", and what curl calls a user and a header.
  [new RegExp(`(--?(?:[\\w-]*-)?(?:${SECRET_WORD})\\s+)${VALUE}`, "gi"), `$1${MASK}`],
  [new RegExp(`(\\s(?:-u|-H|--user|--header)\\s*)${VALUE}`, "g"), `$1${MASK}`],
  [new RegExp(`\\b((?:sshpass|mysql\\w*|mariadb)\\b.*?\\s-p\\s*)${VALUE}`, "g"), `$1${MASK}`],
  // "password: abc", "Authorization: Bearer abc"
  [new RegExp(`\\b((?:${SECRET_WORD}|authorization)["']?\\s*:\\s*).*$`, "i"), `$1${MASK}`],
  [/\b(bearer|basic)\s+\S+/gi, `$1 ${MASK}`],
  // https://user:password@host
  [/(:\/\/)[^\s/@]+@/g, `$1${MASK}@`],
  // By their known beginnings.
  [
    /\b(?:gh[a-z]_|github_pat_|glpat-|npm_|sk-|pk_|rk_|xox[a-z]-|xapp-|AKIA|ASIA|AIza|ya29\.|eyJ)[\w./+=-]{6,}/g,
    MASK,
  ],
];
/** A long run with letters and digits in it: a key, a hash or an id. None is worth showing. */
const RUN = /[A-Za-z0-9_+=~-]{20,}/g;
const looksMade = (run) => /\d/.test(run) && /[A-Za-z]/.test(run);

/** Takes out whatever may be a secret. It would rather hide too much. */
export function masked(text) {
  let shown = text;
  for (const [what, by] of MASKS) shown = shown.replace(what, by);
  return shown.replaceAll(RUN, (run) => (looksMade(run) ? MASK : run));
}

/** A file inside the working directory by its path from there, and any other by its name. */
export function shortPath(path, cwd) {
  const inside = cwd && isAbsolute(path) ? relative(cwd, path) : path;
  const own = inside && !isAbsolute(inside) && inside.split(sep)[0] !== "..";
  const letters = [...masked(plain(own ? inside : basename(path)))];
  // Its end says which file it is.
  return letters.length > PATH ? `…${letters.slice(1 - PATH).join("")}` : letters.join("");
}

/** The beginning of a command's first line. What follows may be a file's whole content. */
export function shortCommand(command, cwd) {
  const [first = ""] = command.trim().split(/[\r\n]/);
  let line = plain(first).replace(/^cd (?:"[^"]*"|'[^']*'|[^\s;&|]+) ?(?:&&|;) ?/, "");
  for (const [place, by] of [
    [cwd, ""],
    [homedir(), "~/"],
  ]) {
    if (place && place !== "/") line = line.replaceAll(`${place.replace(/\/$/, "")}/`, by);
  }
  // Masked before it is cut: half of a secret no longer looks like one.
  return cut(masked(line), COMMAND);
}

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

const words = (text) => cut(masked(plain(text.split(/[\r\n]/)[0])), COMMAND);

/** By tool: the one field its target is made from, and how. */
const TARGETS = {
  Read: ["file_path", shortPath],
  Write: ["file_path", shortPath],
  Edit: ["file_path", shortPath],
  Bash: ["command", shortCommand],
  PowerShell: ["command", shortCommand],
  Glob: ["pattern", words],
  Grep: ["pattern", words],
  WebFetch: ["url", hostOf],
  WebSearch: ["query", words],
  Agent: ["description", words],
};

const listed = (name, patterns) =>
  patterns.some((pattern) =>
    new RegExp(
      `^${pattern
        .split("*")
        .map((part) => part.replaceAll(/[.+?^${}()|[\]\\]/g, String.raw`\$&`))
        .join(".*")}$`,
    ).test(name),
  );
const names = (text = "") =>
  text
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);

/** The step a tool call is, or null when nothing is to be said of it. */
export function stepOf({ tool_name: tool, tool_input: input, cwd }, env = process.env) {
  if (typeof tool !== "string" || !plain(tool)) return null;
  if (listed(tool, [...SILENT, ...names(env.DESK_WORK_SILENT)])) return null;
  const [field, shorten] = Object.hasOwn(TARGETS, tool) ? TARGETS[tool] : [];
  const value = field && input?.[field];
  const target =
    typeof value === "string" && !listed(tool, names(env.DESK_WORK_NAME_ONLY))
      ? shorten(value, typeof cwd === "string" ? cwd : "")
      : "";
  return cut(plain(`${plain(tool)} ${target}`), LINE);
}

/** Tells the Desk of one event, when it is one about a subagent. */
export async function report(event, settings) {
  const ref = event.agent_id;
  if (typeof ref !== "string" || !ref) return;
  if (event.hook_event_name === "SubagentStop") {
    // Without an outcome it changes nothing that the bot has ended itself.
    await endWork(settings, { ref, state: "finished" }, TIMEOUT_MS);
  } else if (event.hook_event_name === "PreToolUse") {
    const step = stepOf(event);
    if (step) await reportWork(settings, { ref, step }, TIMEOUT_MS);
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const event = JSON.parse(readFileSync(0, "utf8"));
    const root = process.env.OPSBOT_ROOT || process.env.CLAUDE_PROJECT_DIR || event.cwd;
    await report(event, readSettings(root));
  } catch (error) {
    // Nobody reads this but someone who runs it by hand. A subagent on no thread ends up here too.
    console.error(String(error?.message).split("\n")[0]);
  }
}
