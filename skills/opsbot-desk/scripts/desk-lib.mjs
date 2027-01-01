// What the Desk's loop-side scripts share: the settings, the server's address and credential, and
// one way to call it. Node 22, no dependencies. Nothing here opens the Desk's database.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { PLACES } from "./separate.mjs";

const TIMEOUT_MS = 20_000;
/** For what the page only shows. It must never hold up the loop. */
const QUICK_MS = 3000;

export class DeskError extends Error {
  /** `outcomeUnknown`: the request may have been carried out before the answer was lost. */
  constructor(code, message, { status = 0, outcomeUnknown = false, newest = "" } = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.outcomeUnknown = outcomeUnknown;
    /** With REPLACED: the message to answer now. */
    this.newest = newest;
  }
}

export const expandHome = (path) =>
  typeof path === "string" && path.startsWith("~/") ? join(homedir(), path.slice(2)) : path;

export const botRoot = () => process.env.OPSBOT_ROOT || process.cwd();

/** The bot's settings for the Desk, from `streams.desk` in opsbot.json, with the defaults filled in. */
export function readSettings(root = botRoot()) {
  const file = process.env.OPSBOT_CONFIG || join(root, "opsbot.json");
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
  // The server runs as a user of its own, which approvals need. `install` prints how.
  const separate = desk.separate === true;
  const dataDir = expandHome(text("data_dir", `~/.local/share/${config.name}/desk`));
  const wakeFileSetting = text(
    "wake_file",
    separate ? PLACES.wake : `~/.cache/${config.name}/desk-wake.jsonl`,
  );
  const wakeFile = expandHome(wakeFileSetting);
  return {
    bot: config.name,
    configured: config.streams?.desk !== undefined,
    port,
    url: `http://127.0.0.1:${port}`,
    person: text("person", ""),
    /** The names the person opens the Desk at. */
    hosts: [desk.host ?? []].flat().filter((host) => typeof host === "string" && host),
    checkout: expandHome(text("checkout", "")),
    separate,
    dataDir,
    tokenFile: expandHome(text("token_file", separate ? PLACES.token : join(dataDir, "bot-token"))),
    wakeFileSetting,
    wakeFile,
    /** The bot's own, so never in a directory of the server's that it may only read. */
    cursorFile: separate
      ? expandHome(`~/.cache/${config.name}/desk-cursors.json`)
      : join(dirname(wakeFile), "desk-cursors.json"),
    backupDir: expandHome(text("backup_dir", "")),
    graceSeconds: Number.isInteger(desk.wake_grace_seconds) ? desk.wake_grace_seconds : 20,
    env: desk.env && typeof desk.env === "object" ? desk.env : {},
    displayName: typeof config.display_name === "string" ? config.display_name : "",
    wakeFiles: Array.isArray(config.wake?.files) ? config.wake.files : [],
  };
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

/** One call to the server, as the bot. Returns the Response of a success and throws the rest. */
export async function call(settings, method, path, { json, body, timeout = TIMEOUT_MS } = {}) {
  let reply;
  try {
    reply = await fetch(settings.url + path, {
      method,
      headers: {
        authorization: `Bearer ${credential(settings)}`,
        ...(json === undefined ? {} : { "content-type": "application/json" }),
        ...(body === undefined ? {} : { "content-type": "application/octet-stream" }),
      },
      body: json === undefined ? body : JSON.stringify(json),
      redirect: "error",
      signal: AbortSignal.timeout(timeout),
    });
  } catch (error) {
    if (error instanceof DeskError) throw error;
    const refused = error.cause?.code === "ECONNREFUSED";
    throw new DeskError(
      refused ? "NOT_RUNNING" : "NO_ANSWER",
      refused
        ? `the Desk server is not running on port ${settings.port}`
        : "the Desk server did not answer",
      { outcomeUnknown: !refused && method !== "GET" },
    );
  }
  if (reply.ok) return reply;
  const problem = await reply.json().catch(() => ({}));
  throw new DeskError(
    String(problem.error || `http_${reply.status}`).toUpperCase(),
    problem.message || `the Desk server answered ${reply.status}`,
    { status: reply.status, newest: problem.newest },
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

/**
 * Says how far messages of the person's have come: `delivered` or `reading`. At most 200 ids.
 * Returns how many moved.
 */
export async function markStage(settings, stage, messages) {
  const reply = await call(settings, "POST", "/api/bot/stages", {
    json: { stage, messages },
    timeout: QUICK_MS,
  });
  return (await reply.json()).moved;
}
