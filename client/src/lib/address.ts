/** An address longer than this is left as text. */
const LONGEST_ADDRESS = 2000;

const read = (text: string, scheme: RegExp): URL | null =>
  text.length <= LONGEST_ADDRESS && scheme.test(text) && URL.canParse(text) ? new URL(text) : null;

/** The address of a page on the web, as the browser reads it. Null when it is anything else. */
export const webAddress = (text: string) => read(text, /^https?:/iu);

/** The address of a page, when that is all that the words are. */
export const pageAddress = (text: string) => read(text, /^https?:\/\/\S+$/iu);

/** Whether words may lead there: a page on the web or a mail address, written out in full. */
export const isLinkable = (text: string) => read(text, /^(?:https?:\/\/|mailto:)/iu) !== null;
