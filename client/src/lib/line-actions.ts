import type { Icon } from "@/components/Icon.tsx";
import {
  asMarkdown,
  canIndent,
  canUnindent,
  countOf,
  indentAll,
  lineAsMarkdown,
  linesWords,
  unindentAll,
} from "./arrange.ts";
import { saysAnything } from "./choose.ts";
import { useDeskState } from "./desk-context.ts";
import { type Line, isBots, unmark } from "./outline.ts";
import type { OpenPad } from "./pads.ts";
import { useCoarsePointer } from "./pointer.ts";

/*
 * What can be done to lines of a pad. It is one list, shown in the menu of a line, for that line, and in
 * the bar under the pad, for those that are selected.
 */

/** What the bot is called. */
export const useBot = () => useDeskState().me?.bot ?? "the bot";

interface LineAction {
  name: string;
  icon: Parameters<typeof Icon>[0]["name"];
  words: (bot: string) => string;
  /** In the menu of a line that has others under it, where that has to be said. */
  nested?: string;
  /** Under its drawing in the bar. */
  short: string;
  can: (lines: Line[], ids: readonly number[]) => boolean;
  /** `isAlone`: from the menu of one line, where nothing is selected. */
  run: (pad: OpenPad, ids: readonly number[], isAlone: boolean) => void;
  /** Only there where it can be done, and apart from the others in the bar. */
  isRare?: boolean;
}

const hasAny = (_: Line[], ids: readonly number[]) => ids.length > 0;

function copy(pad: OpenPad, ids: readonly number[]): void {
  const { lines } = pad.state().outline;
  putOnClipboard(pad, asMarkdown(lines, ids), linesWords(countOf(lines, ids)));
}

/** From the menu of a line: that line and nothing under it. */
export const copyAlone = (pad: OpenPad, line: Line): void =>
  putOnClipboard(pad, lineAsMarkdown(line), linesWords(1));

function putOnClipboard(pad: OpenPad, text: string, words: string): void {
  const failed = () => pad.tell("The browser did not let the Desk copy.");
  const writing = navigator.clipboard?.writeText(text);
  if (writing) {
    writing.then(() => pad.tell(`Copied ${words}`), failed);
  } else {
    failed();
  }
}

export const LINE_ACTIONS: readonly LineAction[] = [
  {
    name: "copy",
    icon: "copy",
    words: () => "Copy",
    nested: "Copy with nested lines",
    short: "Copy",
    can: hasAny,
    run: copy,
  },
  {
    name: "send",
    icon: "send",
    words: (bot) => `Send to ${bot}`,
    short: "Send",
    can: saysAnything,
    run: (pad, ids) => void pad.ask(ids),
  },
  {
    name: "move",
    icon: "move",
    words: () => "Move",
    short: "Move",
    can: hasAny,
    run: (pad, ids, isAlone) => pad.startMove(isAlone ? ids[0] : undefined),
  },
  {
    name: "indent",
    icon: "indent",
    words: () => "Indent",
    short: "Indent",
    can: canIndent,
    run: (pad, ids) => void pad.edit((outline) => indentAll(outline, ids)),
  },
  {
    name: "unindent",
    icon: "outdent",
    words: () => "Unindent",
    short: "Unindent",
    can: canUnindent,
    run: (pad, ids) => void pad.edit((outline) => unindentAll(outline, ids)),
  },
  {
    name: "delete",
    icon: "remove",
    words: () => "Delete",
    short: "Delete",
    can: hasAny,
    run: (pad, ids) => void pad.remove(ids),
  },
  {
    name: "unmark",
    icon: "close",
    words: () => "Take off the tag “Bot”",
    short: "Take off “Bot”",
    // The tag is on a line itself. Of what only goes along, it stays.
    can: (lines, ids) => lines.some((line) => ids.includes(line.id) && isBots(line)),
    run: (pad, ids) => void pad.edit((outline) => ids.reduce(unmark, outline)),
    isRare: true,
  },
];

/** Puts the cursor back in the text. On a phone that would put its keyboard up. */
export function useBackToText(pad: OpenPad): () => void {
  const isCoarse = useCoarsePointer();
  return () => {
    if (!isCoarse) {
      pad.goTo();
    }
  };
}
