import type { ThreadSummary, Work } from "@opsbot-desk/server/api";
import { count, moment } from "./format.ts";
import type { Line, State } from "./stage.ts";

/*
 * The words for the workers the bot started. What they say comes from the bot's harness, and is as
 * good as the last time it was heard from: work that runs and took no step for a while says so.
 */

/** From here on, work that runs is shown as quiet. It may still be in one long step. */
const QUIET_MS = 10 * 60_000;

/** How long something took or has been, in words that are short enough for a line. */
export function span(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) {
    return `${Math.max(1, seconds)} s`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes} min`;
  }
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ""}`;
}

/** By tens of seconds, so a line that is only read does not keep changing. */
export function ago(at: string, now: number): string {
  const past = now - Date.parse(at);
  if (past < 10_000) {
    return "just now";
  }
  return `${span(past < 60_000 ? Math.floor(past / 10_000) * 10_000 : past)} ago`;
}

const isQuiet = (lastAt: string, now: number) => now - Date.parse(lastAt) >= QUIET_MS;

const ENDED: Partial<Record<Work["state"], State>> = {
  finished: "finished",
  failed: "failed",
  stopped: "stopped",
};

/** How one work stands. What its last step was is said apart, because it changes all the time. */
export function workLine(work: Work, now: number): Line {
  const steps = work.steps ? count(work.steps, "step") : "no step yet";
  const ended = ENDED[work.state];
  if (ended && work.ended_at) {
    const lasted = span(Date.parse(work.ended_at) - Date.parse(work.started_at));
    const how = work.state === "finished" ? "finished in" : `${work.state} after`;
    return { state: ended, words: `${how} ${lasted}, ${work.steps ? steps : "no steps"}` };
  }
  const since = `started ${moment(work.started_at, now)}, ${steps}`;
  if (work.state === "waiting") {
    return { state: "waiting", words: `Waiting, ${since}` };
  }
  return isQuiet(work.last_at, now)
    ? {
        state: "quiet",
        words: `No step for ${span(now - Date.parse(work.last_at))}, ${since}`,
      }
    : { state: "running", words: `Running, ${since}` };
}

/** The open work of a chat, for its row in the list. */
export function openWorkLine(work: ThreadSummary["work"], now: number): Line | null {
  if (!work) {
    return null;
  }
  const all = count(work.open, "worker");
  if (!work.running || !work.last_at) {
    return { state: "waiting", words: `${all} waiting` };
  }
  const which = work.running < work.open ? `${work.running} of ${all} running` : `${all} running`;
  return isQuiet(work.last_at, now)
    ? { state: "quiet", words: `${which}, no step for ${span(now - Date.parse(work.last_at))}` }
    : { state: "running", words: which };
}
