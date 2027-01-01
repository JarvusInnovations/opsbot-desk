import type {
  ActionAnswer,
  ApprovalAction,
  ApprovalRequest,
  ApprovalUse,
  ApprovalsState,
} from "@opsbot-desk/server/api";
import type { Answering } from "./api.ts";
import { moment } from "./format.ts";

/** Whether approvals count on this Desk, in the line at the foot of the chat list. */
export function approvalsLine({ on, mode, means }: ApprovalsState): string {
  if (!on) {
    return "Approvals are off on this Desk.";
  }
  return mode === "plain"
    ? `Approvals are on, in plain mode. ${means}`
    : "You can approve things here.";
}

/** "Always for this kind", as it is set up on the card before it is sent. */
export interface Always {
  anyTarget: boolean;
  /** How many days it stands. Null: until it is ended. */
  days: number | null;
}

const DAY = 24 * 60 * 60 * 1000;

/** The answer to send: yes to the chosen actions and no to every other one. */
export function answerOf(
  request: ApprovalRequest,
  chosen: ReadonlySet<string>,
  always: Readonly<Record<string, Always>>,
  words: string,
  now: number,
): Answering {
  return {
    decisions: request.actions.map(({ id }) => {
      const standing = always[id];
      if (!chosen.has(id)) {
        return { action: id, decision: "declined" };
      }
      if (!standing) {
        return { action: id, decision: "approved" };
      }
      return {
        action: id,
        decision: "approved",
        always: {
          any_target: standing.anyTarget,
          ...(standing.days ? { ends: new Date(now + standing.days * DAY).toISOString() } : {}),
        },
      };
    }),
    ...(words.trim() ? { words: words.trim() } : {}),
  };
}

/** The other way round: what was set up in an answer that was taken back. */
export function alwaysIn(answer: Answering | undefined, now: number): Record<string, Always> {
  return Object.fromEntries(
    (answer?.decisions ?? []).flatMap(({ action, always }) =>
      always
        ? [
            [
              action,
              {
                anyTarget: always.any_target === true,
                days: always.ends ? Math.round((Date.parse(always.ends) - now) / DAY) : null,
              },
            ],
          ]
        : [],
    ),
  );
}

/** Enough of a fingerprint to compare by eye. The whole of it is what counts. */
function shortened(fingerprint: string): string {
  const bare = fingerprint.replace(/^sha\d+:/u, "");
  return bare.length > 16 ? `${bare.slice(0, 12)}…` : bare;
}

/** What the approval of an action holds the bot to, in plain words. */
export function tiedTo({ fingerprint, fingerprint_of: of, show }: ApprovalAction): string {
  if (!fingerprint) {
    return "Not tied to an exact version";
  }
  const short = shortened(fingerprint);
  if (!of) {
    return `Only this exact version: ${short}`;
  }
  if (!show) {
    return `Tied to ${of}, which is not shown here: ${short}`;
  }
  return `Tied to ${of}, not the ${"file" in show ? "file" : "text"} shown: ${short}`;
}

/**
 * The characters of a target that are not plain English ones, each with its code. One can look just
 * like a plain letter and lead somewhere else.
 */
export function unusualIn(target: string): string | null {
  const found = [...new Set(target)].filter((one) => one > "~");
  if (found.length === 0) {
    return null;
  }
  const named = found
    .slice(0, 6)
    .map((one) => `${one} (U+${one.codePointAt(0)?.toString(16).toUpperCase().padStart(4, "0")})`);
  return `${named.join(", ")}${found.length > 6 ? " and more" : ""}`;
}

/** Whether a text has characters that cannot be seen, or that change the order of what is around. */
export const hidesSomething = (text: string): boolean =>
  /(?![\n\t])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u.test(text);

/** What was answered, in a few words: Approved. Declined. Approved 2, declined 1. */
export function outcomeWords(decisions: Pick<ActionAnswer, "decision">[]): string {
  const yes = decisions.filter(({ decision }) => decision === "approved").length;
  const no = decisions.length - yes;
  if (no === 0) {
    return yes === 1 ? "Approved" : `Approved all ${yes}`;
  }
  if (yes === 0) {
    return no === 1 ? "Declined" : `Declined all ${no}`;
  }
  return `Approved ${yes}, declined ${no}`;
}

/** How an approval was taken back before it was used. */
export function withdrawalOf(
  { at, declined_on: later }: NonNullable<ActionAnswer["withdrawn"]>,
  now: number,
): string {
  return later
    ? `No longer counts: you said no to the same thing later, ${moment(at, now)}`
    : `You withdrew this ${moment(at, now)}`;
}

/** What came of a use, or that nobody has said yet. */
export function reportOf({ at, done }: ApprovalUse, now: number): string {
  return done
    ? `${done.ok ? "Done" : "Failed"} ${moment(done.at, now)}: ${done.outcome}`
    : `Started ${moment(at, now)}. What came of it was not reported yet`;
}
