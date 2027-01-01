import type { FastifyBaseLogger } from "fastify";
import type {
  ApprovalAction,
  ApprovalRequest,
  ApprovalUse,
  ApprovalsState,
  Decision,
  StandingApproval,
} from "./api.ts";
import {
  type ApprovalRecord,
  type RecordedAction,
  type RequestRecord,
  type StandingRecord,
  canonical,
  standingFrom,
} from "./approval-records.ts";
import type { Principal } from "./auth.ts";
import type { Config } from "./config.ts";
import { newId } from "./ids.ts";
import type { Probes } from "./separation.ts";
import { problemsHere } from "./separation.ts";
import { StoreError } from "./store/errors.ts";
import type { Clock, Store } from "./store/store.ts";
import { type Author, StructureStore } from "./structure.ts";

/*
 * Approvals: the person's answers, the records of them, and the check the bot makes before it acts.
 * A record is written here and nowhere else. It is written to the repository first and to the
 * server's own log second, so whatever goes wrong in between makes the check say no.
 */

type Person = Extract<Principal, { kind: "person" }>;

/** What the person decided on one action of a card. */
export interface ActionDecision {
  action: string;
  decision: Decision;
  /** Makes it a standing approval. `any_target` lifts the limit to this action's target. */
  always?: { any_target?: boolean; ends?: string } | undefined;
}

/** By request and action, or by kind and target. */
export type Question = { fingerprint?: string | undefined } & (
  | { request: string; action: string; kind?: never; target?: never }
  | { kind: string; target: string; request?: never; action?: never }
);

export type Verdict =
  | {
      ok: true;
      approval: string;
      standing: boolean;
      /** For a single-use approval: the action it covers. */
      action?: string;
      kind: string;
      target: string;
    }
  | { ok: false; code: string; reason: string };

const no = (code: string, reason: string): Verdict => ({ ok: false, code, reason });

const RECHECK_MS = 10 * 60_000;
const RETRY_MS = 30_000;

/** The person as the author of a commit. */
function authorOf({ id, name }: Person): Author {
  const clean = name.replaceAll(/[<>\p{Cc}]/gu, "").trim();
  return { name: clean || id, email: id.includes("@") ? id : `${id}@desk.invalid` };
}

interface Options {
  config: Config;
  store: Store;
  log: FastifyBaseLogger;
  probes: Probes;
  now?: Clock | undefined;
}

export class Approvals {
  readonly #config: Config;
  readonly #store: Store;
  readonly #log: FastifyBaseLogger;
  readonly #probes: Probes;
  readonly #now: Clock;
  #structure: StructureStore | null = null;
  #reasons = ["The Desk has not finished checking that only you can answer."];
  /** One change after another, so an approval is never spent twice. */
  #queue: Promise<unknown> = Promise.resolve();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #checking: Promise<void> | null = null;
  /** What is wrong on the host itself. */
  #here: string[] | null = null;
  #stopPushing: (() => Promise<void>) | undefined;
  #closed = false;

  constructor({ config, store, log, probes, now }: Options) {
    this.#config = config;
    this.#store = store;
    this.#log = log;
    this.#probes = probes;
    this.#now = now ?? (() => new Date());
  }

  // ------------------------------------------------------------------ on or off

  state(): ApprovalsState {
    const { botUser, socket, repo } = this.#config.approvals;
    return {
      on: this.#reasons.length === 0,
      wanted: Boolean(botUser || socket || repo),
      reasons: this.#reasons,
    };
  }

  /**
   * Looks whether the bot is kept apart, and turns approvals on or off. Needs the server to be
   * listening, because it also asks the proxy. Looks again from time to time: who the network takes
   * this host for can change while the server runs.
   */
  checkSeparation(): Promise<void> {
    this.#checking ??= this.#look().finally(() => {
      this.#checking = null;
    });
    return this.#checking;
  }

  async #look(): Promise<void> {
    clearTimeout(this.#timer);
    // Once: it reads every file of the program, and what it finds is put right at a start.
    this.#here ??= this.#attempt(() => problemsHere(this.#config));
    const here = this.#here;
    let reasons = here;
    if (here.length === 0) {
      reasons = await this.#probes.problems(this.#config);
      if (reasons.length === 0 && !this.#closed) reasons = await this.#open();
    }
    if (this.#closed) return;
    this.#settle(reasons);
    if (here.length === 0) {
      this.#timer = setTimeout(
        () => void this.checkSeparation(),
        reasons.length ? RETRY_MS : RECHECK_MS,
      );
    }
  }

  #attempt(work: () => string[]): string[] {
    try {
      return work();
    } catch (error) {
      return [`The check that only you can answer failed: ${(error as Error).message}`];
    }
  }

  #settle(reasons: string[]): void {
    if (canonical(reasons) === canonical(this.#reasons)) return;
    this.#reasons = reasons;
    if (reasons.length) this.#log.warn({ reasons }, "approvals are OFF");
    else this.#log.info("approvals are on");
    try {
      this.#store.approvalsChanged();
    } catch (error) {
      this.#log.error(error, "open pages were not told about approvals");
    }
  }

  async #open(): Promise<string[]> {
    if (this.#structure) return [];
    const { repo, remote } = this.#config.approvals;
    try {
      const structure = await StructureStore.open(repo ?? "");
      if (remote) {
        this.#stopPushing = await structure.pushTo(remote, (error) =>
          this.#log.error(error, "the approval records were not pushed"),
        );
      }
      this.#structure = structure;
      return [];
    } catch (error) {
      return [`The repository for the records cannot be used: ${(error as Error).message}`];
    }
  }

  async close(): Promise<void> {
    this.#closed = true;
    clearTimeout(this.#timer);
    await this.#checking;
    await this.#queue.catch(() => {});
    await this.#stopPushing?.();
  }

  /** The store, when approvals are on. Otherwise a refusal with the reasons. */
  #on(): StructureStore {
    if (this.#reasons.length === 0 && this.#structure) return this.#structure;
    throw new StoreError("approvals_off", `Approvals are off. ${this.#reasons.join(" ")}`);
  }

  /** Refuses when approvals are off, for a request that should not even be shown. */
  requireOn(): void {
    this.#on();
  }

  #inTurn<T>(work: () => Promise<T>): Promise<T> {
    const turn = this.#queue.then(work, work);
    this.#queue = turn.catch(() => {});
    return turn;
  }

  #past(time: string | undefined): boolean {
    return time !== undefined && Date.parse(time) <= this.#now().getTime();
  }

  // ------------------------------------------------------------------ the person

  /** Writes the person's answer to a card: one record, in one commit authored as the person. */
  answer(
    person: Person,
    id: string,
    input: { decisions: ActionDecision[]; words?: string | undefined },
  ): Promise<ApprovalRequest> {
    return this.#inTurn(async () => {
      const structure = this.#on();
      const request = this.#store.approvalRequest(id);
      if (request.answer) {
        throw new StoreError("already_answered", "You have already answered this.");
      }
      if (this.#past(request.ends)) {
        throw new StoreError("ended", "The time to answer this has passed. Nothing was approved.");
      }
      const at = this.#now().toISOString();
      const made = this.#decide(person.id, request, input.decisions, at);
      const words = input.words?.trim();
      const record: RequestRecord = {
        id,
        type: "request",
        thread: request.thread,
        message: request.message,
        why: request.why,
        ...(request.waits ? { waits: request.waits } : {}),
        ...(request.ends ? { ends: request.ends } : {}),
        asked_at: request.asked_at,
        decided_at: at,
        decided_by: person.id,
        ...(words ? { words } : {}),
        actions: made.actions,
      };
      const yes = made.actions.filter((action) => action.decision === "approved").length;
      const records: ApprovalRecord[] = [record, ...made.standing];
      await structure.write(
        authorOf(person),
        `feat(approvals): approve ${yes} of ${made.actions.length} actions\n\nRequest: ${id}`,
        records,
      );
      this.#store.logApprovals("decided", records);
      return this.#store.approvalRequest(id);
    });
  }

  /** Each action with its decision, and the standing approvals that come of it. */
  #decide(
    by: string,
    { id: request, thread, message, actions }: ApprovalRequest,
    decisions: ActionDecision[],
    at: string,
  ): { actions: RecordedAction[]; standing: StandingRecord[] } {
    const given = new Map(decisions.map((decision) => [decision.action, decision]));
    if (given.size !== decisions.length || given.size !== actions.length) {
      throw new StoreError("invalid", "Answer each action on the card once.");
    }
    const standing: StandingRecord[] = [];
    const recorded = actions.map(({ show: _, ...action }: ApprovalAction): RecordedAction => {
      const answer = given.get(action.id);
      if (!answer) throw new StoreError("invalid", "Answer each action on the card once.");
      const { decision, always } = answer;
      if (!always || decision === "declined") return { ...action, decision };
      if (this.#past(always.ends)) {
        throw new StoreError("invalid", "A standing approval must end in the future.");
      }
      const record: StandingRecord = {
        id: newId(),
        type: "standing",
        kind: action.kind,
        ...(always.any_target ? {} : { targets: [action.target] }),
        ...(always.ends ? { ends: new Date(always.ends).toISOString() } : {}),
        decided_at: at,
        decided_by: by,
        thread,
        message,
        request,
        action: action.id,
        uses: [],
      };
      standing.push(record);
      return { ...action, decision, standing: record.id };
    });
    return { actions: recorded, standing };
  }

  endStanding(person: Person, id: string): Promise<StandingApproval> {
    return this.#inTurn(async () => {
      const structure = this.#on();
      const record = this.#store.approvalRecord(id);
      if (record?.type !== "standing") {
        throw new StoreError("not_found", "There is no such standing approval.");
      }
      if (record.ended_at) return standingFrom(record, true);
      const ended = { ...record, ended_at: this.#now().toISOString(), ended_by: person.id };
      await structure.write(
        authorOf(person),
        `feat(approvals): end the standing approval for ${record.kind}\n\nApproval: ${id}`,
        [ended],
      );
      this.#store.logApprovals("ended", [ended]);
      return standingFrom(ended, true);
    });
  }

  /** Every standing approval ever given, the latest first. */
  async standing(): Promise<StandingApproval[]> {
    const records = this.#store
      .approvalRecords()
      .filter((record) => record.type === "standing")
      .toReversed();
    return Promise.all(
      records.map(async (record) =>
        // While the repository is not open nothing counts anyway, and the page says why.
        standingFrom(record, !this.#structure || (await this.#agrees(record))),
      ),
    );
  }

  // --------------------------------------------------------------------- the bot

  /** Whether the repository holds the very record the server last wrote. */
  async #agrees(record: ApprovalRecord): Promise<boolean> {
    try {
      const there = await this.#structure?.read(record.id);
      return there !== undefined && canonical(there) === canonical(record);
    } catch (error) {
      this.#log.error(error, "an approval record could not be read");
      return false;
    }
  }

  /** Whether an approval stands. Changes nothing. */
  check(question: Question): Promise<Verdict> {
    // In turn, so a check never falls between the two halves of a write.
    return this.#inTurn(async () => {
      try {
        this.#on();
      } catch (error) {
        return no("off", (error as Error).message);
      }
      return question.request === undefined ? this.#byKind(question) : this.#byAction(question);
    });
  }

  async #byAction({
    request: id,
    action: number,
    fingerprint,
  }: Extract<Question, { request: string }>): Promise<Verdict> {
    let request: ApprovalRequest;
    try {
      request = this.#store.approvalRequest(id);
    } catch {
      return no("unknown", "There is no such request.");
    }
    const asked = request.actions.find((action) => action.id === number);
    if (!asked) return no("not_on_card", "That action was not on the card, so it is not approved.");
    const record = this.#store.approvalRecord(id);
    if (record?.type !== "request") {
      return this.#past(request.ends)
        ? no("expired", "The request ended without an answer.")
        : no("unanswered", "The person has not answered yet.");
    }
    const action = record.actions.find((one) => one.id === number);
    if (!action) return no("not_on_card", "That action is not in the record.");
    const standing = action.standing ? this.#store.approvalRecord(action.standing) : null;
    return standing?.type === "standing"
      ? this.#covers(standing, action.target, action.fingerprint, fingerprint)
      : this.#single(record, action, fingerprint);
  }

  async #byKind({
    kind,
    target,
    fingerprint,
  }: Extract<Question, { kind: string }>): Promise<Verdict> {
    const records = this.#store.approvalRecords();
    /** The latest refusal says the most about why. */
    let refusal = no("none", `No approval covers ${kind} on ${target}.`);
    for (const record of records) {
      if (record.type !== "request") continue;
      for (const action of record.actions) {
        if (action.kind !== kind || action.target !== target || action.standing) continue;
        const verdict = await this.#single(record, action, fingerprint);
        if (verdict.ok) return verdict;
        refusal = verdict;
      }
    }
    for (const record of records) {
      if (record.type !== "standing" || record.kind !== kind) continue;
      const verdict = await this.#covers(record, target, undefined, fingerprint);
      if (verdict.ok) return verdict;
      refusal = verdict;
    }
    return refusal;
  }

  async #single(
    record: RequestRecord,
    action: RecordedAction,
    fingerprint: string | undefined,
  ): Promise<Verdict> {
    if (action.decision === "declined") return no("declined", "The person said no to this.");
    if (action.used) {
      return no("spent", `This approval was used at ${action.used.at}. Ask again to do it again.`);
    }
    if (this.#past(record.ends)) return no("expired", `This approval ended at ${record.ends}.`);
    const changed = mismatch(action.fingerprint, fingerprint);
    if (changed) return changed;
    if (!(await this.#agrees(record))) return tampered;
    const { kind, target, id } = action;
    return { ok: true, approval: record.id, standing: false, action: id, kind, target };
  }

  async #covers(
    record: StandingRecord,
    target: string,
    wanted: string | undefined,
    fingerprint: string | undefined,
  ): Promise<Verdict> {
    if (record.ended_at) return no("ended", "The person ended this standing approval.");
    if (this.#past(record.ends)) {
      return no("expired", `This standing approval ended at ${record.ends}.`);
    }
    if (record.targets && !record.targets.includes(target)) {
      return no(
        "other_target",
        `The standing approval for ${record.kind} does not cover ${target}.`,
      );
    }
    // Asked about one action of a card: it is that exact thing or it is another.
    const changed = mismatch(wanted, fingerprint);
    if (changed) return changed;
    if (!(await this.#agrees(record))) return tampered;
    return { ok: true, approval: record.id, standing: true, kind: record.kind, target };
  }

  /**
   * What was done with an approval. It closes a single-use one, and is added to a standing one. It
   * is taken after the approval's end too, because it says what happened and allows nothing.
   */
  used(report: {
    approval: string;
    action?: string | undefined;
    target?: string | undefined;
    fingerprint?: string | undefined;
    ok: boolean;
    outcome: string;
  }): Promise<{ approval: string; standing: boolean; uses: number }> {
    return this.#inTurn(async () => {
      // Also while approvals are off for now: what was done is to be known all the same.
      const structure = this.#structure ?? this.#on();
      const record = this.#store.approvalRecord(report.approval);
      if (!record) throw new StoreError("not_found", "There is no such approval.");
      if (!(await this.#agrees(record))) {
        throw new StoreError("record_changed", tampered.reason);
      }
      const next =
        record.type === "standing"
          ? this.#useStanding(record, report)
          : this.#spend(record, report);
      await structure.write(
        { name: this.#config.botName, email: "bot@desk.invalid" },
        `chore(approvals): report a use\n\nApproval: ${record.id}`,
        [next],
      );
      this.#store.logApprovals("used", [next]);
      return {
        approval: record.id,
        standing: next.type === "standing",
        uses: next.type === "standing" ? next.uses.length : 1,
      };
    });
  }

  #use(
    target: string,
    {
      ok,
      outcome,
      fingerprint,
    }: { ok: boolean; outcome: string; fingerprint?: string | undefined },
  ): ApprovalUse {
    const at = this.#now().toISOString();
    return { at, ok, outcome: outcome.trim(), target, ...(fingerprint ? { fingerprint } : {}) };
  }

  #spend(record: RequestRecord, report: Parameters<Approvals["used"]>[0]): RequestRecord {
    const action = record.actions.find((one) => one.id === report.action);
    if (!action) throw new StoreError("invalid", "Name the action of this request that was done.");
    if (action.standing) {
      throw new StoreError("invalid", `Report this to its standing approval, ${action.standing}.`);
    }
    if (action.decision !== "approved") {
      throw new StoreError("not_approved", "The person said no to this action.");
    }
    if (action.used) throw new StoreError("spent", "This approval was already used.");
    const used = this.#use(action.target, report);
    return {
      ...record,
      actions: record.actions.map((one) => (one === action ? { ...one, used } : one)),
    };
  }

  #useStanding(record: StandingRecord, report: Parameters<Approvals["used"]>[0]): StandingRecord {
    const { target } = report;
    if (!target) throw new StoreError("invalid", "Name the target this was done to.");
    if (record.targets && !record.targets.includes(target)) {
      throw new StoreError("not_approved", `This standing approval does not cover ${target}.`);
    }
    return { ...record, uses: [...record.uses, this.#use(target, report)] };
  }
}

const tampered = {
  ok: false,
  code: "record_changed",
  reason: "The record in the repository is not the one the Desk wrote, so it does not count.",
} as const;

/** Why what is about to be done is not what was approved, when it is not. */
function mismatch(approved: string | undefined, given: string | undefined): Verdict | null {
  if (!approved || approved === given) return null;
  return given
    ? no("changed", "What is to be done has changed since it was approved. Ask again.")
    : no("fingerprint_needed", "This approval is for one exact thing. Give its fingerprint.");
}
