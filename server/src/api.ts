/** The shapes the server sends, and what both sides say. The client imports this file, cards.ts and references/address.ts. */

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

export interface AskOption {
  label: string;
  /** What choosing it leads to. */
  leads?: string;
}

/**
 * How far an answer on a card has come, as a message does. Null once the bot has posted in answer to
 * it, and for an answer from before this was kept.
 */
export type AnswerStage = { name: Stage; at: string } | null;

/** A question of the bot's that needs the person. An answer to it is never an approval. */
export interface Ask {
  id: string;
  thread: string;
  message: string;
  text: string;
  /** Why it is asked now. */
  why: string | null;
  /** What cannot go on without an answer. */
  blocks: string | null;
  /** What happens if nothing is said. */
  if_silent: string | null;
  /** None, or two and more. They are numbered from 1. */
  options: AskOption[];
  recommended: number | null;
  /** Whether several options can be chosen. */
  multi: boolean;
  /** With `multi`: whether choosing none of them is an answer. */
  allow_none: boolean;
  asked_at: string;
  answer: {
    at: string;
    by: string | null;
    chosen: number[];
    words: string | null;
    /** For a question from before asks were kept: the message it was answered with. */
    in_message: string | null;
    stage: AnswerStage;
  } | null;
  /** The bot took it back. */
  withdrawn: { at: string; reason: string | null } | null;
}

/** One choice the bot made. They are numbered from 1. */
export interface DecisionItem {
  /** What is true when it is kept. */
  statement: string;
  detail: string | null;
  /** What the bot does when the person wants it changed and does not say how. */
  alternative: string | null;
}

/**
 * A decision the person did not accept as it stands. That is no refusal: their words say what they want.
 * Without words they take the bot's own alternative.
 */
export interface ChangedDecision {
  n: number;
  words: string | null;
}

/** Choices the bot made and wants confirmed, all at once. A confirmation is never an approval. */
export interface Decisions {
  id: string;
  thread: string;
  message: string;
  title: string;
  why: string;
  /** What cannot go on without an answer. */
  blocks: string | null;
  /** What the bot does as long as nothing is said. */
  if_silent: string | null;
  /** What the card calls an item that is accepted as it stands. Keep, unless the bot said otherwise. */
  keep_label: string;
  items: DecisionItem[];
  asked_at: string;
  answer: {
    at: string;
    by: string;
    /** The numbers of those that stay as they are. */
    kept: number[];
    changed: ChangedDecision[];
    /** What the card called the kept ones, where that was a word of the bot's own. */
    keep_label?: string;
    stage: AnswerStage;
  } | null;
  /** The bot took them back. */
  withdrawn: { at: string; reason: string | null } | null;
}

/** What the person says to a step that only they can take. */
export type StepReply = "done" | "cant" | "later";

/** One answer to a step. A step can have several, one after another. */
export interface StepAnswer {
  /** What its stages go by. */
  id: string;
  /** Its place among the answers to the step, from 1. */
  number: number;
  at: string;
  by: string;
  answer: StepReply;
  words: string | null;
  /** With `done`: the text the bot asked for. */
  value: string | null;
  /** With `later`: the day, and when it begins where the person is. */
  day: string | null;
  until: string | null;
  /** With `done`: what the bot found when it looked. Null: it has not said. */
  check: { at: string; ok: boolean; text: string } | null;
  /** With `done`: what the person merged with the button on the card. */
  merge: Merged | null;
  stage: AnswerStage;
}

/** One merge that the Desk made on the person's tap. All of it is GitHub's word, or the server's. */
export interface Merged {
  /** `owner/repository`. */
  repo: string;
  number: number;
  /** The commit that was merged, and the branch it went into. */
  head: string;
  base: string;
  /** The merge commit. Null when GitHub did not say. */
  commit: string | null;
  /** What spoke against it, which the person was told and merged over. */
  over: string[];
}

/** What a person saw of a pull request: its latest commit, and the branch it goes into. */
export interface Looked {
  head: string;
  base: string;
}

/** A record of the bot's own, such as a task: its sheet and its id there. */
export interface RecordName {
  sheet: string;
  id: string;
}

/** The record a card is the face of. */
export interface CardRecord extends RecordName {
  /** What it is called now. Null: the bot has not said. */
  title: string | null;
  /** Its own page. Always https. */
  url: string | null;
  /** It closed elsewhere, and the card with it. */
  closed: { at: string; outcome: string | null } | null;
}

/** A record that needs the person, as the bot last told of it. */
export interface ToldRecord extends RecordName {
  title: string;
  /** A day or a time. */
  due: string | null;
  url: string | null;
  /** The bot's own order. The lower number comes first. */
  rank: number | null;
  /** When the Desk first heard of it. */
  since: string;
  /** When the person marked it as done, until the bot's word on that. */
  sent: string | null;
  /** Whether the bot has read that, and the work in which it did has ended. */
  sent_read: boolean;
  /** What the person wrote with that, for as long. */
  note: string | null;
  /** The thread it belongs to, and the message there that it came from. */
  thread: ({ id: string; message: string | null } & Pick<ThreadNames, "title" | "icon">) | null;
}

/**
 * How a record stands for the person: it is a row that needs them, one they marked as done, or shown by
 * its card. `gone`: the bot does not name it any more.
 */
export type RecordStands = "open" | "sent" | "card" | "gone";

/** A record that a thread is linked to, or that a message in it names. */
export interface ThreadRecord extends RecordName {
  title: string;
  due: string | null;
  stands: RecordStands;
  sent: string | null;
  sent_read: boolean;
  note: string | null;
  /** Where it belongs. That can be another thread. */
  link: { thread: string; message: string | null } | null;
  /** The message with the card that is its face, when that is in this thread. */
  card: string | null;
}

/** What the bot is told when it uses a command that goes with the next release. */
export interface Deprecated {
  deprecated?: string;
}

/** What the bot is told after a telling. */
export interface Synced extends Deprecated {
  records: number;
  told_at: string;
  /** What was not taken of a record's link, and why. */
  dropped: { record: string; why: string }[];
}

/** What needs the person in one sheet and has no card. `told_at` null: the bot never told of it. */
export interface RecordSheet {
  sheet: string;
  told_at: string | null;
  records: ToldRecord[];
  /** What the person has to know of the list: that it is not set up, or that something is not saved yet. */
  says?: string;
}

/** What the person did to a record of the bot's that has a contract, once the bot's remote has it. */
export interface RecordChange {
  id: string;
  /** When the remote got it. */
  at: string;
  record: RecordName;
  contract: string;
  title: string;
  /** In a word: `done`. */
  did: string;
  /** By the contract's fields. Null: nothing was there, or nothing is. */
  changed: { field: string; from: unknown; to: unknown }[];
  /** Fields that the bot had written at about the same time. What the person wrote stands. */
  overruled: { field: string; bot: unknown; stands: unknown }[];
  /** The bot had taken the record away, and it is there again. */
  restored: boolean;
}

/** How a contract stands against the sheet it is mapped to. */
export interface ContractState {
  contract: string;
  sheet: string | null;
  state: "fits" | "not_mapped" | "wrong";
  /** One sentence. */
  says: string;
  /** How many of the sheet's records are left out because they do not fit. */
  unfit: number;
}

/** How the server's clone of the bot's repository does. */
export interface RecordsState {
  on: boolean;
  why: string | null;
  branch: string | null;
  pulled_at: string | null;
  pushed_at: string | null;
  /** What the person did that the bot's remote does not have yet, pads included. */
  waiting: number;
  /** What last went wrong, for as long as it does. */
  problem: string | null;
  contracts: ContractState[];
}

/** The person's word that a record is done. It approves nothing. */
export interface RecordDone {
  id: string;
  record: RecordName;
  title: string;
  url: string | null;
  /** Its place among those of the same record, from 1. */
  number: number;
  at: string;
  /** The person's own words, when they came with it. */
  note: string | null;
}

/** A note that came when the bot had the Done already. Its id and its time are its own, the rest is the Done's. */
export type RecordNote = RecordDone & { note: string };

/** A step only the person can take. Saying that it is done approves nothing. */
export interface YourStep {
  id: string;
  thread: string;
  message: string;
  /** The step, as an instruction. */
  title: string;
  /** Why it is needed now. */
  why: string;
  /** What waits on it. */
  waits: string | null;
  /** How to do it, in order. Plain text, where an https link is written `[words](address)`. */
  how: string[];
  /** The one place to go. Always https. */
  link: string | null;
  /** Texts to copy, each as it is. */
  copy: { label: string; text: string }[];
  /** What the bot calls the short text it needs back with a `done`. Null: it needs none. */
  returns: string | null;
  /** Whether a `done` can go without that text. */
  returns_optional: boolean;
  /** A day (`2026-01-09`) or a time that something outside sets. */
  due: string | null;
  asked_at: string;
  /** The first one first. */
  answers: StepAnswer[];
  /** The bot took it back. */
  withdrawn: { at: string; reason: string | null } | null;
  /** The record it is the face of. */
  record: CardRecord | null;
  /**
   * What the person last saw of the pull request it leads to. It is what the card first showed them, and
   * changes only when they say that they looked at something newer.
   */
  looked: Looked | null;
}

/** How long after a nudge the person can send the next one of the same card. */
export const NUDGE_AGAIN_MS = 10 * 60_000;

export type OwedState = "open" | "done" | "dropped";

/** What the bot said it would do in a thread. It is open and does not need the person. */
export interface Owed {
  id: string;
  thread: string;
  message: string;
  /** What it will do, in one line. */
  what: string;
  /** What it depends on outside the bot. */
  waits_on: string | null;
  /** The workers the bot linked to it, in the order they started. What becomes of them changes nothing here. */
  workers: LinkedWork[];
  promised_at: string;
  /**
   * When it wakes, in the Desk's zone with its offset. Until then it is scheduled: open, and not yet
   * owed now. Null without such a time, and once it has come.
   */
  wakes_at: string | null;
  /** When it last woke. From then on it counts as open. */
  woke_at: string | null;
  state: OwedState;
  ended_at: string | null;
  /** With `done`: what came of it, the message that delivered it, or both. */
  outcome: string | null;
  delivered: string | null;
  /** With `dropped`. */
  reason: string | null;
  /** The person's last nudge, which of them it is from 1, and how far it has come. */
  nudged: { number: number; at: string; stage: AnswerStage } | null;
  /** Goes up with each change of its workers and of when it wakes, so an older copy is known. */
  rev: number;
}

/** The same for the bot, as a list has it. */
export type BotOwed = Owed & {
  /** What its thread is called. */
  title: string;
  /** The key its harness knows the worker by. */
  ref: string | null;
  age_ms: number;
  /** How many times the time has passed after which one is stale. None: it is not. */
  stale_periods: number;
  /** How many times it woke. */
  wakes: number;
};

/**
 * The bot's word that all a thread set out to do is done. It is an offer to archive the thread, and never
 * something that needs the person.
 */
export interface AllDone {
  id: string;
  thread: string;
  message: string;
  /** What was done, in plain text. */
  summary: string;
  /** The same as a list, where that helps. */
  did: string[];
  /** What was left out on purpose. */
  left: string[];
  said_at: string;
  answer: {
    /** `archived`: the thread was, from wherever and by either. */
    answer: "archived" | "not_yet";
    at: string;
    by: Author;
    /** With `not_yet`: what is missing. */
    words: string | null;
    /** Null with `archived`: there is nothing for the bot to do. */
    stage: AnswerStage;
  } | null;
  /** The bot took it back, or the Desk did because something new came up. */
  withdrawn: { at: string; reason: string | null } | null;
}

/** How a pull request or an issue stands. The first is what the Desk says when it cannot know. */
export type ReferenceState =
  | "unknown"
  | "open"
  | "draft"
  | "merged"
  | "closed"
  | "done"
  | "not_planned";

/** How one check of a pull request stands, in the order a card shows them. */
export const CHECK_STATES = [
  "failed",
  "cancelled",
  "running",
  "queued",
  "passed",
  /** Or it ended with no verdict. */
  "skipped",
] as const;
export interface ReferenceCheck {
  /** One line of plain text. */
  name: string;
  state: (typeof CHECK_STATES)[number];
  /** A page of its own, at GitHub or wherever it runs. */
  url: string | null;
}

/** Whether an open pull request can be merged as it is, by what GitHub said last. */
export interface Mergeable extends Looked {
  /** What GitHub calls the repository, and the number there. Not what an address said. */
  repo: string;
  number: number;
  /**
   * `blocked` and `behind`: the rules of the branch it goes into hold it back. `working_out`: GitHub
   * has not said yet.
   */
  state: "ready" | "conflicts" | "blocked" | "behind" | "draft" | "working_out";
  /** There are or may be checks that the Desk cannot read. */
  unseen: boolean;
  /** The same for its reviews. */
  reviews_unseen: boolean;
  /** No check has reported on this commit, in a repository that has had some, or may have. */
  unchecked: boolean;
}

/** A pull request or an issue at GitHub that a message names. */
export interface Reference {
  id: string;
  /** `owner/repository`. */
  repo: string;
  number: number;
  type: "pr" | "issue";
  /** The deployment's own short name for the repository. */
  tag: string | null;
  state: ReferenceState;
  title: string | null;
  /** Of an open pull request. Null: there are none, or they are not known. */
  checks: "passing" | "failing" | "pending" | null;
  /** What is behind `checks`, as far as it could be read: the most pressing first, 30 at most. */
  check_list: ReferenceCheck[];
  /** How many there are, also those the list has no room for. */
  check_count: number;
  review: "approved" | "changes_requested" | "waiting" | null;
  /** An open pull request that GitHub cannot merge as it is. False as well while that is not known. */
  conflicts: boolean;
  /** Of an open pull request in a repository for which the person gave a token to merge with. Else null. */
  merge: Mergeable | null;
  /**
   * What the person saw of it on its own card, which is all they can merge from there. Null with
   * `merge`, and until such a card was in sight.
   */
  looked: Looked | null;
  opened_at: string | null;
  /** Goes up with each change, so an older copy is known. */
  rev: number;
}

/** More of a pull request or an issue, for whoever asks for it. All of it is GitHub's word. */
export interface ReferenceDetail {
  /** Who opened it, by their name at GitHub. */
  author: string | null;
  /** Of a pull request: the branch it comes from, with its owner when that is another, and where it goes. */
  from: string | null;
  into: string | null;
  updated_at: string | null;
  labels: string[];
  /** The description, in Markdown as it was typed. Anybody can have written it. */
  body: string;
  /** The description is longer than this. */
  is_cut: boolean;
  /** Of a pull request: the files it changes, and the lines it adds and removes. */
  changes: { files: number; added: number; removed: number } | null;
}

/** What is known of an item now, and why GitHub could not be asked, if it could not. */
export interface DetailedReference {
  reference: Reference;
  detail: ReferenceDetail | null;
  problem: string | null;
}

/** A card as the bot posts it. */
export type CardBody =
  | { kind: "link"; title: string; url: string; line?: string }
  | { kind: "pr"; title: string; url: string; number?: number; line?: string }
  /** The older form of an ask. Its `recommended` counts from 0. */
  | {
      kind: "question";
      text: string;
      options: { label: string; detail?: string }[];
      recommended?: number;
    }
  | {
      kind: "ask";
      text: string;
      why: string;
      options?: AskOption[];
      recommended?: number;
      multi?: boolean;
      allow_none?: boolean;
      blocks?: string;
      if_silent?: string;
    }
  | {
      kind: "decisions";
      title: string;
      why: string;
      blocks?: string;
      if_silent?: string;
      keep_label?: string;
      items: { statement: string; detail?: string; alternative?: string }[];
    }
  | {
      kind: "step";
      title: string;
      why: string;
      waits?: string;
      how?: string[];
      link?: string;
      copy?: { label: string; text: string }[];
      returns?: string;
      /** Only with `returns`. */
      returns_optional?: boolean;
      due?: string;
      record?: RecordName & { title?: string; url?: string };
    }
  /** `ref` is the key of the worker that does it. `wakes_at` is a day, or a day and a time, as `wakeTime` reads it. */
  | { kind: "owed"; what: string; waits_on?: string; ref?: string; wakes_at?: string }
  | { kind: "done"; summary: string; did?: string[]; left?: string[] };

/**
 * How far an approval on this Desk can be relied on. `separate`: the server runs out of the bot's
 * reach, and turns approvals off when it finds that it does not. `plain`: it runs beside the bot, and
 * nothing keeps the bot from answering but its rules.
 */
export type ApprovalsMode = "plain" | "separate";

/** What a person is told about each mode: a word on the card, and what it means. */
export const APPROVAL_MODES: Record<ApprovalsMode, { mark: string; means: string }> = {
  plain: {
    mark: "A record, not a lock",
    means:
      "Your answer is recorded and the bot checks it before it acts, but the Desk runs as the same user as the bot, so this is a record the bot is bound to by its rules, not a barrier it cannot get around.",
  },
  separate: {
    mark: "Only you can answer",
    means:
      "Your answer is recorded and the bot checks it before it acts, and the Desk runs as a user of its own, so the bot cannot give an answer in your place or change one.",
  },
};

/** What the person decided about one action. */
export type Decision = "approved" | "declined";

/** One action the bot may not take on its own, as the person reads it on the card. */
export interface ApprovalAction {
  /** Its number on the card, from "1". */
  id: string;
  /** One line a person can judge: a verb and a target. */
  line: string;
  /** What it changes. */
  changes?: string;
  /**
   * Names the exact thing to be run or sent. The approval covers nothing else. Of what is shown, the
   * server takes it itself. Missing: the action is not tied to an exact version.
   */
  fingerprint?: string;
  /** What the fingerprint is of, such as "the commit", when that is not what is shown. */
  fingerprint_of?: string;
  /** What will be run or sent, one tap away: words, or a file of the same message. */
  show?: { text: string } | { file: string };
}

/** One use of an approval: taken by the bot right before it acted, and then reported. */
export interface ApprovalUse {
  /** The claim's id, which the report names. */
  claim: string;
  /** When it was taken. */
  at: string;
  fingerprint?: string;
  /** What came of it, as the bot reported it. Missing: nothing was reported yet. */
  done?: { at: string; ok: boolean; outcome: string };
}

/** The person's answer to one action. */
export interface ActionAnswer {
  decision: Decision;
  used?: ApprovalUse;
  /**
   * The approval was taken back before it was used. Without more the person withdrew it. `reason` says
   * why another did. `declined_on` is on old ones: the later request on which the person said no to the
   * same thing.
   */
  withdrawn?: { at: string; reason?: string; declined_on?: string };
}

export interface ApprovalRequest {
  id: string;
  thread: string;
  message: string;
  /** Why now. */
  why: string;
  /** What waits on the answer. */
  waits?: string;
  /** After this time it can neither be answered nor used. */
  ends: string;
  asked_at: string;
  actions: ApprovalAction[];
  /** Null until the person answers. `actions` is by the action's id. */
  answer: {
    at: string;
    by: string;
    /** The mode that was in force when it was given. */
    mode: ApprovalsMode;
    words?: string;
    actions: Record<string, ActionAnswer>;
    stage: AnswerStage;
  } | null;
}

/** Whether approvals can be given on this Desk, and if not, why not. */
export interface ApprovalsState {
  on: boolean;
  /** What the deployment has chosen, whether or not they are on. */
  mode: ApprovalsMode | "off";
  /** What that mode means for the person, while they are on. */
  means: string | null;
  /** Whether the deployment wants them on. */
  wanted: boolean;
  reasons: string[];
}

/** The first two are open. The rest are how it ended. */
export type WorkState = "running" | "waiting" | "finished" | "failed" | "stopped";

/** A worker the bot started for a thread, as its harness reports it. */
export interface Work {
  id: string;
  thread: string;
  /** The message its card is on: the person's that it is for, or the latest one when it started. */
  message: string;
  label: string;
  /** One word, such as "builder" or "review". */
  kind: string | null;
  state: WorkState;
  started_at: string;
  ended_at: string | null;
  /** When it was last heard from. */
  last_at: string;
  /** How many steps it took. Only the last one is kept. */
  steps: number;
  /** The last step: a tool and a short target. */
  step: string | null;
  link: string | null;
  outcome: string | null;
  /** While it waits for something it started itself: what that is. */
  waits_on: string | null;
  /** When it was last given more to do. */
  more_at: string | null;
  /** What the bot owes that it is for, in the same thread. It can be settled by now. */
  for: WorkFor[];
  /** The pull requests and issues it named or opened, in the order they were found. */
  references: Reference[];
  /** Goes up with each change, so an older copy is known. */
  rev: number;
}

/** A thing the bot owes, as the card of its worker names it, and where its own card is. */
export type WorkFor = Pick<Owed, "id" | "message" | "what"> & { card: string };

/** A worker, as the card of what it is for shows it, and where its own card is. */
export type LinkedWork = Omit<
  Work,
  "step" | "link" | "waits_on" | "more_at" | "for" | "references"
> & {
  card: string;
};

/** The same for the bot, with the key its harness knows it by, and the branch it works on. */
export type BotWork = Work & { ref: string; repo: string | null; branch: string | null };

/** All but a link only name a thing: the card shows how it stands now. */
export type Card = (
  | Extract<CardBody, { kind: "link" }>
  | { kind: "ask"; ask: Ask }
  | { kind: "decisions"; decisions: Decisions }
  | { kind: "step"; step: YourStep }
  | { kind: "owed"; owed: Owed }
  | { kind: "done"; done: AllDone }
  /** `said` is what the bot wrote of it, for while the Desk does not know better. */
  | { kind: "reference"; reference: Reference; said?: { title: string; line?: string } }
  | { kind: "approval"; request: ApprovalRequest }
  | { kind: "work"; work: Work }
  /** The bot started that chat, and it grew out of this message. */
  | { kind: "started"; thread: string }
) & { id: string };

/**
 * A card that still needs the person or still goes on, and the message it is on. A pull request that
 * only a worker has is on that worker's card, in a place that `placeOn` names.
 */
export interface OpenCard {
  message: string;
  /** Since when it has been open. */
  since: string;
  card: Card;
}

/** Those of a thread, by kind, in the order of the conversation. */
export interface OpenCards {
  count: number;
  open: Partial<Record<Card["kind"], OpenCard[]>>;
  /** Steps the person put off. Each is open from its `since` on, which is to come, and nothing tells. */
  later: OpenCard[];
}

/** A card that needs the person, and the thread it is in. */
export interface NeedsItem extends OpenCard {
  thread: { id: string } & Pick<ThreadNames, "title" | "icon">;
}

/** What needs the person in all threads, what presses most first, and the records without a card. */
export interface NeedsYou {
  /** The items, and the records that were not marked as done. */
  count: number;
  items: NeedsItem[];
  /** Steps the person put off, as in one thread. */
  later: NeedsItem[];
  sheets: RecordSheet[];
}

/** What the bot owes the person in all threads, the oldest first. */
export type Owing = Pick<NeedsYou, "count" | "items"> & {
  /** What waits for its time, the next first. It is not in the count. */
  scheduled: NeedsItem[];
};

export interface Attachment {
  id: string;
  name: string;
  type: string;
  size: number;
  image: boolean;
}

/** A folder of files the bot made, shown from its index.html. It never changes. */
export interface Page {
  id: string;
  title: string;
  files: number;
  /** All of its files together. */
  size: number;
}

/**
 * How far a message of the person's, or an answer on a card, has come. It only moves forward. What
 * became of it after `reading` is the bot's own message in answer to it.
 */
export type Stage = "sent" | "delivered" | "waiting" | "reading" | "read";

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
  /** The pull requests and issues its words name. */
  references: Reference[];
  files: Attachment[];
  page: Page | null;
  /**
   * On a bot message: the person's messages it answers, oldest first. One of the bot's own among them
   * has cards, and what is answered is the person's answers on those.
   */
  answers: string[];
  /** On a person's message: the message sent in its place. */
  replaced_by: string | null;
  /** On a person's message. Null on the bot's, and on one from before stages were kept. */
  stage: { name: Stage; at: string } | null;
  /** On the person's first message of a thread they started from a record: which, as it was called. */
  record: (RecordName & { title: string }) | null;
  /** The live-update cursor at which it became readable. Null while its steps are still running. */
  landed: number | null;
  /** On a message with lines of a pad. Left out on any other. */
  pad?: SentLines;
  /** What the Desk itself said after it. Left out when there is nothing. */
  lines?: { at: string; text: string }[];
}

/** Who set a title or an icon. `auto`: nobody did, and the title is from the first message. */
export type Setter = "auto" | "bot" | "person";

/** Another thread that a thread names, as it is now. */
export interface ThreadLink {
  id: string;
  title: string;
  icon: string | null;
  /** How many messages in it are unread. */
  unread: number;
  needs: ThreadSummary["needs"];
  archived: boolean;
  /** Of the messages in it that are named, those that are there. */
  messages: string[];
}

/** What a thread is called. */
export interface ThreadNames {
  title: string;
  title_by: Setter;
  /** One emoji. With `icon_by: "person"`, null means that they want none. */
  icon: string | null;
  icon_by: Setter;
}

/** That a thread is out of the chat list. */
export interface Archived {
  at: string;
  by: Author;
  /** The bot's, when it gave one. */
  reason: string | null;
}

/** A thread as the bot finds it in the list, to choose a title and an icon that differ. */
export interface BotThread extends ThreadNames {
  id: string;
  updated_at: string;
  /** How many things in it need the person. */
  needs: number;
  /** How many workers are at it. */
  work: number;
  /** How many things the bot owes in it. */
  owes: number;
  archived: Archived | null;
  started_by: Author;
  /** The bot's own key for what it is about, where it started the thread. */
  topic: string | null;
}

export interface ThreadSummary extends ThreadNames {
  id: string;
  started_by: Author;
  /** The thread it grew out of, and the message there. Only where the bot started it. */
  from: { thread: string; message: string | null } | null;
  created_at: string;
  updated_at: string;
  unread: number;
  /** Orders the list, and pages it. */
  cursor: number;
  last: {
    author: Author;
    text: string;
    /** How many attachments it has. A page counts as one. */
    files: number;
    run: RunState | null;
    step: string | null;
  } | null;
  /**
   * The person's messages since the last one the bot began to answer. An answer on a card counts as
   * one, sent when it was given. Null when there are none, and when they are from before stages were
   * kept.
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
  /** The work that is open. Null when there is none. */
  work: {
    open: number;
    /** How many of them run, and do not wait. */
    running: number;
    /** When one that runs was last heard from. Null when none runs. */
    last_at: string | null;
  } | null;
  /**
   * What the bot owes here now, and since when the oldest. Never a part of `needs`. Null when nothing is.
   * What is scheduled is not in it.
   */
  owed: { open: number; since: string } | null;
  /** What is open and needs the person, or will by itself. Null when nothing does. */
  needs: {
    /** Questions, and decisions to confirm. */
    asks: number;
    /** Steps only they can take. */
    steps: number;
    /** When each step they put off counts again. Nothing tells. */
    later: string[];
    /** When each approval request ends. From then on it no longer counts, and nothing tells. */
    approvals: string[];
  } | null;
  /** Whether a card says that all is done here, and stands. Never a part of `needs`. */
  ready: boolean;
  /** Null while it is in the chat list. */
  archived: Archived | null;
}

export interface ThreadList {
  threads: ThreadSummary[];
  /** Pass as `before` to read the next page. Null at the end. */
  next: number | null;
  /** How many messages are unread, in all threads. */
  unread: number;
  /** Every thread with something unread, on this page or not. */
  unread_threads: string[];
  /** How many threads are archived. */
  archived: number;
  /** How far the log went when this was made. What landed later is not in it. */
  as_of: number;
}

/** What a thread is called and when something last happened in it, to jump to it by its title. */
export interface ThreadTitle {
  id: string;
  title: string;
  icon: string | null;
  updated_at: string;
  /** Orders them, as in the chat list. */
  cursor: number;
  archived: boolean;
}

/** Every thread, the one in which something happened last first. */
export interface ThreadTitles {
  threads: ThreadTitle[];
  /** As in the chat list. */
  as_of: number;
}

/** What the person has not read in a thread, by their read mark. */
export interface Unread {
  /** The first such message, which can be on an earlier page. */
  first: string;
  count: number;
}

export interface MessagePage {
  messages: Message[];
  /** Pass as `before` to read earlier messages. Null at the start. */
  earlier: string | null;
  /** Only for the person, and only on the newest page. Null when they have read it all. */
  unread: Unread | null;
}

export interface SearchHit {
  kind: "message";
  thread: string;
  title: string;
  /** Null when the thread's title matched. */
  message: string | null;
  author: Author | null;
  at: string;
  /** The matching text in order; `hit` parts are the matches. */
  parts: { text: string; hit: boolean }[];
  /** Whether the thread is archived. */
  archived: boolean;
}

/** What search finds in a pad. */
export interface PadHit {
  kind: "pad";
  key: string;
  day: string;
  /** Of an event pad: what its event is called. */
  title?: string;
  /** From 1. Null when only the title matched, and then there is no text. */
  line: number | null;
  text: string;
}

/** A fact about an event that the bot attached to its pad. The Desk does not interpret it. */
export interface Annotation {
  label: string;
  value: string;
}

/** What came of setting some. */
export interface PadAnnotated {
  key: string;
  day: string;
  /** All it has now, in their order. */
  annotations: Annotation[];
  /** The pad had no record before. */
  made: boolean;
}

/** The event of an event pad, as the Desk last saw it. */
export interface PadEvent {
  /** The key of its account and calendar. */
  calendar: string;
  /** Its id there. */
  event: string;
  /** Its start when the pad was made. It never changes. */
  first_start: string;
  start: string;
  title: string;
  cancelled?: boolean;
  /** Left out when there are none. */
  annotations?: Annotation[];
}

/** A page the person types into: one nested list, for a day or for an event of a calendar. */
export interface Pad {
  /** `day:2027-03-14`, or `event:<id>`. */
  key: string;
  kind: "day" | "event";
  /** The day that shows it. Null for an event pad that has no record yet. */
  day: string | null;
  /** Of a day pad. */
  date?: string;
  /** Of an event pad that has a record. */
  event?: PadEvent;
  body: string;
  /**
   * What the next save is based on. Null: it has no record. For an event pad it is that of its text
   * alone, so the text that is typed is not behind when its event moves or gets an annotation.
   */
  version: string | null;
  /** How many lines have text, and how many of them are open todos. */
  lines: number;
  open_todos: number;
  saved_at: string | null;
}

/** The one device that edits a pad. */
export interface PadLock {
  device: string;
  /** Its browser and platform. */
  name: string;
  /** Whether it is the device that asks. */
  mine: boolean;
  until: string;
}

/** One line of a pad. */
export interface PadLine {
  kind: "bullet" | "open" | "done";
  /** How deep it stands in the pad, from 0. */
  depth: number;
  /** What stands after the bullet and the box. */
  text: string;
}

/** A line the bot adds to a pad. */
export interface BotLine {
  text: string;
  /** An open todo, and not a bullet. */
  todo: boolean;
}

/** What came of adding them. */
export interface PadAdded {
  key: string;
  lines: number;
  /** The device whose edit they wait for. Null: they are in the pad. */
  waits_for: string | null;
}

/** Where a message with lines of a pad has them from, and what each of them was. */
export interface SentLines extends Pick<PadHit, "key" | "day" | "title"> {
  kind: Pad["kind"];
  lines: PadLine[];
}

/** What came of sending lines: the message, and the pad as it is with their marks. */
export interface PadSent {
  message: Message;
  pad: Pad;
}

/** A pad, and who edits it. */
export interface OpenedPad {
  pad: Pad;
  lock: PadLock | null;
}

export interface PadSaved extends Pick<Pad, "version" | "lines" | "open_todos" | "saved_at"> {
  /** The whole of it, when there is more in it than was sent: marks and lines of the bot's that had to wait. */
  body?: string;
}

/** An open todo in a pad. */
export interface PadTodo extends Pick<PadHit, "key" | "day" | "title" | "text"> {
  kind: Pad["kind"];
  /** From 1. */
  line: number;
  /** From 0. */
  depth: number;
}

/** Whether there are pads on this Desk. */
export interface PadsState {
  on: boolean;
  /** Whether the deployment named a repository for them. */
  wanted: boolean;
  /** Why they are off, in one sentence. */
  why: string | null;
  /** The branch they are kept on. */
  branch: string;
  /** Which day is today, and which day an event is on, is decided here. */
  time_zone: string;
  /** They are in the bot's own checkout, which goes with the next release. */
  in_checkout?: true;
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
  /** Its title or its icon is another. */
  | "thread.named"
  /** It went out of the chat list, or came back. */
  | "thread.archived"
  | "thread.unarchived"
  | "thread.read"
  | "message.created"
  | "message.changed"
  | "presence.changed"
  | "approval.answered"
  | "approvals.changed"
  | "ask.answered"
  | "decisions.answered"
  | "step.answered"
  | "owed.nudged"
  /** The time came that something the bot owes waited for. */
  | "owed.woken"
  /** The person archived a thread that was said to be done, or said Not yet. */
  | "done.answered"
  /** What the Desk was told of the bot's records, or which of them has a card. */
  | "records.changed"
  /** The person marked one as done. */
  | "record.done"
  /** The bot's remote has what the person did to one that has a contract. */
  | "record.written"
  | "reference.changed"
  | "work.changed"
  | "work.stepped"
  /** A pad has another text, or another device edits it. Neither is anything to the bot. */
  | "pad.saved"
  | "pad.lock"
  | "store.checked"
  /** The events of a day, or how its reading stands. */
  | "calendar.day";

/** One notice of the change log. It says what changed and never what it says. */
export interface Notice {
  /** The cursor. Opaque to a client, which only sends it back. */
  id: string;
  type: ChangeType;
  /** `date`: the day, such as `2026-01-09`, and only with `calendar.day`. */
  subjects: { thread?: string; message?: string; pad?: string; date?: string };
  at: string;
}

/** How the reading of an account of Google's stands. */
export type CalendarAccountState =
  /** Not asked for yet. */
  | "waiting"
  | "read"
  /** One of its calendars was not found. */
  | "incomplete"
  /** Google said to wait. */
  | "limited"
  | "refused"
  /** Google ended the sign-in. */
  | "expired"
  | "unreachable"
  /** The file with its sign-in, or with the application's, is no use. */
  | "unreadable";

/** What Google calls an event that is no meeting, whoever is in it. */
export type EventKind = "focusTime" | "outOfOffice" | "workingLocation";

export interface CalendarEvent {
  id: string;
  account: string;
  /** The key of its calendar, which no other account has: the account's own, or that and a name. */
  calendar: string;
  /** A time in the Desk's zone with its offset, or a date for an all-day event. */
  start: string;
  /** The same. For an all-day event the first day that it is not on. */
  end: string;
  all_day: boolean;
  /** Empty when it has none. */
  title: string;
  cancelled: boolean;
  /** Whether it is an occurrence of one that repeats. */
  series: boolean;
  /** Whether it has attendees besides the person. Who they are is not kept. */
  others: boolean;
  /** Whether the person declined it. */
  declined: boolean;
  kind: EventKind | null;
  /** Where its own conference is joined. Always https. */
  join: string | null;
}

/** An event of a day. */
export type DayEvent = CalendarEvent & {
  /** Whether the day lists it: it is a meeting, or it has notes or an annotation. */
  listed: boolean;
  /** Its pad, also when that has no record yet, and how many lines it has. Null: there are no pads here. */
  pad: { key: string; lines: number } | null;
};

/** The pad of an event that the calendar no longer has on this day, or has as cancelled. */
export interface KeptPad extends Pick<PadEvent, "start" | "title"> {
  key: string;
  lines: number;
  cancelled: boolean;
}

/** A day's events, as the server last read them. */
export type CalendarDay =
  | { date: string; on: false }
  | {
      date: string;
      on: true;
      /** When the part of it that is oldest was read. Null: none was yet. */
      read_at: string | null;
      stale: boolean;
      accounts: { key: string; state: CalendarAccountState; read_at: string | null }[];
      /** All-day events first, and then by their start. */
      events: DayEvent[];
      /** By their start. */
      pads: KeptPad[];
    };

/** Something the person finished: an answer on a card, or a Done on a record. */
export interface DoneLine {
  id: string;
  kind: "ask" | "decisions" | "approval" | "step" | "record";
  /** What it was, in a few words. */
  text: string;
  at: string;
  /** The thread it is in. Null for a record that belongs to none. */
  thread: NeedsItem["thread"] | null;
  message: string | null;
  card: string | null;
}

/** What the person finished on a day, in the Desk's time zone, the latest first. */
export interface DoneDay {
  date: string;
  lines: DoneLine[];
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
  approvals: ApprovalsState;
  pads: PadsState;
  /** How long what the bot owes stands before it is stale. */
  owed_stale_minutes: number;
}

export interface ApiError {
  error: string;
  message: string;
  /** With `replaced`: the message to answer now. */
  newest?: string;
  /** With `held_by_person`: which of the title and the icon the person set. */
  held?: ("title" | "icon")[];
  /** With `stale_version`: the version the pad has now. */
  version?: string | null;
  /** With `locked` and `lock_lost`: who edits the pad. Null: nobody does. */
  lock?: PadLock | null;
}

export const LIMITS = {
  text: 20_000,
  title: 200,
  threadTitle: 80,
  archiveReason: 200,
  step: 300,
  files: 10,
  cards: 10,
  /** How many of the pull requests and issues a message names are followed. */
  references: 20,
  /** The pull requests and issues of one worker. */
  workReferences: 10,
  /** The name of a branch, in letters. */
  branch: 200,
  /** An ask: the question and the words around it, one option, and how many of those. */
  ask: 1000,
  option: 300,
  options: 9,
  /** Decisions to confirm: how many on a card, how long one is, and what the person wants instead. */
  decisions: 12,
  statement: 200,
  keepLabel: 16,
  instead: 1000,
  /** A step for the person: how many steps of how to do it, and texts to copy and how long. */
  how: 9,
  copies: 5,
  copy: 4000,
  /** Records the bot tells of: how many of one sheet, and how long an id is. */
  records: 500,
  recordId: 200,
  /** What the person writes with a Done on one. */
  note: 500,
  /** A page: how many files, and how large they may be in bytes, together and each. */
  pageFiles: 500,
  pageBytes: 50 * 1024 * 1024,
  pageFileBytes: 25 * 1024 * 1024,
  /** The longest path in a page. */
  pagePath: 400,
  activity: 120,
  /** Work: what the bot calls it, the harness's key for it, its last step and how it ended. */
  workLabel: 120,
  workRef: 200,
  workStep: 120,
  workOutcome: 300,
  /** What a worker waits for: how many of the harness's ids, and of what is alive in its session. */
  workAlive: 500,
  /** What the bot owes: the promise, what it waits on, and the outcome or the reason. */
  owed: 160,
  owedWords: 300,
  /** All is done: what was, one line of a list, and how many there are of what was done and left out. */
  doneSummary: 400,
  doneLine: 140,
  did: 6,
  left: 3,
  /** How many messages one reply may answer. */
  answers: 50,
  /** How many actions one approval request may hold. */
  actions: 10,
  /** The person's own words beside an answer. */
  words: 2000,
  /** A pad: its text, the id of an event's, and how many days one question can be about. */
  pad: 100_000,
  padId: 200,
  /** What the bot adds at once: how many lines, and how long one is. */
  padLines: 50,
  padLine: 1000,
  padDays: 400,
  /** What the bot attaches to the pad of an event: how many labels, and how long one and its value are. */
  annotations: 6,
  annotationLabel: 30,
  annotationValue: 300,
} as const;
