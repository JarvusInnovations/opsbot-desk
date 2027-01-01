import type { ActionAnswer, ApprovalRequest } from "@opsbot-desk/server/api";
import type { Answering } from "./api.ts";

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
