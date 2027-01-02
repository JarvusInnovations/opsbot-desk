import type { Card, LinkedWork, ThreadSummary, Work } from "@opsbot-desk/server/api";
import { createContext } from "react";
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
export function workLine(
  work: Pick<Work, "state" | "steps" | "started_at" | "ended_at" | "last_at"> &
    Partial<Pick<Work, "waits_on">>,
  now: number,
): Line {
  const steps = work.steps ? count(work.steps, "step") : "no step yet";
  const ended = ENDED[work.state];
  if (ended && work.ended_at) {
    const lasted = span(Date.parse(work.ended_at) - Date.parse(work.started_at));
    const how = work.state === "finished" ? "finished in" : `${work.state} after`;
    return { state: ended, words: `${how} ${lasted}, ${work.steps ? steps : "no steps"}` };
  }
  const since = `started ${moment(work.started_at, now)}, ${steps}`;
  if (work.state === "waiting") {
    return {
      state: "waiting",
      words: `${work.waits_on ? "Waiting on its own work" : "Waiting"}, ${since}`,
    };
  }
  return isQuiet(work.last_at, now)
    ? {
        state: "quiet",
        words: `No step for ${span(now - Date.parse(work.last_at))}, ${since}`,
      }
    : { state: "running", words: `Running, ${since}` };
}

/** The work on the cards of the open chat. It hears of each step, which a card that names it does not. */
export const WorksContext = createContext<ReadonlyMap<string, Work>>(new Map());

export const worksOn = (cards: Card[]): ReadonlyMap<string, Work> =>
  new Map(cards.flatMap((card) => (card.kind === "work" ? [[card.work.id, card.work]] : [])));

const kindOf = ({ kind }: Pick<Work, "kind">) => kind ?? "worker";

/** What leads from what is owed to a worker at it, said out loud. */
export const leadsToWorker = (worker: LinkedWork, what: string): string =>
  `Open the ${kindOf(worker)} ${worker.ended_at ? "that worked" : "working"} on ${what}`;

/** A worker on the card of what it is for: how it stands, and what came of it. */
export function linkedLine(worker: LinkedWork, now: number): Line {
  const { state } = workLine(worker, now);
  if (state === "quiet") {
    return { state, words: `no step for ${span(now - Date.parse(worker.last_at))}` };
  }
  return { state, words: worker.state + (worker.outcome ? `: ${worker.outcome}` : "") };
}

const endedAt = (work: LinkedWork) => Date.parse(work.ended_at ?? "");

/**
 * All the workers at one thing in a few words, and the one of them to look at: one that runs, or else
 * one that waits, or else the one that ended last. Null when there is none.
 */
export function workersLine(workers: LinkedWork[]): (Line & { worker: LinkedWork }) | null {
  for (const state of ["running", "waiting"] as const) {
    const [worker, ...others] = workers.filter((one) => one.state === state);
    if (worker) {
      const many = others.length + 1;
      return {
        worker,
        state,
        words: others.length ? `${many} ${state}` : `1 ${kindOf(worker)} ${state}`,
      };
    }
  }
  const worker = workers.toSorted((a, b) => endedAt(a) - endedAt(b)).at(-1);
  const state = worker && ENDED[worker.state];
  return state ? { worker, state, words: `${kindOf(worker)} ${state}` } : null;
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
