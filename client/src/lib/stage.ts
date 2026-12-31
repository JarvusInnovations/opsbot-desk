import type { Message, Presence } from "@opsbot-desk/server/api";
import { moment } from "./format.ts";

/*
 * The words for what the bot is doing and how far a message has come. A state is said only while
 * it can be believed: past `stale_at` the words are when the bot was last heard from.
 */

export const isStale = (presence: Presence, now: number): boolean =>
  Date.parse(presence.stale_at) <= now;

/** The line at the top of the Desk. */
export function presenceLine(presence: Presence | null, bot: string, now: number): string {
  if (!presence) {
    return `${bot} has not said yet what it is doing`;
  }
  if (isStale(presence, now)) {
    return `${bot} has not been heard from since ${moment(presence.heard_at, now)}`;
  }
  const words = presence.state === "working" && presence.text ? ` · ${presence.text}` : "";
  // The time first: on a phone the end of a long line is cut off.
  return `${bot} is ${presence.state} since ${moment(presence.since, now)}${words}`;
}

/**
 * The line under the person's own message, until its answer begins. Null when there is nothing
 * to say. `waiting` is a fact about the message, and why it waits follows from the bot's state.
 */
export function stageLine(
  { stage, created_at }: Pick<Message, "stage" | "created_at">,
  presence: Presence | null,
  bot: string,
  now: number,
): string | null {
  const believed = presence && !isStale(presence, now) ? presence : null;
  switch (stage?.name) {
    case "sent": {
      return "Sent";
    }
    case "delivered": {
      return "Delivered";
    }
    case "waiting": {
      if (believed?.state === "asleep") {
        return `Waking ${bot}`;
      }
      // Work that began after the message was sent starts with reading it.
      if (believed?.state === "working" && believed.since <= created_at) {
        const words = believed.text ? ` · ${believed.text}` : "";
        return `Waiting: ${bot} is working on something else${words}`;
      }
      if (presence && !believed) {
        return `Waiting: ${bot} has not been heard from since ${moment(presence.heard_at, now)}`;
      }
      return `Waiting: ${bot} gets to this next`;
    }
    case "reading": {
      return believed?.state === "working" ? `${bot} is reading this` : `${bot} has read this`;
    }
    default: {
      return null;
    }
  }
}
