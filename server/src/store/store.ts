import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { existsSync, statfsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, backup as sqliteBackup } from "node:sqlite";
import {
  type Looked,
  type Merged,
  LIMITS,
  type AllDone,
  type Archived,
  type ApprovalAction,
  type ApprovalRequest,
  type Ask,
  type Decisions,
  type DoneLine,
  type Attachment,
  type Author,
  type BotOwed,
  type BotThread,
  type BotWork,
  type Card,
  type CardBody,
  type Change,
  type ChangeType,
  type CheckKind,
  type CheckResult,
  type Message,
  type MessagePage,
  type NeedsItem,
  type NeedsYou,
  type OpenCards,
  type Owed,
  type Owing,
  type Page,
  type Presence,
  type PresenceState,
  type RecordDone,
  type RecordName,
  type RecordNote,
  type Synced,
  type ThreadRecord,
  type RunState,
  type SearchHit,
  type Stage,
  type SentLines,
  type Setter,
  type Step,
  type StepAnswer,
  type ThreadLink,
  type ThreadList,
  type ThreadNames,
  type ThreadSummary,
  type ThreadTitles,
  type Unread,
  type WorkState,
  type YourStep,
} from "../api.ts";
import {
  type AnyRecord,
  type RequestRecord,
  type UseRecord,
  type WithdrawalRecord,
  answerFrom,
  canonical,
} from "../approval-records.ts";
import {
  KINDS_FOR_PERSON,
  byPressing,
  isOpen,
  isOpenReference,
  isPutOff,
  openSince,
  placeOn,
} from "../cards.ts";
import { newId } from "../ids.ts";
import type { Sent } from "../outline.ts";
import type { Author as CommitAuthor } from "../structure.ts";
import { privateDir, privateFile } from "../private.ts";
import { type Item, itemAt, keyOf } from "../references/address.ts";
import { itemsIn, pullsIn } from "../references/mentions.ts";
import { ActRows, type NewAct } from "./acts.ts";
import { AskRows, type NewAnswer } from "./asks.ts";
import { BotStartRows } from "./bot-starts.ts";
import { CardAnswerRows, type StageRow, stageOf } from "./card-answers.ts";
import { DoneRows } from "./done.ts";
import { finishedBetween } from "./done-today.ts";
import { StoreError } from "./errors.ts";
import { type NewOwed, type Nudge, OwedRows, type Settling, type Woken } from "./owed.ts";
import { OwedWorkerRows } from "./owed-workers.ts";
import { type ListedRecord, type NewTold, RecordRows, type Tasks } from "./records.ts";
import { type Lent, ReferenceRows } from "./references.ts";
import { CalendarRows } from "./calendar.ts";
import { MessagePadRows } from "./message-pads.ts";
import { PadPendingRows } from "./pad-pending.ts";
import { MIGRATIONS } from "./schema.ts";
import { DecisionRows, type NewConfirmation } from "./decisions.ts";
import { type NewStepAnswer, StepRows } from "./steps.ts";
import { type ThreadPlace, placesIn, threadName, threadsIn, withTitles } from "../thread-links.ts";
import { threadIcon, threadTitle } from "./naming.ts";
import { titleFrom, titleOfRecord } from "./title.ts";
import { matchAll, searchWords } from "./words.ts";
import { type Branch, type LookedFor, WorkReferenceRows } from "./work-references.ts";
import { type EndedBy, type Seen, type Standing, after, isGone } from "./work-state.ts";

/*
 * The conversation store. This is the only module that touches SQLite: everything else, the
 * backup and restore commands included, goes through what it exports.
 */

export const DB_FILE = "desk.sqlite";
const LOCK_FILE = "writer.lock";
/** How many changes the log keeps. A page further behind than this reloads. */
const KEEP_CHANGES = 5000;
/** How long after a stop a new chat from the bot must say what it answers. */
const STOP_HOLDS_MINUTES = 30;
/**
 * How long each state is believed without a word from the bot. The kit's loop never leaves more
 * than 45 minutes between two cycles, and the waker repeats that the bot is asleep.
 */
const BELIEVED_MINUTES: Record<PresenceState, number> = { working: 30, idle: 60, asleep: 60 };
/** How far behind the time the bot was last heard from may be, so each post is not a change. */
const HEARD_WITHIN_MS = 60_000;
/** How many messages a store from before references were kept is looked through for them. */
const LOOK_BACK = 2000;
const STAGES: Stage[] = ["sent", "delivered", "waiting", "reading", "read"];
const NETWORK_FILESYSTEMS = new Map([
  [0x6969, "NFS"],
  [0x517b, "SMB"],
  [0xff534d42, "CIFS"],
  [0xfe534d42, "SMB"],
]);

export interface NewAttachment {
  id: string;
  author: Author;
  name: string;
  type: string;
  size: number;
  sha256: string;
}

export interface StoredAttachment extends Attachment {
  /** The file's name on disk. */
  blob: string;
}

/** A file on disk, as the store names it. */
export interface Blob {
  blob: string;
  size: number;
  sha256: string;
}

export interface NewPage {
  id: string;
  title: string;
  files: (Blob & { path: string })[];
}

export interface PushSubscriptionRow {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface InboxMessage {
  thread: string;
  title: string;
  id: string;
  text: string;
  at: string;
  files: Attachment[];
  /** The message this one was sent in place of. */
  replaces: string | null;
  /** The record of the bot's that the person started the thread from with it. */
  record: RecordName | null;
  /** Where it has its lines from, when they are of a pad. */
  pad: SentLines | null;
}

/** Lines of a pad as a message takes them. */
export interface NewSentLines {
  from: SentLines;
  /** Those that get a mark in the pad. */
  unmarked: Sent[];
}

export interface NewBotPost {
  /**
   * The person's messages this answers, and the bot's own with a card they answered. Needed in a
   * thread where the person has written or answered.
   */
  answers?: string | string[] | undefined;
  step?: string | undefined;
  text?: string | undefined;
  cards?: CardBody[] | undefined;
  /** What the bot owed, and this delivers. */
  settles?: string[] | undefined;
  files?: string[] | undefined;
  page?: string | undefined;
}

/** A chat as the bot starts it, around its first message. */
export interface NewBotThread {
  title: string;
  icon?: string | undefined;
  /** The bot's key for what it is about. An open chat with the same one is given back. */
  topic: string;
  /** What it grew out of. Without it: what the first message answers. */
  from?: { thread: string; message?: string | undefined } | undefined;
}

/** The open chat that has the topic already. Nothing was posted. */
export interface ExistingThread {
  existing: true;
  thread: string;
  title: string;
}

/** What the bot asks to be allowed. */
export interface NewApprovalRequest {
  why: string;
  waits?: string | undefined;
  ends: string;
  actions: ApprovalAction[];
}

/** Work as the bot attaches it to a thread. */
export interface NewWork {
  /** The person's message it is for. */
  message?: string | undefined;
  label: string;
  kind?: string | undefined;
  ref: string;
  /** What the bot owes in the thread that it is for. */
  owed?: string[] | undefined;
  /** The pull requests and issues it has already. */
  references?: Item[] | undefined;
  /** Where its pull request will come from. */
  on?: Branch | undefined;
}

/** What a worker is linked to, or no longer. */
export type WorkLinks = Pick<NewWork, "owed" | "references" | "on">;

/** What the harness says of open work. */
export interface WorkEvent {
  ref: string;
  step?: string | undefined;
  state?: "running" | "waiting" | undefined;
  link?: string | undefined;
  /** When it happened, in the time of the host. Without it, it happened now. */
  at?: string | undefined;
  /** How the worker stands by that, and what goes with it. */
  seen?: Seen | undefined;
  on?: string | undefined;
  waits?: string[] | undefined;
  why?: string | undefined;
  /** The harness's own session, which the worker lives and ends with. */
  session?: string | undefined;
  /** What its report names, and the branch it works on. */
  references?: Item[] | undefined;
  branch?: Branch | undefined;
}

/** What is alive in a session of the harness, or that the session is over. */
export interface SessionReport {
  session: string;
  at: string;
  alive: string[];
  over?: boolean | undefined;
}

export type WorkChange = Extract<ChangeType, "work.changed" | "work.stepped">;

/** An answered request, as the bot's check lists it. */
export interface AnsweredRequest {
  request: ApprovalRequest;
  title: string;
  /** What a follow-up names: the message with the card. */
  answers: string[];
}

/** An answered ask, as the bot's check lists it. */
export interface AnsweredAsk {
  ask: Ask;
  title: string;
  /** What a follow-up names: the message with the card. */
  answers: string[];
}

/** Decisions the person answered, as the bot's check lists them. */
export interface AnsweredDecisions {
  decisions: Decisions;
  title: string;
  /** What a follow-up names: the message with the card. */
  answers: string[];
}

/** One answer to a step, as the bot's check lists it. */
export interface AnsweredStep {
  step: YourStep;
  answer: StepAnswer;
  title: string;
  /** What a follow-up names: the message with the card. */
  answers: string[];
}

/** What the person said to a card that says all is done, as the bot's check lists it. */
export interface AnsweredDone {
  done: AllDone;
  title: string;
  /** What a follow-up names: the message with the card. */
  answers: string[];
}

/** A nudge, as the bot's check lists it. */
export interface NudgedOwed {
  owed: Owed & { ref: string | null };
  nudge: Nudge;
  title: string;
  /** What a follow-up names: the message with the card. */
  answers: string[];
}

type LinkCard = Extract<CardBody, { kind: "link" }>;

/** A card as a message keeps it. Of all but a link it only names the thing. */
type StoredCard =
  | LinkCard
  | { kind: "approval"; request: string }
  | { kind: "work"; work: string }
  | { kind: "ask"; ask: string }
  | { kind: "decisions"; decisions: string }
  | { kind: "step"; step: string }
  | { kind: "owed"; owed: string }
  | { kind: "done"; done: string }
  | { kind: "started"; thread: string }
  | { kind: "reference"; reference: string; said?: { title: string; line?: string } };

/** As a store from before asks and references may have it. */
type OldCard = StoredCard | CardBody;

/** The cards that are open once they are posted, so that not all is done. */
const OPENING: ReadonlySet<OldCard["kind"]> = new Set([
  "question",
  "ask",
  "decisions",
  "step",
  "approval",
  "owed",
]);

/** Whether a card is open once it is posted. What the bot owes at a later time is not yet. */
const isOpening = (card: OldCard): boolean =>
  OPENING.has(card.kind) && !(card.kind === "owed" && "what" in card && card.wakes_at);

interface CardRow {
  id: string;
  message_id: string;
  body: string;
}

interface ApprovalRequestRow {
  id: string;
  thread_id: string;
  message_id: string;
  body: string;
  asked_at: string;
  answered_at: string | null;
}

interface ThreadRow {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  cursor: number;
  auto_title: string;
  bot_title: string | null;
  person_title: string | null;
  bot_icon: string | null;
  /** Empty: they want none. */
  person_icon: string | null;
  archived_at: string | null;
  archived_by: Author | null;
  archived_reason: string | null;
  /** That of the change. It orders the archived threads. */
  archived_cursor: number | null;
}

interface MessageRow extends StageRow {
  seq: number;
  id: string;
  thread_id: string;
  author: Author;
  text: string;
  created_at: string;
  landed: number | null;
  run: RunState | null;
  run_ended_at: string | null;
  stop_seen_at: string | null;
  replaced_by: string | null;
}

interface PresenceRow {
  state: PresenceState;
  text: string | null;
  since: string;
  heard_at: string;
}

interface AttachmentRow {
  id: string;
  blob: string;
  message_id: string | null;
  author: Author;
  name: string;
  type: string;
  size: number;
  sha256: string;
}

interface WorkRow {
  id: string;
  thread_id: string;
  message_id: string;
  label: string;
  kind: string | null;
  ref: string;
  state: WorkState;
  started_at: string;
  ended_at: string | null;
  last_at: string;
  steps: number;
  step: string | null;
  link: string | null;
  outcome: string | null;
  waits_on: string | null;
  more_at: string | null;
  repo: string | null;
  branch: string | null;
  rev: number;
  waits: string | null;
  told_at: string;
  ended_by: EndedBy | null;
  session: string | null;
}

export type Clock = () => Date;

/** How far ahead of the server's clock a time may be that the bot's side took. */
const AHEAD_MS = 5 * 60_000;

const PAGE = "SELECT id, title, files, size FROM pages";
const ATTACHED = "SELECT DISTINCT blob, size, sha256 FROM attachments";
/** Every file the store names. */
const BLOBS = `${ATTACHED} UNION ALL SELECT blob, size, sha256 FROM page_files`;

const attachment = (row: AttachmentRow): Attachment => ({
  id: row.id,
  name: row.name,
  type: row.type,
  size: row.size,
  // HEIC is an image few browsers can draw, so the page offers it as a file.
  image: row.type.startsWith("image/") && row.type !== "image/heic",
});

function namesOf(row: ThreadRow): ThreadNames {
  const by = (person: string | null, bot: string | null): Setter =>
    person !== null ? "person" : bot !== null ? "bot" : "auto";
  return {
    title: row.title,
    title_by: by(row.person_title, row.bot_title),
    icon: (row.person_icon ?? row.bot_icon) || null,
    icon_by: by(row.person_icon, row.bot_icon),
  };
}

const archivedOf = (row: ThreadRow): Archived | null =>
  row.archived_at && row.archived_by
    ? { at: row.archived_at, by: row.archived_by, reason: row.archived_reason }
    : null;

/** All the words in something, at any depth. */
const wordsIn = (value: unknown): string[] =>
  typeof value === "string"
    ? [value]
    : value && typeof value === "object"
      ? Object.values(value).flatMap(wordsIn)
      : [];

/** How many other threads one thread can show the state of. */
const MOST_LINKS = 200;

const counted = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

function applyPragmas(db: Database): void {
  db.run("PRAGMA journal_mode = WAL");
  db.run("PRAGMA synchronous = FULL");
  db.run("PRAGMA fullfsync = ON");
  db.run("PRAGMA checkpoint_fullfsync = ON");
  db.run("PRAGMA foreign_keys = ON");
  db.run("PRAGMA busy_timeout = 5000");
}

/** What the person did to a task that they started a chat from. */
const CHAT = "chat started";

function migrate(db: Database): void {
  const { user_version: at } = db.query("PRAGMA user_version").get() as { user_version: number };
  if (at > MIGRATIONS.length) {
    throw new Error(
      `The conversation store is at version ${at} and this server knows ${MIGRATIONS.length}. Run the newer server that wrote it.`,
    );
  }
  MIGRATIONS.slice(at).forEach((sql, i) => {
    db.transaction(() => {
      db.run(sql);
      db.run(`PRAGMA user_version = ${at + i + 1}`);
    })();
  });
}

/**
 * Holds the data directory for one writer. The lock is SQLite's own, on a file of its own, so the
 * operating system lets go of it however the process ends.
 */
function lockForWriting(dataDir: string): Database {
  const lock = new Database(privateFile(join(dataDir, LOCK_FILE)), { create: true });
  try {
    lock.run("PRAGMA busy_timeout = 0");
    lock.run("BEGIN EXCLUSIVE");
    return lock;
  } catch {
    lock.close();
    throw new Error(`Another Desk server is using ${dataDir}. Only one may write to it.`);
  }
}

export class Store {
  readonly #db: Database;
  readonly #lock: Database;
  readonly #now: Clock;
  /** The pull requests and issues that were named. */
  readonly references: ReferenceRows;
  readonly calendar: CalendarRows;
  /** What the messages with lines of a pad keep of it. */
  readonly messagePads: MessagePadRows;
  /** Lines of the bot's that wait for a pad. */
  readonly padPending: PadPendingRows;
  /** What the person does to records of the bot's that have a contract. */
  readonly acts: ActRows;
  readonly #asks: AskRows;
  readonly #decisions: DecisionRows;
  readonly #yourSteps: StepRows;
  readonly #owed: OwedRows;
  readonly #done: DoneRows;
  readonly #owedWorkers: OwedWorkerRows;
  readonly #workReferences: WorkReferenceRows;
  readonly #records: RecordRows;
  readonly #cardAnswers: CardAnswerRows;
  readonly #botStarts: BotStartRows;
  readonly #listeners = new Set<() => void>();
  /** Set while a transaction has logged a change, so listeners hear after the commit. */
  #changed = false;

  constructor(
    readonly dataDir: string,
    options: {
      now?: Clock;
      tags?: ReadonlyMap<string, string>;
      /** Whether the person gave a token to merge with for a repository. */
      mayMerge?: (repo: string) => boolean;
      timeZone?: string;
    } = {},
  ) {
    privateDir(dataDir);
    const network = NETWORK_FILESYSTEMS.get(statfsSync(dataDir).type);
    if (network) {
      throw new Error(
        `${dataDir} is on a network drive (${network}), where SQLite can lose data. Set DESK_DATA_DIR to a local disk.`,
      );
    }
    this.#now = options.now ?? (() => new Date());
    this.#lock = lockForWriting(dataDir);
    // SQLite gives the files of its log the same mode as the database.
    for (const log of ["-wal", "-shm"]) {
      if (existsSync(join(dataDir, DB_FILE + log))) privateFile(join(dataDir, DB_FILE + log));
    }
    this.#db = new Database(privateFile(join(dataDir, DB_FILE)), { create: true, strict: true });
    applyPragmas(this.#db);
    migrate(this.#db);
    this.#db
      .query("INSERT OR IGNORE INTO meta (key, value) VALUES ('epoch', $epoch)")
      .run({ epoch: newId() });
    const lent: Lent = {
      db: this.#db,
      at: () => this.#at(),
      write: (work) => this.#write(work),
      log: (type, thread, message) => this.#log(type, thread, message),
    };
    this.references = new ReferenceRows(lent, options.tags ?? new Map(), options.mayMerge);
    this.calendar = new CalendarRows({
      ...lent,
      tell: (date) => void this.#log("calendar.day", null, null, null, date),
    });
    this.messagePads = new MessagePadRows(lent);
    this.padPending = new PadPendingRows(lent);
    this.#cardAnswers = new CardAnswerRows(lent, (thread) => {
      this.#unarchive(thread);
      this.#done.outdated(thread);
    });
    this.#asks = new AskRows(lent, this.#cardAnswers);
    this.#decisions = new DecisionRows(lent, this.#cardAnswers);
    this.acts = new ActRows(lent);
    this.#records = new RecordRows(lent, (id) => this.#yourSteps.get(id), this.acts);
    this.#yourSteps = new StepRows(lent, this.#cardAnswers, this.#records);
    this.#owedWorkers = new OwedWorkerRows(lent);
    this.#workReferences = new WorkReferenceRows(lent, this.references);
    const zone = options.timeZone ?? new Intl.DateTimeFormat().resolvedOptions().timeZone;
    this.#owed = new OwedRows(lent, this.#cardAnswers, this.#owedWorkers, zone);
    this.#done = new DoneRows(lent, this.#cardAnswers);
    this.#botStarts = new BotStartRows(lent);
    this.#moveCards();
    this.#lookInSteps();
  }

  /**
   * Once, in a store from before asks and references were kept: its questions become asks, its pull
   * request cards become references, and its latest messages are looked through for items.
   */
  #moveCards(): void {
    if (this.meta("cards_moved")) return;
    this.#write(() => {
      const old = this.#db
        .query(
          `SELECT c.id, c.message_id, c.body FROM cards c JOIN messages m ON m.id = c.message_id
           WHERE c.kind IN ('pr', 'question') ORDER BY m.seq, c.position`,
        )
        .all() as CardRow[];
      for (const { id, message_id: message, body } of old) {
        const row = this.#messageRow(message);
        const card = this.#keep(
          row.thread_id,
          message,
          JSON.parse(body) as CardBody,
          row.created_at,
        );
        this.#db
          .query("UPDATE cards SET kind = $kind, body = $body WHERE id = $id")
          .run({ id, kind: card.kind, body: JSON.stringify(card) });
        if (card.kind !== "ask") continue;
        // Such a question was answered by writing back.
        this.#db
          .query(
            `INSERT INTO ask_answers (ask_id, at, chosen, in_message)
             SELECT $ask, created_at, '[]', id FROM messages
             WHERE thread_id = $thread AND author = 'person' AND landed > $landed
             ORDER BY landed LIMIT 1`,
          )
          .run({ ask: card.ask, thread: row.thread_id, landed: row.landed ?? 0 });
      }
      const named = this.#db
        .query(
          `SELECT * FROM messages WHERE text LIKE '%github.com/%' ORDER BY seq DESC LIMIT ${LOOK_BACK}`,
        )
        .all() as MessageRow[];
      for (const row of named.reverse()) {
        this.#mention(row.thread_id, row.id, row.text, row.created_at);
      }
      this.setMeta("cards_moved", this.#at());
    });
  }

  /** Once, in a store from before the pull requests of a step were followed. */
  #lookInSteps(): void {
    if (this.meta("steps_looked_in")) return;
    this.#write(() => {
      const steps = this.#db
        .query(
          `SELECT id FROM your_steps
           WHERE withdrawn_at IS NULL AND body LIKE '%github.com/%/pull/%'
           ORDER BY asked_at DESC LIMIT ${LOOK_BACK}`,
        )
        .all() as { id: string }[];
      for (const { id } of steps) this.#mentionInStep(id);
      this.setMeta("steps_looked_in", this.#at());
    });
  }

  close(): void {
    this.#db.run("PRAGMA wal_checkpoint(TRUNCATE)");
    this.#db.close();
    this.#lock.close();
  }

  // ------------------------------------------------------------------ plumbing

  #at(): string {
    return this.#now().toISOString();
  }

  /** Runs a change in one transaction, then tells the listeners if anything was logged. */
  #write<T>(work: () => T): T {
    this.#changed = false;
    const result = this.#db.transaction(work).immediate();
    if (this.#changed) for (const listener of this.#listeners) listener();
    return result;
  }

  #log(
    type: ChangeType,
    thread: string | null,
    message: string | null = null,
    pad: string | null = null,
    date: string | null = null,
  ): number {
    this.#changed = true;
    const { lastInsertRowid } = this.#db
      .query(
        `INSERT INTO changes (type, thread_id, message_id, pad, date, at)
         VALUES ($type, $thread, $message, $pad, $date, $at)`,
      )
      .run({ type, thread, message, pad, date, at: this.#at() });
    const cursor = Number(lastInsertRowid);
    if (cursor % 500 === 0) {
      // By the row and not by the number: the numbers have gaps where steps of work were.
      this.#db
        .query(
          `DELETE FROM changes WHERE cursor <=
           (SELECT cursor FROM changes ORDER BY cursor DESC LIMIT 1 OFFSET $keep)`,
        )
        .run({ keep: KEEP_CHANGES });
    }
    return cursor;
  }

  // --------------------------------------------------------------- live updates

  /** Tells open pages that a pad was saved, or that who edits it changed. The bot is told nothing. */
  notePad(type: "pad.saved" | "pad.lock", key: string): void {
    this.#write(() => this.#log(type, null, null, key));
  }

  /** Calls back after each commit that logged a change. Returns the way to stop. */
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Names this copy of the store. A restore gives it a new one, so old cursors are refused. */
  epoch(): string {
    return this.meta("epoch") ?? "";
  }

  latestCursor(): number {
    const row = this.#db.query("SELECT seq FROM sqlite_sequence WHERE name = 'changes'").get() as {
      seq: number;
    } | null;
    return row?.seq ?? 0;
  }

  /** The changes after a cursor, or null when the log does not reach back, or on, that far. */
  changesAfter(cursor: number, limit = 500): Change[] | null {
    const latest = this.latestCursor();
    if (cursor === latest) return [];
    const { oldest } = this.#db.query("SELECT min(cursor) AS oldest FROM changes").get() as {
      oldest: number | null;
    };
    if (cursor > latest || oldest === null || cursor < oldest - 1) return null;
    const rows = this.#db
      .query("SELECT * FROM changes WHERE cursor > $cursor ORDER BY cursor LIMIT $limit")
      .all({ cursor, limit }) as {
      cursor: number;
      type: ChangeType;
      thread_id: string | null;
      message_id: string | null;
      pad: string | null;
      date: string | null;
      at: string;
    }[];
    return rows.map((row) => ({
      cursor: row.cursor,
      type: row.type,
      subjects: {
        ...(row.thread_id ? { thread: row.thread_id } : {}),
        ...(row.message_id ? { message: row.message_id } : {}),
        ...(row.pad ? { pad: row.pad } : {}),
        ...(row.date ? { date: row.date } : {}),
      },
      at: row.at,
    }));
  }

  // -------------------------------------------------------------------- settings

  meta(key: string): string | null {
    const row = this.#db.query("SELECT value FROM meta WHERE key = $key").get({ key }) as {
      value: string;
    } | null;
    return row?.value ?? null;
  }

  setMeta(key: string, value: string): void {
    this.#db
      .query("INSERT OR REPLACE INTO meta (key, value) VALUES ($key, $value)")
      .run({ key, value });
  }

  // --------------------------------------------------------------------- threads

  #thread(id: string): ThreadRow {
    const row = this.#db.query("SELECT * FROM threads WHERE id = $id").get({ id });
    if (!row) throw new StoreError("not_found", "There is no such thread.");
    return row as ThreadRow;
  }

  /** `named`: the bot called it so. Otherwise the title is from the first message. */
  #newThread(title: string, named?: { icon: string | null }): ThreadRow {
    const at = this.#at();
    const id = newId();
    const cursor = this.#log("thread.created", id);
    this.#db
      .query(
        `INSERT INTO threads
           (id, title, auto_title, bot_title, bot_icon, created_at, updated_at, cursor)
         VALUES ($id, $title, $title, $bot, $icon, $at, $at, $cursor)`,
      )
      .run({ id, title, bot: named ? title : null, icon: named?.icon ?? null, at, cursor });
    return this.#thread(id);
  }

  /**
   * Sets what the bot or the person calls a thread. Null takes back what that one had set, and an
   * empty icon is the person's wish for none. What the person set the bot cannot change: then the
   * whole change is refused. It is quiet: the thread keeps its place, its time and its read mark.
   */
  nameThread(
    id: string,
    by: "bot" | "person",
    change: { title?: string | null; icon?: string | null },
  ): ThreadNames & { id: string } {
    const { title, icon } = change;
    const isNone = icon === "" && by === "person";
    const next: Record<string, string | null> = {
      ...(title === undefined ? {} : { title: title === null ? null : threadTitle(title) }),
      ...(icon === undefined ? {} : { icon: icon === null || isNone ? icon : threadIcon(icon) }),
    };
    return this.#write(() => {
      const row = this.#thread(id);
      const fields = (["title", "icon"] as const).filter((field) => field in next);
      const held = fields.filter((field) => row[`person_${field}`] !== null);
      if (by === "bot" && held.length) {
        throw new StoreError(
          "held_by_person",
          `The person set the ${held.join(" and the ")} of this thread. Nothing was changed.`,
          undefined,
          held,
        );
      }
      const changed = fields.filter((field) => row[`${by}_${field}`] !== next[field]);
      for (const field of changed) {
        this.#db
          .query(`UPDATE threads SET ${by}_${field} = $value WHERE id = $id`)
          .run({ id, value: next[field] ?? null });
      }
      if (changed.length) {
        this.#db
          .query(
            "UPDATE threads SET title = coalesce(person_title, bot_title, auto_title) WHERE id = $id",
          )
          .run({ id });
        this.#log("thread.named", id);
      }
      return { id, ...namesOf(this.#thread(id)) };
    });
  }

  /**
   * Takes a thread out of the chat list. It deletes nothing, and marks it read for the person. Doing it
   * again changes nothing. `after` is how far the log went for whoever chose to: with a message since,
   * it is refused. The bot may not archive a thread where something is open.
   */
  archiveThread(
    id: string,
    by: Author,
    { person, after, reason }: { person: string; after?: number; reason?: string },
  ): ThreadSummary {
    return this.#write(() => {
      const row = this.#thread(id);
      if (row.archived_at) return this.#summary(row, person);
      if (after !== undefined) {
        const isNew = this.#db
          .query("SELECT 1 FROM messages WHERE thread_id = $id AND landed > $after LIMIT 1")
          .get({ id, after });
        if (isNew) {
          throw new StoreError("new_messages", "Something new came in this thread, so it stays.");
        }
      }
      if (by === "bot") this.#refuseOpen(id, "It was not archived.");
      this.markRead(person, id, this.latestCursor());
      const cursor = this.#log("thread.archived", id);
      this.#db
        .query(
          `UPDATE threads SET archived_at = $at, archived_by = $by, archived_reason = $reason,
           archived_cursor = $cursor WHERE id = $id`,
        )
        .run({ id, at: this.#at(), by, reason: reason ?? null, cursor });
      this.#done.archived(id, by);
      return this.thread(id, person);
    });
  }

  /** Refuses what the bot may only do in a thread with nothing open. `so` says what was not done. */
  #refuseOpen(id: string, so: string): void {
    const { asks = 0, steps = 0, approvals = [] } = this.#needs(id).get(id) ?? {};
    const needs = asks + steps + approvals.length;
    const owes = this.#owed.openIn(id)?.open ?? 0;
    const work = this.#openWork(id)?.open ?? 0;
    const open = [
      ...(needs
        ? [`${counted(needs, "thing")} that need${needs === 1 ? "s" : ""} the person`]
        : []),
      ...(owes ? [`${counted(owes, "thing")} you owe`] : []),
      ...(work ? [`${counted(work, "worker")} at it`] : []),
    ];
    if (open.length) {
      throw new StoreError("still_open", `This thread has ${open.join(", ")}. ${so}`);
    }
  }

  /** Moves a thread back to its place in the chat list. One that is there already stays as it is. */
  unarchiveThread(id: string, person: string): ThreadSummary {
    return this.#write(() => {
      this.#thread(id);
      this.#unarchive(id);
      return this.thread(id, person);
    });
  }

  /**
   * The same in a transaction of the caller's, for whatever shows that a thread is not done. Says
   * whether it was archived.
   */
  #unarchive(id: string): boolean {
    const { changes } = this.#db
      .query(
        `UPDATE threads SET archived_at = NULL, archived_by = NULL, archived_reason = NULL,
         archived_cursor = NULL WHERE id = $id AND archived_at IS NOT NULL`,
      )
      .run({ id });
    if (changes) this.#log("thread.unarchived", id);
    return changes > 0;
  }

  /**
   * The latest threads, and any other one where something needs the person, the bot owes something or a
   * worker is at it. Latest first. Archived ones are only among the others, unless `archived` asks for
   * them too, or for nothing else.
   */
  threadsForBot(limit: number, archived: "without" | "with" | "only" = "without"): BotThread[] {
    const needs = new Map<string, number>();
    for (const [thread, { asks, steps, approvals }] of this.#needs()) {
      // A step that is put off needs nobody yet.
      const count = asks + steps + approvals.length;
      if (count) needs.set(thread, count);
    }
    const rows =
      archived === "only"
        ? this.#archivedRows(limit)
        : (this.#db
            .query(
              `SELECT * FROM threads WHERE id IN
                 (SELECT id FROM threads ${archived === "with" ? "" : "WHERE archived_at IS NULL"}
                  ORDER BY cursor DESC LIMIT $limit)
               OR id IN (SELECT thread_id FROM work WHERE ended_at IS NULL)
               OR id IN (SELECT thread_id FROM owed WHERE state = 'open' AND wakes_at IS NULL)
               OR id IN (SELECT value FROM json_each($needing))
               ORDER BY cursor DESC`,
            )
            .all({ limit, needing: JSON.stringify([...needs.keys()]) }) as ThreadRow[]);
    return rows.map((row) => ({
      id: row.id,
      ...namesOf(row),
      updated_at: row.updated_at,
      needs: needs.get(row.id) ?? 0,
      work: this.#openWork(row.id)?.open ?? 0,
      owes: this.#owed.openIn(row.id)?.open ?? 0,
      archived: archivedOf(row),
      started_by: this.#botStarts.of(row.id) ? "bot" : "person",
      topic: this.#botStarts.of(row.id)?.topic ?? null,
    }));
  }

  /** The archived threads, the one archived last first. */
  #archivedRows(limit: number, before = Number.MAX_SAFE_INTEGER): ThreadRow[] {
    return this.#db
      .query(
        `SELECT * FROM threads WHERE archived_cursor < $before
         ORDER BY archived_cursor DESC LIMIT $limit`,
      )
      .all({ before, limit }) as ThreadRow[];
  }

  /** The bot's messages that landed after the person's read mark. One whose steps still run has not. */
  #unread(person: string, thread: string): Unread | null {
    const rows = this.#db
      .query(
        `SELECT id FROM messages WHERE thread_id = $thread AND author = 'bot'
         AND landed > coalesce((SELECT cursor FROM reads WHERE person = $person AND thread_id = $thread), 0)
         ORDER BY seq`,
      )
      .all({ person, thread }) as { id: string }[];
    return rows[0] ? { first: rows[0].id, count: rows.length } : null;
  }

  /**
   * How far what the person sent since the last thing the bot began to answer has come, by the one
   * furthest behind. An answer on a card is sent when it is given, whatever the age of the card.
   */
  #pending(thread: string): ThreadSummary["pending"] {
    const rows = this.#db
      .query(
        `WITH sent AS (
           SELECT created_at, 'm' AS kind, seq AS place, stage, read_ended_at,
             EXISTS (SELECT 1 FROM answered WHERE asked_id = messages.id) AS begun
           FROM messages WHERE thread_id = $thread AND author = 'person'
           UNION ALL
           SELECT at, 'n', id, stage, read_ended_at, begun_at IS NOT NULL FROM card_answers
           WHERE thread_id = $thread
         ), ordered AS (
           SELECT *, sum(begun) OVER (ORDER BY created_at DESC, kind DESC, place DESC) AS later
           FROM sent
         )
         SELECT iif(stage = 'reading' AND read_ended_at IS NOT NULL, 'read', stage) AS stage, created_at
         FROM ordered WHERE later = 0 AND stage IS NOT NULL
         ORDER BY created_at, kind, place`,
      )
      .all({ thread }) as { stage: Stage; created_at: string }[];
    const stage = STAGES.find((name) => rows.some((row) => row.stage === name));
    const behind = rows.filter((row) => row.stage === stage);
    const newest = behind.at(-1);
    return stage && newest
      ? { stage, created_at: newest.created_at, at_stage: behind.length, count: rows.length }
      : null;
  }

  /** What needs the person, of one thread or of all, by thread. */
  #needs(thread: string | null = null): Map<string, NonNullable<ThreadSummary["needs"]>> {
    const rows = this.#db
      .query(
        `SELECT thread_id AS thread, 'ask' AS kind, NULL AS at FROM asks a
         WHERE ($thread IS NULL OR thread_id = $thread) AND withdrawn_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM ask_answers WHERE ask_id = a.id)
         UNION ALL
         SELECT thread_id, 'ask', NULL FROM decisions d
         WHERE ($thread IS NULL OR thread_id = $thread) AND withdrawn_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM decision_answers WHERE decisions_id = d.id)
         UNION ALL
         SELECT thread_id, 'approval', json_extract(body, '$.ends') AS ends FROM approval_requests
         WHERE ($thread IS NULL OR thread_id = $thread) AND answered_at IS NULL AND ends > $now
         UNION ALL
         SELECT thread_id, iif(w.until > $now, 'later', 'step'), w.until FROM your_steps s
         LEFT JOIN your_step_answers w ON w.step_id = s.id
           AND w.number = (SELECT max(number) FROM your_step_answers WHERE step_id = s.id)
         WHERE ($thread IS NULL OR thread_id = $thread) AND withdrawn_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM record_links WHERE id = s.id AND closed_at IS NOT NULL)
         AND (w.id IS NULL OR w.answer = 'later' OR w.check_ok = 0)`,
      )
      .all({ thread, now: this.#at() }) as {
      thread: string;
      kind: "ask" | "approval" | "step" | "later";
      at: string;
    }[];
    const all = new Map<string, NonNullable<ThreadSummary["needs"]>>();
    for (const { thread: of, kind, at } of rows) {
      const needs = all.get(of) ?? { asks: 0, steps: 0, later: [], approvals: [] };
      if (kind === "approval") needs.approvals.push(at);
      else if (kind === "later") needs.later.push(at);
      else needs[`${kind}s`] += 1;
      all.set(of, needs);
    }
    return all;
  }

  #summary(row: ThreadRow, person: string, needs = this.#needs(row.id)): ThreadSummary {
    const last = this.#db
      .query("SELECT * FROM messages WHERE thread_id = $id ORDER BY seq DESC LIMIT 1")
      .get({ id: row.id }) as MessageRow | null;
    const steps = last?.run ? this.#steps(last.id) : [];
    const files = last
      ? (this.#db
          .query(
            `SELECT (SELECT count(*) FROM attachments WHERE message_id = $id)
               + (SELECT count(*) FROM pages WHERE message_id = $id) AS n`,
          )
          .get({ id: last.id }) as { n: number })
      : { n: 0 };
    const byBot = this.#botStarts.of(row.id);
    return {
      id: row.id,
      ...namesOf(row),
      started_by: byBot ? "bot" : "person",
      from: byBot?.from ?? null,
      created_at: row.created_at,
      updated_at: row.updated_at,
      cursor: row.cursor,
      unread: this.#unread(person, row.id)?.count ?? 0,
      last: last && {
        author: last.author,
        text: this.inWords(last.text || this.#cardWords(last.id)).slice(0, 200),
        files: files.n,
        run: last.run,
        step: steps.at(-1)?.text ?? null,
      },
      pending: this.#pending(row.id),
      work: this.#openWork(row.id),
      owed: this.#owed.openIn(row.id),
      needs: needs.get(row.id) ?? null,
      ready: this.#done.isOpenIn(row.id),
      archived: archivedOf(row),
    };
  }

  /** What the list says of a message that is only cards. */
  #cardWords(message: string): string {
    const row = this.#db
      .query(
        `SELECT c.kind,
           coalesce(json_extract(a.body, '$.text'), 'To confirm: ' || json_extract(d.body, '$.title'),
             'Your step: ' || json_extract(s.body, '$.title'),
             'All done: ' || json_extract(f.body, '$.summary')) AS asked
         FROM cards c LEFT JOIN asks a ON a.id = json_extract(c.body, '$.ask')
         LEFT JOIN decisions d ON d.id = json_extract(c.body, '$.decisions')
         LEFT JOIN your_steps s ON s.id = json_extract(c.body, '$.step')
         LEFT JOIN done_cards f ON f.id = json_extract(c.body, '$.done')
         WHERE c.message_id = $message
           AND c.kind IN ('approval', 'ask', 'decisions', 'step', 'done')
         ORDER BY c.position LIMIT 1`,
      )
      .get({ message }) as {
      kind: "approval" | "ask" | "decisions" | "step" | "done";
      asked: string | null;
    } | null;
    if (!row) return "";
    return row.kind === "approval" ? "Asked for your approval" : (row.asked ?? "");
  }

  thread(id: string, person: string): ThreadSummary {
    return this.#summary(this.#thread(id), person);
  }

  // ------------------------------------------------------- links to other threads

  /** Where a place leads. A message that is not in that thread is null. Null: there is no such thread. */
  #placed({ thread, message }: ThreadPlace): { row: ThreadRow; message: string | null } | null {
    const row = this.#db
      .query("SELECT * FROM threads WHERE id = $thread")
      .get({ thread }) as ThreadRow | null;
    const isThere =
      message &&
      this.#db
        .query("SELECT 1 FROM messages WHERE id = $message AND thread_id = $thread")
        .get({ message, thread });
    return row && { row, message: isThere ? message : null };
  }

  /** Words with each thread in them by what it is called, for where there can be no link. */
  inWords(text: string): string {
    return withTitles(text, (thread) => this.#placed({ thread, message: null })?.row.title ?? null);
  }

  /** What the bot named in what it posted and is not there, as it wrote it. */
  unknownThreads(posted: unknown): { unknown_threads?: string[] } {
    const unknown = wordsIn(posted)
      .flatMap(threadsIn)
      .filter((place) => {
        const placed = this.#placed(place);
        return !placed || placed.message !== place.message;
      })
      .map(threadName);
    return unknown.length ? { unknown_threads: [...new Set(unknown)] } : {};
  }

  /**
   * The threads that the messages of a thread and the cards on them name, as they are now, with the one
   * it grew out of and those that grew out of it.
   */
  linksOf(thread: string, person: string): ThreadLink[] {
    this.#thread(thread);
    const said = this.#db
      .query(
        `SELECT json_quote(text) AS body FROM messages WHERE thread_id = $thread
         AND (instr(text, 'thread:') OR instr(text, '/chat/'))
         UNION ALL SELECT body FROM asks WHERE thread_id = $thread AND instr(body, 'thread:')
         UNION ALL SELECT body FROM decisions WHERE thread_id = $thread AND instr(body, 'thread:')
         UNION ALL SELECT body FROM your_steps WHERE thread_id = $thread AND instr(body, 'thread:')
         UNION ALL SELECT body FROM done_cards WHERE thread_id = $thread AND instr(body, 'thread:')
         UNION ALL SELECT json_array(what, waits_on, words) AS body FROM owed
           WHERE thread_id = $thread AND instr(concat_ws(' ', what, waits_on, words), 'thread:')`,
      )
      .all({ thread }) as { body: string }[];
    const links = new Map<string, ThreadLink>();
    const from = this.#botStarts.of(thread)?.from;
    const places = [
      ...(from ? [from] : []),
      ...this.#botStarts.startedFrom(thread).map((id) => ({ thread: id, message: null })),
      ...said.flatMap(({ body }) => wordsIn(JSON.parse(body)).flatMap(placesIn)),
    ];
    for (const place of places) {
      const placed = this.#placed(place);
      if (!placed || (!links.has(place.thread) && links.size >= MOST_LINKS)) continue;
      const link = links.get(place.thread) ?? this.#linkOf(placed.row, person);
      if (placed.message && !link.messages.includes(placed.message)) {
        link.messages.push(placed.message);
      }
      links.set(link.id, link);
    }
    return [...links.values()];
  }

  #linkOf(row: ThreadRow, person: string): ThreadLink {
    const { title, icon } = namesOf(row);
    return {
      id: row.id,
      title,
      icon,
      unread: this.#unread(person, row.id)?.count ?? 0,
      needs: this.#needs(row.id).get(row.id) ?? null,
      archived: row.archived_at !== null,
      messages: [],
    };
  }

  /** The chat list, or with `archived` the threads that are out of it. */
  threads(
    person: string,
    options: { before?: number | undefined; limit?: number; archived?: boolean } = {},
  ): ThreadList {
    const limit = options.limit ?? 50;
    const before = options.before ?? Number.MAX_SAFE_INTEGER;
    const rows = options.archived
      ? this.#archivedRows(limit + 1, before)
      : (this.#db
          .query(
            `SELECT * FROM threads WHERE cursor < $before AND archived_at IS NULL
             ORDER BY cursor DESC LIMIT $limit`,
          )
          .all({ before, limit: limit + 1 }) as ThreadRow[]);
    const page = rows.slice(0, limit);
    const unread = this.#db
      .query(
        `SELECT m.thread_id AS thread, count(*) AS n FROM messages m
         LEFT JOIN reads r ON r.person = $person AND r.thread_id = m.thread_id
         WHERE m.author = 'bot' AND m.landed > coalesce(r.cursor, 0)
         GROUP BY m.thread_id`,
      )
      .all({ person }) as { thread: string; n: number }[];
    const needs = this.#needs();
    const { archived } = this.#db
      .query("SELECT count(archived_cursor) AS archived FROM threads")
      .get() as { archived: number };
    const last = page.at(-1);
    const end = options.archived ? last?.archived_cursor : last?.cursor;
    return {
      threads: page.map((row) => this.#summary(row, person, needs)),
      next: rows.length > limit ? (end ?? null) : null,
      unread: unread.reduce((sum, { n }) => sum + n, 0),
      unread_threads: unread.map(({ thread }) => thread),
      archived,
      as_of: this.latestCursor(),
    };
  }

  /** What each thread is called, with no word of what was said in it. */
  titles(): ThreadTitles {
    const rows = this.#db.query("SELECT * FROM threads ORDER BY cursor DESC").all() as ThreadRow[];
    return {
      threads: rows.map((row) => {
        const { title, icon } = namesOf(row);
        return {
          id: row.id,
          title,
          icon,
          updated_at: row.updated_at,
          cursor: row.cursor,
          archived: row.archived_at !== null,
        };
      }),
      as_of: this.latestCursor(),
    };
  }

  // -------------------------------------------------------------------- messages

  #messageRow(id: string): MessageRow {
    const row = this.#db.query("SELECT * FROM messages WHERE id = $id").get({ id });
    if (!row) throw new StoreError("not_found", "There is no such message.");
    return row as MessageRow;
  }

  #steps(message: string): Step[] {
    return this.#db
      .query("SELECT text, at FROM steps WHERE message_id = $message ORDER BY seq")
      .all({ message }) as Step[];
  }

  /** The person's messages one of the bot's answers, oldest first. */
  #answers(message: string): string[] {
    const rows = this.#db
      .query(
        `SELECT m.id FROM answered a JOIN messages m ON m.id = a.asked_id
         WHERE a.message_id = $message ORDER BY m.seq`,
      )
      .all({ message }) as { id: string }[];
    return rows.map((row) => row.id);
  }

  #files(message: string): AttachmentRow[] {
    return this.#db
      .query("SELECT * FROM attachments WHERE message_id = $message ORDER BY position")
      .all({ message }) as AttachmentRow[];
  }

  #message(row: MessageRow): Message {
    const cards = this.#db
      .query("SELECT id, message_id, body FROM cards WHERE message_id = $id ORDER BY position")
      .all({ id: row.id }) as CardRow[];
    return {
      id: row.id,
      thread: row.thread_id,
      author: row.author,
      text: row.text,
      created_at: row.created_at,
      run: row.run && {
        state: row.run,
        steps: this.#steps(row.id),
        started_at: row.created_at,
        ended_at: row.run_ended_at,
        stop_seen: row.stop_seen_at !== null,
      },
      cards: cards.map((card) => this.#card(card)),
      references: this.references.ofMessage(row.id),
      files: this.#files(row.id).map(attachment),
      page: this.#db.query(`${PAGE} WHERE message_id = $id`).get({ id: row.id }) as Page | null,
      answers: this.#answers(row.id),
      replaced_by: row.replaced_by,
      stage: stageOf(row, row.created_at),
      record: row.author === "person" ? this.#records.startedFrom(row.id) : null,
      landed: row.landed,
      ...this.#padOf(row),
      ...this.#lines(row.id),
    };
  }

  #padOf({ id, author }: MessageRow): Pick<Message, "pad"> {
    const pad = author === "person" ? this.messagePads.of(id) : null;
    return pad ? { pad } : {};
  }

  /** What the Desk itself said after a message. */
  #lines(message: string): Pick<Message, "lines"> {
    const lines = this.#db
      .query("SELECT at, text FROM desk_lines WHERE message_id = $message ORDER BY seq")
      .all({ message }) as NonNullable<Message["lines"]>;
    return lines.length ? { lines } : {};
  }

  /** A card as it is shown: what it refers to is read now. */
  #card({ id, body }: CardRow): Card {
    const card = JSON.parse(body) as StoredCard;
    switch (card.kind) {
      case "approval":
        return { kind: card.kind, request: this.approvalRequest(card.request), id };
      case "work": {
        const [row] = this.#workRows("id = $id", { id: card.work });
        if (!row) throw new StoreError("not_found", "There is no such work.");
        const { ref: _, repo: _repo, branch: _branch, ...work } = this.#work(row);
        return { kind: card.kind, work, id };
      }
      case "ask":
        return { kind: card.kind, ask: this.#asks.get(card.ask), id };
      case "decisions":
        return { kind: card.kind, decisions: this.#decisions.get(card.decisions), id };
      case "step":
        return { kind: card.kind, step: this.#yourSteps.get(card.step), id };
      case "owed":
        return { kind: card.kind, owed: this.#owed.get(card.owed), id };
      case "done":
        return { kind: card.kind, done: this.#done.get(card.done), id };
      case "reference": {
        const reference = this.references.get(card.reference);
        if (!reference) throw new StoreError("not_found", "There is no such reference.");
        return { ...card, reference, id };
      }
      default:
        return { ...card, id };
    }
  }

  /** What a message keeps of a card the bot posted. All but a link are rows of their own. */
  #keep(thread: string, message: string, card: OldCard, at = this.#at()): StoredCard {
    switch (card.kind) {
      case "question": {
        const { text, options, recommended } = card;
        const asked = {
          text,
          options: options.map(({ label, detail }) => ({
            label,
            ...(detail ? { leads: detail } : {}),
          })),
          // An old one could recommend what is not there.
          recommended: recommended !== undefined && options[recommended] ? recommended + 1 : null,
        };
        return { kind: "ask", ask: this.#asks.add(thread, message, asked, at) };
      }
      case "ask": {
        if (!("text" in card)) return card;
        const { kind, ...asked } = card;
        return { kind, ask: this.#asks.add(thread, message, { options: [], ...asked }, at) };
      }
      case "decisions": {
        if (!("title" in card)) return card;
        return { kind: card.kind, decisions: this.#decisions.add(thread, message, card, at) };
      }
      case "step": {
        if (!("title" in card)) return card;
        const { kind, ...asked } = card;
        return { kind, step: this.#yourSteps.add(thread, message, asked, at) };
      }
      case "owed": {
        if (!("what" in card)) return card;
        const { kind, ...promised } = card;
        const owed = this.#owed.add(thread, message, promised, at);
        this.#linkNamed(thread, owed, promised.ref);
        return { kind, owed };
      }
      case "done": {
        if (!("summary" in card)) return card;
        return { kind: card.kind, done: this.#done.add(thread, message, card, at) };
      }
      case "pr": {
        const { title, url, number, line } = card;
        const item = itemAt(url);
        if (!item) {
          const named = number ? `${title} #${number}` : title;
          return { kind: "link", title: named, url, ...(line ? { line } : {}) };
        }
        const [named] = this.references.mention(thread, message, [item], at);
        if (!named) throw new StoreError("invalid", "That is no pull request.");
        return {
          kind: "reference",
          reference: named.id,
          said: { title, ...(line ? { line } : {}) },
        };
      }
      default:
        return card;
    }
  }

  /** Records the items a message names. Each that is new to the thread gets its card here. */
  #mention(thread: string, message: string, text: string, at = this.#at()): void {
    // What a card of the message shows already needs no second one.
    const shown = this.references.ofMessage(message);
    const keys = new Set(shown.map((reference: Item) => keyOf(reference)));
    const items = itemsIn(text)
      .filter((item) => !keys.has(keyOf(item)))
      .slice(0, LIMITS.references - shown.length);
    const named = this.references.mention(thread, message, items, at);
    this.#addCards(
      message,
      named.flatMap(({ id, isFirst }) => (isFirst ? [{ kind: "reference", reference: id }] : [])),
    );
  }

  /** Records the pull requests a step leads to. They get no card, because the step's own shows them. */
  #mentionInStep(id: string): void {
    const step = this.#yourSteps.get(id);
    const keys = new Set(
      this.references.ofMessage(step.message).map((reference: Item) => keyOf(reference)),
    );
    const items = pullsIn(step)
      .filter((item) => !keys.has(keyOf(item)))
      .slice(0, LIMITS.references - keys.size);
    this.references.mention(step.thread, step.message, items, step.asked_at);
  }

  /** Puts cards on a message, after those it has. */
  #addCards(message: string, cards: StoredCard[]): void {
    const { n: start } = this.#db
      .query("SELECT count(*) AS n FROM cards WHERE message_id = $message")
      .get({ message }) as { n: number };
    cards.forEach((card, i) => {
      this.#db
        .query(
          "INSERT INTO cards (id, message_id, position, kind, body) VALUES ($id, $message, $position, $kind, $body)",
        )
        .run({
          id: newId(),
          message,
          position: start + i,
          kind: card.kind,
          body: JSON.stringify(card),
        });
    });
  }

  /** What is open in a thread, whatever kind of card shows it. An item with two cards is there once. */
  openCards(thread: string): OpenCards {
    this.#thread(thread);
    const rows = this.#db
      .query(
        `SELECT c.id, c.message_id, c.body, m.created_at FROM cards c
         JOIN messages m ON m.id = c.message_id
         WHERE m.thread_id = $thread AND c.kind <> 'link' ORDER BY m.seq, c.position`,
      )
      .all({ thread }) as (CardRow & { created_at: string })[];
    const now = this.#at();
    const items = new Set<string>();
    const all = rows
      .map((row) => {
        const card = this.#card(row);
        return { message: row.message_id, since: openSince(card) ?? row.created_at, card };
      })
      .filter(({ card }) => {
        if (!isOpen(card, now)) return isPutOff(card, now);
        if (card.kind !== "reference") return true;
        const isNew = !items.has(card.reference.id);
        items.add(card.reference.id);
        return isNew;
      });
    // What only a worker has is on its card. What a message names too is there already.
    for (const row of rows) {
      const card = this.#card(row);
      if (card.kind !== "work") continue;
      for (const reference of card.work.references) {
        if (!isOpenReference(reference) || items.has(reference.id)) continue;
        items.add(reference.id);
        all.push({
          message: row.message_id,
          since: reference.opened_at ?? row.created_at,
          card: { kind: "reference", reference, id: placeOn(card.work, reference) },
        });
      }
    }
    const later = all.filter(({ card }) => isPutOff(card, now));
    const open = all.filter((item) => !later.includes(item));
    return { count: open.length, open: Object.groupBy(open, ({ card }) => card.kind), later };
  }

  /**
   * What needs the person in all threads. Whether a card does is asked of its kind, as for one thread.
   * Only the threads that count something are read, and none of their cards that were answered for good.
   * The records that no card stands for come beside them.
   */
  needsYou(): NeedsYou {
    const rows = this.#db
      .query(
        `SELECT c.id, c.message_id, c.body, m.created_at, t.id AS thread, t.title,
           nullif(coalesce(t.person_icon, t.bot_icon), '') AS icon
         FROM threads t
         JOIN messages m ON m.thread_id = t.id
         JOIN cards c ON c.message_id = m.id
         WHERE t.id IN (SELECT value FROM json_each($threads))
         AND c.kind IN (SELECT value FROM json_each($kinds))
         AND NOT EXISTS (SELECT 1 FROM ask_answers WHERE ask_id = json_extract(c.body, '$.ask'))
         AND NOT EXISTS
           (SELECT 1 FROM decision_answers WHERE decisions_id = json_extract(c.body, '$.decisions'))
         AND NOT EXISTS (SELECT 1 FROM approval_requests
           WHERE id = json_extract(c.body, '$.request') AND answered_at IS NOT NULL)
         ORDER BY m.seq, c.position`,
      )
      .all({
        threads: JSON.stringify([...this.#needs().keys()]),
        kinds: JSON.stringify(KINDS_FOR_PERSON),
      }) as (CardRow & NeedsItem["thread"] & { created_at: string; thread: string })[];
    const now = this.#at();
    const all = rows
      .map(({ thread, title, icon, ...row }) => {
        const card = this.#card(row);
        const since = openSince(card) ?? row.created_at;
        return { thread: { id: thread, title, icon }, message: row.message_id, since, card };
      })
      .toSorted(byPressing(now));
    const items = all.filter(({ card }) => isOpen(card, now));
    const sheets = this.#records.withoutCard();
    const records = sheets.flatMap((sheet) => sheet.records).filter(({ sent }) => !sent);
    return {
      count: items.length + records.length,
      items,
      later: all.filter(({ card }) => isPutOff(card, now)),
      sheets,
    };
  }

  /** What the bot owes the person in all threads. Nothing here is in `needsYou`, nor the other way. */
  owing(): Owing {
    const rows = this.#db
      .query(
        `SELECT c.id, c.message_id, c.body, coalesce(o.woke_at, o.at) AS at, o.wakes_at AS wakes,
           t.id AS thread, t.title, nullif(coalesce(t.person_icon, t.bot_icon), '') AS icon
         FROM owed o
         JOIN cards c ON c.message_id = o.message_id AND json_extract(c.body, '$.owed') = o.id
         JOIN threads t ON t.id = o.thread_id
         WHERE o.state = 'open' ORDER BY o.wakes_at, coalesce(o.woke_at, o.at), c.rowid`,
      )
      .all() as (CardRow &
      NeedsItem["thread"] & { at: string; wakes: string | null; thread: string })[];
    const itemOf = ({ thread, title, icon, at, ...row }: (typeof rows)[number]): NeedsItem => ({
      thread: { id: thread, title, icon },
      message: row.message_id,
      since: at,
      card: this.#card(row),
    });
    const items = rows.filter(({ wakes }) => wakes === null).map(itemOf);
    const scheduled = rows.filter(({ wakes }) => wakes !== null).map(itemOf);
    return { count: items.length, items, scheduled };
  }

  /** What the person finished from one moment until another, the latest first. */
  finishedBetween(from: string, to: string): DoneLine[] {
    return finishedBetween(this.#db, from, to);
  }

  message(thread: string, id: string): Message {
    const row = this.#messageRow(id);
    if (row.thread_id !== thread) throw new StoreError("not_found", "There is no such message.");
    return this.#message(row);
  }

  messages(
    thread: string,
    options: { before?: string | undefined; limit?: number; person?: string | undefined } = {},
  ): MessagePage {
    this.#thread(thread);
    const limit = options.limit ?? 100;
    let before = Number.MAX_SAFE_INTEGER;
    if (options.before) {
      const row = this.#messageRow(options.before);
      if (row.thread_id !== thread) throw new StoreError("not_found", "There is no such message.");
      before = row.seq;
    }
    const rows = this.#db
      .query(
        "SELECT * FROM messages WHERE thread_id = $thread AND seq < $before ORDER BY seq DESC LIMIT $limit",
      )
      .all({ thread, before, limit: limit + 1 }) as MessageRow[];
    const page = rows.slice(0, limit).reverse();
    return {
      messages: page.map((row) => this.#message(row)),
      earlier: rows.length > limit ? (page[0]?.id ?? null) : null,
      unread: options.person && !options.before ? this.#unread(options.person, thread) : null,
    };
  }

  #insertMessage(row: {
    thread: string;
    author: Author;
    text: string;
    run?: RunState | null;
    sendKey?: string | null;
  }): { id: string } {
    const id = newId();
    this.#db
      .query(
        `INSERT INTO messages (id, thread_id, author, text, created_at, run, send_key, stage)
         VALUES ($id, $thread, $author, $text, $at, $run, $sendKey, $stage)`,
      )
      .run({
        id,
        at: this.#at(),
        thread: row.thread,
        author: row.author,
        text: row.text,
        run: row.run ?? null,
        sendKey: row.sendKey ?? null,
        stage: row.author === "person" ? "sent" : null,
      });
    return { id };
  }

  /** Logs the change and moves its thread to the top. `landed` marks the message readable. */
  #touch(type: ChangeType, thread: string, message: string, landed: boolean): void {
    const cursor = this.#log(type, thread, message);
    this.#db
      .query("UPDATE threads SET cursor = $cursor, updated_at = $at WHERE id = $thread")
      .run({ cursor, thread, at: this.#at() });
    if (landed) {
      this.#db
        .query("UPDATE messages SET landed = $cursor WHERE id = $message")
        .run({ cursor, message });
    }
  }

  /**
   * Puts uploaded files on a message. A file already on a message of the same thread is shared
   * with this one, which is how a resent message keeps its attachments.
   */
  #attach(ids: string[], message: string, thread: string, author: Author): void {
    const start = this.#files(message).length;
    ids.forEach((id, i) => {
      const row = this.#db
        .query("SELECT * FROM attachments WHERE id = $id")
        .get({ id }) as AttachmentRow | null;
      if (!row || row.author !== author) {
        throw new StoreError("invalid", "An attachment is missing. Attach it again.");
      }
      const position = start + i;
      if (row.message_id === null) {
        this.#db
          .query(
            "UPDATE attachments SET message_id = $message, position = $position WHERE id = $id",
          )
          .run({ message, position, id });
        return;
      }
      if (this.#messageRow(row.message_id).thread_id !== thread) {
        throw new StoreError("invalid", "An attachment belongs to another thread.");
      }
      this.#db
        .query(
          `INSERT INTO attachments (id, blob, message_id, position, author, name, type, size, sha256, created_at)
           VALUES ($new, $blob, $message, $position, $author, $name, $type, $size, $sha256, $at)`,
        )
        .run({
          new: newId(),
          blob: row.blob,
          message,
          position,
          author: row.author,
          name: row.name,
          type: row.type,
          size: row.size,
          sha256: row.sha256,
          at: this.#at(),
        });
    });
  }

  /** The bot's latest work in answer to a message, or to no message at all. */
  #latestAnswer(thread: string, asked: string | null): MessageRow | null {
    const which = asked
      ? "id IN (SELECT message_id FROM answered WHERE asked_id = $asked)"
      : "$asked IS NULL AND NOT EXISTS (SELECT 1 FROM answered WHERE message_id = messages.id)";
    return this.#db
      .query(
        `SELECT * FROM messages WHERE thread_id = $thread AND author = 'bot' AND run IS NOT NULL
         AND ${which} ORDER BY seq DESC LIMIT 1`,
      )
      .get({ thread, asked }) as MessageRow | null;
  }

  /**
   * A message from the person, in a thread or starting one. `sendKey` makes a repeated send of the
   * same message harmless. `replaces` is the person's stopped message this one is sent in place of.
   * A thread can be started from a record of the bot's, which then belongs to it.
   */
  sendFromPerson(input: {
    person: string;
    thread: string | null;
    text: string;
    files: string[];
    sendKey: string;
    replaces?: string | undefined;
    /** Only where it starts a thread. */
    record?: RecordName | undefined;
    /** When its text is lines of a pad. */
    pad?: NewSentLines | undefined;
    /** Who a record is written as, where the thread is written onto one. */
    author?: CommitAuthor | undefined;
  }): { thread: string; message: Message; repeated: boolean } {
    const text = input.text.trim();
    if (!text && input.files.length === 0) {
      throw new StoreError("invalid", "Write something or attach a file.");
    }
    return this.#write(() => {
      const sent = this.sentWith(input.sendKey);
      if (sent) return { thread: sent.thread, message: sent, repeated: true };

      const { record, pad } = input;
      // The words of the first line, without its bullet and its box.
      const titled = pad?.from.lines.find((line) => line.text)?.text ?? text;
      const about = record ? this.#records.toStart(record) : null;
      const thread = input.thread
        ? this.#thread(input.thread)
        : about === null
          ? this.#newThread(titleFrom(titled, input.files.length))
          : this.#newThread(titleOfRecord(about), { icon: null });
      this.#unarchive(thread.id);
      this.#done.outdated(thread.id);
      const { id } = this.#insertMessage({
        thread: thread.id,
        author: "person",
        text,
        sendKey: input.sendKey,
      });
      this.#attach(input.files, id, thread.id, "person");
      this.#mention(thread.id, id, text);
      if (pad) this.messagePads.keep(id, pad.from, pad.unmarked);
      if (input.replaces) this.#replace(thread.id, input.replaces, id);
      if (record && about !== null) this.#records.started(record, about, thread.id, id);
      const from = this.#records.startedFrom(id);
      if (from && input.author && this.#records.writesThread(from)) {
        this.acts.add(
          {
            by: input.person,
            author: input.author,
            contract: "task",
            sheet: from.sheet,
            record: from.id,
            did: CHAT,
            sets: { thread: `${thread.id}#${id}` },
          },
          from.title,
        );
      }
      this.#touch("message.created", thread.id, id, true);
      return { thread: thread.id, message: this.message(thread.id, id), repeated: false };
    });
  }

  /** What was sent with this key already. */
  sentWith(key: string): Message | null {
    const row = this.#db
      .query("SELECT * FROM messages WHERE send_key = $key")
      .get({ key }) as MessageRow | null;
    return row && this.#message(row);
  }

  #replace(thread: string, old: string, id: string): void {
    const row = this.#messageRow(old);
    if (row.thread_id !== thread || row.author !== "person") {
      throw new StoreError("invalid", "Only your own message in this thread can be sent again.");
    }
    if (row.replaced_by) {
      throw new StoreError("already_replaced", "That message was already sent again.");
    }
    const answer = this.#latestAnswer(thread, old);
    if (answer?.run !== "stopped") {
      throw new StoreError("not_stopped", "Only a message whose answer you stopped can be resent.");
    }
    this.#db.query("UPDATE messages SET replaced_by = $id WHERE id = $old").run({ id, old });
    this.#records.sentAgain(old, id);
    this.messagePads.sentAgain(old, id);
    this.#log("message.changed", thread, old);
    this.#log("message.changed", thread, answer.id);
  }

  /** Stops a run. Stopping one that has already ended changes nothing and says how it ended. */
  stop(thread: string, id: string): Message {
    return this.#write(() => {
      const row = this.#messageRow(id);
      if (row.thread_id !== thread || row.run === null) {
        throw new StoreError("not_found", "There is no such run.");
      }
      if (row.run === "live") {
        this.#db
          .query("UPDATE messages SET run = 'stopped', run_ended_at = $at WHERE id = $id")
          .run({ id, at: this.#at() });
        this.#touch("message.changed", thread, id, false);
      }
      return this.message(thread, id);
    });
  }

  markRead(person: string, thread: string, cursor: number): void {
    this.#write(() => {
      this.#thread(thread);
      const before = this.#unread(person, thread)?.count;
      this.#db
        .query(
          `INSERT INTO reads (person, thread_id, cursor) VALUES ($person, $thread, $cursor)
           ON CONFLICT (person, thread_id) DO UPDATE SET cursor = max(cursor, excluded.cursor)`,
        )
        .run({ person, thread, cursor: Math.min(cursor, this.latestCursor()) });
      if (this.#unread(person, thread)?.count !== before) this.#log("thread.read", thread);
    });
  }

  // ----------------------------------------------------------------- the bot's side

  /** Starts a chat with what the bot posts in it. */
  startFromBot(
    start: NewBotThread,
    post: NewBotPost,
    limit: number,
  ): { message: Message } | ExistingThread {
    if (post.step !== undefined) {
      throw new StoreError(
        "invalid",
        "A new thread opens with what you have to say: a card or a short report. A step comes after that.",
      );
    }
    return this.#start(start, post.answers, limit, (thread) => ({
      message: this.#post(thread, [], post),
    }));
  }

  /** The same with a request card. */
  startWithApproval(
    start: NewBotThread,
    post: Pick<NewBotPost, "answers" | "text">,
    asks: NewApprovalRequest,
    limit: number,
  ): { request: ApprovalRequest; message: Message } | ExistingThread {
    return this.#start(start, post.answers, limit, (thread) =>
      this.#postRequest(thread, [], post.text, asks),
    );
  }

  /**
   * Starts a chat around its first message: both are there, or neither. An open chat with the topic is
   * given back instead. While a stop of the person's is recent, the bot must name the message it
   * answers, so that a stopped answer cannot turn up in a new chat by mistake.
   */
  #start<T>(
    start: NewBotThread,
    answers: NewBotPost["answers"],
    limit: number,
    open: (thread: string) => T,
  ): T | ExistingThread {
    const { title, icon, topic } = start;
    const named = { title: threadTitle(title), icon: icon === undefined ? null : threadIcon(icon) };
    const asked = this.#named({ answers });
    const origin = this.#grewFrom(start.from, asked);
    const about = [...asked];
    if (origin?.row && !asked.some(({ id }) => id === origin.row?.id)) about.push(origin.row);
    if (about.length) this.#refuse(about);
    return this.#write(() => {
      const existing = this.#botStarts.openWith(topic);
      if (existing) {
        return { existing: true, thread: existing, title: this.#thread(existing).title };
      }
      if (!asked.length && this.#stoppedLately()) {
        throw new StoreError(
          "answers_required",
          `The person stopped you less than ${STOP_HOLDS_MINUTES} minutes ago. A new thread must name the message it answers until then.`,
        );
      }
      this.#botStarts.refuseOver(limit);
      const { id } = this.#newThread(named.title, named);
      this.#botStarts.add(
        id,
        topic,
        origin && { thread: origin.thread, message: origin.row?.id ?? null },
      );
      // What it answers is in another thread, so the first message does not point at it.
      const opened = open(id);
      if (origin) {
        const message = this.#standsOn(origin.thread, origin.row ? [origin.row] : []);
        this.#addCards(message, [{ kind: "started", thread: id }]);
        this.#log("message.changed", origin.thread, message);
      }
      this.#heardAbout(asked);
      return opened;
    });
  }

  /** What a new chat grew out of: what the bot says, or else the latest message that it answers. */
  #grewFrom(
    from: NewBotThread["from"],
    asked: MessageRow[],
  ): { thread: string; row: MessageRow | null } | null {
    if (!from) {
      const row = asked.toSorted((a, b) => a.seq - b.seq).at(-1);
      return row ? { thread: row.thread_id, row } : null;
    }
    const { id: thread } = this.#thread(from.thread);
    const row = from.message ? this.#messageRow(from.message) : null;
    if (row && row.thread_id !== thread) {
      throw new StoreError("invalid", "The message it grew out of is in another thread.");
    }
    return { thread, row };
  }

  postFromBot(thread: string, post: NewBotPost): Message {
    const asked = this.#targets(thread, post);
    this.#refuse(asked, thread);
    return this.#write(() => {
      const message = this.#post(thread, asked, post);
      this.#heardAbout(asked);
      return message;
    });
  }

  /** A post shows the bot is there, and has read what it answers, whatever was reported before. */
  #heardAbout(asked: MessageRow[]): void {
    for (const row of asked) if (row.author === "person") this.#advance(row, "reading");
    const presence = this.#presenceRow();
    if (presence) this.#savePresence(presence, { ...presence, heard_at: this.#at() });
  }

  /**
   * A message of the person's, or one of the bot's with a card the person answered or with what it
   * owes, which it can come back to.
   */
  #fromPerson(id: string): MessageRow {
    const row = this.#messageRow(id);
    if (row.author === "person" || this.#cardAnswers.isOn(id) || this.#owed.isOn(id)) return row;
    throw new StoreError("invalid", "That is not a message from the person.");
  }

  /** What a post names of what the person sent, each once. */
  #named({ answers = [] }: NewBotPost): MessageRow[] {
    return [...new Set([answers].flat())].map((id) => this.#fromPerson(id));
  }

  /**
   * What a post answers: messages of the person's, and those with a card they answered. None only in
   * a thread where the person did neither.
   */
  #targets(thread: string, post: NewBotPost): MessageRow[] {
    this.#thread(thread);
    const asked = this.#named(post);
    if (asked.some((row) => row.thread_id !== thread)) {
      throw new StoreError("invalid", "That message is in another thread.");
    }
    if (asked.length) return asked;
    const wrote = this.#db
      .query(
        `SELECT 1 FROM messages WHERE thread_id = $thread AND author = 'person'
         UNION ALL SELECT 1 FROM card_answers WHERE thread_id = $thread LIMIT 1`,
      )
      .get({ thread });
    if (!wrote) return [];
    throw new StoreError(
      "answers_required",
      "Name what this answers: a message of the person's, or the one with the card they answered.",
    );
  }

  /** Whether the person stopped a run lately and has not sent its message again. */
  #stoppedLately(): boolean {
    const since = new Date(this.#now().getTime() - STOP_HOLDS_MINUTES * 60_000).toISOString();
    return Boolean(
      this.#db
        .query(
          `SELECT 1 FROM messages run
           LEFT JOIN answered ON answered.message_id = run.id
           LEFT JOIN messages asked ON asked.id = answered.asked_id
           WHERE run.run = 'stopped' AND run.run_ended_at >= $since AND asked.replaced_by IS NULL
           LIMIT 1`,
        )
        .get({ since }),
    );
  }

  /** Refuses a post when the bot may not answer one of the messages it names. */
  #refuse(asked: MessageRow[], thread?: string): void {
    const several = asked.length > 1;
    // Each is looked at before any is refused, so every stop the bot now knows of is recorded.
    const refusals = (asked.length ? asked : [null]).map((row) =>
      this.#refusal(row, several, thread),
    );
    const refusal = refusals.find(Boolean);
    if (refusal) throw refusal;
  }

  /** Why the bot may not answer this, if it may not. Records that the bot now knows of a stop. */
  #refusal(
    target: MessageRow | null,
    several: boolean,
    thread = target?.thread_id ?? "",
  ): StoreError | null {
    const answer = this.#latestAnswer(thread, target?.id ?? null);
    // A stop is about the answers the bot had begun on, and not about one on another card beside them.
    const stopped = answer?.run === "stopped" && !(target && this.#cardAnswers.hasRead(target.id));
    if (stopped && !answer.stop_seen_at) {
      this.#write(() => {
        this.#db
          .query("UPDATE messages SET stop_seen_at = $at WHERE id = $id")
          .run({ at: this.#at(), id: answer.id });
        this.#log("message.changed", thread, answer.id);
      });
    }
    // Asked first: a message sent again was stopped before, and the new one is what helps.
    if (target?.replaced_by) {
      let newest = target.replaced_by;
      for (let next: string | null = newest; next; next = this.#messageRow(next).replaced_by) {
        newest = next;
      }
      return new StoreError(
        "replaced",
        `The person sent ${several ? target.id : "this message"} again as ${newest}. Answer that one.`,
        newest,
      );
    }
    return stopped
      ? new StoreError(
          "stopped",
          `The person stopped ${several ? `the answer to ${target?.id}` : "this"}. Nothing was posted.`,
        )
      : null;
  }

  #post(
    thread: string,
    asked: MessageRow[],
    post: Omit<NewBotPost, "cards"> & { cards?: OldCard[] | undefined },
  ): Message {
    const text = post.text?.trim() ?? "";
    const cards = post.cards ?? [];
    const files = post.files ?? [];
    const lands = Boolean(text || cards.length || files.length || post.page);
    if (!lands && !post.step) throw new StoreError("invalid", "There is nothing to post.");
    if (!lands && post.settles?.length) {
      throw new StoreError("invalid", "A step settles nothing. What delivers it does.");
    }
    if (lands && !text && !files.length && !post.page && cards.every((c) => c.kind === "owed")) {
      throw new StoreError("invalid", "A message needs more than cards of what you owe: say it.");
    }

    const [live] = this.#liveAnswers(thread, asked);
    // One more step of what the person saw begin is nothing new.
    if (lands || !live) this.#unarchive(thread);
    // One reply ends the work on all it answers, however many had steps of their own.
    // So does anything posted later in the thread end what is still going on there.
    this.#endRuns(this.#liveRuns(thread).filter((id) => id !== live?.id));
    const id =
      live?.id ??
      this.#insertMessage({
        thread,
        author: "bot",
        text,
        run: post.step ? "live" : null,
      }).id;
    for (const row of asked) {
      this.#db
        .query("INSERT OR IGNORE INTO answered (message_id, asked_id) VALUES ($id, $asked)")
        .run({ id, asked: row.id });
      // Also on the person's own, which can have a card of what the bot owes.
      this.#cardAnswers.begin(row.id, Boolean(live));
    }
    if (post.step) {
      this.#db
        .query("INSERT INTO steps (message_id, text, at) VALUES ($id, $step, $at)")
        .run({ id, step: post.step, at: this.#at() });
    }
    if (lands) {
      this.#db
        .query(
          `UPDATE messages SET text = $text, run = CASE WHEN run IS NULL THEN NULL ELSE 'done' END,
           run_ended_at = CASE WHEN run IS NULL THEN NULL ELSE $at END WHERE id = $id`,
        )
        .run({ id, text, at: this.#at() });
      if (cards.some(isOpening)) this.#done.outdated(thread);
      const kept = cards.map((card) => this.#keep(thread, id, card));
      this.#addCards(id, kept);
      this.#mention(thread, id, text);
      // After the text, whose items get cards of their own.
      for (const card of kept) if (card.kind === "step") this.#mentionInStep(card.step);
      this.#attach(files, id, thread, "bot");
      if (post.page) this.#attachPage(post.page, id);
      for (const owed of post.settles ?? []) {
        this.#owed.settle(owed, { state: "done", message: id });
      }
      // Last, so that what this post settles is settled, and what it asks is open.
      if (cards.some(({ kind }) => kind === "done"))
        this.#refuseOpen(thread, "Nothing was posted.");
    }
    this.#touch(live ? "message.changed" : "message.created", thread, id, lands);
    return this.message(thread, id);
  }

  // ------------------------------------------------------------------- approvals

  /** Puts a request card in a thread, under the same rules as any other post of the bot's. */
  requestApproval(
    thread: string,
    post: Pick<NewBotPost, "answers" | "text">,
    asks: NewApprovalRequest,
  ): { request: ApprovalRequest; message: Message } {
    const asked = this.#targets(thread, post);
    this.#refuse(asked, thread);
    return this.#write(() => {
      const posted = this.#postRequest(thread, asked, post.text, asks);
      this.#heardAbout(asked);
      return posted;
    });
  }

  #postRequest(
    thread: string,
    asked: MessageRow[],
    text: string | undefined,
    asks: NewApprovalRequest,
  ): { request: ApprovalRequest; message: Message } {
    const files = asks.actions.flatMap(({ show }) => (show && "file" in show ? [show.file] : []));
    const bound = { ...asks, actions: asks.actions.map((action) => this.#bind(action)) };
    const id = newId();
    const at = this.#at();
    // The card names the request, and the request the message, so the row is written in between.
    this.#db.run("PRAGMA defer_foreign_keys = ON");
    this.#db
      .query(
        `INSERT INTO approval_requests (id, thread_id, message_id, body, asked_at)
         VALUES ($id, $thread, '', $body, $at)`,
      )
      .run({ id, thread, body: JSON.stringify(bound), at });
    const { id: message } = this.#post(thread, asked, {
      text,
      cards: [{ kind: "approval", request: id }],
      files: [...new Set(files)],
    });
    this.#db
      .query("UPDATE approval_requests SET message_id = $message WHERE id = $id")
      .run({ message, id });
    return { request: this.approvalRequest(id), message: this.message(thread, message) };
  }

  /**
   * Ties an action to what its card shows. The fingerprint of that is the server's own, whatever the
   * request says. One of anything else has to say of what, and the card says it to the person.
   */
  #bind(action: ApprovalAction): ApprovalAction {
    const { id, show, fingerprint: given, fingerprint_of: of, ...rest } = action;
    const shown = show && this.#fingerprintOf(show);
    if (of !== undefined && !given) {
      throw new StoreError("invalid", `Action ${id} has fingerprint_of and no fingerprint.`);
    }
    if (given && given !== shown && of === undefined) {
      throw new StoreError(
        "invalid",
        `The fingerprint of action ${id} is not of what its card shows. Leave it out for what is shown: the Desk takes that one itself. For anything else, such as a commit, say what it is of with fingerprint_of.`,
      );
    }
    const tied =
      given && given !== shown
        ? { fingerprint: given, fingerprint_of: of }
        : { fingerprint: shown };
    return { ...rest, id, ...(show ? { show } : {}), ...(tied.fingerprint ? tied : {}) };
  }

  #fingerprintOf(show: NonNullable<ApprovalAction["show"]>): string {
    if ("text" in show) {
      return `sha256:${createHash("sha256").update(show.text, "utf8").digest("hex")}`;
    }
    const row = this.#db
      .query("SELECT sha256 FROM attachments WHERE id = $file")
      .get({ file: show.file }) as { sha256: string } | null;
    if (!row) throw new StoreError("not_found", "There is no such attachment.");
    return `sha256:${row.sha256}`;
  }

  #approvalRow(id: string): ApprovalRequestRow {
    const row = this.#db.query("SELECT * FROM approval_requests WHERE id = $id").get({ id });
    if (!row) throw new StoreError("not_found", "There is no such approval request.");
    return row as ApprovalRequestRow;
  }

  /** A request as its card shows it: what was asked, and how it stands now. */
  approvalRequest(id: string): ApprovalRequest {
    const row = this.#approvalRow(id);
    const record = this.approvalRecord(id);
    const answer =
      record?.type === "request"
        ? answerFrom(record, this.approvalUses(id), this.withdrawals(id))
        : null;
    return {
      ...(JSON.parse(row.body) as NewApprovalRequest & ApprovalRequest),
      id,
      thread: row.thread_id,
      message: row.message_id,
      asked_at: row.asked_at,
      answer: answer && { ...answer, stage: this.#cardAnswers.stage(id) },
    };
  }

  /** The latest state of a record in the server's own log. Null: the server never wrote it. */
  approvalRecord(id: string): AnyRecord | null {
    const row = this.#db
      .query("SELECT record FROM approval_log WHERE record_id = $id ORDER BY seq DESC LIMIT 1")
      .get({ id }) as { record: string } | null;
    return row && (JSON.parse(row.record) as AnyRecord);
  }

  /** Every use of an approval, the first one first. */
  approvalUses(approval: string): UseRecord[] {
    const rows = this.#db
      .query(
        `SELECT record FROM approval_log WHERE seq IN
         (SELECT max(seq) FROM approval_log WHERE approval = $approval
          AND event IN ('claimed', 'used') GROUP BY record_id)`,
      )
      .all({ approval }) as { record: string }[];
    return rows
      .map(({ record }) => JSON.parse(record) as UseRecord)
      .toSorted((a, b) => (a.claimed_at < b.claimed_at ? -1 : a.claimed_at > b.claimed_at ? 1 : 0));
  }

  /** Every action of a request whose approval was taken back. */
  withdrawals(approval: string): WithdrawalRecord[] {
    const rows = this.#db
      .query("SELECT record FROM approval_log WHERE approval = $approval AND event = 'withdrawn'")
      .all({ approval }) as { record: string }[];
    return rows.map(({ record }) => JSON.parse(record) as WithdrawalRecord);
  }

  /** What the migration that took standing approvals out ended, as it is to stand in the repository. */
  retiredApprovals(): AnyRecord[] {
    const rows = this.#db
      .query(
        `SELECT record FROM approval_log
         WHERE event IN ('ended', 'withdrawn') AND record ->> '$.reason' IS NOT NULL ORDER BY seq`,
      )
      .all() as { record: string }[];
    return rows.map(({ record }) => JSON.parse(record) as AnyRecord);
  }

  /** Logs a record the server has just written to the repository. */
  logApproval(
    event: "decided" | "claimed" | "used" | "withdrawn",
    record: RequestRecord | UseRecord | WithdrawalRecord,
  ): void {
    this.#write(() => {
      const at = this.#at();
      const approval = "approval" in record ? record.approval : null;
      this.#db
        .query(
          `INSERT INTO approval_log (record_id, approval, event, record, at)
           VALUES ($id, $approval, $event, $record, $at)`,
        )
        .run({ id: record.id, approval, event, record: canonical(record), at });
      // A use and a withdrawal show where their approval does. One of a standing approval, claimed
      // before those were removed and reported after, has no card.
      const request = approval ?? record.id;
      if (this.approvalRecord(request)?.type === "request") this.#logRequest(event, request, at);
    });
  }

  #logRequest(event: string, id: string, at: string): void {
    const { thread_id: thread, message_id: message } = this.#approvalRow(id);
    this.#log("message.changed", thread, message);
    // Who takes an approval has read the answer, in case the mark was lost.
    if (event === "claimed") this.#markOne(id, "reading");
    if (event !== "decided") return;
    this.#db.query("UPDATE approval_requests SET answered_at = $at WHERE id = $id").run({ id, at });
    this.#cardAnswers.add({ id, thread, message, at });
    this.#log("approval.answered", thread, message);
  }

  /** Says that approvals were turned on or off, so an open page asks again. */
  approvalsChanged(): void {
    this.#write(() => this.#log("approvals.changed", null));
  }

  /** The requests the person answered since a time, oldest first. */
  answeredRequests(since: string): AnsweredRequest[] {
    const rows = this.#db
      .query(
        "SELECT * FROM approval_requests WHERE answered_at >= $since ORDER BY answered_at LIMIT 200",
      )
      .all({ since }) as ApprovalRequestRow[];
    return rows.map((row) => ({
      request: this.approvalRequest(row.id),
      title: this.#thread(row.thread_id).title,
      answers: [row.message_id],
    }));
  }

  // ------------------------------------------------------------------------ asks

  answerAsk(id: string, by: string, answer: NewAnswer): Ask {
    return this.#asks.answer(id, by, answer);
  }

  withdrawAsk(id: string, reason?: string): Ask {
    return this.#asks.withdraw(id, reason);
  }

  /** The asks the person answered since a time, oldest first. */
  answeredAsks(since: string): AnsweredAsk[] {
    return this.#asks.answeredSince(since).map((ask) => ({
      ask,
      title: this.#thread(ask.thread).title,
      answers: [ask.message],
    }));
  }

  // ------------------------------------------------------- decisions to confirm

  answerDecisions(id: string, by: string, answer: NewConfirmation): Decisions {
    return this.#decisions.answer(id, by, answer);
  }

  withdrawDecisions(id: string, reason?: string): Decisions {
    return this.#decisions.withdraw(id, reason);
  }

  /** The decisions the person answered since a time, oldest first. */
  answeredDecisions(since: string): AnsweredDecisions[] {
    return this.#decisions.answeredSince(since).map((decisions) => ({
      decisions,
      title: this.#thread(decisions.thread).title,
      answers: [decisions.message],
    }));
  }

  // --------------------------------------------------------- steps for the person

  answerStep(id: string, by: string, answer: NewStepAnswer): YourStep {
    return this.#yourSteps.answer(id, by, answer);
  }

  step(id: string): YourStep {
    return this.#yourSteps.get(id);
  }

  /** Refuses what `mergedStep` would refuse, before anything is merged. */
  checkMergedStep(id: string, answer: NewStepAnswer): void {
    this.#yourSteps.mayAnswer(id, answer);
  }

  /** The step is done by a merge. `line` says so, in front of their words. */
  mergedStep(
    id: string,
    by: string,
    answer: NewStepAnswer,
    merged: { line: string; merge: Merged | null },
  ): YourStep {
    return this.#yourSteps.answer(id, by, answer, merged);
  }

  /** What the person saw of the pull request a step leads to. */
  lookedAtStep(id: string, by: string, looked: Looked, again: boolean): YourStep {
    return this.#yourSteps.look(id, by, looked, again);
  }

  withdrawStep(id: string, reason?: string): YourStep {
    return this.#yourSteps.withdraw(id, reason);
  }

  /** What the bot found when it looked whether a step is done. */
  checkStep(id: string, ok: boolean, text: string): YourStep {
    return this.#write(() => {
      const step = this.#yourSteps.check(id, ok, text);
      if (!ok) this.#done.outdated(step.thread);
      this.#heardAbout([]);
      return step;
    });
  }

  /** Each answer to a step since a time, oldest first. One step can be there more than once. */
  answeredSteps(since: string): AnsweredStep[] {
    return this.#yourSteps.answeredSince(since).map(({ step, answer }) => ({
      step,
      answer,
      title: this.#thread(step.thread).title,
      answers: [step.message],
    }));
  }

  // ------------------------------------------------------------- what the bot owes

  /**
   * Puts a promise of the bot's on a thread without a message: under the latest of those it is about,
   * or under the latest of all. It is refused for a message the person stopped, as a post is.
   */
  owe(thread: string, owed: NewOwed, about: string[] = []): Owed {
    this.#thread(thread);
    const asked = this.#named({ answers: about });
    if (asked.some((row) => row.thread_id !== thread)) {
      throw new StoreError("invalid", "That message is in another thread.");
    }
    if (asked.length) this.#refuse(asked, thread);
    return this.#write(() => {
      const message = this.#standsOn(thread, asked);
      if (owed.wakes_at === undefined) this.#done.outdated(thread);
      const id = this.#owed.add(thread, message, owed);
      this.#addCards(message, [{ kind: "owed", owed: id }]);
      this.#linkNamed(thread, id, owed.ref);
      this.#log("message.changed", thread, message);
      this.#heardAbout(asked);
      return this.#owed.get(id);
    });
  }

  /** Sets when what the bot owes is to wake, moves it, or with null takes the time away. */
  scheduleOwed(id: string, at: string | null): Owed {
    return this.#write(() => {
      const owed = this.#owed.schedule(id, at);
      // Without a time it is owed now, so not all is done.
      if (owed.wakes_at === null) this.#done.outdated(owed.thread);
      return owed;
    });
  }

  /**
   * Wakes what the bot owes whose time has come, and brings its thread back from the archive. What it
   * returns was recorded as woken, and is never returned again.
   */
  wakeOwed(): Woken[] {
    if (
      !this.#db.query("SELECT 1 FROM owed WHERE wakes_at <= $now LIMIT 1").get({ now: this.#at() })
    )
      return [];
    return this.#write(() => {
      const woken = this.#owed.wakeDue();
      for (const { thread, what } of woken) {
        this.#done.outdated(thread);
        if (!this.#unarchive(thread)) continue;
        const text = `Back from the archive: ${what.replace(/[.!?…]+$/, "")} is due`;
        const message = this.#standsOn(thread, []);
        this.#db
          .query("INSERT INTO desk_lines (message_id, at, text) VALUES ($message, $at, $text)")
          .run({ message, at: this.#at(), text });
        // On top of the list, as any thread that comes back by itself, and with nothing unread.
        this.#touch("message.changed", thread, message, false);
      }
      return woken;
    });
  }

  /** What woke since a time and is owed now. */
  wokenOwed(since: string): (Woken & { title: string })[] {
    return this.#owed
      .wokenSince(since)
      .map((owed) => ({ ...owed, title: this.#thread(owed.thread).title }));
  }

  scheduledOwed(): Owed[] {
    return this.#owed.scheduled();
  }

  settleOwed(id: string, settling: Settling): Owed {
    return this.#owed.settle(id, settling);
  }

  nudgeOwed(id: string, by: string): { owed: Owed; nudge: Nudge } {
    return this.#owed.nudge(id, by);
  }

  /** The person's nudges since a time, oldest first. */
  nudgedOwed(since: string): NudgedOwed[] {
    return this.#owed.nudgedSince(since).map(({ owed, nudge }) => ({
      owed,
      nudge,
      title: this.#thread(owed.thread).title,
      answers: [owed.message],
    }));
  }

  owedForBot(staleMs: number, which: { thread?: string; all?: boolean } = {}): BotOwed[] {
    if (which.thread) this.#thread(which.thread);
    return this.#owed
      .list(staleMs, which)
      .map((owed) => ({ ...owed, title: this.#thread(owed.thread).title }));
  }

  // -------------------------------------------------------------------- all is done

  answerNotYet(id: string, words?: string): AllDone {
    return this.#done.notYet(id, words);
  }

  withdrawDone(id: string, reason?: string): AllDone {
    return this.#done.withdraw(id, reason);
  }

  /** What the person said to such cards since a time, oldest first. */
  answeredDone(since: string): AnsweredDone[] {
    return this.#done.answeredSince(since).map((done) => ({
      done,
      title: this.#thread(done.thread).title,
      answers: [done.message],
    }));
  }

  // --------------------------------------------------------------------- records

  /** The bot tells which records of a sheet need the person, in place of what it told before. */
  syncRecords(sheet: string, records: NewTold[]): Synced {
    return this.#write(() => {
      const told = this.#records.sync(sheet, records);
      this.#heardAbout([]);
      return told;
    });
  }

  /** A record closed on the bot's side. Its card ends, and says so. */
  recordClosed(record: RecordName, outcome: string | null = null): { card: string | null } {
    return this.#write(() => {
      const closed = this.#close(record, outcome);
      this.#heardAbout([]);
      return closed;
    });
  }

  #close = (record: RecordName, outcome: string | null) =>
    this.#records.closed(record, outcome, (id) => this.#yourSteps.recordClosed(id, outcome));

  /** The bot's tasks as its repository has them. Null: their sheet is not mapped, or does not fit. */
  takeTasks(tasks: Tasks | null): void {
    this.#write(() => this.#records.take(tasks, this.#close));
  }

  isMapped(sheet: string): boolean {
    return this.#records.isMapped(sheet);
  }

  /** The person marks a task as done that the Desk writes. */
  writeDone(
    record: RecordName,
    by: string,
    note: string | undefined,
    act: NewAct,
  ): { done: RecordDone; act: string | null } {
    let made: string | null = null;
    const { done } = this.#records.markDone(record, by, note ?? null, (title) => {
      made = this.acts.add(act, title);
      return made;
    });
    return { done, act: made };
  }

  /** It could not be written, so nothing of it stays. */
  dropDone(done: string, act: string): void {
    this.#write(() => {
      this.#records.dropDone(done);
      this.acts.drop(act);
      this.#log("records.changed", null);
    });
  }

  writtenBy(done: string): RecordName | null {
    return this.#records.writtenBy(done);
  }

  /** The note on such a Done, with the act that writes it. No act: it is there already. */
  noteDone(done: string, note: string, act: NewAct): { done: RecordDone; act: string | null } {
    return this.#write(() => {
      const before = this.#records.noteWritten(done);
      if (before.note === note) return { done: before, act: null };
      if (before.note !== null) {
        throw new StoreError("already_answered", "There is a note on this already.");
      }
      const noted = this.#records.noteWritten(done, note);
      this.#log("records.changed", null);
      return { done: noted, act: this.acts.add(act, noted.title) };
    });
  }

  dropNote(done: string, act: string): void {
    this.#write(() => {
      this.#records.noteWritten(done, null);
      this.acts.drop(act);
      this.#log("records.changed", null);
    });
  }

  /** The list of records says something else now, though none of them changed. */
  noteRecords(): void {
    this.#write(() => this.#log("records.changed", null));
  }

  recordChanged(record: RecordName, title: string): { card: string | null } {
    return this.#write(() => {
      const changed = this.#records.changed(record, title);
      this.#heardAbout([]);
      return changed;
    });
  }

  /** The bot says which thread a record belongs to, and which message there. */
  linkRecord(record: RecordName, thread: string, message: string | null = null) {
    return this.#write(() => {
      const linked = this.#records.linkThread(record, thread, message);
      this.#heardAbout([]);
      return linked;
    });
  }

  unlinkRecord(record: RecordName): boolean {
    return this.#write(() => {
      const wasLinked = this.#records.unlinkThread(record);
      this.#heardAbout([]);
      return wasLinked;
    });
  }

  /** The records that belong to a thread, and those its messages name. */
  recordsOf(thread: string): ThreadRecord[] {
    this.#thread(thread);
    return this.#records.ofThread(thread);
  }

  toldRecords(sheet?: string): { sheet: string; told_at: string; records: ListedRecord[] }[] {
    return this.#records.list(sheet);
  }

  /** The person marks a record without a card as done. */
  markRecordDone(
    record: RecordName,
    by: string,
    note?: string,
  ): { done: RecordDone; repeated: boolean } {
    return this.#records.markDone(record, by, note);
  }

  /** The person's note on a Done. `follows`: what the bot gets by itself, since it had the Done. */
  noteRecordDone(done: string, note: string): { done: RecordDone; follows: RecordNote | null } {
    return this.#records.note(done, note);
  }

  /** What was marked as done since a time, and the notes that came after their Done was handed over. */
  doneRecords(
    since: string,
    { peek = false }: { peek?: boolean } = {},
  ): { done: RecordDone[]; notes: RecordNote[] } {
    return this.#records.handOver(since, peek);
  }

  /** Only its name: what it is called, the bot knows itself. */
  #startedFrom(message: string): (RecordName & { written?: true }) | null {
    const record = this.#records.startedFrom(message);
    if (!record) return null;
    const isWritten = this.acts.hasCommit(record, CHAT);
    return { sheet: record.sheet, id: record.id, ...(isWritten ? { written: true } : {}) };
  }

  // ---------------------------------------------------------------------- stages

  /**
   * Moves a message, or an answer on a card, on to a stage. One that is there already, or past it,
   * stays as it is.
   */
  #advance(
    row: Pick<MessageRow, "id" | "thread_id" | "stage"> & { message_id?: string },
    stage: Exclude<Stage, "sent" | "read">,
  ): boolean {
    if (row.stage && STAGES.indexOf(row.stage) >= STAGES.indexOf(stage)) return false;
    this.#db
      .query(
        `UPDATE ${row.message_id ? "card_answers" : "messages"} SET stage = $stage, delivered_at = coalesce(delivered_at, $at),
         ${stage}_at = $at WHERE id = $id`,
      )
      .run({ id: row.id, stage, at: this.#at() });
    this.#log("message.changed", row.thread_id, row.message_id ?? row.id);
    return true;
  }

  /** Moves on what has this id. One of nothing the person sent is passed over. */
  #markOne(id: string, stage: Exclude<Stage, "sent" | "read">): boolean {
    const row =
      (this.#db
        .query("SELECT * FROM messages WHERE id = $id AND author = 'person'")
        .get({ id }) as MessageRow | null) ?? this.#cardAnswers.find(id);
    // A record marked as done has no line that says how far it is, so only its reading is kept.
    return row ? this.#advance(row, stage) : stage === "reading" && this.#records.markRead(id);
  }

  /**
   * Records how far what the person sent has come, and returns how many moved. An answer on a card
   * goes by the id of its ask, decisions or approval request, or by its own on a step, as a nudge does. One delivered while the bot is busy or asleep
   * waits from the start. An id of anything else cannot hold up the others.
   */
  markStage(ids: string[], stage: "delivered" | "reading"): number {
    return this.#write(() => {
      const presence = this.presence();
      const believed = presence && presence.stale_at > this.#at() ? presence.state : "idle";
      const to = stage === "delivered" && believed !== "idle" ? "waiting" : stage;
      return ids.filter((id) => this.#markOne(id, to)).length;
    });
  }

  /**
   * The bot's work has ended, so what it read in it is being read no more, whether or not it posted
   * anything about it. A later reply still answers it.
   */
  #endReading(): void {
    const at = this.#at();
    const messages = this.#db
      .query(
        `UPDATE messages SET read_ended_at = $at WHERE stage = 'reading' AND read_ended_at IS NULL
         RETURNING thread_id AS thread, id AS message,
           EXISTS (SELECT 1 FROM answered WHERE asked_id = messages.id) AS begun`,
      )
      .all({ at });
    const answers = this.#db
      .query(
        `UPDATE card_answers SET read_ended_at = $at WHERE stage = 'reading' AND read_ended_at IS NULL
         RETURNING thread_id AS thread, message_id AS message, begun_at IS NOT NULL AS begun`,
      )
      .all({ at });
    // What the bot has answered shows no stage, so nothing changes there.
    const shown = new Map(
      ([...messages, ...answers] as { thread: string; message: string; begun: number }[])
        .filter(({ begun }) => !begun)
        .map(({ thread, message }) => [message, thread]),
    );
    for (const [message, thread] of shown) this.#log("message.changed", thread, message);
    this.#records.endReading();
  }

  // ------------------------------------------------------------------------ work

  #workRows(where: string, values: Record<string, string>): WorkRow[] {
    return this.#db
      .query(
        `SELECT id, thread_id, message_id, label, kind, ref, state, started_at, ended_at, last_at,
           steps, step, link, outcome, waits_on, more_at, repo, branch, rev, waits, told_at, ended_by, session
         FROM work WHERE ${where} ORDER BY seq`,
      )
      .all(values) as WorkRow[];
  }

  #work(all: WorkRow): BotWork {
    const { thread_id: thread, message_id: message, ...rest } = all;
    const { waits: _, told_at: _told, ended_by: _by, session: _session, ...row } = rest;
    return {
      ...row,
      thread,
      message,
      for: this.#owedWorkers.ofWork(row.id),
      references: this.#workReferences.ofWork(row.id),
    };
  }

  #workRow(id: string): WorkRow {
    return this.#workRows("id = $id", { id })[0] as WorkRow;
  }

  /** The work that has a key now, or had it last. */
  #lastRef(ref: string): WorkRow {
    const row = this.#workRows("ref = $ref", { ref }).at(-1);
    if (!row) throw new StoreError("not_found", "There is no work under that key.");
    return row;
  }

  #openRef(ref: string): WorkRow | undefined {
    return this.#workRows("ref = $ref AND ended_at IS NULL", { ref })[0];
  }

  /** Whether a key was ever on a thread. */
  hasWork(ref: string): boolean {
    return this.#db.query("SELECT 1 FROM work WHERE ref = $ref LIMIT 1").get({ ref }) !== null;
  }

  #openWork(thread: string): ThreadSummary["work"] {
    const row = this.#db
      .query(
        `SELECT count(*) AS open, count(*) FILTER (WHERE state = 'running') AS running,
           max(last_at) FILTER (WHERE state = 'running') AS last_at
         FROM work WHERE thread_id = $thread AND ended_at IS NULL`,
      )
      .get({ thread }) as NonNullable<ThreadSummary["work"]>;
    return row.open ? row : null;
  }

  /** The open work, of one thread or of all, for the bot to compare with what it has running. */
  openWork(thread?: string): BotWork[] {
    if (thread) this.#thread(thread);
    const rows = this.#workRows(
      `ended_at IS NULL${thread ? " AND thread_id = $thread" : ""}`,
      thread ? { thread } : {},
    );
    return rows.map((row) => this.#work(row));
  }

  /** Where a card goes that comes with no message: the latest of those it is about, or of all. */
  #standsOn(thread: string, about: MessageRow[]): string {
    const latest = about.toSorted((a, b) => a.seq - b.seq).at(-1);
    if (latest) return latest.id;
    const { id } = this.#db
      .query("SELECT id FROM messages WHERE thread_id = $thread ORDER BY seq DESC LIMIT 1")
      .get({ thread }) as { id: string };
    return id;
  }

  /**
   * Attaches work to a thread. A key that is open already gives back its work as it is, and one that
   * ended in this thread is opened again on the card it has. Work for a message the person stopped is
   * refused, as a post is.
   */
  startWork(
    thread: string,
    work: NewWork,
  ): { work: BotWork; repeated: boolean; reopened: boolean } {
    const open = this.#openRef(work.ref);
    if (open) return { work: this.linkWork(work.ref, work), repeated: true, reopened: false };
    this.#thread(thread);
    const asked = this.#named({ answers: work.message ?? [] });
    if (asked.some((row) => row.thread_id !== thread)) {
      throw new StoreError("invalid", "That message is in another thread.");
    }
    if (asked.length) this.#refuse(asked, thread);
    const ended = this.#workRows("ref = $ref", { ref: work.ref }).at(-1);
    if (ended?.thread_id === thread) {
      return this.#write(() => {
        this.#db
          .query("UPDATE work SET label = $label, kind = coalesce($kind, kind) WHERE id = $id")
          .run({ id: ended.id, label: work.label, kind: work.kind ?? null });
        const at = this.#at();
        const row = { ...ended, told_at: "" };
        this.#stands(ended, { ...after(row, { at, seen: "more" }), more_at: at });
        this.#linkTo(ended, {
          ...work,
          owed: [...new Set([...(work.owed ?? []), ...this.#owedWorkers.naming(ended)])],
        });
        this.#owedWorkers.tell(ended);
        this.#log("work.changed", thread, ended.message_id);
        this.#heardAbout(asked);
        return { work: this.#work(this.#workRow(ended.id)), repeated: false, reopened: true };
      });
    }
    return this.#write(() => {
      const id = newId();
      // The card stands where the conversation was when the work began.
      const message = this.#standsOn(thread, asked);
      this.#done.outdated(thread);
      this.#db
        .query(
          `INSERT INTO work (id, thread_id, message_id, label, kind, ref, state, started_at, last_at)
           VALUES ($id, $thread, $message, $label, $kind, $ref, 'running', $at, $at)`,
        )
        .run({
          id,
          thread,
          message,
          label: work.label,
          kind: work.kind ?? null,
          ref: work.ref,
          at: this.#at(),
        });
      this.#addCards(message, [{ kind: "work", work: id }]);
      const started = { id, thread_id: thread, message_id: message, ref: work.ref };
      // A card of what the bot owes can name its worker before that has started.
      this.#linkTo(started, {
        ...work,
        owed: [...new Set([...(work.owed ?? []), ...this.#owedWorkers.naming(started)])],
      });
      this.#log("work.changed", thread, message);
      this.#heardAbout(asked);
      return { work: this.#work(this.#workRow(id)), repeated: false, reopened: false };
    });
  }

  /** Returns whether anything of it shows. A branch does not. */
  #linkTo(
    row: Pick<WorkRow, "id" | "thread_id" | "message_id" | "ref">,
    { owed = [], references = [], on }: WorkLinks,
  ): boolean {
    if (on) this.#workReferences.worksOn(row.id, on, "bot");
    const isFor = this.#owedWorkers.link(row, owed);
    return this.#workReferences.add(row.id, references, "bot") || isFor;
  }

  /**
   * Links the work that has a key, or had it last, to what the bot owes in its thread, and to pull
   * requests and issues. All of it or none.
   */
  linkWork(ref: string, links: WorkLinks): BotWork {
    return this.#changeLinks(ref, (row) => this.#linkTo(row, links));
  }

  unlinkWork(ref: string, { owed = [], references = [] }: WorkLinks): BotWork {
    return this.#changeLinks(ref, (row) => {
      const isFor = this.#owedWorkers.unlink(row, owed);
      return this.#workReferences.remove(row.id, references) || isFor;
    });
  }

  /**
   * Takes in what the harness found of a worker beside how it stands: what its report names, also when
   * that comes after its end, and its branch. Null when nothing of it is new on the card.
   */
  foundByWork(ref: string, { references = [], branch }: WorkEvent): BotWork | null {
    if (!references.length && !branch) return null;
    return this.#write(() => {
      const row = this.#openRef(ref) ?? this.#workRows("ref = $ref", { ref }).at(-1);
      if (!row) return null;
      if (branch) this.#workReferences.worksOn(row.id, branch, "harness");
      if (!this.#workReferences.add(row.id, references, "found")) return null;
      this.#log("work.changed", row.thread_id, row.message_id);
      return this.#work(this.#workRow(row.id));
    });
  }

  /** The workers whose branch is to be looked at for a pull request. */
  branchesOfWork(endedAfter: Date): LookedFor[] {
    return this.#workReferences.lookedFor(endedAfter);
  }

  /** The pull request of a worker's branch was found. It gets it once. */
  foundByBranch(work: LookedFor, item: Item): void {
    this.#write(() => {
      if (!this.#workReferences.found(work)) return;
      if (!this.#workReferences.add(work.id, [item], "found")) return;
      const { thread_id: thread, message_id: message } = this.#workRow(work.id);
      this.#log("work.changed", thread, message);
    });
  }

  #changeLinks(ref: string, change: (row: WorkRow) => boolean): BotWork {
    return this.#write(() => {
      const row = this.#lastRef(ref);
      if (change(row)) this.#log("work.changed", row.thread_id, row.message_id);
      return this.#work(this.#lastRef(ref));
    });
  }

  /** Links a promise to the worker it names by its key, when that is in its thread already. */
  #linkNamed(thread: string, owed: string, ref: string | undefined): void {
    if (ref === undefined) return;
    const row = this.#workRows("ref = $ref AND thread_id = $thread", { ref, thread }).at(-1);
    if (row && this.#owedWorkers.link(row, [owed])) {
      this.#log("work.changed", thread, row.message_id);
    }
  }

  /** Writes how work stands. Work that is open again makes a card untrue that says all is done. */
  #stands(row: WorkRow, now: Standing): void {
    const open = now.state === "running" || now.state === "waiting";
    if (open && row.ended_at) this.#done.outdated(row.thread_id);
    this.#db
      .query(
        `UPDATE work SET state = $state, ended_by = $ended_by, told_at = $told_at,
           waits_on = $waits_on, waits = $waits, more_at = $more_at, outcome = $outcome,
           ended_at = CASE WHEN $open THEN NULL ELSE coalesce(ended_at, $at) END,
           last_at = $at, rev = rev + 1 WHERE id = $id`,
      )
      .run({
        id: row.id,
        state: now.state,
        ended_by: now.ended_by,
        told_at: now.told_at,
        waits_on: now.waits_on,
        waits: now.waits,
        more_at: now.more_at,
        outcome: now.outcome,
        open: open ? 1 : 0,
        at: this.#at(),
      });
  }

  /** A time that someone else took, and never one that later ones could not get past. */
  #happened(at: string): string {
    const latest = new Date(Date.parse(this.#at()) + AHEAD_MS).toISOString();
    return at < latest ? at : latest;
  }

  /**
   * Takes in what the harness says of work, and announces nothing: the caller decides when, because
   * these come fast. Null when no work has that key, or when it has ended and this does not open it.
   */
  workEvent(event: WorkEvent): { work: BotWork; change: WorkChange } | null {
    return this.#write(() => {
      const row =
        this.#openRef(event.ref) ?? this.#workRows("ref = $ref", { ref: event.ref }).at(-1);
      if (!row) return null;
      const { step, seen, on, waits, why } = event;
      let now: Standing = row;
      if (event.at !== undefined) {
        if (step !== undefined || seen) {
          now = after(row, { at: this.#happened(event.at), seen, on, waits, why });
        }
      } else if (row.ended_at === null) {
        // Said by the bot, or by a hook from before there were times.
        const state = event.state ?? (step === undefined ? row.state : "running");
        if (state !== row.state) now = { ...row, state, waits_on: null, waits: null };
      }
      const as = ["state", "outcome", "more_at"] as const;
      if (row.ended_at && as.every((part) => now[part] === row[part])) {
        // Nobody sees when it was last told of, and what comes late is still held against it.
        this.#db
          .query("UPDATE work SET told_at = $told, ended_by = $by WHERE id = $id")
          .run({ id: row.id, told: now.told_at, by: now.ended_by });
        return null;
      }
      // A step that comes late is counted, and is not the last one.
      const late = event.at !== undefined && step !== undefined && now === row;
      this.#stands(row, now);
      this.#db
        .query(
          `UPDATE work SET link = coalesce($link, link), session = coalesce($session, session),
             step = coalesce($step, step), steps = steps + $steps WHERE id = $id`,
        )
        .run({
          id: row.id,
          link: event.link ?? null,
          session: event.session ?? null,
          step: late && row.step ? null : (step ?? null),
          steps: step === undefined ? 0 : 1,
        });
      const work = this.#work(this.#workRow(row.id));
      const same =
        work.state === row.state &&
        work.link === row.link &&
        work.waits_on === row.waits_on &&
        work.more_at === row.more_at &&
        work.outcome === row.outcome;
      return { work, change: same ? "work.stepped" : "work.changed" };
    });
  }

  /**
   * Ends the open work of a session that the harness no longer has. It is a guess by what is missing,
   * so whatever is heard of the work after all counts for more: `told_at` stays as it is.
   */
  endGoneWork({ session, at, alive, over }: SessionReport): BotWork[] {
    const living = new Set(over ? [] : alive);
    const seen = this.#happened(at);
    return this.#write(() =>
      this.#workRows("ended_at IS NULL AND session = $session", { session })
        .filter((row) => (over ? seen > row.told_at : isGone(row, row.ref, seen, living)))
        .map((row) =>
          this.#end(row, "stopped", over ? "its session ended" : "it is no longer running", "gone"),
        ),
    );
  }

  /** Announces work. A step replaces the one before it in the log, which has nothing more to say. */
  announceWork({ id, thread, message, ref }: BotWork, change: WorkChange): void {
    this.#write(() => {
      this.#db
        .query("DELETE FROM changes WHERE message_id = $message AND type = 'work.stepped'")
        .run({ message });
      if (change === "work.changed") {
        this.#owedWorkers.tell({ id, thread_id: thread, message_id: message, ref });
      }
      this.#log(change, thread, message);
    });
  }

  /**
   * Ends work. Ending it again changes nothing, unless it says what came of it: those words, and
   * the state beside them, are the bot's and take the place of what the harness or the Desk said.
   */
  endWork(
    ref: string,
    state: Exclude<WorkState, "running" | "waiting">,
    outcome?: string,
  ): BotWork {
    return this.#write(() => {
      const row = this.#lastRef(ref);
      const same = row.state === state && row.outcome === (outcome ?? null);
      if (row.ended_at && (outcome === undefined || same)) {
        this.#db.query("UPDATE work SET ended_by = 'bot' WHERE id = $id").run({ id: row.id });
        return this.#work(row);
      }
      return this.#end(row, state, outcome ?? null, "bot");
    });
  }

  #end(row: WorkRow, state: WorkState, outcome: string | null, by: EndedBy): BotWork {
    const at = this.#at();
    this.#db
      .query(
        `UPDATE work SET state = $state, outcome = $outcome, ended_at = coalesce(ended_at, $at),
         ended_by = $by, told_at = $told, waits_on = NULL, waits = NULL, rev = rev + 1
         WHERE id = $id`,
      )
      .run({
        id: row.id,
        state,
        outcome,
        by,
        at,
        told: by === "gone" || row.told_at > at ? row.told_at : at,
      });
    this.#owedWorkers.tell(row);
    this.#log("work.changed", row.thread_id, row.message_id);
    return this.#work(this.#workRow(row.id));
  }

  /** Ends the open work that was last heard from before a time. `outcome` words it from that time. */
  endSilentWork(before: Date, outcome: (since: Date) => string): BotWork[] {
    return this.#write(() =>
      this.#workRows("ended_at IS NULL AND last_at < $before", {
        before: before.toISOString(),
      }).map((row) => this.#end(row, "stopped", outcome(new Date(row.last_at)), "gone")),
    );
  }

  // -------------------------------------------------------------------- presence

  #presenceRow(): PresenceRow | null {
    return this.#db
      .query("SELECT state, text, since, heard_at FROM presence")
      .get() as PresenceRow | null;
  }

  /** What the bot's loop last said about itself. Null when it never has. */
  presence(): Presence | null {
    const row = this.#presenceRow();
    if (!row) return null;
    const stale = Date.parse(row.heard_at) + BELIEVED_MINUTES[row.state] * 60_000;
    return { ...row, stale_at: new Date(stale).toISOString() };
  }

  /** Writes and announces it, unless all that is new is having heard from the bot again just now. */
  #savePresence(before: PresenceRow | null, next: PresenceRow): void {
    if (
      before?.state === next.state &&
      before.text === next.text &&
      before.since === next.since &&
      Date.parse(next.heard_at) - Date.parse(before.heard_at) < HEARD_WITHIN_MS
    ) {
      return;
    }
    this.#db
      .query(
        `INSERT OR REPLACE INTO presence (id, state, text, since, heard_at)
         VALUES (1, $state, $text, $since, $heard_at)`,
      )
      .run({ ...next });
    this.#log("presence.changed", null);
  }

  /**
   * The bot's loop says what it is doing. Saying the same state again keeps its start and, with no
   * text, its words. `observed`: a watcher beside the loop saw it, and the loop did not say it.
   * What a watcher sees again is no sign that the bot is still there, except that it is asleep.
   */
  setPresence(report: {
    state: PresenceState;
    text?: string | undefined;
    observed?: boolean | undefined;
  }): Presence {
    return this.#write(() => {
      const { state, text, observed = false } = report;
      const at = this.#at();
      const before = this.presence();
      // A state from before a long silence is over. The loop saying it again starts a new one.
      const goesOn = before?.state === state && (observed || before.stale_at > at);
      // No step goes on, and nothing is being read, once the work it was part of has ended.
      if (before?.state === "working" && !(state === "working" && goesOn)) {
        this.#endRuns(this.#liveRuns());
        this.#endReading();
      }
      const words = text?.replaceAll(/\s+/g, " ").trim() || null;
      this.#savePresence(before, {
        state,
        text: text === undefined && goesOn ? before.text : words,
        since: goesOn ? before.since : at,
        heard_at: goesOn && observed && state !== "asleep" ? before.heard_at : at,
      });
      return this.presence() as Presence;
    });
  }

  /** The messages whose steps still go on, in one thread or in all. */
  #liveRuns(thread: string | null = null): string[] {
    const rows = this.#db
      .query(
        `SELECT id FROM messages WHERE run = 'live' AND ($thread IS NULL OR thread_id = $thread)
         ORDER BY seq`,
      )
      .all({ thread }) as { id: string }[];
    return rows.map(({ id }) => id);
  }

  /** Ends steps without an answer. They become one finished line, and a later step begins anew. */
  #endRuns(ids: string[]): void {
    for (const id of ids) {
      this.#db
        .query("UPDATE messages SET run = 'done', run_ended_at = $at WHERE id = $id")
        .run({ id, at: this.#at() });
      this.#log("message.changed", this.#messageRow(id).thread_id, id);
    }
  }

  /** The runs still going on for these messages, or for none, latest first. */
  #liveAnswers(thread: string, asked: MessageRow[]): MessageRow[] {
    const runs = new Map<string, MessageRow>();
    for (const row of asked.length ? asked : [null]) {
      const latest = this.#latestAnswer(thread, row?.id ?? null);
      if (latest?.run === "live") runs.set(latest.id, latest);
    }
    return [...runs.values()].toSorted((a, b) => b.seq - a.seq);
  }

  /** What the person wrote since a time, oldest first, without messages sent again since. */
  inbox(options: { since: string; after?: string | undefined; limit: number }): {
    messages: InboxMessage[];
    next: string | null;
  } {
    const from = options.after ? this.#messageRow(options.after).seq : 0;
    const rows = this.#db
      .query(
        `SELECT m.*, t.title, (SELECT o.id FROM messages o WHERE o.replaced_by = m.id) AS replaces
         FROM messages m JOIN threads t ON t.id = m.thread_id
         WHERE m.author = 'person' AND m.created_at >= $since AND m.seq > $from
           AND m.replaced_by IS NULL
         ORDER BY m.seq LIMIT $limit`,
      )
      .all({ since: options.since, from, limit: options.limit + 1 }) as (MessageRow & {
      title: string;
      replaces: string | null;
    })[];
    const page = rows.slice(0, options.limit);
    return {
      messages: page.map((row) => ({
        thread: row.thread_id,
        title: row.title,
        id: row.id,
        text: row.text,
        at: row.created_at,
        files: this.#files(row.id).map(attachment),
        replaces: row.replaces,
        record: this.#startedFrom(row.id),
        pad: this.messagePads.of(row.id),
      })),
      next: rows.length > options.limit ? (page.at(-1)?.id ?? null) : null,
    };
  }

  // ----------------------------------------------------------------- attachments

  addAttachment(file: NewAttachment): Attachment {
    this.#db
      .query(
        `INSERT INTO attachments (id, blob, author, name, type, size, sha256, created_at)
         VALUES ($id, $id, $author, $name, $type, $size, $sha256, $at)`,
      )
      .run({ ...file, at: this.#at() });
    return attachment({ ...file, blob: file.id, message_id: null });
  }

  attachment(id: string): StoredAttachment {
    const found = this.findAttachment(id);
    if (!found) throw new StoreError("not_found", "There is no such attachment.");
    return found;
  }

  findAttachment(id: string): StoredAttachment | null {
    const row = this.#db
      .query("SELECT * FROM attachments WHERE id = $id")
      .get({ id }) as AttachmentRow | null;
    return row && { ...attachment(row), blob: row.blob };
  }

  /** Records a page whose files are all on disk. It is on no message yet. */
  addPage({ id, title, files }: NewPage): Page {
    return this.#write(() => {
      const size = files.reduce((sum, file) => sum + file.size, 0);
      const page = { id, title, files: files.length, size };
      this.#db
        .query(
          `INSERT INTO pages (id, title, files, size, created_at)
           VALUES ($id, $title, $files, $size, $at)`,
        )
        .run({ ...page, at: this.#at() });
      const add = this.#db.query(
        `INSERT INTO page_files (page_id, path, blob, size, sha256)
         VALUES ($id, $path, $blob, $size, $sha256)`,
      );
      for (const { path, blob, size: bytes, sha256 } of files) {
        add.run({ id, path, blob, size: bytes, sha256 });
      }
      return page;
    });
  }

  #attachPage(id: string, message: string): void {
    const { changes } = this.#db
      .query("UPDATE pages SET message_id = $message WHERE id = $id AND message_id IS NULL")
      .run({ id, message });
    if (!changes) {
      throw new StoreError("invalid", "There is no such page, or it is on a message already.");
    }
  }

  /** One file of a page, by its exact path. Null when the page has no such file. */
  pageFile(page: string, path: string): Blob | null {
    return this.#db
      .query("SELECT blob, size, sha256 FROM page_files WHERE page_id = $page AND path = $path")
      .get({ page, path }) as Blob | null;
  }

  /** Every file the store names, for the backup and the nightly check. */
  blobs(): Blob[] {
    return this.#db.query(BLOBS).all() as Blob[];
  }

  /** What all attachments and pages take up on disk. A blob two messages share counts once. */
  blobBytes(): number {
    const { bytes } = this.#db
      .query(`SELECT coalesce(sum(size), 0) AS bytes FROM (${BLOBS})`)
      .get() as { bytes: number };
    return bytes;
  }

  /** Forgets files and pages uploaded and never sent. Returns the blobs nothing names any more. */
  dropUnsentAttachments(before: Date): string[] {
    return this.#write(() => {
      const rows = this.#db
        .query(
          "DELETE FROM attachments WHERE message_id IS NULL AND created_at < $before RETURNING blob",
        )
        .all({ before: before.toISOString() }) as { blob: string }[];
      const unsent = "SELECT id FROM pages WHERE message_id IS NULL AND created_at < $before";
      const ofPages = this.#db
        .query(`DELETE FROM page_files WHERE page_id IN (${unsent}) RETURNING blob`)
        .all({ before: before.toISOString() }) as { blob: string }[];
      this.#db
        .query(`DELETE FROM pages WHERE id IN (${unsent})`)
        .run({ before: before.toISOString() });
      rows.push(...ofPages);
      return rows.map((row) => row.blob);
    });
  }

  // ---------------------------------------------------------------------- search

  /**
   * Messages holding every word typed, the last one as a beginning, then threads by title. Archived
   * threads are searched as well, unless `archived` is false.
   */
  search(query: string, { limit = 30, archived = true } = {}): SearchHit[] {
    const words = searchWords(query);
    if (words.length === 0) return [];
    const rows = this.#db
      .query(
        `SELECT m.id, m.thread_id, m.author, m.created_at, t.title, t.archived_at,
           snippet(messages_fts, 0, char(1), char(2), '…', 16) AS found
         FROM messages_fts
         JOIN messages m ON m.seq = messages_fts.rowid
         JOIN threads t ON t.id = m.thread_id
         WHERE messages_fts MATCH $match ${archived ? "" : "AND t.archived_at IS NULL"}
         ORDER BY m.seq DESC LIMIT $limit`,
      )
      .all({ match: matchAll(words), limit }) as (MessageRow &
      Pick<ThreadRow, "title" | "archived_at"> & { found: string })[];
    const hits: SearchHit[] = rows.map((row) => ({
      kind: "message",
      thread: row.thread_id,
      title: row.title,
      message: row.id,
      author: row.author,
      at: row.created_at,
      parts: splitMatches(row.found).map((part) => ({ ...part, text: this.inWords(part.text) })),
      archived: row.archived_at !== null,
    }));
    const found = new Set(hits.map((hit) => hit.thread));
    const where = [
      ...words.map((_, i) => `title LIKE $w${i} ESCAPE '\\'`),
      ...(archived ? [] : ["archived_at IS NULL"]),
    ].join(" AND ");
    const titled = this.#db
      .query(`SELECT * FROM threads WHERE ${where} ORDER BY cursor DESC LIMIT $limit`)
      .all({
        limit,
        ...Object.fromEntries(words.map((word, i) => [`w${i}`, `%${word}%`])),
      }) as ThreadRow[];
    for (const row of titled) {
      if (found.has(row.id)) continue;
      hits.push({
        kind: "message",
        thread: row.id,
        title: row.title,
        message: null,
        author: null,
        at: row.updated_at,
        parts: [],
        archived: row.archived_at !== null,
      });
    }
    return hits.slice(0, limit);
  }

  // ------------------------------------------------------------------------ push

  addPushSubscription(person: string, row: PushSubscriptionRow): void {
    this.#db
      .query(
        `INSERT OR REPLACE INTO push_subscriptions (endpoint, person, p256dh, auth, created_at)
         VALUES ($endpoint, $person, $p256dh, $auth, $at)`,
      )
      .run({ ...row, person, at: this.#at() });
  }

  removePushSubscription(endpoint: string): void {
    this.#db.query("DELETE FROM push_subscriptions WHERE endpoint = $endpoint").run({ endpoint });
  }

  /** One person's devices. Those of an identity let in before are kept and never used. */
  pushSubscriptions(person: string): PushSubscriptionRow[] {
    return this.#db
      .query("SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE person = $person")
      .all({ person }) as PushSubscriptionRow[];
  }

  // -------------------------------------------------------------- integrity, backup

  /** SQLite's own checks: every page and index, every reference, and the search index. */
  integrityProblems(): string[] {
    const problems: string[] = [];
    const rows = this.#db.query("PRAGMA integrity_check").all() as { integrity_check: string }[];
    for (const row of rows) if (row.integrity_check !== "ok") problems.push(row.integrity_check);
    const orphans = this.#db.query("PRAGMA foreign_key_check").all().length;
    if (orphans) problems.push(`${orphans} rows name something that is not there`);
    try {
      this.#db.run("INSERT INTO messages_fts (messages_fts, rank) VALUES ('integrity-check', 1)");
    } catch {
      problems.push("the search index does not match the messages");
    }
    return problems;
  }

  recordCheck(kind: CheckKind, ok: boolean, detail: string): CheckResult {
    return this.#write(() => {
      const at = this.#at();
      this.#db
        .query("INSERT INTO checks (kind, ok, at, detail) VALUES ($kind, $ok, $at, $detail)")
        .run({ kind, ok: ok ? 1 : 0, at, detail });
      this.#log("store.checked", null);
      return { kind, ok, at, detail, recorded: true };
    });
  }

  /** The latest result of each kind of check. */
  checks(): CheckResult[] {
    const rows = this.#db
      .query(
        "SELECT kind, ok, at, detail FROM checks WHERE seq IN (SELECT max(seq) FROM checks GROUP BY kind) ORDER BY kind DESC",
      )
      .all() as (Omit<CheckResult, "ok" | "recorded"> & { ok: number })[];
    return rows.map((row) => ({ ...row, ok: row.ok === 1, recorded: true }));
  }
}

/** Turns FTS5's marked snippet (each match between \1 and \2) into parts. */
function splitMatches(found: string): { text: string; hit: boolean }[] {
  const [before = "", ...matches] = found.split("\u0001");
  const parts = [{ text: before, hit: false }];
  for (const match of matches) {
    const [hit = "", after = ""] = match.split("\u0002");
    parts.push({ text: hit, hit: true }, { text: after, hit: false });
  }
  return parts.filter((part) => part.text);
}

/**
 * Copies a store's database with SQLite's online backup, which is safe while the server writes.
 * Reads the source only. The copy is one closed file with nothing left in a log beside it.
 */
export async function backupDatabase(dataDir: string, target: string): Promise<void> {
  const source = join(dataDir, DB_FILE);
  if (!existsSync(source)) throw new Error(`There is no conversation store in ${dataDir}.`);
  const from = new DatabaseSync(source, { readOnly: true });
  try {
    await sqliteBackup(from, privateFile(target));
  } finally {
    from.close();
  }
  const copy = new Database(target);
  copy.run("PRAGMA journal_mode = DELETE");
  copy.close();
}

/** Opens a backup's database without changing it and reports what it holds and any damage. */
export function inspectDatabase(file: string): {
  problems: string[];
  threads: number;
  messages: number;
  pages: number;
  /** The files of attachments and pages. */
  blobs: Blob[];
} {
  const db = new Database(file, { readonly: true });
  try {
    const count = (table: string) =>
      (db.query(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
    const rows = db.query("PRAGMA integrity_check").all() as { integrity_check: string }[];
    // A backup from before there were pages is as good as it was.
    const hasPages = db.query("SELECT 1 FROM sqlite_master WHERE name = 'page_files'").get();
    return {
      problems: rows.map((row) => row.integrity_check).filter((line) => line !== "ok"),
      threads: count("threads"),
      messages: count("messages"),
      pages: hasPages ? count("pages") : 0,
      blobs: db.query(hasPages ? BLOBS : ATTACHED).all() as Blob[],
    };
  } finally {
    db.close();
  }
}

/** Gives a restored store a new epoch, so a page that saw the old one reloads. */
export function renewEpoch(file: string): void {
  const db = new Database(file);
  db.query("UPDATE meta SET value = ? WHERE key = 'epoch'").run(newId());
  db.close();
}

/** Whether a server is running on this data directory. */
export function isInUse(dataDir: string): boolean {
  if (!existsSync(join(dataDir, LOCK_FILE))) return false;
  try {
    lockForWriting(dataDir).close();
    return false;
  } catch {
    return true;
  }
}
