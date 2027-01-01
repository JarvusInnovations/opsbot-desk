import type {
  ApprovalAction,
  ApprovalRequest,
  ApprovalUse,
  ApprovalsMode,
  Decision,
} from "./api.ts";

/*
 * The approval records as they stand in the structure store, one file each. What will be run or
 * sent stays out of them: the record has its fingerprint, and the card has the thing itself. Each use
 * is a record of its own, so an approval is not written again when it is used.
 *
 * Records from before kinds were removed stay as they were written. They also have a `kind` and a
 * `target`, and an action that was approved for always names its standing approval. Nothing reads those.
 */

/**
 * Which mode was in force when a record was written. One without it is from before there was a choice,
 * when approvals were on only where the server was set apart.
 */
interface InMode {
  mode?: ApprovalsMode;
}
export const modeOf = ({ mode }: InMode): ApprovalsMode => mode ?? "separate";

/** One action of a request, with the person's decision on it. */
export type RecordedAction = Omit<ApprovalAction, "show"> & { decision: Decision };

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

/** A standing approval, from before they were removed. Every one is ended, and none is asked for. */
interface RetiredRecord {
  id: string;
  type: "standing";
  ended_at: string;
  /** Missing when the person ended it. */
  reason?: string;
}

/** One use of an approval. It is written when the bot claims it, and again when it reports on it. */
export interface UseRecord extends InMode {
  id: string;
  type: "use";
  /** The request, and which action of it. */
  approval: string;
  action: string;
  fingerprint?: string;
  claimed_at: string;
  done?: { at: string; ok: boolean; outcome: string };
}

/**
 * An approval that was taken back before it was used. The record of the answer stays as it
 * was written.
 */
export interface WithdrawalRecord {
  id: string;
  type: "withdrawal";
  /** The request, and which action of it. */
  approval: string;
  action: string;
  withdrawn_at: string;
  /** Missing when no person did it, and then there is a reason. */
  withdrawn_by?: string;
  /** Why, when it was not the person's own withdrawal. */
  reason?: string;
  /** From before each request stood alone: the later one on which they said no to the same thing. */
  declined_on?: string;
}

export type AnyRecord = RequestRecord | RetiredRecord | UseRecord | WithdrawalRecord;

const useFrom = ({ id, claimed_at, fingerprint, done }: UseRecord): ApprovalUse => ({
  claim: id,
  at: claimed_at,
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
      record.actions.map(({ id, decision }) => {
        const used = uses.find(({ action }) => action === id);
        const withdrawn = withdrawals.find(({ action }) => action === id);
        return [
          id,
          {
            decision,
            ...(used ? { used: useFrom(used) } : {}),
            ...(withdrawn
              ? {
                  withdrawn: {
                    at: withdrawn.withdrawn_at,
                    ...(withdrawn.reason ? { reason: withdrawn.reason } : {}),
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
