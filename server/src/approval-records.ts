import type {
  ActionAnswer,
  ApprovalAction,
  ApprovalRequest,
  ApprovalUse,
  ApprovalsMode,
  StandingApproval,
} from "./api.ts";

/*
 * The approval records as they stand in the structure store, one file each. What will be run or
 * sent stays out of them: the record has its fingerprint, and the card has the thing itself. Each use
 * is a record of its own, so an approval is not written again when it is used.
 */

/**
 * Which mode was in force when a record was written. One without it is from before there was a choice,
 * when approvals were on only where the server was set apart.
 */
interface InMode {
  mode?: ApprovalsMode;
}
export const modeOf = ({ mode }: InMode): ApprovalsMode => mode ?? "separate";

/** One action of a request, with the person's decision on it and what came of it. */
export type RecordedAction = Omit<ApprovalAction, "show"> & Omit<ActionAnswer, "used">;

/** The answer to one request. Single-use, action by action. */
export interface RequestRecord extends InMode {
  id: string;
  type: "request";
  thread: string;
  message: string;
  why: string;
  waits?: string;
  ends: string;
  asked_at: string;
  decided_at: string;
  decided_by: string;
  words?: string;
  actions: RecordedAction[];
}

/** "Always for this kind". */
export interface StandingRecord extends InMode {
  id: string;
  type: "standing";
  kind: string;
  /** Missing: any target. */
  targets?: string[];
  ends?: string;
  decided_at: string;
  decided_by: string;
  thread: string;
  message: string;
  request: string;
  action: string;
  ended_at?: string;
  ended_by?: string;
}

/** One use of either. It is written when the bot claims it, and again when it reports on it. */
export interface UseRecord extends InMode {
  id: string;
  type: "use";
  /** The request or the standing approval it used. */
  approval: string;
  /** Of a request: which action. */
  action?: string;
  kind: string;
  target: string;
  fingerprint?: string;
  claimed_at: string;
  done?: { at: string; ok: boolean; outcome: string };
}

/**
 * A single-use approval that was taken back before it was used. The record of the answer stays as it
 * was written.
 */
export interface WithdrawalRecord {
  id: string;
  type: "withdrawal";
  /** The request, and which action of it. */
  approval: string;
  action: string;
  kind: string;
  target: string;
  withdrawn_at: string;
  withdrawn_by: string;
  /** The later request on which the person said no to the same thing. Missing: they withdrew it. */
  declined_on?: string;
}

/** What the person decided. */
export type ApprovalRecord = RequestRecord | StandingRecord;
/** What became of a decision afterwards. Each names the approval it is about. */
export type LaterRecord = UseRecord | WithdrawalRecord;
export type AnyRecord = ApprovalRecord | LaterRecord;

const useFrom = ({ id, claimed_at, target, fingerprint, done }: UseRecord): ApprovalUse => ({
  claim: id,
  at: claimed_at,
  target,
  ...(fingerprint ? { fingerprint } : {}),
  ...(done ? { done } : {}),
});

/** One text for equal records, whatever order their keys are in and whatever is left undefined. */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, part: unknown) => {
    if (!part || typeof part !== "object" || Array.isArray(part)) return part;
    return Object.fromEntries(
      Object.entries(part)
        .filter(([, inner]) => inner !== undefined)
        .toSorted(([a], [b]) => (a < b ? -1 : 1)),
    );
  });
}

/** What a request's card shows of the record. */
export function answerFrom(
  record: RequestRecord,
  uses: UseRecord[],
  withdrawals: WithdrawalRecord[],
): Omit<NonNullable<ApprovalRequest["answer"]>, "stage"> {
  return {
    at: record.decided_at,
    by: record.decided_by,
    mode: modeOf(record),
    ...(record.words ? { words: record.words } : {}),
    actions: Object.fromEntries(
      record.actions.map(({ id, decision, standing }) => {
        const used = uses.find(({ action }) => action === id);
        const withdrawn = withdrawals.find(({ action }) => action === id);
        return [
          id,
          {
            decision,
            ...(standing ? { standing } : {}),
            ...(used ? { used: useFrom(used) } : {}),
            ...(withdrawn
              ? {
                  withdrawn: {
                    at: withdrawn.withdrawn_at,
                    ...(withdrawn.declined_on ? { declined_on: withdrawn.declined_on } : {}),
                  },
                }
              : {}),
          },
        ];
      }),
    ),
  };
}

export function standingFrom(
  record: StandingRecord,
  uses: UseRecord[],
  intact: boolean,
): StandingApproval {
  const { id, kind, targets, ends, decided_at, decided_by, ended_at } = record;
  const { thread, message, request, action } = record;
  return {
    id,
    kind,
    targets: targets ?? null,
    ...(ends ? { ends } : {}),
    at: decided_at,
    by: decided_by,
    mode: modeOf(record),
    from: { thread, message, request, action },
    ...(ended_at ? { ended_at } : {}),
    uses: uses.map(useFrom),
    intact,
  };
}
