import type { RecordName } from "./api.ts";

/*
 * How a record of the bot's is named in words: `tasks:call-the-hut`. Both sides read it here. Many
 * other words have a colon in them, so a name counts only where the record is known.
 */

const NAME =
  /(?<![\p{L}\p{N}_:/.@=+-])(?<sheet>[a-z0-9][a-z0-9_-]{0,63}):(?<id>[A-Za-z0-9][A-Za-z0-9._/@+=-]{0,199})/gu;
/** What can end a sentence, or an id. */
const LAST = /[._/@+=-]$/;

/** One record among all sheets. */
export const recordKey = ({ sheet, id }: RecordName): string => `${sheet}:${id}`;

/** The records that words name, and where in them. */
export function recordsIn(
  text: string,
  isKnown: (record: RecordName) => boolean,
): (RecordName & { index: number; length: number })[] {
  return [...text.matchAll(NAME)].flatMap(({ groups, index }) => {
    const sheet = groups?.sheet ?? "";
    let id = groups?.id ?? "";
    while (!isKnown({ sheet, id })) {
      if (!LAST.test(id)) return [];
      id = id.slice(0, -1);
    }
    return [{ sheet, id, index, length: sheet.length + 1 + id.length }];
  });
}
