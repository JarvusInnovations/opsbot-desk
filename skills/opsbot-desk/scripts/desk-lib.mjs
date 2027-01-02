// What the Desk's loop-side scripts share: the settings, the server's address and credential, and
// one way to call it. Node 22, no dependencies. Nothing here opens the Desk's database.
import {
  lstatSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { request } from "node:http";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import { PLACES, id } from "./separate.mjs";

const TIMEOUT_MS = 20_000;
/** For what the page only shows. It must never hold up the loop. */
const QUICK_MS = 3000;

export class DeskError extends Error {
  /** `outcomeUnknown`: the request may have been carried out before the answer was lost. */
  constructor(code, message, { status = 0, outcomeUnknown = false, newest = "", held = [] } = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.outcomeUnknown = outcomeUnknown;
    /** With REPLACED: the message to answer now. */
    this.newest = newest;
    /** With HELD_BY_PERSON: which of a thread's title and icon the person set. */
    this.held = held;
  }
}

export const expandHome = (path) =>
  typeof path === "string" && path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;

/** How long something has been, as short as it goes: 35 min, 3 h, 2 d. */
export function ageWords(ms) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h` : `${Math.floor(hours / 24)} d`;
}

/** When something wakes, from a time with an offset, as its own clock shows it: Mon, Jan 5, 2026, 8:00 am. */
export function wakeWords(at) {
  const shown = new Date(`${at.slice(0, 19)}Z`).toLocaleString("en-US", {
    timeZone: "UTC",
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return shown.replaceAll("\u202f", " ").replace(/ ([AP]M)$/, (half) => half.toLowerCase());
}

export const botRoot = () => process.env.OPSBOT_ROOT || process.cwd();

const settingsFile = (root) => process.env.OPSBOT_CONFIG || join(root, "opsbot.json");

/** The bot's settings for the Desk, from `streams.desk` in opsbot.json, with the defaults filled in. */
export function readSettings(root = botRoot()) {
  const file = settingsFile(root);
  let config;
  try {
    config = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new DeskError("NO_SETTINGS", `cannot read ${file}: ${error.message.split("\n")[0]}`);
  }
  if (typeof config.name !== "string" || !config.name) {
    throw new DeskError("NO_SETTINGS", `${file} has no name`);
  }
  const desk = config.streams?.desk ?? {};
  const port = desk.port ?? 4380;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new DeskError("BAD_SETTINGS", "streams.desk.port must be a port number");
  }
  const text = (name, fallback) =>
    typeof desk[name] === "string" && desk[name] ? desk[name] : fallback;
  // Separate: the server runs as a user of its own. `install` prints how. `separate: true` says the
  // same, from before there was a choice. An `approvals` that is no word is from an older skill, and
  // is not read: it must neither turn approvals on nor stop the loop.
  const given = typeof desk.approvals === "string" ? desk.approvals : "";
  const chosen = given || (desk.separate === true ? "separate" : "");
  if (!["", "off", "plain", "separate"].includes(chosen)) {
    throw new DeskError("BAD_SETTINGS", "streams.desk.approvals must be off, plain or separate");
  }
  if (desk.separate === true && chosen !== "separate") {
    throw new DeskError(
      "BAD_SETTINGS",
      `streams.desk has separate: true and approvals: "${chosen}", which cannot both hold: take one out`,
    );
  }
  const separate = chosen === "separate";
  const dataDir = expandHome(text("data_dir", `~/.local/share/${config.name}/desk`));
  const wakeFileSetting = separate
    ? PLACES.wake
    : text("wake_file", `~/.cache/${config.name}/desk-wake.jsonl`);
  const wakeFile = expandHome(wakeFileSetting);
  const env = desk.env && typeof desk.env === "object" ? desk.env : {};
  return {
    bot: config.name,
    configured: config.streams?.desk !== undefined,
    port,
    /** Set apart, the server has no port. Its socket for the bot is where no setting can move it. */
    socket: separate ? PLACES.bot : "",
    person: text("person", ""),
    /** The names the person opens the Desk at. */
    hosts: [desk.host ?? []].flat().filter((host) => typeof host === "string" && host),
    checkout: expandHome(text("checkout", "")),
    separate,
    /** off, plain or separate. Empty when opsbot.json does not say. */
    approvals: chosen,
    dataDir,
    tokenFile: separate ? PLACES.token : join(dataDir, "bot-token"),
    wakeFileSetting,
    wakeFile,
    /** The bot's own, so never in a directory of the server's that it may only read. */
    cursorFile: separate
      ? expandHome(`~/.cache/${config.name}/desk-cursors.json`)
      : join(dirname(wakeFile), "desk-cursors.json"),
    backupDir: expandHome(text("backup_dir", "")),
    graceSeconds: Number.isInteger(desk.wake_grace_seconds) ? desk.wake_grace_seconds : 20,
    env,
    /**
     * The checkout that the server keeps the person's pads in, and that a cycle's end pushes. Null once a
     * remote is named, because the server then works in a clone of its own. It goes with the next release.
     */
    pads:
      !separate &&
      !env.DESK_RECORDS_REMOTE &&
      typeof env.DESK_PADS_REPO === "string" &&
      env.DESK_PADS_REPO
        ? { repo: expandHome(env.DESK_PADS_REPO), branch: env.DESK_PADS_BRANCH || "desk/pads" }
        : null,
    /** Which sheets of the bot's hold what the contracts of the Desk name. See references/contracts.md. */
    contracts: desk.contracts,
    displayName: typeof config.display_name === "string" ? config.display_name : "",
    wakeFiles: Array.isArray(config.wake?.files) ? config.wake.files : [],
  };
}

/**
 * Changes `streams.desk.env` in opsbot.json. A value of undefined takes a setting out. The rest of the
 * file keeps its values, its order and its indentation.
 */
export function writeEnv(root, changes) {
  const file = realpathSync(settingsFile(root));
  const text = readFileSync(file, "utf8");
  const config = JSON.parse(text);
  const desk = ((config.streams ??= {}).desk ??= {});
  desk.env = Object.fromEntries(
    Object.entries({ ...desk.env, ...changes }).filter(([, value]) => value !== undefined),
  );
  const indent = /^([ \t]+)"/m.exec(text)?.[1] ?? "  ";
  const partial = `${file}.${process.pid}.partial`;
  writeFileSync(partial, `${JSON.stringify(config, null, indent)}\n`, {
    mode: statSync(file).mode & 0o777,
  });
  renameSync(partial, file);
  return file;
}

function credential({ tokenFile: file }) {
  try {
    return readFileSync(file, "utf8").trim();
  } catch {
    throw new DeskError(
      "NO_CREDENTIAL",
      `cannot read ${file}, which the Desk server makes when it first starts`,
    );
  }
}

const uidOf = (user) => {
  if (/^\d+$/.test(user)) return Number(user);
  try {
    return Number(id("-u", "--", user) || "nobody");
  } catch {
    return Number.NaN;
  }
};

/**
 * The settings for a guard that another user than the bot runs: a socket by its path, trusted only
 * when it is that user's own. Nothing of the bot's is read. The process moves into the socket's
 * directory, so the one it looked at is the one it then talks to, whatever is renamed above it.
 */
export function guardedSettings(path, owner) {
  const refuse = (why) => new DeskError("WRONG_OWNER", `${path} is not trusted: ${why}`);
  const uid = uidOf(owner);
  if (!Number.isInteger(uid)) throw refuse(`there is no user ${owner} on this host`);
  if (!isAbsolute(path)) throw refuse("it is not a full path");
  const name = basename(path);
  let dir;
  let socket;
  try {
    process.chdir(realpathSync(dirname(path)));
    dir = statSync(".");
    socket = lstatSync(name);
  } catch (error) {
    throw new DeskError("NOT_RUNNING", `cannot look at ${path} (${error.code})`);
  }
  if (!socket.isSocket()) throw refuse("it is not a socket");
  if (socket.uid !== uid) throw refuse(`it belongs to user ${socket.uid}, not to ${owner}`);
  // With an access control list, the group's bits are the most that the list gives anyone.
  if ((dir.uid !== uid && dir.uid !== 0) || dir.mode & 0o022) {
    throw refuse(`others than ${owner} can put a socket in its directory`);
  }
  return { socket: name, tokenFile: "bot-token" };
}

/** One exchange with the server, as a Response. By hand, because fetch cannot open a socket. */
function exchange({ socket, port }, method, path, { headers, body, signal }) {
  return new Promise((resolve, reject) => {
    const to = socket ? { socketPath: socket } : { host: "127.0.0.1", port };
    const sent = request({ ...to, method, path, headers, signal, agent: false }, (reply) => {
      const parts = [];
      reply.on("data", (part) => parts.push(part));
      reply.on("error", reject);
      reply.on("end", () => {
        const { statusCode: status, headers: said } = reply;
        const empty = [204, 205, 304].includes(status);
        resolve(
          new Response(empty ? null : Buffer.concat(parts), {
            status,
            headers: Object.entries(said).map(([name, value]) => [name, String(value)]),
          }),
        );
      });
    });
    sent.on("error", reject);
    sent.end(body);
  });
}

/** One call to the server, as the bot. Returns the Response of a success and throws the rest. */
export async function call(settings, method, path, { json, body, timeout = TIMEOUT_MS } = {}) {
  let reply;
  try {
    const sent = json === undefined ? body : JSON.stringify(json);
    reply = await exchange(settings, method, path, {
      headers: {
        host: "localhost",
        authorization: `Bearer ${credential(settings)}`,
        ...(json === undefined ? {} : { "content-type": "application/json" }),
        ...(body === undefined ? {} : { "content-type": "application/octet-stream" }),
        ...(sent === undefined ? {} : { "content-length": Buffer.byteLength(sent) }),
      },
      body: sent,
      signal: AbortSignal.timeout(timeout),
    });
  } catch (error) {
    if (error instanceof DeskError) throw error;
    const refused = ["ECONNREFUSED", "ENOENT", "EACCES"].includes(error.code);
    const where = settings.socket ? `at ${settings.socket}` : `on port ${settings.port}`;
    throw new DeskError(
      refused ? "NOT_RUNNING" : "NO_ANSWER",
      refused
        ? `the Desk server is not running ${where}${error.code === "EACCES" ? ", or this user may not open it" : ""}`
        : "the Desk server did not answer",
      { outcomeUnknown: !refused && method !== "GET" },
    );
  }
  if (reply.ok) return reply;
  const problem = await reply.json().catch(() => ({}));
  throw new DeskError(
    String(problem.error || `http_${reply.status}`).toUpperCase(),
    problem.message || `the Desk server answered ${reply.status}`,
    { status: reply.status, newest: problem.newest, held: problem.held },
  );
}

/** Says what the bot is doing: `{state, text?, observed?}`. Returns what the Desk now shows. */
export async function reportPresence(settings, report) {
  const reply = await call(settings, "PUT", "/api/bot/presence", {
    json: report,
    timeout: QUICK_MS,
  });
  return reply.json();
}

/** Where the hook of the harness leaves what went wrong, for `status`. */
export const hookProblemFile = ({ cursorFile }) => join(dirname(cursorFile), "desk-work-hook.json");

/** Says that the bot's cycle has ended, so that the server looks at what the bot pushed. */
export async function askToPull(settings) {
  await call(settings, "POST", "/api/bot/records/pull", { timeout: QUICK_MS });
}

/**
 * Says what the harness saw of work: `{ref, step?, state?, link?}`, or with the time it happened at
 * `{ref, at, step?, seen?, …}`. Returns the work, or null when that changed none.
 */
export async function reportWork(settings, event, timeout = QUICK_MS) {
  const reply = await call(settings, "POST", "/api/bot/work/event", { json: event, timeout });
  return (await reply.json()).work;
}

/** Says what of a session of the harness is still alive: `{session, at, alive, over?}`. */
export async function reportSession(settings, report, timeout = QUICK_MS) {
  await call(settings, "POST", "/api/bot/work/session", { json: report, timeout });
}

/** Ends work: `{ref, state, outcome?}`. Returns how it stands then. */
export async function endWork(settings, end, timeout = TIMEOUT_MS) {
  const reply = await call(settings, "POST", "/api/bot/work/end", { json: end, timeout });
  return (await reply.json()).work;
}

/**
 * Says how far messages of the person's have come: `delivered` or `reading`. At most 200 ids. An
 * answer on a card goes by the id of its approval request, ask or decisions, or by its own where it is on a step,
 * and a nudge by its own.
 * Returns how many moved.
 */
export async function markStage(settings, stage, messages) {
  const reply = await call(settings, "POST", "/api/bot/stages", {
    json: { stage, messages },
    timeout: QUICK_MS,
  });
  return (await reply.json()).moved;
}

/** What the person said to decisions of the bot's, in one plain line. */
export function decisionsSaid(items, { kept, changed, keep_label: keep = "Kept" }) {
  if (!changed.length) return `Confirmed all ${items.length}.`;
  const ended = (text) => (/[.!?…]$/.test(text) ? text : `${text}.`);
  return [
    ...(kept.length ? [`${keep} ${kept.join(", ")}.`] : []),
    ...changed.map(({ n, words }) =>
      words
        ? `Changed ${n}: ${ended(words)}`
        : `Changed ${n}, to what you offered instead: ${ended(items[n - 1].alternative)}`,
    ),
  ].join(" ");
}
