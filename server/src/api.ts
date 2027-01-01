/** The shapes the server sends. Types only: the client imports this file and nothing else here. */

export type Author = "person" | "bot";

/** How a bot message with steps stands. Null: the message never had steps. */
export type RunState = "live" | "done" | "stopped";

export interface Step {
  text: string;
  at: string;
}

export interface Run {
  state: RunState;
  steps: Step[];
  started_at: string;
  ended_at: string | null;
  /** Only on a stopped run: whether the bot has tried to post since, and so knows. */
  stop_seen: boolean;
}

export interface QuestionOption {
  label: string;
  detail?: string;
}

export type CardBody =
  | { kind: "link"; title: string; url: string; line?: string }
  | { kind: "pr"; title: string; url: string; number?: number; line?: string }
  | { kind: "question"; text: string; options: QuestionOption[]; recommended?: number };

export type Card = CardBody & { id: string };

export interface Attachment {
  id: string;
  name: string;
  type: string;
  size: number;
  image: boolean;
}

/**
 * How far a message of the person's has come. It only moves forward. What became of it after
 * `reading` is the answer's own message.
 */
export type Stage = "sent" | "delivered" | "waiting" | "reading";

export type PresenceState = "idle" | "working" | "asleep";

/** What the bot's loop last said about itself. */
export interface Presence {
  state: PresenceState;
  /** A few plain words for what it is working on, when it gave any. */
  text: string | null;
  since: string;
  /** When the bot was last heard from, to the minute. */
  heard_at: string;
  /** From this time on, unless the bot is heard from again, the state is not to be believed. */
  stale_at: string;
}

export interface Message {
  id: string;
  thread: string;
  author: Author;
  text: string;
  created_at: string;
  run: Run | null;
  cards: Card[];
  files: Attachment[];
  /** On a bot message: the person's messages it answers, oldest first. */
  answers: string[];
  /** On a person's message: the message sent in its place. */
  replaced_by: string | null;
  /** On a person's message. Null on the bot's, and on one from before stages were kept. */
  stage: { name: Stage; at: string } | null;
  /** The live-update cursor at which it became readable. Null while its steps are still running. */
  landed: number | null;
}

export interface ThreadSummary {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
  unread: number;
  /** Orders the list, and pages it. */
  cursor: number;
  last: {
    author: Author;
    text: string;
    files: number;
    run: RunState | null;
    step: string | null;
  } | null;
  /**
   * The person's messages since the last one the bot began to answer. Null when there are none,
   * and when they are from before stages were kept.
   */
  pending: {
    /** The least advanced stage among them. */
    stage: Stage;
    /** When the newest message at that stage was sent. */
    created_at: string;
    /** How many of them are at that stage. */
    at_stage: number;
    count: number;
  } | null;
}

export interface ThreadList {
  threads: ThreadSummary[];
  /** Pass as `before` to read the next page. Null at the end. */
  next: number | null;
  unread: number;
}

export interface MessagePage {
  messages: Message[];
  /** Pass as `before` to read earlier messages. Null at the start. */
  earlier: string | null;
}

export interface SearchHit {
  thread: string;
  title: string;
  /** Null when the thread's title matched. */
  message: string | null;
  author: Author | null;
  at: string;
  /** The matching text in order; `hit` parts are the matches. */
  parts: { text: string; hit: boolean }[];
}

export type CheckKind = "integrity" | "backup";

export interface CheckResult {
  kind: CheckKind;
  ok: boolean;
  at: string;
  detail: string;
  /** False when the store would not take the result, or cannot say what the last one was. */
  recorded: boolean;
}

export type ChangeType =
  | "thread.created"
  | "thread.read"
  | "message.created"
  | "message.changed"
  | "presence.changed"
  | "store.checked";

/** One notice of the change log. It says what changed and never what it says. */
export interface Notice {
  /** The cursor. Opaque to a client, which only sends it back. */
  id: string;
  type: ChangeType;
  subjects: { thread?: string; message?: string };
  at: string;
}

/** The JSON form of the feed. */
export interface Batch {
  events: Notice[];
  /** Go on from here. */
  cursor: string;
  /** The cursor sent could not be used: read everything afresh. */
  reset: boolean;
}

/** A notice as the store keeps it. */
export type Change = Omit<Notice, "id"> & { cursor: number };

export interface Me {
  person: string;
  name: string;
  bot: string;
  /** True in development mode, so the page can say so. */
  dev: boolean;
  push_key: string;
  max_attachment_bytes: number;
  accept: string;
  checks: CheckResult[];
  /** Null until the bot's loop has reported for the first time. */
  presence: Presence | null;
}

export interface ApiError {
  error: string;
  message: string;
  /** With `replaced`: the message to answer now. */
  newest?: string;
}

export const LIMITS = {
  text: 20_000,
  title: 200,
  step: 300,
  files: 10,
  cards: 10,
  activity: 120,
  /** How many messages one reply may answer. */
  answers: 50,
} as const;
