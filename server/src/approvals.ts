import { existsSync } from "node:fs";
import type { FastifyBaseLogger } from "fastify";
import {
  APPROVAL_MODES,
  type ApprovalAction,
  type ApprovalRequest,
  type ApprovalsMode,
  type ApprovalsState,
  type Decision,
  type StandingApproval,
} from "./api.ts";
import {
  type AnyRecord,
  type RecordedAction,
  type RequestRecord,
  type StandingRecord,
  type UseRecord,
  type WithdrawalRecord,
  canonical,
  modeOf,
  standingFrom,
} from "./approval-records.ts";
import type { Principal } from "./auth.ts";
import type { Config } from "./config.ts";
import { newId } from "./ids.ts";
import type { Probes } from "./separation.ts";
import { DEV_MODE, findUser, problemsHere, remembered } from "./separation.ts";
import { StoreError } from "./store/errors.ts";
import type { Clock, Store } from "./store/store.ts";
import { type Author, StructureStore, makeRepository } from "./structure.ts";
import { timeFrom } from "./time.ts";

/*
 * Approvals: the person's answers, the records of them, and the claim the bot makes before it acts.
 * A record is written here and nowhere else. It is written to the repository first and to the
 * server's own log second, so whatever goes wrong in between makes the claim say no.
 */

type Person = Extract<Principal, { kind: "person" }>;

/** What the person decided on one action of a card. */
export interface ActionDecision {
  action: string;
  decision: Decision;
  /** Makes it a standing approval. `any_target` lifts the limit to this action's target. */
  always?: { any_target?: boolean; ends?: string } | undefined;
}

/** What is about to be done, and the weakest mode that whoever asks will take a yes from. */
interface Terms {
  fingerprint?: string | undefined;
  require_mode?: ApprovalsMode | undefined;
}

/** By request and action, or by kind and target. */
export type Question = Terms &
  (
    | { request: string; action: string; kind?: never; target?: never }
    | { kind: string; target: string; request?: never; action?: never }
  );

interface Yes {
  ok: true;
  approval: string;
  standing: boolean;
  /** For a single-use approval: the action it covers. */
  action?: string;
  kind: string;
  target: string;
  /** Plain when the person's answer or this Desk is. */
  mode: ApprovalsMode;
}
interface No {
  ok: false;
  code: string;
  reason: string;
}
type Verdict = Yes | No;
/** A no says what this Desk is set to. */
type Told = No & { mode: ApprovalsState["mode"] };
/** What a check says. It took nothing, so the next one may say the same. */
export type Checked = Yes | Told;
/** What a claim says. A yes is given once for a single-use approval. */
export type Claimed = (Yes & { claim: string }) | Told;

const no = (code: string, reason: string): No => ({ ok: false, code, reason });

const NOT_CHOSEN =
  "Nobody has turned them on for this Desk. The skill’s SKILL.md says how, under “Turn approvals on”.";

const RECHECK_MS = 10 * 60_000;
const RETRY_MS = 30_000;
/** How long the bot's user and groups are believed, so that many questions are one look. */
const USER_MS = 2000;
/** The longest a request can stand. An end far away would make a yes one that never ends. */
export const MAX_REQUEST_DAYS = 30;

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
  #reasons = ["The Desk has not finished checking whether they can be on."];
  /** One change after another, so an approval is never taken twice. */
  #queue: Promise<unknown> = Promise.resolve();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #checking: Promise<void> | null = null;
  #stopPushing: (() => Promise<void>) | undefined;
  #closed = false;
  /**
   * Claims that got only as far as the repository. None was told yes, so none took anything. After a
   * start they are not known any more, and then the repository's word is taken.
   */
  readonly #unanswered = new Set<string>();
  readonly #findUser = remembered(findUser, USER_MS);

  constructor({ config, store, log, probes, now }: Options) {
    this.#config = config;
    this.#store = store;
    this.#log = log;
    this.#probes = probes;
    this.#now = now ?? (() => new Date());
  }

  // ------------------------------------------------------------------ on or off

  state(): ApprovalsState {
    const { mode } = this.#config.approvals;
    const on = this.#reasons.length === 0;
    return {
      on,
      mode,
      means: on && mode !== "off" ? APPROVAL_MODES[mode].means : null,
      wanted: mode !== "off",
      reasons: this.#reasons,
    };
  }

  /** The mode in force, for a record that is written now. Nothing is written while it is off. */
  get #mode(): ApprovalsMode {
    return this.#config.approvals.mode === "separate" ? "separate" : "plain";
  }

  /**
   * Looks whether approvals can be on, and turns them on or off. Set to `separate`, that is whether
   * the bot is kept apart. Needs the server to be listening then, because it also asks the proxy.
   * Looks again from time to time: who the network takes this host for can change while the server
   * runs.
   */
  checkSeparation(): Promise<void> {
    this.#checking ??= this.#look().finally(() => {
      this.#checking = null;
    });
    return this.#checking;
  }

  async #look(): Promise<void> {
    clearTimeout(this.#timer);
    let reasons = this.#here(false);
    if (reasons.length === 0) {
      // In plain mode nothing is claimed about who can answer, so nothing is asked.
      if (this.#mode === "separate") reasons = await this.#probes.problems(this.#config);
      if (reasons.length === 0 && !this.#closed) reasons = await this.#open();
    }
    if (this.#closed) return;
    this.#settle(reasons);
    this.#lookAgain();
  }

  /** Later, by itself. Where nobody wants approvals there is nothing to look at again. */
  #lookAgain(): void {
    clearTimeout(this.#timer);
    if (this.#closed || !this.state().wanted) return;
    const wait = this.#reasons.length ? RETRY_MS : RECHECK_MS;
    this.#timer = setTimeout(() => void this.checkSeparation(), wait);
  }

  /** What is wrong on the host itself. */
  #here(quick: boolean): string[] {
    const { mode, repo, makesRepo } = this.#config.approvals;
    if (mode === "off") return [NOT_CHOSEN];
    if (mode === "plain") {
      if (this.#config.auth.kind === "dev") return [DEV_MODE];
      // The server's own is made when it is first opened, and never again while it runs.
      const isToBeMade = makesRepo && !this.#structure;
      return isToBeMade || existsSync(repo ?? "") ? [] : [`There is no repository at ${repo}.`];
    }
    try {
      return problemsHere(this.#config, { quick, find: quick ? this.#findUser : findUser });
    } catch (error) {
      return [`The check that only you can answer failed: ${(error as Error).message}`];
    }
  }

  #settle(reasons: string[]): void {
    if (canonical(reasons) === canonical(this.#reasons)) return;
    this.#reasons = reasons;
    if (reasons.length) this.#log.warn({ reasons }, "approvals are OFF");
    else this.#log.info({ mode: this.#mode }, "approvals are on");
    try {
      this.#store.approvalsChanged();
    } catch (error) {
      this.#log.error(error, "open pages were not told about approvals");
    }
  }

  async #open(): Promise<string[]> {
    if (this.#structure) return [];
    const { repo, remote, makesRepo } = this.#config.approvals;
    try {
      if (repo && makesRepo) makeRepository(repo);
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

  /**
   * The store, when approvals are on. Otherwise a refusal with the reasons. It looks at the host each
   * time, since a user can be put in a group, or a directory opened, while the server runs.
   */
  #on(): StructureStore {
    if (this.#reasons.length === 0) {
      const here = this.#here(true);
      if (here.length) {
        this.#settle(here);
        this.#lookAgain();
      }
    }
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

  /** When a request ends. One that does not say gets the deployment's own length of time. */
  endOf(given: string | undefined): string {
    const now = this.#now().getTime();
    const last = now + MAX_REQUEST_DAYS * 86_400_000;
    if (!given) {
      const own = now + this.#config.approvals.hours * 3_600_000;
      return new Date(Math.min(own, last)).toISOString();
    }
    const ends = timeFrom(given);
    if (this.#past(ends)) throw new StoreError("invalid", "The end time has passed already.");
    if (Date.parse(ends) > last) {
      throw new StoreError(
        "invalid",
        `The end time is too far away. A request can stand for ${MAX_REQUEST_DAYS} days at most.`,
      );
    }
    return ends;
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
        ends: request.ends,
        asked_at: request.asked_at,
        decided_at: at,
        decided_by: person.id,
        mode: this.#mode,
        ...(words ? { words } : {}),
        actions: made.actions,
      };
      const yes = made.actions.filter((action) => action.decision === "approved").length;
      const records = [record, ...made.standing, ...this.#takenBack(record)];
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
      const ends = always.ends ? timeFrom(always.ends) : undefined;
      if (this.#past(ends)) {
        throw new StoreError("invalid", "A standing approval must end in the future.");
      }
      const record: StandingRecord = {
        id: newId(),
        type: "standing",
        kind: action.kind,
        ...(always.any_target ? {} : { targets: [action.target] }),
        ...(ends ? { ends } : {}),
        decided_at: at,
        decided_by: by,
        mode: this.#mode,
        thread,
        message,
        request,
        action: action.id,
      };
      standing.push(record);
      return { ...action, decision, standing: record.id };
    });
    return { actions: recorded, standing };
  }

  /**
   * The earlier single-use approvals that an answer takes back: a no to something holds for every
   * yes to the same kind and target that was given before and not used.
   */
  #takenBack({ id, actions, decided_at, decided_by }: RequestRecord): WithdrawalRecord[] {
    const refused = actions.filter(({ decision }) => decision === "declined");
    if (refused.length === 0) return [];
    return this.#store.approvalRecords().flatMap((record) => {
      if (record.type !== "request" || record.id === id) return [];
      const over = [...this.#store.approvalUses(record.id), ...this.#store.withdrawals(record.id)];
      return record.actions
        .filter(
          (action) =>
            action.decision === "approved" &&
            !action.standing &&
            !over.some((later) => later.action === action.id) &&
            refused.some(({ kind, target }) => kind === action.kind && target === action.target),
        )
        .map((action): WithdrawalRecord => ({
          id: newId(),
          type: "withdrawal",
          approval: record.id,
          action: action.id,
          kind: action.kind,
          target: action.target,
          withdrawn_at: decided_at,
          withdrawn_by: decided_by,
          declined_on: id,
        }));
    });
  }

  /** Takes back the person's yes to one action, as long as the bot has not used it. */
  withdraw(person: Person, id: string, number: string): Promise<ApprovalRequest> {
    return this.#inTurn(async () => {
      const structure = this.#on();
      const request = this.#store.approvalRequest(id);
      const record = this.#store.approvalRecord(id);
      const action =
        record?.type === "request" ? record.actions.find((one) => one.id === number) : undefined;
      if (action?.decision !== "approved") {
        throw new StoreError(
          "not_approved",
          "You have not approved this, so nothing is withdrawn.",
        );
      }
      if (action.standing) {
        throw new StoreError("not_approved", "This is a standing approval. End it on its page.");
      }
      const answer = request.answer?.actions[number];
      if (answer?.withdrawn) return request;
      if (answer?.used || (await this.#inRepository(structure, id, number)).use) {
        throw new StoreError("spent", "This was used already, so it cannot be withdrawn.");
      }
      const withdrawal: WithdrawalRecord = {
        id: newId(),
        type: "withdrawal",
        approval: id,
        action: number,
        kind: action.kind,
        target: action.target,
        withdrawn_at: this.#now().toISOString(),
        withdrawn_by: person.id,
      };
      await structure.write(
        authorOf(person),
        `feat(approvals): withdraw the approval for ${action.kind}\n\nRequest: ${id}\nAction: ${number}`,
        [withdrawal],
      );
      this.#store.logApprovals("withdrawn", [withdrawal]);
      return this.#store.approvalRequest(id);
    });
  }

  endStanding(person: Person, id: string): Promise<StandingApproval> {
    return this.#inTurn(async () => {
      const structure = this.#on();
      const record = this.#store.approvalRecord(id);
      if (record?.type !== "standing") {
        throw new StoreError("not_found", "There is no such standing approval.");
      }
      const uses = this.#store.approvalUses(id);
      if (record.ended_at) return standingFrom(record, uses, true);
      const ended = { ...record, ended_at: this.#now().toISOString(), ended_by: person.id };
      await structure.write(
        authorOf(person),
        `feat(approvals): end the standing approval for ${record.kind}\n\nApproval: ${id}`,
        [ended],
      );
      this.#store.logApprovals("ended", [ended]);
      return standingFrom(ended, uses, true);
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
        standingFrom(
          record,
          this.#store.approvalUses(record.id),
          !this.#structure || (await this.#agrees(record)),
        ),
      ),
    );
  }

  // --------------------------------------------------------------------- the bot

  /** Whether the repository holds the very record the server last wrote. */
  async #agrees(record: AnyRecord): Promise<boolean> {
    try {
      const there = await this.#structure?.read(record);
      return there !== undefined && canonical(there) === canonical(record);
    } catch (error) {
      this.#log.error(error, "an approval record could not be read");
      return false;
    }
  }

  /** Whether an approval stands. Takes nothing, so it is not what to act on. */
  check(question: Question): Promise<Checked> {
    // In turn, so a check never falls between the two halves of a write.
    return this.#inTurn(async () => {
      const verdict = await this.#judge(question);
      return verdict.ok ? verdict : this.#told(verdict);
    });
  }

  /** A no as it is sent: it says which mode this Desk is in. */
  #told(refusal: No): Told {
    return { ...refusal, mode: this.#config.approvals.mode };
  }

  /** How far a yes can be relied on: no further than the answer it stands on, nor than this Desk. */
  #strength(record: RequestRecord | StandingRecord): ApprovalsMode {
    return this.#mode === "plain" ? "plain" : modeOf(record);
  }

  /**
   * Takes an approval for one action about to be done, and then says yes. In turn, so of two that
   * claim the same single-use approval only one is told yes.
   */
  claim(question: Question): Promise<Claimed> {
    return this.#inTurn(async () => {
      const verdict = await this.#judge(question);
      if (!verdict.ok) return this.#told(verdict);
      const { approval, action, kind, target } = verdict;
      const { fingerprint } = question;
      const use: UseRecord = {
        id: newId(),
        type: "use",
        approval,
        ...(action ? { action } : {}),
        kind,
        target,
        ...(fingerprint ? { fingerprint } : {}),
        claimed_at: this.#now().toISOString(),
        mode: this.#mode,
      };
      this.#unanswered.add(use.id);
      await this.#writeUse(this.#on(), "claimed", use);
      this.#unanswered.delete(use.id);
      return { ...verdict, claim: use.id };
    });
  }

  async #writeUse(
    structure: StructureStore,
    event: "claimed" | "used",
    use: UseRecord,
  ): Promise<void> {
    await structure.write(
      { name: this.#config.botName, email: "bot@desk.invalid" },
      `chore(approvals): ${event === "claimed" ? "take" : "report on"} an approval\n\nApproval: ${use.approval}\nClaim: ${use.id}`,
      [use],
    );
    this.#store.logApprovals(event, [use]);
  }

  async #judge(question: Question): Promise<Verdict> {
    try {
      this.#on();
    } catch (error) {
      return no("off", (error as Error).message);
    }
    const weak = tooWeak(question, this.#mode, "This Desk has approvals in plain mode");
    if (weak) return weak;
    return question.request === undefined ? this.#byKind(question) : this.#byAction(question);
  }

  async #byAction({
    request: id,
    action: number,
    ...terms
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
      ? this.#covers(standing, action.target, { byAction: true, wanted: action.fingerprint }, terms)
      : this.#single(record, action, terms);
  }

  async #byKind({ kind, target, ...terms }: Extract<Question, { kind: string }>): Promise<Verdict> {
    const records = this.#store.approvalRecords();
    /** The latest refusal says the most about why. */
    let refusal = no("none", `No approval covers ${kind} on ${target}.`);
    for (const record of records) {
      if (record.type !== "request") continue;
      for (const action of record.actions) {
        if (action.kind !== kind || action.target !== target || action.standing) continue;
        const verdict = await this.#single(record, action, terms);
        if (verdict.ok) return verdict;
        refusal = verdict;
      }
    }
    for (const record of records) {
      if (record.type !== "standing" || record.kind !== kind) continue;
      const verdict = await this.#covers(record, target, { byAction: false }, terms);
      if (verdict.ok) return verdict;
      refusal = verdict;
    }
    return refusal;
  }

  async #single(record: RequestRecord, action: RecordedAction, terms: Terms): Promise<Verdict> {
    if (action.decision === "declined") return no("declined", "The person said no to this.");
    const mine = (later: { action?: string }) => later.action === action.id;
    const over = goneBy(
      this.#store.approvalUses(record.id).find(mine),
      this.#store.withdrawals(record.id).find(mine),
    );
    if (over) return over;
    if (this.#past(record.ends)) return no("expired", `This approval ended at ${record.ends}.`);
    const changed = mismatch(action.fingerprint, terms.fingerprint);
    if (changed) return changed;
    const mode = this.#strength(record);
    const weak = tooWeak(terms, mode, GIVEN_IN_PLAIN);
    if (weak) return weak;
    if (!(await this.#agrees(record))) return tampered;
    const since = await this.#goneInRepository(record.id, action.id);
    if (since) return since;
    const { kind, target, id } = action;
    return { ok: true, approval: record.id, standing: false, action: id, kind, target, mode };
  }

  /**
   * Why the repository says an approval is over, though the server's own log does not: the log was
   * restored from a backup made before. What cannot be read is no yes either.
   */
  async #goneInRepository(approval: string, action: string): Promise<No | null> {
    try {
      const structure = this.#structure ?? this.#on();
      const { use, withdrawal } = await this.#inRepository(structure, approval, action);
      return goneBy(use, withdrawal);
    } catch (error) {
      this.#log.error(error, "what became of an approval could not be read");
      return no(
        "record_changed",
        "Whether this approval was used already cannot be read in the repository, so it does not count.",
      );
    }
  }

  async #inRepository(structure: StructureStore, approval: string, action: string) {
    const { uses, withdrawal } = await structure.after(approval, action);
    return { use: uses.find(({ id }) => !this.#unanswered.has(id)), withdrawal };
  }

  async #covers(
    record: StandingRecord,
    target: string,
    { byAction, wanted }: { byAction: boolean; wanted?: string | undefined },
    terms: Terms,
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
    // Asked about one action of a card: it is that exact thing or it is another. Asked by kind, any
    // version is covered, which is what the person was told when they gave it.
    const changed = byAction ? mismatch(wanted, terms.fingerprint) : null;
    if (changed) return changed;
    const mode = this.#strength(record);
    const weak = tooWeak(terms, mode, GIVEN_IN_PLAIN);
    if (weak) return weak;
    if (!(await this.#agrees(record))) return tampered;
    return { ok: true, approval: record.id, standing: true, kind: record.kind, target, mode };
  }

  /**
   * What came of a claim. It is taken after the approval's end too, and while approvals are off for
   * now, because it says what happened and allows nothing.
   */
  used(report: {
    claim: string;
    fingerprint?: string | undefined;
    ok: boolean;
    outcome: string;
  }): Promise<{ claim: string; approval: string; standing: boolean; uses: number }> {
    return this.#inTurn(async () => {
      const structure = this.#structure ?? this.#on();
      const use = this.#store.approvalRecord(report.claim);
      if (use?.type !== "use") {
        throw new StoreError("not_found", "There is no such claim. An approval is claimed first.");
      }
      if (use.done) throw new StoreError("already_reported", "This use was reported already.");
      if (report.fingerprint && report.fingerprint !== use.fingerprint) {
        throw new StoreError("changed", "This is not the exact thing that was claimed.");
      }
      if (!(await this.#agrees(use))) throw new StoreError("record_changed", tampered.reason);
      const { ok, outcome } = report;
      const done = { at: this.#now().toISOString(), ok, outcome: outcome.trim() };
      await this.#writeUse(structure, "used", { ...use, done });
      return {
        claim: use.id,
        approval: use.approval,
        standing: use.action === undefined,
        uses: this.#store.approvalUses(use.approval).length,
      };
    });
  }
}

const tampered = {
  ok: false,
  code: "record_changed",
  reason: "The record in the repository is not the one the Desk wrote, so it does not count.",
} as const;

const GIVEN_IN_PLAIN = "The person gave this approval while the Desk had approvals in plain mode";

/** Why a yes of this mode is not enough for whoever asks, when it is not. */
function tooWeak({ require_mode: wanted }: Terms, mode: ApprovalsMode, why: string): No | null {
  return wanted === "separate" && mode === "plain"
    ? no(
        "weaker_mode",
        `${why}, where the bot could have answered itself. Mode separate is required.`,
      )
    : null;
}

/** Why a single-use approval no longer stands, once it was used or taken back. */
function goneBy(use: UseRecord | undefined, withdrawal: WithdrawalRecord | undefined): No | null {
  if (use) {
    return no("spent", `This approval was taken at ${use.claimed_at}. Ask again to do it again.`);
  }
  if (!withdrawal) return null;
  const { withdrawn_at: at, declined_on: later } = withdrawal;
  return later
    ? no("declined", `The person said no to the same thing at ${at}, on request ${later}.`)
    : no("withdrawn", `The person withdrew this approval at ${at}.`);
}

/** Why what is about to be done is not what was approved, when it is not. */
function mismatch(approved: string | undefined, given: string | undefined): Verdict | null {
  if (approved === given) return null;
  if (!approved) {
    return no(
      "not_tied",
      "This approval is not tied to an exact version, so it cannot be told whether this is what was approved.",
    );
  }
  return given
    ? no("changed", "What is to be done has changed since it was approved. Ask again.")
    : no("fingerprint_needed", "This approval is for one exact thing. Give its fingerprint.");
}
