import { LIMITS } from "../api.ts";
import { isPlainLine } from "../plain.ts";
import { StoreError } from "./errors.ts";

/*
 * What a thread may be called. `RGI_Emoji` is Unicode's own list of what counts as one emoji: flags,
 * skin tones and joined ones are each on it whole, and a digit or half a flag is not.
 */

const ONE_EMOJI = /^\p{RGI_Emoji}$/v;
const EMOJI = /\p{RGI_Emoji}/gv;
/** Asks for the picture of a character that can also be drawn as text, such as a heart. */
const AS_PICTURE = "\uFE0F";

/** The one emoji given, as it is kept. */
export function threadIcon(given: string): string {
  const icon = given.trim();
  for (const form of [icon, icon + AS_PICTURE]) if (ONE_EMOJI.test(form)) return form;
  throw new StoreError("invalid", "An icon is exactly one emoji.");
}

/** The title given, as it is kept. Some emoji hold characters that would be hidden elsewhere. */
export function threadTitle(given: string): string {
  const title = given.trim().replaceAll(/ {2,}/g, " ");
  if (!title || [...title].length > LIMITS.threadTitle) {
    throw new StoreError("invalid", `A title has 1 to ${LIMITS.threadTitle} characters.`);
  }
  if (!isPlainLine(title.replaceAll(EMOJI, "x"))) {
    throw new StoreError(
      "invalid",
      "A title is one line, with no characters that cannot be seen or that change its order.",
    );
  }
  return title;
}
