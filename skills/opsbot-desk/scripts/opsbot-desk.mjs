#!/usr/bin/env node
// The Desk's command for the bot's loop. Node 22, no dependencies. See SKILL.md.
//
// It talks to the Desk server over this host's loopback address with the credential the server
// left in its data directory. It never opens the Desk's database.
//
// Prints TOON on stdout, errors included ({error, code, help}).
// Exit 0 done · 1 failed · 2 bad usage · 3 the person stopped this or sent it again: post nothing
// more in answer to that message, by this or any other way.
import { spawnSync } from "node:child_process";
import {
  accessSync,
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { DeskError, botRoot, call, readSettings, reportPresence } from "./desk-lib.mjs";
import { COMMANDS, DESCRIPTION } from "./reference.mjs";
import { toon } from "./toon.mjs";

const HERE = dirname(realpathSync(fileURLToPath(import.meta.url)));
const SKILL = dirname(HERE);
const TEMPLATES = join(SKILL, "templates");
const PIECES = [
  "heartbeat.d/24-desk",
  "cycle.d/begin/05-desk.fast",
  "cycle.d/end/95-desk",
  "monitor.d/40-desk-server",
  "monitor.d/41-desk-waker",
];
const STATES = ["idle", "working", "asleep"];
const ID = /^[0-9a-f]{20}$/;
const CUT = 1000;

const tidy = (path) =>
  path.startsWith(`${homedir()}/`) ? `~${path.slice(homedir().length)}` : path;
const quoted = (path) => (/\s/.test(path) ? `"${path}"` : path);
/** This command and the core's by their real paths: neither is on PATH. */
const SELF = quoted(tidy(join(HERE, "opsbot-desk")));
const CORE = quoted(tidy(join(dirname(SKILL), "opsbot-core", "scripts", "opsbot-core")));

class Usage extends Error {
  constructor(message, command) {
    super(message);
    this.command = command;
  }
}

const print = (object) => console.log(toon(object));

/** Splits a command's arguments by its declared flags, and refuses any other. */
function parse(name, args) {
  const { flags } = COMMANDS[name];
  const values = {};
  const words = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") {
      words.push(...args.slice(i + 1));
      break;
    }
    if (!arg.startsWith("--")) {
      words.push(arg);
      continue;
    }
    const cut = arg.indexOf("=");
    const flag = cut < 0 ? arg : arg.slice(0, cut);
    if (!(flag in flags)) throw new Usage(`unknown flag ${flag} for ${name}`, name);
    if (!flags[flag]) {
      if (cut >= 0) throw new Usage(`${flag} takes no value`, name);
      values[flag] = true;
      continue;
    }
    const value = cut < 0 ? args[++i] : arg.slice(cut + 1);
    if (value === undefined) throw new Usage(`${flag} needs a value`, name);
    (values[flag] ??= []).push(value);
  }
  return { values, words };
}

function single(values, flag, command) {
  const given = values[flag];
  if (given?.length > 1) throw new Usage(`${flag} is given twice`, command);
  return given?.[0];
}

function id(value, what, command) {
  if (!ID.test(value ?? "")) {
    throw new Usage(`${value ? `"${value}" is not` : "missing"} ${what} id`, command);
  }
  return value;
}

// ------------------------------------------------------------------------------------- post

/** A file the bot may send: inside its own checkout, whatever links lead there. */
function ownFile(path, root) {
  let real;
  try {
    real = realpathSync(resolve(root, path));
  } catch {
    throw new Usage(`there is no file ${path}`, "post");
  }
  const inside = relative(realpathSync(root), real);
  if (inside.startsWith("..") || inside.split(sep)[0] === ".git") {
    throw new Usage(`${path} is outside the bot's checkout: copy it into .scratch/ first`, "post");
  }
  if (!statSync(real).isFile()) throw new Usage(`${path} is not a file`, "post");
  return real;
}

function card(text) {
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {
    // Said below.
  }
  throw new Usage("--card needs one JSON object", "post");
}

async function post(args) {
  const { values, words } = parse("post", args);
  const [thread, ...rest] = words;
  const starting = thread === "new";
  if (!starting) id(thread, "a thread", "post");
  if (rest.length > 1) throw new Usage("the text must be one argument: quote it", "post");
  const to = [...new Set(values["--to"])];
  for (const named of to) id(named, "a message", "post");
  const title = single(values, "--title", "post");
  if (starting && !title) throw new Usage("a new chat needs --title", "post");
  if (!starting && title) throw new Usage("--title is only for post new", "post");
  const step = single(values, "--step", "post");
  const text = rest[0] === "-" ? readFileSync(0, "utf8") : rest[0];
  const cards = values["--card"]?.map(card);
  const root = botRoot();
  const paths = (values["--file"] ?? []).map((path) => ownFile(path, root));
  if (step !== undefined && (text !== undefined || cards || paths.length)) {
    throw new Usage("a step is posted by itself: the answer is another post", "post");
  }
  if (!step?.trim() && !text?.trim() && !cards && paths.length === 0) {
    throw new Usage("there is nothing to post", "post");
  }

  const settings = readSettings(root);
  const files = [];
  for (const path of paths) {
    const reply = await call(
      settings,
      "POST",
      `/api/attachments?name=${encodeURIComponent(basename(path))}`,
      { body: readFileSync(path) },
    );
    files.push((await reply.json()).id);
  }
  const reply = await call(
    settings,
    "POST",
    starting ? "/api/bot/threads" : `/api/bot/threads/${thread}/messages`,
    {
      json: {
        ...(title ? { title } : {}),
        ...(to.length ? { answers: to.length > 1 ? to : to[0] } : {}),
        ...(step === undefined ? {} : { step }),
        ...(text === undefined ? {} : { text }),
        ...(cards ? { cards } : {}),
        ...(files.length ? { files } : {}),
      },
    },
  );
  const message = await reply.json();
  print({
    posted: step === undefined ? "answer" : "step",
    thread: message.thread,
    message: message.id,
    steps: message.run ? message.run.steps.length : undefined,
    files: files.length || undefined,
  });
}

// ------------------------------------------------------------------------------------- presence

async function presence(args) {
  const { values, words } = parse("presence", args);
  const [state] = words;
  if (words.length !== 1 || !STATES.includes(state)) {
    throw new Usage(`say one of ${STATES.join(", ")}`, "presence");
  }
  const text = single(values, "--text", "presence");
  const now = await reportPresence(readSettings(), {
    state,
    ...(text === undefined ? {} : { text }),
  });
  print({ presence: now.state, text: now.text ?? undefined, since: now.since });
}

// --------------------------------------------------------------------------------- thread, file

async function thread(args) {
  const { values, words } = parse("thread", args);
  if (words.length > 1) throw new Usage("one thread at a time", "thread");
  const [of] = words;
  id(of, "a thread", "thread");
  const limit = single(values, "--limit", "thread") ?? "20";
  if (!/^[1-9]\d{0,2}$/.test(limit) || Number(limit) > 200) {
    throw new Usage("--limit is a number from 1 to 200", "thread");
  }
  const reply = await call(
    readSettings(),
    "GET",
    `/api/threads/${of}/messages?limit=${Number(limit)}`,
  );
  const { messages, earlier } = await reply.json();
  let cut = 0;
  const rows = messages.map((message) => {
    let { text } = message;
    if (!values["--full"] && text.length > CUT) {
      cut += 1;
      text = `${text.slice(0, CUT)}… (${text.length} characters in all)`;
    }
    const state = message.replaced_by ? "sent again since" : message.run?.state;
    return {
      id: message.id,
      at: message.created_at,
      from: message.author,
      state: state ?? "",
      text: text || (message.cards.length ? "(a card)" : ""),
      files: message.files.map((file) => `${file.id} ${file.name}`).join("; "),
    };
  });
  const help = [];
  if (cut) help.push(`${SELF} thread ${of} --full   shows the ${cut} cut messages whole`);
  if (earlier) help.push(`${SELF} thread ${of} --limit 200   shows earlier messages too`);
  if (rows.some((row) => row.files)) help.push(`${SELF} file <attachment>   downloads a file`);
  print({ thread: of, messages: rows, ...(help.length ? { help } : {}) });
}

async function file(args) {
  const { words } = parse("file", args);
  if (words.length > 1) throw new Usage("one attachment at a time", "file");
  const [of] = words;
  id(of, "an attachment", "file");
  const reply = await call(readSettings(), "GET", `/api/attachments/${of}`);
  const named = /filename\*=UTF-8''([^;]+)/.exec(reply.headers.get("content-disposition") ?? "");
  // The server already made the name safe. basename holds even if it had not.
  const name = basename(named ? decodeURIComponent(named[1]) : of) || of;
  // Never under its own name: a CLAUDE.md in the checkout would be read as instructions.
  const out = join(botRoot(), ".scratch", "desk", of, `attachment-${name}`);
  mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
  const body = Buffer.from(await reply.arrayBuffer());
  writeFileSync(out, body, { mode: 0o600 });
  print({ file: out, name, type: reply.headers.get("content-type"), bytes: body.length });
}

// ------------------------------------------------------------------------------ install, status

function needBot(command) {
  const root = botRoot();
  if (!existsSync(join(root, "opsbot.json"))) {
    throw new Usage(`no opsbot.json in ${root}: run this from the bot's checkout`, command);
  }
  return { root, settings: readSettings(root) };
}

const sameFile = (a, b) => readFileSync(a).equals(readFileSync(b));
const isExecutable = (path) => {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
};

/** The host name the private network gave this host, when it is Tailscale's. */
function tailnetName() {
  const { stdout } = spawnSync("tailscale", ["status", "--json"], {
    encoding: "utf8",
    timeout: 5000,
  });
  try {
    return JSON.parse(stdout).Self.DNSName.replace(/\.$/, "").toLowerCase();
  } catch {
    return "";
  }
}

function install(args) {
  const { values, words } = parse("install", args);
  if (words.length) throw new Usage(`install takes no "${words[0]}"`, "install");
  const { root, settings } = needBot("install");
  const dry = values["--dry-run"] === true;
  const pieces = PIECES.map((piece) => {
    const from = join(TEMPLATES, piece);
    const to = join(root, "opsbot.d", piece);
    const there = existsSync(to);
    if (there && sameFile(from, to) && isExecutable(to))
      return { piece, result: "already current" };
    if (there && !sameFile(from, to) && !values["--force"]) {
      return { piece, result: "left: it differs from the template (--force replaces it)" };
    }
    if (dry) return { piece, result: there ? "would replace" : "would write" };
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
    chmodSync(to, 0o755);
    return { piece, result: there ? "replaced" : "written" };
  });
  print({ installed: pieces });
  const hosts = settings.hosts.length ? settings.hosts : [tailnetName()].filter(Boolean);
  const host = JSON.stringify(
    hosts.length > 1
      ? hosts
      : (hosts[0] ?? "<the host name your person opens the Desk at, such as desk.example.com>"),
  );
  console.log(`
Merge into opsbot.json yourself, then commit. This command never writes it.

  "streams": {
    "desk": {
      "checkout": "${settings.checkout || "<where opsbot-desk is checked out, built, on this host>"}",
      "person": "${settings.person || "<the identity your private network's proxy sends for your person>"}",
      "host": ${host},
      "backup_dir": "${settings.backupDir || "<a directory this host's backup covers>"}"
    }
  },
  "wake": { "files": [{ "file": "${settings.wakeFileSetting}", "inputs": ["24-desk"] }] }

Then: ${CORE} infra install, and ${SELF} status.`);
}

/** Whether the Desk can say what the bot is doing, and what it says. */
function presenceNow({ presence: now }) {
  if (now === undefined) return [false, "the app is older than this skill: update it"];
  if (now === null) return [false, "the bot has not reported: is the waker's unit running?"];
  const heard = Date.parse(now.stale_at) > Date.now();
  return [
    heard,
    heard ? `${now.state} since ${now.since}` : `not heard from since ${now.heard_at}`,
  ];
}

async function status(args) {
  const { words } = parse("status", args);
  if (words.length) throw new Usage(`status takes no "${words[0]}"`, "status");
  const { root, settings } = needBot("status");
  const rows = [];
  const row = (piece, ok, detail, fix = "") => rows.push({ piece, ok, detail, fix: ok ? "" : fix });

  for (const piece of PIECES) {
    const to = join(root, "opsbot.d", piece);
    const state = !existsSync(to)
      ? "not installed"
      : !sameFile(join(TEMPLATES, piece), to)
        ? "differs from the template"
        : !isExecutable(to)
          ? "not executable"
          : "";
    row(
      piece,
      !state,
      state || "installed",
      `${SELF} install${state.startsWith("differs") ? " --force" : ""}`,
    );
  }
  const missing = [
    ["person", settings.person],
    ["checkout", settings.checkout],
    ["host", settings.hosts.length],
  ].flatMap(([name, value]) => (value ? [] : [name]));
  row(
    "settings",
    settings.configured && missing.length === 0,
    settings.configured
      ? missing.length
        ? `streams.desk needs ${missing.join(" and ")}`
        : `person and checkout are set, served at ${settings.hosts.join(" and ")}`
      : "no streams.desk in opsbot.json",
    `${SELF} install prints the block to merge`,
  );
  const wakes = settings.wakeFiles.some(
    (entry) => (typeof entry === "string" ? entry : entry?.file) === settings.wakeFileSetting,
  );
  row(
    "wake file",
    wakes,
    wakes ? "in wake.files" : `${settings.wakeFileSetting} is not in wake.files`,
    `${SELF} install prints the entry to merge`,
  );
  if (settings.checkout) {
    const built = existsSync(join(settings.checkout, "client", "dist", "index.html"));
    row(
      "app",
      built,
      built ? `built in ${tidy(settings.checkout)}` : `no built page in ${tidy(settings.checkout)}`,
      `cd ${quoted(tidy(settings.checkout))} && bun install --frozen-lockfile && bun run build`,
    );
  }
  row(
    "backup",
    Boolean(settings.backupDir),
    settings.backupDir
      ? `to ${tidy(settings.backupDir)}`
      : "no backup_dir: the conversation is not backed up",
    "set streams.desk.backup_dir to a directory this host's backup covers",
  );
  for (const name of ["40-desk-server", "41-desk-waker"]) {
    const unit = `opsbot-${settings.bot}-monitor-${name}.service`;
    const { stdout, error } = spawnSync("systemctl", ["--user", "is-active", unit], {
      encoding: "utf8",
    });
    const state = error ? "no systemctl on this host" : stdout.trim() || "unknown";
    row(name, state === "active", state, `${CORE} infra install; journalctl --user -u ${unit}`);
  }
  try {
    const health = await (await call(settings, "GET", "/api/bot/health")).json();
    row("server", true, `answers on port ${settings.port}`);
    row("sign-in", health.sign_in === "proxy", `mode: ${health.sign_in}`, "unset DESK_DEV");
    const same = health.wake_file === settings.wakeFile;
    row(
      "server wake file",
      same,
      same ? "the loop's own" : `the server writes ${health.wake_file ?? "none"}`,
      "restart the server's unit after changing opsbot.json",
    );
    row("presence", ...presenceNow(health), "see What each piece does in SKILL.md");
    for (const { kind, ok, at, detail } of health.checks)
      row(`last ${kind}`, ok, `${at}: ${detail}`, "read the detail");
  } catch (error) {
    if (!(error instanceof DeskError)) throw error;
    row(
      "server",
      false,
      error.message,
      `journalctl --user -u opsbot-${settings.bot}-monitor-40-desk-server`,
    );
  }
  const wrong = rows.filter((one) => !one.ok).length;
  print({
    status: wrong ? `${wrong} of ${rows.length} to fix` : `all ${rows.length} ok`,
    pieces: rows,
  });
  if (wrong) process.exitCode = 1;
}

// ------------------------------------------------------------------------------------- dispatch

const HANDLERS = { post, presence, thread, file, install, status };
const helpFor = (name) => ({
  bin: SELF,
  usage: COMMANDS[name].usage,
  about: COMMANDS[name].summary,
  examples: COMMANDS[name].examples.map((command) => ({ command })),
});
const overview = () => ({
  bin: SELF,
  description: DESCRIPTION,
  commands: Object.entries(COMMANDS).map(([command, { usage }]) => ({ command, usage })),
});

/** What to do about an error, for the ones where the next step is not in the message. */
function helpWith(error, command, args) {
  const several = args.filter((arg) => /^--to(=|$)/.test(arg)).length > 1;
  const others = several ? " The others you named may still be open: answer them without it." : "";
  if (error.code === "STOPPED") {
    return `Stop working on ${several ? "that" : "this"} message. Undo nothing on your own. Answer the person's next message.${others}`;
  }
  if (error.code === "REPLACED") {
    return `Answer ${error.newest || "the newer message"} instead, with --to. The next check lists it.${others}`;
  }
  if (error.code === "ANSWERS_REQUIRED") {
    return "If this carries on with what the person stopped, do not post it. Otherwise add --to with the message of theirs that it answers, from the item's reply.";
  }
  if (error.outcomeUnknown) {
    return `It may have been posted. Read it back before you try again: ${SELF} thread <thread>`;
  }
  if (["NOT_RUNNING", "NO_ANSWER", "NO_CREDENTIAL", "NO_SETTINGS"].includes(error.code)) {
    return `${SELF} status`;
  }
  return `${SELF} ${command} --help`;
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === undefined || command === "--help" || command === "-h") return print(overview());
  if (!Object.hasOwn(HANDLERS, command)) {
    print({
      error: `unknown command ${command}`,
      code: "USAGE",
      help: [`commands: ${Object.keys(COMMANDS).join(", ")}`],
    });
    process.exitCode = 2;
    return undefined;
  }
  if (args.includes("--help") || args.includes("-h")) return print(helpFor(command));
  try {
    await HANDLERS[command](args);
  } catch (error) {
    if (error instanceof Usage) {
      print({
        error: error.message,
        code: "USAGE",
        bin: SELF,
        usage: COMMANDS[error.command].usage,
      });
      process.exitCode = 2;
    } else if (error instanceof DeskError) {
      print({ error: error.message, code: error.code, help: [helpWith(error, command, args)] });
      process.exitCode = ["STOPPED", "REPLACED"].includes(error.code) ? 3 : 1;
    } else {
      throw error;
    }
  }
  return undefined;
}

await main();
