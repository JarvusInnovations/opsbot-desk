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

/** The answer to send: yes to the chosen actions and no to every other one. */
export function answerOf(
  request: ApprovalRequest,
  chosen: ReadonlySet<string>,
  words: string,
): Answering {
  return {
    decisions: request.actions.map(({ id }) => ({
      action: id,
      decision: chosen.has(id) ? "approved" : "declined",
    })),
    ...(words.trim() ? { words: words.trim() } : {}),
  };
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

/** What ends a word but is no part of an address: spaces, quotation marks, long dashes and dots. */
const BETWEEN = /[\s“”„‘’«»—…]+/u;
/** An address or a path: an @ or a slash with something on both sides, or a dot before a letter. */
const ADDRESS = /[^@/.\\][@/\\][^@/.\\]|[^.]\.\p{L}/u;
/** Plain letters side by side with those of an alphabet that has the same shapes. */
const MIXED =
  /[a-z][\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}\p{Script=Cherokee}]|[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}\p{Script=Cherokee}][a-z]/iu;

/**
 * The first word of a text with characters that can pass for others, and those characters, each with
 * its code. In an address that is any one outside plain English. Elsewhere it is letters of two
 * alphabets in one word, so that a name or a whole text in another language is left alone.
 */
export function unusualIn(text: string): { word: string; characters: string } | null {
  for (const word of text.split(BETWEEN)) {
    const found = [...new Set(word)].filter((one) => one > "~" && !/\p{Sc}/u.test(one));
    if (found.length > 0 && (ADDRESS.test(word) || MIXED.test(word))) {
      const named = found
        .slice(0, 6)
        .map(
          (one) => `${one} (U+${one.codePointAt(0)?.toString(16).toUpperCase().padStart(4, "0")})`,
        );
      return { word, characters: `${named.join(", ")}${found.length > 6 ? " and more" : ""}` };
    }
  }
  return null;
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
  { at, reason, declined_on: later }: NonNullable<ActionAnswer["withdrawn"]>,
  now: number,
): string {
  const why = reason ?? (later && "you said no to the same thing later");
  return why
    ? `No longer counts: ${why}, ${moment(at, now)}`
    : `You withdrew this ${moment(at, now)}`;
}

/** What came of a use, or that nobody has said yet. */
export function reportOf({ at, done }: ApprovalUse, now: number): string {
  return done
    ? `${done.ok ? "Done" : "Failed"} ${moment(done.at, now)}: ${done.outcome}`
    : `Started ${moment(at, now)}. What came of it was not reported yet`;
}
