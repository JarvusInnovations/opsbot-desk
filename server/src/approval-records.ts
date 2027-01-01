import type {
  ActionAnswer,
  ApprovalAction,
  ApprovalRequest,
  ApprovalUse,
  StandingApproval,
} from "./api.ts";

/*
 * The approval records as they stand in the structure store, one file each. What will be run or
 * sent stays out of them: the record has its fingerprint, and the card has the thing itself.
 */

/** One action of a request, with the person's decision on it and what came of it. */
export type RecordedAction = Omit<ApprovalAction, "show"> & ActionAnswer;

/** The answer to one request. Single-use, action by action. */
export interface RequestRecord {
  id: string;
  type: "request";
  thread: string;
  message: string;
  why: string;
  waits?: string;
  ends?: string;
  asked_at: string;
  decided_at: string;
  decided_by: string;
  words?: string;
  actions: RecordedAction[];
}

/** "Always for this kind". */
export interface StandingRecord {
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
  uses: ApprovalUse[];
}

export type ApprovalRecord = RequestRecord | StandingRecord;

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
export function answerFrom(record: RequestRecord): NonNullable<ApprovalRequest["answer"]> {
  return {
    at: record.decided_at,
    by: record.decided_by,
    ...(record.words ? { words: record.words } : {}),
    actions: Object.fromEntries(
      record.actions.map(({ id, decision, standing, used }) => [
        id,
        { decision, ...(standing ? { standing } : {}), ...(used ? { used } : {}) },
      ]),
    ),
  };
}

export function standingFrom(record: StandingRecord, intact: boolean): StandingApproval {
  const { id, kind, targets, ends, decided_at, decided_by, ended_at, uses } = record;
  const { thread, message, request, action } = record;
  return {
    id,
    kind,
    targets: targets ?? null,
    ...(ends ? { ends } : {}),
    at: decided_at,
    by: decided_by,
    from: { thread, message, request, action },
    ...(ended_at ? { ended_at } : {}),
    uses,
    intact,
  };
}
