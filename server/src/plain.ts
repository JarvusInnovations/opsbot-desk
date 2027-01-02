/*
 * What may stand on an approval card, and on one with a step for the person or with decisions to
 * confirm. The person judges by what they see, so what they see has to be all there is.
 */

/**
 * Characters that cannot be seen, or that change the order or the line of what is around them:
 * controls, formats (direction marks among them), line and paragraph separators, fillers, private
 * use, and every space but the plain one.
 */
const HIDDEN =
  /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]|(?! )\p{Zs}/u;

/** One line with nothing hidden in it, and with single spaces between words only. */
export const isPlainLine = (value: string): boolean =>
  !HIDDEN.test(value) && !/^ | $| {2}/.test(value);

/** What can stand between two backticks, which makes it code on the page: part of one line. */
export const CODE = "[^`\\n]+";
/** Words in which each backtick has its pair. */
export const PAIRED = `^[^\`]*(?:\`${CODE}\`[^\`]*)*$`;
export const NOT_PAIRED =
  "must have a pair for each backtick, with code between the two in one line, as in `npm test`";

/** Words from elsewhere as one such line. Empty when nothing is left of them. */
export const plainLineFrom = (value: string, longest: number): string =>
  [...value.replaceAll(new RegExp(HIDDEN, "gu"), " ").replaceAll(/ +/g, " ").trim()]
    .slice(0, longest)
    .join("")
    .trimEnd();

/** Words over one or more lines with nothing hidden in them. */
export const isPlainText = (value: string): boolean =>
  !HIDDEN.test(value.replaceAll(/[\n\t]/g, " ")) && value.trim() !== "";

/**
 * Whether every string in a request can be stored and read back as it is. Half of a character pair
 * comes back as another character, and a record with one would never equal the server's own again.
 */
export function isWellFormed(value: unknown): boolean {
  if (typeof value === "string") return value.isWellFormed();
  if (!value || typeof value !== "object") return true;
  return Object.entries(value).every(([key, part]) => key.isWellFormed() && isWellFormed(part));
}
