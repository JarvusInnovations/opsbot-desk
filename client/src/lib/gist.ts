import type { ThreadSummary } from "@opsbot-desk/server/api";
import { count } from "./format.ts";

/** The last thing said in a chat, in one line. */
export function gist({ last }: Pick<ThreadSummary, "last">, bot: string): string {
  if (!last) {
    return "Nothing said yet";
  }
  const who = last.author === "person" ? "You" : bot;
  if (last.run === "live") {
    return `${who}: ${last.step ?? "Working"}…`;
  }
  if (last.run === "stopped") {
    return `${who}: Stopped`;
  }
  const text = last.text.replaceAll(/\*\*|`/gu, "");
  return `${who}: ${text || (last.files ? count(last.files, "attachment") : "Sent a card")}`;
}
