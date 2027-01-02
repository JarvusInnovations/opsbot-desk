#!/usr/bin/env node
// The Desk's command for the bot's loop. Node 22, no dependencies. See SKILL.md.
//
// It talks to the Desk server on this host, over its loopback port or, set apart, over its socket for
// the bot, with the credential the server left there. It never opens the Desk's database.
//
// Prints TOON on stdout, errors included ({error, code, help}).
// Exit 0 done · 1 failed · 2 bad usage · 3 the person stopped this or sent it again: post nothing
// more in answer to that message, by this or any other way · 4 no approval stands for this.
// `approval claim` is the gate: it exits 0 only when the server said yes. Help never exits 0 there.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  accessSync,
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DeskError,
  ageWords,
  botRoot,
  call,
  decisionsSaid,
  endWork,
  hookProblemFile,
  guardedSettings,
  readSettings,
  reportPresence,
  reportWork,
  wakeWords,
  writeEnv,
} from "./desk-lib.mjs";
import {
  copyClient,
  listCalendars,
  makeLink,
  signIn,
  somePort,
  waitForBrowser,
} from "./google.mjs";
import { PageProblem, packPage } from "./page.mjs";
import { itemAddress } from "./found.mjs";
import { COMMANDS, DESCRIPTION, START_FLAGS } from "./reference.mjs";
import { padsPushed } from "./pads-push.mjs";
import { PLACES, leftOut, setupScript } from "./separate.mjs";
import { toon } from "./toon.mjs";

const HERE = dirname(realpathSync(fileURLToPath(import.meta.url)));
const SKILL = dirname(HERE);
const TEMPLATES = join(SKILL, "templates");
const PIECES = [
  "heartbeat.d/24-desk",
  "due.d/24-desk",
  "cycle.d/begin/05-desk.fast",
  "cycle.d/end/95-desk",
  "monitor.d/40-desk-server",
  "monitor.d/41-desk-waker",
];
/**
 * Pieces of an earlier skill that do nothing any more, each with the sum of the file as it was installed.
 * One that was changed since is the bot's own to take away.
 */
const RETIRED = new Map([
  ["cycle.d/end/90-desk-pads", "2591707ab2a7e6545bae23a067feb80825c0cfd4d45af16730763826ce584e83"],
]);
const STATES = ["idle", "working", "asleep"];
const ID = /^[0-9a-f]{20}$/;
const CUT = 1000;
/** A page is up to 50 MB in 500 files, each written through to the disk. */
const PAGE_TIMEOUT_MS = 120_000;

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
  const { flags, strict, removed = {} } = COMMANDS[name];
  const values = {};
  const words = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--") {
      words.push(...args.slice(i + 1));
      break;
    }
    if (!arg.startsWith("--")) {
      if (strict && arg.startsWith("-")) throw new Usage(`unknown flag ${arg} for ${name}`, name);
      words.push(arg);
      continue;
    }
    const cut = arg.indexOf("=");
    const flag = cut < 0 ? arg : arg.slice(0, cut);
    if (!(flag in flags)) {
      throw new Usage(removed[flag] ?? `unknown flag ${flag} for ${name}`, name);
    }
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
function ownFile(path, root, command = "post") {
  let real;
  try {
    real = realpathSync(resolve(root, path));
  } catch {
    throw new Usage(`there is no file ${path}`, command);
  }
  const inside = relative(realpathSync(root), real);
  if (inside.startsWith("..") || inside.split(sep)[0] === ".git") {
    throw new Usage(`${path} is outside the bot's checkout: copy it into .scratch/ first`, command);
  }
  if (!statSync(real).isFile()) throw new Usage(`${path} is not a file`, command);
  return real;
}

/** A folder the bot may send as a page, packed: inside its own checkout, and not the whole of it. */
function ownPage(path, title, root) {
  const dir = resolve(root, path);
  let there;
  try {
    there = lstatSync(dir);
  } catch {
    throw new Usage(`there is no folder ${path}`, "post");
  }
  if (there.isSymbolicLink()) throw new Usage(`${path} is a link: name the folder itself`, "post");
  if (!there.isDirectory()) {
    throw new Usage(`${path} is not a folder: a file goes with --file`, "post");
  }
  const inside = relative(realpathSync(root), realpathSync(dir));
  if (!inside || inside.startsWith("..") || inside.split(sep)[0] === ".git") {
    throw new Usage(
      `${path} is not a folder in the bot's checkout: copy it into .scratch/`,
      "post",
    );
  }
  try {
    return packPage(realpathSync(dir), title);
  } catch (error) {
    if (error instanceof PageProblem) throw new Usage(`--page: ${error.message}`, "post");
    throw error;
  }
}

function object(text, flag, command) {
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {
    // Said below.
  }
  throw new Usage(`${flag} needs one JSON object`, command);
}

/** Uploads a file of the bot's, for a post to name. Returns its id. */
async function upload(settings, name, body) {
  const path = `/api/attachments?name=${encodeURIComponent(name)}`;
  return (await (await call(settings, "POST", path, { body })).json()).id;
}

/** A chat, and a message in it when one is named, from what a flag was given. */
function threadNamed(given, flag, command) {
  const [thread, message, ...rest] = given.replace(/^thread:/, "").split("#");
  if (!ID.test(thread) || rest.length || (message !== undefined && !ID.test(message))) {
    throw new Usage(`${flag} is the id of a thread, or <thread>#<message>`, command);
  }
  return { thread, ...(message === undefined ? {} : { message }) };
}

/** How another chat is named in words, from what `--thread-link` was given. */
function threadLink(given) {
  const { thread, message } = threadNamed(given, "--thread-link", "post");
  return `thread:${thread}${message ? `#${message}` : ""}`;
}

const TOPIC = /^[a-z0-9][a-z0-9._:/-]{0,99}$/;

/** What starts a chat, for a post whose thread is `new`. */
function newChat(values, command) {
  const title = single(values, "--title", command);
  if (!title?.trim()) throw new Usage("a new thread needs --title", command);
  const topic = single(values, "--topic", command);
  if (topic === undefined) {
    throw new Usage(
      "a new thread needs --topic: your key for what it is about, the same one each time",
      command,
    );
  }
  if (!TOPIC.test(topic)) {
    throw new Usage("--topic is lower-case letters, digits and . _ : / -, at most 100", command);
  }
  const icon = single(values, "--icon", command);
  const from = single(values, "--from", command);
  return {
    title,
    topic,
    ...(icon === undefined ? {} : { icon }),
    ...(from === undefined ? {} : { from: threadNamed(from, "--from", command) }),
  };
}

/**
 * Where a post goes: the thread named, or with `new` a chat that the post itself starts. `send` gives
 * what the server made, or null when an open chat has the topic: then nothing was posted, and it says so.
 */
function placeOf(word, values, command) {
  const starts = word === "new" ? newChat(values, command) : null;
  if (!starts) {
    id(word, "a thread", command);
    const flag = START_FLAGS.find((one) => values[one] !== undefined);
    if (flag) {
      const instead = ["--title", "--icon"].includes(flag) ? ": use thread title" : "";
      throw new Usage(`${flag} is only for ${command} new${instead}`, command);
    }
  }
  return {
    topic: starts?.topic,
    async send(settings, kind, json) {
      const path = starts
        ? `/api/bot/threads${kind === "messages" ? "" : `/${kind}`}`
        : `/api/bot/threads/${word}/${kind}`;
      const reply = await call(settings, "POST", path, { json: { ...starts, ...json } });
      const made = await reply.json();
      if (made.existing !== true) return made;
      print({
        posted: "nothing",
        existing: true,
        thread: made.thread,
        title: made.title,
        topic: starts?.topic,
        help: [
          "An open thread has this topic, so say it there.",
          `${SELF} thread ${made.thread}   shows what was said, and the ids for --to`,
          `${SELF} ${command} ${made.thread} [--to <message>]...   with the rest as before`,
        ],
      });
      return null;
    },
  };
}

/** Says which of the chats that were named are not there. What was posted stands. */
const warned = ({ unknown_threads: unknown }) =>
  unknown
    ? {
        warning: `posted, but there is no ${unknown.join(" and no ")}: the person sees unknown thread, or the thread without the message`,
      }
    : {};

async function post(args) {
  const { values, words } = parse("post", args);
  const [thread, ...rest] = words;
  const place = placeOf(thread, values, "post");
  if (rest.length > 1) throw new Usage("the text must be one argument: quote it", "post");
  const to = [...new Set(values["--to"])];
  for (const named of to) id(named, "a message", "post");
  const step = single(values, "--step", "post");
  if (step !== undefined && place.topic) {
    throw new Usage(
      "a new thread opens with what you have to say: a step comes after that",
      "post",
    );
  }
  const links = [...new Set(values["--thread-link"])].map(threadLink);
  if (step !== undefined && links.length) {
    throw new Usage("--thread-link goes with the answer, not with a step", "post");
  }
  const said = rest[0] === "-" ? readFileSync(0, "utf8") : rest[0];
  const text = links.length
    ? [said?.trim(), `See: ${links.join(" ")}`].filter(Boolean).join("\n\n")
    : said;
  const wakes = wakesGiven(values, "--wakes", "post");
  const promises = values["--owes"] ?? [];
  if (wakes !== undefined && promises.length !== 1) {
    throw new Usage(
      promises.length
        ? "--wakes is for one --owes: with several, set each afterwards with owed wake"
        : "--wakes goes with --owes",
      "post",
    );
  }
  const owes = promises.map((what) => {
    if (!what.trim()) throw new Usage("--owes says what you will do", "post");
    return { kind: "owed", what, ...(wakes === undefined ? {} : { wakes_at: wakes }) };
  });
  const given = [
    ...(values["--card"] ?? []).map((text) => object(text, "--card", "post")),
    ...owes,
  ];
  const cards = given.length ? given : undefined;
  const settles = [...new Set(values["--settles"])];
  for (const named of settles) id(named, "an owed card's", "post");
  const root = botRoot();
  const paths = (values["--file"] ?? []).map((path) => ownFile(path, root));
  const folder = single(values, "--page", "post");
  const pageTitle = single(values, "--page-title", "post");
  if (pageTitle !== undefined && folder === undefined) {
    throw new Usage("--page-title is only for --page", "post");
  }
  if (step !== undefined && (text !== undefined || cards || paths.length || folder !== undefined)) {
    throw new Usage("a step is posted by itself: the answer is another post", "post");
  }
  if (step !== undefined && settles.length) {
    throw new Usage("--settles goes with the post that delivers it, not with a step", "post");
  }
  const says = text?.trim() || paths.length || folder !== undefined || values["--card"];
  if ((owes.length || settles.length) && !says) {
    throw new Usage(
      "--owes and --settles go with what you say: for a card alone use owed, and owed done",
      "post",
    );
  }
  if (!step?.trim() && !text?.trim() && !cards && paths.length === 0 && folder === undefined) {
    throw new Usage("there is nothing to post", "post");
  }
  const packed = folder === undefined ? null : ownPage(folder, pageTitle, root);

  const settings = readSettings(root);
  const files = [];
  for (const path of paths) {
    files.push(await upload(settings, basename(path), readFileSync(path)));
  }
  let page;
  if (packed) {
    const sent = await call(settings, "POST", "/api/bot/pages", {
      body: packed,
      timeout: PAGE_TIMEOUT_MS,
    });
    page = await sent.json();
  }
  const message = await place.send(settings, "messages", {
    ...(to.length ? { answers: to.length > 1 ? to : to[0] } : {}),
    ...(step === undefined ? {} : { step }),
    ...(text === undefined ? {} : { text }),
    ...(cards ? { cards } : {}),
    ...(settles.length ? { settles } : {}),
    ...(files.length ? { files } : {}),
    ...(page ? { page: page.id } : {}),
  });
  if (!message) return;
  print({
    posted: step === undefined ? "answer" : "step",
    thread: message.thread,
    topic: place.topic,
    message: message.id,
    steps: message.run ? message.run.steps.length : undefined,
    files: files.length || undefined,
    page: page?.title,
    page_files: page?.files,
    ...asksOf(message),
    ...decisionsOf(message),
    ...stepsOf(message),
    ...owedOf(message),
    ...doneOf(message),
    settled: settles.length ? settles.join(" ") : undefined,
    ...warned(message),
  });
}

// ------------------------------------------------------------------------------------- ask

/** The asks a post left on its message, with the ids that answers come back with. */
function asksOf(message) {
  const asks = message.cards.flatMap((card) => (card.kind === "ask" ? [card.ask] : []));
  return asks.length ? { asks: asks.map(({ id: ask, text }) => ({ ask, text })) } : {};
}

async function ask(args) {
  const command = "ask";
  const { values, words } = parse(command, args);
  const [of, text, ...rest] = words;
  const place = placeOf(of, values, command);
  if (!text?.trim()) throw new Usage("the question is missing", command);
  if (rest.length) throw new Usage("the question must be one argument: quote it", command);
  const to = [...new Set(values["--to"])];
  for (const named of to) id(named, "a message", command);
  const options = (values["--option"] ?? []).map((option) => {
    const [label, ...leads] = option.split("::");
    if (!label.trim()) throw new Usage(`--option "${option}" has no label`, command);
    return { label, ...(leads.join("::").trim() ? { leads: leads.join("::") } : {}) };
  });
  if (options.length === 1 || options.length > 9) {
    throw new Usage("give no --option, or two to nine", command);
  }
  const recommend = single(values, "--recommend", command);
  if (recommend !== undefined && !options[/^[1-9]$/.test(recommend) ? recommend - 1 : -1]) {
    throw new Usage("--recommend is the number of an option, from 1", command);
  }
  if (values["--multi"] && !options.length) throw new Usage("--multi needs options", command);
  if (values["--allow-none"] && !values["--multi"]) {
    throw new Usage("--allow-none needs --multi", command);
  }
  const blocks = single(values, "--blocks", command);
  const silent = single(values, "--if-silent", command);
  const card = {
    kind: "ask",
    text,
    why: needed(values, "--why", command),
    ...(options.length ? { options } : {}),
    ...(recommend === undefined ? {} : { recommended: Number(recommend) }),
    ...(values["--multi"] ? { multi: true } : {}),
    ...(values["--allow-none"] ? { allow_none: true } : {}),
    ...(blocks === undefined ? {} : { blocks }),
    ...(silent === undefined ? {} : { if_silent: silent }),
  };
  const message = await place.send(readSettings(), "messages", {
    ...(to.length ? { answers: to } : {}),
    cards: [card],
  });
  if (!message) return;
  const [asked] = asksOf(message).asks ?? [];
  print({
    asked: asked?.ask,
    thread: message.thread,
    topic: place.topic,
    message: message.id,
    ...warned(message),
    help: [
      "The answer comes back as a check item with this id. It is never an approval.",
      `${SELF} ask withdraw ${asked?.ask}   when it no longer needs one`,
    ],
  });
}

async function askWithdraw(args) {
  const command = "ask withdraw";
  const { values, words } = parse(command, args);
  const [of, ...rest] = words;
  id(of, "an ask", command);
  if (rest.length) throw new Usage(`unexpected "${rest[0]}"`, command);
  const reason = single(values, "--reason", command);
  const reply = await call(readSettings(), "POST", `/api/bot/asks/${of}/withdraw`, {
    json: reason === undefined ? {} : { reason },
  });
  const { id: ask, thread: where, withdrawn } = await reply.json();
  print({ withdrawn: ask, thread: where, reason: withdrawn.reason ?? undefined });
}

// ------------------------------------------------------------------------------------- decisions

/** The decisions a post left on its message to be confirmed, with their ids. */
function decisionsOf(message) {
  const found = message.cards.flatMap((card) =>
    card.kind === "decisions" ? [card.decisions] : [],
  );
  return found.length
    ? { decisions: found.map(({ id: decisions, title }) => ({ decisions, title })) }
    : {};
}

async function decisions(args) {
  const command = "decisions";
  const { values, words } = parse(command, args);
  const [of, title, ...rest] = words;
  const place = placeOf(of, values, command);
  if (!title?.trim()) throw new Usage("the title is missing: say what the choices are", command);
  if (rest.length) throw new Usage("the title must be one argument: quote it", command);
  const to = [...new Set(values["--to"])];
  for (const named of to) id(named, "a message", command);
  const items = (values["--item"] ?? []).map((item) => {
    const [statement, detail, alternative, ...more] = item.split("::").map((part) => part.trim());
    if (!statement || more.length) {
      throw new Usage('--item is "<statement>::<detail>::<alternative>"', command);
    }
    return { statement, ...(detail ? { detail } : {}), ...(alternative ? { alternative } : {}) };
  });
  if (items.length < 2 || items.length > 12) throw new Usage("give two to twelve --item", command);
  const blocks = single(values, "--blocks", command);
  const silent = single(values, "--if-silent", command);
  const keep = single(values, "--keep-label", command);
  const card = {
    kind: "decisions",
    title,
    why: needed(values, "--why", command),
    items,
    ...(blocks === undefined ? {} : { blocks }),
    ...(silent === undefined ? {} : { if_silent: silent }),
    ...(keep === undefined ? {} : { keep_label: keep }),
  };
  const message = await place.send(readSettings(), "messages", {
    ...(to.length ? { answers: to } : {}),
    cards: [card],
  });
  if (!message) return;
  const [asked] = decisionsOf(message).decisions ?? [];
  print({
    decisions: asked?.decisions,
    thread: message.thread,
    topic: place.topic,
    message: message.id,
    ...warned(message),
    help: [
      "The answer comes back as one check item with this id. It is never an approval.",
      `${SELF} decisions withdraw ${asked?.decisions}   when they no longer need one`,
    ],
  });
}

async function decisionsWithdraw(args) {
  const command = "decisions withdraw";
  const { values, words } = parse(command, args);
  const [of, ...rest] = words;
  id(of, "the id of decisions", command);
  if (rest.length) throw new Usage(`unexpected "${rest[0]}"`, command);
  const reason = single(values, "--reason", command);
  const reply = await call(readSettings(), "POST", `/api/bot/decisions/${of}/withdraw`, {
    json: reason === undefined ? {} : { reason },
  });
  const { id: withdrawn, thread: where, withdrawn: how } = await reply.json();
  print({ withdrawn, thread: where, reason: how.reason ?? undefined });
}

// ------------------------------------------------------------------------------------- step

/** The steps for the person that a post left on its message, with their ids. */
function stepsOf(message) {
  const steps = message.cards.flatMap((card) => (card.kind === "step" ? [card.step] : []));
  return steps.length ? { your_steps: steps.map(({ id: step, title }) => ({ step, title })) } : {};
}

async function step(args) {
  const command = "step";
  const { values, words } = parse(command, args);
  const [of, title, ...rest] = words;
  const place = placeOf(of, values, command);
  if (!title?.trim()) throw new Usage("the title is missing: say the step", command);
  if (rest.length) throw new Usage("the title must be one argument: quote it", command);
  const to = [...new Set(values["--to"])];
  for (const named of to) id(named, "a message", command);
  const how = values["--do"] ?? [];
  if (how.length > 9) throw new Usage("give at most nine --do", command);
  const copy = (values["--copy"] ?? []).map((one) => {
    const [label, ...text] = one.split("::");
    if (!label.trim() || !text.join("::").trim()) {
      throw new Usage('--copy is "<label>::<text>"', command);
    }
    return { label: label.trim(), text: text.join("::") };
  });
  if (copy.length > 5) throw new Usage("give at most five --copy", command);
  const due = single(values, "--due", command);
  const needs = single(values, "--returns", command);
  const helps = single(values, "--returns-optional", command);
  if (needs !== undefined && helps !== undefined) {
    throw new Usage("a card asks for one text: give --returns or --returns-optional", command);
  }
  const record = single(values, "--record", command);
  const optional = Object.entries({
    waits: single(values, "--waits", command),
    link: single(values, "--link", command),
    returns: needs ?? helps,
    returns_optional: helps === undefined ? undefined : true,
    due: due === undefined || /^\d{4}-\d\d-\d\d$/.test(due) ? due : timeOf(due, "--due", command),
  }).filter(([, value]) => value !== undefined);
  const card = {
    kind: "step",
    title,
    why: needed(values, "--why", command),
    ...(how.length ? { how } : {}),
    ...(copy.length ? { copy } : {}),
    ...Object.fromEntries(optional),
    ...(record === undefined ? {} : { record: recordNamed(record, command) }),
  };
  const message = await place.send(readSettings(), "messages", {
    ...(to.length ? { answers: to } : {}),
    cards: [card],
  });
  if (!message) return;
  const [asked] = stepsOf(message).your_steps ?? [];
  print({
    step: asked?.step,
    record,
    thread: message.thread,
    topic: place.topic,
    message: message.id,
    ...warned(message),
    help: [
      "Each answer comes back as a check item with this id. A Done approves nothing.",
      `${SELF} step verified ${asked?.step} --ok "<what you checked>"   after a Done, or --failed "<what you saw>"`,
      `${SELF} step withdraw ${asked?.step}   when it is no longer needed`,
    ],
  });
}

async function stepVerified(args) {
  const command = "step verified";
  const { values, words } = parse(command, args);
  const [of, ...rest] = words;
  id(of, "a step", command);
  if (rest.length) throw new Usage(`unexpected "${rest[0]}": quote the words`, command);
  const ok = single(values, "--ok", command);
  const failed = single(values, "--failed", command);
  if ((ok === undefined) === (failed === undefined)) {
    throw new Usage("give one of --ok and --failed, with what you saw", command);
  }
  const text = ok ?? failed;
  if (!text.trim()) throw new Usage("say what you saw", command);
  const reply = await call(readSettings(), "POST", `/api/bot/steps/${of}/check`, {
    json: { ok: ok !== undefined, text },
  });
  const { id: checked, thread: where, message } = await reply.json();
  print({
    checked,
    thread: where,
    now: ok === undefined ? "open again: it needs the person" : "done",
    ...(ok === undefined
      ? {
          help: [
            `The card shows what you saw, and nobody is notified of it. Say it in the thread too: ${SELF} post ${where} --to ${message} "<what is missing>"`,
          ],
        }
      : {}),
  });
}

async function stepWithdraw(args) {
  const command = "step withdraw";
  const { values, words } = parse(command, args);
  const [of, ...rest] = words;
  id(of, "a step", command);
  if (rest.length) throw new Usage(`unexpected "${rest[0]}"`, command);
  const reason = single(values, "--reason", command);
  const reply = await call(readSettings(), "POST", `/api/bot/steps/${of}/withdraw`, {
    json: reason === undefined ? {} : { reason },
  });
  const { id: withdrawn, thread: where, withdrawn: how } = await reply.json();
  print({ withdrawn, thread: where, reason: how.reason ?? undefined });
}

// ------------------------------------------------------------------------------------- owed

/** What a post said the bot will do, with the ids that settle it, and when each wakes if any does. */
function owedOf(message) {
  const owed = message.cards.flatMap((card) => (card.kind === "owed" ? [card.owed] : []));
  const isTimed = owed.some(({ wakes_at: at }) => at);
  return owed.length
    ? {
        owed: owed.map(({ id: one, what, wakes_at: at }) => ({
          owed: one,
          what,
          ...(isTimed ? { wakes: at ? wakeWords(at) : "" } : {}),
        })),
      }
    : {};
}

/** When a card is to wake, as the server reads it: in the Desk's time zone, which only that knows. */
function wakesGiven(values, flag, command) {
  const given = single(values, flag, command)?.trim();
  if (given !== undefined && !/^\d{4}-\d\d-\d\d([T ]\d\d:\d\d.*)?$/.test(given)) {
    throw new Usage(
      `${flag} is a day, such as 2026-01-09, or a day and a time, such as "2026-01-09 14:30"`,
      command,
    );
  }
  return given;
}

async function owed(args) {
  const command = "owed";
  const { values, words } = parse(command, args);
  const [of, what, ...rest] = words;
  id(of, "a thread", command);
  if (!what?.trim()) throw new Usage("say what you will do", command);
  if (rest.length) throw new Usage("what you will do must be one argument: quote it", command);
  const to = [...new Set(values["--to"])];
  for (const named of to) id(named, "a message", command);
  const waits = single(values, "--waits-on", command);
  const wakes = wakesGiven(values, "--wakes", command);
  const ref = single(values, "--ref", command);
  const reply = await call(readSettings(), "POST", `/api/bot/threads/${of}/owed`, {
    json: {
      what,
      ...(to.length ? { messages: to } : {}),
      ...(waits === undefined ? {} : { waits_on: waits }),
      ...(ref === undefined ? {} : { ref }),
      ...(wakes === undefined ? {} : { wakes_at: wakes }),
    },
  });
  const made = await reply.json();
  const { id: one, thread: where, message } = made;
  print({
    owed: one,
    thread: where,
    message,
    wakes: made.wakes_at ? wakeWords(made.wakes_at) : undefined,
    ...warned(made),
    help: [
      `${SELF} post ${where} --to ${message} --settles ${one} "<what you deliver>"   when it is done`,
      `${SELF} owed drop ${one} --reason "<why>"   when it will not be`,
    ],
  });
}

const settled = ({ id: one, thread: where, state, outcome, delivered, reason }) => ({
  owed: one,
  thread: where,
  state,
  outcome: outcome ?? undefined,
  delivered: delivered ?? undefined,
  reason: reason ?? undefined,
});

async function owedDone(args) {
  const command = "owed done";
  const { values, words } = parse(command, args);
  const [of, ...rest] = words;
  id(of, "an owed card's", command);
  if (rest.length) throw new Usage(`unexpected "${rest[0]}": quote the words`, command);
  const outcome = single(values, "--outcome", command);
  const message = single(values, "--with", command);
  if (!outcome?.trim() && message === undefined) {
    throw new Usage(
      "say what came of it with --outcome, or which message has it with --with",
      command,
    );
  }
  if (message !== undefined) id(message, "a message", command);
  const reply = await call(readSettings(), "POST", `/api/bot/owed/${of}/done`, {
    json: {
      ...(outcome === undefined ? {} : { outcome }),
      ...(message === undefined ? {} : { message }),
    },
  });
  print(settled(await reply.json()));
}

async function owedDrop(args) {
  const command = "owed drop";
  const { values, words } = parse(command, args);
  const [of, ...rest] = words;
  id(of, "an owed card's", command);
  if (rest.length) throw new Usage(`unexpected "${rest[0]}": quote the words`, command);
  const reply = await call(readSettings(), "POST", `/api/bot/owed/${of}/drop`, {
    json: { reason: needed(values, "--reason", command) },
  });
  const one = await reply.json();
  print({
    ...settled(one),
    help: [
      `Nobody is notified of it. Say it in the thread too: ${SELF} post ${one.thread} --to ${one.message} "<why not>"`,
    ],
  });
}

async function owedWake(args) {
  const command = "owed wake";
  const { values, words } = parse(command, args);
  const [of, ...rest] = words;
  id(of, "an owed card's", command);
  if (rest.length) throw new Usage(`unexpected "${rest[0]}": quote the day and time`, command);
  const at = wakesGiven(values, "--at", command);
  if ((at === undefined) === !values["--clear"]) {
    throw new Usage("give one of --at, with a day or a day and a time, and --clear", command);
  }
  const reply = await call(readSettings(), "PUT", `/api/bot/owed/${of}/wake`, {
    json: { at: at ?? null },
  });
  const one = await reply.json();
  print({
    owed: one.id,
    thread: one.thread,
    wakes: one.wakes_at ? wakeWords(one.wakes_at) : "never: you owe it now",
  });
}

/** The workers at it: by name where that is short, and otherwise how many of them run. */
function workersOf({ workers }) {
  const named = workers.map(({ label, state }) => `${label} (${state})`).join("; ");
  if (named.length <= 60) return named;
  return `${workers.filter(({ state }) => state === "running").length}/${workers.length} running`;
}

async function owedList(args) {
  const command = "owed list";
  const values = flagsOnly(command, args);
  const of = single(values, "--thread", command);
  if (of !== undefined) id(of, "a thread", command);
  const query = new URLSearchParams({
    ...(of === undefined ? {} : { thread: of }),
    ...(values["--all"] ? { all: "true" } : {}),
  });
  const reply = await call(readSettings(), "GET", `/api/bot/owed?${query}`);
  const { owed: found } = await reply.json();
  const scheduled = found.filter(({ wakes_at: at }) => at);
  const all = found.filter((one) => !scheduled.includes(one));
  const row = (one) => ({
    what: one.what,
    waits_on: one.waits_on ?? "",
    ref: one.ref ?? "",
    workers: workersOf(one),
    nudged: one.nudged?.number ?? 0,
    chat: one.title,
    reply: `${one.thread} --to ${one.message}`,
  });
  print({
    owed: all.map((one) => ({
      owed: one.id,
      age: ageWords(one.age_ms),
      ...(values["--all"] ? { state: one.state } : {}),
      stale: one.stale_periods > 0,
      ...row(one),
    })),
    ...(scheduled.length
      ? {
          scheduled: scheduled.map((one) => ({
            owed: one.id,
            wakes: wakeWords(one.wakes_at),
            ...row(one),
          })),
        }
      : {}),
    ...(all.some(({ state }) => state === "open")
      ? {
          help: [
            "Work the oldest one that nothing holds up.",
            `${SELF} post <reply> --settles <owed> "<what you deliver>"   when it is done`,
          ],
        }
      : {}),
  });
}

// ------------------------------------------------------------------------------------- done

/** The card of a post that says all is done, with its id. */
function doneOf(message) {
  const found = message.cards.find((card) => card.kind === "done");
  return found ? { done: found.done.id } : {};
}

async function done(args) {
  const command = "done";
  const { values, words } = parse(command, args);
  const [of, summary, ...rest] = words;
  id(of, "a thread", command);
  if (!summary?.trim()) throw new Usage("the summary is missing: say what was done", command);
  if (rest.length) throw new Usage("the summary must be one argument: quote it", command);
  const to = [...new Set(values["--to"])];
  for (const named of to) id(named, "a message", command);
  const did = values["--did"] ?? [];
  if (did.length > 6) throw new Usage("give at most six --did", command);
  const left = values["--left"] ?? [];
  if (left.length > 3) throw new Usage("give at most three --left", command);
  const card = {
    kind: "done",
    summary,
    ...(did.length ? { did } : {}),
    ...(left.length ? { left } : {}),
  };
  const reply = await call(readSettings(), "POST", `/api/bot/threads/${of}/messages`, {
    json: { ...(to.length ? { answers: to } : {}), cards: [card] },
  });
  const message = await reply.json();
  const { done: one } = doneOf(message);
  print({
    done: one,
    thread: message.thread,
    message: message.id,
    ...warned(message),
    help: [
      "Not yet comes back as a check item with this id. When they archive the thread, do not answer that.",
      `${SELF} done withdraw ${one}   when it is not done after all`,
    ],
  });
}

async function doneWithdraw(args) {
  const command = "done withdraw";
  const { values, words } = parse(command, args);
  const [of, ...rest] = words;
  id(of, "the card's", command);
  if (rest.length) throw new Usage(`unexpected "${rest[0]}"`, command);
  const reason = single(values, "--reason", command);
  const reply = await call(readSettings(), "POST", `/api/bot/done/${of}/withdraw`, {
    json: reason === undefined ? {} : { reason },
  });
  const { id: withdrawn, thread: where, withdrawn: how } = await reply.json();
  print({ withdrawn, thread: where, reason: how.reason ?? undefined });
}

// ------------------------------------------------------------------------------------- records

const SHEET = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const RECORD = /^[A-Za-z0-9][A-Za-z0-9._/@+=-]{0,199}$/;

function sheetName(value, command) {
  if (SHEET.test(value ?? "")) return value;
  const what = value ? `"${value}" is not the name of a sheet` : "the sheet is missing";
  throw new Usage(`${what}: lower-case letters, digits, - and _, such as tasks`, command);
}

function recordId(value, command) {
  if (RECORD.test(value ?? "")) return value;
  const what = value ? `"${value}" is not an id the Desk takes` : "the id of the record is missing";
  throw new Usage(`${what}: plain letters, digits and ._/@+=- with no spaces`, command);
}

/** A record as one word, `tasks:renew-the-permit`. */
function recordNamed(given, command) {
  const [sheet, ...rest] = given.split(":");
  if (!rest.length) throw new Usage("--record is <sheet>:<id>", command);
  return { sheet: sheetName(sheet, command), id: recordId(rest.join(":"), command) };
}

/** The sheet and the id a command names as two words. */
function recordWords(words, command) {
  const [sheet, of, ...rest] = words;
  if (rest.length) throw new Usage(`unexpected "${rest[0]}": quote the words`, command);
  return { sheet: sheetName(sheet, command), id: recordId(of, command) };
}

async function recordClosed(args) {
  const command = "record closed";
  const { values, words } = parse(command, args);
  const record = recordWords(words, command);
  const outcome = single(values, "--outcome", command);
  const reply = await call(readSettings(), "POST", "/api/bot/records/closed", {
    json: { ...record, ...(outcome === undefined ? {} : { outcome }) },
  });
  const { card, deprecated } = await reply.json();
  print({ closed: `${record.sheet}:${record.id}`, card: card ?? "none was open", deprecated });
}

async function recordChanged(args) {
  const command = "record changed";
  const { values, words } = parse(command, args);
  const record = recordWords(words, command);
  const title = needed(values, "--title", command);
  const reply = await call(readSettings(), "POST", "/api/bot/records/changed", {
    json: { ...record, title },
  });
  const { card, deprecated } = await reply.json();
  print({
    changed: `${record.sheet}:${record.id}`,
    title,
    card: card ?? "none is open",
    deprecated,
  });
}

async function recordLink(args) {
  const command = "record link";
  const { values, words } = parse(command, args);
  const record = recordWords(words, command);
  const of = id(single(values, "--thread", command), "a thread", command);
  const given = single(values, "--message", command);
  const message = given === undefined ? undefined : id(given, "a message", command);
  const reply = await call(readSettings(), "POST", "/api/bot/records/link", {
    json: { ...record, thread: of, ...(message ? { message } : {}) },
  });
  const { listed, deprecated } = await reply.json();
  print({
    linked: `${record.sheet}:${record.id}`,
    thread: of,
    message,
    listed: listed ? "yes" : "no: the next records sync that names it puts it in the list",
    deprecated,
    help: ["Write the thread and the message onto your own record as well."],
  });
}

async function recordUnlink(args) {
  const command = "record unlink";
  const record = recordWords(parse(command, args).words, command);
  const reply = await call(readSettings(), "POST", "/api/bot/records/unlink", { json: record });
  const { unlinked, deprecated } = await reply.json();
  print({
    record: `${record.sheet}:${record.id}`,
    now: unlinked ? "belongs to no thread" : "belonged to no thread already",
    deprecated,
  });
}

async function recordsSync(args) {
  const command = "records sync";
  const values = flagsOnly(command, args);
  const sheet = sheetName(single(values, "--sheet", command), command);
  const path = needed(values, "--file", command);
  const text = readFileSync(path === "-" ? 0 : ownFile(path, botRoot(), command), "utf8");
  let records;
  try {
    records = JSON.parse(text);
  } catch (error) {
    throw new Usage(`${path} is not JSON: ${error.message.split("\n")[0]}`, command);
  }
  if (!Array.isArray(records)) throw new Usage(`${path} does not hold an array`, command);
  const reply = await call(readSettings(), "PUT", `/api/bot/records/${sheet}`, {
    json: { records },
  });
  const told = await reply.json();
  const dropped = told.dropped ?? [];
  print({
    sheet,
    records: told.records,
    told_at: told.told_at,
    deprecated: told.deprecated,
    ...(dropped.length
      ? { dropped, help: ["All the rest was taken. Put the link right on your own record."] }
      : {}),
  });
}

async function recordsList(args) {
  const command = "records list";
  const values = flagsOnly(command, args);
  const sheet = single(values, "--sheet", command);
  const query = sheet === undefined ? "" : `?sheet=${sheetName(sheet, command)}`;
  const reply = await call(readSettings(), "GET", `/api/bot/records${query}`);
  const { sheets } = await reply.json();
  print({
    sheets: sheets.map((one) => ({
      sheet: one.sheet,
      told_at: one.told_at,
      records: one.records.length,
    })),
    records: sheets.flatMap((one) =>
      one.records.map((record) => ({
        record: `${one.sheet}:${record.id}`,
        title: record.title,
        due: record.due ?? "",
        shown: record.card ? `card ${record.card.id}` : record.sent ? "sent" : "row",
        thread: record.thread?.id ?? "",
        message: record.thread?.message ?? "",
        note: record.note ?? "",
      })),
    ),
    ...(sheets.length ? {} : { help: [`${SELF} records sync --sheet tasks --file <json>`] }),
  });
}

/**
 * What the server says of the mapping and the definitions as they are in this checkout, whether they are
 * committed or not. The server has the one check, so this and `status` cannot differ. Null: it is an app
 * from before there were contracts.
 */
async function checkMapping(root, settings) {
  const dir = join(root, ".gitsheets");
  const names = existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith(".toml")) : [];
  const sheets = Object.fromEntries(
    names.map((name) => [name.slice(0, -5), readFileSync(join(dir, name), "utf8")]),
  );
  try {
    const reply = await call(settings, "POST", "/api/bot/contracts/check", {
      json: {
        ...(settings.contracts === undefined ? {} : { contracts: settings.contracts }),
        sheets,
      },
    });
    return (await reply.json()).contracts;
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

async function contracts(args) {
  const { words } = parse("contracts", args);
  if (words.length) throw new Usage(`unexpected "${words[0]}"`, "contracts");
  const { root, settings } = needBot("contracts");
  const found = await checkMapping(root, settings);
  if (!found) throw new DeskError("NOT_FOUND", "the app is older than this skill: update it");
  const wrong = found.filter(({ state }) => state === "wrong").length;
  print({
    contracts: found.map(({ contract, sheet, state, says }) => ({
      contract,
      sheet: sheet ?? "",
      state,
      says,
    })),
    help: [
      "This is how your checkout is. The server reads what was pushed: status says how that is.",
      ...(wrong
        ? [`what each needs: ${quoted(tidy(join(SKILL, "references/contracts.md")))}`]
        : []),
    ],
  });
  if (wrong) process.exitCode = 1;
}

// ------------------------------------------------------------------------------------- approval

const WHERE_OFF =
  "Ask in the thread in plain words, and take the yes where the rule card says approvals count. An answer on this Desk is not one.";
const fingerprintOf = (body) => `sha256:${createHash("sha256").update(body).digest("hex")}`;

/** A time as the server takes it, from a time or from how long from now. */
function timeOf(given, flag, command) {
  const ahead = /^([1-9]\d{0,3})([hd])$/.exec(given);
  if (ahead) {
    const hours = Number(ahead[1]) * (ahead[2] === "d" ? 24 : 1);
    return new Date(Date.now() + hours * 3_600_000).toISOString();
  }
  // Without a zone it would mean another moment on another host.
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d.*(Z|[+-]\d\d:\d\d)$/.test(given) || !Date.parse(given)) {
    throw new Usage(`${flag} is a time with its zone, or a number with h or d`, command);
  }
  return new Date(given).toISOString();
}

async function approvalRequest(args) {
  const command = "approval request";
  const { values, words } = parse(command, args);
  const [thread, text, ...rest] = words;
  const place = placeOf(thread, values, command);
  if (rest.length) throw new Usage("the text must be one argument: quote it", command);
  const to = [...new Set(values["--to"])];
  for (const named of to) id(named, "a message", command);
  const why = single(values, "--why", command);
  if (!why?.trim()) throw new Usage("say why now, with --why", command);
  const given = (values["--action"] ?? []).map((one) => object(one, "--action", command));
  if (given.length === 0) throw new Usage("name at least one --action", command);
  const waits = single(values, "--waits", command);
  const ends = single(values, "--ends", command);
  const until = ends === undefined ? undefined : timeOf(ends, "--ends", command);

  const root = botRoot();
  // What is shown gets its fingerprint from the server, which refuses another one for it.
  const ready = given.map(({ file: path, show, ...action }) => {
    if (typeof action.line !== "string" || !action.line.trim()) {
      throw new Usage("each --action needs line", command);
    }
    if (path === undefined)
      return { action: show === undefined ? action : { ...action, show: { text: String(show) } } };
    if (show !== undefined) throw new Usage("an action takes show or file, not both", command);
    const real = ownFile(String(path), root, command);
    return { action, name: basename(real), body: readFileSync(real) };
  });
  const settings = readSettings(root);
  const actions = [];
  for (const { action, name, body } of ready) {
    actions.push(body ? { ...action, show: { file: await upload(settings, name, body) } } : action);
  }
  const request = await place.send(settings, "approvals", {
    ...(to.length ? { answers: to } : {}),
    ...(text === undefined ? {} : { text }),
    why,
    ...(waits === undefined ? {} : { waits }),
    ...(until ? { ends: until } : {}),
    actions,
  });
  if (!request) return;
  print({
    requested: request.id,
    thread: request.thread,
    topic: place.topic,
    message: request.message,
    ends: request.ends,
    actions: request.actions.map(({ id: number, line, fingerprint = "" }) => ({
      action: number,
      line,
      fingerprint,
    })),
    ...(request.note ? { note: request.note } : {}),
    help: [
      "The answer comes back as a check item. Do none of this before it does.",
      `${SELF} approval claim ${request.id} 1   right before action 1, with --fingerprint, --file or --text for an action that has a fingerprint`,
    ],
  });
}

/** The fingerprint given, or that of the file or the text given. */
function givenFingerprint(values, command) {
  const fingerprint = single(values, "--fingerprint", command);
  const path = single(values, "--file", command);
  const text = single(values, "--text", command);
  if ([fingerprint, path, text].filter((given) => given !== undefined).length > 1) {
    throw new Usage("give one of --fingerprint, --file and --text", command);
  }
  if (fingerprint === "") throw new Usage("--fingerprint is empty", command);
  if (text !== undefined) return fingerprintOf(text);
  if (path === undefined) return fingerprint;
  return fingerprintOf(readFileSync(ownFile(path, botRoot(), command)));
}

/** Where the server is: as the bot's settings say, or for a guard only as it says itself. */
function approvalServer(values, command) {
  const socket = single(values, "--socket", command);
  const owner = single(values, "--expect-owner", command);
  if (socket === undefined && owner === undefined) return readSettings();
  if (!socket || !owner) throw new Usage("--socket and --expect-owner go together", command);
  return guardedSettings(socket, owner);
}

/** What `approval check` and `approval claim` ask about: one action of a request. */
function approvalQuestion(command, args) {
  const { values, words } = parse(command, args);
  const [request, action, ...rest] = words;
  if (rest.length || !action) throw new Usage("name a request and one action", command);
  id(request, "a request", command);
  const required = single(values, "--require-mode", command);
  if (required !== undefined && !["plain", "separate"].includes(required)) {
    throw new Usage("--require-mode is plain or separate", command);
  }
  // Before the socket, since a guard leaves this directory for the socket's.
  const fingerprint = givenFingerprint(values, command);
  return {
    json: {
      request,
      action,
      ...(fingerprint ? { fingerprint } : {}),
      ...(required ? { require_mode: required } : {}),
    },
    settings: approvalServer(values, command),
  };
}

/** A yes that is weaker than what was asked for is a no, whatever the server made of the question. */
const strongEnough = (verdict, { require_mode: required }) =>
  required === "separate" && verdict?.ok === true && verdict.mode !== "separate"
    ? {
        ok: false,
        code: "weaker_mode",
        reason: "The Desk did not say that this yes is of mode separate, which is required.",
        mode: verdict.mode,
      }
    : verdict;

function printNo(verdict) {
  const off = verdict?.code === "off";
  print({
    approved: false,
    code: String(verdict?.code ?? "unknown").toUpperCase(),
    reason: verdict?.reason ?? "the Desk gave no yes",
    mode: verdict?.mode,
    help: [
      off
        ? `Do not do it. ${WHERE_OFF}`
        : verdict?.code === "weaker_mode"
          ? "Do not do it. Asking again does not help while the Desk is in plain mode: tell the person."
          : "Do not do it. Ask with approval request when it is still wanted.",
    ],
  });
  process.exitCode = 4;
}

const described = ({ approval, action, line, mode }) => ({ approval, action, line, mode });

async function approvalCheck(args) {
  const { json, settings } = approvalQuestion("approval check", args);
  const reply = await call(settings, "POST", "/api/bot/approvals/check", { json });
  const verdict = strongEnough(await reply.json(), json);
  if (verdict?.ok !== true || !ID.test(verdict.approval ?? "")) return printNo(verdict);
  return print({
    stands: true,
    ...described(verdict),
    help: [
      "This took nothing and is not the yes to act on. Right before the action: approval claim",
    ],
  });
}

async function approvalClaim(args) {
  const { json, settings } = approvalQuestion("approval claim", args);
  const reply = await call(settings, "POST", "/api/bot/approvals/claim", { json });
  const verdict = strongEnough(await reply.json(), json);
  // Only these words are a yes. Anything else, from whatever version of the app, is not.
  const yes =
    verdict?.ok === true && ID.test(verdict.approval ?? "") && ID.test(verdict.claim ?? "");
  if (!yes) return printNo(verdict);
  return print({
    approved: true,
    claim: verdict.claim,
    ...described(verdict),
    help: [
      `${SELF} approval used ${verdict.claim} --outcome "<what came of it>"   right after it, with --failed when it failed`,
    ],
  });
}

async function approvalUsed(args) {
  const command = "approval used";
  const { values, words } = parse(command, args);
  const [claim, ...rest] = words;
  id(claim, "a claim", command);
  if (rest.length) throw new Usage(`unexpected "${rest[0]}"`, command);
  const outcome = single(values, "--outcome", command);
  if (!outcome?.trim()) throw new Usage("say what came of it, with --outcome", command);
  const fingerprint = givenFingerprint(values, command);
  const settings = approvalServer(values, command);
  const reply = await call(settings, "POST", "/api/bot/approvals/used", {
    json: {
      claim,
      ...(fingerprint ? { fingerprint } : {}),
      ok: values["--failed"] !== true,
      outcome,
    },
  });
  const done = await reply.json();
  print({
    recorded: done.claim,
    approval: done.approval,
    now: "spent",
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

// ------------------------------------------------------------------------------------- work

/** A value a command cannot do without. */
function needed(values, flag, command) {
  const value = single(values, flag, command);
  if (!value?.trim()) throw new Usage(`${flag} is missing`, command);
  return value;
}

/** The arguments of a command that takes flags alone. */
function flagsOnly(command, args) {
  const { values, words } = parse(command, args);
  if (words.length) throw new Usage(`unexpected "${words[0]}": quote it`, command);
  return values;
}

/** The cards of what you owe that `--owed` names, each once. */
function owedNamed(values, command) {
  const named = [...new Set(values["--owed"])];
  if (!named.length) throw new Usage("--owed is missing", command);
  for (const one of named) id(one, "an owed card's", command);
  return named;
}

/** The pull requests and issues that `--pr` names, by their addresses, each once. */
const itemsNamed = (values, command) => [
  ...new Set(
    (values["--pr"] ?? []).map((one) => {
      const address = itemAddress(one);
      if (!address) {
        throw new Usage(`"${one}" is not owner/repository#number or its address`, command);
      }
      return address;
    }),
  ),
];

/** What a worker is linked to: what you owe, its pull requests, and its branch. */
function linksNamed(values, command) {
  const repo = single(values, "--repo", command);
  const branch = single(values, "--branch", command);
  if ((repo === undefined) !== (branch === undefined)) {
    throw new Usage("--repo and --branch go together", command);
  }
  const references = itemsNamed(values, command);
  return {
    ...(values["--owed"] ? { owed: owedNamed(values, command) } : {}),
    ...(references.length ? { references } : {}),
    ...(repo === undefined ? {} : { repo, branch }),
  };
}

const itemsOf = (work) =>
  work.references.map(({ repo, number }) => `${repo}#${number}`).join(" ") || undefined;
const branchOf = ({ repo, branch }) => (branch ? `${repo} ${branch}` : undefined);

const owedFor = (work) => work.for.map(({ id: one }) => one).join(" ");

async function workStart(args) {
  const command = "work start";
  const { values, words } = parse(command, args);
  const [of, ...rest] = words;
  id(of, "a thread", command);
  if (rest.length) throw new Usage(`unexpected "${rest[0]}": quote the label`, command);
  const to = single(values, "--to", command);
  if (to !== undefined) id(to, "a message", command);
  const kind = single(values, "--kind", command);
  const reply = await call(readSettings(), "POST", `/api/bot/threads/${of}/work`, {
    json: {
      ...(to === undefined ? {} : { message: to }),
      label: needed(values, "--label", command),
      ...(kind === undefined ? {} : { kind }),
      ref: needed(values, "--ref", command),
      ...linksNamed(values, command),
    },
  });
  const { work, repeated, reopened } = await reply.json();
  print({
    work: work.id,
    thread: work.thread,
    message: work.message,
    state: work.state,
    owed: owedFor(work) || undefined,
    references: itemsOf(work),
    branch: branchOf(work),
    already_open: repeated || undefined,
    reopened: reopened || undefined,
  });
}

/** Says, or takes back, what a worker is for and which pull requests it has. */
const workLinks = (what) => async (args) => {
  const command = `work ${what}`;
  const values = flagsOnly(command, args);
  const ref = needed(values, "--ref", command);
  const links = linksNamed(values, command);
  if (Object.keys(links).length === 0) {
    const branch = what === "link" ? ", or --repo with --branch" : "";
    throw new Usage(`give --owed or --pr${branch}`, command);
  }
  const reply = await call(readSettings(), "POST", `/api/bot/work/${what}`, {
    json: { ref, ...links },
  });
  const { work } = await reply.json();
  print({
    work: work.id,
    state: work.state,
    owed: owedFor(work),
    references: itemsOf(work),
    branch: branchOf(work),
  });
};

async function workEvent(args) {
  const command = "work event";
  const values = flagsOnly(command, args);
  const ref = needed(values, "--ref", command);
  const said = ["step", "state", "link"].flatMap((name) => {
    const value = single(values, `--${name}`, command);
    return value === undefined ? [] : [[name, value]];
  });
  if (said.length === 0) throw new Usage("give --step, --state or --link", command);
  const work = await reportWork(readSettings(), { ref, ...Object.fromEntries(said) });
  if (!work) {
    console.error(`no work is open under ${ref}: nothing was done`);
    return;
  }
  print({ work: work.id, state: work.state, steps: work.steps });
}

async function workEnd(args) {
  const command = "work end";
  const values = flagsOnly(command, args);
  const ref = needed(values, "--ref", command);
  const state = needed(values, "--state", command);
  const outcome = single(values, "--outcome", command);
  const work = await endWork(readSettings(), {
    ref,
    state,
    ...(outcome === undefined ? {} : { outcome }),
  });
  print({ work: work.id, state: work.state, outcome: work.outcome ?? undefined });
}

async function workList(args) {
  const command = "work list";
  const { words } = parse(command, args);
  if (words.length > 1) throw new Usage("one thread at a time, or none for all", command);
  const [of] = words;
  if (of !== undefined) id(of, "a thread", command);
  const reply = await call(readSettings(), "GET", `/api/bot/work${of ? `?thread=${of}` : ""}`);
  const { work } = await reply.json();
  print({
    work: work.map((one) => ({
      ref: one.ref,
      thread: one.thread,
      label: one.label,
      state: one.state,
      waits_on: one.waits_on ?? "",
      started: one.started_at,
      last: one.last_at,
      steps: one.steps,
      owed: owedFor(one),
      references: itemsOf(one) ?? "",
      branch: branchOf(one) ?? "",
    })),
    ...(work.length
      ? { help: [`${SELF} work end --ref <ref> --state stopped   for one that no longer runs`] }
      : {}),
  });
}

// --------------------------------------------------------------------------------- thread, file

/** What stands in for the words of a message that is only cards. */
function cardWords([card]) {
  if (!card) return "";
  if (card.kind === "ask") return `(asked: ${card.ask.text})`;
  if (card.kind === "decisions") return `(to confirm: ${card.decisions.title})`;
  if (card.kind === "step") return `(a step for the person: ${card.step.title})`;
  if (card.kind === "owed") return `(you owe: ${card.owed.what})`;
  if (card.kind === "done") return `(all done: ${card.done.summary})`;
  if (card.kind === "reference") {
    const { repo, number, state } = card.reference;
    return `(${repo}#${number}, ${state})`;
  }
  if (card.kind === "started") return `(you started thread:${card.thread})`;
  if (card.kind === "work") return `(work: ${card.work.label}, ${card.work.state})`;
  if (card.kind !== "approval") return "(a card)";
  const { id: request, answer, why } = card.request;
  return `(approval request ${request}, ${answer ? "answered" : "not answered yet"}: ${why})`;
}

/** How an ask stands, in a few words that a row can hold. */
function askWords({ id: ask, answer, withdrawn }) {
  if (withdrawn) return `${ask} withdrawn`;
  if (!answer) return `${ask} open`;
  const said = [answer.chosen.join("+"), answer.words && `“${answer.words}”`].filter(Boolean);
  const other = answer.in_message ? " in the thread" : ": none of them";
  return `${ask} answered${said.length ? `: ${said.join(" ")}` : other}`;
}

/** The same of decisions to confirm. */
function decisionsWords({ id: of, items, answer, withdrawn }) {
  if (withdrawn) return `${of} withdrawn`;
  if (!answer) return `${of} open`;
  return `${of} answered: ${decisionsSaid(items, answer)}`;
}

/** The same of a step for the person. */
function stepWords({ id: step, answers, withdrawn, record }) {
  const last = answers.at(-1);
  if (record?.closed) return `${step} done outside the Desk`;
  if (withdrawn) return `${step} withdrawn`;
  if (!last) return `${step} open`;
  const said = last.words ? ` “${last.words}”` : "";
  if (last.answer === "cant") return `${step} cannot be done:${said}`;
  if (last.answer === "later") {
    return `${step} ${Date.parse(last.until) > Date.now() ? "put off until" : "open, after"} ${last.day}`;
  }
  const value = last.value ? `, ${last.value}` : "";
  const check = last.check
    ? last.check.ok
      ? `checked: ${last.check.text}`
      : `open again: ${last.check.text}`
    : "not checked by you yet";
  return `${step} said done${value}${said}, ${check}`;
}

/** The same of what the bot owes. */
function owedWords({ id: one, state, what, outcome, delivered, reason }) {
  if (state === "open") return `${one} open: ${what}`;
  return `${one} ${state}${outcome || reason ? `: ${outcome ?? reason}` : ` with ${delivered}`}`;
}

/** The same of a card that says all is done. */
function doneWords({ id: one, answer, withdrawn }) {
  if (withdrawn) return `${one} withdrawn${withdrawn.reason ? `: ${withdrawn.reason}` : ""}`;
  if (!answer) return `${one} open`;
  if (answer.answer === "archived") return `${one} answered: archived`;
  return `${one} answered: not yet${answer.words ? ` “${answer.words}”` : ""}`;
}

/** What a thread is called and who set it, as the commands print it. */
const named = ({ id: of, title, title_by: titleBy, icon, icon_by: iconBy }) => ({
  thread: of,
  title,
  title_by: titleBy,
  icon: icon ?? "",
  icon_by: iconBy,
});

async function threadTitle(args) {
  const command = "thread title";
  const { values, words } = parse(command, args);
  const [of, ...rest] = words;
  id(of, "a thread", command);
  if (rest.length) throw new Usage("the title goes with --title, quoted", command);
  const title = single(values, "--title", command);
  const icon = single(values, "--icon", command);
  const clear = values["--clear-icon"] === true;
  if (title === undefined && icon === undefined && !clear) {
    throw new Usage("give --title, --icon or --clear-icon", command);
  }
  if (icon !== undefined && clear) throw new Usage("give --icon or --clear-icon", command);
  const reply = await call(readSettings(), "PATCH", `/api/bot/threads/${of}`, {
    json: {
      ...(title === undefined ? {} : { title }),
      ...(icon === undefined ? {} : { icon }),
      ...(clear ? { icon: null } : {}),
    },
  });
  print(named(await reply.json()));
}

/** What the commands that archive a thread and move it back print. */
const filed = ({ id: of, title, archived }) => ({
  thread: of,
  title,
  archived: archived ? archived.by : "",
  ...(archived ? { at: archived.at, reason: archived.reason ?? undefined } : {}),
});

async function threadArchive(args) {
  const command = "thread archive";
  const { values, words } = parse(command, args);
  const [of, ...rest] = words;
  id(of, "a thread", command);
  if (rest.length) throw new Usage("the reason goes with --reason, quoted", command);
  const reason = single(values, "--reason", command);
  const reply = await call(readSettings(), "PUT", `/api/bot/threads/${of}/archived`, {
    json: reason === undefined ? {} : { reason },
  });
  print(filed(await reply.json()));
}

async function threadUnarchive(args) {
  const command = "thread unarchive";
  const { words } = parse(command, args);
  if (words.length > 1) throw new Usage("one thread at a time", command);
  const of = id(words[0], "a thread", command);
  const reply = await call(readSettings(), "DELETE", `/api/bot/threads/${of}/archived`);
  print(filed(await reply.json()));
}

/** A number of rows, as `--limit` gives it. */
function limitOf(values, usual, command) {
  const limit = single(values, "--limit", command) ?? usual;
  if (!/^[1-9]\d{0,2}$/.test(limit) || Number(limit) > 200) {
    throw new Usage("--limit is a number from 1 to 200", command);
  }
  return Number(limit);
}

async function threads(args) {
  const command = "threads";
  const { values, words } = parse(command, args);
  if (words.length) throw new Usage(`unexpected "${words[0]}"`, command);
  const limit = limitOf(values, "30", command);
  const { "--archived": only, "--all": both } = values;
  if (only && both) throw new Usage("give --archived or --all", command);
  const which = only ? "&archived=only" : both ? "&archived=with" : "";
  const reply = await call(readSettings(), "GET", `/api/bot/threads?limit=${limit}${which}`);
  const { threads: all } = await reply.json();
  print({
    threads: all.map((one) => ({
      ...named(one),
      last: one.updated_at,
      needs_person: one.needs,
      workers: one.work,
      you_owe: one.owes,
      archived: one.archived?.by ?? "",
      started_by: one.started_by,
      topic: one.topic ?? "",
    })),
  });
}

async function thread(args) {
  const { values, words } = parse("thread", args);
  if (words.length > 1) throw new Usage("one thread at a time", "thread");
  const [of] = words;
  id(of, "a thread", "thread");
  const limit = limitOf(values, "20", "thread");
  const reply = await call(readSettings(), "GET", `/api/threads/${of}/messages?limit=${limit}`);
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
      text: text || cardWords(message.cards),
      files: message.files.map((file) => `${file.id} ${file.name}`).join("; "),
      page: message.page?.title ?? "",
    };
  });
  // A column of its own, and only in a chat that has any.
  const asks = messages.map(({ cards }) =>
    cards.flatMap((card) => (card.kind === "ask" ? [askWords(card.ask)] : [])).join("; "),
  );
  if (asks.some(Boolean)) rows.forEach((row, i) => (row.asks = asks[i]));
  const confirmed = messages.map(({ cards }) =>
    cards
      .flatMap((card) => (card.kind === "decisions" ? [decisionsWords(card.decisions)] : []))
      .join("; "),
  );
  if (confirmed.some(Boolean)) rows.forEach((row, i) => (row.decisions = confirmed[i]));
  const from = messages.map(({ record }) => (record ? `${record.sheet}:${record.id}` : ""));
  if (from.some(Boolean)) rows.forEach((row, i) => (row.started_from = from[i]));
  const pads = messages.map(({ pad }) => pad?.key ?? "");
  if (pads.some(Boolean)) rows.forEach((row, i) => (row.from_pad = pads[i]));
  const steps = messages.map(({ cards }) =>
    cards.flatMap((card) => (card.kind === "step" ? [stepWords(card.step)] : [])).join("; "),
  );
  if (steps.some(Boolean)) rows.forEach((row, i) => (row.your_steps = steps[i]));
  const promised = messages.map(({ cards }) =>
    cards.flatMap((card) => (card.kind === "owed" ? [owedWords(card.owed)] : [])).join("; "),
  );
  if (promised.some(Boolean)) rows.forEach((row, i) => (row.you_owe = promised[i]));
  const finished = messages.map(({ cards }) =>
    cards.flatMap((card) => (card.kind === "done" ? [doneWords(card.done)] : [])).join("; "),
  );
  if (finished.some(Boolean)) rows.forEach((row, i) => (row.all_done = finished[i]));
  const started = messages.map(({ cards }) =>
    cards.flatMap((card) => (card.kind === "started" ? [card.thread] : [])).join(" "),
  );
  if (started.some(Boolean)) rows.forEach((row, i) => (row.started_threads = started[i]));
  const help = [];
  if (cut) help.push(`${SELF} thread ${of} --full   shows the ${cut} cut messages whole`);
  if (earlier) help.push(`${SELF} thread ${of} --limit 200   shows earlier messages too`);
  if (rows.some((row) => row.files)) help.push(`${SELF} file <attachment>   downloads a file`);
  print({ thread: of, messages: rows, ...(help.length ? { help } : {}) });
}

// ------------------------------------------------------------------------------------- pads

const isDay = (given) => /^\d{4}-\d\d-\d\d$/.test(given ?? "");

/** The key of a pad, from a day, the id of an event's pad, or the key itself. */
function padKey(given, command) {
  if (isDay(given)) return `day:${given}`;
  if (/^day:\d{4}-\d\d-\d\d$|^event:[\w-]+$/.test(given ?? "")) return given;
  if (/^[\w-]+--[\w-]+$/.test(given ?? "")) return `event:${given}`;
  throw new Usage(
    `${given ? `"${given}" is not` : "missing"} a day, such as 2026-01-09, or the key of an event's pad`,
    command,
  );
}

const padRow = ({ key, day, event, lines, open_todos: todos, saved_at: saved }) => ({
  key,
  day,
  title: event?.title ?? "",
  lines,
  open_todos: todos,
  saved_at: saved,
});

async function padsRead(args) {
  const command = "pads read";
  const { words } = parse(command, args);
  const [of, ...rest] = words;
  const key = padKey(of, command);
  if (rest.length) throw new Usage(`unexpected "${rest[0]}"`, command);
  const path = `/api/bot/pads/${encodeURIComponent(key)}`;
  const { pad } = await (await call(readSettings(), "GET", path)).json();
  if (pad.version === null) {
    print({ key, saved: false, about: "Nothing was ever written there." });
    return;
  }
  const { title, annotations } = pad.event ?? {};
  print({ ...padRow(pad), title, annotations, body: pad.body });
}

async function padsList(args) {
  const command = "pads list";
  const { values, words } = parse(command, args);
  if (words.length) throw new Usage(`unexpected "${words[0]}"`, command);
  const from = needed(values, "--from", command);
  const to = single(values, "--to", command) ?? from;
  if (!isDay(from) || !isDay(to)) {
    throw new Usage("--from and --to are days, such as 2026-01-09", command);
  }
  const query = new URLSearchParams({ from, to });
  const { pads } = await (await call(readSettings(), "GET", `/api/bot/pads?${query}`)).json();
  let cut = 0;
  const rows = pads.map((pad) => {
    const letters = [...pad.body];
    const long = !values["--full"] && letters.length > CUT;
    if (long) cut += 1;
    return { ...padRow(pad), body: long ? `${letters.slice(0, CUT).join("")}…` : pad.body };
  });
  print({
    pads: rows,
    ...(cut ? { help: [`${cut} cut at ${CUT} characters: add --full, or pads read <key>`] } : {}),
  });
}

async function padsTodos(args) {
  const command = "pads todos";
  const { words } = parse(command, args);
  if (words.length) throw new Usage(`unexpected "${words[0]}"`, command);
  const { todos } = await (await call(readSettings(), "GET", "/api/bot/pads/todos")).json();
  print({
    todos: todos.map(({ day, key, title = "", line, text }) => ({ day, key, title, line, text })),
  });
}

async function padsAdd(args) {
  const command = "pads add";
  const { values, words } = parse(command, args);
  const [of, ...rest] = words;
  const key = padKey(of, command);
  if (rest.length) throw new Usage(`unexpected "${rest[0]}": each line goes with --line`, command);
  const lines = values["--line"] ?? [];
  if (!lines.length) throw new Usage("nothing to add: give --line", command);
  const todo = values["--todo"] === true;
  const path = `/api/bot/pads/${encodeURIComponent(key)}/lines`;
  const json = { lines: lines.map((text) => ({ text, todo })) };
  const added = await (await call(readSettings(), "POST", path, { json })).json();
  const waits = added.waits_for;
  print({
    key,
    lines: added.lines,
    state: waits ? "waiting" : "added",
    about: waits
      ? `The person is editing this pad in ${waits}. The lines come with their next save, or when they stop. Do not add them again.`
      : "They are at the end of the pad, each marked as yours.",
  });
}

async function padsAnnotate(args) {
  const command = "pads annotate";
  const { values, words } = parse(command, args);
  const [event, ...rest] = words;
  if (!event)
    throw new Usage("missing the event: its id at Google, or the key of its pad", command);
  if (rest.length) {
    throw new Usage(`unexpected "${rest[0]}": quote it, as in --set "room=3B"`, command);
  }
  const set = (values["--set"] ?? []).map((given) => {
    const at = given.indexOf("=");
    if (at < 1) throw new Usage(`--set takes <label>=<value>, and not "${given}"`, command);
    return { label: given.slice(0, at).trim(), value: given.slice(at + 1).trim() };
  });
  const unset = values["--unset"] ?? [];
  if (!set.length && !unset.length)
    throw new Usage("nothing to do: give --set or --unset", command);
  const calendar = single(values, "--calendar", command);
  const json = { event, ...(calendar ? { calendar } : {}), set, unset };
  const path = "/api/bot/pads/annotations";
  const { key, day, annotations, made } = await (
    await call(readSettings(), "POST", path, { json })
  ).json();
  print({
    key,
    day,
    annotations,
    about: made
      ? "The event had no pad. It has a blank one now, which shows these above it."
      : "The pad shows these above its lines, and nothing else of it has changed.",
  });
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

// ------------------------------------------------------------------------------ install

function needBot(command) {
  const root = botRoot();
  if (!existsSync(join(root, "opsbot.json"))) {
    throw new Usage(`no opsbot.json in ${root}: run this from the bot's checkout`, command);
  }
  return { root, settings: readSettings(root) };
}

/** A server with a user of its own has a unit of its own too, which is not the bot's to run. */
const NOT_APART = ["monitor.d/40-desk-server"];
/** Pushes the pads that are in the bot's checkout. Where they are in the server's clone it is retired. */
const PUSH_PADS = "cycle.d/end/90-desk-pads";
const piecesFor = ({ separate, pads }) => [
  ...PIECES.filter((piece) => !separate || !NOT_APART.includes(piece)),
  ...(pads ? [PUSH_PADS] : []),
];
const retiredFor = ({ pads }) => [...RETIRED].filter(([piece]) => !pads || piece !== PUSH_PADS);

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

/** Takes away what an earlier skill installed and this one has no use for. */
function retire(root, settings, dry) {
  return retiredFor(settings).flatMap(([piece, sum]) => {
    const at = join(root, "opsbot.d", piece);
    if (!existsSync(at)) return [];
    if (createHash("sha256").update(readFileSync(at)).digest("hex") !== sum) {
      return [{ piece, result: "left: it does nothing any more and was changed. Remove it" }];
    }
    if (!dry) rmSync(at);
    return [{ piece, result: dry ? "would remove" : "removed: it does nothing any more" }];
  });
}

async function install(args) {
  const { values, words } = parse("install", args);
  if (words.length) throw new Usage(`install takes no "${words[0]}"`, "install");
  const { root, settings } = needBot("install");
  let script = "";
  try {
    if (settings.separate) script = setupScript(settings);
  } catch (error) {
    throw new DeskError("BAD_SETTINGS", error.message);
  }
  const dry = values["--dry-run"] === true;
  if (settings.contracts !== undefined) {
    // Without a server there is nothing to ask, and the first install comes before there is one.
    const found = await checkMapping(root, settings).catch(() => null);
    const wrong = (found ?? []).filter(({ state }) => state === "wrong");
    if (wrong.length) {
      throw new DeskError(
        "CONTRACT_UNFIT",
        `nothing was installed. ${wrong.map(({ says }) => says).join(" ")}`,
      );
    }
    console.log(
      found
        ? found.map(({ says }) => says).join("\n")
        : "The mapping of the contracts was not checked, because the server did not say. status does it.",
    );
  }
  const pieces = piecesFor(settings).map((piece) => {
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
  print({ installed: [...pieces, ...retire(root, settings, dry)] });
  if (settings.separate) {
    const left = leftOut(settings);
    console.log(`
streams.desk.approvals is separate: the Desk runs as a user of its own. The person sets that up. Show them
the script below and "Turn approvals on" in SKILL.md. Do not run it yourself, not even in part.

${script}
In opsbot.json, wake.files needs {"file": "${settings.wakeFileSetting}", "inputs": ["24-desk"]}.
The Desk's socket for the bot is ${PLACES.bot}. These scripts use no other.${
      left.length
        ? `\nLeft out of streams.desk.env, because the script does not take them: ${left.join(", ")}.`
        : ""
    }
Then: ${CORE} infra install, and ${SELF} status.`);
    return;
  }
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

/** Whether approvals count here. Off is a state like any other until the deployment wants them on. */
function approvalsNow({ approvals }, chosen) {
  if (!approvals?.mode) return [false, "the app is older than this skill: update it"];
  if (chosen && approvals.mode !== chosen) {
    return [false, `the server has them ${approvals.mode}, and streams.desk says ${chosen}`];
  }
  if (approvals.on) return [true, `on, in ${approvals.mode} mode: ${approvals.means}`];
  const why = approvals.reasons.join(" ");
  return approvals.wanted
    ? [false, `off: ${why}`]
    : [true, `off, so nothing on the Desk is an approval: ${why}`];
}

const TOKEN_WORDS = {
  accepted: "accepted",
  refused: "not accepted",
  unused: "not used yet",
  unreadable: "of no use",
};

/** Whether the state of pull requests is read, and whose tokens GitHub takes. */
function readingNow({ reading, problem, checks, tokens = [] }) {
  const isNamed = tokens.length > 1 || tokens.some(({ of }) => of !== "the default");
  const list = tokens.map(({ of, state }) => `${of} ${TOKEN_WORDS[state] ?? state}`).join(", ");
  const words = [];
  if (isNamed) words.push(`${tokens.length} token${tokens.length > 1 ? "s" : ""}: ${list}.`);
  if (problem) words.push(problem);
  else if (!isNamed && reading) words.push("their state is read from GitHub.");
  else if (!reading) words.push("shown without their state: no token for GitHub is set.");
  if (checks) words.push(checks);
  return words.join(" ");
}

/** For whose repositories the person can merge with a tap. The server alone opens those tokens. */
function mergingNow({ on, tokens }) {
  if (!tokens.length) return [true, "off: no token to merge with is set"];
  if (!on) return [false, "off: in development mode nobody is identified as the person"];
  const wrong = tokens.filter(({ problem }) => problem);
  const words = [
    `the person can merge for: ${tokens.map(({ of }) => of).join(", ")}.`,
    ...wrong.map(({ of, problem }) => `${of}: ${problem}`),
  ];
  return [!wrong.length, words.join(" ")];
}

/** Whether there are pads. Off is a state like any other until the deployment wants them. */
function padsNow(
  { on, wanted, why, branch, time_zone: zone, in_checkout: isOld },
  { env, separate },
) {
  if (!on) return [!wanted, `off: ${why}`];
  const now = `on, kept on the branch ${branch}, with days in ${zone}`;
  if (isOld) {
    return [
      true,
      `${now}. They are still in your checkout (DESK_PADS_REPO), which goes with the next release. Set DESK_RECORDS_REMOTE and DESK_RECORDS_TOKEN_FILE: see Turn pads on in SKILL.md`,
    ];
  }
  return [
    true,
    env.DESK_PADS_REPO && !separate
      ? `${now}. They have moved, so take DESK_PADS_REPO out of streams.desk.env`
      : now,
  ];
}

/** Whether the branch of the pads is where the repository is backed up. */
function padsBackup(settings) {
  const branch = padsPushed(settings);
  if (!branch) return [true, "nothing was saved yet"];
  if (branch.pushed) return [true, "pushed to origin"];
  return branch.failed
    ? [false, `not pushed to origin: ${branch.failed}`]
    : [true, "the next cycle's end pushes what is new"];
}

/**
 * How many commits of pads are in this checkout alone. An earlier server wrote them here, and the one that
 * has a clone of its own never looks here.
 */
function padsLeft(root, branch) {
  const git = (...args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  const has = (ref) => git("rev-parse", "--verify", "--quiet", ref).status === 0;
  const [ours, theirs] = [`refs/heads/${branch}`, `refs/remotes/origin/${branch}`];
  if (!has(ours)) return 0;
  const range = has(theirs) ? [ours, `^${theirs}`] : [ours];
  return Number(git("rev-list", "--count", ...range).stdout?.trim()) || 0;
}

/** Rows of `status` for the server's clone and for each contract. */
function recordRows({ records: now }, settings) {
  if (!now) return [["records", false, "the app is older than this skill", "update it"]];
  const see = "see Let the Desk read your records in SKILL.md";
  if (!now.branch) return [["records", settings.contracts === undefined, `off: ${now.why}`, see]];
  const some = `${now.waiting} change${now.waiting === 1 ? "" : "s"} of the person's`;
  const rows = [
    [
      "records",
      now.on && !now.problem,
      [
        now.on ? `the branch ${now.branch},` : `off: ${now.why}`,
        now.on &&
          `pulled at ${now.pulled_at ?? "no time yet"}, pushed at ${now.pushed_at ?? "no time yet"}.`,
        now.waiting > 0 && `${some} ${now.waiting === 1 ? "waits" : "wait"} for a push.`,
        now.on && now.problem,
      ]
        .filter(Boolean)
        .join(" "),
      see,
    ],
  ];
  const map = `map it: ${quoted(tidy(join(SKILL, "references/contracts.md")))}`;
  for (const { contract, state, says, unfit } of now.contracts) {
    const left = unfit
      ? ` ${unfit} of its records ${unfit === 1 ? "does" : "do"} not fit and ${unfit === 1 ? "is" : "are"} left out.`
      : "";
    rows.push([`contract ${contract}`, state !== "wrong", says + left, map]);
  }
  return rows;
}

/** The sheets that are told of and not read, which ends with the next release. */
async function toldRow(settings, { records: now }) {
  const { sheets } = await (await call(settings, "GET", "/api/bot/records")).json();
  const read = new Set(
    (now?.contracts ?? []).filter(({ state }) => state === "fits").map((one) => one.sheet),
  );
  const told = sheets.filter(({ sheet }) => !read.has(sheet)).map(({ sheet }) => sheet);
  if (!told.length) return [];
  return [
    [
      "records sync",
      // It works, so it is nothing to fix yet.
      true,
      `${told.join(" and ")} ${told.length > 1 ? "are" : "is"} told of with records sync, which goes with the next release: see Move from records sync in ${quoted(tidy(join(SKILL, "references/contracts.md")))}`,
    ],
  ];
}

// ------------------------------------------------------------------------------------ calendar

const ACCOUNT = /^[A-Za-z\d][\w.@+-]{0,63}$/;
const CALENDAR = /^(?:([A-Za-z\d][\w.-]{0,31}):)?([^\s:;,]{1,256})$/;
const WAIT_MS = 5 * 60_000;

/** Each account of DESK_GOOGLE_ACCOUNTS by its key, as it stands there. */
const accountsIn = ({ env }) =>
  new Map(
    String(env.DESK_GOOGLE_ACCOUNTS ?? "")
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean)
      .map((entry) => [entry.split("=")[0].trim(), entry]),
  );

/** Each calendar by the key the server gives it, which has to be one of its own. */
function namedCalendars(account, given) {
  const names = new Set();
  return given.map((one) => {
    const [, name, calendar] = CALENDAR.exec(one) ?? [];
    if (!calendar)
      throw new Usage(`"${one}" is no calendar: <id> or <name>:<id>`, "calendar setup");
    const key = name?.toLowerCase() ?? "";
    if (names.has(key)) {
      throw new Usage(
        name
          ? `two calendars are called ${name}`
          : `only one calendar can go by the name of ${account}: write the others as <name>:<id>`,
        "calendar setup",
      );
    }
    names.add(key);
    return { entry: one, calendar };
  });
}

const OPSBOT_DESK = "-o opsbot-desk -g opsbot-desk";
const APART = "/var/lib/opsbot-desk/google";

/** For a server that is set apart. The bot must not be able to change what it reads. */
function printApart(files, entry) {
  const word = (path) => `'${path.replaceAll("'", `'\\''`)}'`;
  const move = (from) =>
    `install ${OPSBOT_DESK} -m 0600 ${word(from)} ${word(`${APART}/${basename(from)}`)}`;
  console.log(`
The Desk runs as a user of its own, so the person puts this in place. Show it to them, and do not run it
yourself. As root:

  install -d -m 0700 ${OPSBOT_DESK} ${APART}
  ${move(files.client)}
  ${move(files.signIn)}
  rm ${word(files.signIn)}

Then in /etc/opsbot-desk.env, with accounts that are there already before it and a comma between:

  DESK_GOOGLE_CLIENT_FILE="${APART}/${basename(files.client)}"
  DESK_GOOGLE_ACCOUNTS="${entry}"

Then: systemctl restart ${PLACES.unit}`);
}

async function calendarSetup(args) {
  const command = "calendar setup";
  const { values, words } = parse(command, args);
  // Not repeated: it may be a part of what the person pasted.
  if (words.length)
    throw new Usage(`${command} takes only flags: put quotes around what follows --code`, command);
  const account = single(values, "--account", command);
  if (!ACCOUNT.test(account ?? "")) {
    throw new Usage(
      account ? `"${account}" is no name for an account` : `${command} needs --account`,
      command,
    );
  }
  const ways = ["--wait", "--code", "--list", "--drop"].filter((flag) => values[flag]);
  if (ways.length > 1) throw new Usage(`${ways.join(" and ")} do not go together`, command);
  const [way] = ways;
  if (values["--calendar"] && (way === "--list" || way === "--drop")) {
    throw new Usage(`--calendar and ${way} do not go together`, command);
  }
  const chosen = namedCalendars(account, values["--calendar"] ?? []);
  const given = single(values, "--client", command);
  const { root, settings } = needBot(command);
  const dir = join(homedir(), ".config", settings.bot);
  const held = join(dir, `desk-google-${account.toLowerCase()}`);
  const files = {
    client: join(dir, "desk-google-client"),
    signIn: held,
    pending: `${held}.link`,
  };
  if (/[,;"\s]/.test(dir)) throw new DeskError("BAD_SETTINGS", `no setting can name ${dir}`);
  const accounts = accountsIn(settings);
  const known = [...accounts.keys()].find((key) => key.toLowerCase() === account.toLowerCase());
  const restart = settings.separate
    ? `the person restarts ${PLACES.unit}`
    : `systemctl --user restart opsbot-${settings.bot}-monitor-40-desk-server`;

  if (way === "--drop") {
    accounts.delete(known);
    rmSync(files.signIn, { force: true });
    rmSync(files.pending, { force: true });
    const left = [...accounts.values()].join(", ") || undefined;
    if (!settings.separate && known) {
      writeEnv(root, {
        DESK_GOOGLE_ACCOUNTS: left,
        ...(left ? {} : { DESK_GOOGLE_CLIENT_FILE: undefined }),
      });
    }
    if (!left) rmSync(files.client, { force: true });
    print({
      dropped: account,
      next: settings.separate
        ? [
            `the person takes ${account} out of DESK_GOOGLE_ACCOUNTS in /etc/opsbot-desk.env and removes ${APART}/${basename(files.signIn)}`,
            restart,
          ]
        : [restart],
      at_google: "nothing was changed. The person can end the access in their Google account.",
    });
    return;
  }

  if (given) copyClient(resolve(given), files.client);
  const show = `${SELF} ${command} --account ${account} --calendar primary`;
  let calendars = null;
  if (way === "--code") {
    const pasted = single(values, "--code", command);
    calendars = await signIn(files, account, pasted === "-" ? readFileSync(0, "utf8") : pasted);
  } else if (way === "--wait") {
    const came = await waitForBrowser((port) => {
      print({
        account,
        link: makeLink(files, account, port),
        waiting: "for a browser on this host",
      });
    }, WAIT_MS);
    if (!came) {
      throw new DeskError(
        "NOT_YET",
        "nobody came back in 5 minutes. --code still takes the answer",
      );
    }
    calendars = await signIn(files, account, came);
  } else if (way === "--list" || chosen.length) {
    calendars = await listCalendars(files);
  } else {
    print({
      account,
      link: makeLink(files, account, somePort()),
      next: [
        "The person opens the link in any browser, signs in as that account and allows both parts.",
        "The browser then lands on an address at 127.0.0.1 that does not load. They copy that whole address.",
        `${SELF} ${command} --account ${account} --code "<that address>"`,
      ],
    });
    return;
  }

  if (!chosen.length) {
    print({
      account,
      signed_in: true,
      calendars,
      next: known
        ? [`its settings are there already: ${restart}`]
        : [
            `The person says which to show: ${show}`,
            `More than one: --calendar primary --calendar trips:<id>`,
          ],
    });
    return;
  }
  const missing = chosen.filter(
    ({ calendar }) => calendar !== "primary" && !calendars.some(({ id: one }) => one === calendar),
  );
  if (missing.length) {
    throw new DeskError(
      "NOT_FOUND",
      `this account has no calendar ${missing.map(({ calendar }) => calendar).join(" or ")}. --list shows them. The settings were not changed`,
    );
  }
  const key = known ?? account;
  const entryAt = (path) => [`${key}=${path}`, ...chosen.map(({ entry }) => entry)].join(";");
  const zone =
    settings.env.DESK_TIME_ZONE ??
    `${Intl.DateTimeFormat().resolvedOptions().timeZone}, which is this host's. If the person's is another, set DESK_TIME_ZONE in streams.desk.env`;
  if (settings.separate) {
    print({ account: key, shows: chosen.map(({ entry }) => entry), time_zone: zone });
    printApart(files, entryAt(`${APART}/${basename(files.signIn)}`));
    return;
  }
  accounts.set(key, entryAt(tidy(files.signIn)));
  const wrote = writeEnv(root, {
    DESK_GOOGLE_CLIENT_FILE: tidy(files.client),
    DESK_GOOGLE_ACCOUNTS: [...accounts.values()].join(", "),
  });
  print({
    account: key,
    shows: chosen.map(({ entry }) => entry),
    wrote: [tidy(wrote), tidy(files.client), tidy(files.signIn)],
    time_zone: zone,
    next: ["look at the change in opsbot.json and commit it", restart, `${SELF} status`],
  });
}

const ACCOUNT_WORDS = {
  waiting: "not read yet",
  read: "read",
  incomplete: "not whole",
  limited: "told to wait",
  refused: "refused",
  expired: "the sign-in has ended",
  unreachable: "not reachable",
  unreadable: "its file is no use",
};

/** A row of `status` for each Google account. It says how each does, and nothing of a credential. */
function calendarRows(calendar, settings) {
  if (!calendar) return [];
  const see = "see Show the person's calendars in SKILL.md";
  const rows = calendar.accounts.map((one) => {
    const last = one.last_error;
    return [
      `calendar of ${one.key}`,
      !one.problem,
      [
        `${one.calendars} calendar${one.calendars === 1 ? "" : "s"}, ${ACCOUNT_WORDS[one.state] ?? one.state}.`,
        one.problem,
        one.read_at ? `Last read at ${one.read_at}.` : "Never read.",
        last && `Last error: ${ACCOUNT_WORDS[last.state] ?? last.state}, at ${last.at}.`,
      ]
        .filter(Boolean)
        .join(" "),
      ["expired", "refused"].includes(one.state)
        ? `${SELF} calendar setup --account ${one.key}   makes a link for the person`
        : see,
    ];
  });
  const isKnown = (key) => calendar.accounts.some((one) => one.key === key);
  const unknown = settings.separate
    ? []
    : [...accountsIn(settings).keys()].filter((key) => !isKnown(key));
  for (const key of unknown) {
    rows.push([
      `calendar of ${key}`,
      false,
      "set, and the server does not know it",
      "restart the server's unit",
    ]);
  }
  return rows.length ? rows : [["calendars", true, "off: no Google account is set"]];
}

// --------------------------------------------------------------------------------------- status

/** The events of Claude Code that the worker hook needs, each with a tool it has to be run for. */
const HOOK_EVENTS = {
  PreToolUse: ["Bash"],
  PostToolUse: ["SubagentHandback", "SendMessage", "TaskStop"],
  SubagentStart: [],
  SubagentStop: [],
  StopFailure: [],
  Stop: [],
  SessionEnd: [],
};
const HOUR_MS = 60 * 60_000;

/** Whether an entry of the harness's settings runs the worker hook for a tool, or for everything. */
function runsHook({ matcher = "", hooks }, tool) {
  const ours = (one) => typeof one?.command === "string" && /desk-work-hook\b/.test(one.command);
  if (!Array.isArray(hooks) || !hooks.some(ours)) return false;
  if (!tool || matcher === "" || matcher === "*") return true;
  try {
    return new RegExp(`^(?:${matcher.replaceAll(",", "|").replaceAll(" ", "")})$`).test(tool);
  } catch {
    return false;
  }
}

/** For which events the worker hook is wired up, and what went wrong in it last. */
function hookNow(root, settings) {
  const entries = [
    join(root, ".claude", "settings.json"),
    join(root, ".claude", "settings.local.json"),
    join(homedir(), ".claude", "settings.json"),
  ].flatMap((file) => {
    try {
      return [JSON.parse(readFileSync(file, "utf8")).hooks ?? {}];
    } catch {
      return [];
    }
  });
  const wired = (event, tool) =>
    entries.some(
      (hooks) =>
        Array.isArray(hooks[event]) && hooks[event].some((one) => one && runsHook(one, tool)),
    );
  const missing = Object.entries(HOOK_EVENTS).flatMap(([event, tools]) =>
    tools.length === 0
      ? wired(event)
        ? []
        : [event]
      : tools
          .filter((tool) => !wired(event, tool))
          .map((tool) => (event === "PreToolUse" ? event : `${event} ${tool}`)),
  );
  const none = Object.keys(HOOK_EVENTS).every((event) => !wired(event));
  if (none) return [true, "off: the harness is not wired up to report workers"];
  let problem;
  try {
    problem = JSON.parse(readFileSync(hookProblemFile(settings), "utf8"));
  } catch {
    // Nothing went wrong so far.
  }
  const recent = problem && Date.now() - Date.parse(problem.at) < HOUR_MS;
  return [
    missing.length === 0 && !recent,
    [
      missing.length ? `not wired up for ${missing.join(", ")}.` : "wired up.",
      problem &&
        `Last problem at ${problem.at}, in ${problem.event}: ${problem.problem} (${problem.count} so far).`,
    ]
      .filter(Boolean)
      .join(" "),
  ];
}

async function status(args) {
  const { words } = parse("status", args);
  if (words.length) throw new Usage(`status takes no "${words[0]}"`, "status");
  const { root, settings } = needBot("status");
  const rows = [];
  const row = (piece, ok, detail, fix = "") => rows.push({ piece, ok, detail, fix: ok ? "" : fix });

  const { separate } = settings;
  for (const piece of piecesFor(settings)) {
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
  for (const [piece] of retiredFor(settings)) {
    if (existsSync(join(root, "opsbot.d", piece))) {
      row(piece, false, "does nothing any more", `${SELF} install, or remove it`);
    }
  }
  const missing = [
    ["person", settings.person],
    ["checkout", settings.checkout || separate],
    ["host", settings.hosts.length],
  ].flatMap(([name, value]) => (value ? [] : [name]));
  row(
    "settings",
    settings.configured && missing.length === 0,
    settings.configured
      ? missing.length
        ? `streams.desk needs ${missing.join(" and ")}`
        : `${separate ? "person is" : "person and checkout are"} set, served at ${settings.hosts.join(" and ")}`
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
  if (settings.checkout && !separate) {
    const built = existsSync(join(settings.checkout, "client", "dist", "index.html"));
    row(
      "app",
      built,
      built ? `built in ${tidy(settings.checkout)}` : `no built page in ${tidy(settings.checkout)}`,
      `cd ${quoted(tidy(settings.checkout))} && bun install --frozen-lockfile && bun run build`,
    );
  }
  if (!separate) {
    row(
      "backup",
      Boolean(settings.backupDir),
      settings.backupDir
        ? `to ${tidy(settings.backupDir)}`
        : "no backup_dir: the conversation is not backed up",
      "set streams.desk.backup_dir to a directory this host's backup covers",
    );
  }
  row("worker hook", ...hookNow(root, settings), "see Wire up the steps in SKILL.md");
  const unitRow = (name, unit, whose, fix) => {
    const { stdout, error } = spawnSync("systemctl", [...whose, "is-active", unit], {
      encoding: "utf8",
    });
    const state = error ? "no systemctl on this host" : stdout.trim() || "unknown";
    row(name, state === "active", state, `${fix}journalctl ${[...whose, "-u", unit].join(" ")}`);
  };
  for (const name of ["40-desk-server", "41-desk-waker"]) {
    if (separate && name === "40-desk-server") {
      unitRow("the Desk's own unit", PLACES.unit, [], "the person looks at it: ");
      continue;
    }
    const unit = `opsbot-${settings.bot}-monitor-${name}.service`;
    unitRow(name, unit, ["--user"], `${CORE} infra install; `);
  }
  try {
    const health = await (await call(settings, "GET", "/api/bot/health")).json();
    row(
      "server",
      true,
      `answers ${settings.socket ? `at ${settings.socket}` : `on port ${settings.port}`}`,
    );
    row("sign-in", health.sign_in === "proxy", `mode: ${health.sign_in}`, "unset DESK_DEV");
    const same = health.wake_file === settings.wakeFile;
    row(
      "server wake file",
      same,
      same ? "the loop's own" : `the server writes ${health.wake_file ?? "none"}`,
      "restart the server's unit after changing opsbot.json",
    );
    row("presence", ...presenceNow(health), "see What each piece does in SKILL.md");
    row(
      "approvals",
      ...approvalsNow(health, settings.approvals),
      separate
        ? "the person does this: Turn approvals on in SKILL.md"
        : `see Turn approvals on in SKILL.md. After a change: ${SELF} install, and restart the server's unit`,
    );
    if (health.github) {
      const { problem } = health.github;
      row(
        "pull requests and issues",
        !problem,
        readingNow(health.github),
        "see Show how pull requests stand in SKILL.md",
      );
    }
    if (health.merging) {
      const fix = "see Let the person merge from a step in SKILL.md";
      row("merging", ...mergingNow(health.merging), fix);
    }
    if (health.pads) {
      row("pads", ...padsNow(health.pads, settings), "see Turn pads on in SKILL.md");
      if (health.pads.on && settings.pads) {
        const fix = `push ${health.pads.branch} by hand once, to see what is wrong`;
        row("pads backup", ...padsBackup(settings), fix);
      }
      const left = settings.pads ? 0 : padsLeft(root, health.pads.branch);
      if (left) {
        row(
          "pads left here",
          false,
          `${left} commit${left === 1 ? "" : "s"} of ${health.pads.branch} ${left === 1 ? "is" : "are"} in this checkout and not at origin, where the server reads`,
          `git push origin ${health.pads.branch}   and when that is refused, see Turn pads on in SKILL.md`,
        );
      }
    }
    for (const one of recordRows(health, settings)) row(...one);
    for (const one of await toldRow(settings, health)) row(...one);
    for (const one of calendarRows(health.calendar, settings)) row(...one);
    for (const { kind, ok, at, detail } of health.checks)
      row(`last ${kind}`, ok, `${at}: ${detail}`, "read the detail");
  } catch (error) {
    if (!(error instanceof DeskError)) throw error;
    row(
      "server",
      false,
      error.message,
      separate
        ? `the person looks at it: journalctl -u ${PLACES.unit}`
        : `journalctl --user -u opsbot-${settings.bot}-monitor-40-desk-server`,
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

const HANDLERS = {
  post,
  ask,
  "ask withdraw": askWithdraw,
  decisions,
  "decisions withdraw": decisionsWithdraw,
  step,
  "step verified": stepVerified,
  "step withdraw": stepWithdraw,
  owed,
  "owed done": owedDone,
  "owed drop": owedDrop,
  "owed wake": owedWake,
  "owed list": owedList,
  done,
  "done withdraw": doneWithdraw,
  "record closed": recordClosed,
  "record changed": recordChanged,
  "record link": recordLink,
  "record unlink": recordUnlink,
  "records sync": recordsSync,
  "records list": recordsList,
  "approval request": approvalRequest,
  "approval check": approvalCheck,
  "approval claim": approvalClaim,
  "approval used": approvalUsed,
  presence,
  "work start": workStart,
  "work link": workLinks("link"),
  "work unlink": workLinks("unlink"),
  "work event": workEvent,
  "work end": workEnd,
  "work list": workList,
  thread,
  "thread title": threadTitle,
  "thread archive": threadArchive,
  "thread unarchive": threadUnarchive,
  threads,
  "pads read": padsRead,
  "pads list": padsList,
  "pads todos": padsTodos,
  "pads add": padsAdd,
  "pads annotate": padsAnnotate,
  file,
  contracts,
  install,
  "calendar setup": calendarSetup,
  status,
};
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
  if (error.code === "TOO_MANY_CHATS") {
    return "Do not try another way, and do not archive threads for it: they count as well. Say it in the thread it belongs to most, or wait.";
  }
  if (error.outcomeUnknown && args[0] === "new") {
    return "It may have been started. Run it again with the same --topic: that is safe, and gives back the thread if it is there.";
  }
  if (error.code === "HELD_BY_PERSON") {
    const free = ["title", "icon"].filter((field) => !error.held.includes(field));
    const tried = (field) => args.some((arg) => arg.replace("clear-", "").startsWith(`--${field}`));
    return `Leave it as the person set it.${free.filter(tried).map((field) => ` Set the ${field} by itself.`)}`;
  }
  if (
    error.code === "ALREADY_ANSWERED" &&
    ["ask withdraw", "decisions withdraw"].includes(command)
  ) {
    return "The answer is a check item, or will be at the next check.";
  }
  if (error.code === "ALREADY_ANSWERED" && command === "step withdraw") {
    return "The answer is a check item, or will be at the next check. After a Done: step verified.";
  }
  if (error.code === "NOT_DONE") {
    return "Their answer is a check item. When they said in a message that it is done: step withdraw, with that as the reason.";
  }
  if (error.code === "ALREADY_SETTLED" && command === "post") {
    return `Nothing was posted. Look with ${SELF} thread <thread> whether you delivered it already. If not, post without that --settles.`;
  }
  if (error.outcomeUnknown && command.startsWith("owed")) {
    return `It may have been taken. Look first: ${SELF} owed list --all`;
  }
  if (error.code === "RECORD_HAS_CARD") {
    return `Go on with that card: post to its thread, or ${SELF} step withdraw <step> before you send another.`;
  }
  if (error.code === "RECORD_CLOSED") {
    return "You said that the record closed, and the card says so. Nothing is left to do on it.";
  }
  if (error.outcomeUnknown && /^records? /.test(command)) {
    return "It may have been taken. Run it again: that is safe.";
  }
  if (error.code === "APPROVALS_OFF") {
    return WHERE_OFF;
  }
  if (error.code === "CONTRACT_UNFIT") {
    return `Put the mapping or the sheet right, and look with ${SELF} contracts. Each contract is in references/contracts.md of this skill.`;
  }
  if (error.code === "EVENT_UNKNOWN") {
    return "Nothing was written. Look at the id: it is Google's own, and an occurrence of an event that repeats has one of its own. For a day further on, run it again when that day is near.";
  }
  if (error.code === "PADS_OFF") {
    return "There is nothing to read. Do not look for notes another way. Turn pads on in SKILL.md says what they need.";
  }
  if (error.code === "WRONG_OWNER") {
    return "This is not a yes. Something other than the Desk may be answering there: tell the person.";
  }
  if (
    command === "approval used" &&
    ["NOT_FOUND", "CHANGED", "RECORD_CHANGED"].includes(error.code)
  ) {
    return "Tell the person in the thread what was done, since the record does not say it.";
  }
  if (error.outcomeUnknown && command === "approval check") {
    return "This is not a yes. Ask again before you act.";
  }
  if (error.outcomeUnknown && command === "approval claim") {
    return "This is not a yes, so do not act. The approval may have been taken all the same: claim again, and when that says SPENT, request it again.";
  }
  if (error.code === "NOT_FOUND" && command === "record link") {
    return `Nothing was linked. ${SELF} thread <thread> shows the ids of its messages.`;
  }
  if (/^work (start|link)$/.test(command) && args.some((arg) => /^--owed(=|$)/.test(arg))) {
    if (["NOT_FOUND", "ALREADY_SETTLED", "OTHER_THREAD"].includes(error.code)) {
      return `Nothing was ${command === "work start" ? "started" : "linked"}. ${SELF} owed list   shows what you owe and where, and ${SELF} work list what runs`;
    }
  }
  if (error.code === "NOT_FOUND" && command === "work end") {
    return `${SELF} work list   shows what is open`;
  }
  if (error.outcomeUnknown && command.startsWith("work ")) {
    return `It may have been taken. Run it again: that is safe, and ${SELF} work list shows what is open`;
  }
  if (error.code === "STILL_OPEN" && command !== "thread archive") {
    return "Nothing was posted. It is not all done while this is open: settle it first, or wait for the person. Withdraw or drop nothing only to send this card.";
  }
  if (error.code === "ALREADY_OPEN") {
    return `That card still stands, so there is nothing to send. Where it no longer says what was done: ${SELF} done withdraw <done>, and send a new one.`;
  }
  if (error.code === "ALREADY_ANSWERED" && command === "done withdraw") {
    return "They archived the thread or said Not yet. That is a check item, or will be at the next check.";
  }
  if (error.code === "STILL_OPEN") {
    return "Leave it in the list. Settle what is open first, or wait for the person. Withdraw or drop nothing only to archive it.";
  }
  if (error.outcomeUnknown && /^thread (title|archive|unarchive)$/.test(command)) {
    return "It may have been taken. Run it again: that is safe.";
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
  let [command, ...args] = process.argv.slice(2);
  if (Object.hasOwn(HANDLERS, `${command} ${args[0]}`)) {
    command = `${command} ${args[0]}`;
    args = args.slice(1);
  }
  const isHelp = (arg) => arg === "--help" || arg === "-h";
  if (command === undefined || (isHelp(command) && args.length === 0)) return print(overview());
  if (!Object.hasOwn(HANDLERS, command)) {
    print({
      error: `unknown command ${command}`,
      code: "USAGE",
      help: [`commands: ${Object.keys(COMMANDS).join(", ")}`],
    });
    process.exitCode = 2;
    return undefined;
  }
  const { strict, gate } = COMMANDS[command];
  if (strict ? args.length === 1 && isHelp(args[0]) : args.some(isHelp)) {
    print(helpFor(command));
    // A gate's exit is read as its answer, and help is not a yes.
    if (gate) process.exitCode = 2;
    return undefined;
  }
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
      print({
        error: error.message,
        code: error.code,
        held: error.held.length ? error.held.join(" and ") : undefined,
        help: [helpWith(error, command, args)],
      });
      process.exitCode = ["STOPPED", "REPLACED"].includes(error.code) ? 3 : 1;
    } else {
      throw error;
    }
  }
  return undefined;
}

await main();
