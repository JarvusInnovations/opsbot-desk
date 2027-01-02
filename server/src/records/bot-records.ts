import type { FastifyBaseLogger } from "fastify";
import type { RecordDone, RecordName, RecordSheet, RecordsState } from "../api.ts";
import type { Config } from "../config.ts";
import type { NewAct, OpenAct } from "../store/acts.ts";
import { StoreError } from "../store/errors.ts";
import { DONE } from "../store/records.ts";
import type { Store } from "../store/store.ts";
import type { Author } from "../structure.ts";
import { dayIn } from "../time.ts";
import { Clone } from "./clone.ts";
import { GitProblem } from "./git.ts";
import { Reader, type Snapshot } from "./reader.ts";
import { Unwritable, Writer } from "./writer.ts";

/*
 * The bot's records, as the Desk works on them (specs/architecture.md, The bot's records). What the
 * person does is an act in the store first, then a commit in the clone, and then the bot's remote has
 * it. What the remote has and what the person did since are all there is: whenever the remote has gone
 * on, the clone's branch is put there and the acts are written again on top. So the person's write
 * stands, and nothing is lost on the way.
 */

const NOT_SET =
  "DESK_RECORDS_REMOTE is not set. It names the remote of the bot's repository, which the Desk clones.";
/** Where the store keeps when the clone was last pulled. */
const PULLED = "records_pulled_at";
/** The bot may have pushed without a word, as it does when a check found nothing. */
const PULL_MS = 2 * 60_000;
/** How soon what could not be pushed is tried again, each time later than the last. */
const AGAIN_MS = [5000, 15_000, 30_000, 60_000, PULL_MS];
/** After a cycle ended. The kit pushes after the scripts that say so, so once is not enough. */
const AFTER_CYCLE_MS = [5000, 20_000, 60_000];
/** What an act of the person's waits for the remote before it is written on what is there. */
const FIRST_LOOK_MS = 5000;
/** How often a push is tried at once when the bot pushes at the same moment. */
const TRIES = 5;

/** What the pads need of it. */
export interface PadsBranch {
  /** Brings the clone's branch together with the remote's, in the clone's turn. */
  settle: () => Promise<void>;
  branch: string;
}

interface Options {
  config: Config;
  store: Store;
  log: FastifyBaseLogger;
  now?: (() => Date) | undefined;
}

const actDone = (author: Author, by: string, record: RecordName, sets: NewAct["sets"]): NewAct => ({
  author,
  by,
  contract: "task",
  sheet: record.sheet,
  record: record.id,
  did: DONE,
  sets,
});

export class BotRecords {
  readonly #store: Store;
  readonly #log: FastifyBaseLogger;
  readonly #botName: string;
  readonly #now: () => Date;
  readonly #today: () => string;
  readonly clone: Clone | null;
  readonly #reader: Reader | null;
  readonly #writer: Writer | null;
  #pads: PadsBranch | null = null;
  #snapshot: Snapshot | null = null;
  #pulledAt: string | null = null;
  #pushedAt: string | null = null;
  #heard = "";
  #problem: GitProblem | null = null;
  /** Commits of the pads that the remote does not have. */
  #padsWaiting = 0;
  #failures = 0;
  #running: Promise<void> | null = null;
  #isAskedAgain = false;
  #isClosed = false;
  readonly #timers = new Set<ReturnType<typeof setTimeout>>();
  #next: ReturnType<typeof setTimeout> | null = null;

  constructor({ config, store, log, now = () => new Date() }: Options) {
    this.#store = store;
    this.#log = log;
    this.#botName = config.botName;
    this.#now = now;
    this.#pulledAt = store.meta(PULLED);
    const day = dayIn(config.timeZone);
    this.#today = () => day(now());
    const { remote: url, branch, tokenFile } = config.records;
    this.clone = url
      ? new Clone(config.dataDir, { url, branch, tokenFile, pads: config.pads.branch })
      : null;
    this.#reader = this.clone && new Reader(this.clone);
    this.#writer = this.clone && this.#reader && new Writer(this.clone, this.#reader);
  }

  /** Starts to follow the remote. What the clone has is read at once, and the remote soon after. */
  async start(pads: PadsBranch): Promise<void> {
    const { clone } = this;
    if (!clone) return;
    this.#pads = pads;
    try {
      await clone.make();
      await clone.inTurn(() => this.#settle());
    } catch (error) {
      this.#log.error(error, "the clone of the bot's repository could not be read");
    }
    void this.sync();
  }

  async close(): Promise<void> {
    this.#isClosed = true;
    for (const timer of this.#timers) clearTimeout(timer);
    if (this.#next) clearTimeout(this.#next);
    // What is not pushed is kept, so a stop waits for no remote that is slow.
    const late = setTimeout(() => this.clone?.git.hangUp(), 3000);
    await this.#running;
    clearTimeout(late);
    await this.clone?.inTurn(async () => {});
  }

  // -------------------------------------------------------------------------- following

  /** Pulls and pushes, now or right after what is under way. It never throws. */
  sync(): Promise<void> {
    if (!this.clone || this.#isClosed) return Promise.resolve();
    if (this.#running) {
      this.#isAskedAgain = true;
      return this.#running;
    }
    this.#running = this.#rounds().finally(() => {
      this.#running = null;
    });
    return this.#running;
  }

  async #rounds(): Promise<void> {
    do {
      this.#isAskedAgain = false;
      // oxlint-disable-next-line no-await-in-loop
      await this.#round();
    } while (this.#isAskedAgain && !this.#isClosed && !this.#problem);
    if (this.#isClosed) return;
    if (this.#next) clearTimeout(this.#next);
    const wait = this.#problem
      ? (AGAIN_MS[Math.min(this.#failures, AGAIN_MS.length) - 1] ?? PULL_MS)
      : PULL_MS;
    this.#next = setTimeout(() => void this.sync(), wait);
  }

  async #round(): Promise<void> {
    const before = this.#problem?.message;
    try {
      await this.#pullAndPush();
      this.#problem = null;
      this.#failures = 0;
    } catch (error) {
      this.#failures += 1;
      this.#problem =
        error instanceof GitProblem
          ? error
          : new GitProblem("failed", "The clone of the bot's repository could not be worked on.");
      // Said when it begins and not at each try. Git's own words are in none of this.
      if (before !== this.#problem.message) {
        this.#log.error(
          error instanceof GitProblem ? { kind: error.kind } : error,
          this.#problem.message,
        );
      }
    }
    // The page says what waits, so it has to hear when that begins and when it ends.
    if (before !== this.#problem?.message) this.#store.noteRecords();
  }

  async #pullAndPush(): Promise<void> {
    const clone = this.clone!;
    for (let tries = 1; ; tries++) {
      // oxlint-disable no-await-in-loop
      await this.#fetch();
      await clone.inTurn(() => this.#settle());
      const pads = this.#pads?.branch;
      try {
        await this.#push(clone.branch);
        if (pads) await this.#push(pads);
        return;
      } catch (error) {
        const isBehind = error instanceof GitProblem && error.kind === "behind";
        if (!isBehind || tries === TRIES) throw error;
      }
      // oxlint-enable no-await-in-loop
    }
  }

  async #fetch(): Promise<void> {
    await this.clone!.fetch();
    this.#pulledAt = this.#now().toISOString();
    this.#store.setMeta(PULLED, this.#pulledAt);
  }

  async #push(branch: string): Promise<void> {
    const clone = this.clone!;
    const [ours, theirs] = [await clone.ours(branch), await clone.theirs(branch)];
    if (!ours || ours === theirs) return;
    await clone.push(ours, branch);
    this.#pushedAt = this.#now().toISOString();
    await clone.inTurn(() => this.#settle());
  }

  /**
   * Brings the clone's branches in line with what it knows of the remote, in the clone's turn. Every act
   * the remote does not have is written on top of what it has, in the order in which they were done.
   * `must` names one whose refusal is thrown.
   */
  async #settle(must?: string): Promise<void> {
    const clone = this.clone!;
    const reader = this.#reader!;
    await this.#pads?.settle();
    await this.#countPads();
    const theirs = await clone.theirs(clone.branch);
    if (!theirs) return;
    let refused: unknown;
    const open = await this.#withoutLanded(this.#store.acts.open(), theirs);
    const held = open.filter((act) => act.problem === null && act.commit !== null);
    let tip = (await clone.ours(clone.branch)) ?? null;
    const isOnTop =
      tip !== null &&
      (await clone.isAncestor(theirs, tip)) &&
      (await clone.since(theirs, tip)).join() === held.map(({ commit }) => commit).join();
    if (!isOnTop) {
      await clone.move(clone.branch, theirs);
      tip = theirs;
    }
    let at = await reader.read(tip!);
    for (const act of open) {
      if (isOnTop && held.includes(act)) continue;
      // One that did not go is tried again only on something new.
      if (isOnTop && act.problem !== null && act.id !== must) continue;
      // oxlint-disable no-await-in-loop
      try {
        const done = await this.#writer!.write(act, at);
        this.#store.acts.written(act.id, theirs, done);
        if (done.commit) at = await reader.read(done.commit);
        // The bot did the same meanwhile, so there is nothing to send.
        else this.#store.acts.landed([act.id]);
      } catch (error) {
        if (!(error instanceof Unwritable)) throw error;
        if (act.id === must) refused = error;
        // That a chat is about a task, the Desk knows by itself as well, and the bot is asked to write it.
        else if ("thread" in act.sets) this.#store.acts.drop(act.id);
        else {
          this.#store.acts.stuck(act.id, error.message);
          this.#log.warn({ act: act.id }, "an act of the person's could not be written");
        }
      }
      // oxlint-enable no-await-in-loop
    }
    this.#take(at);
    if (refused) throw refused;
  }

  /** Marks the acts that the remote has, and returns the others. */
  async #withoutLanded(open: OpenAct[], theirs: string): Promise<OpenAct[]> {
    const clone = this.clone!;
    const landed: string[] = [];
    for (const { id, commit, base } of open) {
      if (base === theirs || (!commit && !base)) continue;
      // By its own mark and not by its commit alone, because the bot's sync may have written it anew.
      // oxlint-disable-next-line no-await-in-loop
      const found = await clone.git.ask(
        "log",
        "--max-count=1",
        "--format=%H",
        "--fixed-strings",
        `--grep=Desk-Act: ${id}`,
        theirs,
      );
      if (found?.trim()) landed.push(id);
    }
    // What was pushed a moment ago is on top of the base it was written on.
    for (const { id, commit } of open) {
      // oxlint-disable-next-line no-await-in-loop
      if (commit && !landed.includes(id) && (await clone.isAncestor(commit, theirs)))
        landed.push(id);
    }
    this.#store.acts.landed(landed);
    return open.filter(({ id }) => !landed.includes(id));
  }

  async #countPads(): Promise<void> {
    const clone = this.clone!;
    const branch = this.#pads?.branch;
    const ours = branch ? await clone.ours(branch) : null;
    const theirs = branch ? await clone.theirs(branch) : null;
    if (!ours || ours === theirs) this.#padsWaiting = 0;
    else {
      const range = theirs ? [`${theirs}..${ours}`] : [ours];
      this.#padsWaiting = Number(await clone.git.do("rev-list", "--count", ...range));
    }
  }

  #take(at: Snapshot): void {
    if (!this.#snapshot) this.#store.noteRecords();
    this.#snapshot = at;
    const tasks = at.sheets.get("task");
    this.#store.takeTasks(
      tasks
        ? {
            sheet: tasks.mapped.sheet,
            at: this.#pulledAt ?? new Date(0).toISOString(),
            heard: this.#heard,
            records: tasks.records,
            hasThread: tasks.mapped.fields.has("thread"),
          }
        : null,
    );
  }

  /** The bot's cycle has ended, so it pushed, or is about to. */
  cycleEnded(): void {
    if (!this.clone || this.#isClosed) return;
    const look = () => {
      void this.sync().then(() => {
        if (this.#problem || !this.#snapshot || this.#isClosed) return;
        this.#heard = this.#pulledAt ?? "";
        this.#take(this.#snapshot);
      });
    };
    look();
    for (const wait of AFTER_CYCLE_MS) {
      const timer = setTimeout(() => {
        this.#timers.delete(timer);
        look();
      }, wait);
      this.#timers.add(timer);
    }
  }

  /** A pad was saved, in the clone's turn. It is pushed soon, and nobody waits for that. */
  async padSaved(): Promise<void> {
    await this.#countPads();
    void this.sync();
  }

  // --------------------------------------------------------------------------- acting

  /** Looks at the remote before an act is written, for a moment. Without an answer it is written all the same. */
  async #look(): Promise<void> {
    if (this.#problem) return;
    // What goes wrong, the round after the act says.
    await Promise.race([this.#fetch().catch(() => {}), Bun.sleep(FIRST_LOOK_MS)]);
  }

  /** Writes an act that is in the store. Throws why when the record does not take it. */
  async #write(id: string): Promise<void> {
    try {
      await this.clone!.inTurn(() => this.#settle(id));
    } catch (error) {
      if (!(error instanceof Unwritable)) throw error;
      throw new StoreError("not_written", `${error.message} Nothing was changed.`);
    } finally {
      void this.sync();
    }
  }

  /** The person marks a task as done: one commit, with them as its author. */
  async done(
    person: { id: string; author: Author },
    record: RecordName,
    note?: string,
  ): Promise<RecordDone> {
    await this.#look();
    await this.clone!.inTurn(() => this.#settle());
    const act = actDone(person.author, person.id, record, {
      state: DONE,
      ...(note === undefined ? {} : { done_note: note }),
      done_on: this.#today(),
    });
    const { done, act: mine } = this.#store.writeDone(record, person.id, note, act);
    // Another device was first, and what was written here is not lost.
    if (!mine) {
      return note !== undefined && note !== done.note ? this.note(person, done.id, note) : done;
    }
    try {
      await this.#write(mine);
    } catch (error) {
      this.#store.dropDone(done.id, mine);
      throw error;
    }
    return done;
  }

  /** The person's words on a task they marked as done before. */
  async note(
    person: { id: string; author: Author },
    done: string,
    note: string,
  ): Promise<RecordDone> {
    const record = this.#store.writtenBy(done);
    if (!record) throw new StoreError("not_found", "This was not marked as done here.");
    const act = {
      ...actDone(person.author, person.id, record, { done_note: note }),
      did: "note on a Done",
    };
    const { done: noted, act: mine } = this.#store.noteDone(done, note, act);
    if (!mine) return noted;
    await this.#look();
    try {
      await this.#write(mine);
    } catch (error) {
      this.#store.dropNote(done, mine);
      throw error;
    }
    return noted;
  }

  /** Writes what the store made an act of by itself, such as the chat of a task. */
  async writeOpen(): Promise<void> {
    if (!this.clone) return;
    try {
      await this.clone.inTurn(() => this.#settle());
    } catch (error) {
      this.#log.error(error, "what the person did was not written yet");
    }
    void this.sync();
  }

  // --------------------------------------------------------------------------- saying

  state(): RecordsState {
    const at = this.#snapshot;
    return {
      on: this.clone !== null && at !== null,
      why: !this.clone
        ? NOT_SET
        : at
          ? null
          : (this.#problem?.message ?? "The bot's repository was not read yet."),
      branch: this.clone?.branch ?? null,
      pulled_at: this.#pulledAt,
      pushed_at: this.#pushedAt,
      waiting: this.clone ? this.#store.acts.open().length + this.#padsWaiting : 0,
      problem: this.#problem?.message ?? null,
      contracts: (at?.checks ?? []).map(({ contract, sheet, state, says }) => ({
        contract,
        sheet,
        state,
        says,
        unfit: (state === "fits" && at?.sheets.get(contract)?.unfit) || 0,
      })),
    };
  }

  /** What the list of tasks has to say of itself, beside its rows. */
  say(sheets: RecordSheet[]): RecordSheet[] {
    const check = this.#snapshot?.checks.find(({ contract }) => contract === "task");
    if (!this.clone || !check) return sheets;
    const open = this.#store.acts.open();
    const stuck = open.find(({ problem }) => problem !== null);
    const some = open.length === 1 ? "1 change" : `${open.length} changes`;
    const says = stuck
      ? `What you did with “${stuck.title}” could not be written: ${stuck.problem}`
      : this.#problem && open.length
        ? `${some} of yours ${open.length === 1 ? "is" : "are"} not saved with ${this.#botName} yet. ${this.#problem.message} It is tried again by itself.`
        : check.state === "fits"
          ? null
          : `Tasks are not set up. ${check.says}`;
    const name = check.sheet ?? "tasks";
    const mine = sheets.find(({ sheet }) => sheet === name);
    if (!says || (check.state === "not_mapped" && sheets.length)) return sheets;
    if (mine) return sheets.map((one) => (one === mine ? { ...one, says } : one));
    const told_at = check.state === "fits" ? this.#pulledAt : null;
    return [...sheets, { sheet: name, told_at, records: [], says }];
  }
}
