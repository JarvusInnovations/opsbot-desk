import type { Attachment } from "@opsbot-desk/server/api";

/* Which attachments are read on the page. Pictures open by themselves, and the rest download. */

/** More text than this makes a phone slow, so a longer file is a download. */
const MOST_TO_READ = 1024 * 1024;

/** The server gives every kind of text this one type, Markdown included. */
export const isText = (type: string) => /^text\/plain\b/u.test(type);

export const isReadable = ({ type, size }: Pick<Attachment, "type" | "size">) =>
  isText(type) && size <= MOST_TO_READ;

export const isMarkdown = (name: string) => /\.md$/iu.test(name);

/** The name in the header the server sends with a file. */
export function nameIn(disposition: string | null): string {
  const name = /filename\*=UTF-8''([^;]+)/u.exec(disposition ?? "")?.[1];
  return name ? decodeURIComponent(name) : "File";
}
