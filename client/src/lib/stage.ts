import type { Presence, PresenceState, Stage, ThreadSummary } from "@opsbot-desk/server/api";
import { count, moment } from "./format.ts";

/*
 * The words for what the bot is doing and how far a message has come. A state is said only while
 * it can be believed: past `stale_at` the words are when the bot was last heard from.
 */

/** How a worker of the bot's stands, as work.ts words it. One that waits is `waiting`. */
type WorkerState = "running" | "quiet" | "finished" | "failed" | "stopped";

/** What a line shows a drawing for. `silent` is said by no stage or presence itself. */
export type State = Stage | "waking" | PresenceState | "silent" | WorkerState;

export interface Line {
  state: State;
  words: string;
}

/** In the order they are reached. */
export const STAGES: Stage[] = ["sent", "delivered", "waiting", "reading", "read"];

export const isStale = (presence: Presence, now: number): boolean =>
  Date.parse(presence.stale_at) <= now;

/** The line at the top of the Desk. */
export function presenceLine(presence: Presence | null, bot: string, now: number): Line {
  if (!presence) {
    return { state: "silent", words: `${bot} has not said yet what it is doing` };
  }
  if (isStale(presence, now)) {
    return {
      state: "silent",
      words: `${bot} has not been heard from since ${moment(presence.heard_at, now)}`,
    };
  }
  const { state, since } = presence;
  const words = state === "working" && presence.text ? ` · ${presence.text}` : "";
  // The time first: on a phone the end of a long line is cut off.
  return { state, words: `${bot} is ${state} since ${moment(since, now)}${words}` };
}

/**
 * The line under the person's own message, until its answer begins, and on a card they answered,
 * where `created_at` is when they did. Null when there is nothing to say. `waiting` is a fact about
 * the message, and why it waits follows from the bot's state.
 */
export function stageLine(
  { stage, created_at }: { stage: { name: Stage } | null; created_at: string },
  presence: Presence | null,
  bot: string,
  now: number,
): Line | null {
  const believed = presence && !isStale(presence, now) ? presence : null;
  switch (stage?.name) {
    case "sent": {
      return { state: "sent", words: "Sent" };
    }
    case "delivered": {
      return { state: "delivered", words: "Delivered" };
    }
    case "waiting": {
      if (believed?.state === "asleep") {
        return { state: "waking", words: `Waking ${bot}` };
      }
      // Work that began after the message was sent starts with reading it.
      if (believed?.state === "working" && believed.since <= created_at) {
        const words = believed.text ? ` · ${believed.text}` : "";
        return {
          state: "waiting",
          words: `Waiting: ${bot} is working on something else${words}`,
        };
      }
      if (presence && !believed) {
        return {
          state: "silent",
          words: `Waiting: ${bot} has not been heard from since ${moment(presence.heard_at, now)}`,
        };
      }
      return { state: "waiting", words: `Waiting: ${bot} gets to this next` };
    }
    case "reading": {
      return believed?.state === "working"
        ? { state: "reading", words: `${bot} is reading this` }
        : { state: "read", words: `${bot} has read this` };
    }
    case "read": {
      return { state: "read", words: `${bot} has read this` };
    }
    default: {
      return null;
    }
  }
}

/**
 * The same in a few words, for a row of the chat list. Of several messages it tells of the ones
 * furthest behind, so a chat never looks further along than it is.
 */
export function pendingLine(
  pending: ThreadSummary["pending"],
  presence: Presence | null,
  bot: string,
  now: number,
): Line | null {
  const line =
    pending &&
    stageLine(
      { stage: { name: pending.stage }, created_at: pending.created_at },
      presence,
      bot,
      now,
    );
  if (!line) {
    return null;
  }
  const words: Partial<Record<State, string>> = {
    sent: "sent",
    delivered: "delivered",
    waiting: "waiting",
    waking: `waiting, waking ${bot}`,
    reading: "being read",
    read: "read",
    silent: `waiting, ${bot} has not been heard from`,
  };
  const all = count(pending.count, "message");
  const which = pending.at_stage < pending.count ? `${pending.at_stage} of ${all}` : all;
  return { state: line.state, words: `${which} ${words[line.state]}` };
}
