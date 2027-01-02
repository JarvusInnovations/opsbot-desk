// What templates/hooks/desk-work-hook runs in the background: reads one event of a Claude Code hook
// on stdin and tells the Desk what it says of a subagent, with the time it happened at. The Desk works
// out how the worker stands, and drops what is about a subagent nobody put on a thread.
//
//   PreToolUse in a subagent       a step
//   SubagentStart                  it runs: for the first time, woken by its own work, or resumed
//   SubagentStop                   it stopped. With work of its own under way it waits for that
//   PostToolUse SubagentHandback   its final report
//   PostToolUse SendMessage        it was sent more to do
//   PostToolUse TaskStop           it was stopped
//   StopFailure in a subagent      it died of an API error
//   Stop, SessionEnd               what the session still has, or that it is over
//
// Beside that, by itself: the pull requests and issues at GitHub that a subagent's report names, and the
// branch it works on, when the event is in a worktree of its own. scripts/found.mjs says how.
//
// What leaves this process is a tool's name and a short target, the description of what a subagent
// waits for, the kind of an API error, the harness's ids, the plain addresses of those pull requests and
// issues, and the name of that branch and its repository. Nothing else of the event does: never
// the rest of a report,
// what a tool gave back, what is written to a file, or the environment. The target is made from the few
// fields named in TARGETS. Any other tool is sent by its name alone.
//
// Two settings in the environment, each a list of tool names with commas, where * stands for
// anything: DESK_WORK_SILENT adds to the tools nothing is sent for, and DESK_WORK_NAME_ONLY names
// those whose target is left out.
import { readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { hookProblemFile, readSettings, reportSession, reportWork } from "./desk-lib.mjs";
import { addressesIn, branchOf } from "./found.mjs";
import { KNOWN_SECRETS } from "./secrets.mjs";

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
  [KNOWN_SECRETS, MASK],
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

/** What a subagent can start and wait for, by the tool that does, for DESK_WORK_NAME_ONLY. */
const STARTED_BY = { shell: "Bash", monitor: "Monitor", subagent: "Agent" };
/** The most ids the Desk takes at once. */
const IDS = 500;
/** How long a transcript may take to have what the subagent did last, and how often it is looked at. */
const SETTLE_MS = 3000;
const LOOK_MS = 500;
/** What is said of the whole session waits for what was said of one subagent before it. */
const SESSION_MS = SETTLE_MS + 3000;

const isText = (value) => typeof value === "string" && value !== "";
const tasksOf = ({ background_tasks: tasks }) =>
  Array.isArray(tasks) ? tasks.filter((task) => isText(task?.id) && /^[\w-]+$/.test(task.id)) : [];

/** Whether a tool's result in a line of a transcript is of the call that started a task. */
function startedIn(line, id) {
  let entry;
  try {
    entry = JSON.parse(line);
  } catch {
    // Its last line can be half written.
    return false;
  }
  const { toolUseResult: result, message } = entry ?? {};
  if (
    ["backgroundTaskId", "taskId", "agentId", "resumedAgentId"].some((key) => result?.[key] === id)
  ) {
    return true;
  }
  // Without a terminal the line has only what the subagent read: "… in background with ID: b1".
  const told = new RegExp(String.raw`\b(?:ID: |agentId: |task )${id}\b`);
  return (
    Array.isArray(message?.content) &&
    message.content.some(
      (part) => part?.type === "tool_result" && told.test(JSON.stringify(part.content)),
    )
  );
}

/** Whether a transcript, as it is on the disk, has the start of a task in it. */
function hasStarted(transcript, id) {
  for (let at = transcript.indexOf(id); at !== -1;) {
    const from = transcript.lastIndexOf(10, at) + 1;
    const end = transcript.indexOf(10, at);
    const to = end === -1 ? transcript.length : end;
    if (startedIn(transcript.toString("utf8", from, to), id)) return true;
    at = transcript.indexOf(id, to);
  }
  return false;
}

/**
 * What a subagent that stopped started itself and is still under way. The event lists that of the whole
 * session and says of none whose it is. The subagent's own transcript does: it has the id in the result
 * of the tool that started it.
 */
async function ownTasks(event, env) {
  const others = tasksOf(event).filter(
    ({ id, type }) =>
      id !== event.agent_id &&
      // Without a terminal, a subagent does not wait for those it started in the background.
      !(type === "subagent" && env.CLAUDE_CODE_ENTRYPOINT?.startsWith("sdk")),
  );
  if (!others.length || !isText(event.agent_transcript_path)) return [];
  const own = () => {
    const transcript = readFileSync(event.agent_transcript_path);
    return others.filter(({ id }) => hasStarted(transcript, id));
  };
  let found = own();
  // The transcript is written a moment late. What others started is never in it.
  for (let waited = 0; !found.length && waited < SETTLE_MS; waited += LOOK_MS) {
    await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
    found = own();
  }
  return found;
}

/** What it waits for, in words: the first by its description, and how many more there are. */
function waitWords([first, ...more], env) {
  const quiet = listed(STARTED_BY[first.type] ?? "", names(env.DESK_WORK_NAME_ONLY));
  const said = !quiet && isText(first.description) ? words(first.description) : "";
  const named = said || (isText(first.type) && plain(first.type)) || "what it started";
  return cut(plain(`${named}${more.length ? ` and ${more.length} more` : ""}`), LINE);
}

/** What one event says of a subagent, for the Desk. Null when it says nothing. */
export async function seenIn(event, env = process.env) {
  const { hook_event_name: name, agent_id: ref, tool_name: tool } = event;
  const given =
    event.tool_response && typeof event.tool_response === "object" ? event.tool_response : {};
  if (name === "PostToolUse") {
    if (tool === "SendMessage") {
      const to =
        given.resumedAgentId ?? (given.queuedForAgent === true ? given.pin?.id : undefined);
      return isText(to) ? { ref: to, seen: "more" } : null;
    }
    if (tool === "TaskStop") {
      const stopped = given.task_type === "local_bash" ? undefined : given.task_id;
      return isText(stopped) ? { ref: stopped, seen: "stopped" } : null;
    }
    return tool === "SubagentHandback" && isText(ref) && given.success === true
      ? { ref, seen: "reported" }
      : null;
  }
  if (!isText(ref)) return null;
  switch (name) {
    case "PreToolUse": {
      const step = stepOf(event, env);
      return step && { ref, step };
    }
    case "SubagentStart":
      return { ref, seen: "started" };
    case "SubagentStop": {
      const own = await ownTasks(event, env);
      return own.length
        ? {
            ref,
            seen: "paused",
            on: waitWords(own, env),
            waits: own.slice(0, IDS).map(({ id }) => id),
          }
        : { ref, seen: "ended" };
    }
    case "StopFailure": {
      const kind =
        isText(event.error) && /^[a-z_]{1,40}$/.test(event.error) ? event.error : "unknown";
      return { ref, seen: "stopped", why: `an API error (${kind.replaceAll("_", " ")})` };
    }
    default:
      return null;
  }
}

/** What a subagent says in an event: its report, its last words, or a message to who started it. */
function saidIn({ hook_event_name: name, tool_name: tool, tool_input: input, ...event }) {
  if (name === "SubagentStop") return event.last_assistant_message;
  const given = event.tool_response;
  if (name !== "PostToolUse" || given?.success !== true) return "";
  if (tool === "SubagentHandback") return input?.message;
  // What it tells another subagent is that one's work, and no report.
  const isToAnother = given.resumedAgentId ?? given.queuedForAgent;
  return tool === "SendMessage" && !isToAnother ? input?.message : "";
}

const WRITES = ["Write", "Edit", "NotebookEdit"];

/** What one event has of a subagent's pull requests: those it names, and the branch it works on. */
export function foundIn(event, env = process.env) {
  const { agent_id: ref, tool_name: tool, tool_input: input, cwd } = event;
  if (!isText(ref)) return null;
  const references = addressesIn(saidIn(event));
  const file = input?.file_path ?? input?.notebook_path;
  const isTold = !listed(tool ?? "", names(env.DESK_WORK_NAME_ONLY));
  const written = WRITES.includes(tool) && isTold && isText(file) ? dirname(file) : undefined;
  const branch = branchOf([cwd, written], [env.CLAUDE_PROJECT_DIR, env.OPSBOT_ROOT]);
  return references.length || branch
    ? { ref, ...(references.length ? { references } : {}), ...branch }
    : null;
}

/** What one event says of the session itself: what it still has under way, or that it is over. */
export function sessionIn(event) {
  const { hook_event_name: name, session_id: session, agent_id: ref, reason } = event;
  if (!isText(session) || isText(ref)) return null;
  // After /clear and /resume the same process goes on.
  if (name === "SessionEnd") {
    return ["clear", "resume"].includes(reason) ? null : { session, alive: [], over: true };
  }
  if (name !== "Stop" || !Array.isArray(event.background_tasks)) return null;
  const alive = tasksOf(event).map(({ id }) => id);
  return alive.length > IDS ? null : { session, alive };
}

/** Tells the Desk of one event, when it says something of a subagent. */
export async function report(event, settings, at, env = process.env) {
  const session = sessionIn(event);
  if (session) {
    // At the end of the session there is no time left.
    if (!session.over) await new Promise((resolve) => setTimeout(resolve, SESSION_MS));
    return reportSession(settings, { ...session, at }, TIMEOUT_MS);
  }
  // Before the wait for a transcript: the worktree can be gone after it.
  const found = foundIn(event, env);
  const seen = await seenIn(event, env);
  // A tool nothing is said for says nothing of where it works either.
  if (!seen && event.hook_event_name === "PreToolUse") return;
  const of = isText(event.session_id) ? { session: event.session_id } : {};
  // A message to another subagent is about two of them.
  const isOne = seen && found && seen.ref === found.ref;
  for (const one of isOne ? [{ ...found, ...seen }] : [seen, found]) {
    if (one) await reportWork(settings, { ...one, ...of, at }, TIMEOUT_MS);
  }
}

/**
 * Leaves word of what went wrong for `status`: the last of it, and how many there were. Only beside the
 * files the loop has there already, so it never brings back a bot's directory that was removed.
 */
function leaveWord(settings, event, error) {
  const file = hookProblemFile(settings);
  let count = 0;
  try {
    ({ count } = JSON.parse(readFileSync(file, "utf8")));
  } catch {
    // The first one.
  }
  const partial = `${file}.${process.pid}.partial`;
  const word = {
    at: new Date().toISOString(),
    event: isText(event?.hook_event_name) ? event.hook_event_name : "unknown",
    problem: String(error?.message).split("\n")[0].slice(0, 300),
    count: (Number.isInteger(count) ? count : 0) + 1,
  };
  writeFileSync(partial, JSON.stringify(word), { mode: 0o600 });
  renameSync(partial, file);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // The hook took the time before it let go of the tool. Where its `date` cannot, this is the next best.
  const { DESK_WORK_AT: taken = "" } = process.env;
  const at = new Date(
    /^\d{13}$/.test(taken) ? Number(taken) : performance.timeOrigin,
  ).toISOString();
  let event;
  let settings;
  try {
    event = JSON.parse(readFileSync(0, "utf8"));
    settings = readSettings(process.env.OPSBOT_ROOT || process.env.CLAUDE_PROJECT_DIR || event.cwd);
    await report(event, settings, at);
  } catch (error) {
    // Nobody reads this but someone who runs it by hand.
    console.error(String(error?.message).split("\n")[0]);
    try {
      if (settings) leaveWord(settings, event, error);
    } catch {
      // There is nowhere left to say it.
    }
  }
}
